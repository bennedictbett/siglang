"""Sign data model and gloss/marker derivation shared by the prompt, LLM client and API.

The model only decides glosses and clause types. Non-manual markers (facial/head grammar)
are derived here so they are applied consistently to every sign.
"""

from __future__ import annotations

from pydantic import BaseModel

# Non-manual markers the avatar may be asked to perform.
BROW_DOWN = "brow-down"  # WH-questions
BROW_UP = "brow-up"  # yes/no questions
HEAD_SHAKE = "head-shake"  # negation
HEAD_NOD = "head-nod"  # affirmation

WH_QUESTION = "wh-question"
YN_QUESTION = "yn-question"
STATEMENT = "statement"
QUESTION_MARKER = {WH_QUESTION: BROW_DOWN, YN_QUESTION: BROW_UP}

FIXED_COMPOUNDS = frozenset({"THANK-YOU"})
GLOSS_ALIASES = {"YOUR": "YOU", "YOURS": "YOU", "I": "ME", "MINE": "MY", "HOUSE": "HOME"}
NEGATION_GLOSSES = frozenset({"NOT", "NO"})


class Sign(BaseModel):
    gloss: str
    nmm: str | None = None


class Clause(BaseModel):
    kind: str = STATEMENT  # unknown kinds are treated as statements
    glosses: list[str]


def normalize_gloss(raw: str) -> list[str]:
    """Uppercase a token, split accidental compounds (MY-FRIEND) and apply aliases."""
    token = "-".join(raw.split()).upper()
    parts = [token] if token in FIXED_COMPOUNDS else [p for p in token.split("-") if p]
    return [GLOSS_ALIASES.get(p, p) for p in parts]


def marker_for(gloss: str, question: str | None) -> str | None:
    """Negation and affirmation signs carry their own marker; other signs take the clause's."""
    if gloss in NEGATION_GLOSSES:
        return HEAD_SHAKE
    if gloss == "YES" and question is None:
        return HEAD_NOD
    return question


def signs_from_clauses(clauses: list[Clause]) -> list[Sign]:
    out: list[Sign] = []
    for clause in clauses:
        question = QUESTION_MARKER.get(clause.kind)
        for raw in clause.glosses:
            out.extend(Sign(gloss=g, nmm=marker_for(g, question)) for g in normalize_gloss(raw))
    return out
