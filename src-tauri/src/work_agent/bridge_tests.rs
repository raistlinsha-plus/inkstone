use super::*;

#[test]
fn wiki_and_graph_must_land_on_in_scope_original_text() {
    let c = rusqlite::Connection::open_in_memory().unwrap();
    c.execute_batch("CREATE TABLE chunks(id INTEGER,path TEXT,hash TEXT,text TEXT,start_line INTEGER,end_line INTEGER);
        INSERT INTO chunks VALUES(9,'review.md','current','周日改期，周一照常。',10,12);").unwrap();
    let mut h = SearchResult {
        id: -2_000_000,
        path: "review.md".into(),
        text: "周日改期".into(),
        heading: String::new(),
        start_line: 11,
        end_line: 11,
        hash: "current".into(),
        score: 1.0,
        title: None,
        document_id: None,
        bm25_score: None,
        vector_distance: None,
        bm25_rank: None,
        vector_rank: None,
        rerank_score: None,
        evidence: false,
        match_kind: "graph".into(),
    };
    assert!(backed_by_index(&c, &h));
    h.match_kind = "wiki".into();
    assert!(backed_by_index(&c, &h));
    h.text = "虚构摘要".into();
    assert!(!backed_by_index(&c, &h));
    h.text = "周日改期".into();
    h.start_line = 3;
    assert!(!backed_by_index(&c, &h));
    h.start_line = 11;
    h.hash = "before".into();
    assert!(!backed_by_index(&c, &h));
    h.hash = "current".into();
    c.execute_batch("DELETE FROM chunks").unwrap();
    assert!(!backed_by_index(&c, &h));
}
