//! Space defaults affect a document's first index only. Existing layouts,
//! including exclusions and legacy automatic splits, keep their own recipe.
use super::*;
const KEY: &str = "chunk_default_v2";
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Choice {
    pub(super) revision: u64,
    strategy: String,
    max_chars: usize,
}
impl Choice {
    fn check(&self) -> Result<(), String> {
        if (128..=12000).contains(&self.max_chars)
            && (matches!(self.strategy.as_str(), "keep" | "length" | "paragraph")
                || policy::valid(&self.strategy, self.max_chars))
        {
            Ok(())
        } else {
            Err("新文档切片方式或长度无效".into())
        }
    }
}
pub(super) fn read(c: &Connection) -> Result<Choice, String> {
    let Some(raw) = db::meta(c, KEY) else {
        return Ok(Choice {
            revision: 0,
            strategy: "keep".into(),
            max_chars: 1600,
        });
    };
    let choice: Choice = serde_json::from_str(&raw).map_err(|_| "空间默认切片配置损坏")?;
    choice.check()?;
    Ok(choice)
}
pub(super) fn write(c: &Connection, mut next: Choice) -> Result<Choice, String> {
    if read(c)?.revision != next.revision {
        return Err("空间默认切片已改变，请重新查看".into());
    }
    next.strategy = policy::upgrade(&next.strategy).to_string();
    next.check()?;
    next.revision = next.revision.checked_add(1).ok_or("规则版本无效")?;
    db::set_meta(c, KEY, &serde_json::to_string(&next).map_err(err)?)?;
    Ok(next)
}
pub(super) fn initial(c: &Connection, path: &str, content: &str) -> Result<Option<Layout>, String> {
    let option = read(c)?;
    if option.strategy == "keep" {
        return Ok(None);
    }
    let next = generate(content, path, &option.strategy, option.max_chars);
    next.validate()?;
    Ok(Some(next))
}

#[cfg(test)]
mod examples {
    use super::*;
    #[test]
    fn first_index_inherits_recipe_and_subsequent_saves_keep_it() {
        let dir = tempfile::tempdir().unwrap();
        let mut c = db::open(&dir.path().join("space.db")).unwrap();
        let a = "甲\n\n乙";
        assert!(initial(&c, "a.md", a).unwrap().is_none());
        let first = write(
            &c,
            Choice {
                revision: 0,
                strategy: "auto".into(),
                max_chars: 600,
            },
        )
        .unwrap();
        assert_eq!(first.strategy, "smart2");
        assert!(refresh(&mut c, "a.md", "A", a).unwrap());
        assert_eq!(stored(&c, "a.md").unwrap().unwrap().active().count(), 1);
        let second = write(
            &c,
            Choice {
                strategy: "paragraph".into(),
                ..first.clone()
            },
        )
        .unwrap();
        assert!(write(&c, first).is_err());
        assert!(refresh(&mut c, "a.md", "A", "甲\n\n丙").unwrap());
        assert_eq!(stored(&c, "a.md").unwrap().unwrap().strategy, "smart2");
        assert!(refresh(&mut c, "b.md", "B", a).unwrap());
        assert_eq!(stored(&c, "b.md").unwrap().unwrap().active().count(), 2);
        write(
            &c,
            Choice {
                strategy: "keep".into(),
                ..second
            },
        )
        .unwrap();
        assert!(initial(&c, "c.md", a).unwrap().is_none());
    }
}
