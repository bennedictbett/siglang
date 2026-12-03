"""Run the translation eval set against the real model and score it.

    python -m eval.run                      # score and compare with eval/baseline.json
    python -m eval.run --update-baseline    # accept this run as the new baseline
    python -m eval.run --fail-under 0.8     # exit 1 if exact_full drops below 0.8
    python -m eval.run --tag question       # only cases with this tag
    python -m eval.run --reviewed-only      # only signer-confirmed cases (see eval/review.py)
    python -m eval.run --cases eval/holdout.json   # held-out set (own baseline)

Uses the same prompt and model settings as the service (translator/.env or server/.env).
"""

from __future__ import annotations

import argparse
import asyncio
import json
import re
import sys
import time
from dataclasses import asdict
from pathlib import Path

from app.gloss import Sign
from app.llm import LLMTranslator, TranslationError, load_settings
from app.vocab import resolve_vocabulary

from .metrics import CaseScore, aggregate, score_case

HERE = Path(__file__).parent
CASES = HERE / "cases.json"
RESULTS = HERE / "results"


def baseline_path(cases_file: Path) -> Path:
    """cases.json -> baseline.json; holdout.json -> baseline-holdout.json."""
    return HERE / ("baseline.json" if cases_file.name == "cases.json" else f"baseline-{cases_file.stem}.json")

_TOKEN = re.compile(r"^([A-Z0-9-]+)(?:\[([a-z-]+)\])?$")
METRICS = ("exact_gloss", "exact_full", "gloss_sim", "nmm_acc")


def parse_signs(spec: str) -> list[Sign]:
    """'YOU[brow-down] NAME' -> [Sign(YOU, brow-down), Sign(NAME)]."""
    signs = []
    for tok in spec.split():
        m = _TOKEN.match(tok)
        if not m:
            raise ValueError(f"bad sign token {tok!r}")
        signs.append(Sign(gloss=m[1], nmm=m[2]))
    return signs


def fmt(signs: list[Sign]) -> str:
    return " ".join(f"{s.gloss}[{s.nmm}]" if s.nmm else s.gloss for s in signs) or "(none)"


def load_cases(tags: set[str] | None = None, path: Path = CASES, reviewed_only: bool = False) -> list[dict]:
    cases = json.loads(path.read_text(encoding="utf-8"))["cases"]
    ids = [c["id"] for c in cases]
    if len(ids) != len(set(ids)):
        raise ValueError("duplicate case ids in cases.json")
    return [c for c in cases if (not tags or tags & set(c.get("tags", []))) and (not reviewed_only or c.get("reviewed"))]


async def run_case(translator: LLMTranslator, case: dict, sem: asyncio.Semaphore) -> dict:
    expected = parse_signs(case["signs"])
    async with sem:
        try:
            got, error = await translator.translate(case["text"]), None
        except TranslationError as e:
            got, error = [], str(e)
    score = score_case(expected, got) if error is None else CaseScore(False, False, 0.0, 0.0)
    return {
        "id": case["id"],
        "tags": case.get("tags", []),
        "text": case["text"],
        "expected": fmt(expected),
        "got": fmt(got),
        "error": error,
        "score": asdict(score),
    }


def summarize(results: list[dict]) -> dict[str, float]:
    return aggregate([CaseScore(**r["score"]) for r in results])


def by_tag(results: list[dict]) -> dict[str, dict[str, float]]:
    tags = sorted({t for r in results for t in r["tags"]})
    return {t: aggregate([CaseScore(**r["score"]) for r in results if t in r["tags"]]) for t in tags}


