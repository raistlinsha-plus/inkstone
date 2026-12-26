use crate::{
    calendar, check_idle, documents, library, open_workspace, workspace, AppState, WorkspaceView,
};
use std::{
    path::Path,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
};
use tauri::{Emitter, State};
#[tauri::command]
pub async fn library_trash_detail(
    state: State<'_, AppState>,
    project_id: String,
    document_id: String,
) -> Result<library::lifecycle::TrashDetail, String> {
    let data = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        library::lifecycle::detail(&data, &project_id, &document_id)
    })
    .await
    .map_err(|_| "回收站详情读取失败".to_string())?
}
#[tauri::command]
pub async fn library_purge_preview(
    state: State<'_, AppState>,
    project_id: String,
    document_id: String,
) -> Result<library::lifecycle::PurgePreview, String> {
    check_idle(&state)?;
    let data = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        library::lifecycle::preview(&data, &project_id, &document_id)
    })
    .await
    .map_err(|_| "删除预览未完成".to_string())?
}
#[tauri::command]
pub async fn library_purge_execute(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    project_id: String,
    document_id: String,
    token: String,
    operation_id: String,
    confirmation: String,
) -> Result<library::lifecycle::PurgeResult, String> {
    check_idle(&state)?;
    let data = state.data_dir.clone();
    let project = project_id.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        library::lifecycle::execute(
            &data,
            &project_id,
            &document_id,
            &token,
            &operation_id,
            &confirmation,
        )
    })
    .await
    .map_err(|_| "删除结果暂不可读，请查询操作状态".to_string())??;
    let _ = app.emit(
        "library-lifecycle-changed",
        serde_json::json!({"projectId":project,"status":result.status}),
    );
    Ok(result)
}
#[tauri::command]
pub async fn library_purge_status(
    state: State<'_, AppState>,
    project_id: String,
    operation_id: String,
) -> Result<library::lifecycle::PurgeResult, String> {
    library::lifecycle::status(&state.data_dir, &project_id, &operation_id)
}
#[tauri::command]
pub async fn library_get_view(
    state: State<'_, AppState>,
    project_id: String,
) -> Result<library::ViewPreferences, String> {
    library::get_view(&state.data_dir, &project_id)
}
#[tauri::command]
pub async fn library_set_view(
    state: State<'_, AppState>,
    project_id: String,
    preferences: library::ViewPreferences,
) -> Result<(), String> {
    let _permit = crate::maintenance::mutation(&state.data_dir)?;
    library::set_view(&state.data_dir, &project_id, &preferences)
}
#[tauri::command]
pub async fn library_list(state: State<'_, AppState>) -> Result<library::LibraryView, String> {
    library::list(&state.data_dir)
}
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnswerSourceVersion {
    archived: bool,
    document: library::Document,
    hash: String,
    lines: usize,
}

#[tauri::command]
pub async fn library_answer_source(
    state: State<'_, AppState>,
    document_id: String,
) -> Result<Option<AnswerSourceVersion>, String> {
    let data = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if document_id.len() != 36 || uuid::Uuid::parse_str(&document_id).is_err() {
            return Ok(None);
        }
        let Ok(document) = library::get(&data, &document_id) else {
            return Ok(None);
        };
        if document.status != "ready" {
            return Ok(None);
        }
        let root = library::project_root(&data, &document.project_id)?;
        let Ok(content) = crate::files::resolve(&root, &document.path, false)
            .and_then(|path| crate::files::read_text(&path))
        else {
            return Ok(None);
        };
        Ok(Some(AnswerSourceVersion {
            archived: crate::organization::is_archived(&data, &document.project_id)?,
            document,
            hash: crate::files::hash(&content),
            lines: content.split('\n').count(),
        }))
    })
    .await
    .map_err(|_| "引用版本检查未完成".to_string())?
}

#[tauri::command]
pub async fn open_library(
    state: State<'_, AppState>,
    project_id: Option<String>,
) -> Result<WorkspaceView, String> {
    check_idle(&state)?;
    let id = project_id.unwrap_or_else(|| library::last_project(&state.data_dir));
    let root = library::project_root(&state.data_dir, &id)?;
    if id != library::OFFLINE_EXAMPLE_PROJECT {
        library::select_project(&state.data_dir, &id)?;
    }
    open_workspace(state, root.display().to_string()).await
}

