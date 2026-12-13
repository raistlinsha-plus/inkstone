#!/usr/bin/env python3
"""Verify the checked-in evidence, or explicitly replay the synthetic panel on macOS."""
import argparse
import concurrent.futures
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]


def read(name):
    return json.loads((HERE / name).read_text(encoding="utf-8"))


def check(ok, why):
    if not ok:
        raise ValueError(why)


def data(group):
    fixture = read("transfer.json" if group == "transfer" else "panel.json")
    if group == "main":
        fixture["cases"].extend(read("controls.json"))
    return fixture


def validate(report, group):
    fixture = data(group)
    cases = {c["id"]: c for c in fixture["cases"]}
    spaces = {s["id"]: {n["id"] for n in s["notes"]} for s in fixture["spaces"]}
    notes = {n["id"]: n["body"] for s in fixture["spaces"] for n in s["notes"]}
    check(len(cases) == (18 if group == "main" else 10), "unexpected fixture")
    if "checkOnly" in report:
        key = "D05" if group == "main" else "X03"
        check(report["checkOnly"] == key, "unexpected follow-up")
        cases = {key: cases[key]}
    check(list(cases) == [row["id"] for row in report["results"]], "missing or repeated question")
    for name, expected in report["inputs"].items():
        check(name in ("panel.json", "controls.json", "transfer.json", "RUBRIC.md"), name)
        check(hashlib.sha256((HERE / name).read_bytes()).hexdigest() == expected, name)
    for row in report["results"]:
        key = row["id"]
        case = cases[key]
        allowed = set(case["docs"]) or spaces[case["space"]]
        check(set(case["required"]) <= allowed <= spaces[case["space"]], key)
        check(row["grade"] in ("完整", "部分", "未完成") and row["review"], key)
        used = set()
        for source in row["sources"]:
            doc = source["doc"]
            check(doc in allowed, f"{key} out-of-scope citation")
            start, end = source["span"]
            text = notes[doc]
            check(0 <= start < end <= len(text), key)
            lines = [text.count("\n", 0, offset) + 1 for offset in (start, end - 1)]
            check(lines == source["lines"], f"{key} invalid source range")
            if re.search(r"\[" + str(source["n"]) + r"\]", row["answer"]):
                used.add(doc)
        if row["grade"] == "完整":
            check(set(case["required"]) <= used, f"{key} missing cited document")
    if "embeddingModel" in report:
        print("Query embedding HTTP success:", sum(
            200 in row["queryEmbeddingStatus"] for row in report["results"]))
    if "checkOnly" in report:
        print(report["version"], "follow-up", report["checkOnly"], report["results"][0]["grade"])
        return
    for label, ids in (("main", set(list(cases)[:16])), ("controls", set(list(cases)[16:]))):
        if ids:
            grades = [r["grade"] for r in report["results"] if r["id"] in ids]
            print(report["version"], "transfer" if group == "transfer" else label,
                  {grade: grades.count(grade) for grade in ("完整", "部分", "未完成")})


def build(ref, work):
    commit = subprocess.check_output(
        ["git", "rev-parse", "--verify", "--end-of-options", ref + "^{commit}"],
        cwd=REPO, text=True).strip()
    source = work / commit
    source.mkdir()
    archive = source / "tree.tar"
    subprocess.run(["git", "archive", "-o", archive, commit], cwd=REPO, check=True)
    subprocess.run(["tar", "-xf", archive], cwd=source, check=True)
    tests = source / "src-tauri/src/release_panel_tests.rs"
    with tests.open("a", encoding="utf-8") as handle:
        handle.write('\ninclude!("panel_replay.rs");\n')
    (tests.parent / "panel_replay.rs").write_bytes((HERE / "panel.rs").read_bytes())
    env = dict(os.environ, CARGO_TARGET_DIR=str(work / "target"), CARGO_PROFILE_TEST_DEBUG="0",
               CARGO_PROFILE_DEV_DEBUG="0", CARGO_INCREMENTAL="0")
    cargo = subprocess.run(["cargo", "test", "--locked", "--manifest-path", "src-tauri/Cargo.toml",
                            "--lib", "--no-run", "--message-format=json"],
                           cwd=source, env=env, stdout=subprocess.PIPE, text=True, check=True)
    executable, = [m["executable"] for line in cargo.stdout.splitlines()
                   if (m := json.loads(line)).get("executable") and m["profile"]["test"]]
    return commit, executable


