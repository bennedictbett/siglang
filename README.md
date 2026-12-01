# SigLang — Voice → Kenyan Sign Language (KSL) 3D avatar

Speak (or type) English; a 3D avatar signs it in KSL.

```
Mic ──► speech-to-text ──► English text ──► KSL gloss ──► sign clips ──► Three.js avatar
        (Azure Whisper or     (server)       (Azure OpenAI   (web/src/      (web/src/avatar.ts)
         browser speech)                      gpt-4.1-mini)   lexicon.ts)
```

> ⚠️ Prototype. The sign animations are rough hand-authored placeholders, **not verified KSL**.

## Run

```bash
# 1. backend (Go 1.22+)
cd server
cp .env.example .env   # fill in your Azure OpenAI values
go run .               # http://localhost:8080

# 2. frontend (Node 22+)
cd web
npm install
npm run dev -- --port 5180   # http://localhost:5180 (proxies /api to :8080)
```

Production: `cd web && npm run build`, then `go run .` in `server/` serves `web/dist` on :8080.

Tests: `cd server && go test ./...` · Typecheck: `cd web && npm run typecheck`

## Configuration (`server/.env`, never commit it)

| Variable | Purpose |
|---|---|
| `AZURE_OPENAI_ENDPOINT` | e.g. `https://<resource>.openai.azure.com` |
| `AZURE_OPENAI_API_KEY` | resource key |
| `AZURE_OPENAI_API_VERSION` | e.g. `2024-12-01-preview` |
| `AZURE_OPENAI_DEPLOYMENT` | chat model for English → KSL gloss (e.g. `gpt-4.1-mini`) |
| `AZURE_OPENAI_TRANSCRIBE_DEPLOYMENT` | speech model (`whisper`, `gpt-4o-mini-transcribe`). Empty = browser speech recognition (Chrome/Edge) |
| `TRANSCRIBE_LANGUAGE` | optional ISO code, e.g. `en` or `sw` |

Without a chat deployment the server uses the word-rule translator in `server/translate.go`.

## Code map

| File | Role |
|---|---|
| `server/main.go` | HTTP API: `GET /api/health`, `POST /api/transcribe` (multipart `audio`), `POST /api/translate` (`{"text"}`) → `{"text","gloss":[...]}` |
| `server/transcribe.go` | Azure OpenAI audio transcription client (`Transcriber` interface) |
| `server/llm.go` | Azure OpenAI chat → KSL gloss, with gloss normalisation + rule fallback |
| `server/translate.go` | `Translator` interface + word-rule fallback |
| `web/src/types.ts` | **Sign data format** (`SignClip`, `Keyframe`, `HandPose`, `Handshape`) |
| `web/src/handshapes.ts` | Handshape library (finger curls, thumb, spread) |
| `web/src/lexicon.ts` | Sign clips per gloss + fingerspelling; `registerSigns()` to load more |
| `web/src/timeline.ts` | Gloss → clip sequence → interpolated timeline (unknown glosses are fingerspelled) |
| `web/src/avatar.ts` | Procedural 3D avatar, two-bone arm IK, articulated fingers |
| `web/src/main.ts` | UI, recording, playback |

## Handoff for the AI engineer (phase 2)

The pipeline runs end to end. The two pluggable parts to improve are:

1. **Translation quality** — `server/llm.go` (`Translator` interface). Improve the prompt with a KSL linguist,
   add few-shot examples, non-manual markers (facial grammar, e.g. `{"gloss":"WHAT","nmm":"brow-down"}`),
   or a fine-tuned model. Keep the output limited to glosses that exist in the sign library (or fingerspell).
2. **Real sign data** — replace `web/src/lexicon.ts` placeholders. Suggested route: record/collect KSL signer
   videos → MediaPipe Holistic/Hands landmarks → convert to `SignClip` JSON (wrist `pos`, hand `rot`,
   per-finger curls) → load via `registerSigns()`. Longer term: retarget to a rigged humanoid (GLB/VRM) with
   face blendshapes instead of the procedural avatar.
3. **Quality** — coarticulation between signs, facial expressions, streaming (sign while the user is still talking).
4. **Validation with the Deaf KSL community** before any real use.

Coordinate conventions for sign data are documented at the top of `web/src/types.ts`.