#[tauri::command]
pub async fn reconcile_library(app:tauri::AppHandle,state:State<'_,AppState>,project_id:String)->Result<usize,String>{
    use tauri::Manager;
    let data=state.data_dir.clone();
    let generation=state.workspace_generation.load(Ordering::SeqCst);
    if library::project_at_root(&data,&workspace(&state)?.root).as_deref()!=Some(&project_id) {return Err("空间已切换".into())}
    tauri::async_runtime::spawn_blocking(move||{
        let _permit=crate::maintenance::mutation(&data)?;
        let state=app.state::<AppState>();
        documents::reconcile(&data,&project_id,||state.workspace_generation.load(Ordering::SeqCst)!=generation)
    }).await.map_err(|_|"空间刷新未完成".to_string())?
}
#[tauri::command]
pub async fn library_create_project(
    state: State<'_, AppState>,
    title: String,
) -> Result<library::Project, String> {
    let _permit = crate::maintenance::mutation(&state.data_dir)?;
    library::create_project(&state.data_dir, &title)
}
#[tauri::command]
pub async fn library_rename_project(
    state: State<'_, AppState>,
    id: String,
    title: String,
) -> Result<library::Project, String> {
    let _permit = crate::maintenance::mutation(&state.data_dir)?;
    library::rename_project(&state.data_dir, &id, &title)
}

