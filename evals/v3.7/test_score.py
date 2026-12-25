"""Local scorer checks. No model, workspace or SQLite access."""
import hashlib
import json
from pathlib import Path
import unittest
from fixture import generate
from score import ARMS, score


def diagnostic():
    packet = Path(__file__).with_name("field.json").read_bytes()
    fixture = generate()
    assert json.loads(packet) == fixture
    rows = [
        dict(type="start", count=12, live=False, limit=130,
             fixture=hashlib.sha256(packet).hexdigest()),
        dict(type="ingest", index_ms=1, documents=120, wiki_ms=1, graph_ms=1,
             wiki_meter=dict(chat=0), wiki_review=20, fact_review=100, identity_review=20),
    ]
    rows.append({**rows[-1], "type": "maintenance", "documents": 2})
    for question in fixture["questions"][:12]:
        for arm in ARMS:
            rows.append(dict(type="row", id=question["id"], arm=arm, kind=question["kind"],
                             meter=dict(chat=0, rerank=0), result=dict(retrieved=False),
                             ms=1, error=None))
    return [*rows, dict(type="end", attempts=0)]


def evaluate(rows):
    return score("E37 " + json.dumps(row) for row in rows)


class ScoreTests(unittest.TestCase):
    def test_fixture_and_offline_boundaries(self):
        summary = evaluate(diagnostic())
        self.assertEqual(summary["attempts"], 0)
        self.assertIsNone(summary["arms"]["C"]["rating"])
        self.assertEqual(summary["arms"]["F"]["ingest"]["reviewed_items"], 140)

    def test_reject_incomplete_duplicate_changed_and_unaccounted_requests(self):
        rows = diagnostic()
        for broken in (
            rows[:-1],
            [*rows[:3], rows[4], *rows[4:]],
            [{**rows[0], "fixture": "unknown"}, *rows[1:]],
            [*rows[:-1], dict(type="end", attempts=1)],
        ):
            with self.assertRaises(ValueError):
                evaluate(broken)


    def test_seven_arms_and_verified_coverage(self):
        packet=(Path(__file__).parent.parent/"v3.7.2/field.json").read_bytes()
        rows=diagnostic()[:3]
        rows[0].update(count=36,limit=400,fixture=hashlib.sha256(packet).hexdigest())
        for q in json.loads(packet)["questions"][:36]:
            for a in "ABCDEFG":
                rows.append(dict(type="row", id=q["id"], arm=a, kind=q["kind"],
                    meter=dict(chat=0,rerank=0), result=dict(retrieved=False, sources=[]),
                    ms=1, error=None))
        rows.append(dict(type="end",attempts=0))
        def run():
            return score(("E37 "+json.dumps(r) for r in rows),community=True)
        self.assertEqual(run()["arms"]["G"]["complete_docs"],0)
        rows[-2]["result"]["retrieved"]=True
        with self.assertRaises(ValueError):
            run()
        rows.pop(-2)
        with self.assertRaises(ValueError):
            run()


if __name__ == "__main__":
    unittest.main()
