import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { Agent } from "@earendil-works/pi-agent-core";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import { obj, str } from "@earendil-works/pi-schema";
import { cases, fixture } from "./fixtures.mjs";

globalThis.fetch = () => { throw new Error("live HTTP is disabled in this comparison"); };
const model = { id: "script", name: "Script", api: "openai-completions", provider: "fixture", baseUrl: "https://fixture.invalid", reasoning: false, input: ["text"], contextWindow: 4096, maxTokens: 128 };
const declarations = {
  search_sources: obj({ query: str() }),
  read_source: obj({ ref: str() }),
  propose_tasks: obj({ ref: str(), title: str() }),
};

async function pi(scenario) {
  const host = fixture(scenario);
  const tools = Object.entries(declarations).map(([name, parameters]) => ({
    name, label: name, description: name, parameters,
    async execute(_id, args) {
      const result = host.execute(name, args);
      if (host.receipt.status === "cancelled") agent.abort();
      return { content: [{ type: "text", text: JSON.stringify(result) }] };
    },
  }));
  const agent = new Agent({
    initialState: { model, systemPrompt: "工具调用回放", tools },
    toolExecution: "sequential",
    getApiKey: () => undefined,
    finishTurn: () => host.permitRequest() ? undefined : { action: "end" },
    streamFn: (_model, context) => {
      const last = context.messages.at(-1);
      const input = last?.role === "toolResult" ? JSON.parse(last.content[0].text) : null;
      const call = host.next(input);
      const reason = call ? "toolUse" : "stop";
      const message = {
        role: "assistant", api: model.api, model: model.id, provider: model.provider,
        timestamp: 0, stopReason: reason,
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        content: call ? [{ type: "toolCall", id: "call-" + host.receipt.requests, name: call.name, arguments: call.args }] : [{ type: "text", text: "完成" }],
      };
      const stream = createAssistantMessageEventStream();
      stream.push({ type: "done", reason, message });
      stream.end();
      return stream;
    },
  });
  await agent.prompt("根据当前笔记整理待办。");
  if (scenario.extendOnContinue) {
    host.resume();
    await agent.continue();
  }
  assert.equal(agent.state.errorMessage, undefined);
  return host.receipt;
}

async function native(binary, scenario) {
  const host = fixture(scenario);
  const child = spawn(binary, [], { stdio: ["pipe", "pipe", "inherit"], env: {} });
  const done = once(child, "exit");
  try {
    for await (const line of createInterface({ input: child.stdout })) {
      const [verb, json] = line.split("\t");
      const value = JSON.parse(json);
      let kind, result;
      if (verb === "NEXT") {
        if (host.permitRequest()) {
          result = host.next(value);
          kind = result ? "TOOL" : "DONE";
        } else {
          kind = host.receipt.status === "request-limit" && scenario.extendOnContinue ? "PAUSE" : "STOP";
        }
      } else if (verb === "RESUME") {
        host.resume();
        kind = "GRANTED";
      } else {
        assert.equal(verb, "CALL");
        result = host.execute(value.name, value.args);
        kind = host.receipt.status === "running" ? "RESULT" : "STOP";
      }
      child.stdin.write(kind + "\t" + JSON.stringify(result ?? null) + "\n");
    }
    assert.equal((await done)[0], 0);
  } finally {
    child.stdin.end();
    if (child.exitCode === null) child.kill();
  }
  return host.receipt;
}

const dir = mkdtempSync(join(tmpdir(), "inkstone-loop-"));
const binary = join(dir, process.platform === "win32" ? "reference.exe" : "reference");
try {
  const built = spawnSync("rustc", ["--edition=2021", fileURLToPath(new URL("./reference.rs", import.meta.url)), "-o", binary], { stdio: "inherit" });
  if (built.error) throw built.error;
  assert.equal(built.status, 0);
  const results = [];
  for (const scenario of cases) {
    const reference = await native(binary, scenario);
    const actual = await pi(scenario);
    assert.deepEqual(actual, reference, scenario.id);
    assert.deepEqual([actual.status, actual.requests, actual.calls.length, actual.drafts, actual.resumes],
      [scenario.status, scenario.requests, scenario.tools, scenario.drafts ?? 0, scenario.resumes ?? 0], scenario.id);
    results.push({ case: scenario.id, status: actual.status, requests: actual.requests, tools: actual.calls.length, drafts: actual.drafts, resumes: actual.resumes });
  }
  console.log(JSON.stringify({ pi: "1.8.0", transport: "script", results }, null, 2));
} finally {
  rmSync(dir, { recursive: true, force: true });
}
