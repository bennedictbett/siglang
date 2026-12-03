import pytest

from app.gloss import Sign
from app.prompt import FEW_SHOTS
from eval.metrics import aggregate, score_case
from eval.run import HERE, fmt, load_cases, parse_signs

HOLDOUT = HERE / "holdout.json"


def test_parse_signs_and_fmt_roundtrip():
    spec = "YOU[brow-down] NAME[brow-down] WHAT[brow-down] MY THANK-YOU"
    signs = parse_signs(spec)
    assert signs[0] == Sign(gloss="YOU", nmm="brow-down") and signs[3] == Sign(gloss="MY")
    assert fmt(signs) == spec
    assert parse_signs("") == [] and fmt([]) == "(none)"


def test_parse_signs_rejects_garbage():
    with pytest.raises(ValueError):
        parse_signs("you[brow-down]")


def test_score_perfect_and_empty():
    s = parse_signs("YOU[brow-up] WANT[brow-up]")
    assert score_case(s, s).exact_full and score_case(s, s).gloss_sim == 1.0
    assert score_case([], []).exact_full


def test_score_marker_error_keeps_gloss_exact():
    c = score_case(parse_signs("YOU[brow-down] WHAT[brow-down]"), parse_signs("YOU WHAT[brow-down]"))
    assert c.exact_gloss and not c.exact_full
    assert c.nmm_acc == 0.5


def test_score_missing_sign_and_order():
    exp = parse_signs("ME UNDERSTAND NOT[head-shake]")
    c = score_case(exp, parse_signs("ME UNDERSTAND[head-shake]"))
    assert not c.exact_gloss and 0 < c.gloss_sim < 1
    assert c.nmm_acc == pytest.approx(1 / 3)  # only ME matches; UNDERSTAND has a wrong marker, NOT is missing
    assert not score_case(parse_signs("A B"), parse_signs("B A")).exact_gloss


def test_score_expected_empty_but_got_something():
    c = score_case([], parse_signs("HELLO"))
    assert not c.exact_gloss and c.gloss_sim == 0.0 and c.nmm_acc == 0.0


def test_aggregate():
    a = parse_signs("A")
    agg = aggregate([score_case(a, a), score_case(a, parse_signs("B"))])
    assert agg["cases"] == 2 and agg["exact_full"] == 0.5
    assert aggregate([])["cases"] == 0


def test_cases_file_is_valid_and_disjoint_from_few_shots():
    cases = load_cases()
    assert len(cases) >= 30
    shots = {text.lower().strip() for text, _ in FEW_SHOTS}
    holdout = load_cases(path=HOLDOUT)
    assert len(holdout) >= 10
    dev_texts = {c["text"].lower().strip() for c in cases}
    for c in cases + holdout:
        parse_signs(c["signs"])
        assert c["text"].lower().strip() not in shots, f"{c['id']} duplicates a few-shot example"
    for c in holdout:
        assert c["text"].lower().strip() not in dev_texts, f"{c['id']} duplicates a dev case"
    assert {t for c in cases for t in c["tags"]} >= {"question", "negation", "name", "time", "empty"}
