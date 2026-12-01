package main

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
)

func TestRuleTranslator(t *testing.T) {
	cases := []struct {
		in   string
		want []string
	}{
		{"Hello, my name is Jesse.", []string{"HELLO", "MY", "NAME", "JESSE"}},
		{"Thank you!", []string{"THANK-YOU"}},
		{"How are you?", []string{"HOW", "YOU"}},
		{"I'm going to school", []string{"ME", "GO", "SCHOOL"}},
		{"I don't want water", []string{"ME", "NOT", "WANT", "WATER"}},
		{"  ", nil},
	}
	for _, c := range cases {
		got, err := RuleTranslator{}.Translate(context.Background(), c.in)
		if err != nil {
			t.Fatal(err)
		}
		if !reflect.DeepEqual(got, c.want) {
			t.Errorf("Translate(%q) = %v, want %v", c.in, got, c.want)
		}
	}
}

func TestAzureWhisperRequest(t *testing.T) {
	var gotPath, gotKey, gotFile, gotName string
	azure := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotPath = r.URL.RequestURI()
		gotKey = r.Header.Get("api-key")
		f, hdr, err := r.FormFile("file")
		if err != nil {
			t.Errorf("form file: %v", err)
			return
		}
		b, _ := io.ReadAll(f)
		gotFile, gotName = string(b), hdr.Filename
		w.Write([]byte(`{"text":"hello world"}`))
	}))
	defer azure.Close()

	a := &AzureWhisper{Endpoint: azure.URL, APIKey: "k", Deployment: "whisper", APIVersion: "2024-06-01", Client: azure.Client()}
	text, err := a.Transcribe(context.Background(), "clip.webm", strings.NewReader("AUDIO"))
	if err != nil {
		t.Fatal(err)
	}
	if text != "hello world" || gotKey != "k" || gotFile != "AUDIO" || gotName != "clip.webm" ||
		gotPath != "/openai/deployments/whisper/audio/transcriptions?api-version=2024-06-01" {
		t.Errorf("unexpected: text=%q key=%q file=%q name=%q path=%q", text, gotKey, gotFile, gotName, gotPath)
	}
}

func TestAzureWhisperError(t *testing.T) {
	azure := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, `{"error":"bad key"}`, http.StatusUnauthorized)
	}))
	defer azure.Close()
	a := &AzureWhisper{Endpoint: azure.URL, Deployment: "d", Client: azure.Client()}
	if _, err := a.Transcribe(context.Background(), "a.webm", strings.NewReader("x")); err == nil || !strings.Contains(err.Error(), "401") {
		t.Errorf("want 401 error, got %v", err)
	}
}

func TestLLMTranslator(t *testing.T) {
	status := http.StatusOK
	azure := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasPrefix(r.URL.Path, "/openai/deployments/gpt/chat/completions") {
			t.Errorf("path %s", r.URL.Path)
		}
		w.WriteHeader(status)
		w.Write([]byte(`{"choices":[{"message":{"content":"{\"gloss\":[\"your name\",\"thank-you\",\"my-friend\",\"what\"]}"}}]}`))
	}))
	defer azure.Close()
	tr := &LLMTranslator{Endpoint: azure.URL, Deployment: "gpt", Fallback: RuleTranslator{}, Client: azure.Client()}

	got, _ := tr.Translate(context.Background(), "What is your name?")
	if want := []string{"YOU", "NAME", "THANK-YOU", "MY", "FRIEND", "WHAT"}; !reflect.DeepEqual(got, want) {
		t.Errorf("llm gloss = %v, want %v", got, want)
	}
	status = http.StatusInternalServerError
	got, _ = tr.Translate(context.Background(), "What is your name?")
	if want := []string{"WHAT", "YOU", "NAME"}; !reflect.DeepEqual(got, want) {
		t.Errorf("fallback gloss = %v, want %v", got, want)
	}
}
