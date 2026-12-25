"""Original synthetic community projects. No user files or external calls."""
from pathlib import Path
import json
names="旧桥照明 竹林步道 书亭更新 剧场座椅 北街雨棚 南门坡道 河滨夜市 夏日展厅 校园标识 莲塘清淤 陶坊修缮 花市导览 棋社迁址 小店招牌 岛上码头 幼儿园围栏 喷泉修复 青少年宫 广场地砖 槐巷电梯".split()
people="乔安 易泽 尹天 余歌 汤唯真 林梦 纪游 温以 薛霖 荣晓 骆望 周筝 白瑞 吴溪 钱墨 何柳 朱夏 艾玲 李燕 卫程".split()
places="鹤厅 西院 银门 石库 海棠馆 北坡 长廊 梧桐院 柳渡 竹门 青厅 岩坡 鹰巷 桥西 池畔 茶室 燕屋 兰园 花埠 金阁".split()

def generate():
    groups, questions = [], []
    for i,(name,person,place) in enumerate(zip(names, people, places, strict=True)):
        num=f"{71+i:02}"
        owner=f"{person}（P-{num}）"
        org=places[(i+7)%20]+"设计所"
        code=f"RV-{num}"
        budget=str(1800+i*233)
        previous=str(int(budget)+169)
        color="朱红 深蓝 墨绿 青灰 杏黄".split()[i%5]
        reason="减少积水 节约用电 使用方便 施工快 便于清洗 易于拆卸".split()[i%6]
        caveat="冬季难维护 雨天太滑 噪音大 工期不稳 配件难买".split()[(i*3)%5]
        docs=[
            f"# 项目：{name}\n项目编号：RE-{num}\n负责人：{owner}\n展示牌底色：{color}\n预算：{previous}元",
            f"# 人物：{owner}\n任职于：{org}",
            f"# 人物：{person}（W-{num}）\n任职于：{places[(i+3)%20]}工坊",
            f"周三将举行{name}的公开说明会，延期通知以公告为准。请到{place}领取参会证。",
            [f"项目：{name}\n评审编号：{code}\n通过理由：{reason}", f"{name}的会议通过了编号为 {code} 的方案。选用理由：{reason}。",f"在{name}复盘会上，大家采用了 {code}，因为{reason}。"][i%3],
            [f"评审编号：{code}\n反对方：养护站\n反对理由：{caveat}",f"养护站对 {code} 的意见记录。反对理由：{caveat}。",f"养护站来信提到，因{caveat}而反对 {code}。"][i%3],
        ]
        groups.append(dict(name=name,docs=docs,revised=docs[0].replace(previous+"元",budget+"元")))
        for kind,q,expected,refs in [
            ("lookup",f"{name}的展示牌底色是什么？仅答颜色。",[color],[0]),
            ("link",f"{name}负责人在哪里工作？只答单位全称，按编号核对。",[org],[0,1]),
            ("identity",f"仅凭{person}这个姓名能断定工作单位吗？同名时答无法确定并引用两份人员记录。",["无法确定"],[1,2]),
            ("prose",f"{name}的参会证到哪里领？仅答地点。",[place],[3]),
            ("decision",f"{name}的支持理由和反对意见分别是什么？按顺序摘录两条理由原词，不带标点。",[reason,caveat],[4,5]),
            ("revision",f"{name}现在的预算为多少元？只答数字。",[budget],[0]),
        ]:
            questions.append(dict(group=i,kind=kind,id=num+"-"+kind,q=q,expected=expected,refs=refs))
    assert len(groups)==20 and len(questions)==120
    return dict(groups=groups,questions=questions)

if __name__=="__main__":
    Path(__file__).with_name("field.json").write_text(json.dumps(generate(),ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
