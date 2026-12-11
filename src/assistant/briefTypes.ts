// Shared with src-tauri/src/brief.rs. All line numbers are one-based, inclusive.
export interface BriefRange {
  id: string;
  partialLine?: boolean;
  startChar?: number;
  heading: string;
  startLine: number;
  endLine: number;
  text: string;
}

export interface BriefDocument {
  documentId: string;
  title: string;
  hash: string;
  lineCount: number;
  paragraphs: BriefRange[];
  excerpts: BriefRange[];
  progress?: {
    sent: string[];
    cited: string[];
    unknown: string[];
    stale: boolean;
  };
}

export interface BriefInput {
  projectId: string;
  targetId: string;
  targetHash: string;
  paragraphIds: string[];
  documents: { documentId: string; hash: string; excerptId: string }[];
  topic?: { pageId: string; revision: number } | null;
  brief: string;
  english: boolean;
}

export interface BriefEvidence {
  documentId: string;
  title: string;
  hash: string;
  startLine: number;
  endLine: number;
  quote: string;
}

export interface BriefReport extends BriefRange {
  documentId: string;
  title: string;
  hash: string;
  lineCount: number;
}

export interface BriefSuggestion {
  paragraphId: string;
  replacement: string;
  evidence: BriefEvidence[];
}

export interface BriefSummary {
  id: string;
  projectId: string;
  targetId: string;
  targetTitle: string;
  brief?: string;
  noteStatus?: "applied" | "undone" | "uncertain" | null;
  status: "ready" | "running" | "review" | "failed" | "stopped" | "interrupted";
}

export interface BriefJob extends BriefSummary {
  targetHash: string;
  paragraphs: BriefRange[];
  reports: BriefReport[];
  topic: BriefInput["topic"];
  topicTitle: string | null;
  excludedTarget: boolean;
  omittedQuotes: number;
  brief: string;
  english: boolean;
  model: string;
  recipient: string;
  attempts: number;
  requestId: string | null;
  suggestions: BriefSuggestion[];
  unresolved: string[];
  staleSources: boolean; // reports and suggestions redacted; receipts still available
}
