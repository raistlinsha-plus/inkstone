//! A workspace keeps a single recoverable generation per document. History and
//! overlays are derived rows with cascading ownership, never separate documents.
use super::*;
pub(super) type Vectors = HashMap<String, Vec<u8>>;
pub(super) fn identity(c: &ChunkInput) -> String {
    files::hash(format!("{}\n\n{}", c.heading, c.text))
}
pub(super) fn schema(c: &Connection) -> bool {
    c.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE name='slice_layout')",
        [],
        |r| r.get(0),
    )
    .unwrap_or(false)
}
pub(super) fn stored(c: &Connection, path: &str) -> Result<Option<Layout>, String> {
    if !schema(c) {
        return Ok(None);
    }
    let raw: Option<String> = c
        .query_row(
            "SELECT layout FROM slice_layout WHERE path=?",
            [path],
            |r| r.get(0),
        )
        .optional()
        .map_err(err)?;
    raw.map(|s| {
        serde_json::from_str(&s).map_err(|_| "本篇切片规则损坏，未覆盖现有索引".to_string())
    })
    .transpose()
}
#[derive(Clone, Serialize, Deserialize)]
pub(super) struct StateBefore {
    pub hash: Option<String>,
    pub layout: Layout,
    pub manifest: Option<ChunkManifest>,
    pub profile: String,
    pub vector_profile: Option<String>,
    pub vector_indices: Vec<usize>,
    pub managed: bool,
}
impl StateBefore {
    pub fn load(c: &Connection, path: &str) -> Result<Self, String> {
        let info: Option<(String, String)> = c
            .query_row(
                "SELECT hash,embedding_profile FROM documents WHERE path=?",
                [path],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
            .map_err(err)?;
        let (hash, profile) = info.map(|(h, p)| (Some(h), p)).unwrap_or_default();
        let overlay = stored(c, path)?;
        let managed = overlay.is_some();
        let manifest = db::chunk_manifest(c, path)?;
        let mut stmt = c
            .prepare(
                "SELECT id,text,heading,start_line,end_line FROM chunks WHERE path=? ORDER BY id",
            )
            .map_err(err)?;
        let inputs = stmt
            .query_map([path], |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    ChunkInput {
                        text: r.get(1)?,
                        heading: r.get(2)?,
                        start_line: r.get(3)?,
                        end_line: r.get(4)?,
                    },
                ))
            })
            .map_err(err)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(err)?;
        let ids: Vec<_> = inputs.iter().map(|p| p.0).collect();
        let layout = overlay.unwrap_or_else(|| {
            Layout::from_chunks(
                manifest
                    .as_ref()
                    .map(|m| m.strategy.as_str())
                    .unwrap_or("auto"),
                1800,
                inputs.into_iter().map(|p| p.1).collect(),
            )
        });
        let existing = if db::has_vectors(c) {
            c.prepare("SELECT v.rowid FROM chunks c JOIN vectors v ON v.rowid=c.id WHERE c.path=?1 AND v.doc_path=?1").and_then(|mut q|q.query_map([path],|r|r.get::<_,i64>(0))?.collect::<Result<HashSet<_>,_>>()).map_err(err)?
        } else {
            HashSet::new()
        };
        let mut ids = ids.iter();
        let vector_indices = layout
            .parts
            .iter()
            .enumerate()
            .filter_map(|(i, p)| {
                if !p.excluded && ids.next().is_some_and(|id| existing.contains(id)) {
                    Some(i)
                } else {
                    None
                }
            })
            .collect();
        Ok(Self {
            hash,
            layout,
            manifest,
            profile,
            vector_profile: db::meta(c, "vector_profile"),
            vector_indices,
            managed,
        })
    }
    pub fn revision(&self, path: &str, hash: &str) -> Result<String, String> {
        digest(&("layout-v1", path, hash, self))
    }
    pub fn vectors(&self, c: &Connection, path: &str) -> Result<Vectors, String> {
        let mut map = Vectors::new();
        if !self.vector_indices.is_empty() && self.vector_profile.is_some() {
            let mut stmt=c.prepare("SELECT c.heading,c.text,v.embedding FROM chunks c JOIN vectors v ON c.id=v.rowid WHERE c.path=?1 AND v.doc_path=?1").map_err(err)?;
            let mut rows = stmt.query([path]).map_err(err)?;
            while let Some(row) = rows.next().map_err(err)? {
                let heading: String = row.get(0).map_err(err)?;
                let text: String = row.get(1).map_err(err)?;
                map.insert(
                    files::hash(format!("{heading}\n\n{text}")),
                    row.get(2).map_err(err)?,
                );
            }
        }
        Ok(map)
    }
    pub fn keys(&self) -> HashSet<String> {
        self.vector_indices
            .iter()
            .filter_map(|i| self.layout.parts.get(*i))
            .map(|p| identity(&p.chunk))
            .collect()
    }
    pub fn checkpoint(
        &self,
        c: &Connection,
        path: &str,
        hash: &str,
        vectors: &Vectors,
    ) -> Result<(), String> {
        // A changed source can never be rolled back to its previous bytes.
        if self.hash.as_deref().is_some_and(|old| old != hash) {
            return Ok(());
        }
        c.execute("DELETE FROM slice_history WHERE path=?", [path])
            .map_err(err)?;
        c.execute(
            "INSERT INTO slice_history(path,snapshot,source_hash) VALUES(?,?,?)",
            params![path, serde_json::to_string(self).map_err(err)?, hash],
        )
        .map_err(err)?;
        for &i in &self.vector_indices {
            let bytes = vectors
                .get(&identity(&self.layout.parts[i].chunk))
                .ok_or("旧向量不完整，已保留原索引")?;
            c.execute(
                "INSERT INTO slice_history_vectors VALUES(?,?,?)",
                params![path, i, bytes],
            )
            .map_err(err)?;
        }
        Ok(())
    }
}
pub(super) fn available(c: &Connection, path: &str, hash: &str) -> bool {
    schema(c)
        && c.query_row(
            "SELECT EXISTS(SELECT 1 FROM slice_history WHERE path=? AND source_hash=?)",
            params![path, hash],
            |r| r.get(0),
        )
        .unwrap_or(false)
}
pub(super) fn publish(
    c: &Connection,
    path: &str,
    title: &str,
    hash: &str,
    layout: &Layout,
    managed: bool,
    manifest: Option<&ChunkManifest>,
    profile: &str,
    vectors: &Vectors,
) -> Result<Vec<i64>, String> {
    layout.validate()?;
    let chunks = layout.active().cloned().collect::<Vec<_>>();
    let ids = db::replace_rows(c, path, hash, &chunks, title)?;
    if managed {
        c.execute(
            "INSERT INTO slice_layout VALUES(?,?,?)",
            params![
                path,
                serde_json::to_string(layout).map_err(err)?,
                layout.parts.len() - chunks.len()
            ],
        )
        .map_err(err)?;
    }
    if let Some(m) = manifest {
        db::set_chunk_manifest(c, path, m)?
    }
    let mut copied = 0;
    for (part, id) in chunks.iter().zip(&ids) {
        if let Some(blob) = vectors.get(&identity(part)) {
            c.execute(
                "INSERT INTO vectors(rowid,embedding,doc_path) VALUES(?,?,?)",
                params![id, blob, path],
            )
            .map_err(err)?;
            copied += 1;
        }
    }
    let profile = if copied == 0 && !chunks.is_empty() && profile != "keyword-v3" {
        ""
    } else {
        profile
    };
    db::mark_plain(c, path, profile)?;
    if !db::keyword_complete(c, path, hash) {
        return Err("关键词自检失败，未切换索引".into());
    }
    Ok(ids)
}

