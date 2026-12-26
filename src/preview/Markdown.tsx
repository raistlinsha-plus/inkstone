import {Card} from "../assistant/AnswerVisuals";
import {answerVisuals} from "../assistant/answerVisual";
import { lazy, Suspense } from "react";
import { formulaParts } from "../content/formulas";
import { boardCardId } from "../board/outline";
import { msg, translate as t } from "../i18n";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { FilePenLine } from "lucide-react";
import CopyTextButton from "../CopyTextButton";
import {
  codeBlocks,
  parseMarkdown,
  textOf,
  type MarkdownNode,
} from "../content/blocks";
import { isHtmlComment } from "../content/htmlComments";
import { replaceRange } from "../session";
import { scanTrackedTasks, taskAnnotation, trackSourceSelection } from "../content/tasks";
import { taskDetails, taskToggleLabel } from "../content/taskPresentation";
import "./taskRows.css";
import { isSafeBreak } from "../rich/markdown";
import { blockTypes } from "../rich/blocks";
import type { SearchResult } from "../types";
import ContentBlock from "./ContentBlock";
import "./content.css";
import { decodeLocalImageUrl } from "../content/urls";
import {
  parseAnswerSourceUrl,
  usesAnswerSourceProtocol,
  type AnswerSourceLink,
} from "../content/answerSourceLink";
import { contentBlockIdentities } from "./blockIdentity";

const FormulaBlock = lazy(() => import("./FormulaBlock"));

