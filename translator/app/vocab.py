"""Sign vocabulary, read from the frontend lexicon so there is a single source of truth."""

from __future__ import annotations

import logging
import os
import re
from pathlib import Path

log = logging.getLogger(__name__)

DEFAULT_LEXICON = Path(__file__).resolve().parents[2] / "web" / "src" / "lexicon.ts"
_GLOSS_RE = re.compile(r'gloss:\s*"([A-Z0-9-]+)"')


def load_vocabulary(path: Path | None = None) -> list[str]:
    path = path or Path(os.environ.get("LEXICON_PATH") or DEFAULT_LEXICON)
    try:
        text = path.read_text(encoding="utf-8")
    except OSError as e:
        log.warning("cannot read sign lexicon %s (%s); prompt will have no vocabulary", path, e)
        return []
    return sorted(set(_GLOSS_RE.findall(text)))
