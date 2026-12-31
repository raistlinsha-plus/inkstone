// Run on a loopback production build. Rust fixture tests cover retrieval,
// this harness exercises the rendered timeline with isolated IPC responses.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { installV07Fixture } from "./testing/v07-fixture.mjs";

const { chromium } = createRequire(import.meta.url)(
  process.env.INKSTONE_QA_PLAYWRIGHT || "playwright-core",
);
const url = new URL(process.env.INKSTONE_QA_URL || "http://127.0.0.1:1420/");
assert.equal(url.hostname, "127.0.0.1");
const out = process.env.INKSTONE_QA_LOOKUP_OUT || "artifacts/v360/lookup";
await mkdir(out, { recursive: true });
const browser = await chromium.launch({
  executablePath:
    process.env.INKSTONE_QA_CHROME ||
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
});

function install({ en, colorScheme }) {
  localStorage.setItem("inkstone:language", en ? "en" : "zh-CN");
  localStorage.setItem("inkstone:appearance", colorScheme);
  localStorage.setItem("inkstone:panel-open", "false");
  Object.defineProperty(navigator, "clipboard", {
    value: {
      writeText: async (text) => {
        window.clip = text;
      },
    },
  });
  window.addEventListener("DOMContentLoaded", () => {
    const api = window.__TAURI_INTERNALS__;
    const base = api.invoke;
    const source = (i, title, excerpt) => ({
      kind: "document",
      projectId: "inbox",
      documentId: "doc-" + i,
      id: "doc-" + i + ":1-2",
      contentHash: "a".repeat(64),
      citation: i,
      excerpt,
      label: title,
    });
    const project = source(
      1,
      "项目计划.md",
      "项目：北岸阅读计划\n负责人：许青",
    );
    const member = source(2, "成员档案一.md", "人物：许青（U-03）");
    const other = source(
      3,
      "成员档案二·原文很长时也不能挤压身份选择按钮.md",
      "人物：许青（U-04）",
    );
    const result = (retrievalMode, text, externalSources) => ({
      retrievalMode,
      text,
      externalSources,
      finishReason: retrievalMode === "local-choice" ? "no_evidence" : "stop",
      sources: [],
      trace: { route: "local", steps: [], unread: [] },
      warning: null,
      model: "",
      rerankStatus: "not-requested",
      chartWarnings: [],
      rejectedCharts: [],
    });
    const choices = result(
      "local-choice",
      en
        ? "Which member is the project owner [1]?"
        : "北岸阅读计划的负责人是许青 [1]。应对应哪份人员记录？请核对编号，同名记录仍然分开。",
      [project, member, other],
    );
    const linked = result(
      "local-link",
      en
        ? "Xu works at **Egret** [2].\n\nCoastal plan [1] → Xu (U-03) → Egret [2]"
        : "许青在**白鹭社**任职 [2]。\n\n北岸阅读计划 [1] → 许青（U-03）→ 白鹭社 [2]",
      [project, member],
    );
    const table = result(
      "local-compare",
      en
        ? "| Project | Budget | Owner |\n| --- | --- | --- |\n| Coastal reading plan [1] | CNY 1200 [1] | Xu [1] |\n| Spring [2] | Not found [2] | Li [2] |\n\n**Known subtotal · CNY 1200** (1/2)"
        : "| 项目 | 预算 | 负责人 |\n| --- | --- | --- |\n| 北岸阅读计划（P-17） [1] | 1200 元 [1] | 许青 [1] |\n| 春日计划 [2] | 未查到 [2] | 李明 [2] |\n\n**已知小计 · 1200 元**（1/2）",
      [project, source(2, "春日计划.md", "项目：春日计划\n负责人：李明")],
    );
    const replies = new Map();
    api.invoke = async (command, args) => {
      if (command === "quit_guard_ready") return;
      if (command === "question_needs_document") return false;
      if (
        [
          "brief_impacts",
          "wiki_document_reviews",
          "image_generation_conversation",
        ].includes(command)
      )
        return [];
      if (command === "space_answer_rules")
        return {
          revision: 0,
          previous: null,
          rules: {
            model: "",
            prompt: "",
            mode: "",
            readingMode: "auto",
            allowWeb: true,
            recall: 60,
            limit: 12,
            perDocument: 12,
            wiki: true,
            localLookup: true,
            expandParents: true,
            deduplicate: true,
            minScore: null,
            templates: [],
            testQuestions: [],
          },
        };
      if (command === "local_lookup_choose") {
        window.choice = args;
        if (args.index !== 1) throw Error("source changed");
        return result(
          "local-link",
          en
            ? "Using this record only, Xu [1] works at Egret [2]."
            : "按本次选中的人员资料，许青 [1] 的任职单位是白鹭社 [2]。",
          [project, member],
        );
      }
      const value = await base(command, args);
      if (command === "assistant_ask") {
        const turn = value.turns.at(-1);
        replies.set(
          turn.id,
          window.lookup === "table"
            ? table
            : window.lookup === "choice"
              ? choices
              : linked,
        );
      }
      if (Array.isArray(value?.turns)) {
        for (const turn of value.turns)
          if (replies.has(turn.id))
            turn.candidates.at(-1).response = replies.get(turn.id);
      }
      return value;
    };
  });
}

