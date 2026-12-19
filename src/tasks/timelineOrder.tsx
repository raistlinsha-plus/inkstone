import { useEffect, useRef, useState, type PointerEvent } from "react";
import { GripVertical } from "lucide-react";
import { translate as t } from "../i18n";
import type { ProjectTask } from "./project";

const key = (space: string) => "inkstone:gantt:order:v1:" + space;
export const rowId = ({ task, document }: ProjectTask) =>
  JSON.stringify([
    document.documentId,
    task.id,
    ...(task.duplicate ? [task.line] : []),
  ]);

export function readOrder(space: string): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(key(space)) ?? "[]");
    return Array.isArray(raw) && raw.every((x) => typeof x === "string")
      ? [...new Set<string>(raw)]
      : [];
  } catch {
    return [];
  }
}
export function saveOrder(space: string, ids: string[]) {
  try {
    if (ids.length) localStorage.setItem(key(space), JSON.stringify(ids));
    else localStorage.removeItem(key(space));
    return true;
  } catch {
    return false;
  }
}
// Filtering never drops the relative position of rows outside the current view.
export function mergeOrder(
  existing: string[],
  visible: string[],
  from: string,
  to: string,
  after: boolean,
) {
  if (from === to || !visible.includes(from) || !visible.includes(to))
    return existing;
  const ordered = visible.filter((x) => x !== from);
  ordered.splice(ordered.indexOf(to) + Number(after), 0, from);
  const seen = new Set(visible);
  let i = 0;
  const next = existing.map((id) => (seen.has(id) ? ordered[i++] : id));
  return next.concat(ordered.slice(i));
}
type Target = { id: string; after: boolean };
type Drag = { id: string; pointer: number; host: HTMLElement; firstY: number };
export function useRowDrag(
  ids: string[],
  locked: boolean,
  reorder: (from: string, to: string, after: boolean) => void,
) {
  const drag = useRef<Drag | null>(null);
  const [target, setTarget] = useState<Target>();
  const [message, setMessage] = useState("");
  const frame = useRef(0);
  const latest = useRef(0);
  function cancel() {
    drag.current = null;
    if (frame.current) cancelAnimationFrame(frame.current);
    frame.current = 0;
    setTarget(undefined);
  }
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") cancel();
    };
    window.addEventListener("keydown", escape);
    window.addEventListener("blur", cancel);
    return () => {
      window.removeEventListener("keydown", escape);
      window.removeEventListener("blur", cancel);
      if (frame.current) cancelAnimationFrame(frame.current);
    };
  }, []);
  useEffect(() => {
    if (locked) cancel();
  }, [locked]);
  function locate(y: number) {
    const g = drag.current;
    if (!g || Math.abs(g.firstY - y) < 4) return;
    const rows = g.host.querySelectorAll<HTMLElement>("[data-row-id]");
    for (let i = 0; i < rows.length; i++) {
      const box = rows[i].getBoundingClientRect();
      if (box.bottom > y || i === rows.length - 1) {
        const id = rows[i].dataset.rowId!;
        if (id !== g.id)
          return {
            id,
            after: y >= box.top + box.height / 2 + (g.firstY < y ? -2 : 2),
          };
        return;
      }
    }
  }
  function follow() {
    frame.current = 0;
    const g = drag.current;
    if (!g) return;
    const box = g.host.getBoundingClientRect(),
      y = latest.current;
    const delta = y < box.top + 68 ? -7 : y > box.bottom - 22 ? 7 : 0;
    const initial = g.host.scrollTop;
    if (delta) g.host.scrollTop += delta;
    const hit = locate(y);
    setTarget((prev) =>
      prev?.id === hit?.id && prev?.after === hit?.after ? prev : hit,
    );
    if (initial !== g.host.scrollTop)
      frame.current = requestAnimationFrame(follow);
  }
  function apply(id: string, hit: Target, title: string) {
    const before = ids.indexOf(id),
      dest = ids.indexOf(hit.id);
    if (locked || before < 0 || dest < 0) return;
    const index = dest + Number(hit.after) - Number(before < dest);
    if (index === before) return;
    reorder(id, hit.id, hit.after);
    setMessage(
      title +
        t(" 已移至第 " + (index + 1) + " 行", " moved to row " + (index + 1)),
    );
  }
  return {
    message,
    mark: (id: string) =>
      target?.id === id ? (target.after ? "after" : "before") : undefined,
    moving: (id: string) => !!target && drag.current?.id === id,
    grip: (id: string, title: string) => (
      <button
        type="button"
        className="tl-grip"
        disabled={locked}
        title={t(
          "上下拖动排序，也可用 ↑ ↓ 调整",
          "Drag up or down, or use ↑ ↓ to reorder",
        )}
        aria-label={t("调整顺序", "Reorder") + " · " + title}
        onPointerDown={(e) => {
          if (e.button !== 0 || drag.current || locked) return;
          const host = e.currentTarget.closest<HTMLElement>(".tl-scroll")!;
          drag.current = { id, pointer: e.pointerId, host, firstY: e.clientY };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e: PointerEvent) => {
          if (drag.current?.pointer !== e.pointerId) return;
          latest.current = e.clientY;
          if (!frame.current) frame.current = requestAnimationFrame(follow);
        }}
        onPointerUp={(e) => {
          if (drag.current?.pointer !== e.pointerId) return;
          const hit = locate(e.clientY);
          cancel();
          if (hit) apply(id, hit, title);
        }}
        onPointerCancel={cancel}
        onLostPointerCapture={cancel}
        onKeyDown={(e) => {
          if (!["ArrowUp", "ArrowDown"].includes(e.key)) return;
          e.preventDefault();
          e.stopPropagation();
          const after = e.key === "ArrowDown",
            dest = ids.indexOf(id) + (after ? 1 : -1);
          if (dest >= 0 && dest < ids.length) {
            const grip = e.currentTarget;
            apply(id, { id: ids[dest], after }, title);
            requestAnimationFrame(() => {
              grip.focus({ preventScroll: true });
              grip.scrollIntoView?.({ block: "nearest" });
            });
          }
        }}
      >
        <GripVertical size={14} />
      </button>
    ),
  };
}