#[tauri::command]
pub async fn library_check_source_update(
    state: State<'_, AppState>,
    id: String,
) -> Result<library::SourceUpdatePreview, String> {
    let data = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || library::check_source_update(&data, &id))
        .await
        .map_err(|_| "来源检查未完成".to_string())?
}
#[tauri::command]
pub async fn library_history(
    state: State<'_, AppState>,
    id: String,
) -> Result<Vec<library::HistoryVersion>, String> {
    let data = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || library::history(&data, &id))
        .await
        .map_err(|_| "历史读取未完成".to_string())?
}
#[tauri::command]
pub async fn library_preview_version(
    state: State<'_, AppState>,
    id: String,
    version_id: String,
    expected_managed_fingerprint: String,
) -> Result<serde_json::Value, String> {
    let data = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        library::preview_version(&data, &id, &version_id, &expected_managed_fingerprint)
    }).await.map_err(|_| "历史预览未完成".to_string())?
}
fn refresh_update(
    data: &std::path::Path,
    mut result: library::UpdateResult,
) -> library::UpdateResult {
    let d = &result.document;
    let refreshed = (|| {
        let ws = documents::library_workspace(data, &d.project_id)?;
        let path = crate::files::resolve(&ws.root, &d.path, false)?;
        documents::with_write_lock(&path, || {
            let text = crate::files::read_text(&path)?;
            documents::refresh_local(&ws, data, &d.path, &text)
        })
    })();
    if refreshed.is_err() {
        result.warning = Some(format!(
            "{}正文已保存；本地索引稍后需要更新。",
            result.warning.map(|s| s + "\n").unwrap_or_default()
        ));
    }
    let _ = calendar::refresh(data, &d.project_id);
    result
}
#[tauri::command]
pub async fn library_apply_source_update(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    id: String,
    expected_managed_fingerprint: String,
    expected_source_fingerprint: String,
    keep_both: bool,
) -> Result<library::UpdateResult, String> {
    let permit = crate::maintenance::mutation(&state.data_dir)?;
    check_idle(&state)?;
    let data = state.data_dir.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let result = library::apply_source_update(
            &data,
            &id,
            &expected_managed_fingerprint,
            &expected_source_fingerprint,
            keep_both,
        )?;
        Ok::<_, String>(refresh_update(&data, result))
    })
    .await
    .map_err(|_| "来源更新未完成，请核对文档和历史记录".to_string())??;
    drop(permit);
    crate::organize::schedule(app.clone());
    crate::wiki::schedule(app);
    Ok(result)
}
#[tauri::command]
pub async fn library_restore_version(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    id: String,
    version_id: String,
    expected_managed_fingerprint: String,
) -> Result<library::UpdateResult, String> {
    let permit = crate::maintenance::mutation(&state.data_dir)?;
    check_idle(&state)?;
    let data = state.data_dir.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let result =
            library::restore_version(&data, &id, &version_id, &expected_managed_fingerprint)?;
        Ok::<_, String>(refresh_update(&data, result))
    })
    .await
    .map_err(|_| "历史恢复未完成，请核对文档和历史记录".to_string())??;
    drop(permit);
    crate::organize::schedule(app.clone());
    crate::wiki::schedule(app);
    Ok(result)
}
#[tauri::command]
pub async fn library_create_document(
    state: State<'_, AppState>,
    project_id: String,
    title: String,
    content: String,
    folder: Option<String>,
    copy_from: Option<String>,
) -> Result<library::Document, String> {
    let data = state.data_dir.clone();
    if copy_from.is_some() && library::project_root(&data, &project_id)? != workspace(&state)?.root {
        return Err("空间已切换，请返回原空间另存副本".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let _permit = crate::maintenance::mutation(&data)?;
        let folder = folder.as_deref().unwrap_or("");
        let doc = if let Some(source) = copy_from {
            library::copy_note(&data, &project_id, &source, &title, &content, folder)?
        } else {
            library::create_with_assets(&data, &project_id, &title, &content, None, None, folder)?.0
        };
        if let Ok(ws) = documents::library_workspace(&data, &project_id) {
            let _ = documents::refresh_local(&ws, &data, &doc.path, &content);
        }
        Ok(doc)
    })
    .await
    .map_err(|_| "文档创建中断，请核对文档库".to_string())?
}
#[tauri::command]
pub async fn library_prepare_local_example(
    state: State<'_, AppState>,
) -> Result<library::Document, String> {
    check_idle(&state)?;
    let data = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _permit = crate::maintenance::mutation(&data)?;
        library::prepare_isolated_local_example(&data)
    })
    .await
    .map_err(|_| "离线样例准备未完成，请重试。".to_string())?
}
#[tauri::command]
pub async fn library_rename(
    state: State<'_, AppState>,
    id: String,
    title: String,
) -> Result<(), String> {
    let _permit = crate::maintenance::mutation(&state.data_dir)?;
    library::rename(&state.data_dir, &id, &title)?;
    let d = library::get(&state.data_dir, &id)?;
    if let Ok(ws) = documents::library_workspace(&state.data_dir, &d.project_id) {
        if let Ok(path) = crate::files::resolve(&ws.root, &d.path, false) {
            let _ = documents::with_write_lock(&path, || {
                let text = crate::files::read_text(&path)?;
                documents::refresh_local(&ws, &state.data_dir, &d.path, &text)
            });
        }
    }
    Ok(())
}
#[tauri::command]
pub async fn library_trash(
    state: State<'_, AppState>,
    id: String,
    restore: bool,
) -> Result<(), String> {
    let _permit = crate::maintenance::mutation(&state.data_dir)?;
    let d = library::get(&state.data_dir, &id)?;
    library::trash(&state.data_dir, &id, restore)?;
    if let Ok(ws) = workspace(&state) {
        if library::project_at_root(&state.data_dir, &ws.root).as_deref() == Some(&d.project_id) {
            let _ = crate::db::open_with_timeout(&ws.db, std::time::Duration::from_millis(80))
                .and_then(|c| crate::db::delete_document(&c, &d.path));
        }
    }
    if restore {
        if let Ok(ws) = documents::library_workspace(&state.data_dir, &d.project_id) {
            if let Ok(path) = crate::files::resolve(&ws.root, &d.path, false) {
                let _ = documents::with_write_lock(&path, || {
                    let text = crate::files::read_text(&path)?;
                    documents::refresh_local(&ws, &state.data_dir, &d.path, &text)
                });
            }
        }
    }
    let _ = calendar::refresh(&state.data_dir, &d.project_id);
    Ok(())
}
struct ImportGuard(Arc<AtomicBool>);
impl Drop for ImportGuard {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst)
    }
}
#[tauri::command]
pub async fn library_import(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    project_id: String,
    paths: Vec<String>,
    skip_duplicates: bool,
    attachments: bool,
    resume_job_id: Option<String>,
    folder: Option<String>,
) -> Result<library::ImportResult, String> {
    let _permit = crate::maintenance::mutation(&state.data_dir)?;
    check_idle(&state)?;
    if state.import_busy.swap(true, Ordering::SeqCst) {
        return Err("已有导入正在进行".into());
    }
    let guard = ImportGuard(state.import_busy.clone());
    state.import_cancel.store(false, Ordering::SeqCst);
    let data = state.data_dir.clone();
    let cancel = state.import_cancel.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;
        let watched = crate::organize::import_scope(&data, &project_id);
        let mut result = library::import_into_folder(
            &data,
            &project_id,
            &paths,
            skip_duplicates,
            attachments,
            &cancel,
            |p| {
                let _ = app.emit("import-progress", p);
            },
            folder.as_deref().unwrap_or_default(),
        )?;
        if documents::refresh_project(&data, &project_id).is_err() {
            result
                .warnings
                .push("副本已保存；本地索引有未完成项，请更新知识库。".into());
        }
        let _ = calendar::refresh(&data, &project_id);
        if let Some(token) = watched {
            if crate::organize::receive_imports(&data, &project_id, &token, &result).is_err() {
                result.warnings.push("整理范围有变，请到空间内手动选择新笔记。 / Recheck new notes in your space.".into());
            }
        }
        crate::organize::schedule(app.clone());
        crate::wiki::schedule(app);
        if !result.cancelled {
            if let Some(id) = resume_job_id {
                let _ = library::retried(&data, &id);
            }
        }
        Ok(result)
    })
    .await
    .map_err(|_| "导入任务未完成，请重新打开文档库查看恢复记录".to_string())?
}
#[tauri::command]
pub fn cancel_import(state: State<'_, AppState>) {
    state.import_cancel.store(true, Ordering::SeqCst)
}
#[tauri::command]
pub async fn library_bundle_preview(
    state: State<'_, AppState>, project_id: String, document_id: Option<String>, options: library::bundle::Options
) -> Result<library::bundle::Preview,String> {
    let data=state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        library::bundle::plan(&data,&project_id,document_id.as_deref(),options,None)
    }).await.map_err(|_| "无法读取文件清单".to_string())?
}
#[tauri::command]
pub async fn library_export(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    project_id: String,
    document_id: Option<String>,
    bundle: bool,
    options: Option<library::bundle::Options>,
    digest: Option<String>,
    original: Option<bool>,
    relative: Option<String>,
) -> Result<(), String> {
    let data = state.data_dir.clone();
    let document = document_id
        .as_deref()
        .map(|id| library::get(&data, id))
        .transpose()?;
    if document
        .as_ref()
        .is_some_and(|d| d.project_id != project_id || d.status != "ready")
    {
        return Err("文档已移除或不在所选空间".into());
    }
    if original == Some(true) {
        let document = document.ok_or("请选择单个文档")?;
        let (name, bytes) = tauri::async_runtime::spawn_blocking(move || library::export_office_original(&data, &document, relative.as_deref()))
            .await.map_err(|_| "读取原件失败")??;
        let ext = Path::new(&name).extension().and_then(|x|x.to_str()).ok_or("原件缺少后缀")?;
        if let Some(target) = crate::export_destination::choose(&app, &name, "原始文档", ext).await? {
            if target.extension().and_then(|e|e.to_str()).is_none_or(|e|!e.eq_ignore_ascii_case(ext)) {
                return Err("请保留原件的格式后缀".into());
            }
            return tauri::async_runtime::spawn_blocking(move || crate::files::write_atomic(&target, &bytes))
                .await.map_err(|_| "导出原件失败")?;
        }
        return Ok(());
    }
    let (name, label, extension) = if bundle {
        let title = match &document {
            Some(d) => format!("{} 附件包", d.title),
            None => library::project_title(&data, &project_id)?,
        };
        (
            format!("{}.zip", title.replace(['/', '\\', ':'], "_")),
            "含附件的文档包",
            "zip",
        )
    } else {
        let path = Path::new(&document.as_ref().ok_or("请选择文档")?.path);
        let name = path
            .file_name()
            .and_then(|name| name.to_str())
            .ok_or("文档文件名无效")?;
        let extension = path
            .extension()
            .and_then(|ext| ext.to_str())
            .ok_or("文档后缀无效")?;
        (name.to_owned(), "文档", extension)
    };
    let Some(target) = crate::export_destination::choose(&app, &name, label, extension).await?
    else {
        return Ok(());
    };
    tauri::async_runtime::spawn_blocking(move || {
        if bundle {
            let digest = digest.ok_or("请先核对导出清单")?;
            library::bundle::plan(&data,&project_id,document_id.as_deref(),options.unwrap_or_default(),Some((&target,&digest))).map(|_| ())
        } else {
            library::export_file(&data, &document_id.ok_or("请选择文档")?, &target)
        }
    })
    .await
    .map_err(|_| "导出任务未完成".to_string())?
}
#[tauri::command]
pub async fn library_reveal(state: State<'_, AppState>, project_id: String) -> Result<(), String> {
    let root = library::project_root(&state.data_dir, &project_id)?;
    crate::desktop_open::open_folder(&root)
}

