import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { affected, digest, reuseDecision, ids } from "./plan.mjs";
test("documentation checks do not select runtime build", () => {
  assert.deepEqual(affected(["docs/PRODUCT.md"]).stages, [
    "toolchain",
    "tooling",
    "docs",
  ]);
});
test("global, unknown, session, IPC and parser changes expand all gates", () => {
  for (const path of [
    "strange.file",
    "src/unknown.ts",
    "package-lock.json",
    "src/session.ts",
    "src/platform/ipc.ts",
    "src/parser.worker.ts",
    "src/styles.css",
  ]) {
    const s = affected([path]).stages;
    if (path.endsWith(".css"))
      assert.ok(s.includes("worker") && s.includes("build"));
    else assert.deepEqual(s, ids);
  }
});
test("embedded graph exercises and schemas run the Rust suite", () => {
  for (const path of [
    "examples/knowledge/项目计划.md",
    "src/knowledge/graph/domains.json",
  ]) {
    assert.ok(affected([path]).stages.includes("rust"));
  }
});
test("selected tests never imply a production build passed", () =>
  assert.deepEqual(affected(["src/Editor.test.tsx"]).stages, [
    "toolchain",
    "tooling",
    "frontend",
    "types",
  ]));
test("framed digest notices content, missing files, deletions, configuration and outputs", async () => {
  const root = await mkdtemp(join(tmpdir(), "inkstone-verify-"));
  try {
    await mkdir(join(root, "a"));
    await writeFile(join(root, "a/x"), "a");
    const a = await digest(root, ["a"]);
    await writeFile(join(root, "a/x"), "b");
    assert.notEqual(a, await digest(root, ["a"]));
    const b = await digest(root, ["missing"]);
    await writeFile(join(root, "missing"), "");
    assert.notEqual(b, await digest(root, ["missing"]));
    await rm(join(root, "a/x"));
    assert.notEqual(a, await digest(root, ["a"]));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
test("cache cannot reuse failures, changed environment or outputs", () => {
  const p = { status: "passed", fingerprint: "a", outputHash: "b" };
  assert.equal(reuseDecision(p, "a", "b", true), "reused");
  for (const args of [
    [p, "c", "b", true],
    [p, "a", "c", true],
    [{ ...p, status: "failed" }, "a", "b", true],
    [p, "a", "b", false],
    [p, "a", "b", true, true],
  ])
    assert.notEqual(reuseDecision(...args), "reused");
});

test("App wire commands remain registered on the native boundary; shell has no direct IPC", async () => {
  const { readFile } = await import("node:fs/promises");
  const ts = (await import("typescript")).default;
  const ipc = ts.createSourceFile(
    "ipc.ts",
    await readFile(
      new URL("../../src/platform/ipc.ts", import.meta.url),
      "utf8",
    ),
    ts.ScriptTarget.Latest,
    true,
  );
  const commands = ipc.statements
    .find((n) => ts.isInterfaceDeclaration(n) && n.name.text === "Commands")
    .members.map((n) => n.name.getText(ipc));
  const lib = await readFile(
    new URL("../../src-tauri/src/lib.rs", import.meta.url),
    "utf8",
  );
  const registered = lib
    .split(".invoke_handler(main_commands(tauri::generate_handler![")[1]
    ?.split("]))")[0];
  assert.match(lib, /request\.message\.webview\(\)\.label\(\)\s*==\s*"main"\s*&&\s*dispatch\(request\)/);
  assert.ok(registered);
  for (const cmd of commands)
    assert.match(registered, new RegExp("(?:^|::|\\s)" + cmd + "(?:,|\\s|$)"));
  const { fileURLToPath } = await import("node:url");
  const { scan } = await import("./boundaries.mjs");
  const { violations, calls } = await scan(
    fileURLToPath(new URL("../../src", import.meta.url)),
  );
  assert.deepEqual(violations, []);
  const legacy = JSON.parse(
    await readFile(new URL("./legacy-ipc.json", import.meta.url), "utf8"),
  );
  for (const path of registered.replace(/\/\/.*$/gm, "").split(",")) {
    const name = path.trim().split("::").at(-1);
    if (name)
      assert.ok(
        commands.includes(name) || legacy.registeredBefore47.includes(name),
        "Declare new command in platform/ipc.ts: " + name,
      );
  }
  for (const { file, kind, name, expression } of calls) {
    if (kind === "typed") continue;
    const allowed = legacy.callsBefore47[file] ?? [];
    const index = allowed.indexOf(name ?? expression);
    assert.notEqual(
      index,
      -1,
      "Route native call through platform/ipc.ts: " +
        file +
        " " +
        (name ?? expression),
    );
    allowed.splice(index, 1);
  }
  for (const command of [
    "configure_quick_capture",
    "return_quick_capture_focus",
    "desk_groups",
    "desk_update",
    "library_backup_estimate",
    "library_scan_page",
    "scoped_sources",
    "scoped_generate",
    "scoped_save_note",
    "assistant_ask",
    "space_answer_rules",
  ]) {
    assert.ok(commands.includes(command), command + " must have a declaration");
    assert.ok(
      calls.some((c) => c.kind === "typed" && c.name === command),
      command + " needs a typed caller",
    );
  }
});

test("shell boundary rejects direct access in production even via a renamed import", async () => {
  const { inspectModule } = await import("./boundaries.mjs");
  const inspect = (source) =>
    inspectModule("shell/subdirectory/Example.tsx", source).violations;
  for (const example of [
    'import {invoke as unsafe} from "@tauri-apps/api/core"',
    'export {invoke} from "../../platform/ipc"',
    'void import("@tauri-apps/api/event")',
    "window.localStorage.clear()",
    'globalThis["localStorage"].clear()',
  ])
    assert.ok(inspect(example).length, example);
  assert.deepEqual(
    inspect('// localStorage is forbidden\nconst message="localStorage";'),
    [],
  );
});
