import csv
import json

import pytest

from eval.review import COLUMNS, apply_review, check_signs, dump_document, export_rows, main, read_sheet
from eval.run import load_cases

CASES = [
    {"id": "a", "tags": ["greeting"], "text": "Hello", "signs": "HELLO"},
    {"id": "b", "tags": ["question", "wh"], "text": "Where is Mary?", "signs": "MARY[brow-down] WHERE[brow-down]"},
    {"id": "c", "tags": ["empty"], "text": "um", "signs": ""},
    {"id": "d", "tags": ["statement"], "text": "Thanks", "signs": "THANK-YOU", "reviewed": True},
]


def row(cid, text, corrected="", reviewed="", notes=""):
    return {"id": cid, "text": text, "corrected_signs": corrected, "reviewed": reviewed, "notes": notes}


def test_export_rows_marks_empty_and_reviewed():
    rows = export_rows(CASES)
    assert [r["id"] for r in rows] == ["a", "b", "c", "d"]
    assert rows[2]["current_signs"] == "(none)" and rows[3]["reviewed"] == "yes" and rows[1]["tags"] == "question wh"
    assert [r["id"] for r in export_rows(CASES, only_unreviewed=True)] == ["a", "b", "c"]


def test_check_signs_normalises_and_validates():
    assert check_signs("  YOU[brow-down]   NAME ") == "YOU[brow-down] NAME"
    assert check_signs("(none)") == ""
    with pytest.raises(ValueError):
        check_signs("you")
    with pytest.raises(ValueError, match="unknown marker"):
        check_signs("YOU[eyebrow]")


def test_apply_confirm_correct_and_untouched():
    rows = [
        row("a", "Hello", reviewed="yes"),
        row("b", "Where is Mary?", corrected="MARY WHERE[brow-down]", notes="brows only on the question word"),
        row("c", "um"),
    ]
    updated, errors, stats = apply_review(CASES, rows)
    assert errors == [] and stats == {"confirmed": 1, "corrected": 1, "untouched": 1}
    by_id = {c["id"]: c for c in updated}
    assert by_id["a"]["reviewed"] is True and by_id["a"]["signs"] == "HELLO"
    assert by_id["b"]["signs"] == "MARY WHERE[brow-down]" and by_id["b"]["review_note"].startswith("brows")
    assert "reviewed" not in by_id["c"]
    assert "reviewed" not in CASES[0]  # input untouched


def test_correcting_to_the_same_signs_counts_as_confirmed_and_none_clears():
    updated, errors, stats = apply_review(CASES, [row("a", "Hello", corrected="HELLO"), row("b", "Where is Mary?", corrected="(none)")])
    assert errors == [] and stats["confirmed"] == 1 and stats["corrected"] == 1
    assert {c["id"]: c for c in updated}["b"]["signs"] == ""


def test_apply_reports_every_bad_row():
    rows = [
        row("zzz", "x", reviewed="yes"),
        row("a", "Hello there", reviewed="yes"),
        row("b", "Where is Mary?", corrected="mary"),
        row("c", "um", reviewed="yes"),
        row("c", "um", reviewed="yes"),
    ]
    _, errors, _ = apply_review(CASES, rows)
    assert len(errors) == 4
    assert "unknown case id" in errors[0] and "text differs" in errors[1] and "bad sign token" in errors[2] and "duplicate" in errors[3]


def test_dump_document_roundtrips_and_keeps_note(tmp_path):
    doc = {"note": "keep me — ünï", "cases": CASES}
    path = tmp_path / "c.json"
    path.write_text(dump_document(doc), encoding="utf-8")
    assert json.loads(path.read_text(encoding="utf-8")) == doc
    assert len(path.read_text(encoding="utf-8").splitlines()) == len(CASES) + 5


def test_export_import_cli_roundtrip(tmp_path, monkeypatch):
    cases = tmp_path / "cases.json"
    cases.write_text(dump_document({"note": "n", "cases": CASES}), encoding="utf-8")
    sheet = tmp_path / "sheet.csv"
    monkeypatch.setattr("sys.argv", ["review", "export", "--cases", str(cases), "--out", str(sheet)])
    with pytest.raises(SystemExit) as e:
        main()
    assert e.value.code == 0
    rows = read_sheet(sheet)
    assert list(rows[0]) == COLUMNS and len(rows) == 4

    # A signer edits the sheet in Excel, which may save it with semicolons.
    for r in rows:
        if r["id"] == "a":
            r["reviewed"] = "Yes"
        if r["id"] == "b":
            r["corrected_signs"] = "MARY WHERE[brow-down]"
    with sheet.open("w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=COLUMNS, delimiter=";")
        w.writeheader()
        w.writerows(rows)

    monkeypatch.setattr("sys.argv", ["review", "import", str(sheet), "--cases", str(cases)])
    with pytest.raises(SystemExit) as e:
        main()
    assert e.value.code == 0
    reviewed = load_cases(path=cases, reviewed_only=True)
    assert [c["id"] for c in reviewed] == ["a", "b", "d"]
    assert next(c for c in reviewed if c["id"] == "b")["signs"] == "MARY WHERE[brow-down]"
    assert len(load_cases(path=cases)) == 4


def test_failed_import_writes_nothing(tmp_path, monkeypatch, capsys):
    cases = tmp_path / "cases.json"
    original = dump_document({"note": "n", "cases": CASES})
    cases.write_text(original, encoding="utf-8")
    sheet = tmp_path / "sheet.csv"
    with sheet.open("w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=COLUMNS)
        w.writeheader()
        w.writerow({"id": "a", "text": "Hello", "reviewed": "yes"})
        w.writerow({"id": "b", "text": "Where is Mary?", "corrected_signs": "bad token"})
    monkeypatch.setattr("sys.argv", ["review", "import", str(sheet), "--cases", str(cases)])
    with pytest.raises(SystemExit) as e:
        main()
    assert e.value.code == 1 and cases.read_text(encoding="utf-8") == original
    assert "row 3 (b)" in capsys.readouterr().err
