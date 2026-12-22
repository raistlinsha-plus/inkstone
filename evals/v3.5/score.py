"""Read the unfiltered cargo test log on stdin. No model calls or dependencies."""

import json
import math
import sys
from pathlib import Path

MODES = ("plain", "fusion", "full")


def summarize(rows, baseline):
    positive = [row for row in rows if row["answerable"]]
    negative = [row for row in rows if not row["answerable"]]
    complete = {r["id"] for r in positive if r["complete"]}
    direct = [r for r in rows if r["correct"] is not None]
    assisted = [r for r in rows if r["after_choice"] is not None]
    kinds = sorted({r["kind"] for r in positive})
    return {
        "positive": len(positive),
        "complete": len(complete),
        "quotes": sum(r["covered"] for r in positive if not r["candidate"]),
        "required": sum(r["required"] for r in positive),
        "fused": sum(r["fused"] for r in rows),
        "direct": len(direct),
        "correct_complete": sum(r["correct"] and r["complete"] for r in direct),
        "incorrect_or_incomplete": [r["id"] for r in direct if not r["correct"] or not r["complete"]],
        "partial": [r["id"] for r in rows if r["status"] == "partial"],
        "candidates": [r["id"] for r in rows if r["candidate"]],
        "namesake_trials": len(assisted),
        "correct_after_choice": sum(r["after_choice"] for r in assisted),
        "gained_vs_plain": sorted(complete - baseline),
        "lost_vs_plain": sorted(baseline - complete),
        "complete_by_kind": {k: sum(r["complete"] for r in positive if r["kind"] == k) for k in kinds},
        "negative": len(negative),
        "negative_empty": sum(r["sources"] == 0 for r in negative),
        "negative_direct": [r["id"] for r in negative if r["correct"] is not None],
        "withdrawn": [r["id"] for r in rows if r["withdrawn"]],
        "stale": [r["id"] for r in rows if r["stale"]],
    }


def timings(rows):
    values = sorted(r["us"] for r in rows)
    return {f"p{p}_us": values[math.ceil(len(values) * p / 100) - 1] for p in (50, 95)}


def score(lines):
    tagged = {"INPUT": [], "GRAPH": [], "CASE": []}
    for line in lines:
        _, found, part = line.partition("KG35_")
        if found:
            tag, payload = part.split(" ", 1)
            tagged[tag].append(json.loads(payload))
    [params] = tagged["INPUT"]
    [graph] = tagged["GRAPH"]
    fixture = Path(__file__).with_name("manifest.json")
    manifest = json.loads(fixture.read_text(encoding="utf-8"))
    if params["hash"] != manifest["files"]["museum.json"]:
        raise ValueError("unexpected corpus")
    expected = {(round_, mode, f"Q{i:03}") for mode in MODES for round_ in range(3) for i in range(1, 101)}
    actual = {(r["round"], r["mode"], r["id"]) for r in tagged["CASE"]}
    if actual != expected or len(tagged["CASE"]) != len(expected):
        raise ValueError("expected one complete run (900 paired rows)")
    result = {"input": params, "graph": graph, "rounds": []}
    for round_ in range(3):
        batch = [r for r in tagged["CASE"] if r["round"] == round_]
        baseline = {r["id"] for r in batch if r["mode"] == "plain" and r["complete"]}
        result["rounds"].append({m: summarize([r for r in batch if r["mode"] == m], baseline) for m in MODES})
    if all(row == result["rounds"][0] for row in result["rounds"]):
        result["identical_counts_all_rounds"] = result.pop("rounds")[0]
    for key, rounds in [("first_pass", (0,)), ("repeated", (1, 2))]:
        result[key] = {
            mode: timings([r for r in tagged["CASE"] if r["mode"] == mode and r["round"] in rounds])
            for mode in MODES
        }
    return result


if __name__ == "__main__":
    print(json.dumps(score(sys.stdin), indent=2, ensure_ascii=False))
