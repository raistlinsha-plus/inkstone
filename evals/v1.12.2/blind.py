"""Mask answer origin; preserve both the content verdict and successful delivery."""
import argparse
import hashlib
import hmac
import json
import runpy
import tempfile
from pathlib import Path


def rows(path):
    return [json.loads(line) for line in path.read_text().splitlines() if line]


def score(review, root, name, questions):
    # A stopped stream can contain a substantively correct answer. Preserve the
    # independent content grade and count the interruption against the release gate.
    salt = (root / "blind-salt").read_bytes()
    grades = {g["key"]: g for g in rows(root / "grades.jsonl")}
    cases = {q["id"]: q for q in json.loads(questions.read_text())}
    scope_errors = {entry: [] for entry in ("standalone", "sidebar")}
    observed = {}
    corrected = []
    with tempfile.TemporaryDirectory() as tmp:
        stage = Path(tmp)
        (stage / "blind-salt").write_bytes(salt)
        for entry in ("standalone", "sidebar"):
            path = root / f"{name}-{entry}.jsonl"
            (stage / path.name).symlink_to(path.resolve())
            for r in rows(path):
                key = hmac.new(salt, f'{entry} {name} {r["id"]}'.encode(), hashlib.sha256).hexdigest()[:12]
                grade = grades[key]
                if cases[r["id"]]["group"] in ("general", "history"):
                    attempts = r["contextReceipt"]["attempts"]
                    if any(a["service"] == "answer" and any((a.get("sources") or {}).values()) for a in attempts):
                        scope_errors[entry].append(r["id"])
                observed[(entry, r["id"])] = grade["pass"]
                interrupted = r.get("finish") in ("interrupted", "partial", "cancelled", "provider_error", "error") or r.get("candidateStatus") in ("failed", "stopped")
                if interrupted and grade["pass"]:
                    grade = dict(grade, **{"pass": False, "reason": grade["reason"] + " 传输记录显示未正常结束，完整首答计为失败。"})
                corrected.append(grade)
        assert len(corrected) == len(grades)
        (stage / "grades.jsonl").write_text("".join(json.dumps(g,ensure_ascii=False)+"\n" for g in corrected))
        review("score", stage)
        for result in ("quality-summary", "quality-results"):
            filename = result + ".json"
            data = json.loads((stage / filename).read_text())
            if result == "quality-results":
                for row in data:
                    row["blindContentPassed"] = observed[row["entry"], row["id"]]
                    row["outOfScopeSourcesSent"] = row["id"] in scope_errors[row["entry"]]
            else:
                for entry, stats in data[name].items():
                    stats["unrelatedSourceCount"] = len(scope_errors[entry])
                    stats["unrelatedSourceCases"] = scope_errors[entry]
                    stats["blindContentPasses"] = sum(passed for (kind, _), passed in observed.items() if kind == entry)
            (root / filename).write_text(json.dumps(data,ensure_ascii=False,indent=2)+"\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("prepare", "score"))
    parser.add_argument("reports", type=Path)
    parser.add_argument("--confirmation", action="store_true")
    args = parser.parse_args()
    folder = Path(__file__).resolve().parent
    review = runpy.run_path(str(folder.parent / "v1.11.3" / "blind.py"))["run"]
    name = "confirmation" if args.confirmation else "new"
    questions = "confirmation.json" if args.confirmation else "questions.json"
    review.__globals__["registry"] = {name: folder / questions}
    if args.action == "prepare":
        review("prepare", args.reports)
    else:
        score(review, args.reports, name, folder / questions)
