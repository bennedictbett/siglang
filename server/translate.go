package main

import (
	"context"
	"strings"
	"unicode"
)

// Translator turns spoken-language text into a sequence of sign glosses.
// Glosses without a sign clip on the frontend are fingerspelled.
type Translator interface {
	Translate(ctx context.Context, text string) ([]string, error)
}

// SignTranslator is implemented by translators that can also attach non-manual markers.
type SignTranslator interface {
	TranslateSigns(ctx context.Context, text string) ([]Sign, error)
}

// translateSigns returns marked signs when the translator supports them, plain glosses otherwise.
func translateSigns(ctx context.Context, t Translator, text string) ([]Sign, error) {
	if st, ok := t.(SignTranslator); ok {
		return st.TranslateSigns(ctx, text)
	}
	gloss, err := t.Translate(ctx, text)
	if err != nil {
		return nil, err
	}
	signs := make([]Sign, len(gloss))
	for i, g := range gloss {
		signs[i] = Sign{Gloss: g}
	}
	return signs, nil
}

func glossOf(signs []Sign) []string {
	out := make([]string, len(signs))
	for i, s := range signs {
		out[i] = s.Gloss
	}
	return out
}

// RuleTranslator is a word-by-word placeholder. It does not apply KSL grammar;
// an LLM-backed Translator is expected to replace it.
type RuleTranslator struct{}

var contractions = map[string]string{
	"i'm": "i am", "you're": "you are", "it's": "it is", "what's": "what is",
	"where's": "where is", "how's": "how is", "don't": "do not", "doesn't": "does not",
	"can't": "can not", "won't": "will not", "isn't": "is not", "i've": "i have",
	"let's": "let us",
}

var phrases = map[string]string{
	"thank you":   "THANK-YOU",
	"thanks":      "THANK-YOU",
	"how are you": "HOW YOU",
}

var stopwords = map[string]bool{
	"a": true, "an": true, "the": true, "is": true, "am": true, "are": true,
	"was": true, "were": true, "be": true, "been": true, "being": true,
	"to": true, "of": true, "do": true, "does": true, "did": true,
	"will": true, "shall": true, "and": true, "um": true, "uh": true,
}

var lemmas = map[string]string{
	"hi": "HELLO", "hey": "HELLO", "hello": "HELLO",
	"i": "ME", "me": "ME", "myself": "ME",
	"my": "MY", "mine": "MY",
	"you": "YOU", "your": "YOU", "yours": "YOU",
	"yes": "YES", "yeah": "YES", "yep": "YES",
	"no": "NO", "nope": "NO",
	"eat": "EAT", "eats": "EAT", "eating": "EAT", "ate": "EAT", "food": "EAT",
	"drink": "DRINK", "drinks": "DRINK", "drinking": "DRINK", "drank": "DRINK",
	"go": "GO", "goes": "GO", "going": "GO", "went": "GO",
	"come": "COME", "comes": "COME", "coming": "COME", "came": "COME",
	"want": "WANT", "wants": "WANT", "wanted": "WANT", "wanting": "WANT",
	"help": "HELP", "helps": "HELP", "helped": "HELP", "helping": "HELP",
	"love": "LOVE", "loves": "LOVE", "loved": "LOVE", "loving": "LOVE",
	"understand": "UNDERSTAND", "understands": "UNDERSTAND", "understood": "UNDERSTAND",
	"friend": "FRIEND", "friends": "FRIEND",
	"school": "SCHOOL", "schools": "SCHOOL",
	"home": "HOME", "house": "HOME",
	"name": "NAME", "names": "NAME", "called": "NAME",
	"family": "FAMILY", "families": "FAMILY",
	"sorry": "SORRY", "please": "PLEASE",
	"good": "GOOD", "fine": "GOOD", "bad": "BAD",
	"morning": "MORNING", "water": "WATER", "deaf": "DEAF",
	"what": "WHAT", "where": "WHERE", "how": "HOW",
}

func (RuleTranslator) Translate(_ context.Context, text string) ([]string, error) {
	words := normalize(text)
	var out []string
	for i := 0; i < len(words); {
		if g, n := matchPhrase(words[i:]); n > 0 {
			out = append(out, strings.Fields(g)...)
			i += n
			continue
		}
		w := words[i]
		i++
		if stopwords[w] {
			continue
		}
		if g, ok := lemmas[w]; ok {
			out = append(out, g)
		} else {
			out = append(out, strings.ToUpper(w))
		}
	}
	return out, nil
}

func normalize(text string) []string {
	text = strings.ToLower(strings.ReplaceAll(text, "’", "'"))
	var b strings.Builder
	for _, r := range text {
		if unicode.IsLetter(r) || unicode.IsDigit(r) || r == '\'' {
			b.WriteRune(r)
		} else {
			b.WriteRune(' ')
		}
	}
	var words []string
	for _, w := range strings.Fields(b.String()) {
		if exp, ok := contractions[w]; ok {
			words = append(words, strings.Fields(exp)...)
			continue
		}
		if w = strings.Trim(strings.ReplaceAll(w, "'s", ""), "'"); w != "" {
			words = append(words, strings.ReplaceAll(w, "'", ""))
		}
	}
	return words
}

// matchPhrase returns the gloss and word count of the longest phrase at the start of words.
func matchPhrase(words []string) (string, int) {
	for n := min(len(words), 3); n >= 1; n-- {
		if g, ok := phrases[strings.Join(words[:n], " ")]; ok {
			return g, n
		}
	}
	return "", 0
}