#[tauri::command]
pub fn library_archive_import(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let _permit = crate::maintenance::mutation(&state.data_dir)?;
    library::archive_import(&state.data_dir, &id)
}

#[tauri::command]
pub async fn library_recovery_report(
    state: State<'_, AppState>,
) -> Result<library::RecoveryReport, String> {
    library::recovery_report(&state.data_dir)
}
#[tauri::command]
pub async fn library_retry_recovery(
    state: State<'_, AppState>,
) -> Result<library::RecoveryReport, String> {
    check_idle(&state)?;
    let data = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _exclusive = crate::maintenance::exclusive_recovery(&data)?;
        let result = library::lifecycle::recover(&data).and_then(|_| library::recover(&data));
        crate::maintenance::set_managed_error(&data, result.as_ref().err().cloned());
        result
    })
    .await
    .map_err(|_| "恢复检查未完成，原文件保留".to_string())?
}
#[tauri::command]
pub async fn library_relink_preview(
    state: State<'_, AppState>,
    id: String,
    choices: Option<Vec<library::RelinkChoice>>,
) -> Result<library::RelinkPreview, String> {
    let data = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        library::relink_preview(&data, &id, &choices.unwrap_or_default())
    })
    .await
    .map_err(|_| "链接预览未完成".to_string())?
}
#[tauri::command]
pub async fn library_relink_apply(
    state: State<'_, AppState>,
    id: String,
    expected_managed_fingerprint: String,
    expected_catalog_fingerprint: String,
    choices: Vec<library::RelinkChoice>,
) -> Result<library::UpdateResult, String> {
    let _permit = crate::maintenance::mutation(&state.data_dir)?;
    check_idle(&state)?;
    let data = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let result = library::relink_apply(
            &data,
            &id,
            &expected_managed_fingerprint,
            &expected_catalog_fingerprint,
            &choices,
        )?;
        Ok(refresh_update(&data, result))
    })
    .await
    .map_err(|_| "链接修复未完成，请核对正文与历史".to_string())?
}

