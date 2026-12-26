import { workReady } from "../companion/StudyGifts";
import { useEffect, useState, useRef } from "react";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import {
  BookMarked,
  Check,
  Download,
  RefreshCw,
  Settings2,
  Video,
} from "lucide-react";
import { translate as t, systemMessage } from "../i18n";
import type { LibraryDocument } from "../library";
import {
  type ClipDraft,
  type VideoModel,
  type VideoRun,
  runStatus,
  canCheck,
  clipFromRun,
} from "./creationFlow";
import ImageEditReference from "./ImageEditReference";
import { VideoNote } from "./VideoNote";
import { VideoOptions } from "./CreationDesk";

// Prepare exactly the pixels displayed in the review step. Cropping and
// resizing happen locally, and the original file path is never submitted.
async function keyFrame(src: string, size: string) {
  const [width, height] = size.split("x").map(Number);
  const image = new Image();
  image.src = src;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx)
    throw Error(t("无法处理这张参考图。", "This image cannot be prepared."));
  const scale = Math.max(
    width / image.naturalWidth,
    height / image.naturalHeight,
  );
  const w = image.naturalWidth * scale,
    h = image.naturalHeight * scale;
  ctx.drawImage(image, (width - w) / 2, (height - h) / 2, w, h);
  return canvas.toDataURL("image/png");
}

