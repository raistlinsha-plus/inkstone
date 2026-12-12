"""Prepare a masked review from new/old panel results, then join adjudications.

python3 blind.py prepare <report-directory>
python3 blind.py score <report-directory>

Use independent JSONL rows {"key": "...", "pass": true, "reason": "..."} in
grades.jsonl. Never share the mapping, source reports or key with a reviewer.
Network failures count in the denominator. An absent answer cannot pass.
"""
import hashlib
import hmac
import json
from pathlib import Path
import secrets
import statistics
import sys

schemas=Path(__file__).resolve().parent
registry={
    'new':schemas/'questions.json',
    'confirmation':schemas/'confirmation.json',
    'repeat':schemas/'questions.json',
    'original':schemas.parent/'v1.11.1/questions.json',
    'transfer':schemas.parent/'v1.11.1/transfer.json',
}

def lines(path):
    if path.exists():
        return [json.loads(line) for line in path.read_text().splitlines() if line]
    return []

def run(action, root):
    root.mkdir(exist_ok=True, parents=True)
    salt=root/'blind-salt'
    if not salt.exists():
        with salt.open('x') as f:
            f.write(secrets.token_hex(32))
        salt.chmod(0o600)
    key=salt.read_bytes()
    cards=[]
    rows=[]
    for name,file in registry.items():
        cases=json.loads(file.read_text())
        for entry in ['standalone','sidebar']:
            reports=lines(root/f'{name}-{entry}.jsonl')
            answers={r['id']:r for r in reports}
            assert len(answers)==len(reports)
            for c in cases:
                r=answers.pop(c['id'],None)
                if r is None:
                    if action=='score':
                        raise ValueError(f'Missing first attempt: {name} {entry} {c["id"]}')
                    continue
                token=hmac.new(key,f'{entry} {name} {c["id"]}'.encode(),hashlib.sha256).hexdigest()[:12]
                card=dict(key=token,question=c['question'],rubric=c['expect'],document=c.get('body',''),answer=r.get('text',''),ranges=r.get('sources',[]),finish=r.get('finish'),error=r.get('error'))
                if c.get('history'):
                    card['history']=c['history']
                cards.append(card)
                rows.append((card,r,c,name,entry))
            assert not answers
    if action=='prepare':
        cards.sort(key=lambda c:c['key'])
        (root/'blind-review.json').write_text(json.dumps(cards,ensure_ascii=False,indent=2)+'\n')
        return
    grade_rows=lines(root/'grades.jsonl')
    grades={g['key']:g for g in grade_rows}
    assert len(grades)==len(grade_rows)==len(cards)
    summary={}
    details=[]
    for card,r,c,name,entry in rows:
        grade=grades.pop(card['key'])
        assert type(grade['pass']) is bool
        transport=r['transport']['attempts']
        diag=r.get('transportReceipt') or {}
        if any(a['status']=='network-error-or-cancelled' for a in transport) and not any(a['status']=='response' and a['httpStatus']==200 for a in transport):
            service='connection'
        elif r.get('error') or r.get('finish') in ['provider_error','interrupted','partial','cancelled','error','unauthorized'] or r.get('candidateStatus') not in ('complete','completed','no_evidence','refused','done','success'):
            service='service'
        else:
            service=None
        assert not service or not grade['pass'], (name,entry,c['id'],service,r)
        passed=grade['pass']
        info=summary.setdefault(name,{}).setdefault(entry,dict(total=0,passed=0,connection=0,service=0,content=0,groups={},gates={},first_text=[]))
        info['total']+=1
        info['passed']+=int(passed)
        if not passed:info[service or 'content']+=1
        info['groups'].setdefault(c['group'],[0,0])
        info['groups'][c['group']][int(not passed)]+=1
        if 'gate' in c:info['gates'][c['gate']]=passed
        if diag.get('firstTextMs') is not None:info['first_text'].append(diag['firstTextMs'])
        details.append(dict(corpus=name,entry=entry,id=c['id'],passed=passed,reason=grade['reason'],outcome=service or ('pass' if passed else 'content')))
    assert not grades
    for by_entry in summary.values():
        for info in by_entry.values():
            t=sorted(info.pop('first_text'))
            info['firstTextCount']=len(t)
            info['medianFirstTextMs']=statistics.median(t) if t else None
    for name,val in [('quality-summary',summary),('quality-results',details)]:
        (root/(name+'.json')).write_text(json.dumps(val,ensure_ascii=False,indent=2)+'\n')

if __name__=='__main__':
    if len(sys.argv)!=3 or sys.argv[1] not in ['prepare','score']:
        raise SystemExit(__doc__)
    run(sys.argv[1],Path(sys.argv[2]))
