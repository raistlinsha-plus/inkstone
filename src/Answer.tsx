import { msg } from "./i18n";
import Markdown from "./preview/Markdown";
import type { SearchResult } from "./types";
import type { CitationCheck, ExternalSource } from "./assistant/types";
import { answerCitations } from "./assistant/sourceDisplay";

export default function Answer({
  text,
  visualQuestion,
  startTable,
  sources,
  onOpen,
  externalSources = [],
  citationChecks,
  pending = false,
  rejectedCharts = [],
  viewKey,
  onError,
}: {
  text: string;
  visualQuestion?:string;
  startTable?:boolean;
  sources: SearchResult[];
  externalSources?: ExternalSource[];
  citationChecks?: CitationCheck[];
  onOpen: (source: SearchResult, trigger?: HTMLButtonElement) => void;
  pending?: boolean;
  rejectedCharts?: number[];
  viewKey?: string;
  onError?: (message: string) => void;
}) {
  return (
    <div className="answer-text">
      <Markdown
        source={text}
        visualQuestion={visualQuestion} startTable={startTable}
        path=""
        readOnly
        mapPassages={!pending && !sources.length && !externalSources.length}
        citations={answerCitations(sources, externalSources)}
        citationChecks={citationChecks}
        onCitation={onOpen}
        pending={pending}
        rejectedCharts={rejectedCharts}
        viewKey={viewKey ?? "answer"}
        label={msg("AI 回答")}
        onError={onError ?? (() => {})}
      />
    </div>
  );
}
