"""Re-score the saved synthetic comparison locally, with no requests or credentials."""
from collections import Counter,defaultdict
from pathlib import Path
import csv
import hashlib
import json


def check(test, reason):
    if not test:
        raise ValueError(reason)


def main():
    directory = Path(__file__).resolve().parent
    raw = (directory / 'field.json').read_bytes()
    cases = {q['id']: q for q in json.loads(raw)['questions']}
    stats = json.loads((directory / 'live.json').read_text())
    check(stats['live'] and stats['fixture'] == hashlib.sha256(raw).hexdigest(), 'fixture')
    check(len(cases) == stats['count'] == 120 and stats['limit'] == 1300, 'run metadata')
    arms = 'ABCDEFG'
    remaining = {(q, a) for q in cases for a in arms}
    totals = defaultdict(Counter)
    with (directory / 'live.csv').open(encoding='utf-8-sig', newline='') as stream:
        for row in csv.DictReader(stream):
            key, arm = row['题号'], row['组别']
            remaining.remove((key, arm))
            q = cases[key]
            expected = {q['group'] * 6 + offset for offset in q['refs']}
            docs = [int(x) for x in row['送入模型的文档'].split()]
            refs = [int(x) for x in row['引用文档'].split()]
            check(row['提问'] == q['q'] and row['题型'] == q['kind'], key)
            check(len(set(docs)) == len(docs) <= 5 and all(0 <= x < 120 for x in docs), key)
            check(set(refs) <= set(docs) and not row['错误'], key)
            check(sorted(expected) == list(map(int, row['必要文档'].split())), key)
            check(json.loads(row['标准值']) == q['expected'], key)
            correct = [x.strip() for x in json.loads(row['模型值'])] == q['expected']
            exact = len(expected) == len(refs) and expected == set(refs)
            covered = expected <= set(docs)
            passed = correct and exact
            for field, value in zip(('答案正确','引用完全正确','齐证','双正确'),
                                    (correct, exact, covered, passed), strict=True):
                check(int(row[field]) == value, (key, arm, field))
            totals[arm].update(correct=correct, exact_refs=exact, grounded=passed,
                               grounded_cross=passed and q['kind'] in ('link','decision'),
                               valid=len(expected.intersection(refs)), cited=len(refs),
                               complete_docs=covered, chat=int(row['对话请求']),
                               rerank=int(row['重排请求']), prompt_tokens=int(row['输入token']),
                               completion_tokens=int(row['输出token']))
    check(not remaining, 'incomplete pairs')
    requests = 0
    for arm in arms:
        row = stats['arms'][arm]
        saved = {**row['rating'], **row['qa'], 'complete_docs':row['complete_docs']}
        t = totals[arm]
        check(all(saved[k] == v for k, v in t.items()), arm)
        requests += t['chat'] + t['rerank']
        print(arm, t['grounded'], '/ 120')
    for phase in ('ingest','maintenance'):
        shared = {stats['arms'][a][phase]['requests'] for a in 'DFG'}
        check(shared == {20}, phase)
        check(all(stats['arms'][a][phase]['requests'] == 0 for a in 'ABCE'), phase)
        requests += shared.pop()
    check(requests == stats['attempts'] <= stats['limit'], 'request count')
    print('840 pairs checked. Recorded external requests', requests)


if __name__ == '__main__':
    main()
