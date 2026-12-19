//! Global, backed-up task relationships. No source text or paths in the tree.
//! Missing sources remain addressable (e.g. a note in an inactive space).
use super::*;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Tree {
    revision: i64,
    lists: Vec<List>,
    nodes: Vec<Node>,
    filters: Vec<Filter>,
}
#[derive(Serialize, Deserialize)]
struct List {
    id: String,
    name: String,
    color: u8,
    icon: u8,
    pinned: bool,
    archived: bool,
}
#[derive(Serialize, Deserialize)]
struct Filter {
    id: String,
    name: String,
    lists: Vec<String>,
    all: bool,
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Node {
    id: String,
    parent_id: Option<String>,
    lists: Vec<String>,
    source: Option<String>,
}

fn open(data: &Path) -> Result<Connection, String> {
    let c = connection(data)?;
    c.execute_batch("CREATE TABLE IF NOT EXISTS task_tree_v1 (singleton INTEGER PRIMARY KEY CHECK(singleton=1),revision INTEGER NOT NULL,filters TEXT NOT NULL);
 INSERT OR IGNORE INTO task_tree_v1 VALUES(1,0,'[]');
 CREATE TABLE IF NOT EXISTS task_lists_v1 (id TEXT PRIMARY KEY,rank INTEGER NOT NULL,details TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS task_nodes_v1 (id TEXT PRIMARY KEY,parent_id TEXT,rank INTEGER NOT NULL,source TEXT);
 CREATE INDEX IF NOT EXISTS task_parent_v1 ON task_nodes_v1(parent_id,rank);
 CREATE TABLE IF NOT EXISTS task_members_v1 (node TEXT NOT NULL REFERENCES task_nodes_v1(id) ON DELETE CASCADE,list TEXT NOT NULL REFERENCES task_lists_v1(id) ON DELETE CASCADE,PRIMARY KEY(node,list));").map_err(err)?;
    Ok(c)
}
pub(super) fn read(data: &Path) -> Result<Tree, String> {
    let _guard = maintenance::mutation(data)?;
    let mut c = open(data)?;
    let tx = c.transaction().map_err(err)?;
    let (revision, filters): (i64, String) = tx
        .query_row(
            "SELECT revision,filters FROM task_tree_v1 WHERE singleton=1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .map_err(err)?;
    let mut tree = Tree {
        revision,
        filters: serde_json::from_str(&filters).map_err(|_| "清单筛选数据异常")?,
        ..Tree::default()
    };
    let mut stmt = tx
        .prepare("SELECT details FROM task_lists_v1 ORDER BY rank")
        .map_err(err)?;
    for details in stmt.query_map([], |r| r.get::<_, String>(0)).map_err(err)? {
        tree.lists
            .push(serde_json::from_str(&details.map_err(err)?).map_err(|_| "清单数据异常")?);
    }
    let mut memberships = HashMap::<String, Vec<String>>::new();
    let mut stmt = tx
        .prepare("SELECT node,list FROM task_members_v1")
        .map_err(err)?;
    for pair in stmt
        .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
        .map_err(err)?
    {
        let (node, list) = pair.map_err(err)?;
        memberships.entry(node).or_default().push(list);
    }
    let mut stmt = tx
        .prepare("SELECT id,parent_id,source FROM task_nodes_v1 ORDER BY rank")
        .map_err(err)?;
    for row in stmt
        .query_map([], |r| {
            let id: String = r.get(0)?;
            Ok(Node {
                lists: memberships.remove(&id).unwrap_or_default(),
                id,
                parent_id: r.get(1)?,
                source: r.get(2)?,
            })
        })
        .map_err(err)?
    {
        tree.nodes.push(row.map_err(err)?);
    }
    validate(&tree)?;
    Ok(tree)
}
fn validate(tree: &Tree) -> Result<(), String> {
    let valid = |id: &str| !id.is_empty() && id.len() <= 512 && !id.chars().any(char::is_control);
    let mut lists = HashSet::new();
    for list in &tree.lists {
        if !valid(&list.id)
            || !lists.insert(list.id.as_str())
            || list.name.trim().is_empty()
            || list.name.len() > 240
            || list.color > 5
            || list.icon > 5
        {
            return Err("任务清单无效或重复".into());
        }
    }
    for f in &tree.filters {
        if !valid(&f.id)
            || !valid(&f.name)
            || f.lists.is_empty()
            || f.lists.iter().any(|s| !lists.contains(s.as_str()))
        {
            return Err("保存的筛选条件无效".into());
        }
    }
    let mut parents = HashMap::new();
    for n in &tree.nodes {
        if !valid(&n.id)
            || n.parent_id.as_deref().is_some_and(|s| !valid(s))
            || n.source.as_deref().is_some_and(|s| !valid(s))
            || parents
                .insert(n.id.as_str(), n.parent_id.as_deref())
                .is_some()
            || n.lists.iter().any(|s| !lists.contains(s.as_str()))
        {
            return Err("任务结构或清单关联无效".into());
        }
    }
    // Each edge is visited at most twice. Never recurse on user data.
    let mut finished = HashSet::new();
    for &id in parents.keys() {
        if finished.contains(id) {
            continue;
        }
        let mut path = HashSet::new();
        let mut next = Some(id);
        while let Some(current) = next {
            if finished.contains(current) {
                break;
            }
            if !path.insert(current) {
                return Err("不能把任务移到自己或后代之下".into());
            }
            next = parents.get(current).copied().flatten();
        }
        finished.extend(path);
    }
    Ok(())
}
pub(super) fn commit(data: &Path, tree: Tree, changes: Vec<Change>) -> Result<Vec<String>, String> {
    validate(&tree)?;
    let _guard = maintenance::mutation(data)?;
    let mut c = open(data)?;
    let tx = c
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(err)?;
    let filters = serde_json::to_string(&tree.filters).map_err(|_| "筛选条件无法保存")?;
    if tx.execute("UPDATE task_tree_v1 SET revision=revision+1,filters=?1 WHERE singleton=1 AND revision=?2",params![filters,tree.revision]).map_err(err)?!=1{return Err("任务结构已变化，请刷新任务后重试".into());}
    let mut seen = HashSet::new();
    let mut hashes = Vec::new();
    for change in changes {
        if !seen.insert(change.id.clone()) {
            return Err("同一任务重复修改".into());
        }
        hashes.push(save_one(
            &tx,
            &change.id,
            &change.expected_hash,
            &change.content,
        )?);
    }
    tx.execute_batch(
        "DELETE FROM task_members_v1;DELETE FROM task_nodes_v1;DELETE FROM task_lists_v1;",
    )
    .map_err(err)?;
    {
        let mut list = tx
            .prepare("INSERT INTO task_lists_v1(id,rank,details) VALUES(?1,?2,?3)")
            .map_err(err)?;
        let mut node = tx
            .prepare("INSERT INTO task_nodes_v1(id,parent_id,rank,source) VALUES(?1,?2,?3,?4)")
            .map_err(err)?;
        let mut link = tx
            .prepare("INSERT INTO task_members_v1(node,list) VALUES(?1,?2)")
            .map_err(err)?;
        for (rank, l) in tree.lists.iter().enumerate() {
            list.execute(params![
                l.id,
                rank as i64,
                serde_json::to_string(l).map_err(|_| "清单无法保存")?
            ])
            .map_err(err)?;
        }
        for (rank, n) in tree.nodes.iter().enumerate() {
            node.execute(params![n.id, n.parent_id, rank as i64, n.source])
                .map_err(err)?;
            for id in &n.lists {
                link.execute(params![n.id, id]).map_err(err)?;
            }
        }
    }
    tx.commit().map_err(err)?;
    Ok(hashes)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn tree_roundtrip_cycle_and_full_rollback() {
        let tmp = tempfile::tempdir().unwrap();
        let data = &tmp.path().join("data");
        let mut tree = read(data).unwrap();
        tree.lists.push(List {
            id: "a".into(),
            name: "读书会".into(),
            icon: 0,
            color: 0,
            pinned: false,
            archived: false,
        });
        let mut changes = vec![];
        for i in 0..1000 {
            tree.nodes.push(Node {
                id: i.to_string(),
                parent_id: (i > 0).then(|| (i - 1).to_string()),
                lists: vec!["a".into()],
                source: None,
            });
            if i < 55 {
                let id = uuid::Uuid::new_v4().to_string();
                changes.push(Change {
                    content: format!("- [ ] Test <!--inkstone-task:v1 {{\"id\":\"{id}\"}}-->"),
                    id,
                    expected_hash: String::new(),
                });
            }
        }
        assert_eq!(commit(data, tree, changes).unwrap().len(), 55);
        let mut tree = read(data).unwrap();
        assert_eq!(tree.nodes.len(), 1000);
        assert_eq!(tree.nodes[5].lists[0], "a");
        tree.nodes[0].parent_id = Some("999".into());
        assert!(commit(data, tree, vec![]).is_err());
        assert!(commit(data, Tree::default(), vec![]).is_err());
        let old = list(data).unwrap();
        let mut remove = old
            .into_iter()
            .map(|p| Change {
                id: p.id,
                expected_hash: p.hash,
                content: String::new(),
            })
            .collect::<Vec<_>>();
        remove.last_mut().unwrap().expected_hash = "stale".into();
        assert!(commit(data, read(data).unwrap(), remove).is_err());
        assert_eq!(list(data).unwrap().len(), 55);
        assert_eq!(read(data).unwrap().revision, 1);
        let zip = tmp.path().join("all.zip");
        maintenance::create_backup(data, &zip).unwrap();
        let restored = tmp.path().join("restored");
        maintenance::restore_backup(&zip, &restored, data).unwrap();
        assert_eq!(read(&restored).unwrap().nodes.len(), 1000);
    }
}
