package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/url"
	"time"
)

type Transcriber interface {
	Transcribe(ctx context.Context, filename string, audio io.Reader) (string, error)
}

// AzureWhisper calls an Azure OpenAI audio transcription deployment (whisper, gpt-4o-transcribe, ...).
type AzureWhisper struct {
	Endpoint   string
	APIKey     string
	Deployment string
	APIVersion string
	Language   string
	Client     *http.Client
}

func NewAzureWhisper(c Config) *AzureWhisper {
	return &AzureWhisper{
		Endpoint:   c.AzureEndpoint,
		APIKey:     c.AzureAPIKey,
		Deployment: c.TranscribeDeploy,
		APIVersion: c.AzureAPIVersion,
		Language:   c.TranscribeLanguage,
		Client:     &http.Client{Timeout: 60 * time.Second},
	}
}

func (a *AzureWhisper) Transcribe(ctx context.Context, filename string, audio io.Reader) (string, error) {
	var body bytes.Buffer
	w := multipart.NewWriter(&body)
	fw, err := w.CreateFormFile("file", filename)
	if err != nil {
		return "", err
	}
	if _, err := io.Copy(fw, audio); err != nil {
		return "", err
	}
	_ = w.WriteField("response_format", "json")
	if a.Language != "" {
		_ = w.WriteField("language", a.Language)
	}
	if err := w.Close(); err != nil {
		return "", err
	}

	u := fmt.Sprintf("%s/openai/deployments/%s/audio/transcriptions?api-version=%s",
		a.Endpoint, url.PathEscape(a.Deployment), url.QueryEscape(a.APIVersion))
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, u, &body)
	if err != nil {
		return "", err
	}
	req.Header.Set("api-key", a.APIKey)
	req.Header.Set("Content-Type", w.FormDataContentType())

	resp, err := a.Client.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("azure transcription failed: %s: %s", resp.Status, raw)
	}
	var out struct {
		Text string `json:"text"`
	}
	if err := json.Unmarshal(raw, &out); err != nil {
		return "", fmt.Errorf("decode transcription: %w", err)
	}
	return out.Text, nil
}
