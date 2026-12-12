"""Score a saved run against the frozen fixture using the v1.14 citation rubric."""
import argparse
import importlib.util
import json
from pathlib import Path

base = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("space_scores", base.parent / "v1.14" / "score.py")
scoring = importlib.util.module_from_spec(spec)
spec.loader.exec_module(scoring)

parser = argparse.ArgumentParser()
parser.add_argument("report", type=Path)
parser.add_argument("output", type=Path)
args = parser.parse_args()
raw = json.loads(args.report.read_text())
fixture_name = {"v1171": "spaces.json", "v1171-confirmation": "confirmation.json"}[raw["suite"]]
fixture = json.loads((base / fixture_name).read_text())
rows = scoring.score(raw, {c["id"]: c for c in fixture["cases"]}, {d["id"]: d for d in fixture["documents"]})
summary = {}
for prefix in ["S1", "S2"]:
    records = [r for r in rows if r["id"].startswith(prefix)]
    supported = [r for r in records if r["facts"]]
    summary[prefix] = dict(
        total=len(records),
        passed=sum(r["passed"] for r in records),
        answered=sum(all(f["answered"] for f in r["facts"]) for r in supported),
        answerable=len(supported),
        gotContext=sum(all(r["retrieved"]) for r in supported),
        cited=sum(f["cited"] for r in supported for f in r["facts"]),
        claims=sum(len(r["facts"]) for r in supported),
        foreignSources=sum(r["outOfScope"] for r in records),
        failures=sum(bool(r["error"]) for r in records),
    )
result = dict(summary=summary, model=raw["models"]["chat"], mode=raw["mode"],
              rawStatus=raw["status"], requestCount=raw["usage"]["httpAttempts"], records=rows)
args.output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n")
print(json.dumps(summary))
