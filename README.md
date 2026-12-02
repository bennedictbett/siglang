# SigLang — Voice → Kenyan Sign Language (KSL) 3D avatar

Speak (or type) English; a 3D avatar signs it in KSL.

- **🔴 Live** — hands-free: keep talking; each phrase is translated when you pause and appended to the signing
  (Chrome/Edge speech recognition). The avatar speeds up slightly if it falls behind.
- **🎤 Speak** — record one utterance, then sign it. **Type** — sign typed text.

```
Mic ──► speech-to-text ──► English text ──► KSL gloss ──► sign clips ──► Three.js avatar
        (Azure Whisper or     (Go server)    (Python service  (web/src/      (web/src/avatar.ts)
         browser speech)                      → Azure OpenAI)  lexicon.ts)
```

> ⚠️ Prototype. The sign animations are rough hand-authored placeholders, **not verified KSL**.

## Run

```bash
# 1. translator service (Python 3.11+) — English → KSL gloss + facial markers
cd translator
python -m venv .venv && .venv/Scripts/activate   # macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:create_app --factory --port 8000

# 2. backend (Go 1.22+)
cd server
cp .env.example .env   # fill in your Azure OpenAI values, keep TRANSLATOR_URL=http://127.0.0.1:8000
go run .               # http://localhost:8080

# 3. frontend (Node 22+)
cd web
npm install
npm run dev -- --port 5180   # http://localhost:5180 (proxies /api to :8080)
```

Production: `cd web && npm run build`, then `go run .` in `server/` serves `web/dist` on :8080.

Tests: `cd server && go test ./...` · `cd translator && python -m pytest` · Typecheck: `cd web && npm run typecheck`

Translation eval (calls Azure, needs the same `.env`): `cd translator && python -m eval.run`. It scores `eval/cases.json` against the live prompt/model and compares with `eval/baseline.json`. Use `--tag question` for a subset, `--fail-under 0.9` to gate on `exact_full`, and `--update-baseline` to accept a run. The expected answers are not signer-verified.

## Configuration (`server/.env`, never commit it)

The Python service reads the same `server/.env` (a `translator/.env` takes precedence if present).

| Variable | Purpose |
|---|---|
| `AZURE_OPENAI_ENDPOINT` | e.g. `https://<resource>.openai.azure.com` |
| `AZURE_OPENAI_API_KEY` | resource key |
| `AZURE_OPENAI_API_VERSION` | e.g. `2024-12-01-preview` |
| `AZURE_OPENAI_DEPLOYMENT` | chat model for English → KSL gloss (e.g. `gpt-4.1-mini`), used by the Python service |
| `AZURE_OPENAI_TRANSCRIBE_DEPLOYMENT` | speech model (`whisper`, `gpt-4o-mini-transcribe`). Empty = browser speech recognition (Chrome/Edge) |
| `TRANSCRIBE_LANGUAGE` | optional ISO code, e.g. `en` or `sw` |
| `TRANSLATOR_URL` | Python translator, e.g. `http://127.0.0.1:8000`. Empty = word-rule translator only |
| `LEXICON_PATH` | optional; sign lexicon the Python service reads its vocabulary from (default `web/src/lexicon.ts`) |

If `TRANSLATOR_URL` is empty, or the service is down or errors, the Go server uses the word-rule translator in `server/translate.go`.

## Code map

| File | Role |
|---|---|
| `server/main.go` | HTTP API: `GET /api/health`, `POST /api/transcribe` (multipart `audio`), `POST /api/translate` (`{"text"}`) → `{"text","gloss":[...],"signs":[{"gloss","nmm"?}]}` |
| `server/remote.go` | Client for the Python translator service, with rule fallback |
| `server/gloss.go` | `Sign` type, allowed non-manual markers, gloss normalisation |
| `server/transcribe.go` | Azure OpenAI audio transcription client (`Transcriber` interface) |
| `server/translate.go` | `Translator` interface + word-rule fallback |
| `translator/app/main.py` | FastAPI: `POST /translate` (`{"text"}`) → `{"signs":[{"gloss","nmm"?}]}`, `GET /health` |
| `translator/app/prompt.py` | KSL gloss system prompt, few-shot examples (`brow-down`, `brow-up`, `head-shake`, `head-nod` markers) |
| `translator/app/llm.py` | Azure OpenAI chat client, settings, error wrapping |
| `translator/app/gloss.py`, `vocab.py` | Gloss normalisation; vocabulary parsed from `web/src/lexicon.ts` |
| `translator/eval/` | Eval harness: `cases.json` (test set), `metrics.py` (scoring), `run.py` (runner), `baseline.json` |
| `web/src/types.ts` | **Sign data format** (`SignClip`, `Keyframe`, `HandPose`, `Handshape`) |
| `web/src/handshapes.ts` | Handshape library (finger curls, thumb, spread) |
| `web/src/lexicon.ts` | Sign clips per gloss + fingerspelling; `registerSigns()` to load more |
| `web/src/timeline.ts` | Gloss → clip sequence → interpolated timeline (unknown glosses are fingerspelled) |
| `web/src/vrmAvatar.ts` | Loads `web/public/avatar.vrm` (VRM 1.0, e.g. from VRoid Studio) and drives its arms (IK), fingers, head and facial expressions from the sign data; facial markers map to `angry`/`surprised` expressions and head nods/shakes |
| `web/src/avatar.ts` | Procedural fallback avatar used when no VRM is present; also exports the two-bone IK solver |
| `web/public/avatar.vrm` | The signer avatar (made in VRoid Studio). Replace it to change the character; keep full finger bones |
| `web/src/main.ts` | UI, recording, playback |

## Handoff for the AI engineer (phase 2)

The pipeline runs end to end. The two pluggable parts to improve are:

1. **Translation quality** — `translator/app/prompt.py` (Python service). Improve the prompt with a KSL linguist,
   add few-shot examples, non-manual markers (facial grammar, e.g. `{"gloss":"WHAT","nmm":"brow-down"}`),
   or a fine-tuned model. Keep the output limited to glosses that exist in the sign library (or fingerspell).
2. **Real sign data** — replace `web/src/lexicon.ts` placeholders. Suggested route: record/collect KSL signer
   videos → MediaPipe Holistic/Hands landmarks → convert to `SignClip` JSON (wrist `pos`, hand `rot`,
   per-finger curls) → load via `registerSigns()`. Longer term: retarget to a rigged humanoid (GLB/VRM) with
   face blendshapes instead of the procedural avatar.
3. **Quality** — coarticulation between signs, facial expressions, streaming (sign while the user is still talking).
4. **Validation with the Deaf KSL community** before any real use.

Coordinate conventions for sign data are documented at the top of `web/src/types.ts`.
