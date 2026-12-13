//! A vector-only match needs corroboration in the current text. Keep the
//! fallback narrow: no identifiers, measurements or dates, no reranking
//! overrides, and no evidence borrowed from unrelated chunks.
use super::*;

pub(super) fn supported<'a>(q: &str, found: &'a SearchResponse) -> Option<&'a SearchResult> {
    if !found.semantic
        || found.strict_reader_floor.is_some()
        || found.evidence_count > 0
        || found.results.iter().any(|r| r.rerank_score.is_some())
        || q.chars().any(|c| c.is_numeric())
        || !literals(q).is_empty()
        || crate::answer_validation::measurement_question(q)
        || q.chars().count() > 320
    {
        return None;
    }
    let top = found.results.iter().find(|h| h.vector_rank == Some(1))?;
    let next = found.results.iter().find(|h| h.vector_rank == Some(2))?;
    let (d1, d2) = (top.vector_distance?, next.vector_distance?);
    // A relative margin is meaningful only within one query/profile.
    if !d1.is_finite() || !d2.is_finite() || d1 < 0.0 || d2 <= 0.0 || d1 > 0.85 * d2 {
        return None;
    }
    let body = top.text.trim();
    if body.chars().count() > 1200 || body.lines().all(|s| s.trim_start().starts_with('#')) {
        return None;
    }
    let terms = db::query_terms(q);
    if score(&terms, body) >= 2 || paraphrase_score(q, body) >= 2 {
        return Some(top);
    }
    // Chinese compounds often share a character across different word
    // boundaries. Count distinct, discriminating characters in one paragraph,
    // excluding function words and matches also found in the runner-up.
    let clues=q.chars().filter(|c| ('一'..='鿿').contains(c)
            && !"我们你他她它的是在有和与了这那多少什么哪些如何怎么分别应该可以需要请问题能否是否时候做用说之前之后资料根据文档空间".contains(*c)
            && !next.text.contains(*c)).collect::<HashSet<_>>();
    if clues.len() < 8 {
        return None;
    }
    body.split("\n\n")
        .any(|p| {
            let matched = clues.iter().filter(|c| p.contains(**c)).count();
            matched >= 4 && matched * 6 >= clues.len()
        })
        .then_some(top)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rank_alone_is_insufficient_and_strict_search_cannot_be_bypassed() {
        let mut a = crate::candidate_reading::explicit_passage(
            "a",
            "a",
            "h",
            1,
            1,
            "申请人可在截止时间之前提交申请，审批由主管负责。".into(),
        );
        a.vector_rank = Some(1);
        a.vector_distance = Some(0.60);
        let mut b = a.clone();
        b.text = "另一项要求".into();
        b.vector_rank = Some(2);
        b.vector_distance = Some(0.90);
        let mut found = Plan::gap(String::new()).receipt();
        found.semantic = true;
        found.results = vec![a, b];
        let q = "申请人如何办理？最迟何时交给审核人？";
        assert!(supported(q, &found).is_some());
        assert!(supported("门票的价格是多少？", &found).is_none());
        assert!(supported("周末的海边有什么娱乐活动？", &found).is_none());
        found.results[0].vector_distance = Some(0.88);
        assert!(supported(q, &found).is_none());
        found.results[0].vector_distance = Some(0.4);
        found.strict_reader_floor = Some(0.8);
        assert!(supported(q, &found).is_none());
    }
}
