import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { X, Image as Photo, FileText, Sparkles, Plus } from "lucide-react";
import { translate as t } from "../i18n";
import ModalDialog from "../ModalDialog";
import type { LibraryDocument } from "../library";
import type { Settings, FileData } from "../types";
import Multimodal,{visionChoice} from "../Multimodal";
import { chatTarget, modelsFor } from "../modelCatalog";
import { imageName, label, boardName } from "../library/mediaTypes";
import { imeBoundary } from "../platform/ime";

export function PickCard({
  docs,
  preset,
  close,
  insert,
}: {
  docs: LibraryDocument[];
  preset?: LibraryDocument;
  close: () => void;
  insert: (doc: LibraryDocument, excerpt: string) => void;
}) {
  const [filter, setFilter] = useState("");
  const [doc, setDoc] = useState(preset);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const options = docs
    .filter((d) => d.title.toLowerCase().includes(filter.trim().toLowerCase()))
    .slice(0, 80);
  const title = t("引用空间资料", "Add from space");
  useEffect(() => {
    if (!doc || imageName(doc.path) || boardName(doc.path)) return;
    let live = true;
    setPending(true);
    void invoke<FileData>("read_file", { path: doc.path })
      .then((file) => {
        if (!live) return;
        if (file.missing) throw Error(t("文件已移除", "File removed"));
        setText(file.content);
      })
      .catch((e) => live && setError(String(e)))
      .finally(() => live && setPending(false));
    return () => {
      live = false;
    };
  }, [doc]);
  return (
    <ModalDialog className="wb-dialog" label={title} onClose={close}>
      <header>
        <h2>{title}</h2>
        <button
          className="icon-button"
          aria-label={t("关闭", "Close")}
          onClick={close}
        >
          <X size={16} />
        </button>
      </header>
      {!doc ? (
        <>
          <input
            autoFocus
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder={t("查找文档或图片…", "Search notes or images…")}
            aria-label={t("查找资料", "Find material")}
          />
          <div className="wb-list">
            {options.length ? (
              options.map((d) => (
                <button
                  key={d.id}
                  onClick={() => {
                    if (imageName(d.path)) insert(d, "");
                    else setDoc(d);
                  }}
                >
                  {imageName(d.path) ? (
                    <Photo size={16} />
                  ) : (
                    <FileText size={16} />
                  )}{" "}
                  {label(d.title)}
                </button>
              ))
            ) : (
              <p>
                {t(
                  "没有匹配的资料。可先将图片导入当前空间。",
                  "No matches. Import images into this space first.",
                )}
              </p>
            )}
          </div>
        </>
      ) : (
        <>
          <strong>{label(doc.title)}</strong>
          {!imageName(doc.path) && !boardName(doc.path) && (
            <>
              <p>
                {t(
                  "选中一段已保存的原文作为摘录，或只添加链接。摘录保留添加时的内容。",
                  "Select saved text to keep a snapshot, or attach just a link.",
                )}
              </p>
              <textarea
                readOnly
                rows={9}
                value={text}
                aria-label={t("选取原文", "Select excerpt")}
                placeholder={pending ? t("正在读取…", "Loading…") : ""}
                id="wb-source"
              />
            </>
          )}
          {error && <p role="alert">{error}</p>}
          <footer>
            <button className="button" onClick={() => insert(doc, "")}>
              {t("添加引用", "Add link")}
            </button>
            {text && (
              <button
                className="button primary"
                onClick={() => {
                  const ta =
                    document.querySelector<HTMLTextAreaElement>("#wb-source")!;
                  const excerpt = text
                    .slice(ta.selectionStart, ta.selectionEnd)
                    .trim();
                  if (!excerpt || excerpt.length > 4000) {
                    setError(
                      t(
                        "请选择 1–4000 字的原文",
                        "Select up to 4,000 characters",
                      ),
                    );
                    return;
                  }
                  insert(doc, excerpt);
                }}
              >
                {t("添加选段", "Add selection")}
              </button>
            )}
          </footer>
        </>
      )}
    </ModalDialog>
  );
}