pub(super) fn restore(
    c: &Connection,
    path: &str,
    title: &str,
    hash: &str,
    revision: &str,
) -> Result<(), String> {
    let current = StateBefore::load(c, path)?;
    if current.hash.as_deref() != Some(hash) || current.revision(path, hash)? != revision {
        return Err("原文或切片已变化，不能回退到旧版本".into());
    }
    let snapshot: String = c
        .query_row(
            "SELECT snapshot FROM slice_history WHERE path=? AND source_hash=?",
            params![path, hash],
            |r| r.get(0),
        )
        .optional()
        .map_err(err)?
        .ok_or("没有可恢复的上一版")?;
    let saved: StateBefore = serde_json::from_str(&snapshot).map_err(|_| "上一版记录损坏")?;
    if saved.hash.is_none() {
        db::delete_document(c, path)?;
        return Ok(());
    }
    if saved.hash.as_deref() != Some(hash) {
        return Err("上版对应的原文已变化".into());
    }
    let mut vectors = HashMap::new();
    if !saved.vector_indices.is_empty() {
        if saved.vector_profile != db::meta(c, "vector_profile") || !db::has_vectors(c) {
            return Err("空间向量模型已变化，无法安全恢复旧向量".into());
        }
        for &i in &saved.vector_indices {
            let blob: Vec<u8> = c
                .query_row(
                    "SELECT embedding FROM slice_history_vectors WHERE path=? AND ordinal=?",
                    params![path, i],
                    |r| r.get(0),
                )
                .map_err(err)?;
            vectors.insert(
                identity(&saved.layout.parts.get(i).ok_or("上版向量范围损坏")?.chunk),
                blob,
            );
        }
    }
    publish(
        c,
        path,
        title,
        hash,
        &saved.layout,
        saved.managed,
        saved.manifest.as_ref(),
        &saved.profile,
        &vectors,
    )?;
    c.execute("DELETE FROM slice_history WHERE path=?", [path])
        .map_err(err)?;
    Ok(())
}
