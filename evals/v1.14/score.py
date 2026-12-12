"""Score required facts and citations in a two-space evaluation report."""
import json
import re
import sys
from pathlib import Path

def compact(s):
    return re.sub(r'[\s*_`]', '', s)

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
            # Inline citations can trail the statement or occupy the last column of its table row.
            cited=any(any(f'[{i}]' in compact(line) for i in supported)
                      for line in text.splitlines() if value in compact(line))
            facts.append(dict(value=required['claim'],answered=value in compact(text),cited=cited))
        refuse=response.get('finishReason')=='no_evidence' or any(term in text for term in ['未说明','未公布','没有','未提供','未记载','找不到','未提及','不足以','无法核实','未找到','不含','未给出'])
        finished=response.get('finishReason') in ['stop','no_evidence'] and not row.get('failure')
        passed=finished and not row.get('outOfScopePath') and (all(f['answered'] and f['cited'] for f in facts) if facts else refuse)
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