async function run(width, en, colorScheme) {
  const page = await browser.newPage({
    viewport: { width, height: 780 },
    locale: en ? "en-US" : "zh-CN",
    colorScheme,
  });
  const errors = [];
  page.setDefaultTimeout(6500);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/*", (route) => {
    if (new URL(route.request().url()).origin === url.origin)
      return route.continue();
    errors.push("External request");
    return route.abort();
  });
  const shot = (id) =>
    page.screenshot({
      path:
        out +
        "/lookup-" +
        id +
        "-" +
        width +
        "-" +
        (en ? "en" : "zh") +
        "-" +
        colorScheme +
        ".png",
    });
  await page.addInitScript(installV07Fixture, {});
  await page.addInitScript(install, { en, colorScheme });
  try {
    await page.goto(url.href);
    await page
      .locator(".space-nav")
      .getByRole("button", { name: en ? "AI assistant" : "AI 助手", exact: true })
      .click();
    const input = page.locator(".general-composer textarea");
    await input.waitFor();
    await page.evaluate(() => document.fonts.ready);
    assert.ok(
      await page.locator(".titlebar").evaluate((el) => {
        const version = el
          .querySelector(".app-version")
          .getBoundingClientRect();
        const center = el
          .querySelector(".titlebar-center")
          .getBoundingClientRect();
        const action = el
          .querySelector(".quick-search-trigger")
          .getBoundingClientRect();
        return (
          version.right <= center.left + 1 && center.right <= action.left + 1
        );
      }),
      "Version, space name and actions must not overlap",
    );

    const ask = async (kind, text) => {
      await page.evaluate((k) => {
        window.lookup = k;
      }, kind);
      await input.fill(text);
      await page
        .getByRole("button", {
          name: en ? "Send question" : "发送问题",
          exact: true,
        })
        .click();
    };
    await ask(
      "table",
      en ? "Compare budgets and owners" : "对比所选项目的预算和负责人",
    );
    const table = page.locator(".chat-reply[data-comparison] .preview-table");
    await table.waitFor();
    assert.equal(await table.locator("tbody tr").count(), 2);
    assert.ok(
      await table
        .locator("th")
        .evaluateAll((cells) =>
          cells.every((c) => c.clientWidth > 85 && c.clientHeight < 70),
        ),
    );
    assert.ok(
      await table.evaluate(
        (el) =>
          el.getBoundingClientRect().right <= innerWidth &&
          el.scrollWidth >= el.clientWidth,
      ),
    );
    await page.locator(".lookup-save").waitFor();
    await shot("compare");
    await ask(
      "linked",
      en ? "Where does the owner work?" : "北岸阅读计划的负责人在哪里工作？",
    );
    await page.locator(".lookup-path summary").click();
    assert.equal(
      await page.locator(".lookup-path .answer-text button").count(),
      2,
    );
    await shot("linked");
    await ask("choice", en ? "Which Xu is the owner?" : "同名人员需要重新核对");
    const panel = page.locator(".lookup-choice");
    const people = panel.locator("button[aria-pressed]");
    await people.first().waitFor();
    assert.ok(
      await people.evaluateAll(
        (buttons) =>
          buttons.length === 2 &&
          buttons.every(
            (b) => b.scrollWidth <= b.clientWidth + 1 && b.clientHeight >= 40,
          ),
      ),
    );
    await people.first().focus();
    await page.keyboard.press("Enter");
    await panel.locator(".answer-text").waitFor();
    assert.equal(await page.evaluate(() => window.choice.index), 1);
    assert.ok(
      await panel.evaluate(
        (el) =>
          el.getBoundingClientRect().right <= innerWidth &&
          el.scrollWidth <= el.clientWidth + 1,
      ),
    );
    await panel.scrollIntoViewIfNeeded();
    await page.waitForFunction(
      () =>
        document.activeElement?.getAttribute("aria-pressed") === "true" ||
        !document.activeElement?.closest(".lookup-choice"),
    );
    await shot("choice");
    const original = page
      .locator(".chat-reply")
      .last()
      .getByRole("button", {
        name: en ? "Copy answer" : "复制回答",
        exact: true,
      });
    await original.click();
    await page.waitForFunction(() => typeof window.clip === "string");
    assert.equal(
      await page.evaluate(() => /白鹭社|Egret/.test(window.clip)),
      false,
      "The preview is not the saved answer",
    );

    await people.nth(1).click();
    await panel
      .getByText(en ? /could not be verified/ : /无法核实所选资料/)
      .waitFor();
    assert.equal(await panel.locator(".answer-text").count(), 0);
    await panel.locator(".lookup-save").click();
    assert.equal(await people.nth(1).getAttribute("aria-pressed"), "false");
    assert.deepEqual(errors, []);
    console.log(width, en ? "en" : "zh", colorScheme, "ok");
  } catch (e) {
    await shot("error");
    console.error((await page.locator("body").innerText()).slice(-540));
    throw e;
  } finally {
    await page.close();
  }
}
try {
  for (const [width, en, colorScheme] of [
    [640, false, "dark"],
    [760, true, "light"],
    [660, false, "light"],
    [860, true, "dark"],
    [1220, false, "light"],
    [640, true, "dark"],
  ])
    await run(width, en, colorScheme);
} finally {
  await browser.close();
}
