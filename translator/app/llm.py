"""Azure OpenAI chat client that turns English into KSL signs."""

from __future__ import annotations

import json
import os
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol

from dotenv import load_dotenv
from openai import AsyncAzureOpenAI

from .gloss import Clause, Sign, signs_from_clauses
from .prompt import build_messages

ROOT = Path(__file__).resolve().parents[1]


class TranslationError(Exception):
    pass


class Translator(Protocol):
    async def translate(self, text: str) -> list[Sign]: ...


@dataclass(frozen=True)
class Settings:
    endpoint: str
    api_key: str
    api_version: str
    deployment: str

    @property
    def configured(self) -> bool:
        return bool(self.endpoint and self.api_key and self.deployment)


def load_settings() -> Settings:
    # Real environment wins; translator/.env, then the Go server's .env, fill the gaps.
    load_dotenv(ROOT / ".env")
    load_dotenv(ROOT.parent / "server" / ".env")
    return Settings(
        endpoint=os.environ.get("AZURE_OPENAI_ENDPOINT", "").rstrip("/"),
        api_key=os.environ.get("AZURE_OPENAI_API_KEY", ""),
        api_version=os.environ.get("AZURE_OPENAI_API_VERSION", "2024-12-01-preview"),
        deployment=os.environ.get("AZURE_OPENAI_DEPLOYMENT", ""),
    )


class LLMTranslator:
    def __init__(
        self, settings: Settings, vocabulary: list[str], client: AsyncAzureOpenAI | None = None, strict: bool = False
    ):
        self.deployment = settings.deployment
        self.vocabulary = vocabulary
        self.strict = strict
        self.client = client or AsyncAzureOpenAI(
            azure_endpoint=settings.endpoint,
            api_key=settings.api_key,
            api_version=settings.api_version,
            timeout=20,
            max_retries=1,
        )

    async def translate(self, text: str) -> list[Sign]:
        if not text.strip():
            return []
        try:
            resp = await self.client.chat.completions.create(
                model=self.deployment,
                messages=build_messages(self.vocabulary, text, self.strict),
                temperature=0,
                response_format={"type": "json_object"},
            )
            content = resp.choices[0].message.content or ""
            data = json.loads(content)
            clauses = [Clause.model_validate(c) for c in data["clauses"]]
        except Exception as e:  # network, auth, bad JSON: the caller decides how to degrade
            raise TranslationError(f"{type(e).__name__}: {e}") from e
        return signs_from_clauses(clauses)
