import { msg,translate as t } from "../i18n";
import { lazy, Suspense } from "react";
import JsonTree from "./JsonTree";
import Mindmap from "./Mindmap";
import Graph from "./Graph";
import Chart from "./Chart";
import ContentBoundary from "./ContentBoundary";
const FormulaBlock = lazy(()=>import("./FormulaBlock"));
const CalendarBlock = lazy(() => import("../calendar/CalendarBlock"));
export interface ContentBlockProps {
  kind: string;
  source: string;
  viewKey?: string;
  onApply?: (base: string, next: string) => void;
  onLocate?: (line: number) => void;
  onError?: (error: string) => void;
  readOnly?: boolean;
  onEditingChange?: (active: boolean) => void;
  startLine?: number;
  documentPath?: string;
  sourceRefs?: string[];
  toolbarHost?: HTMLElement | null;
  toolbarExtras?: React.ReactNode;
}
// Both the document NodeView and the Markdown reader use this dispatcher.
// Editing is an explicit capability; answers never receive it.
export default function ContentBlock(props: ContentBlockProps) {
  const {
    kind,
    source,
    viewKey,
    onApply,
    onLocate,
    onError,
    onEditingChange,
    startLine = 1,
    sourceRefs,
  } = props;
  const readOnly = props.readOnly === true || !onApply;
  let body;
  if (kind === "json")
    body = (
      <JsonTree
        embedded
        source={source}
        readOnly={readOnly}
        viewKey={viewKey}
        onApply={onApply}
        onLocate={onLocate}
        startLine={startLine}
        onEditingChange={onEditingChange}
      />
    );
  else if (kind === "mindmap")
    body = (
      <Mindmap
        toolbarHost={props.toolbarHost}
        toolbarExtras={props.toolbarExtras}
        embedded
        source={source}
        readOnly={readOnly}
        viewKey={viewKey}
        onApply={onApply}
        onLocate={onLocate}
        onError={onError}
        onEditingChange={onEditingChange}
      />
    );
  else if (kind === "calendar")
    body = (
      <Suspense
        fallback={
          <p className="block-placeholder">{msg("正在准备本地日历…")}</p>
        }
      >
        <CalendarBlock
          location={
            (props.documentPath?.split(/[\\/]/).pop() || t("当前笔记","This note")) +
            (props.startLine ? " · " + t("第" + startLine + "行", "Line " + startLine) : "")
          }
          source={source}
          readOnly={readOnly}
          onApply={onApply}
          onError={onError}
          onEditingChange={onEditingChange}
        />
      </Suspense>
    );
  else if (kind === "math")
    body = (
      <Suspense fallback={<pre>{source}</pre>}>
        <FormulaBlock source={source}/>
      </Suspense>
    );
  else if (kind === "chart")
    body = (
      <Chart
        toolbarHost={props.toolbarHost}
        toolbarExtras={props.toolbarExtras}
        source={source}
        viewKey={viewKey}
        readOnly={readOnly}
        onApply={onApply}
        onError={onError}
        sourceRefs={sourceRefs}
        onEditingChange={onEditingChange}
      />
    );
  else if (kind === "mermaid")
    body = (
      <Graph
        toolbarHost={props.toolbarHost}
        toolbarExtras={props.toolbarExtras}
        kind="mermaid"
        source={source}
        onError={onError}
        onLocate={onLocate}
        startLine={startLine}
      />
    );
  else
    body = (
      <pre>
        <code>{source}</code>
      </pre>
    );
  return (
    <ContentBoundary source={source} label={kind} onError={onError}>
      {body}
    </ContentBoundary>
  );
}
