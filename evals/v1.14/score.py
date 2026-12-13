"""Score required facts and citations in a two-space evaluation report."""
import json
import re
import sys
from pathlib import Path

def compact(s):
    return re.sub(r'[\s*_`]', '', s)

# Regexes are conservative screening, not semantic grading. Final acceptance
# still requires a blinded review of each fact, time, owner and polarity.
REJECTED = re.compile(r'(?:不(?:应|会|能|可能|再)?是|并非|而非|已否决|未采用|排除|非|没有|不为|并不为|并非为)[“「"：:]*$')
CORRECTED = re.compile(r'^[”」"]*(?:\[\d+\])?[，,；;]?(?:而是|改为|现为|已改成|已经改成|改成|调整为|不正确|是错误|有误|已取消|已作废|已失效|并不对)')
MISSING = re.compile(r'(?:未(?:说明|公布|提供|记载|提及|找到|给出|列出|披露|标注|能核实|查到|检索到|发现)|找不到|未见|不足以核实|无法核实|没有(?:提到|说明|给出|提供|查到|找到|公布|记录|记载|列出|标明|写明|检索到)|不含)')
CLARIFY = re.compile(r'上一轮|上轮|请明确|请先选择|请指明|请补充上一|不能替代本轮|索引尚未|未能完成核对|严格重排服务')
UNSUPPORTED = re.compile(r'\d+(?:\.\d+)?(?:元|角|万元|米|人|天|月|日|时|块|件|枚|%|[:：]\d{2})|(?:售价|价格|费用|费率|品牌|车号|日期|酸度)(?:是|为|[:：])(?!未|没|无|不|待|找)')


def claims(text, value):
    """Yield only assertions of the expected value and their local citations."""
    pattern = re.escape(value)
    if value[:1].isdigit():
        pattern = r'(?<![\d−-])(?<!\d[.,])' + pattern
    if value[-1:].isdigit():
        pattern += r'(?!\d|[.,]\d)'
    for line in text.splitlines():
        # A source placed immediately after a full stop belongs to the
        # preceding assertion, not the start of the next one.
        line = re.sub(r'([。！？])((?:\[\d+\])+)', r'\2\1', compact(line))
        for sentence in re.split(r'[。！？；;]', line):
            for match in re.finditer(pattern, sentence):
                before, after = sentence[:match.start()], sentence[match.end():]
                if REJECTED.search(before) or CORRECTED.match(after):
                    continue
                # Match a nearby trailing citation. A table may cite in its
                # last column, but a different clause cannot donate a source.
                clause = re.split(r'[，,](?!即|也就是|也就是说)', after, maxsplit=1)[0]
                yield set(re.findall(r'\[(\d+)\]', clause))


def acknowledges_missing(text):
    if CLARIFY.search(text) or UNSUPPORTED.search(text):
        return False
    return bool(MISSING.search(text))


def score(report, cases, documents):
    records=[]
    for row in report['records']:
        case=cases[row['id']]
        response=row.get('response') or {}
        text=response.get('text','')
        sources=response.get('sources',[])
        facts=[]
        for required in case['required']:
            value=compact(required['claim'])
            supported=[]
            for index, source in enumerate(sources,1):
                origin = documents[required['document']]
                if source['title'] == origin['title'] and compact(required['quote']) in compact(source['text']):
                    supported.append(index)
            assertions = list(claims(text, value))
            cited = any(set(map(str, supported)) & ids for ids in assertions)
            facts.append(dict(value=required['claim'],answered=bool(assertions),cited=cited))
        refuse = acknowledges_missing(compact(text))
        finished=response.get('finishReason') in ['stop','no_evidence'] and not row.get('failure')
        passed=finished and not row.get('outOfScopePath') and (response.get('finishReason') == 'stop' and all(f['answered'] and f['cited'] for f in facts) if facts else refuse)
        records.append(dict(id=row['id'],passed=bool(passed),error=row.get('failure'),outOfScope=row.get('outOfScopePath'),
            retrieved=row['expectedEvidenceInContext'],facts=facts,answer=text,
            sources=[dict(title=src['title'],startLine=src['startLine'],endLine=src['endLine'],text=src['text']) for src in sources]))
    return records

if __name__=='__main__':
    base=Path(__file__).resolve().parent
    fixture=json.loads((base/'spaces.json').read_text())
    cases={c['id']:c for c in fixture['cases']}
    documents={d['id']:d for d in fixture['documents']}
    rows=score(json.loads(Path(sys.argv[1]).read_text()),cases,documents)
    result={p:dict(passed=sum(r['passed'] for r in rs),count=len(rs),answerable=sum(bool(r['facts']) for r in rs),
        contentComplete=sum(bool(r['facts']) and all(f['answered'] for f in r['facts']) for r in rs),
        cited=sum(f['cited'] for r in rs for f in r['facts']),claims=sum(len(r['facts']) for r in rs),
        outOfScope=sum(r['outOfScope'] for r in rs)) for p in ['S1','S2'] if (rs:=[r for r in rows if r['id'].startswith(p)])}
    Path(sys.argv[2]).write_text(json.dumps(dict(summary=result,records=rows),ensure_ascii=False,indent=2)+'\n')
    print(result)
