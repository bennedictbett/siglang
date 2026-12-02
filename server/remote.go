package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"strings"
	"time"
)

// RemoteTranslator calls the Python translator service (see translator/) and falls
// back to Fallback if the service is unreachable, errors, or returns nothing.
type RemoteTranslator struct {
	URL      string
	Fallback Translator
	Client   *http.Client
}

func NewRemoteTranslator(url string, fallback Translator) *RemoteTranslator {
	return &RemoteTranslator{
		URL:      strings.TrimRight(url, "/"),
		Fallback: fallback,
		Client:   &http.Client{Timeout: 25 * time.Second},
	}
}

func (t *RemoteTranslator) Translate(ctx context.Context, text string) ([]string, error) {
	signs, err := t.TranslateSigns(ctx, text)
	return glossOf(signs), err
}

func (t *RemoteTranslator) TranslateSigns(ctx context.Context, text string) ([]Sign, error) {
	if strings.TrimSpace(text) == "" {
		return nil, nil
	}
	signs, err := t.ask(ctx, text)
	if err != nil || len(signs) == 0 {
		log.Printf("translator service gave no signs, using rules: %v", err)
		return translateSigns(ctx, t.Fallback, text)
	}
	return signs, nil
}

func (t *RemoteTranslator) ask(ctx context.Context, text string) ([]Sign, error) {
	body, _ := json.Marshal(map[string]string{"text": text})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, t.URL+"/translate", bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := t.Client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("translator service: %s: %s", resp.Status, raw)
	}
	var out struct {
		Signs []Sign `json:"signs"`
	}
	if err := json.Unmarshal(raw, &out); err != nil {
		return nil, fmt.Errorf("decode translator response: %w", err)
	}
	return normalizeSigns(out.Signs), nil
}
