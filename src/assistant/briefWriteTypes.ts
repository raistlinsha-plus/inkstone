/** A source-independent, reversible edit. Dates are local ISO calendar dates. */
export interface BriefPatch {
  paragraphId: string;
  before: string;
  after: string;
  taskId?: string;
  field?: "due" | "followOn";
  title?: string;
}

export interface WriteReceipt {
  id: string;
  jobId: string;
  documentId: string;
  documentTitle: string;
  kind: "note" | "tasks";
  status: "applied" | "undone" | "uncertain";
  changes: BriefPatch[];
  warning?: string;
}

/** brief_review({jobId}) */
export interface BriefReview {
  targetHash: string;
  conflicts: { paragraphId: string; current: string }[];
  receipts: WriteReceipt[];
}

/** brief_apply(args) -> WriteReceipt */
export interface BriefApply {
  jobId: string;
  expectedHash: string;
  changes: { paragraphId: string; replacement: string }[];
}

/** brief_tasks({jobId}) -> TaskCandidate[] */
export interface TaskCandidate {
  documentId: string;
  documentTitle: string;
  folder: string;
  expectedHash: string;
  taskId: string;
  title: string;
  field: "due" | "followOn";
  before: string;
  value: string;
  paragraphId: string;
  quote: string;
  sourceTitle: string;
  startLine: number;
  slot?: { start: string; end: string; zone: string };
  linked: boolean;
}

/** brief_reschedule(args) -> WriteReceipt. Group selected changes by document. */
export interface BriefReschedule {
  jobId: string;
  documentId: string;
  expectedHash: string;
  changes: Pick<TaskCandidate, "taskId" | "field" | "value" | "paragraphId">[];
}

// brief_receipts({jobId}) -> WriteReceipt[]
// brief_undo({receiptId, keepTaskDates?: boolean}) -> WriteReceipt
// brief_forget({jobId}) -> void
