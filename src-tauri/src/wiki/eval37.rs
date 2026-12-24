//! Test-only, pre-grouped folders. Publish exact source spans through the
//! versioned store, never turn generated routing text into evidence.
use super::*;

pub(crate) fn authorize(data: &Path, ids: Vec<String>) {
    let policy = Policy {
        revision: 1,
        enabled: true,
        topic: "合成野外记录".into(),
        document_ids: ids,
        ..Default::default()
    };
    store::save_policy(&store::write(data).unwrap(), "inbox", &policy).unwrap();
}

pub(crate) fn publish(data: &Path, title: &str, heading: &str, refs: Vec<Original>) {
    let mut db = store::write(data).unwrap();
    let tx = db.transaction().unwrap();
    let id = format!("eval37-{}", files::hash(title));
    let base = store::current_revision(&tx, "inbox", &id).unwrap();
    let inputs = refs.iter().map(InputVersion::from).collect();
    let item = store::Change {
        id: format!("change-{id}-{base}"),
        page_id: id,
        base,
        result: 0,
        policy_revision: 1,
        status: "pending".into(),
        reason: "synthetic evaluation".into(),
        created: store::now(),
        content: Content {
            title: title.to_owned(),
            summary: String::new(),
            aliases: vec![],
            related: vec![],
            sections: vec![Section {
                heading: heading.to_owned(),
                refs,
            }],
            inputs,
        },
    };
    store::save_change(&tx, "inbox", &item).unwrap();
    store::publish(&tx, "inbox", &item).unwrap();
    tx.commit().unwrap();
}

pub(crate) fn original(doc: &library::Document, text: &str) -> Original {
    Original {
        document_id: doc.id.clone(),
        title: doc.title.clone(),
        path: doc.path.clone(),
        start_line: 1,
        end_line: text.lines().count(),
        start_char: None,
        quote: text.into(),
        hash: files::hash(text),
    }
}
