import { BoardOutline, type BoardActions } from "./BoardOutline";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useLayoutEffect,
  type PointerEvent,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  MousePointer2,
  Hand,
  StickyNote,
  Paperclip,
  Pencil,
  Frame,
  Undo2,
  Redo2,
  Maximize,
  ArrowUpRight,
  Plus,
  Minus,
  ScanEye,
  ImagePlus,
  Sparkles,
  Download,
  Type,
  Shapes,
  LayoutTemplate,
  Grid3X3,
  Map as MapIcon,
  Waypoints,
  Expand,
  Shrink,
  CopyPlus,
  Trash2,
  BringToFront,
  SendToBack,
  Keyboard,
  ListTree,
} from "lucide-react";
import {
  SelectionTools,
  Shapes as ShapePicker,
  Tool,
  sideLabels,
} from "./BoardTools";
import { Starters } from "./Starters";
import {
  snap,
  arrange,
  anchor,
  duplicate,
  routeLink,
  shapeOf,
  cardStyle,
  type Guide,
} from "./geometry";
import {
  resize,
  starterBoard,
  makeShape,
  nearestSide,
  hitCard,
  extendCard,
  opposite,
  sides,
  grips,
  type StarterKind,
} from "./drawing";
import { translate as t } from "../i18n";
import { imageName, label } from "../library/mediaTypes";
import type { LibraryDocument } from "../library";
import type { Settings } from "../types";
import { imeBoundary, isImeEvent } from "../platform/ime";
import { PickCard, Vision } from "./BoardDialogs";
import {
  type Board,
  type Card,
  type Point,
  type Parsed,
  type Shape,
  type Side,
  type Link,
  type Rect,
  decode,
  encode,
  remove,
  uid,
  subBoard,
  stack,
  inside,
  describe,
  tag,
  bounds,
  newCard,
  stroke,
} from "./board";
import { snapshot } from "./snapshot";
import "./whiteboard.css";

import { visibleBoard,restoreBoard,rememberBoard } from "./boardView";