#[cfg(test)]
mod archive_lifecycle_tests {
    use super::*;
    use tauri::Manager;

    #[tokio::test]
    async fn archived_citation_cannot_change_catalog_or_purge_a_document() {
        let temp = tempfile::tempdir().unwrap();
        let data = temp.path();
        let app = tauri::test::mock_builder()
            .manage(
                crate::evaluation_v086::isolated_state(
                    data,
                    Default::default(),
                    Default::default(),
                )
                .unwrap(),
            )
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let space = library::create_project(data, "引用来源").unwrap().id;
        let note = library::create_document(data, &space, "会议.md", "保存的原文").unwrap();
        let binned = library::create_document(data, &space, "会议草稿.md", "草稿原文").unwrap();
        library_trash(app.state(), binned.id.clone(), false)
            .await
            .unwrap();
        let preview = library::lifecycle::preview(data, &space, &binned.id).unwrap();
        crate::organization::library_layout(
            app.state(),
            space.clone(),
            Some("archive".into()),
            Some("true".into()),
            None,
        )
        .await
        .unwrap();
        let citation = library_answer_source(app.state(), note.id.clone())
            .await
            .unwrap()
            .unwrap();
        assert!(citation.archived);
        assert_eq!(citation.hash, crate::files::hash("保存的原文"));
        let rename = library_rename(app.state(), note.id.clone(), "改名.md".into()).await;
        let trash = library_trash(app.state(), note.id.clone(), false).await;
        let fresh_preview = library::lifecycle::preview(data, &space, &binned.id);
        let purge = library::lifecycle::execute(
            data,
            &space,
            &binned.id,
            &preview.token,
            &uuid::Uuid::new_v4().to_string(),
            "删除",
        );
        let restore = library_trash(app.state(), binned.id.clone(), true).await;
        let attempts = [
            rename.err(),
            trash.err(),
            restore.err(),
            purge.err(),
            fresh_preview.err(),
        ];
        assert!(
            attempts
                .iter()
                .all(|message| message.as_deref().is_some_and(|s| s.contains("归档"))),
            "{attempts:?}"
        );
        assert_eq!(library::get(data, &note.id).unwrap().title, "会议.md");
        assert_eq!(library::get(data, &note.id).unwrap().status, "ready");
        assert_eq!(library::get(data, &binned.id).unwrap().status, "trashed");
        let root = library::project_root(data, &space).unwrap();
        assert_eq!(
            std::fs::read(root.join(note.path)).unwrap(),
            "保存的原文".as_bytes()
        );
        assert_eq!(
            std::fs::read(root.join(binned.path)).unwrap(),
            "草稿原文".as_bytes()
        );
        crate::organization::library_layout(
            app.state(),
            space.clone(),
            Some("archive".into()),
            Some("false".into()),
            None,
        )
        .await
        .unwrap();
        library_rename(app.state(), note.id.clone(), "改名.md".into())
            .await
            .unwrap();
        library_trash(app.state(), binned.id, true).await.unwrap();
    }
}

