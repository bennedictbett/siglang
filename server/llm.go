package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"sort"
	"strings"
	"time"
)

const glossSystemPrompt = `You translate spoken English into Kenyan Sign Language (KSL) gloss.
Rules:
- Output ONLY JSON: {"gloss": ["WORD", ...]}.
- Glosses are UPPERCASE English words; hyphenate ONLY fixed multi-word signs like THANK-YOU; never hyphenate ordinary word pairs (MY FRIEND, not MY-FRIEND).
- Follow KSL-style ordering: topic first, time words (YESTERDAY, TOMORROW) at the start, question words (WHAT, WHERE, HOW, WHO) at the end.
- Drop articles, copulas and auxiliaries (a, the, is, are, do, will).
- Use ME for I/me, YOU for you/your/yours (never YOUR), MY for my/mine.
- Keep object pronouns: "help me" -> HELP ME.
- Use NOT after the verb for negation.
- Keep names and words you do not know as single uppercase tokens; they will be fingerspelled.
Prefer these glosses when they fit: %s`

// LLMTranslator asks an Azure OpenAI chat deployment for KSL gloss and falls back
// to Fallback if the call fails or returns nothing usable.
type LLMTranslator struct {
	Endpoint   string
	APIKey     string
	Deployment string
	APIVersion string
	Vocabulary []string
	Fallback   Translator
	Client     *http.Client
}

func NewLLMTranslator(c Config, fallback Translator) *LLMTranslator {
	return &LLMTranslator{
		Endpoint:   c.AzureEndpoint,
		APIKey:     c.AzureAPIKey,
		Deployment: c.ChatDeploy,
		APIVersion: c.AzureAPIVersion,
		Vocabulary: knownGlosses(),
		Fallback:   fallback,
		Client:     &http.Client{Timeout: 20 * time.Second},
	}
}

func (t *LLMTranslator) Translate(ctx context.Context, text string) ([]string, error) {
	if strings.TrimSpace(text) == "" {
		return nil, nil
	}
	gloss, err := t.ask(ctx, text)
	if err != nil || len(gloss) == 0 {
		log.Printf("llm translate failed, using rules: %v", err)
		return t.Fallback.Translate(ctx, text)
	}
	return gloss, nil
}

func (t *LLMTranslator) ask(ctx context.Context, text string) ([]string, error) {
	reqBody, _ := json.Marshal(map[string]any{
		"messages": []map[string]string{
			{"role": "system", "content": fmt.Sprintf(glossSystemPrompt, strings.Join(t.Vocabulary, ", "))},
			{"role": "user", "content": text},
		},
		"temperature":     0,
		"response_format": map[string]string{"type": "json_object"},
	})
	u := fmt.Sprintf("%s/openai/deployments/%s/chat/completions?api-version=%s",
		t.Endpoint, url.PathEscape(t.Deployment), url.QueryEscape(t.APIVersion))
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, u, bytes.NewReader(reqBody))
	if err != nil {
		return nil, err
	}
	req.Header.Set("api-key", t.APIKey)
	req.Header.Set("Content-Type", "application/json")
	resp, err := t.Client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("azure chat: %s: %s", resp.Status, raw)
	}
	var out struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
	}
	if err := json.Unmarshal(raw, &out); err != nil || len(out.Choices) == 0 {
		return nil, fmt.Errorf("decode chat response: %v", err)
	}
	var g struct {
		Gloss []string `json:"gloss"`
	}
	if err := json.Unmarshal([]byte(out.Choices[0].Message.Content), &g); err != nil {
		return nil, fmt.Errorf("decode gloss: %w", err)
	}
	return normalizeGloss(g.Gloss), nil
}

var fixedCompounds = map[string]bool{"THANK-YOU": true}
var glossAliases = map[string]string{"YOUR": "YOU", "YOURS": "YOU", "I": "ME", "MINE": "MY"}

// normalizeGloss uppercases tokens, splits accidental compounds like MY-FRIEND,
// and maps pronoun variants onto the gloss names the sign library uses.
func normalizeGloss(raw []string) []string {
	var out []string
	for _, s := range raw {
		s = strings.ToUpper(strings.Join(strings.Fields(s), "-"))
		parts := []string{s}
		if !fixedCompounds[s] {
			parts = strings.FieldsFunc(s, func(r rune) bool { return r == '-' })
		}
		for _, p := range parts {
			if a, ok := glossAliases[p]; ok {
				p = a
			}
			if p != "" {
				out = append(out, p)
			}
		}
	}
	return out
}

// knownGlosses lists glosses the rule translator can emit, which mirror the frontend sign library.
func knownGlosses() []string {
	seen := map[string]bool{}
	var out []string
	add := func(g string) {
		for _, w := range strings.Fields(g) {
			if !seen[w] {
				seen[w] = true
				out = append(out, w)
			}
		}
	}
	for _, g := range lemmas {
		add(g)
	}
	for _, g := range phrases {
		add(g)
	}
	sort.Strings(out)
	return out
}
