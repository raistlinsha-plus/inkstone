import { expect, test } from "vitest";
import { continuationSource, reviewContinuation } from "./continueReading";
import type { Conversation } from "./types";

function partialReading(): Conversation {
  const source = { kind: "document" as const, label: "note", projectId: "a", documentId: "b", contentHash: "v1" };
  return {
    id: "chat", title: "read", scope: null, scopeLabel: "", draft: "", archived: false,
    createdAt: "", updatedAt: "", revision: 1, activeLeafId: "turn",
    turns: [{
      id: "turn", parentTurnId: null, question: "read", createdAt: "", selectedCandidateId: "selected",
      sources: { projectId: "a", documentIds: ["b"] },
      candidates: [{
        id: "selected", status: "complete", requestId: "request", createdAt: "", error: null,
        response: {
          finishReason: "stop", warning: null, text: "result", sources: [],
          externalSources: [{ ...source, id: "one", citation: 1 }, { ...source, id: "two", citation: 2 }],
          trace: { route: "direct-document", steps: [], unread: [],
            reading: { hash: "v1", sentChars: 10, totalChars: 40, start: 0, next: 20, full: false } },
        },
      }],
    }],
  };
}

test("only the active leaf and explicitly selected completed answer can restore the source", () => {
  const chat = partialReading();
  const turn = chat.turns[0];
  turn.candidates.push({ ...turn.candidates[0], id: "other", status: "failed" });
  expect(continuationSource(chat)).toEqual({ projectId: "a", documentId: "b", hash: "v1" });
  chat.activeLeafId = "another";
  expect(continuationSource(chat)).toBeUndefined();
  chat.activeLeafId = turn.id;
  turn.selectedCandidateId = "other";
  expect(continuationSource(chat)).toBeUndefined();
  turn.selectedCandidateId = null;
  turn.candidates.pop();
  expect(continuationSource(chat)).toBeUndefined();
});

test.each([
  { documentIds: [] }, { documentIds: ["b", "c"] }, { attachments: ["attachment"] },
  { topic: { pageId: "page", revision: 1 } }, { image: { documentId: "b", mode: "ocr" as const } },
])("a broader or different source plan is never reduced to a single document (%j)", extra => {
  const chat = partialReading();
  Object.assign(chat.turns[0].sources!, extra);
  expect(continuationSource(chat)).toBeUndefined();
});

test.each([
  { projectId: "other" }, { documentId: "other" }, { contentHash: "v2" }, { kind: "web" },
])("all evidence must match the exact source and receipt (%j)", extra => {
  const chat = partialReading();
  Object.assign(chat.turns[0].candidates[0].response!.externalSources![1], extra);
  expect(continuationSource(chat)).toBeUndefined();
});

test("a selection, prior answer or finished read cannot silently become a document scope", () => {
  const chat = partialReading();
  const response = chat.turns[0].candidates[0].response!;
  const reading = response.trace!.reading!;
  reading.selection = { hash: "v1", startLine: 2, endLine: 4, startColumn: 0, endColumn: 20 };
  expect(continuationSource(chat)).toBeUndefined();
  reading.selection = null;
  response.memory = { preferences: [], history: { conversationId: "another", turnId: "earlier" }, notes: [] };
  expect(continuationSource(chat)).toBeUndefined();
  response.memory = undefined;
  reading.next = null;
  expect(continuationSource(chat)).toBeUndefined();
});

test("only the same completed space and selected branch can be resumed", () => {
  const chat = partialReading();
  const turn = chat.turns[0];
  const answer = turn.candidates[0].response!;
  const inventory = { total: 15, read: 0, skipped: 0, failed: 0, remaining: 15,
    batch: 0, estimate: 2, characters: 360, shown: 0 };
  answer.trace = { route: "local", steps: [], unread: [], inventory };
  expect(reviewContinuation(chat, true)).toBeUndefined();
  turn.sources = { projectId: "a", documentIds: [] };
  expect(reviewContinuation(chat, true)).toEqual({ projectId: "a" });
  expect(reviewContinuation(chat, false)).toBeUndefined();
  turn.sources.projectId = "outside";
  expect(reviewContinuation(chat, true)).toBeUndefined();
  turn.sources = undefined;
  answer.externalSources = [];
  expect(reviewContinuation(chat, false)).toEqual({});
  turn.selectedCandidateId = null;
  expect(reviewContinuation(chat, false)).toBeUndefined();
  turn.selectedCandidateId = "selected";
  inventory.remaining = 0;
  expect(reviewContinuation(chat, false)).toBeUndefined();
  answer.trace.inventory = { ...inventory, matches: 15, shown: 12 };
  expect(reviewContinuation(chat, false)).toEqual({});
  answer.trace.inventory.shown = 15;
  expect(reviewContinuation(chat, false)).toBeUndefined();
});

test("review cards restore independent jobs after an intervening local lookup, only within the active branch", () => {
  const chat = partialReading();
  const turn = chat.turns[0];
  turn.sources!.documentIds = [];
  const inventory = { total: 13, read: 12, skipped: 0, failed: 0, remaining: 1,
    batch: 1, estimate: 2, characters: 132, shown: 0, job: "abcdef012345" };
  const answer = turn.candidates[0].response!;
  answer.trace = { route: "local", steps: [], unread: [], inventory };
  const lookup = partialReading().turns[0];
  lookup.id = "new";
  lookup.parentTurnId = turn.id;
  lookup.candidates[0].response!.trace = { ...answer.trace,
    inventory: { ...inventory, job: "012345abcdef", matches: 13, shown: 12, remaining: 0 } };
  chat.turns.push(lookup);
  chat.activeLeafId = lookup.id;
  expect(reviewContinuation(chat, true, turn.id)).toEqual({ projectId: "a", local: false, job: inventory.job });
  expect(reviewContinuation(chat, true)).toEqual({ projectId: "a", local: true, job: "012345abcdef", documentIds: ["b"] });
  lookup.parentTurnId = null;
  expect(reviewContinuation(chat, true, turn.id)).toBeUndefined();
  lookup.parentTurnId = turn.id;
  lookup.candidates[0].response!.trace.inventory!.job = inventory.job;
  expect(reviewContinuation(chat, true, turn.id)).toBeUndefined();
});
