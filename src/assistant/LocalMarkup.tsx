import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useContext,
  type RefObject,
  type PointerEvent,
} from "react";
import {
  Crop,
  RotateCw,
  MoveUpRight,
  RectangleHorizontal,
  Type,
  Undo2,
  Redo2,
  X,
  Download,
  Check,
} from "lucide-react";
import { confirm } from "@tauri-apps/plugin-dialog";
import { invoke } from "../platform/ipc";
import ModalDialog from "../ModalDialog";
import { systemMessage, translate as t } from "../i18n";
import { NoteImageContext } from "./InsertSavedImage";
import type { NoteSelection } from "./ImageEditReference";
import type { ImageQuitGuard } from "./ImageGeneration";
import "./local-markup.css";
export type Use = {
  selection: NoteSelection;
  name: string;
  line: number;
  context: string;
  path: string;
};
type Point = { x: number; y: number };
type Op = {
  tool: "crop" | "rotate" | "box" | "arrow" | "text";
  a: Point;
  b: Point;
  color: string;
  text: string;
};
const key = (p: NoteSelection) => p.note + ":" + p.start;
export function region(a: Point, b: Point) {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    w: Math.abs(a.x - b.x),
    h: Math.abs(a.y - b.y),
  };
}
function paint(c: HTMLCanvasElement, op: Op, preview?: HTMLCanvasElement) {
  const { tool, a, b, color, text } = op,
    r = region(a, b),
    ctx = c.getContext("2d")!,
    w = preview?.width ?? c.width,
    h = preview?.height ?? c.height;
  const px = Math.max(2, Math.round(Math.max(w, h) / 420));
  if (tool === "rotate" || (tool === "crop" && !preview)) {
    const buf = document.createElement("canvas");
    buf.width = w;
    buf.height = h;
    buf.getContext("2d")!.drawImage(c, 0, 0);
    if (tool === "rotate") {
      c.width = h;
      c.height = w;
      ctx.save();
      ctx.translate(h, 0);
      ctx.rotate(Math.PI / 2);
      ctx.drawImage(buf, 0, 0);
      ctx.restore();
    } else {
      c.width = r.w;
      c.height = r.h;
      ctx.drawImage(buf, -r.x, -r.y);
    }
    buf.width = buf.height = 0;
    return;
  }
  ctx.save();
  if (preview) ctx.scale(c.width / w, c.height / h);
  ctx.lineWidth = px;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  if (tool === "crop") {
    ctx.fillStyle = "#12181688";
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.rect(r.x, r.y, r.w, r.h);
    ctx.fill("evenodd");
    ctx.setLineDash([px * 3, px * 2]);
    ctx.strokeStyle = "white";
    ctx.strokeRect(r.x, r.y, r.w, r.h);
  }
  if (tool === "box") ctx.strokeRect(r.x, r.y, r.w, r.h);
  if (tool === "text") {
    ctx.font = "bold " + Math.max(16, px * 7) + "px sans-serif";
    ctx.textBaseline = "top";
    ctx.fillText(text, a.x, a.y);
  }
  if (tool === "arrow") {
    const angle = Math.atan2(b.y - a.y, b.x - a.x),
      l = Math.min(px * 6, Math.hypot(b.y - a.y, b.x - a.x) / 2);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    for (const d of [-0.52, 0.52]) {
      ctx.moveTo(b.x, b.y);
      ctx.lineTo(b.x - l * Math.cos(angle + d), b.y - l * Math.sin(angle + d));
    }
    ctx.stroke();
  }
  ctx.restore();
}
export default function LocalMarkup({
  target,
  guard,
  close,
  saved,
}: {
  target: NoteSelection;
  guard: RefObject<ImageQuitGuard | null>;
  close: () => void;
  saved: () => void;
}) {
  const host = useContext(NoteImageContext)!;
  const canvas = useRef<HTMLCanvasElement>(null),
    overlay = useRef<HTMLCanvasElement>(null),
    frame = useRef<number | null>(null),
    drag = useRef<(Op & { pointer: number }) | null>(null),
    locked = useRef(false);
  const [base, load] = useState<{ img: HTMLImageElement; hash: string }>(),
    [ops, record] = useState<Op[]>([]),
    [step, jump] = useState(0);
  const [tool, set] = useState<Op["tool"]>("arrow"),
    [color, ink] = useState("#d93e38"),
    [text, type] = useState(""),
    [error, fail] = useState("");
  const [matches, list] = useState<{ entries: Use[]; incomplete: boolean }>(),
    [picks, pick] = useState<NoteSelection[]>([target]),
    [pending, busy] = useState(false);
  const [applied, mark] = useState<{ id: string; title: string }[]>([]);
  const discard = () =>
    !locked.current &&
    (!step ||
      confirm(
        t("关闭会丢弃尚未应用的批注。", "Close and discard unapplied changes?"),
        {
          kind: "warning",
          okLabel: t("放弃", "Discard"),
          cancelLabel: t("继续编辑", "Keep editing"),
        },
      ));
  useLayoutEffect(() => {
    const current = {
      confirmExit: async () => !!(await discard()),
      cancelGeneration: async () => {},
    };
    guard.current = current;
    return () => {
      if (guard.current === current) guard.current = null;
    };
  }, [step, guard]);
  useEffect(() => {
    let live = true;
    void invoke("annotation_original", { target })
      .then(async ({ url, hash }) => {
        const img = new Image();
        img.src = url;
        await img.decode();
        if (
          img.width > 8192 ||
          img.height > 8192 ||
          img.width * img.height > 16000000
        )
          throw Error(
            t("图片尺寸过大，请先缩小。", "Resize the image before editing."),
          );
        if (live) load({ img, hash });
      })
      .catch((e) => {
        if (live) fail(systemMessage(String(e)));
      });
    return () => {
      live = false;
    };
  }, [target]);
  function redraw() {
    if (!base || !canvas.current) return;
    const c = canvas.current;
    c.width = base.img.naturalWidth;
    c.height = base.img.naturalHeight;
    c.getContext("2d")!.drawImage(base.img, 0, 0);
    for (const op of ops.slice(0, step)) paint(c, op);
  }
  // Keep the committed bitmap untouched while dragging. Paint only the
  // transient stroke at screen resolution and replay full-size edits on release.
  function clearStroke() {
    drag.current = null;
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
    if (overlay.current) overlay.current.width = overlay.current.height = 0;
  }
  function previewStroke() {
    frame.current = null;
    const layer = overlay.current,
      source = canvas.current;
    if (!drag.current || !layer || !source) return;
    const scale = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.min(source.width, Math.ceil(source.clientWidth * scale));
    const h = Math.min(source.height, Math.ceil(source.clientHeight * scale));
    if (w <= 0 || h <= 0) return;
    if (layer.width !== w || layer.height !== h) {
      layer.width = w;
      layer.height = h;
    }
    layer.getContext("2d")!.clearRect(0, 0, w, h);
    paint(layer, drag.current, source);
  }
  useLayoutEffect(() => {
    redraw();
    return clearStroke;
  }, [base, step, ops]);
  function add(op: Op) {
    if (locked.current || applied.length) return;
    record([...ops.slice(0, step), op]);
    jump(step + 1);
    fail("");
  }
  function point(e: PointerEvent<HTMLCanvasElement>) {
    const c = e.currentTarget,
      r = c.getBoundingClientRect();
    return {
      x: Math.round(
        Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * c.width,
      ),
      y: Math.round(
        Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)) * c.height,
      ),
    };
  }
  async function run(fn: () => Promise<void>) {
    if (!base || locked.current || drag.current) return;
    locked.current = true;
    busy(true);
    fail("");
    try {
      await fn();
    } catch (e) {
      fail(systemMessage(String(e)));
    } finally {
      locked.current = false;
      busy(false);
    }
  }
  function output() {
    return canvas.current!.toDataURL("image/png");
  }
  async function apply() {
    const png = output(),
      groups = new Map<string, NoteSelection[]>();
    for (const p of picks)
      groups.set(p.note, [...(groups.get(p.note) ?? []), p]);
    const main = host.library.documents.find((d) => d.id === target.note);
    for (const [id, targets] of groups) {
      const doc = host.library.documents.find(
        (d) => d.id === id && d.projectId === main?.projectId,
      );
      if (!doc) throw Error(t("笔记已移走", "The note has moved"));
      host.check(doc);
      const result = await invoke("annotation_apply", {
        targets,
        png,
        hash: base!.hash,
      });
      pick((v) => v.filter((p) => p.note !== id));
      mark((v) => [...v, { id, title: doc.title }]);
      host.saved(doc, { noteHash: targets[0].revision }, result);
      if (result.warning) throw Error(systemMessage(result.warning));
    }
    saved();
  }
  const exit = async () => {
    if (applied.length && !picks.length) {
      saved();
      return;
    }
    if (await discard()) {
      if (applied.length) saved();
      else close();
    }
  };
  const tools = [
    ["arrow", MoveUpRight, t("箭头", "Arrow")],
    ["box", RectangleHorizontal, t("矩形", "Rectangle")],
    ["text", Type, t("文字", "Text")],
    ["crop", Crop, t("裁剪", "Crop")],
  ] as const;
  return (
    <ModalDialog
      className="markup48"
      label={t("本地批注", "Annotate locally")}
      onClose={() => void exit()}
      busy={pending}
    >
      <header>
        <strong>{t("本地批注", "Annotate locally")}</strong>
        <span>
          {t("原图保留 · 不发送给模型", "Original kept · No model requests")}
        </span>
        <button
          type="button"
          disabled={pending}
          onClick={() => void exit()}
          aria-label={t("关闭", "Close")}
        >
          <X size={16} />
        </button>
      </header>
      <fieldset disabled={pending || !base || !!applied.length}>
        {tools.map(([id, I, title]) => (
          <button
            type="button"
            key={id}
            aria-pressed={tool === id}
            onClick={() => set(id)}
          >
            <I size={16} />
            {title}
          </button>
        ))}
        <button
          type="button"
          onClick={() =>
            add({
              tool: "rotate",
              a: { x: 0, y: 0 },
              b: { x: 0, y: 0 },
              text,
              color,
            })
          }
        >
          <RotateCw size={16} />
          {t("旋转", "Rotate")}
        </button>
        <input
          type="color"
          value={color}
          aria-label={t("颜色", "Color")}
          onChange={(e) => ink(e.target.value)}
        />
        {tool === "text" && (
          <input
            aria-label={t("批注文字", "Label")}
            placeholder={t("输入后点击图片", "Type, then click the image")}
            maxLength={96}
            value={text}
            onChange={(e) => type(e.target.value)}
          />
        )}
        <button
          type="button"
          aria-label={t("撤销批注", "Undo")}
          disabled={!step}
          onClick={() => jump(step - 1)}
        >
          <Undo2 size={16} />
        </button>
        <button
          type="button"
          aria-label={t("重做批注", "Redo")}
          disabled={step === ops.length}
          onClick={() => jump(step + 1)}
        >
          <Redo2 size={16} />
        </button>
      </fieldset>
      <div className="markup-stage">
        {!base && !error && t("正在读取…", "Loading…")}
        <div className="markup-layer" hidden={!base}>
          <canvas
            ref={canvas}
            aria-label={t(
              "拖动标注，文字工具点按放置",
              "Drag to mark up, click to place text",
            )}
            onPointerDown={(e) => {
              if (
                !base ||
                e.button !== 0 ||
                !e.isPrimary ||
                drag.current ||
                pending ||
                applied.length
              )
                return;
              const op = { tool, color, text, a: point(e), b: point(e) };
              if (tool === "text") {
                if (text.trim()) add(op);
                else fail(t("请先输入文字", "Enter a label first"));
                return;
              }
              drag.current = { ...op, pointer: e.pointerId };
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              if (drag.current?.pointer !== e.pointerId) return;
              drag.current.b = point(e);
              if (frame.current === null)
                frame.current = requestAnimationFrame(previewStroke);
            }}
            onPointerCancel={(e) => {
              if (drag.current?.pointer === e.pointerId) clearStroke();
            }}
            onLostPointerCapture={(e) => {
              if (drag.current?.pointer === e.pointerId) clearStroke();
            }}
            onPointerUp={(e) => {
              const op = drag.current;
              if (!op || op.pointer !== e.pointerId) return;
              clearStroke();
              op.b = point(e);
              const r = region(op.a, op.b);
              if (
                op.tool === "arrow"
                  ? Math.hypot(r.w, r.h) > 3
                  : r.w >= 4 && r.h >= 4
              )
                add(op);
            }}
          />
          <canvas
            aria-hidden="true"
            ref={overlay}
            width="0"
            height="0"
            className="markup-overlay"
          />
        </div>
      </div>
      {matches && (
        <section>
          {t(
            "选择同空间内内容相同的图片。按笔记保存，可在各篇的配图菜单撤销。",
            "Select identical images in this space. Undo in each note’s image menu.",
          )}
          {matches.incomplete && (
            <p>
              {t(
                "仅列出已核实的位置，未扫描全部笔记。",
                "Partial scan. Only verified occurrences are listed.",
              )}
            </p>
          )}
          {matches.entries.map(
            ({ selection: p, name, line, context, path }, index) => (
              <label key={key(p)}>
                <input
                  type="checkbox"
                  disabled={
                    pending ||
                    !host.library.documents.some(
                      (d) =>
                        d.id === p.note && !applied.some((a) => a.id === d.id),
                    )
                  }
                  checked={picks.some((k) => key(k) === key(p))}
                  onChange={(e) =>
                    pick(
                      e.target.checked
                        ? [...picks, p]
                        : picks.filter((k) => key(k) !== key(p)),
                    )
                  }
                />
                <div className="markup-location">
                  <div>
                    <strong>{name}</strong>
                    <span>
                      L{line} · #{index + 1}
                    </span>
                    {key(target) === key(p) && <b>{t("当前处", "Current")}</b>}
                  </div>
                  <span>{context}</span>
                  {matches.entries.some(
                    (other) =>
                      other.name === name && other.selection.note !== p.note,
                  ) && <small title={path}>{path}</small>}
                </div>
              </label>
            ),
          )}
        </section>
      )}
      {applied.length > 0 && (
        <div role="status">
          {t("已保存", "Saved")} · {applied.map((a) => a.title).join("、")}
        </div>
      )}
      {error && <div role="alert">{error}</div>}
      <footer>
        <button
          type="button"
          disabled={!base || pending || !!applied.length}
          onClick={() => {
            if (matches) {
              list(undefined);
              pick([target]);
            } else
              void run(async () => {
                const result = await invoke("annotation_usages", {
                  target,
                  hash: base!.hash,
                });
                if (
                  !result.entries.some((e) => key(e.selection) === key(target))
                )
                  throw Error(
                    t(
                      "无法核实当前位置，请重新打开笔记。",
                      "Reopen this note to verify its location.",
                    ),
                  );
                list(result);
              });
          }}
        >
          {matches
            ? t("仅当前一处", "Only this one")
            : t("选择更多位置…", "More locations…")}
        </button>
        <button
          type="button"
          disabled={!base || pending}
          onClick={() =>
            void run(async () => {
              await invoke("export_png", { dataUrl: output() });
            })
          }
        >
          <Download size={15} />
          {t("另存 PNG", "Save PNG")}
        </button>
        <button
          type="button"
          className="primary"
          disabled={!base || pending || !step || !picks.length}
          onClick={() => void run(apply)}
        >
          <Check size={15} />
          {pending
            ? t("处理中…", "Working…")
            : matches
              ? t("更新 " + picks.length + " 处", "Update " + picks.length)
              : t("只改这里", "Replace here")}
        </button>
      </footer>
    </ModalDialog>
  );
}
