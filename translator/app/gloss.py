"""Sign data model and gloss normalisation shared by the prompt, LLM client and API."""

from __future__ import annotations

from pydantic import BaseModel

# Non-manual markers (facial/head grammar) the avatar may be asked to perform.
BROW_DOWN = "brow-down"  # WH-questions
BROW_UP = "brow-up"  # yes/no questions
HEAD_SHAKE = "head-shake"  # negation
HEAD_NOD = "head-nod"  # affirmation
VALID_NMM = frozenset({BROW_DOWN, BROW_UP, HEAD_SHAKE, HEAD_NOD})

FIXED_COMPOUNDS = frozenset({"THANK-YOU"})
GLOSS_ALIASES = {"YOUR": "YOU", "YOURS": "YOU", "I": "ME", "MINE": "MY"}


class Sign(BaseModel):
    gloss: str
    nmm: str | None = None


def normalize_gloss(raw: str) -> list[str]:
    """Uppercase a token, split accidental compounds (MY-FRIEND) and apply pronoun aliases."""
    token = "-".join(raw.split()).upper()
    parts = [token] if token in FIXED_COMPOUNDS else [p for p in token.split("-") if p]
    return [GLOSS_ALIASES.get(p, p) for p in parts]


def normalize_signs(raw: list[Sign]) -> list[Sign]:
    """Normalise glosses and keep only known markers.

    A marker on a token that splits into several signs is copied to each part.
    """
    out: list[Sign] = []
    for sign in raw:
        nmm = (sign.nmm or "").strip().lower()
        nmm = nmm if nmm in VALID_NMM else None
        out.extend(Sign(gloss=g, nmm=nmm) for g in normalize_gloss(sign.gloss))
    return out
