//! One editable shot list per space. Reference IDs never leave the local library.
use super::*;
use std::io::{Seek, SeekFrom};
const INVALID: &str = "分镜格式无效或超出限制";
#[derive(Default, Serialize, Deserialize, Debug)]
#[serde(deny_unknown_fields)]
pub struct Reel {
    revision: u64,
    title: String,
    shots: Vec<Shot>,
}
#[derive(Serialize, Deserialize, Debug)]
#[serde(deny_unknown_fields)]
struct Shot {
    prompt: String,
    size: String,
    duration: u8,
    frame: Option<String>,
}
impl Reel {
    fn validate(&self) -> Result<()> {
        if self.title.chars().count() > 100 || self.shots.len() > 48 {
            return Err(INVALID.into());
        }
        for s in &self.shots {
            if !matches!(s.size.as_str(), "1280x720" | "720x1280")
                || !matches!(s.duration, 4 | 8 | 12)
                || s.prompt.chars().count() > 4000
            {
                return Err(INVALID.into());
            }
            if let Some(id) = &s.frame {
                valid_id(id)?
            }
        }
        Ok(())
    }
    fn load(dir: &Path) -> Result<Self> {
        let p = dir.join("storyboard.json");
        if matches!(fs::symlink_metadata(&p),Err(e) if e.kind()==std::io::ErrorKind::NotFound) {
            return Ok(Self::default());
        }
        let reel: Self = read(&p, 2 * 1024 * 1024)?;
        reel.validate()?;
        Ok(reel)
    }
    fn save(mut self, dir: &Path) -> Result<Self> {
        self.validate()?;
        if Self::load(dir)?.revision != self.revision {
            return Err("分镜已在其他窗口修改，请重新打开核对".into());
        }
        self.revision = self.revision.checked_add(1).ok_or(INVALID)?;
        let bytes = serde_json::to_vec(&self).map_err(|_| INVALID)?;
        files::write_atomic(&dir.join("storyboard.json"), &bytes)?;
        Ok(self)
    }
    fn pack(&self, dir: &Path, mut dest: impl Write + Seek) -> Result<()> {
        self.validate()?;
        if self.shots.is_empty() {
            return Err(INVALID.into());
        }
        let mut zip = zip::ZipWriter::new(&mut dest);
        let mut script = vec![];
        let mut total = 0;
        for (i, s) in self.shots.iter().enumerate() {
            let mut frame = None;
            if let Some(id) = &s.frame {
                let v: Value = read(&dir.join(format!("{id}.image")), IMAGE_MAX)?;
                let (mime, image) = pixels(v["url"].as_str().ok_or(INVALID)?)?;
                total += image.len();
                if total > 256 * 1024 * 1024 {
                    return Err("分镜包图片总量超过 256 MiB".into());
                }
                let name = format!("frame-{:02}.{}", i + 1, &mime[6..]);
                works::zip_entry(&mut zip, &name, &image)?;
                frame = Some(name);
            }
            script.push(json!({"shot":i+1,"prompt":s.prompt,"size":s.size,"seconds":s.duration,"frame":frame}));
        }
        let manifest = json!({"format":"inkstone-storyboard-1","title":self.title,"shots":script});
        works::zip_entry(
            &mut zip,
            "storyboard.json",
            &serde_json::to_vec_pretty(&manifest).map_err(|_| INVALID)?,
        )?;
        zip.finish().map_err(|_| "无法导出分镜")?;
        Ok(())
    }
}
#[tauri::command]
pub async fn studio_reel(
    state: State<'_, AppState>,
    project_id: String,
    change: Option<Reel>,
) -> Result<Reel> {
    let dir = root(&state.data_dir, &project_id)?;
    let _lock = works::WORKS.lock().await;
    match change {
        Some(v) => v.save(&dir),
        None => Reel::load(&dir),
    }
}
#[tauri::command]
pub async fn studio_reel_export(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    project_id: String,
    revision: u64,
) -> Result<bool> {
    let dir = root(&state.data_dir, &project_id)?;
    let Some(out) = crate::export_destination::choose(&app, "Storyboard.zip", "ZIP", "zip").await?
    else {
        return Ok(false);
    };
    let _lock = works::WORKS.lock().await;
    tauri::async_runtime::spawn_blocking(move || {
        let reel = Reel::load(&dir)?;
        if reel.revision != revision {
            return Err("分镜已变化，请重新核对".into());
        }
        let mut tmp = tempfile::tempfile().map_err(|_| "无法暂存分镜")?;
        reel.pack(&dir, &mut tmp)?;
        tmp.seek(SeekFrom::Start(0)).map_err(|_| "无法读取分镜包")?;
        files::write_atomic_from(&out, tmp)?;
        Ok(true)
    })
    .await
    .map_err(|_| "分镜导出失败")?
}
#[cfg(test)]
mod tests {
    use super::*;
    fn example() -> Reel {
        serde_json::from_value(json!({"title":"day","revision":0,"shots":[{"size":"720x1280","duration":4,"prompt":"sunrise"}]})).unwrap()
    }
    #[test]
    fn compare_on_save_and_no_implicit_media_export() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path();
        let saved = example().save(dir).unwrap();
        assert!(example().save(dir).is_err());
        assert_eq!(Reel::load(dir).unwrap().revision, 1);
        let mut out = std::io::Cursor::new(vec![]);
        saved.pack(dir, &mut out).unwrap();
        let zip = zip::ZipArchive::new(out).unwrap();
        assert_eq!(zip.len(), 1);
        let mut broken = example();
        broken.shots[0].frame = Some("../other".into());
        assert!(broken.validate().is_err());
        broken.shots[0].frame = Some(Uuid::new_v4().to_string());
        assert!(broken.pack(dir, std::io::Cursor::new(vec![])).is_err());
    }
}
