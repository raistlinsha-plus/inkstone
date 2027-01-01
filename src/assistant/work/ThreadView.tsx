import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ArrowDown, HardDrive, X } from "lucide-react";
import { translate as t } from "../../i18n";
import type { Run, WorkEvidence } from "./api";
import { EvidenceDialog } from "./WorkEvidence";
import type { Sources } from "./WorkComposer";

export function ThreadView({
  children,
  id,
  positions,
  last,
}: {
  children: ReactNode;
  id: string;
  positions: Map<string, number>;
  last?: Run;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const [behind, setBehind] = useState(false);
  function latest() {
    const el = viewport.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
      following.current = true;
      setBehind(false);
    }
  }
  useLayoutEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const previous = positions.get(id);
    const sync = () => {
      const near = el.scrollHeight - el.scrollTop - el.clientHeight <= 40;
      following.current = near;
      setBehind(!near);
      positions.set(id, near ? Infinity : el.scrollTop);
    };
    if (previous != null && Number.isFinite(previous)) el.scrollTop = previous;
    else latest();
    sync();
    el.addEventListener("scroll", sync, { passive: true });
    const observer =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(() => {
            if (following.current) latest();
            else sync();
          });
    observer?.observe(el);
    if (el.firstElementChild) observer?.observe(el.firstElementChild);
    return () => {
      el.removeEventListener("scroll", sync);
      observer?.disconnect();
    };
  }, [id, positions]);
  useLayoutEffect(() => {
    // A queued turn or a restored thread must not take the reader away from an earlier receipt.
    if (following.current) latest();
  }, [last]);
  return (
    <div className="work-timeline">
      <div className="work-scroll" ref={viewport}>
        <div className="work-page">{children}</div>
      </div>
      {behind && (
        <button
          className="work-latest"
          onClick={latest}
          aria-label={t("回到最新", "Jump to latest")}
        >
          <ArrowDown size={16} />
        </button>
      )}
    </div>
  );
}
export function StorageMeter({ data }: { data: NonNullable<Run["storage"]> }) {
  const { used, free, total, scope, sampledAt } = data;
  if (!(total > 0 && free >= 0 && used >= 0 && free <= total && used <= total))
    return null;
  const percent = (used / total) * 100;
  const format = (n: number) =>
    (n / 1e9).toLocaleString(undefined, { maximumFractionDigits: 1 }) + " GB";
  const available = t("可用 ", "Available ") + format(free);
  const taken = t("已用 ", "Used ") + format(used);
  return (
    <figure className="work-disk">
      <figcaption>
        <HardDrive size={15} />
        <span>
          {scope === "启动磁盘共享 APFS 容器"
            ? t(scope, "Startup disk · shared APFS container")
            : scope === "根分区（按用户可用空间计算）"
              ? t(scope, "Root partition")
              : scope}
        </span>
        <time title={new Date(sampledAt).toLocaleString()}>
          {new Date(sampledAt).toLocaleTimeString(undefined, {
            hour: "2-digit",
            minute: "2-digit",
          })}
        </time>
      </figcaption>
      <div
        className="work-disk-track"
        role="img"
        aria-label={taken + " · " + available}
      >
        <div style={{ width: percent + "%" }} />
      </div>
      <div className="work-disk-values">
        <span>{taken}</span>
        <strong>{available}</strong>
      </div>
    </figure>
  );
}
export function EvidencePane({
  evidence,
  selected,
  choose,
  close,
  workspace,
}: {
  evidence: WorkEvidence[];
  selected: WorkEvidence;
  choose: (n: number) => void;
  close: () => void;
  workspace?: Sources;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const before = document.activeElement;
    closeRef.current?.focus();
    return () => {
      if (before instanceof HTMLElement && before.isConnected)
        before.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.querySelector(".modal-backdrop"))
        close();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [close]);
  return (
    <aside className="work-inspector" aria-label={t("查看依据", "Sources")}>
      <header>
        <strong>
          {t("查看依据", "Sources")} · {evidence.length}
        </strong>
        <button
          ref={closeRef}
          aria-label={t("关闭依据", "Close sources")}
          onClick={close}
        >
          <X size={16} />
        </button>
      </header>
      {evidence.length > 1 && (
        <select
          aria-label={t("切换来源", "Choose source")}
          value={selected.id}
          onChange={(e) => choose(Number(e.target.value))}
        >
          {evidence.map((s) => (
            <option key={s.id} value={s.id}>
              [{s.id}] {s.label}
            </option>
          ))}
        </select>
      )}
      <div key={selected.id} className="work-inspector-body">
        <strong>
          [{selected.id}] {selected.label}
        </strong>
        <EvidenceDialog
          inline
          source={selected}
          workspace={workspace}
          close={close}
        />
      </div>
    </aside>
  );
}
