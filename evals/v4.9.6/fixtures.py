"""Synthetic retrieval probes. No live accounts, no model-generated labels."""
from pathlib import Path
import json,random
rng=random.Random(496)
names=[a+b for a in ['白鹭','夏夜','青云','林间','南山','海棠','溪谷','薄荷','迎春','山茶','曙光','江岸','晴川','星光','暮雪','小满','晚霞','山雀','玉兰','湖畔'] for b in ['展览','书市','朗诵会','展演','音乐节','研讨会','运动会','读书会','艺术节','集市']]
rng.shuffle(names)
cases=[]
for i in range(160):
    title=names[i]
    label=['place','reason','followup','identifier'][i%4]
    q=['在哪举行','变动的原因是什么','后续复查的结论是什么','由谁跟进'][i%4]
    inc='INC-'+str(73100+i)
    batch='B'+str(3540+i)
    who=rng.choice(['赵老师','王主任','李老师','沈先生'])
    issue=rng.choice(['物料未到齐','电线维修','设备故障','消防验收'])
    site=rng.choice(['会展中心','东区阅览室','体育馆','社区书房'])
    query=(title if label!='identifier' else inc)+' '+q
    docs=[f'{title}，地点为{site}。调整详情见 {inc}。',f'{inc} 因{issue}，延后开放。经办人{who}，验收单 {batch}。', f'{batch} 已完成现场检查，符合开放条件。',f'{inc}0 另一场活动，负责人小梁，编号 {batch}9。']
    cases.append(dict(id=i,query=query,kind=label,split='dev' if i<40 else 'test',required=[[0],[0,1],[0,1,2],[1]][i%4],docs=docs))
Path(__file__).with_name('probes.json').write_text(json.dumps(cases,ensure_ascii=False,indent=2)+'\n')
