package main

import (
	"encoding/json"
	"log"
	"net/http"
	"os"
	"path/filepath"
)

const maxAudioBytes = 25 << 20 // Azure/OpenAI transcription upload limit

type Server struct {
	cfg         Config
	transcriber Transcriber
	translator  Translator
}

func (s *Server) routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/health", s.handleHealth)
	mux.HandleFunc("POST /api/transcribe", s.handleTranscribe)
	mux.HandleFunc("POST /api/translate", s.handleTranslate)
	if st, err := os.Stat(s.cfg.StaticDir); err == nil && st.IsDir() {
		mux.Handle("/", http.FileServer(http.Dir(s.cfg.StaticDir)))
	}
	return mux
}

func (s *Server) handleHealth(w http.ResponseWriter, _ *http.Request) {
	_, llm := s.translator.(*LLMTranslator)
	writeJSON(w, http.StatusOK, map[string]any{"transcription": s.transcriber != nil, "llm": llm})
}

func (s *Server) handleTranscribe(w http.ResponseWriter, r *http.Request) {
	if s.transcriber == nil {
		writeError(w, http.StatusServiceUnavailable, "transcription not configured: set AZURE_OPENAI_* in server/.env")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxAudioBytes+1<<20)
	file, hdr, err := r.FormFile("audio")
	if err != nil {
		writeError(w, http.StatusBadRequest, "missing 'audio' file: "+err.Error())
		return
	}
	defer file.Close()

	text, err := s.transcriber.Transcribe(r.Context(), filepath.Base(hdr.Filename), file)
	if err != nil {
		log.Printf("transcribe: %v", err)
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	gloss, _ := s.translator.Translate(r.Context(), text)
	writeJSON(w, http.StatusOK, map[string]any{"text": text, "gloss": gloss})
}

func (s *Server) handleTranslate(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Text string `json:"text"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10)).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}
	gloss, err := s.translator.Translate(r.Context(), req.Text)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"text": req.Text, "gloss": gloss})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

func main() {
	cfg := loadConfig()
	s := &Server{cfg: cfg, translator: RuleTranslator{}}
	if cfg.ChatConfigured() {
		s.translator = NewLLMTranslator(cfg, RuleTranslator{})
		log.Printf("translation: Azure OpenAI %q (rule fallback)", cfg.ChatDeploy)
	} else {
		log.Println("translation: word rules (set AZURE_OPENAI_DEPLOYMENT for LLM translation)")
	}
	if cfg.TranscriptionConfigured() {
		s.transcriber = NewAzureWhisper(cfg)
		log.Printf("transcription: Azure OpenAI %q", cfg.TranscribeDeploy)
	} else {
		log.Println("transcription: off (set AZURE_OPENAI_TRANSCRIBE_DEPLOYMENT); browser speech recognition is used instead")
	}
	log.Printf("listening on %s", cfg.Addr)
	log.Fatal(http.ListenAndServe(cfg.Addr, s.routes()))
}
