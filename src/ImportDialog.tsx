import { preparePdfReader } from "./library/PageReader";
import { translate as t, msg } from "./i18n";
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import { Sparkles, Upload, X } from "lucide-react";
import ModalDialog from "./ModalDialog";
import { eligibleNotes } from "./library";
import type {
  LibraryView,
  ImportTask,
  ImportResult,
  ImportItem,
} from "./library";
export function pendingPdfPages(text:string) {
  const read = new Set([...text.matchAll(/^## (?:第 (\d+) 页 · 识别文字|Page (\d+) · OCR)\s*$/gm)].map(m=>Number(m[1]||m[2])));
  return [...text.matchAll(/^## 第 (\d+) 页\r?\n\r?\n本页没有可提取文字，尚未执行 OCR。/gm)].map(m=>Number(m[1])).filter(page=>!read.has(page));
}
function ImportedPdf({id,onOpen}:{id:string;onOpen:(id:string)=>void}) {
  const [pages,setPages]=useState<number[]>();
  const [busy,setBusy]=useState(false);
  const [error,fail]=useState("");
  const read=async()=>{
    setBusy(true);fail("");
    try {
      const {content} = await invoke<{content:string}>("note_source_snapshot",{documentId:id});
      setPages(pendingPdfPages(content));
    } catch { fail(t("请在目标空间打开文档后核对未提取页。","Open this document in its destination space to check pages.")); }
    finally { setBusy(false); }
  };
  return <div style={{gridColumn:"1 / -1"}}>
    {!pages && <button type="button" disabled={busy} onClick={read}>{t("检查待识别页","Check pages needing OCR")}</button>}
    {error && <small role="alert">{error}</small>}
    {pages && <small role="status">{t("未提取页 ","Pages needing OCR ")}{pages.length}</small>}
    {pages?.map(n=><button key={n} type="button" onClick={()=>{preparePdfReader(id,n);onOpen(id);}}>{t("核对第 "+n+" 页","Review page "+n)}</button>)}
  </div>;
}
interface Props {
  view: LibraryView;
  projectId: string;
  folderPath?: string;
  initialPaths: string[];
  task?: ImportTask;
  onBooks?: () => void;
  onOpenBook?: (id:string) => void;
  onClose: () => void;
  onFinished: (r: ImportResult) => Promise<void>;
  onBusy: (busy: boolean) => void;
  onOpen: (id: string) => void;
  onOrganize?: (project: string, ids: string[]) => void;
}
export default function ImportDialog({
  view,
  projectId,
  folderPath = "",
  initialPaths,
  task,
  onBooks,
  onOpenBook,
  onClose,
  onFinished,
  onBusy,
  onOpen,
  onOrganize,
}: Props) {
  const [project, setProject] = useState(task?.projectId ?? projectId),
    [paths, setPaths] = useState(task?.paths ?? initialPaths),
    [skip, setSkip] = useState(true),
    [attachments, setAttachments] = useState(true),
    [busy, setBusy] = useState(false),
    [picking, setPicking] = useState(false),
    [stopping, setStopping] = useState(false),
    [error, setError] = useState(""),
    [items, setItems] = useState<ImportItem[]>([]),
    [progress, setProgress] = useState({ done: 0, total: 0 }),
    [result, setResult] = useState<ImportResult | null>(null);
  const target = view.projects.find((p) => p.id === project && !p.archived);
  const folder = project === projectId ? folderPath : "";
  const [preview, setPreview] = useState<{
    books?: string[];
    sources?: string[];
    documents: number;
    images: number;
    attachments: number;
    skipped: number;
    existing: number;
    warnings: string[];
  } | null>(null);
  const [includeBooks,setIncludeBooks] = useState(true);
  const cancelBooks = useRef(false), inBooks = useRef(false);
  const books = includeBooks ? preview?.books ?? [] : [];
  const [previewError, setPreviewError] = useState("");
  const [previewAttempt, retryPreview] = useState(0);
  const targetId = target?.id;
  useEffect(() => {
    let current = true;
    setPreview(null);
    setPreviewError("");
    if (paths.length && targetId) {
      invoke<NonNullable<typeof preview>>("library_preview_import", {
        projectId: targetId,
        skipDuplicates: skip,
        paths,
        attachments,
      })
        .then((v) => {
          if (current) setPreview(v);
        })
        .catch((e) => {
          if (current) setPreviewError(String(e));
        });
    }
    return () => {
      current = false;
    };
  }, [paths, targetId, skip, attachments, previewAttempt]);
  const inFlight = useRef(false);
  const choosing = useRef(false);
  const mounted = useRef(true);
  const activeJob = useRef("");
  const retiredJobs = useRef(new Set<string>());
  const locked = busy || picking;
  const close = () => {
    if (!inFlight.current && !choosing.current) onClose();
  };
  useEffect(() => {
    mounted.current = true;
    const unlisten = listen<{
      jobId: string;
      done: number;
      total: number;
      item: ImportItem;
    }>("import-progress", (e) => {
      if (
        !mounted.current ||
        !inFlight.current ||
        retiredJobs.current.has(e.payload.jobId)
      )
        return;
      if (!activeJob.current) activeJob.current = e.payload.jobId;
      if (activeJob.current !== e.payload.jobId) return;
      setProgress({ done: e.payload.done, total: e.payload.total });
      setItems((old) => [...old, e.payload.item]);
    });
    return () => {
      mounted.current = false;
      void unlisten.then((fn) => fn());
    };
  }, []);
  const choose = async (folder: boolean) => {
    if (inFlight.current || choosing.current) return;
    choosing.current = true;
    setPicking(true);
    try {
      const selected = await open({
        directory: folder,
        multiple: !folder,
        title: folder ? "选择要复制导入的文件夹" : "选择要复制导入的文档",
        filters: folder
          ? undefined
          : [
              {
                name: t("文档、图片与电子书", "Documents, images and books"),
                extensions: [
                  "md",
                  "epub",
                  "markdown",
                  "txt",
                  "pdf",
                  "docx",
                  "json",
                  "mmd",
                  "png",
                  "jpg",
                  "jpeg",
                  "heic",
                  "heif",
                  "gif",
                  "webp",
                ],
              },
            ],
      });
      if (!mounted.current) return;
      if (selected) {
        setPaths(Array.isArray(selected) ? selected : [selected]);
        setResult(null);
        setItems([]);
      }
      setError("");
    } catch (e) {
      if (mounted.current) setError(String(e));
    } finally {
      choosing.current = false;
      if (mounted.current) setPicking(false);
    }
  };
  const run = async (retry: ImportItem[] = []) => {
    if (
      inFlight.current ||
      choosing.current ||
      !paths.length ||
      !target ||
      !preview ||
      !(preview.documents + preview.images + books.length)
    )
      return;
    inFlight.current = true;
    cancelBooks.current = false;
    const queue = retry.length ? books.filter(path=>retry.some(i=>i.source === path)) : books;
    activeJob.current = "";
    setBusy(true);
    setStopping(false);
    onBusy(true);
    setError("");
    const retained = retry.length
      ? items.filter((item) => item.status !== "failed")
      : [];
    setItems(retained);
    setResult(null);
    setProgress({ done: 0, total: 0 });
    let copied = false;
    try {
      const response = await invoke<ImportResult>("library_import", {
        projectId: project,
        folder,
        paths: retry.length ? retry.map((item) => item.source) : paths,
        skipDuplicates: skip,
        attachments,
        resumeJobId:
          result?.jobId ??
          (task?.projectId === project &&
          task.paths.length === paths.length &&
          task.paths.every((path, index) => paths[index] === path)
            ? task.id
            : null),
      });
      copied = true;
      retiredJobs.current.add(response.jobId);
      if (!response.cancelled && queue.length) {
        inBooks.current=true;
        const total=response.items.length+queue.length;
        setProgress({done:response.items.length,total});
        const {importBook}=await import("./epub/importBook");
        for(const source of queue){
          if(cancelBooks.current || !mounted.current){ response.cancelled=true; break; }
          const item=await importBook(source,()=>cancelBooks.current || !mounted.current);
          if(!item){ response.cancelled=true; break; }
          response.items.push(item);
          setItems([...retained,...response.items]);
          setProgress({done:response.items.length,total});
        }
        window.dispatchEvent(new Event("inkstone:books-closed"));
      }
      if (mounted.current) {
        setResult(response);
        setItems([...retained, ...response.items]);
      }
      await onFinished(response);
    } catch (e) {
      if (mounted.current) {
        if (!copied && retry.length) {
          setResult(result);
          setItems(items);
        }
        setError(String(e));
      }
    } finally {
      if (activeJob.current) retiredJobs.current.add(activeJob.current);
      inBooks.current = false;
      inFlight.current = false;
      if (mounted.current) {
        setBusy(false);
        setStopping(false);
      }
      onBusy(false);
    }
  };
  const stop = async () => {
    if (!inFlight.current || stopping) return;
    setStopping(true);
    cancelBooks.current=true;
    if(inBooks.current)return;
    try {
      await invoke("cancel_import");
    } catch (e) {
      if (mounted.current) {
        setError(String(e));
        setStopping(false);
      }
    }
  };
  const imported = items.filter((i) => i.status === "imported"),
    skipped = items.filter((i) => i.status === "skipped"),
    failed = items.filter((i) => i.status === "failed");
  // Retrying individually selected files preserves their original attachment roots.
  const retryFailed =
    !!result &&
    !result.cancelled &&
    !result.warnings.length &&
    failed.length > 0 &&
    failed.every((item) => paths.includes(item.source));
  const sourceNames = new Map<string, string>();
  for (const path of [...paths, ...items.map((item) => item.source)]) {
    const name = path.split(/[\\/]/).at(-1) || path;
    const previous = sourceNames.get(name);
    sourceNames.set(name, previous === undefined || previous === path ? path : "");
  }
  function location(path: string) {
    const name = path.split(/[\\/]/).at(-1) || path;
    return sourceNames.get(name) === path ? name : path;
  }
  // Use the refreshed library IDs. A duplicate may point to a pre-existing private note.
  const ready = result && !locked && onOrganize && target && !result.cancelled && result.projectId === target.id
    ? new Set(eligibleNotes(view.documents, target.id).map((d) => d.id))
    : undefined;
  const newNotes = ready
    ? [...new Set(imported.flatMap((item) =>
        item.documentId && ready.has(item.documentId) ? [item.documentId] : [],
      ))]
    : [];
  const complete =
    !!result &&
    !result.cancelled &&
    !failed.length &&
    !result.warnings.length &&
    items.length > 0;
  return (
    <ModalDialog
      label={msg("导入本地文档")}
      className={complete ? "import-modal import-done" : "import-modal"}
      busy={locked}
      onClose={close}
    >
      <div className="modal-heading">
        <div>
          <h2>{msg("导入本地文档")}</h2>
          <p>{t("PDF 按页、Word 按段落生成可编辑笔记，原件随附件包保存。", "PDF pages and Word paragraphs become editable notes. Export the bundle to keep the original.")}</p>
        </div>
        <button disabled={locked} aria-label={msg("关闭导入")} onClick={close}>
          <X size={18} />
        </button>
      </div>
      <label>
        {msg("导入到空间")}
        <select
          aria-label={msg("导入目标空间")}
          value={project}
          disabled={locked}
          onChange={(e) => {
            setProject(e.target.value);
            setItems([]);
            setResult(null);
          }}
        >
          {!target && (
            <option value={project} disabled>
              {t("目标空间不可用", "Destination unavailable")}
            </option>
          )}
          {view.projects
            .filter((p) => !p.archived)
            .map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
        </select>
      </label>
      {target ? (
        <p>
          {t("本次位置", "Destination")} · {target.title} /{" "}
          {folder || t("根目录", "Root")}
        </p>
      ) : (
        <p role="alert">
          {t(
            "目标空间已归档或已移除，请选择其他空间。",
            "The destination is archived or unavailable. Choose another space.",
          )}
        </p>
      )}
      <div className="import-pick">
        <Upload size={26} />
        <p>{msg("选择文件或文件夹，也可以直接拖入应用")}</p>
        <button
          className="button"
          disabled={locked}
          onClick={() => void choose(false)}
        >
          {msg("选择文件（可多选）")}
        </button>
        <button
          className="button"
          disabled={locked}
          onClick={() => void choose(true)}
        >
          {msg("选择文件夹")}
        </button>
        {onBooks && !paths.length && <button className="button" disabled={locked} onClick={onBooks}>
          {t("打开 EPUB","Open EPUB")}
        </button>}
      </div>
      {!complete && paths.length > 0 && (
        <ul className="import-paths">
          {paths.map((p) => (
            <li key={p} title={p}>{location(p)}</li>
          ))}
        </ul>
      )}
      {paths.length > 0 && target && !preview && !previewError && (
        <p role="status">{t("正在检查导入内容…", "Checking files…")}</p>
      )}
      {!complete && preview && (
        <div className="import-preview" role="status">
          <p>
            {t("导入预检", "Import preview")} · {preview.documents}{" "}
            {t("份文档", "documents")} · {preview.images}{" "}
            {t("张独立图片", "standalone images")} · {preview.attachments}{" "}
            {t("项附件", "assets")} · {preview.skipped} {t("项跳过", "skipped")}
          </p>
          {!!preview.books?.length && <label>
            <input type="checkbox" checked={includeBooks} disabled={locked}
              onChange={e=>setIncludeBooks(e.target.checked)}/>
            {t("电子书","Books")} · {preview.books.length} {t("本，保存本机副本，自动跳过相同电子书","copies, skip identical books automatically")}
          </label>}
          {(!!preview.books?.length || !!preview.sources?.length) && <details>
            <summary>{t("查看每个文件的去向","Review file destinations")}</summary>
            <ul className="import-paths">
              {preview.books?.map(path=><li key={path} title={path}>{path.split(/[\\/]/).pop()} → {includeBooks?t("电子书","Books"):t("跳过","Skip")}</li>)}
              {preview.sources?.map(path=><li key={path} title={path}>{path.split(/[\\/]/).pop()} → {target?.title}{folder && " / "+folder}</li>)}
            </ul>
          </details>}
          {skip && (
            <p>
              {t(
                `其中 ${preview.existing ?? 0} 项与已有或本批原件重复，将使用同一副本。`,
                `${preview.existing ?? 0} match an existing or same-batch copy and will be skipped.`,
              )}
            </p>
          )}
          {!!preview.warnings.length && (
            <details>
              <summary>{t("查看预检说明", "Preview details")}</summary>
              {preview.warnings.map((w, i) => (
                <p key={i}>{w}</p>
              ))}
            </details>
          )}
        </div>
      )}
      {previewError && (
        <div role="alert">
          {previewError}{" "}
          <button disabled={locked} onClick={() => retryPreview((n) => n + 1)}>
            {t("重新检查", "Check again")}
          </button>
        </div>
      )}
      {!complete && <div className="import-options">
        <label>
          <input
            type="checkbox"
            checked={skip}
            disabled={locked}
            onChange={(e) => {
              setSkip(e.target.checked);
              setItems([]);
              setResult(null);
            }}
          />
          {msg("跳过相同内容；同名不同内容自动保存副本")}
        </label>
        <label>
          <input
            type="checkbox"
            checked={attachments}
            disabled={locked}
            onChange={(e) => {
              setAttachments(e.target.checked);
              setItems([]);
              setResult(null);
            }}
          />
          {msg("一并复制源目录范围内的相对图片")}
        </label>
      </div>}
      {!complete && <p className="preview-help">
        {t(
          "PDF（Mac）和 DOCX 原件每份最多 8 MB，提取后正文最多 32 MiB。扫描页会标明待 OCR。文本每篇最多 32 MiB，内嵌图片最多 8 MB，独立图片最多 64 MB。",
          "PDF (Mac) and DOCX originals can be up to 8 MB, with up to 32 MiB of extracted text. Scanned pages are marked for OCR. Text files: 32 MiB, embedded images: 8 MB, standalone images: 64 MB.",
        )}
      </p>}
      {busy && (
        <div role="status">
          {msg("正在复制")} {progress.done} / {progress.total || msg("准备中")}
          <progress value={progress.done} max={progress.total || 1} />
        </div>
      )}
      {(result || items.length > 0) && (
        <div className="import-results">
          <strong>
            {result?.cancelled ? msg("已停止，可重试 · ") : ""}
            {msg("成功")} {imported.length} {msg("· 跳过")} {skipped.length}{" "}
            {msg("· 失败")} {failed.length}
          </strong>
          {result && preview && <p>
            {t("本批预检","Original preview")} · {preview.documents} {t("份文档","documents")} · {preview.images} {t("张独立图片","images")} · {preview.attachments} {t("项附件","attachments")} · {preview.skipped} {t("项跳过","skipped")}
            {t("。附件随原件计入，不单独计作成功文件。"," Attachments are included with the original file.")}
          </p>}
          {retryFailed && <p>{t("仅重试失败文件","Retry failed files only")} · {failed.length} · {t("保留成功和跳过记录","Keep successful and skipped entries")}</p>}
          {result && !complete && !retryFailed && <p>{t("重新检查将使用原始选择。为避免再次导入已有内容，请保留跳过相同内容选项。","The original selection will be rechecked. Keep duplicate skipping enabled to avoid duplicate copies.")}</p>}
          {items.map((i, n) => (
            <div className={"import-item " + i.status} key={i.source + n}>
              <span title={i.source}>{location(i.source)}</span>
              <small>{i.message}</small>
              {i.bookId && !busy && onOpenBook && <button onClick={()=>onOpenBook(i.bookId!)}>
                {t("打开电子书","Open book")}</button>}
              {i.documentId &&
                (i.status === "imported" || i.status === "skipped") &&
                !busy && (
                  <button onClick={() => onOpen(i.documentId!)}>
                    {i.status === "skipped"
                      ? msg("打开已有副本")
                      : msg("打开副本")}
                  </button>
                )}
              {!busy && i.documentId && /\.pdf$/i.test(i.source) && <ImportedPdf key={i.documentId} id={i.documentId} onOpen={onOpen}/>}
              {!busy && i.documentId && /\.docx$/i.test(i.source) && <small>{t("仅提取段落，图片文字未识别。","Paragraphs extracted. Images were not OCR processed.")}</small>}
            </div>
          ))}
          {result?.warnings.map((w, i) => (
            <p className="panel-warning" key={i}>
              {w}
            </p>
          ))}
        </div>
      )}
      {error && (
        <div role="alert" className="preview-error">
          {error}
        </div>
      )}
      <div className="modal-actions">
        {onOrganize && target && newNotes.length > 0 && (
          <button
            className="button"
            type="button"
            disabled={locked}
            onClick={() => onOrganize(target.id, newNotes)}
          >
            <Sparkles size={15} />
            {t("整理新笔记", "Organize new notes")} · {newNotes.length}
          </button>
        )}
        <button
          className={complete ? "button primary" : "button"}
          disabled={locked}
          onClick={close}
        >
          {result ? msg("完成") : msg("取消")}
        </button>
        {busy ? (
          <button
            className="button"
            disabled={stopping}
            onClick={() => void stop()}
          >
            {stopping ? msg("正在停止…") : msg("停止导入")}
          </button>
        ) : (
          !complete && (
            <button
              className="button primary"
              disabled={
                picking ||
                !paths.length ||
                !target ||
                !preview ||
                !(preview.documents + preview.images + books.length)
              }
              onClick={() => void run(retryFailed ? failed : [])}
            >
              {retryFailed
                ? msg("重试失败文件")
                : result
                  ? msg("重新检查并导入")
                  : msg("复制导入")}
            </button>
          )
        )}
      </div>
    </ModalDialog>
  );
}
