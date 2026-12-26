import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  CheckCircle2,
  ArrowDownToLine,
  ArrowUpFromLine,
  FileSearch,
  BookOpen,
  Network,
  Table2,
  ListChecks,
  ShieldCheck,
} from "lucide-react";
import { translate, useLocale } from "../i18n";
import { transferCopy } from "./transferCopy";
import "./transfer.css";

const kinds = ["properties", "graph", "wiki", "decisions"] as const;
const icons = {
  properties: Table2,
  graph: Network,
  wiki: BookOpen,
  decisions: ListChecks,
};
type Kind = (typeof kinds)[number];
type Item = {
  ready: number;
  same: number;
  conflicts: number;
  missing: number;
  examples: string[];
};
type Result = {
  token: string;
  report: Record<Kind, Item> & {
    sources: number;
    matched: number;
    unmatched: string[];
  };
};
type Action = "inspect" | "export" | "preview" | "apply";

export default function KnowledgeTransfer({ project }: { project: string }) {
  const t = transferCopy(useLocale().language);
  const [incoming, setIncoming] = useState(false);
  const defaults = {properties:true,graph:true,wiki:true,decisions:false};
  const [outgoing,setOutgoing] = useState<Record<Kind,boolean>>(defaults);
  const [importing,setImporting] = useState<Record<Kind,boolean>>(defaults);
  const selection = incoming ? importing : outgoing;
  const select = incoming ? setImporting : setOutgoing;
  const [result, show] = useState<Result>();
  const [done, finish] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, fail] = useState<"failed" | "changed" | "limit" | "locked">();
  const active = kinds.filter((k) => selection[k]);
  const report = result?.report;
  const ready = report ? active.reduce((n, k) => n + report[k].ready, 0) : 0;
  const reset = () => {
    fail(undefined);
    show(undefined);
    finish(false);
  };
  async function run(action: Action) {
    if (busy || !active.length) return;
    setBusy(true);
    const confirm = action === "apply" || action === "export";
    fail(undefined);
    try {
      const response = await invoke<Result | null>("knowledge_transfer", {
        request: {
          project,
          action,
          selection,
          token: confirm ? result?.token : "",
        },
      });
      if (response) {
        show(response);
        finish(confirm);
      }
    } catch (error) {
      if (typeof error === "string" && error.startsWith("BUSY:")) {
        // The writer gate rejected the attempt before consuming the ticket.
        fail("locked");
      } else {
        reset();
        fail(error === "changed" || error === "limit" ? error : "failed");
      }
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="sm-stack kt-panel" aria-busy={busy} data-rules-busy={busy}>
      <div className="sm-between">
        <h3>{t("title")}</h3>
        <div className="sm-sub">
          {[false, true].map((mode) => (
            <button
              key={String(mode)}
              type="button"
              disabled={busy}
              aria-pressed={mode === incoming}
              onClick={() => {
                if (mode !== incoming) {
                  setIncoming(mode);
                  reset();
                }
              }}
            >
              {mode ? (
                <ArrowDownToLine size={16} />
              ) : (
                <ArrowUpFromLine size={16} />
              )}
              {t(mode ? "into" : "out")}
            </button>
          ))}
        </div>
      </div>
      {(incoming || !report) && <p>{t("guide")}</p>}
      <div role="group" aria-label={t("choose")} className="kt-grid">
        {kinds.map((kind) => {
          const Icon = icons[kind];
          const stats = report?.[kind];
          return (
            <label key={kind} className="kt-kind" data-active={selection[kind]}>
              <span>
                <Icon size={16} />
                {t(kind)}
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={selection[kind]}
                  onChange={() => {
                    reset();
                    select({ ...selection, [kind]: !selection[kind] });
                  }}
                />
              </span>
              {stats && selection[kind] && (
                <small>
                  <b>
                    {stats.ready} {t(done && incoming ? "done" : "ready")}
                  </b>
                  {(["same", "conflicts", "missing"] as const).map((key) =>
                    stats[key] > 0 ? (
                      <span key={key}>
                        {stats[key]} {t(key)}
                      </span>
                    ) : null,
                  )}
                </small>
              )}
            </label>
          );
        })}
      </div>
      <div className="kt-hint">
        <ShieldCheck size={17} />
        <p>{t(incoming ? "rules" : "protect")}</p>
      </div>
      {report && !busy && !done && <div>
        {translate("本次预演 15 分钟内有效。切换模式或修改范围后请重新预演。","Valid for 15 minutes. Preview again after changing mode or scope.")}
        {!incoming && <div>
          <strong>{translate("决定 ","Decisions ")}{selection.decisions?report.decisions.ready:0} · {translate("涉及来源 ","Sources ")}{report.sources}</strong>
          <p>{translate("含原文摘录，摘录数量未单独统计。原始文件请另行备份。","May contain excerpts. Individual excerpts are not counted. Back up originals separately.")}</p>
          <p>{translate("未携带 ","Excluded ")}{kinds.filter(k=>!selection[k]).map<string>(k=>t(k)).concat(translate("原件、记忆、密钥和持续授权","Originals, memories, keys and ongoing permissions")).join(" · ")}</p>
        </div>}
      </div>}
      <div role="status" className="kt-status">
        {busy
          ? t("busy")
          : report && (
              <>
                {done && (
                  <strong>
                    <CheckCircle2 size={16} />
                    {t(incoming ? "done" : "saved")}
                  </strong>
                )}
                <span>
                  {t("sources")}{" "}
                  <b>
                    {report.matched} / {report.sources}
                  </b>
                </span>
                {!ready && <strong>{t("empty")}</strong>}
              </>
            )}
      </div>
      {report &&
        !busy &&
        (report.unmatched.length > 0 ||
          active.some((k) => report[k].examples.length > 0)) && (
          <details className="kt-skips" open>
            <summary>{translate("查看跳过的资料和冲突示例","Inspect skipped sources and conflict examples")}</summary>
            {report.unmatched.length > 0 && (
              <p>
                <b>{t("missing")}</b> · {report.unmatched.join(" · ")}
              </p>
            )}
            {active.map(
              (k) =>
                report[k].examples.length > 0 && (
                  <p key={k}>
                    <b>
                      {t("conflicts")} · {t(k)}
                    </b>{" "}
                    · {report[k].examples.join(" · ")}
                  </p>
                ),
            )}
          </details>
        )}
      {failure && (
        <p className="sm-warning" role="alert">
          {t(failure)}
        </p>
      )}
      <div className="sm-row">
        <button
          type="button"
          className={result && !done && ready ? "sm-btn" : "sm-btn sm-primary"}
          disabled={busy || !active.length}
          onClick={() => run(incoming ? "preview" : "inspect")}
        >
          <FileSearch size={16} />
          {t(incoming ? "preview" : "inspect")}
        </button>
        {result && !done && ready > 0 && (
          <button
            type="button"
            className="sm-btn sm-primary"
            disabled={busy}
            onClick={() => run(incoming ? "apply" : "export")}
          >
            {incoming ? (
              <ArrowDownToLine size={16} />
            ) : (
              <ArrowUpFromLine size={16} />
            )}
            {t(incoming ? "apply" : "export")}
          </button>
        )}
      </div>
    </section>
  );
}
