import { MindFind } from "./MindFind";
import MindBranches from "./MindBranches";
import {
  Check,
  Pencil,
  Plus,
  CornerDownRight,
  LocateFixed,
  Trash2,
  X,
} from "lucide-react";
import { msg, translate as t } from "../i18n";
import { useEffect, useMemo, useState, useRef, useLayoutEffect } from "react";
import { loadBlockDraft, saveBlockDraft } from "./drafts";
import { editMind, flattenMind, outlineTree } from "../content/mindmap";
import Graph from "./Graph";
export default function Mindmap({
  source,
  onApply,
  onLocate,
  onError,
  embedded = false,
  toolbarHost,
  toolbarExtras,
  viewKey,
  readOnly = false,
  onEditingChange,
}: {
  source: string;
  onApply?: (base: string, next: string) => void;
  onLocate?: (line: number) => void;
  onError?: (e: string) => void;
  readOnly?: boolean;
  onEditingChange?: (active: boolean) => void;
  embedded?: boolean;
  toolbarHost?: HTMLElement | null;
  toolbarExtras?: React.ReactNode;
  viewKey?: string;
}) {
  const tree = useMemo(() => outlineTree(source), [source]);
  const nodes = useMemo(() => flattenMind(tree), [tree]);
  type Mode = "actions" | "rename" | "child" | "sibling" | "delete";
  type Draft = {
    mode?: Mode;
    id: string;
    selectedBase: string;
    value: string;
    deleting: boolean;
  };
  const draftKey = viewKey ? `${viewKey}:mindmap` : undefined;
  const [restored] = useState(() =>
    readOnly ? undefined : loadBlockDraft<Draft>(draftKey, source),
  );
  const [id, setId] = useState(restored?.id ?? "");
  const [selectedBase, setSelectedBase] = useState(
    restored?.selectedBase ?? "",
  );
  const [value, setValue] = useState(restored?.value ?? "");
  const [mode, change] = useState<Mode>(
    restored?.mode ?? (restored?.deleting ? "delete" : "rename"),
  );
  const host = useRef<HTMLElement>(null),
    field = useRef<HTMLInputElement>(null);
  const [bounds, position] = useState<{ x: number; y: number; top: number }>();
  useLayoutEffect(() => {
    field.current?.focus({ preventScroll: true });
    field.current?.select();
  }, [id, mode]);
  const [searching,setSearching]=useState(false);
  const [seek, setSeek]=useState(0);
  const [focus, setFocus]=useState(0);
  const [message, setMessage] = useState("");
  const deleting = mode === "delete";
  const editingActive = !!id && !readOnly;
  useEffect(() => {
    onEditingChange?.(editingActive);
    return () => onEditingChange?.(false);
  }, [editingActive, onEditingChange]);
  useEffect(() => {
    if (!readOnly)
      saveBlockDraft(
        draftKey,
        selectedBase || source,
        id && mode !== "actions"
          ? { id, selectedBase, value, deleting, mode }
          : null,
      );
  }, [draftKey, selectedBase, source, id, value, deleting, mode, readOnly]);
  const selected = nodes.find((n) => n.id === id);
  const dirty =
    !!selected &&
    (mode === "rename"
      ? value !== selected.label
      : mode === "child" || mode === "sibling"
        ? !!value
        : false);
  const close = () => {
    setId("");
    setMessage("");
    position(undefined);
  };
  const choose = (next: string, to: Mode = "actions") => {
    if (dirty) {
      setMessage(
        t(
          "请先确认或取消当前修改。",
          "Apply or cancel the current edit first.",
        ),
      );
      field.current?.focus({ preventScroll: true });
      return;
    }
    if (!next) {
      close();
      return;
    }
    const node = nodes.find((n) => n.id === next);
    if (!node) return;
    if (next !== id) position(undefined);
    setId(next);
    setSelectedBase(source);
    change(to);
    setValue(to === "child" || to === "sibling" ? "" : node.label);
    setMessage("");
  };
  const apply = (action: "rename" | "child" | "sibling" | "delete") => {
    if (!selected || readOnly || !onApply) return;
    try {
      if (selectedBase !== source)
        throw Error("原文已变化，请重新选择节点，未写入过期修改。");
      onApply(source, editMind(source, selected, action, value));
      setMessage("已回写 Markdown，可撤销。");
      position(undefined);
      setId("");
    } catch (e) {
      setMessage(String(e));
    }
  };
  const frame = host.current?.querySelector("iframe")?.getBoundingClientRect();
  const rect = host.current?.getBoundingClientRect();
  // Place the tools on the outside of a branch so its siblings remain visible.
  const spaceNeeded = mode === "actions" && !message ? 58 : 90;
  const above = !!(frame && bounds && bounds.top >= spaceNeeded &&
    (bounds.top + bounds.y <= frame.height || frame.height - bounds.y < spaceNeeded));
  const left =
    frame && rect && bounds ? frame.left - rect.left + bounds.x : null;
  const top =
    frame && rect && bounds
      ? frame.top - rect.top + (above ? bounds.top - 8 : bounds.y + 8)
      : null;
  const stale = selectedBase !== source;
  const editable = selected?.editable && !!onApply;
  const caption =
    mode === "child"
      ? msg("新增子节点")
      : mode === "sibling"
        ? msg("新增同级")
        : msg("重命名");
  return (
    <section ref={host} className="mindmap-preview">
      {nodes.length > 500 ? (
        <MindBranches key={source.length} tree={tree} />
      ) : (
        <Graph
          toolbarHost={toolbarHost}
          seekRequest={seek}
          focusRequest={focus}
          toolbarExtras={<>{toolbarExtras}{!readOnly&&<MindFind
            tree={embedded&&tree.children.length===1&&tree.children[0].kind==="heading"?tree.children[0]:tree}
            disabled={dirty||deleting} onSearching={setSearching}
            onJump={next=>{choose(next);setSeek(n=>n+1)}}
            onExit={()=>{if(id)setFocus(n=>n+1)}}
          />}</>}
          viewKey={viewKey}
          kind="mindmap"
          source={source}
          tree={
            embedded &&
            tree.children.length === 1 &&
            tree.children[0].kind === "heading"
              ? tree.children[0]
              : tree
          }
          selectedNode={id}
          onNode={readOnly ? undefined : choose}
          onNodeBounds={(x, y, top) => position({ x, y, top })}
          onNodeClear={() => choose("")}
          onNodeAction={
            readOnly
              ? undefined
              : (next, action) => {
                  if (action !== "undo" && action !== "redo")
                    choose(next, action);
                }
          }
          onError={onError}
        />
      )}
      {!readOnly && nodes.length <= 500 && (
        <>
          <select
            className="mind-picker"
            aria-label={msg("脑图节点")}
            value=""
            title={t(
              "单击节点操作，双击改名。方向键切换节点。",
              "Click a node for actions. Double-click to rename. Navigate with arrow keys.",
            )}
            onChange={(e) => choose(e.target.value, "rename")}
          >
            <option value="">{t("定位节点", "Find node")}</option>
            {nodes
              .filter((n) => n.kind !== "root")
              .map((n) => (
                <option key={n.id} value={n.id}>
                  {"　".repeat(Math.min(8, n.depth - 1))}
                  {n.label}
                </option>
              ))}
          </select>
          {id && !searching && (
            <div
              className="mind-pop"
              role="group"
              aria-label={t("节点操作", "Node actions")}
              style={{
                left:
                  left === null
                    ? "50%"
                    : "clamp(min(50%, 156px), " +
                      left +
                      "px, max(50%, 100% - 156px))",
                top:
                  top === null
                    ? "50%"
                    : "clamp(8px, " + top + "px, calc(100% - 8px))",
                transform: above ? "translate(-50%,-100%)" : "translateX(-50%)",
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  close();
                }
                if (
                  e.key === "Enter" &&
                  e.target === field.current &&
                  mode !== "actions" &&
                  mode !== "delete"
                ) {
                  e.preventDefault();
                  e.stopPropagation();
                  if (value.trim() && !stale) apply(mode);
                }
              }}
            >
              {(!selected || stale) && (
                <small role="alert">
                  {msg("原文已变化，请重新选择节点。")}
                </small>
              )}
              {selected &&
                (!editable ? (
                  <small>
                    {t(
                      "复杂分支请在原文编辑。",
                      "Edit complex branches in source.",
                    )}
                  </small>
                ) : mode === "actions" ? (
                  <>
                    <button
                      type="button"
                      title={msg("重命名") + " · F2"}
                      aria-label={msg("重命名")}
                      onClick={() => choose(id, "rename")}
                    >
                      <Pencil size={15} />
                    </button>
                    <button
                      type="button"
                      title={msg("新增子节点") + " · Tab"}
                      onClick={() => choose(id, "child")}
                    >
                      <CornerDownRight size={15} />
                      {t("子节点", "Child")}
                    </button>
                    <button
                      type="button"
                      title={msg("新增同级") + " · Enter"}
                      onClick={() => choose(id, "sibling")}
                    >
                      <Plus size={15} />
                      {t("同级", "Sibling")}
                    </button>
                    <button
                      type="button"
                      title={msg("删除子树")}
                      aria-label={msg("删除子树")}
                      className="danger"
                      onClick={() => choose(id, "delete")}
                    >
                      <Trash2 size={15} />
                    </button>
                  </>
                ) : mode === "delete" ? (
                  <>
                    <small>{msg("将删除此节点及全部子节点，可撤销。")}</small>
                    <button
                      type="button"
                      className="danger"
                      disabled={stale}
                      onClick={() => apply("delete")}
                    >
                      {msg("确认删除")}
                    </button>
                  </>
                ) : (
                  <>
                    <input
                      ref={field}
                      aria-label={msg("脑图节点名称")}
                      placeholder={caption}
                      value={value}
                      onChange={(e) => setValue(e.target.value)}
                    />
                    <button
                      type="button"
                      className="accept"
                      title={caption}
                      aria-label={caption}
                      disabled={!value.trim() || stale}
                      onClick={() => apply(mode)}
                    >
                      <Check size={16} />
                    </button>
                  </>
                ))}
              {selected && onLocate && mode === "actions" && (
                <button
                  type="button"
                  title={msg("回到原文第") + selected.line + msg("行")}
                  aria-label={t("定位原文", "Locate in source")}
                  onClick={() => onLocate(selected.line)}
                >
                  <LocateFixed size={15} />
                </button>
              )}
              <button
                type="button"
                title={msg("取消节点编辑") + " · Esc"}
                aria-label={msg("取消节点编辑")}
                onClick={close}
              >
                <X size={15} />
              </button>
              {message && <small role="status">{message}</small>}
            </div>
          )}
          {!id && message && (
            <span className="mind-receipt" role="status">
              {message}
            </span>
          )}
        </>
      )}
    </section>
  );
}
