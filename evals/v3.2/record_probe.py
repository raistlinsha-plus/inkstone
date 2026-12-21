"""3.2 planning experiment, using only the published synthetic 3.1 development fixture.
Run python3 -B record_probe.py [path/to/evals/v3.1-rc/local.json] > results.json
This uses fixed input and question grammars. It does not run the Inkstone QA engine.
"""
import hashlib
import json
from pathlib import Path
import re
import sqlite3
import sys

INPUT = "81bc3cdc8585474a2edcfd813564a14df516ef1cfb630a7184077dd4a1bba6e2"
DEFAULT = Path(__file__).resolve().parents[1] / "v3.1-rc/local.json"
FIELDS = {"报名名额": 4, "场地": 5, "活动日期": 6, "主持人代号": 7}


def check(ok, message):
    if not ok:
        raise ValueError(message)


def index(documents):
    db = sqlite3.connect(":memory:")
    db.row_factory = sqlite3.Row
    db.executescript("""
    CREATE TABLE event (year INTEGER, branch TEXT, code TEXT, season TEXT, name TEXT,
        status TEXT, amount INTEGER, source TEXT UNIQUE, ready INTEGER DEFAULT 1,
        PRIMARY KEY(year, branch, code));
    CREATE TABLE attr (source TEXT, label TEXT, value TEXT, line INTEGER, PRIMARY KEY(source,label));
    """)
    for doc in documents:
        lines = doc["text"].splitlines()
        year, branch, season, name = re.fullmatch(r"# (\d{4})年(.+?分馆)(春季|秋季)(.+)记录", lines[0]).groups()
        code, = re.fullmatch(r"活动编号 ([A-Z0-9-]+)。", lines[1]).groups()
        pattern = re.escape(branch + season + name) + r"，状态为(已举办|取消|并场)，登记人数(\d+)人。"
        status, amount = re.fullmatch(pattern, lines[2]).groups()
        db.execute("INSERT INTO event VALUES(?,?,?,?,?,?,?,?,1)",
                   (int(year), branch, code, season, name, status, int(amount), doc["path"]))
        for label, n in FIELDS.items():
            if len(lines) >= n:
                value, = re.fullmatch(re.escape(label) + r"为(.+)。", lines[n - 1]).groups()
                db.execute("INSERT INTO attr VALUES(?,?,?,?)", (doc["path"], label, value, n))
    db.commit()
    return db


def one(db, year, code):
    rows = db.execute("SELECT * FROM event WHERE year=? AND code=?", (year, code)).fetchall()
    check(len(rows) == 1 and rows[0]["ready"], "ambiguous or unresolved")
    return rows[0]


def total(db, year, branch, season):
    params = (year, branch, season)
    where = " FROM event WHERE year=? AND branch=? AND season=?"
    group = db.execute("SELECT *" + where + " ORDER BY source", params).fetchall()
    if not group or any(not r["ready"] or r["amount"] is None or
                        r["status"] not in ("已举办", "并场", "取消") for r in group):
        return None
    value = db.execute("SELECT SUM(amount)" + where + " AND status='已举办'", params).fetchone()[0]
    if value is None:
        return None
    return value, group


def execute(db, q):
    match = re.fullmatch(r"(\d+)年(.+?分馆)(春季|秋季)活动登记人数合计多少？排除取消和并场记录。", q)
    if match:
        result = total(db, *match.groups())
        check(result is not None, "incomplete set")
        value, group = result
        return "合计", str(value), [(r["source"], 3) for r in group]
    match = re.fullmatch(r"(\d+)年 ([A-Z0-9-]+) 和 ([A-Z0-9-]+) 哪一场登记人数更多，差几人？", q)
    if match:
        year, a, b = match.groups()
        rows = [one(db, year, code) for code in (a, b)]
        delta = rows[0]["amount"] - rows[1]["amount"]
        answer = "相同" if not delta else rows[int(delta < 0)]["code"] + f" 多{abs(delta)}人"
        return "比较", answer, [(r["source"], 3) for r in rows]
    match = re.fullmatch(r"(\d+)年 ([A-Z0-9-]+) 的(.+)是什么？请区分 ([A-Z0-9-]+)。", q)
    if match:
        year, code, label, other = match.groups()
        check(code != other, "same ID")
        path = one(db, year, code)["source"]
        value, line = db.execute("SELECT value,line FROM attr WHERE source=? AND label=?", (path, label)).fetchone()
        return "编号", f"{label}为{value}。", [(path, 2), (path, line)]
    return None