type Props = {
  viewKey?: string;
  content: string;
  line?: number;
  docs: LibraryDocument[];
  organize?: BoardActions;
  settings: Settings | null;
  onOpen: (d: LibraryDocument) => void;
  onChange: (text: string) => void;
  onAsk: (text: string) => void;
  onCreate?: (text: string, reference?: LibraryDocument) => void;
  onError: (error: unknown) => void;
  onSource: () => void;
};
export default function Whiteboard(props: Props) {
  const parsed = useMemo(() => decode(props.content), [props.content]);
  return parsed ? (
    <Scene {...props} {...parsed} />
  ) : (
    <div className="wb-fallback">
      <p>
        {t(
          "白板的结构已改变。为保护原文，已暂停画布编辑。",
          "The layout has changed. Canvas editing paused to protect your notes.",
        )}
      </p>
      <button className="button" onClick={props.onSource}>
        {t("查看源码", "Open source")}
      </button>
    </div>
  );
}
type Gesture = {
  start: Point;
  pointer: number;
  base: Board;
  x: number;
  y: number;
  mode: "bend" | "move" | "resize" | "box" | "pan" | "draw" | "connect" | "insert";
  handle?: string;
  side?: Side;
  next?: Board;
  seed?: Shape;
  reconnect?: Link;
  fromStart?: boolean;
  copy?: boolean;
  moved?: boolean;
  ids: string[];
  path: Point[];
};
type Mode = "select" | "pan" | "draw" | "link" | Shape;
type Wire = { from: Point; to: Point; target?: string };
type Pop = { at: Point; screen: Point; card?: string };
function Photo({
  card,
  doc,
  images,
}: {
  card: Card;
  doc?: LibraryDocument;
  images: Map<string, HTMLImageElement>;
}) {
  const [url, setUrl] = useState<string>();
  const id = doc?.id,
    projectId = doc?.projectId;
  useEffect(() => {
    let live = true;
    setUrl(undefined);
    if (id)
      void invoke<{ url: string }>("assistant_image_preview", {
        projectId,
        documentId: id,
      })
        .then((res) => live && setUrl(res.url))
        .catch(() => live && setUrl(""));
    return () => {
      live = false;
      images.delete(card.id);
    };
  }, [id, projectId, doc?.updated]);
  return url ? (
    <img
      alt={card.ref?.name}
      draggable={false}
      onLoad={(e) => images.set(card.id, e.currentTarget)}
      src={url}
    />
  ) : (
    <small>
      {!id || url === ""
        ? t("图片不可用", "Image unavailable")
        : t("正在载入…", "Loading…")}
    </small>
  );
}
function Scene({
  viewKey,
  board,
  tail,
  rows,
  docs,
  organize,
  line,
  onChange,
  onAsk,
  onCreate,
  settings,
  onError,
  onOpen,
  onSource,
}: Props & Parsed) {
  const area = useRef<HTMLDivElement>(null);
  const history = useRef<{ past: Board[]; future: Board[]; group?: string }>({
    past: [],
    future: [],
  });
  const [view, setView] = useState({ x: 0, y: 0, z: 1 });
  const [preview, setPreview] = useState<Board>();
  const [mode, setMode] = useState<Mode>("select");
  const [space, setSpace] = useState(false);
  const [grid, setGrid] = useState(true);
  const [map, setMap] = useState(false);
  const [large, setLarge] = useState(false);
  const [menu, setMenu] = useState<"templates" | "shapes" | "help" | undefined>(
    board.cards.length ? undefined : "templates",
  );
  const [pop, setPop] = useState<Pop>();
  const [wire, setWire] = useState<Wire>();
  const [guides, setGuides] = useState<Guide[]>([]);
  const [viewport, setViewport] = useState({ w: 1, h: 1 });
  const [labelFocus, setLabelFocus] = useState(false);
  const clipboard = useRef<{ source: Board; plain: string } | undefined>(
    undefined,
  );
  const [pointer, setPointer] = useState<Point>();
  const [editing, setEditing] = useState(""),
    [origin, setOrigin] = useState("");
  const [selection, select] = useState<string[]>([]);
  const [draftLine, setDraftLine] = useState<Point[]>([]);
  const [marquee, setMarquee] = useState<ReturnType<typeof bounds>>();
  const [vision, setVision] = useState<{
    image: string;
    text: string;
    cards: Card[];
    links: number;
    selected: boolean;
  }>();
  const [outline, setOutline] = useState<Board>();
  const [picker, setPicker] = useState<{ doc?: LibraryDocument; at?: Point }>();
  const gesture = useRef<Gesture>(null);
  const images = useRef(new Map<string, HTMLImageElement>());
  const scene = useMemo(()=>visibleBoard(preview ?? board),[preview,board]);
  const lastSaved=useRef<{view:typeof view;selection:string[];board:Board}|undefined>(undefined);
  useEffect(()=>{
    if(!viewKey||preview||viewport.w<=1)return;
    const data=lastSaved.current={view,selection,board:scene};
    const timer=setTimeout(()=>rememberBoard(viewKey,data.view,data.selection,data.board),250);
    return ()=>clearTimeout(timer);
  },[viewKey,view,selection,scene,preview,viewport.w]);
  useEffect(()=>()=>{const data=lastSaved.current;if(viewKey&&data)rememberBoard(viewKey,data.view,data.selection,data.board)},[viewKey]);
  const ordered = useMemo(() => stack(scene.cards), [scene]);
  const byId = useMemo(
    () => new Map(scene.cards.map((c) => [c.id, c])),
    [scene],
  );
  const paths = useMemo(
    () =>
      scene.links.map((l) => ({
        l,
        ...routeLink(byId.get(l.from)!, byId.get(l.to)!, l, scene.cards),
      })),
    [scene, byId],
  );
  const cards = byId,
    library = new Map(docs.map((d) => [d.id, d]));
  const picked = selection.length === 1 ? cards.get(selection[0]) : undefined;
  const edge =
    selection.length === 1
      ? scene.links.find((l) => l.id === selection[0])
      : undefined;
  const selected = scene.cards.filter((c) => selection.includes(c.id));
  const all =
    selection.length === 0 || edge ? scene.cards.map((c) => c.id) : selection;
  const target = subBoard(scene, edge ? [edge.from, edge.to] : all);
  const scopeLabel=(send:boolean)=>" · "+target.cards.length+" · "+(send?t("发送前预览","Review before sending"):t("本机","Local"));
  const askText =
    target.cards.some((c) => c.text.trim() || c.ref) || target.links.length > 0;
  const editingCard = cards.get(editing);
  function clearGesture() {
    gesture.current = null;
    setPreview(undefined);
    setDraftLine([]);
    setMarquee(undefined);
    setWire(undefined);
    setGuides([]);
    setPointer(undefined);
  }
  function reset() {
    clearGesture();
    setOrigin("");
    setEditing("");
    setMenu(undefined);
    setPop(undefined);
    setLabelFocus(false);
    history.current.group = undefined;
  }
  function cancel() {
    reset();
    select([]);
    setMode("select");
    focus();
  }
  function activate(m: Mode) {
    cancel();
    setMode(m);
  }
  function commit(next: Board, group?: string) {
    const locked=new Map(board.cards.filter(c=>c.locked).map(c=>[c.id,c]));
    if(locked.size) {
      next={...next,cards:next.cards.map(c=>{
        const fixed=locked.get(c.id);
        return fixed?{...c,x:fixed.x,y:fixed.y,w:fixed.w,h:fixed.h}:c;
      })};
    }
    const h = history.current;
    if (!group || group !== h.group) {
      h.past.push(board);
      if (h.past.length > 60) h.past.shift();
    }
    h.future.length = 0;
    h.group = group;
    onChange(encode(next) + tail);
  }
  function undo(redo = false) {
    const h = history.current;
    const b = (redo ? h.future : h.past).pop();
    if (!b) return;
    (redo ? h.past : h.future).push(board);
    h.group = undefined;
    reset();
    select([]);
    onChange(encode(b) + tail);
  }
  function patch(id: string, text: string) {
    const change = <T extends Card | (typeof board.links)[number]>(item: T) =>
      item.id === id ? { ...item, text } : item;
    commit(
      {
        ...board,
        cards: board.cards.map(change),
        links: board.links.map(change),
      },
      id,
    );
  }
  function removeSelection() {
    if (selection.length) {
      commit(remove(board, selection));
      select([]);
      reset();
    }
  }
  function focus() {
    area.current?.focus({ preventScroll: true });
  }
  function place(x: number, y: number): Point {
    const rect = area.current!.getBoundingClientRect();
    return {
      x: (x - rect.x - view.x) / view.z,
      y: (y - rect.y - view.y) / view.z,
    };
  }
  function middle() {
    const host = area.current!;
    const p = {
      x: (host.clientWidth / 2 - view.x) / view.z,
      y: (host.clientHeight / 2 - view.y) / view.z,
    };
    // Prefer the nearest clear slot within the visible paper.
    for (const [dx, dy] of [
      [0, 0],
      [248, 0],
      [-248, 0],
      [0, 176],
      [0, -176],
      [248, 176],
      [-248, 176],
      [248, -176],
      [-248, -176],
    ]) {
      if (
        (Math.abs(dx) + 108) * view.z > host.clientWidth / 2 ||
        (Math.abs(dy) + 72) * view.z > host.clientHeight / 2
      )
        continue;
      const x = p.x + dx,
        y = p.y + dy;
      if (
        !board.cards.some(
          (c) =>
            c.kind !== "frame" &&
            c.x < x + 120 &&
            c.y < y + 83 &&
            c.x + c.w > x - 120 &&
            c.y + c.h > y - 83,
        )
      )
        return { x, y };
    }
    const offset = (board.cards.length % 4) * 28;
    return { x: p.x + offset, y: p.y + offset };
  }
  function changeLayer(front: boolean) {
    const level = (front ? ordered.at(-1)?.layer : ordered[0]?.layer) ?? 0;
    const changes = new Map(
      ordered
        .filter((c) => selection.includes(c.id))
        .map((c, i) => [
          c.id,
          front ? level + i + 1 : level - selection.length + i,
        ]),
    );
    commit({
      ...board,
      cards: board.cards.map((c) =>
        changes.has(c.id) ? { ...c, layer: changes.get(c.id) } : c,
      ),
    });
  }
  function updateCards(patch: Partial<Card>) {
    commit({
      ...board,
      cards: board.cards.map((c) =>
        selection.includes(c.id) && c.kind !== "ink" ? { ...c, ...patch } : c,
      ),
    });
  }
  function updateLink(patch: Partial<Link>) {
    if (!edge) return;
    commit(
      {
        ...board,
        links: board.links.map((l) => (l === edge ? { ...edge, ...patch } : l)),
      },
      patch.text !== undefined ? edge.id : undefined,
    );
  }
  function copyGroup() {
    if (!selected.length) return;
    const copy = duplicate(board, selection, {
      x: 30 / view.z,
      y: 30 / view.z,
    });
    reset();
    commit(copy.board);
    select(copy.ids);
    focus();
  }
  function startTemplate(type: StarterKind) {
    const part = starterBoard(board, type, middle());
    commit({
      ...board,
      cards: [...board.cards, ...part.cards],
      links: [...board.links, ...part.links],
    });
    cancel();
    fit(part.cards);
  }
  function add(c: Card, edit = false) {
    const front = ordered.at(-1)?.layer ?? 0;
    if (front > 0 || c.layer !== undefined) c = { ...c, layer: front + 1 };
    commit({ ...board, cards: [...board.cards, c] });
    reset();
    select([c.id]);
    setMode("select");
    focus();
    if (edit) setEditing(c.id);
  }
  function addDoc(doc: LibraryDocument, excerpt: string, at?: Point) {
    add(
      newCard(imageName(doc.path) ? "photo" : "note", at ?? middle(), excerpt, {
        id: doc.id,
        name: label(doc.title).replace(/[\r\n]/g, " "),
      }),
    );
    setPicker(undefined);
  }
  function addFrame() {
    const c = newCard("frame", middle(), t("分组", "Frame"));
    if (selected.length) {
      const r = bounds(selected);
      Object.assign(c, { x: r.x - 24, y: r.y - 48, w: r.w + 48, h: r.h + 72 });
    }
    add(c, true);
  }
  function fit(list = board.cards) {
    const host = area.current;
    if (!host || !host.clientWidth || !host.clientHeight) return;
    const w = host.clientWidth,
      h = host.clientHeight,
      r = bounds(list);
    const z = Math.min(
      1,
      Math.max(0.08, Math.min((w - 144) / r.w, (h - 162) / r.h)),
    );
    setView({
      z,
      x: w / 2 + 21 - (r.x + r.w / 2) * z,
      y: h / 2 - (r.y + r.h / 2) * z,
    });
  }
  useLayoutEffect(() => {
    const id = line ? rows.get(line) : undefined;
    const restored = !id&&viewKey?restoreBoard(viewKey,scene):undefined;
    if(restored){select(restored.selection);setView(restored.view)}
    else{
      if (id&&scene.cards.some(c=>c.id===id)) select([id]);
      const match=scene.cards.filter((c) => c.id === id);
      fit(match.length ? match : scene.cards);
    }
    const host = area.current!;
    const measure = () =>
      setViewport({ w: host.clientWidth, h: host.clientHeight });
    const observer = new ResizeObserver(measure);
    measure();
    observer.observe(host);
    return () => observer.disconnect();
  }, [line]);
  function zoomBy(by: number, center?: Point) {
    const { clientWidth: w, clientHeight: h } = area.current!;
    const { x, y } = center ?? { x: w / 2, y: h / 2 };
    setView((prev) => {
      const z = Math.max(0.08, Math.min(3, prev.z * by));
      return {
        z,
        x: x - ((x - prev.x) * z) / prev.z,
        y: y - ((y - prev.y) * z) / prev.z,
      };
    });
  }
  useEffect(() => {
    const host = area.current!;
    const release = () => setSpace(false);
    const key = (e: KeyboardEvent) => {
      if (e.code === "Space") release();
    };
    window.addEventListener("keyup", key);
    window.addEventListener("blur", release);
    const wheel = (e: WheelEvent) => {
      if (
        (e.target as Element).closest("textarea,.wb-text") &&
        !e.ctrlKey &&
        !e.metaKey
      ) {
        const el = (e.target as HTMLElement).closest("textarea,.wb-text")!;
        if (el.scrollHeight > el.clientHeight) return;
      }
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        const b = host.getBoundingClientRect();
        zoomBy(Math.exp(-e.deltaY * 0.008), {
          x: e.clientX - b.left,
          y: e.clientY - b.top,
        });
      } else setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
    };
    host.addEventListener("wheel", wheel, { passive: false });
    let last = 1;
    const gestureZoom = (ev: Event) => {
      ev.preventDefault();
      const e = ev as Event & {
        scale: number;
        clientX: number;
        clientY: number;
      };
      if (e.type === "gesturestart") {
        last = e.scale || 1;
        return;
      }
      const b = host.getBoundingClientRect();
      if (e.scale > 0)
        zoomBy(
          e.scale / last,
          e.clientX
            ? { x: e.clientX - b.left, y: e.clientY - b.top }
            : undefined,
        );
      last = e.scale || 1;
    };
    host.addEventListener("gesturestart", gestureZoom, { passive: false });
    host.addEventListener("gesturechange", gestureZoom, { passive: false });
    return () => {
      host.removeEventListener("wheel", wheel);
      window.removeEventListener("keyup", key);
      window.removeEventListener("blur", release);
      host.removeEventListener("gesturestart", gestureZoom);
      host.removeEventListener("gesturechange", gestureZoom);
    };
  }, []);
  function connect(a: Card, b: Card, side?: Side, toSide?: Side) {
    if (a.id === b.id) return;
    const line: Link = {
      id: uid(),
      from: a.id,
      to: b.id,
      text: "",
      fromSide: side,
      toSide,
      route: "elbow",
    };
    commit({ ...board, links: [...board.links, line] });
    cancel();
    select([line.id]);
  }
  function branch(a: Card, side: Side, at?: Point) {
    const b = extendCard(a, side, at);
    const line: Link = {
      id: uid(),
      from: a.id,
      to: b.id,
      text: "",
      fromSide: side,
      toSide: opposite[side],
      route: "elbow",
    };
    if (!at) {
      // Edge clicks should extend a diagram without covering an existing neighbour.
      for (
        let i = 0;
        i < 32 &&
        board.cards.some(
          (c) =>
            c.kind !== "frame" &&
            c.x < b.x + b.w + 4 &&
            c.x + c.w + 4 > b.x &&
            c.y < b.y + b.h + 4 &&
            c.y + c.h + 4 > b.y,
        );
        i++
      ) {
        if (side === "left" || side === "right") b.y += b.h + 32;
        else b.x += b.w + 32;
      }
    }
    commit({
      ...board,
      cards: [...board.cards, b],
      links: [...board.links, line],
    });
    const x = view.x + b.x * view.z,
      y = view.y + b.y * view.z;
    setView({
      ...view,
      x:
        view.x +
        Math.min(0, viewport.w - 32 - (x + b.w * view.z)) +
        Math.max(0, 78 - x),
      y:
        view.y +
        Math.min(0, viewport.h - 66 - (y + b.h * view.z)) +
        Math.max(0, 68 - y),
    });
    edit(b);
  }
  function down(e: PointerEvent<HTMLDivElement>) {
    if (gesture.current || e.button > 1) return;
    const target = e.target as HTMLElement;
    if (target.closest("button,input,textarea")) return;
    e.preventDefault();
    focus();
    const element = target.closest<HTMLElement>("[data-card]");
    const id = element?.dataset.card;
    const current = id ? cards.get(id) : undefined;
    const start = place(e.clientX, e.clientY);
    const side = target.closest<HTMLElement>("[data-port]")?.dataset.port as
      Side | undefined;
    const endpoint =
      target.closest<HTMLElement>("[data-endpoint]")?.dataset.endpoint;
    const handle = target.closest<HTMLElement>("[data-resize]")?.dataset.resize;
    const linkId = target.closest<SVGElement>("[data-wire]")?.dataset.wire;
    setMenu(undefined);
    setPop(undefined);
    setEditing("");
    setLabelFocus(false);
    history.current.group = undefined;
    const g: Gesture = {
      start,
      base: board,
      mode: "box",
      ids: [],
      x: view.x,
      y: view.y,
      pointer: e.pointerId,
      path: [start],
    };
    if (space || mode === "pan" || e.button === 1) g.mode = "pan";
    else if (mode === "draw") {
      g.mode = "draw";
      select([]);
    } else if (origin) {
      const a = cards.get(origin);
      if (a && current && a !== current) connect(a, current);
      else if (a && !current) branch(a, nearestSide(a, start), start);
      else cancel();
      return;
    } else if (endpoint==="bend" && edge) {
      g.mode="bend";
      g.ids=[edge.id];
    } else if (endpoint && edge) {
      g.mode = "connect";
      g.reconnect = edge;
      g.fromStart = endpoint === "from";
      g.ids = [g.fromStart ? edge.to : edge.from];
      g.side = g.fromStart ? edge.toSide : edge.fromSide;
    } else if (mode !== "select" && mode !== "link") {
      g.seed = mode;
      g.mode = "insert";
      select([]);
    } else if (
      current &&
      id &&
      (side || mode === "link") &&
      current.kind !== "ink"
    ) {
      g.ids = [id];
      g.side = side ?? nearestSide(current, start);
      g.mode = "connect";
      select([id]);
    } else if (linkId) {
      select([linkId]);
      return;
    } else if (current && id) {
      if (e.shiftKey || e.ctrlKey || e.metaKey) {
        select(
          selection.includes(id)
            ? selection.filter((x) => x !== id)
            : [...selection.filter((x) => cards.has(x)), id],
        );
        return;
      }
      const sel = selection.includes(id) ? selection : [id];
      select(sel);
      if(current.locked&&!e.altKey)return;
      if (handle) {
        g.mode = "resize";
        g.ids = [id];
        g.handle = handle;
      } else {
        g.mode = "move";
        g.ids = inside(board.cards, sel).filter(c=>!c.locked).map((c) => c.id);
        if (e.altKey) {
          const copy = duplicate(board, sel, { x: 0, y: 0 });
          g.copy = true;
          g.base = copy.board;
          g.ids = copy.ids;
        }
      }
    } else {
      select([]);
      if (mode === "link") {
        setMode("select");
        return;
      }
    }
    (element ?? e.currentTarget).setPointerCapture?.(e.pointerId);
    gesture.current = g;
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    const g = gesture.current,
      p = place(e.clientX, e.clientY);
    if (!g) {
      if (!["draw", "select", "pan", "link"].includes(mode)) setPointer(p);
      return;
    }
    if (e.pointerId !== g.pointer) return;
    const dx = Math.round(p.x - g.start.x),
      dy = Math.round(p.y - g.start.y);
    if (!g.moved && Math.hypot(dx, dy) * view.z < 3) return;
    g.moved = true;
    if (g.mode === "pan") {
      const rect = e.currentTarget.getBoundingClientRect();
      setView({
        ...view,
        x: e.clientX - rect.x - g.start.x * view.z,
        y: e.clientY - rect.y - g.start.y * view.z,
      });
    } else if(g.mode==="bend"){
      g.next={...g.base,links:g.base.links.map(l=>{
        if(l.id!==g.ids[0])return l;
        const a=cards.get(l.from)!,b=cards.get(l.to)!;
        return {...l,bend:{x:p.x-(a.x+a.w/2+b.x+b.w/2)/2,y:p.y-(a.y+a.h/2+b.y+b.h/2)/2}};
      })};
      setPreview(g.next);
    } else if (g.mode === "draw") {
      const last = g.path.at(-1)!;
      if (Math.hypot(last.x - p.x, last.y - p.y) < 1.5 / view.z) return;
      g.path.push(p);
      setDraftLine([...g.path]);
    } else if (g.mode === "connect") {
      const a = cards.get(g.ids[0])!,
        b = hitCard(ordered, p, a.id, 12 / view.z);
      setWire({
        from: anchor(a, g.side ?? nearestSide(a, p)),
        to: b ? anchor(b, nearestSide(b, p)) : p,
        target: b?.id,
      });
    } else if (g.mode === "box" || g.mode === "insert") {
      const box = {
        x: Math.min(p.x, g.start.x),
        y: Math.min(p.y, g.start.y),
        w: Math.abs(p.x - g.start.x),
        h: Math.abs(p.y - g.start.y),
      };
      setMarquee(box);
      setPointer(undefined);
      if (g.mode === "box")
        select(
          scene.cards
            .filter((c) =>
              c.kind === "frame"
                ? c.x >= box.x &&
                  c.y >= box.y &&
                  c.x + c.w <= box.x + box.w &&
                  c.y + c.h <= box.y + box.h
                : c.x + c.w > box.x &&
                  c.y + c.h > box.y &&
                  c.x < box.x + box.w &&
                  c.y < box.y + box.h,
            )
            .map((c) => c.id),
        );
    } else {
      const ids = new Set(g.ids);
      const moving = g.base.cards.filter((c) => ids.has(c.id));
      const r = bounds(moving);
      const snapped =
        e.altKey || g.mode === "resize"
          ? { dx: 0, dy: 0, guides: [] }
          : snap(
              { ...r, x: r.x + dx, y: r.y + dy },
              g.base.cards.filter((c) => !ids.has(c.id) && c.kind !== "ink"),
              5 / view.z,
            );
      setGuides(snapped.guides);
      g.next = {
        ...g.base,
        cards: g.base.cards.map((c) =>
          !ids.has(c.id)
            ? c
            : g.mode === "resize"
              ? resize(c, g.handle!, dx, dy, e.shiftKey)
              : { ...c, x: c.x + dx + snapped.dx, y: c.y + dy + snapped.dy },
        ),
      };
      setPreview(g.next);
    }
  }
  function up(e: PointerEvent<HTMLDivElement>) {
    const g = gesture.current;
    if (!g || e.pointerId !== g.pointer) return;
    const p = place(e.clientX, e.clientY);
    clearGesture();
    if (g.mode === "connect") {
      const a = cards.get(g.ids[0])!;
      const b = g.moved ? hitCard(ordered, p, a.id, 12 / view.z) : undefined;
      const side = g.side ?? nearestSide(a, p);
      if (g.reconnect) {
        if (b)
          updateLink(
            g.fromStart
              ? { from: b.id, fromSide: nearestSide(b, p) }
              : { to: b.id, toSide: nearestSide(b, p) },
          );
      } else if (!g.moved && mode === "link") {
        setOrigin(a.id);
        setMode("select");
      } else if (b) connect(a, b, side, nearestSide(b, p));
      else if (g.moved || mode === "select")
        branch(a, side, g.moved ? p : undefined);
    } else if (g.mode === "insert") {
      const c = makeShape(g.seed!, g.start);
      if (
        g.moved &&
        Math.abs(p.x - g.start.x) >= 54 &&
        Math.abs(p.y - g.start.y) >= 32
      ) {
        c.x = Math.min(g.start.x, p.x);
        c.y = Math.min(g.start.y, p.y);
        c.w = Math.abs(p.x - g.start.x);
        c.h = Math.abs(p.y - g.start.y);
      }
      add(c, true);
    } else if (g.mode === "draw" && g.path.length > 1) {
      const c = stroke(g.path);
      commit({ ...board, cards: [...board.cards, c] });
      select([c.id]);
    } else if (g.next && (g.base === board || g.copy)) {
      commit(g.next);
      if (g.copy) select(g.ids);
    }
  }
  function ask(visual: boolean, exporting = false) {
    try {
      const image = visual
        ? snapshot(board, target, images.current, !exporting)
        : "";
      if (exporting)
        void invoke("export_png", { dataUrl: image }).catch(onError);
      else
        setVision({
          image,
          text: askText
            ? describe(
                scene,
                target.cards.map((c) => c.id),
                true,
              )
            : "",
          cards: target.cards,
          links: target.links.length,
          selected: selection.length > 0 || !!edge,
        });
    } catch (e) {
      onError(e);
    }
  }
  function edit(c: Card) {
    if (c.kind === "ink") return;
    reset();
    setMode("select");
    setEditing(c.id);
    select([c.id]);
    setOrigin("");
  }
  const v = view.z;
  const isInsert = !["pan", "select", "link", "draw"].includes(mode);
  const screen = (p: Point) => ({ x: p.x * v + view.x, y: p.y * v + view.y });
  const selectedPath = paths.find((p) => p.l === edge);
  const boundBox = bounds(selected);
  const contextRect: Rect = selectedPath
    ? { ...screen(selectedPath.middle), w: 0, h: 0 }
    : { ...screen(boundBox), w: boundBox.w * v, h: boundBox.h * v };
  const moving = !!preview || !!marquee || !!wire || draftLine.length > 0;
  function draw(c: Card) {
    const active = selection.includes(c.id),
      reference = c.ref && library.get(c.ref.id);
    const shape = shapeOf(c),
      style = cardStyle(c);
    const diamond = shape === "diamond";
    const border = c.border ?? (c.kind === "frame" ? "dash" : "solid");
    const isEditing = c.id === editing;
    const inline = {
      fontSize: style.size,
      fontWeight: style.weight,
      textAlign: style.align,
      lineHeight: style.lineHeight + "px",
    };
    return (
      <div
        key={c.id}
        data-card={c.id}
        data-kind={c.kind}
        data-paint={c.paint}
        data-oval={shape === "ellipse" || undefined}
        data-shape={shape}
        data-stroke={border}
        data-picked={active || undefined}
        data-locked={c.locked||undefined}
        data-folded={c.collapsed||undefined}
        data-editing={isEditing || undefined}
        data-to={wire?.target === c.id || undefined}
        className="wb-card"
        role="group"
        tabIndex={0}
        aria-label={
          t("卡片 ", "Card ") +
          tag(scene, c.id) +
          " " +
          (c.ref?.name ?? c.text.slice(0, 64))
        }
        onFocus={(e) => {
          if (e.target !== e.currentTarget) return;
          if (!origin) select([c.id]);
          const r = screen(c);
          if (
            r.x < 0 ||
            r.y < 0 ||
            r.x + c.w * v > viewport.w ||
            r.y + c.h * v > viewport.h
          )
            fit([c]);
        }}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget || e.key !== "Enter") return;
          e.preventDefault();
          e.stopPropagation();
          if (origin && origin !== c.id) connect(cards.get(origin)!, c);
          else edit(c);
        }}
        style={{
          left: c.x,
          top: c.y,
          width: c.w,
          height: c.h,
          borderRadius:
            shape === "ellipse"
              ? "50%"
              : shape === "label"
                ? undefined
                : style.radius,
          padding:
            c.kind === "ink" ? 0 : style.padY + "px " + style.padX + "px",
        }}
        onDoubleClick={(e) => {
          if (
            mode === "select" &&
            !(e.target as Element).closest(
              "button,textarea,[data-port],[data-resize]",
            )
          )
            edit(c);
        }}
      >
        {(c.locked||c.collapsed)&&<span className="wb-badge">{[c.locked&&t("已锁定位置与尺寸，仍可编辑内容和样式","Position and size locked. Content and style remain editable."), c.collapsed&&t("已折叠","Folded")].filter(Boolean).join(" · ")}</span>}
        {c.kind === "ink" ? (
          <svg width={c.w} height={c.h}>
            <polyline
              points={c.points!.map((p) => p.x + "," + p.y).join(" ")}
            />
          </svg>
        ) : (
          <>
            {diamond && (
              <svg className="wb-diamond" width={c.w} height={c.h}>
                <path
                  d={
                    "M" +
                    c.w / 2 +
                    " 0L" +
                    c.w +
                    " " +
                    c.h / 2 +
                    " " +
                    c.w / 2 +
                    " " +
                    c.h +
                    " 0 " +
                    c.h / 2 +
                    "Z"
                  }
                />
              </svg>
            )}
            {c.ref && (
              <header>
                <button
                  onClick={() => reference && onOpen(reference)}
                  disabled={!reference}
                  title={
                    reference
                      ? t("打开原文", "Open source")
                      : t("引用已失效", "Source unavailable")
                  }
                >
                  <span>{c.ref.name}</span>
                  <ArrowUpRight size={13} />
                </button>
              </header>
            )}
            {c.kind === "photo" && (
              <Photo card={c} doc={reference} images={images.current} />
            )}
            <div className="wb-text" style={inline}>
              {isEditing ? (
                <>
                  {/* Let ordinary text size the box, including the last empty
                  line. A native textarea then keeps WebKit's IME, caret and
                  undo behavior without changing the card's line geometry. */}
                  <span aria-hidden="true">
                    {c.text}
                    {(!c.text || c.text.endsWith("\n")) && "\u200b"}
                  </span>
                  <textarea
                    autoFocus
                    rows={1}
                    aria-label={t("卡片内容", "Card text")}
                    aria-describedby="wb-edit-keys"
                    aria-keyshortcuts="Meta+Enter Control+Enter Escape"
                    value={c.text}
                    onFocus={(e) => {
                      if (c.kind === "frame") e.target.select();
                    }}
                    onChange={(e) => patch(c.id, e.target.value)}
                    onBlur={() => {
                      setEditing((old) => (old === c.id ? "" : old));
                      history.current.group = undefined;
                    }}
                    onKeyDown={(e) => {
                      if (
                        !isImeEvent(e.nativeEvent) &&
                        (e.key === "Escape" ||
                          (e.key === "Enter" && (e.metaKey || e.ctrlKey)))
                      ) {
                        e.preventDefault();
                        e.stopPropagation();
                        focus();
                      }
                    }}
                  />
                </>
              ) : (
                c.text ||
                (!c.ref && active && (
                  <em>{t("双击编辑", "Double-click to edit")}</em>
                ))
              )}
            </div>
            {editing===c.id && <small className="wb-edit-keys" id="wb-edit-keys">{t("Enter 换行 · ⌘ / Ctrl + Enter 或 Esc 完成","Enter for a new line · ⌘ / Ctrl + Enter or Esc to finish")}</small>}
            {mode === "select" &&
              !editing &&
              !space &&
              !origin &&
              selection.length <= 1 && (
                <>
                  {active &&
                    grips.map((dir) => (
                      <i
                        key={dir}
                        data-resize={dir}
                        className="wb-grip"
                        style={{
                          left: dir.includes("w")
                            ? 0
                            : dir.includes("e")
                              ? "100%"
                              : "50%",
                          top: dir.includes("n")
                            ? 0
                            : dir.includes("s")
                              ? "100%"
                              : "50%",
                          cursor: dir + "-resize",
                        }}
                      />
                    ))}
                  {c.kind !== "frame" &&
                    sides.map((side) => (
                      <i
                        key={side}
                        data-port={side}
                        title={
                          sideLabels(side) +
                          t(
                            " · 点击延伸，拖动连接",
                            " · Click to extend or drag to connect",
                          )
                        }
                        style={{
                          left:
                            side === "left"
                              ? 0
                              : side === "right"
                                ? "100%"
                                : "50%",
                          top:
                            side === "top"
                              ? 0
                              : side === "bottom"
                                ? "100%"
                                : "50%",
                        }}
                      />
                    ))}
                </>
              )}
          </>
        )}
      </div>
    );
  }
  function createFromSelection() {
    const photos = target.cards.filter((c) => c.kind === "photo");
    const photo = photos.length === 1 ? photos[0].ref : undefined;
    const reference = photo && library.get(photo.id);
    if (photo && (!reference || !imageName(reference.path))) {
      onError(
        t(
          "参考图已移动或移除，请重新选择。",
          "Reference unavailable. Choose it again.",
        ),
      );
      return;
    }
    setLarge(false);
    onCreate?.(
      describe(
        board,
        target.cards.map((c) => c.id),
      ).replace(/^> /gm, ""),
      reference,
    );
  }
  function focusBoard() {
    if (!large) cancel();
    setLarge(!large);
    requestAnimationFrame(() => fit());
  }
  const insertion = (s: Shape) => activate(mode === s ? "select" : s);
  const isShape = isInsert && mode !== "sticky" && mode !== "label";
  const popAt = pop
    ? {
        left: Math.max(8, Math.min(viewport.w - 184, pop.screen.x)),
        top: Math.max(8, Math.min(viewport.h - 245, pop.screen.y)),
      }
    : undefined;
  const mini = bounds([
    ...scene.cards,
    { x: -view.x / v, y: -view.y / v, w: viewport.w / v, h: viewport.h / v },
  ]);
  const shortcutList = [
    [t("按住平移", "Hold to pan"), "Space"],
    [t("选择 / 移动", "Select / Pan"), "V / H"],
    [t("便签 / 文字", "Note / Text"), "N / T"],
    [t("在画面中心放置","Place in center"),"Enter"],
    [t("完成文字编辑","Finish editing"),"⌘ / Ctrl + Enter"],
    [t("矩形 / 椭圆", "Rectangle / Ellipse"), "R / O"],
    [t("画笔 / 连线", "Draw / Connect"), "P / L"],
    [t("复制一份", "Duplicate"), "⌘ D"],
    [t("微调 / 快移", "Nudge / Large step"), "↑ / ⇧ ↑"],
    [t("适应画面", "Fit board"), "⇧ 1"],
    [t("缩放画布", "Zoom"), t("⌘ 滚轮 / 捏合", "⌘ Wheel / Pinch")],
    [t("等比缩放", "Keep ratio"), t("⇧ 拖角", "⇧ Drag corner")],
    [t("复制并移动", "Drag a copy"), t("⌥ 拖动", "⌥ Drag")],
  ];
  const canClipboard = (el: EventTarget) =>
    !(el as Element).closest("input,textarea,select,[contenteditable=true],[role=dialog]");
  function copySelection(e: React.ClipboardEvent) {
    if (!canClipboard(e.target) || !selected.length) return;
    const source = subBoard(scene, selection),
      plain = describe(scene, selection);
    e.preventDefault();
    e.clipboardData.setData("text/plain", plain);
    const token = uid();
    e.clipboardData.setData("application/x-inkstone-selection", token);
    clipboard.current = { source, plain: token };
  }
  return (
    <div
      className="wb"
      data-large={large || undefined}
      {...imeBoundary}
      onKeyDown={(e) => {
        if (
          isImeEvent(e.nativeEvent) ||
          !canClipboard(e.target) ||
          e.defaultPrevented
        )
          return;
        const cmd = e.ctrlKey || e.metaKey,
          key = e.key.toLowerCase();
        if (key === "escape") {
          if (
            large &&
            !selection.length &&
            mode === "select" &&
            !menu &&
            !pop &&
            !origin
          )
            setLarge(false);
          cancel();
        } else if (gesture.current) return;
        else if (cmd && key === "z") undo(e.shiftKey);
        else if (cmd && key === "a") {
          reset();
          setMode("select");
          select(scene.cards.map((c) => c.id));
        } else if (cmd && key === "d" && selected.length) copyGroup();
        else if (key === "delete" || key === "backspace") removeSelection();
        else if(key==="enter" && isInsert && e.target===area.current)
          add(makeShape(mode as Shape,middle()),true);
        else if (key === "enter" && picked && e.target === area.current)
          edit(picked);
        else if (key === " " && !(e.target as Element).closest("button,select"))
          setSpace(true);
        else if (e.shiftKey && key === "1") fit();
        else if (e.shiftKey && key === "2" && selected.length) fit(selected);
        else if (!cmd && key === "0") zoomBy(1 / view.z);
        else if (!cmd && (key === "=" || key === "+")) zoomBy(1.25);
        else if (!cmd && key === "-") zoomBy(0.8);
        else if (
          !cmd &&
          !e.altKey &&
          !e.shiftKey &&
          Object.hasOwn({ v: 1, h: 1, n: 1, t: 1, r: 1, o: 1, p: 1, l: 1 }, key)
        ) {
          if (key === "l" && picked) setOrigin(picked.id);
          else
            activate(
              (
                {
                  v: "select",
                  h: "pan",
                  n: "sticky",
                  t: "label",
                  r: "rect",
                  o: "ellipse",
                  p: "draw",
                  l: "link",
                } as Record<string, Mode>
              )[key],
            );
        } else if (
          selected.length &&
          ["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp"].includes(e.key)
        ) {
          const d = e.shiftKey ? 10 : 1;
          const delta = {
            x: key === "arrowleft" ? -d : key === "arrowright" ? d : 0,
            y: key === "arrowup" ? -d : key === "arrowdown" ? d : 0,
          };
          const group = inside(board.cards, selection);
          commit(
            {
              ...board,
              cards: board.cards.map((c) =>
                group.includes(c)
                  ? { ...c, x: c.x + delta.x, y: c.y + delta.y }
                  : c,
              ),
            },
            "arrows:" + selection.join(),
          );
        } else return;
        e.preventDefault();
        e.stopPropagation();
      }}
      onCopy={copySelection}
      onPaste={(e) => {
        if (!canClipboard(e.target)) return;
        const saved = clipboard.current;
        if (
          saved &&
          saved.plain ===
            e.clipboardData.getData("application/x-inkstone-selection")
        ) {
          e.preventDefault();
          const part = duplicate(
            saved.source,
            saved.source.cards.map((c) => c.id),
            { x: 28, y: 28 },
          );
          const added = part.added;
          clipboard.current = { ...saved, source: added };
          cancel();
          commit({
            ...board,
            cards: [...board.cards, ...added.cards],
            links: [...board.links, ...added.links],
          });
          select(part.ids);
          return;
        }
        const s = e.clipboardData.getData("text/plain");
        if (s.trim()) {
          e.preventDefault();
          add(newCard("text", middle(), s));
        }
      }}
    >
      <div
        className="wb-tools wb-dock"
        role="group"
        aria-label={t("白板工具", "Whiteboard tools")}
      >
        <Tool
          name={t("选择或框选", "Select or marquee")}
          active={mode === "select" && !space}
          run={() => activate("select")}
          hint="V"
        >
          <MousePointer2 />
        </Tool>
        <Tool
          name={t("平移", "Pan")}
          active={mode === "pan" || space}
          run={() => activate(mode === "pan" ? "select" : "pan")}
          hint="H"
        >
          <Hand />
        </Tool>
        <b />
        <Tool
          name={t("便签", "Note")}
          active={mode === "sticky"}
          run={() => insertion("sticky")}
          hint="N"
        >
          <StickyNote />
        </Tool>
        <Tool
          name={t("文字", "Text")}
          active={mode === "label"}
          run={() => insertion("label")}
          hint="T"
        >
          <Type />
        </Tool>
        <Tool
          name={t("图形", "Shapes")}
          active={menu === "shapes" || isShape}
          run={() => {
            cancel();
            setMenu(menu === "shapes" ? undefined : "shapes");
          }}
        >
          <Shapes />
        </Tool>
        <Tool
          name={t("连接线", "Connector")}
          active={mode === "link" || !!origin}
          hint="L"
          run={() => {
            if (picked && !origin) {
              setOrigin(picked.id);
              setMode("select");
              focus();
            } else activate(mode === "link" ? "select" : "link");
          }}
        >
          <Waypoints />
        </Tool>
        <Tool
          name={t("自由绘制", "Draw")}
          active={mode === "draw"}
          hint="P"
          run={() => activate(mode === "draw" ? "select" : "draw")}
        >
          <Pencil />
        </Tool>
        <Tool name={t("分组框", "Frame")} run={addFrame}>
          <Frame />
        </Tool>
        <b />
        <Tool
          name={t("引用资料", "Add from space")}
          run={() => {
            cancel();
            setPicker({});
          }}
        >
          <Paperclip />
        </Tool>
      </div>
      <div className="wb-strip wb-dock">
        <Tool
          name={t("撤销", "Undo")}
          hint="⌘ Z"
          disabled={!history.current.past.length}
          run={() => undo()}
        >
          <Undo2 />
        </Tool>
        <Tool
          name={t("重做", "Redo")}
          hint="⇧ ⌘ Z"
          disabled={!history.current.future.length}
          run={() => undo(true)}
        >
          <Redo2 />
        </Tool>
        <b />
        <Tool
          name={t("模板", "Templates")}
          active={menu === "templates"}
          run={() => {
            cancel();
            setMenu(menu === "templates" ? undefined : "templates");
          }}
          caption
        >
          <LayoutTemplate />
        </Tool>
      </div>
      {menu === "shapes" && (
        <div className="wb-palette wb-dock">
          <ShapePicker choose={insertion} />
        </div>
      )}
      <div className="wb-ai wb-dock">
        <Tool
          name={
            selection.length || edge
              ? t("问选区文字", "Ask about text")+scopeLabel(true)
              : t("问白板文字", "Ask about text")+scopeLabel(true)
          }
          disabled={!askText}
          run={() => {
            setLarge(false);
            ask(false);
          }}
          caption
        >
          <Sparkles />
        </Tool>
        <Tool
          name={t("看图提问", "Ask about image")+scopeLabel(true)}
          disabled={!target.cards.length}
          run={() => ask(true)}
          caption
        >
          <ScanEye />
        </Tool>
        {organize && (
          <Tool
            name={
              selection.length
                ? t("整理选区", "Organize selection")+scopeLabel(false)
                : t("整理白板", "Organize board")+scopeLabel(false)
            }
            disabled={!target.cards.some((c) => c.text.trim() || c.ref)}
            run={() => {
              setLarge(false);
              setOutline(target);
            }}
            caption
          >
            <ListTree />
          </Tool>
        )}
        {onCreate && (
          <Tool
            name={t("用选区创作", "Create from selection")}
            disabled={!selection.length || !askText}
            run={createFromSelection}
          >
            <ImagePlus />
          </Tool>
        )}
        <b />
        <Tool
          name={t("导出 PNG", "Export PNG")}
          disabled={!target.cards.length}
          run={() => ask(true, true)}
        >
          <Download />
        </Tool>
      </div>
      <div
        ref={area}
        className="wb-area"
        tabIndex={0}
        role="region"
        aria-label={t("白板", "Whiteboard")}
        data-mode={space ? "pan" : origin ? "link" : isInsert ? "insert" : mode}
        data-grid={grid || undefined}
        style={{
          backgroundPosition: view.x + "px " + view.y + "px",
          backgroundSize:
            Math.max(9, 20 * v) + "px " + Math.max(9, 20 * v) + "px",
          ...{ "--wb-scale": 1 / v },
        }}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={reset}
        onPointerLeave={() => setPointer(undefined)}
        onDoubleClick={(e) => {
          if (mode === "select" && !space && e.target === e.currentTarget)
            add(makeShape("sticky", place(e.clientX, e.clientY)), true);
        }}
        onContextMenu={(e) => {
          if ((e.target as Element).closest("input,textarea")) return;
          e.preventDefault();
          cancel();
          const id = (e.target as Element).closest<HTMLElement>("[data-card]")
            ?.dataset.card;
          if (id) select(selection.includes(id) ? selection : [id]);
          const at = place(e.clientX, e.clientY);
          setPop({ card: id, at, screen: screen(at) });
        }}
        onDragOver={(e) => {
          if (
            e.dataTransfer.types.some(
              (k) =>
                k === "application/x-inkstone-document" || k === "text/plain",
            )
          )
            e.preventDefault();
        }}
        onDrop={(e) => {
          e.preventDefault();
          const doc = library.get(
            e.dataTransfer.getData("application/x-inkstone-document"),
          );
          const s = e.dataTransfer.getData("text/plain"),
            at = place(e.clientX, e.clientY);
          if (doc) addDoc(doc, "", at);
          else if (s.trim()) add(newCard("text", at, s));
        }}
      >
        <div
          className="wb-plane"
          style={{
            transform:
              "translate(" + view.x + "px," + view.y + "px) scale(" + v + ")",
          }}
        >
          {ordered.filter((c) => c.kind === "frame").map(draw)}
          <svg className="wb-lines" width="1" height="1">
            <defs>
              <marker
                id="wb-arrow"
                viewBox="0 0 10 10"
                markerWidth="6"
                markerHeight="6"
                refX="10"
                refY="5"
                orient="auto-start-reverse"
              >
                <path d="M 0 0 L 10 5 L 0 10 Z" fill="var(--ui-accent)" />
              </marker>
            </defs>
            {paths.map(({ l, path }) => (
              <g key={l.id} data-chosen={l === edge || undefined}>
                <path
                  className="wb-hit"
                  d={path}
                  data-wire={l.id}
                  strokeWidth={14 / v}
                />
                <path
                  className="wb-stroke"
                  d={path}
                  strokeWidth={edge === l ? 2.5 : 1.6}
                  strokeDasharray={l.dashed ? "7 5" : undefined}
                  markerStart={
                    l.arrow === "both" ? "url(#wb-arrow)" : undefined
                  }
                  markerEnd={l.arrow === "none" ? undefined : "url(#wb-arrow)"}
                />
              </g>
            ))}
            {draftLine.length > 0 && (
              <polyline
                points={draftLine.map((p) => p.x + "," + p.y).join(" ")}
              />
            )}
          </svg>
          {paths.map(
            ({ l, middle: m }) =>
              l.text && (
                <button
                  key={l.id}
                  className="wb-edge"
                  style={{ left: m.x, top: m.y }}
                  title={t("编辑关系", "Edit connection")}
                  onClick={() => {
                    reset();
                    select([l.id]);
                    setLabelFocus(true);
                  }}
                >
                  {l.text}
                </button>
              ),
          )}
          {ordered.filter((c) => c.kind !== "frame").map(draw)}
          {selectedPath && !wire && <i className="wb-end wb-bend" data-endpoint="bend" title={t("拖动设置折点，切换线型可重置","Drag to bend. Choose a line type to reset.")} style={{left:selectedPath.middle.x,top:selectedPath.middle.y-(edge?.text ? 18 / v:0)}}/>}
          {selectedPath &&
            !wire &&
            (["from", "to"] as const).map((end) => {
              const p = end === "from" ? selectedPath.start : selectedPath.end;
              return (
                <i
                  className="wb-end"
                  key={end}
                  data-endpoint={end}
                  title={t("拖到其他图形重新连接", "Drag to reconnect")}
                  style={{ left: p.x, top: p.y }}
                />
              );
            })}
          {marquee && (
            <div
              className="wb-box"
              style={{
                left: marquee.x,
                top: marquee.y,
                width: marquee.w,
                height: marquee.h,
              }}
            />
          )}
          {pointer &&
            isInsert &&
            !marquee &&
            (() => {
              const box = makeShape(mode as Shape, pointer);
              return (
                <div
                  className="wb-ghost"
                  data-shape={mode}
                  style={{
                    left: box.x,
                    top: box.y,
                    width: box.w,
                    height: box.h,
                    borderRadius:
                      mode === "ellipse" ? "50%" : mode === "round" ? box.h : 4,
                  }}
                />
              );
            })()}
          <svg className="wb-lines wb-guide" width="1" height="1">
            {guides.map((line, i) => (
              <line
                key={i}
                {...line}
                strokeWidth={1 / v}
                strokeDasharray={4 / v}
              />
            ))}
            {wire && (
              <line
                x1={wire.from.x}
                y1={wire.from.y}
                x2={wire.to.x}
                y2={wire.to.y}
                stroke="var(--ui-accent)"
                strokeWidth={2 / v}
                markerEnd="url(#wb-arrow)"
              />
            )}
          </svg>
        </div>
      </div>
      {menu === "templates" && (
        <Starters
          close={() => {
            setMenu(undefined);
            focus();
          }}
          insert={startTemplate}
        />
      )}
      {!!(selected.length || edge) &&
        !editing &&
        !pop &&
        !moving &&
        !menu &&
        mode === "select" &&
        !space && (
          <SelectionTools
            key={selection.join(",")}
            selected={selected}
            candidates={edge?scene.cards:[]}
            edge={edge}
            bounds={contextRect}
            obstacles={scene.cards
              .filter((c) => c.kind !== "frame")
              .map((c) => ({ ...screen(c), w: c.w * v, h: c.h * v }))}
            viewport={viewport}
            patchCard={updateCards}
            patchEdge={updateLink}
            link={() => {
              if (picked) {
                setOrigin(picked.id);
                focus();
              }
            }}
            layer={changeLayer}
            duplicate={copyGroup}
            remove={removeSelection}
            dismiss={cancel}
            layout={(action) => commit(arrange(board, selection, action))}
            frame={addFrame}
            edit={() => picked && edit(picked)}
            origin={!!origin}
            finish={() => (history.current.group = undefined)}
            autoFocus={labelFocus}
          />
        )}
      {pop && (
        <div
          className="wb-pop wb-dock"
          style={popAt}
          onClick={() => setPop(undefined)}
        >
          {pop.card ? (
            <>
              <Tool name={t("复制一份", "Duplicate")} run={copyGroup} caption>
                <CopyPlus />
              </Tool>
              <Tool
                name={t("置于顶层", "Bring to front")}
                run={() => changeLayer(true)}
                caption
              >
                <BringToFront />
              </Tool>
              <Tool
                name={t("置于底层", "Send to back")}
                run={() => changeLayer(false)}
                caption
              >
                <SendToBack />
              </Tool>
              <Tool name={t("删除", "Delete")} run={removeSelection} caption>
                <Trash2 />
              </Tool>
            </>
          ) : (
            <>
              <Tool
                name={t("添加便签", "New note")}
                run={() => add(makeShape("sticky", pop.at), true)}
                caption
              >
                <StickyNote />
              </Tool>
              <Tool
                name={t("添加文字", "Add text")}
                run={() => add(makeShape("label", pop.at), true)}
                caption
              >
                <Type />
              </Tool>
              <Tool
                name={t("插入资料", "Insert source")}
                run={() => setPicker({ at: pop.at })}
                caption
              >
                <Paperclip />
              </Tool>
              <Tool
                name={t("全选", "Select all")}
                run={() => select(board.cards.map((c) => c.id))}
                caption
              >
                <Expand />
              </Tool>
            </>
          )}
        </div>
      )}
      <div className="wb-zoom wb-dock">
        <Tool
          name={t("小地图", "Minimap")}
          active={map}
          run={() => setMap(!map)}
        >
          <MapIcon />
        </Tool>
        <Tool
          name={t("显示网格", "Show grid")}
          active={grid}
          run={() => setGrid(!grid)}
        >
          <Grid3X3 />
        </Tool>
        <b />
        <Tool name={t("缩小", "Zoom out")} run={() => zoomBy(0.8)}>
          <Minus />
        </Tool>
        <button
          type="button"
          title={t("原始大小", "Actual size")}
          onClick={() => zoomBy(1 / v)}
        >
          {Math.round(v * 100)}%
        </button>
        <Tool name={t("放大", "Zoom in")} run={() => zoomBy(1.25)}>
          <Plus />
        </Tool>
        <Tool name={t("适应画面", "Fit board")} hint="⇧ 1" run={() => fit()}>
          <Maximize />
        </Tool>
        <Tool
          name={
            large ? t("退出专注", "Exit focus") : t("专注模式", "Focus mode")
          }
          run={focusBoard}
        >
          <>{large ? <Shrink /> : <Expand />}</>
        </Tool>
      </div>
      {map && (
        <svg
          className="wb-map"
          viewBox={[mini.x, mini.y, mini.w, mini.h].join(" ")}
          onPointerDown={(e) => {
            const svg = e.currentTarget,
              p = svg.createSVGPoint();
            p.x = e.clientX;
            p.y = e.clientY;
            const mat = svg.getScreenCTM();
            if (!mat) return;
            const point = p.matrixTransform(mat.inverse());
            setView({
              ...view,
              x: viewport.w / 2 - point.x * v,
              y: viewport.h / 2 - point.y * v,
            });
          }}
        >
          {scene.cards.map((c) => (
            <rect
              key={c.id}
              x={c.x}
              y={c.y}
              width={c.w}
              height={c.h}
              fill="var(--ui-muted)"
              opacity={c.kind === "frame" ? 0.15 : 0.55}
            />
          ))}
          <rect
            x={-view.x / v}
            y={-view.y / v}
            width={viewport.w / v}
            height={viewport.h / v}
            stroke="var(--ui-accent)"
            strokeWidth={2}
            vectorEffect="non-scaling-stroke"
            fill="var(--ui-accent)"
            fillOpacity=".08"
          />
        </svg>
      )}
      <div className="wb-status">
        <Tool
          name={t("白板快捷键", "Board shortcuts")}
          active={menu === "help"}
          run={() => {
            reset();
            setMenu(menu === "help" ? undefined : "help");
          }}
        >
          <Keyboard />
        </Tool>
        <span>
          {isInsert ? t("按 Enter 在画面中心放置，或在白板点击放置。","Press Enter to place at the center, or click on the board.") : tail.trim() ? (
            <button onClick={onSource}>
              {t("查看附加原文", "Additional text")}
            </button>
          ) : editingCard ? (
            t("⌘ Enter 完成", "⌘ Enter to finish")
          ) : isInsert ? (
            t("单击放置 · 拖动定大小", "Click or drag to place")
          ) : mode === "link" ? (
            t("从一个图形拖到另一个", "Drag between shapes")
          ) : selection.length ? (
            t(
              "选中 " + selection.length + " 项",
              selection.length + " selected",
            )
          ) : (
            t(board.cards.length + " 项", board.cards.length + " items")
          )}
        </span>
      </div>
      {menu === "help" && (
        <div className="wb-help wb-dock">
          {shortcutList.map(([k, x]) => (
            <div key={k}>
              {k}
              <kbd>{x}</kbd>
            </div>
          ))}
        </div>
      )}
      {outline && organize && (
        <BoardOutline
          board={outline}
          actions={organize}
          docs={docs}
          close={() => setOutline(undefined)}
        />
      )}
      {picker && (
        <PickCard
          docs={docs}
          preset={picker.doc}
          close={() => setPicker(undefined)}
          insert={(d, s) => addDoc(d, s, picker.at)}
        />
      )}
      {vision && (
        <Vision
          image={vision.image}
          excerpt={vision.text}
          count={vision.cards.length}
          selected={vision.selected}
          connections={vision.links}
          settings={settings}
          close={() => setVision(undefined)}
          onDraft={(prompt) => {
            setVision(undefined);
            onAsk(prompt);
          }}
          insert={(text) => {
            const rect = bounds(vision.cards);
            const card: Card = {
              ...newCard("text", middle(), text),
              paint: "mint",
              w: 300,
              h: 212,
              x: rect.x + rect.w + 36,
              y: rect.y,
            };
            // Keep the answer beside the reviewed cards, without covering other notes.
            for (const other of [...board.cards].sort((a, b) => a.y - b.y)) {
              if (
                other.kind !== "frame" &&
                other.x < card.x + card.w + 12 &&
                other.x + other.w + 12 > card.x &&
                other.y < card.y + card.h + 12 &&
                other.y + other.h + 12 > card.y
              )
                card.y = other.y + other.h + 24;
            }
            setVision(undefined);
            add(card);
            fit([...vision.cards, card]);
          }}
        />
      )}
    </div>
  );
}
