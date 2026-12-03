"""Signer review of the eval cases: export to a sheet, import the corrections, mark cases reviewed.

    python -m eval.review export                       # -> eval/review-cases.csv (open in Excel / Google Sheets)
    python -m eval.review export --cases eval/holdout.json --only-unreviewed
    python -m eval.review import eval/review-cases.csv [--cases eval/cases.json] [--dry-run]

Sheet columns the signer fills in:
  corrected_signs  the right gloss sequence, same notation as current_signs; leave empty to keep it.
                   Use (none) when nothing should be signed. Any value here marks the case reviewed.
  reviewed         yes = "I checked current_signs and it is right" (needed only when corrected_signs is empty)
  notes            optional comment, saved as "review_note" on the case

Import is all or nothing: if any row is invalid nothing is written. Score only the confirmed cases with
`python -m eval.run --reviewed-only`.
"""

from __future__ import annotations

import argparse
import csv
import json
import sys
from pathlib import Path

from app.gloss import BROW_DOWN, BROW_UP, HEAD_NOD, HEAD_SHAKE

from .run import CASES, HERE, fmt, parse_signs

ALLOWED_NMM = {BROW_DOWN, BROW_UP, HEAD_SHAKE, HEAD_NOD}
NONE = "(none)"
COLUMNS = ["id", "tags", "text", "current_signs", "corrected_signs", "reviewed", "notes"]
YES = {"yes", "y", "true", "1", "x", "ok"}


def read_document(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def dump_document(doc: dict) -> str:
    """Same layout as the hand-written files: one case per line."""
    head = [f"  {json.dumps(k)}: {json.dumps(v, ensure_ascii=False)}," for k, v in doc.items() if k != "cases"]
    cases = ",\n".join(f"    {json.dumps(c, ensure_ascii=False)}" for c in doc["cases"])
    return "{\n" + "\n".join(head) + '\n  "cases": [\n' + cases + "\n  ]\n}\n"


def export_rows(cases: list[dict], only_unreviewed: bool = False) -> list[dict]:
    rows = []
    for c in cases:
        if only_unreviewed and c.get("reviewed"):
            continue
        rows.append(
            {
                "id": c["id"],
                "tags": " ".join(c.get("tags", [])),
                "text": c["text"],
                "current_signs": c["signs"] or NONE,
                "corrected_signs": "",
                "reviewed": "yes" if c.get("reviewed") else "",
                "notes": c.get("review_note", ""),
            }
        )
    return rows


def check_signs(spec: str) -> str:
    """Normalised spec for storage ('' for none), or ValueError."""
    spec = " ".join(spec.split())
    if spec == NONE:
        return ""
    signs = parse_signs(spec)
    for s in signs:
        if s.nmm and s.nmm not in ALLOWED_NMM:
            raise ValueError(f"unknown marker [{s.nmm}] (use {', '.join(sorted(ALLOWED_NMM))})")
    return fmt(signs) if signs else ""


def apply_review(cases: list[dict], rows: list[dict]) -> tuple[list[dict], list[str], dict[str, int]]:
    """Returns (updated cases, errors, stats). The input is not modified."""
    by_id = {c["id"]: dict(c) for c in cases}
    errors: list[str] = []
    seen: set[str] = set()
    stats = {"confirmed": 0, "corrected": 0, "untouched": 0}
    for n, row in enumerate(rows, start=2):  # row 1 is the header
        cid = (row.get("id") or "").strip()
        where = f"row {n} ({cid or 'no id'})"
        if cid not in by_id:
            errors.append(f"{where}: unknown case id")
            continue
        if cid in seen:
            errors.append(f"{where}: duplicate id")
            continue
        seen.add(cid)
        case = by_id[cid]
        if (row.get("text") or "").strip() != case["text"].strip():
            errors.append(f"{where}: text differs from the case file; export a fresh sheet")
            continue
        corrected = (row.get("corrected_signs") or "").strip()
        confirmed = (row.get("reviewed") or "").strip().lower() in YES
        note = (row.get("notes") or "").strip()
        if note:
            case["review_note"] = note
        if not corrected and not confirmed:
            stats["untouched"] += 1
            continue
        if corrected:
            try:
                new_signs = check_signs(corrected)
            except ValueError as e:
                errors.append(f"{where}: {e}")
                continue
            stats["corrected" if new_signs != case["signs"] else "confirmed"] += 1
            case["signs"] = new_signs
        else:
            stats["confirmed"] += 1
        case["reviewed"] = True
    return [by_id[c["id"]] for c in cases], errors, stats


def read_sheet(path: Path) -> list[dict]:
    text = path.read_text(encoding="utf-8-sig")
    try:
        dialect = csv.Sniffer().sniff(text.splitlines()[0], delimiters=",;\t")
    except (csv.Error, IndexError):
        dialect = csv.excel
    return list(csv.DictReader(text.splitlines(), dialect=dialect))


def cmd_export(args: argparse.Namespace) -> int:
    cases_file = Path(args.cases)
    rows = export_rows(read_document(cases_file)["cases"], args.only_unreviewed)
    out = Path(args.out) if args.out else HERE / f"review-{cases_file.stem}.csv"
    with out.open("w", encoding="utf-8-sig", newline="") as f:  # BOM so Excel reads UTF-8
        writer = csv.DictWriter(f, fieldnames=COLUMNS)
        writer.writeheader()
        writer.writerows(rows)
    print(f"wrote {len(rows)} cases to {out}")
    return 0


def cmd_import(args: argparse.Namespace) -> int:
    cases_file = Path(args.cases)
    doc = read_document(cases_file)
    rows = read_sheet(Path(args.sheet))
    missing = [c for c in ("id", "text", "corrected_signs") if rows and c not in rows[0]]
    if missing:
        print(f"sheet is missing column(s): {', '.join(missing)}", file=sys.stderr)
        return 2
    updated, errors, stats = apply_review(doc["cases"], rows)
    if errors:
        print("nothing written; fix these rows and import again:", file=sys.stderr)
        for e in errors:
            print(f"  {e}", file=sys.stderr)
        return 1
    reviewed = sum(bool(c.get("reviewed")) for c in updated)
    print(f"{stats['confirmed']} confirmed, {stats['corrected']} corrected, {stats['untouched']} untouched; {reviewed}/{len(updated)} reviewed")
    if args.dry_run:
        print("dry run: nothing written")
        return 0
    doc["cases"] = updated
    cases_file.write_text(dump_document(doc), encoding="utf-8", newline="\n")
    print(f"updated {cases_file}")
    return 0


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd", required=True)
    e = sub.add_parser("export", help="write a sheet for the signer")
    e.add_argument("--cases", default=str(CASES))
    e.add_argument("--out", help="default eval/review-<cases name>.csv")
    e.add_argument("--only-unreviewed", action="store_true")
    e.set_defaults(func=cmd_export)
    i = sub.add_parser("import", help="apply the signer's corrections")
    i.add_argument("sheet")
    i.add_argument("--cases", default=str(CASES))
    i.add_argument("--dry-run", action="store_true")
    i.set_defaults(func=cmd_import)
    args = p.parse_args()
    sys.exit(args.func(args))


if __name__ == "__main__":
    main()