def controls(db):
    """Additional constructed checks for the design, outside the 24 questions."""
    params = (2026, "枫桥分馆", "春季")
    out = {}
    def require(name, truth):
        check(truth, name)
        out[name] = "pass"
    require("跨年同号不合并", one(db, 2025, "YH-0101")["amount"] != one(db, 2026, "YH-0101")["amount"])
    require("编号后缀精确匹配", [one(db, 2026, c)["amount"] for c in ("YH-0501", "YH-05010", "YH-0501A")] == [17,30,43])
    db.execute("SAVEPOINT extra")
    db.execute("UPDATE event SET ready=0 WHERE year=2026 AND code='YH-0505'")
    require("待核对时不出总数", total(db, *params) is None)
    db.execute("UPDATE event SET amount=29, ready=1 WHERE year=2026 AND code='YH-0505'")
    require("模拟采纳更正后重算", total(db, *params)[0] == 202)
    db.execute("ROLLBACK TO extra")
    require("撤销恢复初始合计", total(db, *params)[0] == 206)
    db.execute("UPDATE event SET status=NULL WHERE year=2026 AND code='YH-0506'")
    require("排除项缺状态也不出总数", total(db, *params) is None)
    db.execute("ROLLBACK TO extra")
    # Synthetic room duty register, not part of the fixture.
    db.execute("CREATE TABLE duty(space TEXT, day TEXT, room TEXT, person TEXT, allowed INTEGER)")
    day = "2026年4月8日"
    db.executemany("INSERT INTO duty VALUES (?,?,?,?,?)",
                   [(s,d,"枫桥分馆207室",p,1) for s,d,p in
                    (("A",day,"陈曦"),("B",day,"异空间值"),("A","2026年4月9日","次日值"))])
    def contacts():
        sql = """SELECT d.person FROM event e
            JOIN attr r ON r.source=e.source AND r.label='场地'
            JOIN attr t ON t.source=e.source AND t.label='活动日期'
            JOIN duty d ON d.room=r.value AND d.day=CAST(e.year AS TEXT)||'年'||t.value
            WHERE e.year=? AND e.code=? AND e.branch=? AND e.ready=1 AND d.space=? AND d.allowed=1"""
        return [row[0] for row in db.execute(sql, (2026,"YH-0505","枫桥分馆","A"))]
    require("两跳排除异空间和跨日值班记录", contacts() == ["陈曦"])
    db.execute("UPDATE duty SET allowed=0 WHERE space='A' AND day=?", (day,))
    require("撤销第二条边后无结果", contacts() == [])
    db.execute("ROLLBACK TO extra")
    db.execute("RELEASE extra")
    return out


def main():
    raw = (Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT).read_bytes()
    check(hashlib.sha256(raw).hexdigest() == INPUT, "Expected the original synthetic 3.1 fixture")
    data = json.loads(raw)
    docs = data["documents"]
    db = index(docs)
    originals = {d["path"]: d["text"].splitlines() for d in docs}
    # Only the wording is passed to the executor. No gold rows, labels or answers.
    calls = [(c, execute(db, c["question"])) for c in data["cases"]]
    items, counts, excluded = [], {}, []
    for case, result in calls:
        if result is None:
            excluded.append(case["id"])
            continue
        kind, answer, refs = result
        expected = case["rubric"]
        if kind == "合计":
            expected = re.search(r"共(\d+)人", expected)[1]
        actual = [(p, n, originals[p][n-1]) for p,n in refs]
        gold = [(r["path"],r["line"],r["quote"]) for r in case["goldSources"]]
        check(expected == answer and sorted(gold) == sorted(actual), case["id"])
        # The fixture omits title / ID anchors in its aggregation and comparison rubrics.
        # Return them separately to support an audit, without changing the gold score.
        anchors = [(p, n, originals[p][n-1]) for p in sorted({p for p, _ in refs})
                   for n in (1, 2) if (p, n) not in refs]
        items.append(dict(case=case["id"], query=case["question"], value=answer,
                          evidence=actual, additional_identity_evidence=anchors))
        counts[kind] = counts.get(kind, 0) + 1
    check(counts == {"合计":8, "比较":8, "编号":8} and len(excluded) == 16, "unexpected coverage")
    out = dict(scope="Fixed registration and query grammars, known development set only",
               input_sha256=INPUT, documents=len(docs), matched=counts,
               checked_evidence=sum(len(x["evidence"]) for x in items),
               unsupported=excluded, extra=controls(db), details=items)
    print(json.dumps(out, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
