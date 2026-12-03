"""Sign vocabulary: glosses the avatar lexicon has plus glosses with a signer video clip."""

from __future__ import annotations

import json
import logging
import os
import re
from pathlib import Path

log = logging.getLogger(__name__)

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_LEXICON = ROOT / "web" / "src" / "lexicon.ts"
DEFAULT_MANIFEST = ROOT / "web" / "public" / "signs" / "manifest.json"
_GLOSS_RE = re.compile(r'gloss:\s*"([A-Z0-9-]+)"')


def _lexicon_glosses(path: Path) -> set[str]:
    try:
        return set(_GLOSS_RE.findall(path.read_text(encoding="utf-8")))
    except OSError as e:
        log.warning("cannot read sign lexicon %s (%s)", path, e)
        return set()


def _manifest_glosses(path: Path) -> set[str]:
    if not path.exists():
        return set()
    try:
        clips = json.loads(path.read_text(encoding="utf-8")).get("clips", {})
        return {k.strip().upper() for k in clips} if isinstance(clips, dict) else set()
    except (OSError, ValueError, AttributeError) as e:
        log.warning("cannot read signer-video manifest %s (%s)", path, e)
        return set()


def load_vocabulary(lexicon: Path | None = None, manifest: Path | None = None) -> list[str]:
    lexicon = lexicon or Path(os.environ.get("LEXICON_PATH") or DEFAULT_LEXICON)
    manifest = manifest or Path(os.environ.get("VIDEO_MANIFEST_PATH") or DEFAULT_MANIFEST)
    return sorted(_lexicon_glosses(lexicon) | _manifest_glosses(manifest))

