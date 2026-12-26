import {
  useState,
  type ReactNode,
  type CSSProperties,
  useLayoutEffect,
  useRef,
} from "react";
import {
  type Card,
  type Side,
  type Shape,
  type Link,
  type Paint,
  paints,
  type Rect,
} from "./board";
import { type Arrange, cardStyle, shapeOf } from "./geometry";
import { shapeNames } from "./drawing";
import { tint } from "./snapshot";
import { translate as t } from "../i18n";
import { isImeEvent } from "../platform/ime";
import {
  LockKeyhole, LockKeyholeOpen, FoldVertical, UnfoldVertical,
  StickyNote,
  Square,
  Circle,
  Diamond,
  RectangleHorizontal,
  Type,
  ArrowUpRight,
  BetweenHorizontalEnd,
  AlignLeft,
  AlignCenter,
  AlignRight,
  AlignStartHorizontal,
  AlignCenterHorizontal,
  AlignEndHorizontal,
  AlignStartVertical,
  AlignCenterVertical,
  AlignEndVertical,
  BetweenVerticalEnd,
  Bold,
  Layers,
  BringToFront,
  SendToBack,
  X,
  Trash2,
  CopyPlus,
  Frame,
  MoveRight,
  MoveHorizontal,
  Minus,
  PenLine,
  CornerDownRight,
  Spline,
  ArrowLeftRight,
  SlidersHorizontal,
  ChevronDown,
  Blend,
} from "lucide-react";

export function Tool({
  name,
  run,
  active,
  disabled,
  children,
  caption = false,
  hint,
  menu = false,
}: {
  name: string;
  run: () => void;
  active?: boolean;
  disabled?: boolean;
  children: ReactNode;
  caption?: boolean;
  hint?: string;
  menu?: boolean;
}) {
  return (
    <button
      type="button"
      title={hint ? name + "  " + hint : name}
      aria-label={name}
      aria-pressed={menu ? undefined : active}
      aria-expanded={menu ? !!active : undefined}
      onPointerDown={(e) => {
        // WebKit does not focus a clicked button. Keep a flyout open while
        // moving from a text input to a button in the same selection bar.
        if (e.button === 0 && e.currentTarget.closest(".wb-context"))
          e.currentTarget.focus({ preventScroll: true });
      }}
      onClick={run}
      disabled={disabled}
    >
      {children}
      {caption && <span>{name}</span>}
    </button>
  );
}
const palette: Record<Paint, () => string> = {
  paper: () => t("纸白", "Paper"),
  mint: () => t("薄荷", "Mint"),
  sun: () => t("暖黄", "Yellow"),
  sky: () => t("浅蓝", "Blue"),
  rose: () => t("粉红", "Rose"),
};
export const shapeIcons = {
  rect: Square,
  round: RectangleHorizontal,
  diamond: Diamond,
  ellipse: Circle,
  label: Type,
  sticky: StickyNote,
};
export function Shapes({
  choose,
  current,
  convert = false,
}: {
  choose: (s: Shape) => void;
  current?: Shape;
  convert?: boolean;
}) {
  return (
    <div className="wb-shape-grid">
      {(
        ["rect", "round", "ellipse", "diamond", "label", "sticky"] as const
      ).map((key) => {
        const Icon = shapeIcons[key],
          name = t(shapeNames[key][0], shapeNames[key][1]);
        return (
          <Tool
            key={key}
            name={(convert ? t("改为", "Change to ") : "") + name}
            run={() => choose(key)}
            active={key === current}
          >
            <Icon />
            <span>{name}</span>
          </Tool>
        );
      })}
    </div>
  );
}

export const sideLabels = (side: Side) =>
  ({
    top: t("向上连接", "Connect up"),
    right: t("向右连接", "Connect right"),
    bottom: t("向下连接", "Connect down"),
    left: t("向左连接", "Connect left"),
  })[side];

