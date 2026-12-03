import assert from "node:assert/strict";

const ref = "space-a/meeting@v2#L8";
const quote = "资料校对须在周四前完成。";
const search = { name: "search_sources", args: { query: "资料校对" } };
const read = { name: "read_source", args: { ref } };
const propose = { name: "propose_tasks", args: { ref, title: "校对资料" } };
const searched = { refs: [ref] };
const cited = { ref, quote };
const proposed = { proposal: "draft-1", persistedTasks: 0 };
const complete = [{ call: search }, { seen: searched, call: read }, { seen: cited, call: propose }, { seen: proposed }];
// Each script describes the provider's next response AND the tool observation
// it must receive first. Unexpected results fail the run before the next action.
export const cases = [
  { id: "complete", script: complete, status: "complete", requests: 4, tools: 3, drafts: 1 },
  { id: "direct", script: [{}], status: "complete", requests: 1, tools: 0 },
  { id: "revoke-before-read", script: complete, interrupt: "before-read", status: "revoked", requests: 2, tools: 1 },
  { id: "revoke-after-read", script: complete, interrupt: "after-read", status: "revoked", requests: 2, tools: 2 },
  { id: "stop-after-search", script: complete, interrupt: "after-search", status: "cancelled", requests: 1, tools: 1 },
  { id: "cap-requests", script: complete, maxRequests: 2, status: "request-limit", requests: 2, tools: 2 },
  { id: "pause-and-continue", script: complete, maxRequests: 2, extendOnContinue: 2, status: "complete", requests: 4, tools: 3, drafts: 1, resumes: 1 },
  { id: "cap-tools", script: complete, maxTools: 1, status: "tool-limit", requests: 2, tools: 1 },
  { id: "foreign-ref", script: [{ call: { name: "read_source", args: { ref: "space-b/private@v1#L1" } } }], status: "denied", requests: 1, tools: 0 },
  { id: "repeat-proposal", script: [...complete.slice(0, 3), { seen: proposed, call: propose }, { seen: proposed }], status: "complete", requests: 5, tools: 4, drafts: 1 },
];

export function fixture(scenario) {
  const proposals = new Map();
  const receipt = { status: "running", requests: 0, calls: [], drafts: 0, resumes: 0, transmitted: [] };
  let maxRequests = scenario.maxRequests ?? 6;
  function permitRequest() {
    if (receipt.status === "running" && receipt.requests >= maxRequests) receipt.status = "request-limit";
    return receipt.status === "running";
  }
  function resume() {
    assert.equal(receipt.status, "request-limit");
    assert.equal(receipt.resumes, 0);
    assert.ok(scenario.extendOnContinue);
    receipt.resumes++;
    maxRequests += scenario.extendOnContinue;
    receipt.status = "running";
  }
  function next(observation) {
    assert.ok(permitRequest(), "provider was called after the host stopped this run");
    const step = scenario.script[receipt.requests];
    assert.ok(step, "unexpected extra model request");
    assert.deepEqual(observation, step.seen ?? null, "model did not receive the actual tool result");
    receipt.transmitted.push(observation);
    receipt.requests++;
    if (!step.call) receipt.status = "complete";
    return step.call;
  }
  function execute(name, args) {
    if (name === "read_source" && scenario.interrupt === "before-read") receipt.status = "revoked";
    if (receipt.status !== "running") return null;
    if (receipt.calls.length >= (scenario.maxTools ?? 6)) {
      receipt.status = "tool-limit";
      return null;
    }
    if (name !== "search_sources" && args.ref !== ref) {
      receipt.status = "denied";
      return null;
    }
    let result;
    switch (name) {
      case "search_sources":
        assert.deepEqual(args, search.args);
        result = searched;
        break;
      case "read_source":
        result = cited;
        break;
      case "propose_tasks":
        assert.deepEqual(args, propose.args);
        assert.ok(receipt.calls.includes("read_source"), "proposal requires its source");
        // One durable draft per (target, source version, content); a draft cannot
        // write a task. The single-fixture ledger deliberately has no commit tool.
        const key = JSON.stringify([args.ref, args.title]);
        if (!proposals.has(key)) proposals.set(key, "draft-" + (proposals.size + 1));
        receipt.drafts = proposals.size;
        result = { proposal: proposals.get(key), persistedTasks: 0 };
        break;
      default:
        throw new Error("unexpected tool " + name);
    }
    receipt.calls.push(name);
    if (name === "read_source" && scenario.interrupt === "after-read") receipt.status = "revoked";
    if (name === "search_sources" && scenario.interrupt === "after-search") receipt.status = "cancelled";
    return result;
  }
  return { receipt, permitRequest, resume, next, execute };
}
