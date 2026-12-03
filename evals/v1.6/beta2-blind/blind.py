"""Export anonymous answer pairs for an independent grader. Standard library only."""
import argparse
import hashlib
import json
import secrets
from pathlib import Path


HERE = Path(__file__).resolve().parent


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def load_report(path, cases, packet_dir, suite):
    report = json.loads(path.read_text(encoding="utf-8"))
    if not (report.get("status") == "complete" and report.get("live") is True
            and report.get("suite") == suite and report.get("syntheticOnly") is True
            and report.get("mode") == "keyword" and report.get("candidateReadingEnabled") is False
            and report.get("fixtureSha256") == digest(packet_dir / "packet.json")
            and report.get("rubricSha256") == digest(packet_dir / "rubric.md")):
        raise ValueError("expected a complete live report from this frozen packet")
    rows = report["records"]
    if len(rows) != len(cases) or any(r["id"] != c["id"] or r["question"] != c["question"]
                                      or r["selectedDocuments"] != c["documents"] or r["failure"]
                                      for r, c in zip(rows, cases)):
        raise ValueError("question order, scope or completion differs from the packet")
    return report


def entry(row):
    response = row["response"]
    sources = response["sources"]
    if len(sources) != len(row["sourceDocuments"]):
        raise ValueError("a source cannot be identified")
    return {"answer": response["text"], "citations": [
        {"number": i, "document": identifier, "excerpt": source["text"],
         "first": source["startLine"], "last": source["endLine"]}
        for i, (identifier, source) in enumerate(zip(row["sourceDocuments"], sources), start=1)
    ]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("baseline", type=Path)
    parser.add_argument("candidate", type=Path)
    parser.add_argument("new_directory", type=Path)
    parser.add_argument("--suite", choices=["beta2-blind", "fullread-cold"], default="beta2-blind")
    args = parser.parse_args()
    packet_dir = HERE if args.suite == "beta2-blind" else HERE.parent / "fullread"
    fixture = json.loads((packet_dir / "packet.json").read_text(encoding="utf-8"))
    ordered = fixture["cases"]
    paths = (args.baseline, args.candidate)
    if args.baseline.resolve() == args.candidate.resolve():
        raise ValueError("provide two distinct evaluation reports")
    reports = [load_report(p, ordered, packet_dir, args.suite) for p in paths]
    signature = reports[0].get("chatProfileSha256")
    if not signature or reports[1].get("chatProfileSha256") != signature:
        raise ValueError("provider settings differed between runs")
    coin = {}
    dialogues = {}
    for i, case in enumerate(ordered):
        group = case["conversation"]
        if group not in coin:
            coin[group] = secrets.randbelow(2)
        first = coin[group]
        dialogues.setdefault(group, []).append({
            "id": case["id"], "question": case["question"], "documents": case["documents"],
            "required": case["required"], "expected": case["expected"],
            "A": entry(reports[first]["records"][i]), "B": entry(reports[1-first]["records"][i]),
        })
    # Keep the key away from the reviewer until their scores are locked.
    output = args.new_directory
    output.mkdir(mode=0o700)
    def write(name, value):
        (output / name).write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    write("review.json", {"documents": fixture["documents"], "conversations": dialogues})
    write("private-key.json", {"reportHashes": [digest(p) for p in paths],
        "A": {group: ["baseline", "candidate"][index] for group, index in coin.items()}})


if __name__ == "__main__":
    main()
