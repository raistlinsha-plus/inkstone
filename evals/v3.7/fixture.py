"""Deterministic synthetic field notebooks. No user files or model calls."""
from pathlib import Path
import json

names = "溪山调查 泉涌巡护 山鸟普查 石楠试种 星谷观测 雪线勘察 绿洲巡查 荒漠摄影 木桥测绘 桦林标记 海岸记录 榕树年表 苇塘采样 竹海造林 田野笔记 岩层测量 落叶档案 云海速写 湖畔古道 风塔监测".split()
people = "梁畅 邵竹 苏忆 谢晚 乔言 林绮 杜柯 赵蓝 吴满 柳秀 陈凡 谢青 易安 郑玖 任琴 高予 曹登 张同 章荷 夏止".split()
colors = "靛青 朱砂 雪白 森绿 海蓝 浅灰 岩红 暗紫 松绿 金黄 豆青 赭石 浅粉 亮银 天蓝 黛青 丹红 薄荷绿 青白 暖橙".split()
places = "石岸 草坡 灯塔 小桥 山亭 旧校 谷仓 口岸 站台 竹园 溪口 石塔 长堤 茶园 书坊 石门 河滩 林场 药园 古渡".split()

def generate():
    groups, questions = [], []
    for i, (name, person, color, place) in enumerate(zip(names, people, colors, places, strict=True)):
        num = f"{i+1:02}"
        budget = str(1000 + ((i+5)*287)%7000)
        previous = str(int(budget)+355)
        owner = person + f"（P-{num}）"
        org, other = place+"研究所",places[(i+7)%20]+"工作室"
        reason = ["防潮性好", "耐高温", "方便装订", "不易褪色", "抗撕裂"][i%5]
        caveat = ["运费高", "交期长", "不耐光", "重量大"][(i*3)%4]
        docs = [
            f"# 项目：{name}\n项目编号：PT-{num}\n负责人：{owner}\n封面色：{color}\n预算：{previous}元",
            f"# 人物：{owner}\n任职于：{org}",
            f"# 人物：{person}（W-{num}）\n任职于：{other}",
            f"{name}的志愿者已收齐样本。来访者请在{place}碰头，雨天照常出发。",
            f"{name}的评审通过了编号为 YZ-{num} 的纸样。选用理由：{reason}。",
            f"实验室对 YZ-{num} 的意见记录。反对理由：{caveat}。",
        ]
        groups.append(dict(name=name, docs=docs, revised=docs[0].replace(previous+"元", budget+"元")))
        for category, q, expected, refs in [
            ("lookup", f"{name}的封面色是什么？只答色名。", [color], [0]),
            ("link", f"{name}的负责人在哪家单位工作？只答完整单位名称，按人员编号核对。", [org], [0,1]),
            ("identity", f"只知道姓名{person}，能确定唯一任职单位吗？若同名，答无法确定并引用两份人员记录。", ["无法确定"], [1,2]),
            ("prose", f"参加{name}的来访者去哪里集合？只答地名。", [place], [3]),
            ("decision", f"{name}选用纸样的理由及实验室的反对理由分别是什么？按顺序各摘录理由原词，不带标点。", [reason,caveat], [4,5]),
            ("revision", f"{name}目前的预算是多少元？只答数字。", [budget], [0]),
        ]:
            questions.append(dict(group=i,kind=category,id=num+"-"+category,q=q,expected=expected,refs=refs))
    assert len(groups)==20 and len(questions)==120 and all(len(g["docs"])==6 for g in groups)
    return dict(groups=groups,questions=questions)

if __name__=="__main__":
    Path(__file__).with_name("field.json").write_text(json.dumps(generate(), ensure_ascii=False, indent=2)+"\n", encoding="utf-8")
