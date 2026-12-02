"""Scoring for English -> KSL sign translation. Pure functions, no network."""

from __future__ import annotations

from dataclasses import dataclass
from difflib import SequenceMatcher

from app.gloss import Sign


@dataclass(frozen=True)
class CaseScore:
    exact_gloss: bool  # same glosses in the same order
    exact_full: bool  # same glosses and same non-manual markers
    gloss_sim: float  # 0..1 order-aware similarity of the gloss sequences
    nmm_acc: float  # share of expected signs matched with the right marker (1.0 if none expected)


def _glosses(signs: list[Sign]) -> list[str]:
    return [s.gloss for s in signs]


def _marker(s: Sign) -> str:
    return s.nmm or ""


def score_case(expected: list[Sign], got: list[Sign]) -> CaseScore:
    exp_g, got_g = _glosses(expected), _glosses(got)
    if not exp_g and not got_g:
        return CaseScore(True, True, 1.0, 1.0)

    matcher = SequenceMatcher(None, exp_g, got_g, autojunk=False)
    nmm_hits = 0
    for block in matcher.get_matching_blocks():
        for k in range(block.size):
            if _marker(expected[block.a + k]) == _marker(got[block.b + k]):
                nmm_hits += 1
    exact_gloss = exp_g == got_g
    return CaseScore(
        exact_gloss=exact_gloss,
        exact_full=exact_gloss and all(_marker(e) == _marker(g) for e, g in zip(expected, got)),
        gloss_sim=matcher.ratio(),
        nmm_acc=nmm_hits / len(expected) if expected else 0.0,
    )


def aggregate(scores: list[CaseScore]) -> dict[str, float]:
    n = len(scores)
    if n == 0:
        return {"cases": 0, "exact_gloss": 0.0, "exact_full": 0.0, "gloss_sim": 0.0, "nmm_acc": 0.0}
    return {
        "cases": n,
        "exact_gloss": sum(s.exact_gloss for s in scores) / n,
        "exact_full": sum(s.exact_full for s in scores) / n,
        "gloss_sim": sum(s.gloss_sim for s in scores) / n,
        "nmm_acc": sum(s.nmm_acc for s in scores) / n,
    }
