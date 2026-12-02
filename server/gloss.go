package main

import (
	"strings"
)

// Non-manual markers (facial/head grammar) the avatar may be asked to perform.
const (
	NMMBrowDown  = "brow-down"  // WH-questions
	NMMBrowUp    = "brow-up"    // yes/no questions
	NMMHeadShake = "head-shake" // negation
	NMMHeadNod   = "head-nod"   // affirmation
)

var validNMM = map[string]bool{NMMBrowDown: true, NMMBrowUp: true, NMMHeadShake: true, NMMHeadNod: true}

// Sign is one gloss plus an optional non-manual marker that accompanies it.
type Sign struct {
	Gloss string `json:"gloss"`
	NMM   string `json:"nmm,omitempty"`
}

var fixedCompounds = map[string]bool{"THANK-YOU": true}
var glossAliases = map[string]string{"YOUR": "YOU", "YOURS": "YOU", "I": "ME", "MINE": "MY"}

// normalizeSigns normalizes each gloss and keeps only known markers. A marker on a
// token that splits into several signs (MY-FRIEND) is copied to each part.
func normalizeSigns(raw []Sign) []Sign {
	var out []Sign
	for _, s := range raw {
		nmm := strings.ToLower(strings.TrimSpace(s.NMM))
		if !validNMM[nmm] {
			nmm = ""
		}
		for _, g := range normalizeGloss([]string{s.Gloss}) {
			out = append(out, Sign{Gloss: g, NMM: nmm})
		}
	}
	return out
}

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