type ReadNode = MarkdownNode & {
  start?: number | null;
  align?: ("left" | "right" | "center" | null)[];
  identifier?: string;
  label?: string;
  title?: string;
  checked?: boolean;
};
export { decodeLocalImageUrl as safeImageUrl } from "../content/urls";
function LocalImage({
  url,
  alt,
  path,
  readOnly,
  offset,
}: {
  offset: number;
  url: string;
  alt: string;
  path: string;
  readOnly: boolean;
}) {
  const [src, setSrc] = useState("");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let disposed = false;
    setSrc("");
    setFailed(false);
    // Model answers cannot request arbitrary files or remote resources.
    if (!readOnly && path && isTauri()) {
      void Promise.resolve()
        .then(() =>
          invoke<string>("resolve_image", {
            documentPath: path,
            url: decodeLocalImageUrl(url),
          }),
        )
        .then((value) => {
          if (!disposed) {
            setSrc(value);
            setFailed(!value);
          }
        })
        .catch(() => {
          if (!disposed) setFailed(true);
        });
    }
    return () => {
      disposed = true;
    };
  }, [url, path, readOnly]);
  return src && !failed ? (
    <img src={src} alt={alt} data-note-image-offset={offset} onError={() => setFailed(true)} />
  ) : (
    <span className="preview-help">
      [{failed ? msg("图片不可读取") : readOnly ? msg("图片未自动加载") : msg("本地图片")}：
      {alt || url}]
    </span>
  );
}
function slug(text: string) {
  return (
    text
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s_-]/gu, "")
      .replace(/\s/g, "-") || "section"
  );
}
export default function Markdown({
  source,
  visualQuestion,
  startTable,
  path,
  onApply,
  onLocate,
  onError,
  onOpenDoc,
  onOpenTask,
  onOpenAnswerSource,
  viewKey = path,
  readOnly = false,
  mapPassages = false,
  citations,
  citationChecks,
  onCitation,
  label = "Markdown 实时预览",
  pending = false,
  rejectedCharts,
}: {
  source: string;
  visualQuestion?:string;
  startTable?:boolean;
  path: string;
  onApply?: (base: string, next: string) => void;
  onLocate?: (line: number) => void;
  onError?: (error: string) => void;
  onOpenDoc?: (path: string,boardCard?:string) => void;
  onOpenTask?: (id: string) => void;
  onOpenAnswerSource?: (source: AnswerSourceLink) => void;
  viewKey?: string;
  readOnly?: boolean;
  mapPassages?: boolean;
  citations?: (SearchResult | undefined)[];
  citationChecks?: import("../assistant/types").CitationCheck[];
  onCitation?: (source: SearchResult, trigger?: HTMLButtonElement) => void;
  label?: string;
  pending?: boolean;
  rejectedCharts?: number[];
}) {
  const ast = useMemo(() => parseMarkdown(source), [source]);
  const visuals = useMemo(() => readOnly && !pending && visualQuestion
    ? answerVisuals(visualQuestion,source,ast) : [], [visualQuestion,readOnly,pending,source,ast]);
  const taskRows = useMemo(() => new Map(scanTrackedTasks(source, ast).map(row => [row.line, row])), [source, ast]);
  const blocks = useMemo(() => codeBlocks(source, ast), [source, ast]);
  const identities = useMemo(
    () => (readOnly ? [] : contentBlockIdentities(viewKey, source, ast)),
    [viewKey, source, ast, readOnly],
  );
  const article = useRef<HTMLElement>(null);
  const prefix = useId();
  const derived = useMemo(() => {
    const definitions = new Map<string, ReadNode>();
    const headings = new Map<number, string>();
    const duplicates = new Map<string, number>();
    const ordinaryChecks = new Set<number>();
    const visit = (raw: MarkdownNode, quoted = false) => {
      const node = raw as ReadNode;
      if (!quoted && typeof node.checked === "boolean" && !taskAnnotation(node) &&
          textOf(node.children?.[0] ?? node).trim()) ordinaryChecks.add(node.position.start.offset);
      if (node.type === "definition" && node.identifier)
        definitions.set(node.identifier.toLowerCase(), node);
      if (node.type === "heading") {
        const base = slug(textOf(node)),
          n = duplicates.get(base) ?? 0;
        duplicates.set(base, n + 1);
        headings.set(node.position.start.line, n ? `${base}-${n}` : base);
      }
      node.children?.forEach(child => visit(child, quoted || node.type === "blockquote"));
    };
    visit(ast);
    return { definitions, headings, ordinaryChecks };
  }, [ast]);
  function text(
    value: string,
    key: string | number,
    allowCitations: boolean,
  ): ReactNode {
    if (!allowCitations || !citations?.length || !onCitation) return value;
    return value.split(/(\[\d+\])/g).map((part, i) => {
      const m = part.match(/^\[([1-9]\d*)\]$/),
        index = m ? Number(m[1]) - 1 : -1;
      const citation = citations[index];
      const matching = citationChecks?.filter((check) =>
        check.citations.includes(index + 1),
      );
      const hasConflict = matching?.some(
        (check) => check.status === "conflict",
      );
      const note = hasConflict
        ? t("有结论与来源不一致", "A claim conflicts with this source")
        : matching?.length
          ? t("有结论待核对", "A claim needs checking")
          : undefined;
      return citation ? (
        <button
          key={`${key}:${i}`}
          type="button"
          className="citation"
          aria-label={t(
            "查看来源 " + (index + 1) + "，" + (citation.title || citation.path),
            "View source " + (index + 1) + ", " + (citation.title || citation.path),
          ) + (citation.startLine > 0 && citation.external?.kind !== "web" ? " · L" + citation.startLine +
            (citation.startLine !== citation.endLine ? "–" + citation.endLine : "") : "")}
          aria-description={[
            citation.startLine > 0 && citation.external?.kind !== "web"
              ? citation.startLine === citation.endLine
                ? t("第 " + citation.startLine + " 行", "Line " + citation.startLine)
                : t("第 " + citation.startLine + " 至 " + citation.endLine + " 行", "Lines " + citation.startLine + " to " + citation.endLine)
              : undefined,
            note,
          ].filter(Boolean).join(" · ") || undefined}
          data-review={
            hasConflict ? "conflict" : note ? "unverified" : undefined
          }
          title={t("查看来源 " + (index + 1) + "：", "View source " + (index + 1) + " · ") + (citation.title || citation.path) + (note ? " · " + note : "")}
          onClick={(event) => onCitation(citation, event.currentTarget)}
        >
          {index + 1}
          {note && <span aria-hidden="true">!</span>}
        </button>
      ) : (
        part
      );
    });
  }
  function openLink(url: string) {
    if (usesAnswerSourceProtocol(url)) {
      const source = parseAnswerSourceUrl(url);
      if (!source) onError?.("此回答来源链接的格式无效。");
      else if (onOpenAnswerSource) onOpenAnswerSource(source);
      else onError?.("请在文档中打开回答来源链接。");
      return;
    }
    if (url.startsWith("#")) {
      let target = url.slice(1);
      try {
        target = decodeURIComponent(target);
      } catch {}
      const heading = Array.from(
        article.current?.querySelectorAll<HTMLElement>("[data-heading]") ?? [],
      ).find(
        (el) =>
          el.dataset.heading === target ||
          el.dataset.sourceLine === target.replace(/^line-/, ""),
      );
      if (heading) {
        heading.scrollIntoView({ block: "start" });
        heading.focus({ preventScroll: true });
      }
      return;
    }
    if (/^https?:\/\//i.test(url)) {
      if (isTauri())
        void invoke("open_external", { url }).catch((e) =>
          onError?.(String(e)),
        );
      else window.open(url, "_blank", "noopener,noreferrer");
    } else if (!url.includes(":")) {
      if (!path || !onOpenDoc) {
        onError?.("请先将回答保存为文档，再打开相对文档链接。");
        return;
      }
      try {
        const base = new URL(path, "https://workspace.invalid/"),
          dest = new URL(url, base);
        if (dest.origin !== base.origin) throw Error("不支持的链接");
        const destination=decodeURIComponent(dest.pathname.slice(1)),card=boardCardId(dest.hash);
        if(card)onOpenDoc(destination,card);
        else onOpenDoc(destination);
      } catch (e) {
        onError?.(String(e));
      }
    } else onError?.("此链接协议不受支持。");
  }
  function render(
    raw: MarkdownNode,
    key: number | string,
    allowCitations = true,
  ): ReactNode {
    const node = raw as ReadNode;
    const offsets = mapPassages
      ? { "data-md-from": node.position.start.offset, "data-md-to": node.position.end.offset }
      : undefined;
    const wrap = mapPassages ? { ...offsets, "data-md-wrap": "" } : undefined;
    const children = (allow = allowCitations) =>
      node.children?.map((n, i) => render(n, `${key}:${i}`, allow));
    const independentLinkLabel = () => {
      const last = node.children?.at(-1);
      if (!mapPassages || !last || source[node.position.start.offset] !== "[") return undefined;
      const suffix = source.slice(last.position.end.offset, node.position.end.offset);
      return /^\](?:\(|\[[^\]]+\])/.test(suffix) ? "" : undefined;
    };
    switch (node.type) {
      case "root":
        return <div key={key}>{children()}</div>;
      case "inkFormula": {
        const raw = node.value ?? "";
        const { body, display } = formulaParts(raw);
        return (
          <Suspense key={key} fallback={raw}>
            <FormulaBlock source={body} display={display} raw={raw} />
          </Suspense>
        );
      }
      case "text": {
        const content = text(node.value ?? "", key, allowCitations);
        return mapPassages
          ? <span key={key} data-md-text="" {...offsets}>{content}</span>
          : content;
      }
      case "heading": {
        const Tag = `h${node.depth ?? 1}` as "h1";
        return (
          <Tag
            key={key}
            id={`${prefix}-${derived.headings.get(node.position.start.line)}`}
            data-heading={derived.headings.get(node.position.start.line)}
            data-source-line={node.position.start.line}
            tabIndex={-1}
            onDoubleClick={() =>
              !readOnly && onLocate?.(node.position.start.line)
            }
          >
            {children()}
          </Tag>
        );
      }
      case "paragraph":
        return <p key={key}>{children()}</p>;
      case "strong":
        return <strong key={key} {...wrap}>{children()}</strong>;
      case "emphasis":
        return <em key={key} {...wrap}>{children()}</em>;
      case "delete":
        return <del key={key} {...wrap}>{children()}</del>;
      case "inlineCode":
        return <code key={key}>{node.value}</code>;
      case "break":
        return <br key={key} />;
      case "thematicBreak":
        return <hr key={key} />;
      case "blockquote":
        return <blockquote key={key}>{children()}</blockquote>;
      case "list":
        return node.ordered ? (
          <ol key={key} start={node.start ?? 1}>
            {children()}
          </ol>
        ) : (
          <ul key={key}>{children()}</ul>
        );
      case "listItem": {
        const annotation = taskAnnotation(node);
        const first = node.children?.[0];
        const row = taskRows.get(node.position.start.line);
        if (row && annotation && first) {
          const toggle = !readOnly && onApply && !row.duplicate ? () => {
            onApply(source, source.slice(0, row.checkFrom) + (row.done ? " " : "x") + source.slice(row.checkFrom + 1));
          } : undefined;
          return (
            <li key={key} className="document-task-row" data-complete={row.done}>
              <input className="document-task-check" type="checkbox" checked={row.done} disabled={!toggle}
                aria-label={taskToggleLabel(row.title, row.done)} onChange={toggle} />
              {render({ ...first, children: first.children?.filter(n => n !== annotation.node) }, key + ":title", allowCitations)}
              <span className="document-task-details">{taskDetails(row, row.done).map(detail => <span key={detail}>{detail}</span>)}
                {!readOnly && onOpenTask && !row.duplicate && <button className="task-inline-action" type="button" onClick={() => onOpenTask(row.id)}>{t("查看任务", "Open task")}</button>}
              </span>
              {node.children!.slice(1).map((child, i) => render(child, key + ":child" + i, allowCitations))}
            </li>
          );
        }
        return (
          <li key={key}>
            {typeof node.checked === "boolean" && (
              <input
                type="checkbox"
                checked={node.checked}
                readOnly
                disabled
                aria-label={node.checked ? msg("已完成任务") : msg("未完成任务")}
              />
            )}{" "}
            {annotation && first ? [render({...first, children:first.children?.filter(n=>n!==annotation.node)},key+":title",allowCitations),
              ...node.children!.slice(1).map((child,i)=>render(child,key+":child"+i,allowCitations))] : children()}
            {!readOnly && onApply && derived.ordinaryChecks.has(node.position.start.offset) && (
              <button className="task-inline-action" type="button" onClick={() => {
                try {
                  const at = node.position.start.offset;
                  const change = trackSourceSelection(source, at, at, "");
                  if (change.insert) onApply(source, source.slice(0, change.from) + change.insert + source.slice(change.to));
                } catch (error) { onError?.(String(error)); }
              }}>{t("跟踪为任务", "Track as task")}</button>
            )}
          </li>
        );
      }
      case "table": {
        const rows = node.children ?? [];
        return (
          <div className="preview-table" key={key}>
            <table>
              <thead>
                {rows.slice(0, 1).map((row, i) => (
                  <tr key={i}>
                    {row.children?.map((cell, j) => (
                      <th
                        key={j}
                        scope="col"
                        style={{ textAlign: node.align?.[j] ?? undefined }}
                      >
                        {cell.children?.map((child, k) =>
                          render(child, `${key}:${i}:${j}:${k}`),
                        )}
                      </th>
                    ))}
                  </tr>
                ))}
              </thead>
              <tbody>
                {rows.slice(1).map((row, i) => (
                  <tr key={i}>
                    {row.children?.map((cell, j) => (
                      <td
                        key={j}
                        style={{ textAlign: node.align?.[j] ?? undefined }}
                      >
                        {cell.children?.map((child, k) =>
                          render(child, `${key}:${i + 1}:${j}:${k}`),
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      }
      case "image":
        return (
          <LocalImage
            key={key}
            path={path}
            url={node.url ?? ""}
            alt={node.alt ?? ""}
            offset={node.position.start.offset}
            readOnly={readOnly}
          />
        );
      case "imageReference": {
        const def = derived.definitions.get(
          node.identifier?.toLowerCase() ?? "",
        );
        return def ? (
          <LocalImage
            key={key}
            path={path}
            url={def.url ?? ""}
            alt={node.alt ?? ""}
            offset={node.position.start.offset}
            readOnly={readOnly}
          />
        ) : (
          <span key={key}>{node.alt}</span>
        );
      }
      case "link":
        return (
          <a
            key={key}
            data-md-edit-label={independentLinkLabel()}
            href={
              /^(https?:\/\/|#)/i.test(node.url ?? "") ||
              !/[:]/.test(node.url ?? "")
                ? node.url || "#"
                : "#"
            }
            onClick={(e) => {
              e.preventDefault();
              openLink(node.url ?? "");
            }}
          >
            {children(false)}
          </a>
        );
      case "linkReference": {
        const def = derived.definitions.get(
          node.identifier?.toLowerCase() ?? "",
        );
        return def ? (
          <a
            key={key}
            data-md-edit-label={independentLinkLabel()}
            href={
              /^(https?:\/\/|#)/i.test(def.url ?? "") ||
              !/[:]/.test(def.url ?? "")
                ? def.url || "#"
                : "#"
            }
            onClick={(e) => {
              e.preventDefault();
              openLink(def.url ?? "");
            }}
          >
            {children(false)}
          </a>
        ) : (
          <span key={key}>{children(false)}</span>
        );
      }
      case "definition":
        return null;
      case "html":
        if (isHtmlComment(node.value)) {
          return mapPassages ? <span key={key} hidden data-md-comment="" {...offsets} /> : null;
        }
        return isSafeBreak(node.value) ? (
          <br key={key} />
        ) : (
          <pre className="raw-html" key={key}>
            {node.value}
          </pre>
        );
      case "code": {
        const language = node.lang?.toLowerCase() ?? "text";
        const block = blocks.find(
          (b) => b.line === node.position.start.line + 1,
        );
        const known = Object.hasOwn(blockTypes, language);
        const chartIndex =
          language === "chart"
            ? blocks
                .filter((b) => b.lang === "chart")
                .findIndex((b) => b.from === block?.from)
            : -1;
        const rejected =
          language === "chart" && rejectedCharts?.includes(chartIndex);
        const diagram =
          (language === "mermaid" ||
            language === "mindmap" ||
            language === "chart") &&
          !!block &&
          !rejected &&
          !pending;
        const chartControls = diagram && language === "chart";
        const blockLabel = (
          <div className="block-label">
            <span>
              {known
                ? blockTypes[language as keyof typeof blockTypes].label
                : language}{" "}
              {msg("· 第")} {node.position.start.line} {msg("行")}
            </span>
            {!readOnly && onLocate && (
              <button
                title={msg("编辑源码")}
                aria-label={msg("编辑源码")}
                onClick={() => onLocate(node.position.start.line)}
              >
                {chartControls ? <FilePenLine size={15} /> : msg("编辑源码")}
              </button>
            )}
            <CopyTextButton
              text={node.value ?? ""}
              label={t("复制代码", "Copy code")}
              showText={!chartControls}
            />
          </div>
        );
        return (
          <section
            key={key}
            className="code-preview-block"
            data-diagram={diagram || undefined}
          >
            {!diagram && blockLabel}
            {known && block && !pending && !rejected ? (
              <ContentBlock
                kind={language}
                toolbarExtras={diagram ? blockLabel : undefined}
                source={block.text}
                viewKey={`${viewKey}:block:${identities[blocks.indexOf(block)] ?? block.id}`}
                readOnly={readOnly}
                documentPath={path}
                startLine={block.line}
                onLocate={readOnly ? undefined : onLocate}
                onError={onError}
                sourceRefs={citations?.flatMap((source, i) =>
                  source ? [`S${i + 1}`] : [],
                )}
                onApply={
                  !readOnly && onApply
                    ? (base, next) =>
                        onApply(
                          source,
                          replaceRange(
                            source,
                            base,
                            block.from,
                            block.to,
                            next,
                          ),
                        )
                    : undefined
                }
              />
            ) : (
              <>
                {known && (
                  <p className="preview-help">
                    {rejected
                      ? msg("图表数值或来源待核实，暂以原文显示。")
                      : pending
                        ? msg("内容尚未完成，暂以原文显示。")
                        : msg("代码围栏尚未闭合，原文已保留。")}
                  </p>
                )}
                <pre>
                  <code>{node.value}</code>
                </pre>
              </>
            )}
          </section>
        );
      }
      default:
        return <span key={key}>{node.value ?? children()}</span>;
    }
  }
  return (
    <article
      ref={article}
      className={`markdown-preview${readOnly ? " markdown-reading" : ""}`}
      aria-label={label}
    >
      {visuals.length ? <div>{ast.children?.map((node,i)=>{
        const v=visuals.find(candidate=>candidate.offset===node.position.start.offset);
        const original=render(node,`root:${i}`);
        if(!v)return original;
        return <Card startTable={startTable} key={viewKey+"-"+v.offset+v.source} original={original} v={v}
          citations={citations?.map(Boolean)??[]} open={(index,trigger)=>{
            const item=citations?.[index]; if(item)onCitation?.(item,trigger);
          }}/>;
      })}</div> : render(ast, "root")}
    </article>
  );
}