def replay(ref, work, output, group, pin, hybrid, only):
    commit, program = build(ref, work)
    fixture = data(group)
    ids = [q["id"] for q in fixture["cases"]]
    batch = [ids[:6], ids[6:11], ids[11:16], ids[16:]] if group == "main" else [ids[::2], ids[1::2]]
    if only:
        check(set(only) <= set(ids), "unknown question id for this group")
        ids = [key for key in ids if key in only]
    if hybrid or only:
        batch = [ids]  # Build one shared, temporary semantic index.
    path = work / (commit + ".json")
    path.write_text(json.dumps(fixture, ensure_ascii=False), encoding="utf-8")

    def run(index):
        result = work / f"{commit}-{index}.jsonl"
        env = dict(os.environ, RUST_MIN_STACK="33554432", INKSTONE_QA204="live", PANEL_TMP=str(work),
                   PANEL_HYBRID="1" if hybrid else "0",
                   PANEL_ONLY=",".join(batch[index]), PANEL_FIXTURE=str(path), PANEL_REPORT=str(result))
        if pin is not None:
            env["PANEL_PROVIDER"] = pin
        subprocess.run([program, "qa204_synthetic_panel", "--ignored"],
                       cwd=work / commit, env=env, check=True, stdout=subprocess.DEVNULL)
        return [json.loads(line) for line in result.read_text(encoding="utf-8").splitlines()]

    with concurrent.futures.ThreadPoolExecutor(len(batch)) as pool:
        rows = [row for block in pool.map(run, range(len(batch))) for row in block]
    pins = {r.pop("fingerprint") for r in rows}
    check(len(pins) == 1 and (pin is None or pin in pins), "chat provider changed")
    check({r["id"] for r in rows} == set(ids) and len(rows) == len(ids), "incomplete panel")
    with (output / (commit + ".jsonl")).open("x", encoding="utf-8") as handle:
        for row in sorted(rows, key=lambda r: ids.index(r["id"])):
            handle.write(json.dumps(row, ensure_ascii=False) + "\n")
    print(commit[:12], len(rows), "answers recorded. Review using RUBRIC.md.")
    return pins.pop()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live", action="store_true", help="Send synthetic sources to the saved chat API. Charges may apply.")
    parser.add_argument("--ref", action="append", help="Git commit or tag. Repeat to compare versions.")
    parser.add_argument("--output", type=Path, help="New private directory for raw synthetic responses.")
    parser.add_argument("--group", choices=("main", "transfer"), default="main")
    parser.add_argument("--only", action="append", help="Repeat to select individual question IDs in this group.")
    parser.add_argument("--hybrid", action="store_true", help="Use the enabled embedding API for the transfer group only.")
    args = parser.parse_args()
    if not args.live:
        main_names = ("base.json", "candidate.json", "final.json", "confirmation-d05.json")
        transfer_names = ("transfer-results.json", "hybrid-results.json", "transfer-recheck.json",
                          "transfer-final.json", "hybrid-final.json", "confirmation-x03.json")
        for name in main_names + transfer_names:
            print(name)
            validate(read(name), "main" if name in main_names else "transfer")
        return
    if args.hybrid and args.group != "transfer":
        parser.error("--hybrid requires --group transfer")
    if not args.output:
        parser.error("--live requires --output")
    os.umask(0o077)
    args.output.mkdir(parents=True, exist_ok=False)
    with tempfile.TemporaryDirectory() as tmp:
        pin = None
        for ref in args.ref or ["HEAD"]:
            pin = replay(ref, Path(tmp), args.output, args.group, pin, args.hybrid, args.only)


if __name__ == "__main__":
    main()