export function Vision({
  image,
  excerpt,
  count,
  selected,
  connections,
  onDraft,
  settings,
  close,
  insert,
}: {
  image: string;
  excerpt: string;
  count: number;
  connections: number;
  selected: boolean;
  onDraft: (text: string) => void;
  settings: Settings | null;
  close: () => void;
  insert: (text: string) => void;
}) {
  const [visual, setVisual] = useState(!!image);
  const textPrompt = t(
    "请根据白板文字与连线梳理要点及关系。",
    "Summarize these cards and their connections.",
  );
  const imagePrompt = t(
    "请梳理画面中的信息和关系，区分明确的连线与推测。",
    "Explain the content and relationships, distinguishing explicit connections from inferences.",
  );
  const [question, setQuestion] = useState(image ? imagePrompt : textPrompt);
  const [answer, setAnswer] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const catalog = settings?.modelCatalog;
  const [selectedModel,chooseModel]=useState("");
  const visionTarget=visionChoice(catalog,selectedModel);
  const hasCatalog=modelsFor(catalog,"vision").length>0;
  const {model,address}=visual&&(hasCatalog||selectedModel)
    ? visionTarget??{model:"",address:""} : chatTarget(settings);
  const title = visual
    ? t("看图提问", "Ask about the image")
    : t("就白板文字提问", "Ask about board text");
  const tooLarge = !visual && [...excerpt].length > 16000;
  return (
    <ModalDialog
      className="wb-dialog wb-vision"
      label={title}
      busy={busy}
      onClose={close}
      dismissOnBackdrop={!answer}
    >
      <header>
        <h2>{title}</h2>
        <button
          disabled={busy}
          className="icon-button"
          onClick={close}
          aria-label={t("关闭", "Close")}
        >
          <X size={16} />
        </button>
      </header>
      <div className="wb-scope">
        <strong>
          {selected
            ? t("当前选区", "Selection")
            : t("整张白板", "Entire board")}{" "}
          · {count} {t("项", "items")} · {connections} {t("条连线", "links")}
        </strong>
        {!answer && image && excerpt && (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              if (question === (visual ? imagePrompt : textPrompt))
                setQuestion(visual ? textPrompt : imagePrompt);
              setVisual(!visual);
            }}
          >
            {visual ? t("改用文字", "Use text") : t("切回看图", "Use image")}
          </button>
        )}
      </div>
      {visual ? (
        <img src={image} alt={t("即将发送的画面", "Image to send")} />
      ) : (
        <div
          role="region"
          tabIndex={0}
          className="wb-excerpt"
          aria-label={t("待发送文字", "Text to send")}
        >
          {excerpt}
        </div>
      )}
      {answer ? (
        <>
          <div className="wb-response">{answer}</div>
          <footer>
            <button className="button" onClick={close}>
              {t("关闭", "Close")}
            </button>
            <button className="button primary" onClick={() => insert(answer)}>
              <Plus size={15} />
              {t("保留为卡片", "Keep as card")}
            </button>
          </footer>
        </>
      ) : (
        <>
          <p>
            {!visual
              ? tooLarge
                ? t(
                    "文字超过 16000 字，请缩小选区。",
                    "Select less than 16,000 characters.",
                  )
                : model && address
                  ? t(
                      "确认后只发送上方文字和问题，不附图片或历史。服务商可能计费。",
                      "Only the text above and your question will be sent, without images or history. Charges may apply.",
                    )
                  : t(
                      "请先设置默认问答模型。",
                      "Choose a default chat model first.",
                    )
              : model && address
                ? t(
                    "确认后将发送上方画面和下方问题，服务商可能计费。",
                    "Only the preview and question will be sent. Charges may apply.",
                  )
                : t(
                    "请先连接支持图片理解的模型。",
                    "Connect a vision model first.",
                  )}{" "}
            {visual &&
              !visionTarget &&
              model &&
              t(
                "默认问答模型需支持读图。",
                "Your chat model needs vision support. ",
              )}
            {model && address && (!visual||!hasCatalog) && (
              <span className="wb-destination">
                {model} · {address}
              </span>
            )}
          </p>
          {visual&&hasCatalog&&<Multimodal catalog={catalog} selected={selectedModel} choose={chooseModel} disabled={busy}/>}
          <textarea
            {...imeBoundary}
            value={question}
            disabled={busy}
            rows={3}
            maxLength={3000}
            onChange={(e) => setQuestion(e.target.value)}
            aria-label={t("问题", "Question")}
          />
          {error && <p role="alert">{error}</p>}
          <footer>
            {!visual && (
              <button
                type="button"
                className="button wb-to-chat"
                disabled={busy || tooLarge}
                onClick={() => onDraft([question.trim(), excerpt].join("\n\n"))}
              >
                {t("转到问答草稿", "Open chat draft")}
              </button>
            )}
            <button disabled={busy} className="button" onClick={close}>
              {t("取消", "Cancel")}
            </button>
            <button
              disabled={
                busy || tooLarge || !model || !address || !question.trim()
              }
              className="button primary"
              onClick={async () => {
                setError("");
                setBusy(true);
                try {
                  const result = visual
                    ? await invoke<string>("board_vision", {
                        model,
                        address,
                        ...(visionTarget?{reference:visionTarget.reference}:{}),
                        dataUrl: image,
                        prompt: question.trim(),
                      })
                    : await invoke<string>("board_text", {
                        model,
                        address,
                        excerpt,
                        prompt: question.trim(),
                      });
                  if (!result.trim())
                    throw Error(
                      t("模型未返回回答", "The model returned no answer"),
                    );
                  setAnswer(result);
                } catch (e) {
                  setError(String(e));
                } finally {
                  setBusy(false);
                }
              }}
            >
              <Sparkles size={15} />
              {busy
                ? t("分析中…", "Analyzing…")
                : t("确认发送", "Confirm and send")}
            </button>
          </footer>
        </>
      )}
    </ModalDialog>
  );
}
