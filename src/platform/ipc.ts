import type { StartQuestion } from "../assistant/types";
/** App orchestration boundary. Wire names/fields are unchanged; remaining dialogs migrate by domain. */
import { invoke as transport } from "@tauri-apps/api/core";
import type { Snapshot as CompanionSnapshot } from "../companion/types";
import type { HistoryHit, QuickSearchQuery } from "../space/quickSearch";
import type { LibraryView, LibraryDocument } from "../library";
import type { CalendarDocument } from "../content/calendar";
import type { RecoveryReport } from "../RecoveryDialog";
import type { ViewPreferences } from "../library/selectors";
import type {
  TrashDetail,
  PurgePreview,
  PurgeResult,
} from "../library/TrashDialog";
import type {
  Stats,
  IndexStatusSnapshot,
  Settings,
  Workspace,
  FileEntry,
  FileData,
  SaveResult,
  IndexPlan,
  Chunk,
  SearchResponse,
  SearchResult,
  ChatResponse,
} from "../types";
import type { Control, DesktopStatus, Run, WindowTarget, WorkFile, WorkInput } from "../assistant/work/api";
type Command<A, R> = { args: A; result: R };
type Scope = { scope?: string | null };
type Query = Scope & {
  semantic: boolean;
  retrievalMode: string;
  requestId: string;
};
type MarkTarget=import("../assistant/ImageEditReference").NoteSelection;
export interface Recipe {
  id: string;
  name: string;
  steps: string;
  format: string;
  remindAt: number | null;
  share: string[];
}
export type Grant = {
  id: string;
  name: string;
  space: string;
  work?: boolean;
  documents?: string[];
  expires?: number;
};