interface Submission {
  parentRequest?: string;
  projectId: string;
  modelReference: string;
  requestId: string;
  reference?: string;
  prompt: string;
  duration: number;
  size: string;
}
interface Props {
  projectId: string;
  documents: LibraryDocument[];
  draft: ClipDraft;
  setDraft: (draft: ClipDraft) => void;
  run: VideoRun | null;
  setRun: (run: VideoRun | null) => void;
  openHistory: () => void;
  onCollect?: (id: string) => void;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  settingsRevision?: number;
  onOpenSettings?: () => void;
}
export default function VideoStudio({
  projectId,
  documents,
  draft,
  setDraft,
  run,
  setRun,
  openHistory,
  onCollect,
  busy,
  setBusy,
  settingsRevision,
  onOpenSettings,
}: Props) {
  const [models, setModels] = useState<VideoModel[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">(
    "loading",
  );
  const [reload, setReload] = useState(0);
  const [exported, setExported] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [loadingImage, setLoadingImage] = useState(false);
  const [preview, setPreview] = useState("");
  const [missing, setMissing] = useState(false);
  const [previewRevision, refreshPreview] = useState(0);
  const [review, setReview] = useState<
    (Submission & { service: VideoModel }) | null
  >(null);
  const [verifiedOrder, setVerifiedOrder] = useState<string | null>(null);
  const [autoCheck, setAutoCheck] = useState(false);
  const locked = useRef(false);
  const service =
    models.find((m) => m.reference === draft.modelReference) ?? models[0];
  const image = draft.useImage ? draft.image : null;

  useEffect(() => {
    if (run) return;
    let active = true;
    setModels([]);
    setStatus("loading");
    setReview(null);
    invoke<VideoModel[]>("video_models")
      .then((rows) => {
        if (active) {
          setModels(rows ?? []);
          setStatus("ready");
        }
      })
      .catch(() => active && setStatus("failed"));
    return () => {
      active = false;
    };
  }, [settingsRevision, reload, run]);

  useEffect(() => {
    let active = true;
    setPreview("");
    setMissing(false);
    if (run?.status === "downloaded") {
      invoke<string>("video_preview", { projectId, id: run.id })
        .then((path) => {
          if (active) setPreview(convertFileSrc(path));
        })
        .catch((e) => {
          if (!active) return;
          setError(systemMessage(String(e)));
          setMissing(true);
        });
    }
    return () => {
      active = false;
    };
  }, [run?.status, run?.id, projectId, previewRevision]);

  // Check an existing job only. A failed check pauses polling. Opening
  // history after a restart never contacts the provider without a click.
  useEffect(() => {
    if (!run || !canCheck(run) || !autoCheck || busy) return;
    const timer = window.setTimeout(() => void update("video_check"), 12000);
    return () => window.clearTimeout(timer);
  }, [run, autoCheck, busy]);

  function reset() {
    setNotice("");
    setError("");
    setReview(null);
    setAutoCheck(false);
  }
  async function perform(body: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setNotice("");
    setError("");
    try {
      await body();
    } catch (e) {
      setAutoCheck(false);
      setError(systemMessage(String(e instanceof Error ? e.message : e)));
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }
  async function update(
    action: "video_check" | "video_download" | "video_export" | "video_confirm_absent",
  ) {
    if (!run) return;
    await perform(async () => {
      const args = { projectId, id: run.id };
      if (action === "video_export") {
        if (await invoke<boolean>(action, args)) {
          setExported(list => [...new Set([...list, run.id])]);
          setNotice(t("已导出 MP4", "MP4 exported"));
        }
      } else {
        const result = await invoke<VideoRun>(action, args);
        if (action === "video_download") {
          refreshPreview((v) => v + 1);
          if (result.status === "downloaded")
            workReady({ projectId, id: run.id, kind: "video" });
        }
        setRun(result);
        if (!canCheck(result)) setAutoCheck(false);
      }
    });
  }
  async function prepare() {
    if (!service || !draft.prompt.trim() || (draft.useImage && !image)) return;
    await perform(async () => {
      setReview({
        projectId,
        service,
        modelReference: service.reference,
        prompt: draft.prompt.trim(),
        duration: draft.duration,
        size: draft.size,
        requestId: crypto.randomUUID(),
        reference: image ? await keyFrame(image.url, draft.size) : undefined,
        ...(image?.parentRequest ? { parentRequest: image.parentRequest } : {}),
      });
    });
  }
  async function submit() {
    if (!review) return;
    await perform(async () => {
      const { service: _, ...payload } = review;
      setReview(null);
      try {
        const result = await invoke<VideoRun>("video_create", payload);
        setRun(result);
        setAutoCheck(canCheck(result));
      } catch (e) {
        // Avoid guessing that transport failure means no billable job.
        const saved = await invoke<VideoRun[]>("video_list", {
          projectId,
        }).catch(() => []);
        const pending = String(e).match(/VIDEO_PENDING:([a-fA-F0-9-]+)/)?.[1];
        const uncertain = saved?.find((row) => row.id === (pending ?? payload.requestId));
        if (uncertain) setRun(uncertain);
        if (pending) {
          throw Error(t(
            "相同参数已有未决订单，已阻止重复提交。请先核对原订单或下载成片。",
            "A matching order is pending. No new request was sent. Check the original order or download the clip.",
          ));
        }
        if (uncertain?.status === "rejected") return;
        throw Error(
          systemMessage(String(e)) +
            " " +
            t(
              "未自动重发。请先核对记录和服务商账单。",
              "No automatic retry. Check history and provider charges first.",
            ),
        );
      }
    });
  }
  const feedback = (
    <>
      {error && (
        <p className="image-gen-error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <span className="studio-notice" role="status">
          <Check size={15} />
          {notice}
        </span>
      )}
    </>
  );
  if (run)
    return (
      <>
        <section className="studio-job">
          <h3 role="status">
            <Video size={18} />
            {runStatus(run)}
          </h3>
          <p>{run.prompt}</p>
          <small>
            {run.model} · {run.size} · {run.duration + t(" 秒", " s")} ·{" "}
            {new Date(run.createdAt).toLocaleString()}
          </small>
          {canCheck(run) && (
            <>
              <progress
                aria-label={t("生成进度", "Progress")}
                max={100}
                value={run.progress > 0 ? run.progress : undefined}
              />
              <small>
                {t(
                  "可以关掉窗口，稍后在「最近创作」里继续查询同一任务。",
                  "Close the window and check this same job later from Recent.",
                )}
              </small>
            </>
          )}
          {run.status === "rejected" && (
            <small role="alert">
              HTTP {run.rejectionCode} ·{" "}
              {run.rejectionCode === 401 || run.rejectionCode === 403
                ? t(
                    "请检查 API 密钥与视频模型权限。",
                    "Check your API key and video model permissions.",
                  )
                : run.rejectionCode === 429
                  ? t(
                      "请求频率或额度受限，请稍后再试。",
                      "Rate or quota limit reached. Try again later.",
                    )
                  : t(
                      "请检查服务地址、请求参数和可用额度。",
                      "Check the endpoint, request options and available balance.",
                    )}{" "}
              {t("未自动重发。", "No automatic retry.")}
            </small>
          )}
          {run.status === "unknown" && (
            <small>
              {t(
                "未取得服务任务号。服务商可能已接受请求，请在服务端确认结果与费用。",
                "No provider ID was returned. Check the provider's results and charges before submitting another request.",
              )}
            </small>
          )}
          {run.status === "failed" && (
            <small>
              {t(
                "服务返回失败。请检查模型、素材和账户余额。",
                "The provider reported failure. Check the model, inputs and balance.",
              )}
            </small>
          )}
          {run.status === "completed" && (
            <small>
              {t(
                "视频已生成，请尽快下载以免过期。下载失败可重试，不会重复生成。",
                "Download before the result expires. Retrying a download never starts a new generation.",
              )}
            </small>
          )}
          {run.status === "downloaded" && missing && (
            <small>
              {run.modelReference
                ? t(
                    "本机未能打开短片。可以从原订单重新取回，不会重新生成。",
                    "Local clip unavailable. Retry the original download without generating again.",
                  )
                : t(
                    "请从原作品包重新导入这段短片。",
                    "Import this clip again from the original package.",
                  )}
            </small>
          )}
          {(run.status === "completed" || run.status === "downloaded") && <div className="studio-steps" role="status">
            <span data-done="true">{t("服务端完成","Rendered")}</span>
            <span data-done={!!preview && !missing}>{preview && !missing ? t("本机预览就绪","Local preview ready") : t("待取回","Pending download")}</span>
            <span data-done={exported.includes(run.id)}>{exported.includes(run.id) ? t("本次已导出","Exported this session") : t("本次未导出","No export this session")}</span>
          </div>}
          {run.status === "downloaded" && preview && (
            <video
              aria-label={t("短片预览", "Clip preview")}
              controls
              playsInline
              muted
              preload="metadata"
              src={preview}
              onError={() =>
                setError(
                  t(
                    "无法在这里播放，请导出 MP4 查看。",
                    "Preview unavailable. Export the MP4 to play it.",
                  ),
                )
              }
            />
          )}
        </section>
        {feedback}
        {run.status === "downloaded" && !missing && (
          <VideoNote
            key={run.id}
            id={run.id}
            projectId={projectId}
            busy={busy}
            setBusy={setBusy}
          />
        )}
        <footer>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              reset();
              setRun(null);
            }}
          >
            {t("返回创作", "Return to editor")}
          </button>
          {run.status === "rejected" && onOpenSettings && (
            <button type="button" disabled={busy} onClick={onOpenSettings}>
              <Settings2 size={15} />{" "}
              {t("检查模型设置", "Check model settings")}
            </button>
          )}
          {run.status === "unknown" && (
            <>
              <label>
                <input type="checkbox" disabled={busy} checked={verifiedOrder === run.id}
                  onChange={(event) => setVerifiedOrder(event.target.checked ? run.id : null)} />
                {t("我已向服务商核实此单未受理且未扣费", "I verified that the provider did not accept or charge for this order")}
              </label>
              <button type="button" disabled={busy || verifiedOrder !== run.id}
                onClick={() => void update("video_confirm_absent")}>
                {t("标记为未受理", "Mark as not accepted")}
              </button>
            </>
          )}
          {!canCheck(run) && run.status !== "unknown" && run.status !== "completed" && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                reset();
                setDraft(clipFromRun(run));
                setRun(null);
                if (run.hasImage)
                  setNotice(
                    t(
                      "请重新选择参考图。",
                      "Choose the reference image again.",
                    ),
                  );
              }}
            >
              {t("复用参数", "Reuse settings")}
            </button>
          )}
          {canCheck(run) && (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => setAutoCheck(!autoCheck)}
              >
                {autoCheck
                  ? t("暂停自动查询", "Pause checks")
                  : t("每 12 秒查询", "Check every 12 s")}
              </button>
              <button
                type="button"
                className="primary"
                disabled={busy}
                onClick={() => void update("video_check")}
              >
                <RefreshCw size={15} />
                {busy
                  ? t("正在查询…", "Checking…")
                  : t("查看进度", "Check progress")}
              </button>
            </>
          )}
          {(run.status === "completed" ||
            (missing && !!run.modelReference)) && (
            <button
              type="button"
              className="primary"
              disabled={busy}
              onClick={() => void update("video_download")}
            >
              <Download size={15} />
              {busy
                ? t("下载中…", "Downloading…")
                : missing
                  ? t("重新下载", "Retry download")
                  : t("下载到本机", "Download locally")}
            </button>
          )}
          {run.status === "downloaded" && !missing && onCollect && (
            <button
              type="button"
              disabled={busy}
              onClick={() => onCollect(run.id)}
            >
              <BookMarked size={15} />
              {t("加入作品", "Add to work")}
            </button>
          )}
          {run.status === "downloaded" && !missing && (
            <button
              type="button"
              className="primary"
              disabled={busy}
              onClick={() => void update("video_export")}
            >
              <Download size={15} />
              {t("导出 MP4", "Export MP4")}
            </button>
          )}
        </footer>
      </>
    );
  if (review)
    return (
      <>
        <section className="studio-job">
          <h3>{t("核对此次生成", "Review this request")}</h3>
          {review.reference && (
            <figure className="image-gen-preview">
              <img
                src={review.reference}
                alt={t("将发送的首帧", "First frame to send")}
              />
              <figcaption>
                {t(
                  "已按画幅居中裁剪，将发送上图。",
                  "Center-cropped to fit. Only the frame above will be sent.",
                )}
              </figcaption>
            </figure>
          )}
          <p>{review.prompt}</p>
          <small>
            {review.service.model} · {review.size} ·{" "}
            {review.duration + t(" 秒", " s")}
            <br />
            {review.service.baseUrl}
          </small>
          <small>
            {t(
              "生成一条短片，价格未知，请先核对服务商报价。确认后可能计费，关闭窗口不会取消服务端任务。",
              "One clip. Price unknown. Check your provider’s rates before confirming. Closing this window will not cancel a submitted job.",
            )}
          </small>
        </section>
        <footer>
          <button type="button" disabled={busy} onClick={() => setReview(null)}>
            {t("返回编辑", "Back to edit")}
          </button>
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={() => void submit()}
          >
            {t("确认发送并生成视频", "Send and generate video")}
          </button>
        </footer>
      </>
    );
  return (
    <>
      <div className="image-gen-mode">
        <button
          type="button"
          disabled={busy || loadingImage}
          aria-pressed={!draft.useImage}
          onClick={() => setDraft({ ...draft, useImage: false })}
        >
          {t("文字生视频", "Text to video")}
        </button>
        <button
          type="button"
          disabled={busy}
          aria-pressed={draft.useImage}
          onClick={() => setDraft({ ...draft, useImage: true })}
        >
          {t("图片生视频", "Image to video")}
        </button>
      </div>
      {draft.useImage && (
        <ImageEditReference
          documents={documents.filter((d) => d.projectId === projectId)}
          reference={draft.image}
          disabled={busy || loadingImage}
          onChange={(image) => setDraft({ ...draft, image })}
          onError={setError}
          onLoading={setLoadingImage}
        />
      )}
      <label>
        {t("视频描述", "Video prompt")}
        <textarea
          placeholder={t(
            "描述镜头、运动和光线变化…",
            "Describe the camera, movement and light…",
          )}
          rows={draft.useImage ? 3 : 4}
          disabled={busy || loadingImage}
          maxLength={8000}
          value={draft.prompt}
          onChange={(e) => setDraft({ ...draft, prompt: e.target.value })}
        />
      </label>
      <div className="studio-clip-controls">
        <VideoOptions
          value={draft}
          disabled={busy || loadingImage}
          change={(opts) => setDraft({ ...draft, ...opts })}
        />
        {service && (
          <label>
            {t("视频模型", "Video model")}
            <select
              disabled={busy || loadingImage}
              value={service.reference}
              onChange={(e) =>
                setDraft({ ...draft, modelReference: e.target.value })
              }
            >
              {models.map((m) => (
                <option value={m.reference} key={m.reference}>
                  {m.model} · {m.baseUrl}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {status === "loading" ? (
        <small role="status">{t("读取模型…", "Loading models…")}</small>
      ) : (
        <div className="studio-service">
          <small>
            {service
              ? t(
                  "仅发送本次描述与选中的首帧，生成可能计费。",
                  "Only your prompt and any selected first frame will be sent. Charges may apply.",
                )
              : status === "failed"
                ? t("视频配置读取失败。", "Couldn’t load video settings.")
                : t(
                    "请在「模型与设置」添加支持 /videos 接口的视频模型。草稿会保留。",
                    "Add a /videos-compatible model in Models & Settings. Your draft stays here.",
                  )}
          </small>
          {onOpenSettings && (
            <button type="button" disabled={busy} onClick={onOpenSettings}>
              <Settings2 size={15} />
              {t("模型设置", "Models")}
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            aria-label={t("刷新模型", "Refresh models")}
            onClick={() => setReload((n) => n + 1)}
          >
            <RefreshCw size={15} />
          </button>
        </div>
      )}
      {feedback}
      <footer>
        <button type="button" disabled={busy} onClick={openHistory}>
          {t("查看视频任务", "View jobs")}
        </button>
        <button
          type="button"
          className="primary"
          disabled={
            !service ||
            !draft.prompt.trim() ||
            busy ||
            loadingImage ||
            (draft.useImage && !image)
          }
          onClick={() => void prepare()}
        >
          {busy
            ? t("处理中…", "Working…")
            : t("核对视频请求", "Review video request")}
        </button>
      </footer>
    </>
  );
}