def print_report(results: list[dict], baseline: dict | None) -> None:
    for r in results:
        if r["score"]["exact_full"]:
            continue
        print(f"\nFAIL {r['id']}: {r['text']!r}")
        print(f"  expected: {r['expected']}")
        print(f"  got:      {r['got']}" + (f"   ERROR {r['error']}" if r["error"] else ""))

    total = summarize(results)
    print(f"\n{'metric':<14}{'now':>8}" + (f"{'baseline':>10}{'delta':>8}" if baseline else ""))
    for m in METRICS:
        line = f"{m:<14}{total[m]:>8.3f}"
        if baseline:
            old = baseline["overall"][m]
            line += f"{old:>10.3f}{total[m] - old:>+8.3f}"
        print(line)
    print(f"\n{'tag':<14}{'cases':>6}{'exact_full':>12}{'nmm_acc':>9}")
    for tag, agg in by_tag(results).items():
        print(f"{tag:<14}{int(agg['cases']):>6}{agg['exact_full']:>12.2f}{agg['nmm_acc']:>9.2f}")
    if baseline:
        old = {r["id"]: r["score"]["exact_full"] for r in baseline["results"]}
        regressed = [r["id"] for r in results if old.get(r["id"]) and not r["score"]["exact_full"]]
        fixed = [r["id"] for r in results if old.get(r["id"]) is False and r["score"]["exact_full"]]
        if regressed:
            print(f"\nRegressed vs baseline: {', '.join(regressed)}")
        if fixed:
            print(f"Fixed vs baseline:     {', '.join(fixed)}")


async def main_async(args: argparse.Namespace) -> int:
    settings = load_settings()
    if not settings.configured:
        print("Azure OpenAI is not configured: set AZURE_OPENAI_* in translator/.env or server/.env", file=sys.stderr)
        return 2
    cases_file = Path(args.cases)
    cases = load_cases(set(args.tag) if args.tag else None, cases_file, args.reviewed_only)
    if not cases:
        print("no cases selected" + (" (none are marked reviewed yet; see eval/review.py)" if args.reviewed_only else ""), file=sys.stderr)
        return 2
    reviewed = sum(bool(c.get("reviewed")) for c in cases)
    print(f"{reviewed}/{len(cases)} selected cases are signer-reviewed" + ("" if reviewed else " (scores are consistency with the prompt rules only)"))

    vocabulary, strict = resolve_vocabulary()
    translator = LLMTranslator(settings, vocabulary, strict=strict)
    sem = asyncio.Semaphore(args.concurrency)
    started = time.time()
    results = await asyncio.gather(*(run_case(translator, c, sem) for c in cases))
    elapsed = time.time() - started

    baseline_file = baseline_path(cases_file)
    baseline = json.loads(baseline_file.read_text(encoding="utf-8")) if baseline_file.exists() else None
    print_report(results, baseline)
    print(f"\n{len(results)} cases in {elapsed:.1f}s, model {settings.deployment!r}")

    payload = {
        "model": settings.deployment,
        "overall": summarize(results),
        "results": results,
    }
    RESULTS.mkdir(exist_ok=True)
    (RESULTS / f"{time.strftime('%Y%m%d-%H%M%S')}.json").write_text(json.dumps(payload, indent=2), encoding="utf-8")
    if args.update_baseline:
        if args.tag or args.reviewed_only:
            print("refusing to save a baseline from a --tag / --reviewed-only subset", file=sys.stderr)
            return 2
        baseline_file.write_text(json.dumps(payload, indent=2), encoding="utf-8")
        print(f"baseline saved to {baseline_file}")

    if args.fail_under is not None and payload["overall"]["exact_full"] < args.fail_under:
        print(f"exact_full {payload['overall']['exact_full']:.3f} < {args.fail_under}", file=sys.stderr)
        return 1
    return 0


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--cases", default=str(CASES), help="cases file (default eval/cases.json; try eval/holdout.json)")
    p.add_argument("--tag", action="append", help="only run cases with this tag (repeatable)")
    p.add_argument("--reviewed-only", action="store_true", help="only cases a signer has confirmed (see eval/review.py)")
    p.add_argument("--concurrency", type=int, default=4)
    p.add_argument("--update-baseline", action="store_true")
    p.add_argument("--fail-under", type=float, help="exit 1 if overall exact_full is below this")
    sys.exit(asyncio.run(main_async(p.parse_args())))


if __name__ == "__main__":
    main()
