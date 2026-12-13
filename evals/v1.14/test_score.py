"""Offline regression for the cross-space grader. Run with unittest discover."""
import unittest
import importlib.util
from pathlib import Path

spec = importlib.util.spec_from_file_location("space_scoring", Path(__file__).with_name("score.py"))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class SpaceScoringTest(unittest.TestCase):
    def passed(self, text, answerable=True, finish="stop", claim="10:45"):
        doc = {"title": "开放须知.md"}
        required = [{"document": "d", "claim": claim, "quote": "开放时间为10:45"}]
        source = dict(doc, text="开放时间为10:45", startLine=1, endLine=1)
        response = dict(text=text, sources=[source], finishReason=finish)
        report = {"records": [dict(id="a", response=response, expectedEvidenceInContext=[])]}
        case = {"required": required if answerable else []}
        return module.score(report, {"a": case}, {"d": doc})[0]["passed"]

    def test_negative_or_replaced_value_is_not_an_answer(self):
        for text in ["不是10:45，而是11:30 [1]", "10:45[1] 已作废", "10:45，改为11:30[1]",
                     "110:45 [1]", "10:45，其他事项另有说明 [1]"]:
            self.assertFalse(self.passed(text), text)
        self.assertTrue(self.passed("时间是 **10:45** [1]。"))
        self.assertTrue(self.passed("|时间|10:45|[1]|"))
        self.assertTrue(self.passed("时间是 10:45，即当地上午。[1]"))
        self.assertFalse(self.passed("10:45 [1]", finish="no_evidence"))

    def test_amounts_are_whole_tokens(self):
        for text in ["价格为5.8元[1]", "价格为−8元[1]", "价格为18元[1]"]:
            self.assertFalse(self.passed(text, claim="8元"), text)
        self.assertFalse(self.passed("价格为8.5元[1]", claim="8"))
        self.assertTrue(self.passed("价格为8元[1]", claim="8元"))

    def test_missing_requires_actual_abstention(self):
        self.assertFalse(self.passed("请明确要继续核对的文档和指标；上一轮问题或回答不能替代本轮资料依据。", False, "no_evidence"))
        self.assertFalse(self.passed("纪念章售价为35元，资料没有说明是否包邮", False))
        self.assertFalse(self.passed("品牌是海风，未说明保修期。", False))
        self.assertTrue(self.passed("已检索当前空间，在可用片段中未找到烤箱品牌。", False, "no_evidence"))


if __name__ == "__main__":
    unittest.main()