export interface Commands {
  external_document_choices: Command<{ space: string }, [string, string][]>;
  external_grants: Command<undefined, Grant[]>;
  external_grant_create: Command<{
    space: string;
    name: string;
    work?: boolean;
    policy?: { documents: string[] | null; expires: number | null };
  }, string>;
  external_grant_revoke: Command<{ id: string }, void>;
  work_recipes: Command<{
    save?: Recipe;
    remove?: string;
    dismiss?: [string, number];
  }, Recipe[]>;
  work_changes: Command<{id:string;request:import("../assistant/work/WorkChanges").Request}, import("../assistant/work/WorkChanges").View>;
  work_create: Command<{input: WorkInput}, Run>;
  work_list: Command<undefined, Run[]>;
  work_access_status: Command<undefined, {active:string[];system:string;supported?:boolean}>;
  work_access_revoke: Command<{threadId:string}, void>;
  work_undo_move: Command<{id:string}, Run>;
  work_poll: Command<{known:[string,number][]}, Run[] | null>;
  work_redirect: Command<{id:string;revision:number;goal:string|null;skip:number[]},Run>;
  work_pick_files: Command<undefined, WorkFile[]>;
  work_probe: Command<undefined, boolean>;
  work_control: Command<{id: string; action: Control; destination?: WorkInput["destination"]}, Run>;
  work_apply: Command<{id: string; revision: number; indices: number[]}, Run>;
  work_delete: Command<{id: string}, void>;
  work_reveal: Command<{id: string; index: number}, void>;
  work_edit: Command<{
    id: string; revision: number; index: number; title: string;
    body: string; start: string; end: string;
  }, Run>;
  desktop_status: Command<undefined, DesktopStatus>;
  desktop_request: Command<undefined, DesktopStatus>;
  desktop_windows: Command<{runId: string; text: string}, WindowTarget[]>;
  desktop_fill: Command<{runId: string; id: string; text: string}, Run>;
  desktop_stop: Command<undefined, void>;
  detach_reading:Command<{title:string;content:string},void>;
  export_peer_copy:Command<{name:string;content:string},boolean>;
  personal_tasks_from_chat: Command<{
    source: import("../tasks/chatActions").TaskSource;
    quotes: {taskId:string;quote:string;fromQuestion:boolean;startChar:number}[];
    contents: string[];
  }, string[]>;
  choose_single_document:Command<undefined,{file:FileData;token:string}|null>;
  single_document_save:Command<{token:string;content:string;expectedHash:string},string>;
  single_document_close:Command<{token:string},void>;
  epub_visibility: Command<{id:string; visible:boolean},void>;
  epub_files: Command<undefined,import("../epub/book").Summary[]>;
  epub_shelf: Command<undefined,import("../epub/book").Summary[]>;
  epub_open: Command<{id?:string;path?:string},import("../epub/book").Opened>;
  epub_resource: Command<{id:string;name:string;image:boolean},string>;
  epub_notes: Command<{id:string},string>;
  epub_store: Command<{save:{summary:import("../epub/book").Summary;notes:string;revision:number;copy:boolean}},number>;
  epub_forget: Command<{id:string; imported:boolean},void>;
  epub_export: Command<{content:string},boolean>;
  reference_snapshot: Command<{ projectId: string; documentId: string }, string>;
  save_clipping: Command<{ format: "md" | "png"; content: string }, boolean>;
  note_source_snapshot: Command<{ documentId: string }, import("../library/NoteLinks").Snapshot>;
  annotation_original: Command<{target:MarkTarget},{hash:string;url:string}>;
  annotation_usages: Command<{target:MarkTarget;hash:string},{entries:import("../assistant/LocalMarkup").Use[];incomplete:boolean}>;
  annotation_apply: Command<{targets:MarkTarget[];hash:string;png:string},{before:string;after:string;hash:string;warning:string|null}>;
  export_png: Command<{dataUrl:string},void>;
  configure_quick_capture: Command<{ shortcut: string | null }, void>;
  return_quick_capture_focus: Command<{ stay: boolean }, boolean>;
  desk_groups: Command<{ projectId: string; query?: string }, import("../space/deskGroups").DeskState>;
  desk_update: Command<{ projectId: string; revision: number; groups: import("../space/deskGroups").DeskGroup[] }, import("../space/deskGroups").DeskState>;
  library_backup_estimate: Command<undefined | {work: {history:boolean;templates:boolean}}, import("../library/DataCoverage").Estimate>;
  library_backup_work: Command<{
    archive?: {path:string;manifestHash:string};
    templates:boolean;
    index:number;
  }, import("../library/WorkArchive").WorkArchivePage>;
  library_scan_page: Command<{ documentId: string; page: number }, { text: string; jpeg: string }>;
  quick_search_passages: Command<QuickSearchQuery & { withBudget: true; requestId: string },
    SearchResult[] | { results: SearchResult[]; warning: string | null }>;
  quick_search_answer: Command<
    { projectId: string | null; general: boolean; conversation: string; turn: string; candidate: string },
    { question: string; text: string; historical: boolean; draftConflict: boolean }
  >;
  quick_search_history: Command<QuickSearchQuery, HistoryHit[]>;
  companion_state: Command<undefined, CompanionSnapshot>;
  preview_public_links: Command<{ question: string }, { hosts: string[]; offline: boolean; github: boolean } | null>;
  preview_question_scope: Command<import("../assistant/TurnScope").ScopeInput, "chat"|"document">;
  question_needs_document: Command<{question:string;hasHistory:boolean},boolean>;
  local_lookup_choose: Command<
    { conversationId: string; candidateId: string; general: boolean; index: number },
    ChatResponse
  >;
  local_lookup_question: Command<{question:string;gapLookup?:boolean},boolean>;
  local_version_question: Command<{question:string},boolean>;
  // The read-only excerpt preview returns facts and topics without a job token.
  organize: Command<
    { request: { project: string; action: "excerptPreview"; excerpts: string[] } },
    NonNullable<import("../space/organizeApi").Job["result"]>
  >;
  wiki_active_run: Command<{ projectId: string }, string | null>;
  wiki_cancel: Command<{ projectId: string; runId: string }, void>;
  office_link_result: Command<{ jobId: string; kind: "tasks" | "cover"; documentId: string }, unknown>;
  bootstrap: Command<
    undefined,
    { settings: Settings; lastWorkspace: string | null; dataDir?: string; libraryId?: string }
  >;
  index_stats: Command<undefined, Stats>;
  workspace_index_status: Command<undefined, IndexStatusSnapshot>;
  workspace_pins: Command<undefined, string[]>;
  library_recovery_report: Command<undefined, RecoveryReport>;
  workspace_set_pin: Command<{ id: string; pinned: boolean }, void>;
  library_list: Command<undefined, LibraryView>;
  graph_check_citation: Command<
    { citation: { projectId: string; documentId: string; path: string; hash: string; line: number; quote: string } },
    boolean
  >;
  reading_note_update: Command<{ change: {
    projectId: string; documentId: string; path: string; expectedHash: string;
    addition: string; replaces?: string;
  } }, SaveResult>;
  library_answer_source: Command<
    { documentId: string },
    { document: LibraryDocument; archived: boolean; hash: string; lines: number } | null
  >;
  library_collection_metadata: Command<undefined, Record<string,{folder:string; pinned:boolean}>>;
  library_get_view: Command<{ projectId: string }, ViewPreferences>;
  library_set_view: Command<
    { projectId: string; preferences: ViewPreferences },
    void
  >;
  library_trash_detail: Command<
    { projectId: string; documentId: string },
    TrashDetail
  >;
  library_purge_preview: Command<
    { projectId: string; documentId: string },
    PurgePreview
  >;
  library_purge_execute: Command<
    {
      projectId: string;
      documentId: string;
      token: string;
      operationId: string;
      confirmation: string;
    },
    PurgeResult
  >;
  library_purge_status: Command<
    { projectId: string; operationId: string },
    PurgeResult
  >;
  list_files: Command<undefined, FileEntry[]>;
  open_workspace: Command<{ root: string }, Workspace>;
  reconcile_library: Command<{ projectId: string }, number>;
  open_library: Command<{ projectId: string | null }, Workspace>;
  save_draft: Command<
    {
      path: string;
      content: string;
      baseHash: string;
      expected: { content: string; baseHash: string } | null;
      workspaceRoot: string | undefined;
    },
    void
  >;
  save_file: Command<
    {
      path: string;
      content: string;
      expectedHash: string;
      workspaceRoot: string | undefined;
    },
    SaveResult
  >;
  file_hash: Command<{ path: string }, string>;
  read_file: Command<{ path: string; workspaceRoot?: string }, FileData>;
  read_large_page: Command<{ path: string; workspaceRoot: string; page: number; stamp?: string }, { text: string; stamp: string; pages: number; size: number }>;
  create_file: Command<{ path: string; content?: string }, void>;
  discard_draft: Command<
    { path: string; workspaceRoot?: string; expected: { content: string; baseHash: string } },
    void
  >;
  rename_file: Command<{ oldPath: string; newPath: string }, void>;
  library_export: Command<{
    projectId: string;
    documentId?: string | null;
    bundle: boolean;
    options?: { linked: boolean; originals: boolean };
    digest?: string;
    original?: boolean;
    relative?: string;
  }, void>;
  library_trash: Command<{ id: string; restore: boolean }, void>;
  library_rename: Command<{ id: string; title: string }, void>;
  library_create_project: Command<{ title: string }, import("../library").LibraryProject>;
  creation_list: Command<{ projectId: string }, import("../assistant/creationFlow").ImageRecord[]>;
  video_list: Command<{ projectId: string }, import("../assistant/creationFlow").VideoRun[]>;
  library_create_document: Command<
    {
      projectId: string;
      title: string;
      content?: string;
      copyFrom?: string;
      folder?: string;
    },
    LibraryDocument
  >;
  library_prepare_local_example: Command<undefined, LibraryDocument>;
  library_reveal: Command<{ projectId: string }, void>;
  begin_index: Command<Scope, IndexPlan>;
  next_index_batch: Command<{jobId: string},IndexPlan>;
  clear_space_vectors: Command<{root: string},void>;
  index_document: Command<
    {
      jobId: string;
      path: string;
      hash: string;
      chunks: Chunk[];
      manifest: { strategy: string; version: number; sourceHash: string };
    },
    number
  >;
  end_index: Command<{ jobId: string }, void>;
  cancel_search: Command<{ requestId: string }, void>;
  compare_question: Command<{requestId:string;reference:string;model:string;address:string;question:string},{text:string;finishReason:string}>;
  cancel_chat: Command<{ requestId: string }, void>;
  calendar_list: Command<
    { projectId: string },
    { sources?: Record<string,string>; documents: CalendarDocument[]; warnings: import("../content/calendar").CalendarWarning[]; personalTasks?: import("../tasks/personal").PersonalRecord[]; deferredIds?: string[] }
  >;
  planning_projection: Command<{projectId:string;documentId:string;expectedHash:string},string>;
  planning_save: Command<{projectId:string;documentId:string;expectedHash:string;previous:string;content:string},SaveResult>;
  personal_calendar_save: Command<{expectedHash:string;content:string},string>;
  personal_task_list: Command<{reminders?:boolean},import("../tasks/personal").PersonalRecord[]>;
  personal_task_batch: Command<{changes:{id:string;expectedHash:string;content:string}[]},string[]>;
  personal_task_save: Command<
    { id: string; expectedHash: string; content: string },
    string
  >;
  task_note_append: Command<
    { projectId: string; title: string; taskLine: string },
    {
      document: CalendarDocument;
      beforeContent: string;
      warning?: string | null;
    }
  >;
  calendar_save: Command<
    {
      projectId: string;
      documentId: string;
      expectedHash: string;
      content: string;
    },
    SaveResult
  >;
  search: Command<Query & { query: string }, SearchResponse>;
  ask_question: Command<Query & { question: string }, ChatResponse>;
  cancel_import: Command<undefined, void>;
  cancel_index: Command<undefined, void>;
  clear_index: Command<undefined, void>;
  quit_guard_ready: Command<undefined, void>;
  cancel_app_quit: Command<undefined, void>;
  quit_app: Command<undefined, void>;
  study_preview: Command<{projectId:string;plan:import("../assistant/studyPlan").StudyPlan},string>;
  study_action: Command<
    {projectId: string; action: import("../assistant/studyPlan").StudyAction},
    import("../assistant/studyPlan").Receipt[]
  >;
  scoped_sources: Command<
    { projectId: string; ranges: { id: string; start: number; count: number }[] },
    import("../assistant/scopedWriting").Passage[]
  >;
  scoped_generate: Command<
    {
      requestId: string;
      scope: {kind:"book";text:string} | ReturnType<typeof import("../assistant/scopedWriting").approvedScope> | {kind:"study";runId:string;planTools?:boolean;projectId:string;lines?:[number,number][];sources:import("../assistant/scopedWriting").Passage[]};
      instruction: string;
      target: import("../assistant/scopedWriting").Recipient;
    },
    import("../assistant/scopedWriting").Delivery
  >;
  scoped_save_note: Command<
    {
      operation: string;
      projectId: string;
      title: string;
      content: string;
      sources: import("../assistant/scopedWriting").Passage[];
      checkOnly?: boolean;
    },
    LibraryDocument | null
  >;
  assistant_delete_impact: Command<
    { general?: boolean; conversationId: string; expectedRevision: number },
    [number, number, number]
  >;
  assistant_delete: Command<
    { general?: boolean; conversationId: string; expectedRevision: number;
      keepMemories: boolean; impact: [number, number, number] },
    void
  >;
  assistant_ask: Command<
    { [K in keyof StartQuestion]: StartQuestion[K] } & {
      general?: boolean;
      conversationId: string;
      expectedRevision: number;
      parentTurnId: string | null;
      regenerateTurnId: string | null;
    },
    import("../assistant/types").Conversation
  >;
  space_answer_rules: Command<
    { root: string | null; projectId: string | null },
    import("../knowledge/SpaceRules").RuleSnapshot
  >;
}
export function invoke<K extends keyof Commands>(
  command: K,
  ...args: Commands[K]["args"] extends undefined ? [] :
    undefined extends Commands[K]["args"] ? [Commands[K]["args"]?] : [Commands[K]["args"]]
): Promise<Commands[K]["result"]> {
  return transport<Commands[K]["result"]>(command, args[0]);
}
