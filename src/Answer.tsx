import { memo, useCallback, useLayoutEffect, useMemo, useRef } from "react";
import { msg, useLocale } from "./i18n";
import Markdown from "./preview/Markdown";
import type { SearchResult } from "./types";
import type { CitationCheck, ExternalSource } from "./assistant/types";
import { answerCitations } from "./assistant/sourceDisplay";

const TranscriptMarkdown = memo(Markdown);
const noCharts: number[] = [];
const noExternal: ExternalSource[] = [];

export default function Answer({
  text,
  visualQuestion,
  startTable,
  sources,
  onOpen,
  externalSources = noExternal,
  citationChecks,
  pending = false,
  rejectedCharts = noCharts,
  viewKey,
  onError,
}: {
  text: string;
  visualQuestion?: string;
  startTable?: boolean;
  sources: SearchResult[];
  externalSources?: ExternalSource[];
  citationChecks?: CitationCheck[];
  onOpen: (source: SearchResult, trigger?: HTMLButtonElement) => void;
  pending?: boolean;
  rejectedCharts?: number[];
  viewKey?: string;
  onError?: (message: string) => void;
}) {
  // Editing the draft recreates action closures on every keystroke. Reuse the
  // rendered Markdown while keeping its source and error actions up to date.
  useLocale();
  const citations = useMemo(
    () => answerCitations(sources, externalSources),
    [sources, externalSources],
  );
  const actions = useRef({ onOpen, onError });
  useLayoutEffect(() => {
    actions.current = { onOpen, onError };
  }, [onOpen, onError]);
  const open = useCallback(
    (source: SearchResult, trigger?: HTMLButtonElement) =>
      actions.current.onOpen(source, trigger),
    [],
  );
  const error = useCallback(
    (message: string) => actions.current.onError?.(message),
    [],
  );
  return (
    <div className="answer-text">
      <TranscriptMarkdown
        source={text}
        visualQuestion={visualQuestion}
        startTable={startTable}
        path=""
        readOnly
        mapPassages={!pending && !sources.length && !externalSources.length}
        citations={citations}
        citationChecks={citationChecks}
        onCitation={open}
        pending={pending}
        rejectedCharts={rejectedCharts}
        viewKey={viewKey ?? "answer"}
        label={msg("AI 回答")}
        onError={error}
      />
    </div>
  );
}
