"""HTTP API: POST /translate {"text"} -> {"signs": [{"gloss", "nmm"?}]}."""

from __future__ import annotations

import logging

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

from .gloss import Sign
from .llm import LLMTranslator, TranslationError, Translator, load_settings
from .vocab import resolve_vocabulary

log = logging.getLogger("translator")


class TranslateRequest(BaseModel):
    text: str = Field(max_length=10_000)


class TranslateResponse(BaseModel):
    signs: list[Sign]


def default_translator() -> Translator | None:
    settings = load_settings()
    if not settings.configured:
        log.warning("Azure OpenAI is not configured (AZURE_OPENAI_*); /translate will return 503")
        return None
    vocabulary, strict = resolve_vocabulary()
    log.info(
        "translator: Azure OpenAI %r, %d vocabulary glosses%s",
        settings.deployment,
        len(vocabulary),
        " (signer videos only)" if strict else "",
    )
    return LLMTranslator(settings, vocabulary, strict=strict)


def create_app(translator: Translator | None = None) -> FastAPI:
    app = FastAPI(title="siglang translator")
    app.state.translator = translator if translator is not None else default_translator()

    @app.get("/health")
    async def health() -> dict[str, bool]:
        return {"ok": True, "configured": app.state.translator is not None}

    @app.post("/translate", response_model_exclude_none=True)
    async def translate(req: TranslateRequest) -> TranslateResponse:
        tr: Translator | None = app.state.translator
        if tr is None:
            raise HTTPException(503, "translator not configured: set AZURE_OPENAI_* in .env")
        try:
            return TranslateResponse(signs=await tr.translate(req.text))
        except TranslationError as e:
            log.error("translate failed: %s", e)
            raise HTTPException(502, str(e)) from e

    return app