#[cfg(target_os="macos")]
pub(crate) fn scan_page(bytes:&[u8],page:u32)->Result<serde_json::Value,String>{
    use std::ffi::{c_char,CStr};
    extern "C" {
        fn inkstone_read_page(bytes:*const u8,length:usize,page:u32)->*mut c_char;
        fn ink_pdf_free(ptr:*mut c_char);
    }
    // The bridge reads the slice synchronously and returns an owned UTF-8 JSON string.
    let result = unsafe{inkstone_read_page(bytes.as_ptr(), bytes.len(),page)};
    if result.is_null(){return Err("无法识别所选页，请核对页码及 PDF 权限。".into());}
    let parsed=unsafe{serde_json::from_slice(CStr::from_ptr(result).to_bytes())};
    unsafe{ink_pdf_free(result)};
    parsed.map_err(|_|"无法解析识别结果".into())
}
#[tauri::command]
pub async fn library_scan_page(state:State<'_,AppState>, document_id:String, page:u32)->Result<serde_json::Value,String>{
    let data=state.data_dir.clone();
    let root=workspace(&state)?.root;
    tauri::async_runtime::spawn_blocking(move || {
        // Closing the page reader detaches the UI. Limit concurrent native decodes as well.
        static SCAN: std::sync::Mutex<()> = std::sync::Mutex::new(());
        let _guard = match SCAN.try_lock() {
            Ok(lock) => lock,
            Err(std::sync::TryLockError::Poisoned(e)) => e.into_inner(),
            Err(std::sync::TryLockError::WouldBlock) => return Err("正在识别其他页面，请稍后重试。".into()),
        };
        let doc=library::get(&data,&document_id)?;
        if doc.status!="ready" || library::project_root(&data,&doc.project_id)?.canonicalize().map_err(|_|"无法读取资料")? !=root{
            return Err("请在当前空间打开原笔记。".to_string());
        }
        let (name,bytes)=library::export_office_original(&data,&doc,None)?;
        if !name.to_lowercase().ends_with(".pdf")||page==0||page>2000{return Err("请选择有效的 PDF 页面".into());}
        #[cfg(target_os="macos")]
        {scan_page(&bytes,page)}
        #[cfg(not(target_os="macos"))]
        {let _=bytes; Err("当前仅 Mac 版支持本机识别。".into())}
    }).await.map_err(|_|"识别中断".to_string())?
}