type Flyout = "type" | "format" | "align" | "layers" | "arrow";
export function SelectionTools({
  selected,
  candidates=[],
  edge,
  bounds,
  obstacles,
  viewport,
  patchCard,
  patchEdge,
  link,
  layer,
  duplicate,
  remove,
  dismiss,
  layout,
  frame,
  edit,
  origin,
  finish,
  autoFocus,
}: {
  selected: Card[];
  candidates?:Card[];
  edge?: Link;
  bounds: Rect;
  obstacles: Rect[];
  viewport: { w: number; h: number };
  patchCard: (patch: Partial<Card>) => void;
  patchEdge: (patch: Partial<Link>) => void;
  link: () => void;
  layer: (front: boolean) => void;
  duplicate: () => void;
  remove: () => void;
  dismiss: () => void;
  layout: (mode: Arrange) => void;
  frame: () => void;
  edit: () => void;
  origin: boolean;
  finish: () => void;
  autoFocus?: boolean;
}) {
  const el = useRef<HTMLDivElement>(null);
  const [length, setLength] = useState(396);
  const [panel, show] = useState<Flyout>();
  useLayoutEffect(() => {
    if (!el.current) return;
    const o = new ResizeObserver(() =>
      setLength(el.current?.offsetWidth ?? 396),
    );
    o.observe(el.current);
    return () => o.disconnect();
  }, []);
  const multi = selected.length > 1,
    single = selected[0];
  const shape = single && shapeOf(single);
  const ShapeIcon = shape ? shapeIcons[shape] : Square;
  const { w, h } = viewport;
  // Keep the dock clear of connector handles, neighbouring cards and the
  // tool rail. Prefer the nearer placement if both sides are available.
  const left = Math.max(
    w >= length + 72 ? 64 : 6,
    Math.min(w - length - 6, bounds.x + bounds.w / 2 - length / 2),
  );
  const positions = [bounds.y - 76, bounds.y + bounds.h + 35, 61, h - 106];
  const score = (y: number, index: number) => {
    if (y < 56 || y + 40 > h - 58) return Infinity;
    let cost = index < 2 ? index : 8;
    for (const card of obstacles) {
      if (
        card.x < left + length &&
        card.x + card.w > left &&
        card.y < y + 46 &&
        card.y + card.h > y - 6
      )
        cost += 10;
    }
    if (bounds.y < y + 40 && bounds.y + bounds.h > y) cost += 50;
    return cost;
  };
  const top = positions.reduce(
    (best, y, i) => {
      const cost = score(y, i);
      return cost < best.cost ? { cost, y } : best;
    },
    { cost: Infinity, y: Math.max(6, Math.min(61, h - 50)) },
  ).y;
  const canFormat = selected.some((c) => c.kind !== "ink");
  const toggle = (p: Flyout) => show(panel === p ? undefined : p);
  const multiLabel = (mode: Arrange) =>
    ({
      left: t("左对齐", "Align left"),
      center: t("水平居中", "Center horizontally"),
      right: t("右对齐", "Align right"),
      top: t("顶端对齐", "Align top"),
      middle: t("垂直居中", "Center vertically"),
      bottom: t("底部对齐", "Align bottom"),
      distributeX: t("水平分布", "Distribute horizontally"),
      distributeY: t("垂直分布", "Distribute vertically"),
    })[mode];
  const modes = {
    left: AlignStartVertical,
    center: AlignCenterVertical,
    right: AlignEndVertical,
    distributeX: BetweenHorizontalEnd,
    top: AlignStartHorizontal,
    middle: AlignCenterHorizontal,
    bottom: AlignEndHorizontal,
    distributeY: BetweenVerticalEnd,
  };
  const colors = (
    <div className="wb-paints">
      {paints.map((p) => (
        <Tool
          key={p}
          name={palette[p]()}
          active={selected.every((c) => c.paint === p)}
          run={() => patchCard({ paint: p })}
        >
          <i style={{ background: tint[p] }} />
        </Tool>
      ))}
    </div>
  );
  const pos: CSSProperties = { left, top };
  const style = single && cardStyle(single);
  return (
    <div
      ref={el}
      role="group"
      aria-label={t("选择操作", "Selection actions")}
      style={pos}
      className="wb-context wb-dock"
      onKeyDown={(e) => {
        if (e.key === "Escape" && !isImeEvent(e.nativeEvent)) {
          e.stopPropagation();
          if (panel) show(undefined);
          else dismiss();
        }
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) show(undefined);
      }}
    >
      <div className="wb-context-row">
        {origin ? (
          <span>
            {t(
              "点击目标图形，或点空白处延伸",
              "Click a target or extend onto empty space",
            )}
          </span>
        ) : edge ? (
          <>
            <input
              autoFocus={autoFocus}
              value={edge.text}
              onChange={(e) => patchEdge({ text: e.target.value })}
              onBlur={finish}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !isImeEvent(e.nativeEvent))
                  e.currentTarget.blur();
              }}
              aria-label={t("连线说明", "Connection label")}
              placeholder={t("添加说明", "Add label")}
            />
            <b />
            {(
              [
                ["straight", t("直线", "Straight"), Minus],
                ["elbow", t("折线", "Elbow"), CornerDownRight],
                ["curve", t("曲线", "Curve"), Spline],
              ] as const
            ).map(([route, name, Icon]) => (
              <Tool
                key={route}
                name={name}
                active={!edge.bend && (edge.route ?? "straight") === route}
                run={() => patchEdge({ route, bend:undefined })}
              >
                <Icon />
              </Tool>
            ))}
            <Tool
              name={t("箭头与线型", "Arrow and stroke")}
              run={() => toggle("arrow")}
              menu
              active={panel === "arrow"}
            >
              <SlidersHorizontal />
            </Tool>
          </>
        ) : (
          <>
            {!multi && single.kind!=="ink"&&<Tool name={single.locked?t("解锁位置","Unlock position"):t("锁定位置","Lock position")} active={single.locked} run={()=>patchCard({locked:!single.locked})}>{single.locked?<LockKeyhole/>:<LockKeyholeOpen/>}</Tool>}
            {!multi && single.kind==="frame"&&<Tool name={single.collapsed?t("展开分组","Expand frame"):t("折叠分组","Collapse frame")} active={single.collapsed} run={()=>patchCard({collapsed:!single.collapsed})}>{single.collapsed?<UnfoldVertical/>:<FoldVertical/>}</Tool>}
            {multi ? (
              <>
                <span className="wb-count">{selected.length}</span>
                <Tool
                  name={t("对齐与分布", "Align and distribute")}
                  run={() => toggle("align")}
                  menu
                  active={panel === "align"}
                >
                  <AlignStartVertical />
                  <ChevronDown size={10} />
                </Tool>
                <Tool name={t("将选区放入框中", "Frame selection")} run={frame}>
                  <Frame />
                </Tool>
              </>
            ) : (
              <>
                {single?.kind === "text" && (
                  <Tool
                    name={t("更换形状", "Change shape")}
                    menu
                    active={panel === "type"}
                    run={() => toggle("type")}
                  >
                    <ShapeIcon />
                    <ChevronDown />
                  </Tool>
                )}
                {single?.kind !== "ink" && (
                  <Tool name={t("编辑", "Edit")} run={edit} hint="Enter">
                    <PenLine />
                  </Tool>
                )}
                {single?.kind !== "ink" && single?.kind !== "frame" && (
                  <Tool name={t("连线", "Connect")} hint="L" run={link}>
                    <ArrowUpRight />
                  </Tool>
                )}
              </>
            )}
            {canFormat && (
              <>
                <b />
                {shape !== "label" && colors}
                <Tool
                  name={t("文字与边框", "Text and border")}
                  menu
                  active={panel === "format"}
                  run={() => toggle("format")}
                >
                  <Type />
                </Tool>
              </>
            )}
            <Tool
              name={t("图层", "Layers")}
              menu
              active={panel === "layers"}
              run={() => toggle("layers")}
            >
              <Layers />
            </Tool>
            <b />
            <Tool name={t("复制一份", "Duplicate")} hint="⌘ D" run={duplicate}>
              <CopyPlus />
            </Tool>
          </>
        )}
        {!origin && (
          <Tool name={t("删除", "Delete")} run={remove}>
            <Trash2 />
          </Tool>
        )}
        <Tool name={t("取消选择", "Deselect")} run={dismiss} hint="Esc">
          <X />
        </Tool>
      </div>
      {panel && (
        <div
          className={"wb-fly wb-dock fly-" + panel}
          data-up={top > h / 2 || undefined}
        >
          {panel === "layers" && (
            <>
              <Tool
                name={t("置于顶层", "Bring to front")}
                run={() => {
                  layer(true);
                  show(undefined);
                }}
                caption
              >
                <BringToFront />
              </Tool>
              <Tool
                name={t("置于底层", "Send to back")}
                run={() => {
                  layer(false);
                  show(undefined);
                }}
                caption
              >
                <SendToBack />
              </Tool>
            </>
          )}
          {panel === "type" && (
            <Shapes
              convert
              current={shape}
              choose={(s) => {
                patchCard({ shape: s, oval: undefined });
                show(undefined);
              }}
            />
          )}
          {panel === "align" && (
            <div className="wb-order">
              {(Object.keys(modes) as Arrange[]).map((key) => {
                const Icon = modes[key];
                return (
                  <Tool
                    key={key}
                    name={multiLabel(key)}
                    disabled={
                      key.startsWith("distribute") && selected.length < 3
                    }
                    run={() => layout(key)}
                  >
                    <Icon />
                  </Tool>
                );
              })}
            </div>
          )}
          {panel === "arrow" && edge && (
            <>
              {(["from","to"] as const).map(end=><label key={end} className="wb-connection-end">
                {end==="from"?t("起点","Start"):t("终点","End")}
                <select value={edge[end]} onChange={e=>{
                  const id=e.target.value;
                  if(id===edge[end==="from"?"to":"from"])return;
                  patchEdge(end==="from"?{from:id,fromSide:undefined,bend:undefined}:{to:id,toSide:undefined,bend:undefined});
                }}>
                  {candidates.filter(c=>c.kind!=="ink" || c.id===edge[end]).map((c,i)=>
                    <option key={c.id} value={c.id} disabled={c.id===edge[end==="from"?"to":"from"]}>{i+1} · {(c.ref?.name||c.text||t("无标题卡片","Untitled")).slice(0,45)}</option>)}
                </select>
              </label>)}
              <button type="button" disabled={!edge.bend} onClick={()=>patchEdge({bend:undefined})}>{t("复位折点","Reset bend")}</button>
              {(
                [
                  ["end", t("单向箭头", "One end"), MoveRight],
                  ["both", t("双向箭头", "Both ends"), MoveHorizontal],
                  ["none", t("无箭头", "No arrows"), Minus],
                ] as const
              ).map(([arrow, name, Icon]) => (
                <Tool
                  key={arrow}
                  name={name}
                  active={(edge.arrow ?? "end") === arrow}
                  run={() => patchEdge({ arrow })}
                  caption
                >
                  <Icon />
                </Tool>
              ))}
              <Tool
                name={t("反向", "Reverse")}
                run={() =>
                  patchEdge({
                    from: edge.to,
                    to: edge.from,
                    fromSide: edge.toSide,
                    toSide: edge.fromSide,
                  })
                }
                caption
              >
                <ArrowLeftRight />
              </Tool>
              <Tool
                name={t("虚线", "Dashed")}
                run={() => patchEdge({ dashed: !edge.dashed })}
                active={!!edge.dashed}
                caption
              >
                <i className="wb-dash" />
              </Tool>
            </>
          )}
          {panel === "format" && style && (
            <>
              <div className="wb-inline">
                <select
                  aria-label={t("字号", "Font size")}
                  value={style.size}
                  onChange={(e) =>
                    patchCard({ fontSize: Number(e.target.value) })
                  }
                >
                  {[
                    ...new Set([
                      12,
                      14,
                      16,
                      18,
                      20,
                      24,
                      28,
                      32,
                      36,
                      48,
                      style.size,
                    ]),
                  ]
                    .sort((a, b) => a - b)
                    .map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                </select>
                <Tool
                  name={t("加粗", "Bold")}
                  active={style.weight === 600}
                  run={() => patchCard({ bold: style.weight !== 600 })}
                >
                  <Bold />
                </Tool>
                {(
                  [
                    ["left", AlignLeft, t("文字居左", "Align text left")],
                    ["center", AlignCenter, t("文字居中", "Center text")],
                    ["right", AlignRight, t("文字居右", "Align text right")],
                  ] as const
                ).map(([align, Icon, name]) => (
                  <Tool
                    key={align}
                    name={name}
                    run={() => patchCard({ align })}
                    active={align === style.align}
                  >
                    <Icon />
                  </Tool>
                ))}
              </div>
              {shape !== "label" && (
                <div className="wb-inline">
                  {(["solid", "dash", "none"] as const).map((border, i) => (
                    <Tool
                      key={border}
                      name={
                        [
                          t("实线框", "Solid"),
                          t("虚线框", "Dashed"),
                          t("无边框", "None"),
                        ][i]
                      }
                      active={
                        border ===
                        (single.border ??
                          (single.kind === "frame" ? "dash" : "solid"))
                      }
                      run={() => patchCard({ border })}
                      caption
                    >
                      <Blend />
                    </Tool>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
