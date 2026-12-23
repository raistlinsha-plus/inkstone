//! Only report the current published title when all its inputs remain readable.
use super::*;
pub(crate) fn changed(
    data: &Path,
    space: &str,
    hashes: &HashMap<String, String>,
) -> Result<Vec<(String, String)>, String> {
    if !store::exists(data)? {
        return Ok(vec![]);
    }
    let conn = store::read(data)?;
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    let policy = store::policy(&tx, space)?;
    let mut out = vec![];
    if !policy.enabled {
        return Ok(out);
    }
    for (_, _, content) in store::pages(&tx, space)? {
        if !content.inputs.iter().all(|i| {
            policy.document_ids.contains(&i.document_id) && hashes.contains_key(&i.document_id)
        }) || !content.originals().all(|r| {
            content
                .inputs
                .iter()
                .any(|i| i.document_id == r.document_id && i.hash == r.hash)
        }) {
            continue;
        }
        for input in &content.inputs {
            if hashes.get(&input.document_id) != Some(&input.hash) {
                out.push((input.document_id.clone(), content.title.clone()));
            }
        }
    }
    Ok(out)
}
