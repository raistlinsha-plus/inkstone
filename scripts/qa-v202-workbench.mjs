// Run against the built web UI served on loopback. No local library, real API or clipboard.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { installV07Fixture } from "./testing/v07-fixture.mjs";

const require = createRequire(import.meta.url);
const { chromium } = require(
  process.env.INKSTONE_QA_PLAYWRIGHT || "playwright-core",
);
const url = new URL(process.env.INKSTONE_QA_URL || "http://127.0.0.1:1420/");
assert.equal(url.hostname, "127.0.0.1");
const browser = await chromium.launch({
  executablePath:
    process.env.INKSTONE_QA_CHROME ||
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
});

async function verify(width, colorScheme) {
  const page = await browser.newPage({
    viewport: { width, height: 740 },
    colorScheme,
    locale: "zh-CN",
  });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/*", (route) => {
    if (new URL(route.request().url()).origin === url.origin)
      return route.continue();
    errors.push("External request");
    return route.abort();
  });
  await page.addInitScript(`if (window === window.top) {
    (${installV07Fixture.toString()})();
    localStorage.setItem("inkstone:language", "zh-CN");
    localStorage.setItem("inkstone:panel-open", "false");
    Object.defineProperty(navigator, "clipboard", {
      value: {writeText: async text => { window.testCopy = text; }}
    });
    const api = window.__TAURI_INTERNALS__;
    const base = api.invoke;
    api.invoke = async (command, args) => {
      if (command === "quit_guard_ready") return;
      if (command === "question_needs_document") return false;
      if (["brief_impacts", "wiki_document_reviews", "image_generation_conversation"].includes(command)) return [];
      if (command === "space_answer_rules") return {revision: 0, previous: null, rules: {
        model:"", prompt:"", mode:"", readingMode:"auto", allowWeb:true,
        recall:60, limit:12, perDocument:12, wiki:true, expandParents:true,
        deduplicate:true, minScore:null, templates:[], testQuestions:[]
      }};
      return base(command, args);
    };
  }`);
  await page.goto(url.href);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const layout = [];
  for (const [name, selector] of [
    ["AI 问答", ".assistant-toolbar"],
    ["我的文档", ".editor-toolbar"],
    ["任务", ".task-desk-head"],
    ["日历", ".calendar-workbench-heading"],
    ["AI 问答", ".assistant-toolbar"],
  ]) {
    await page
      .locator(".space-nav")
      .getByRole("button", { name, exact: true })
      .click();
    const bar = page.locator(selector + ".workbench-page-bar");
    await bar.waitFor();
    const { y, height } = await bar.boundingBox();
    layout.push([y, height]);
    assert.equal(
      await bar.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      true,
      name,
    );
    assert.deepEqual(layout.at(-1), layout[0], name + " toolbar");
  }
  const input = page.locator(".general-composer textarea");
  const question = "比较甲乙方案的人数";
  await input.fill(question);
  await button("发送问题").click();
  const copy = button("复制回答");
  await copy.waitFor();
  await page.mouse.move(1, 1);
  await input.focus();
  // The browser considers elements at opacity zero visible. Inspect each ancestor.
  const opacity = (element) => {
    for (let node = element; node; node = node.parentElement)
      if (getComputedStyle(node).opacity === "0") return false;
    return true;
  };
  assert.equal(await copy.evaluate(opacity), true);
  const sibling = page.locator(".chat-action-row > button").nth(1);
  const before = await sibling.boundingBox();
  await copy.click();
  await page.waitForFunction(() => window.testCopy?.includes("甲方案"));
  assert.deepEqual(await sibling.boundingBox(), before);
  const actions = page.locator(".chat-question-actions button");
  const visible = async () =>
    Promise.all((await actions.all()).map((item) => item.evaluate(opacity)));
  const count = await actions.count();
  assert.ok(count >= 2);
  await page.mouse.move(1, 1);
  await input.focus();
  assert.deepEqual(await visible(), Array(count).fill(false));
  await page.locator(".assistant-question").hover();
  assert.deepEqual(await visible(), Array(count).fill(true));
  await page.mouse.move(1, 1);
  await button("复制问题").focus();
  assert.deepEqual(await visible(), Array(count).fill(true));
  await page.keyboard.press("Enter");
  await page.waitForFunction(
    (expected) => window.testCopy === expected,
    question,
  );
  assert.deepEqual(errors, []);
  assert.deepEqual(
    await page.evaluate(() => window.__INKSTONE_QA_UNKNOWN__),
    [],
  );
  await page.close();
  console.log("Workbench layout and copy passed", width, colorScheme, layout);
}

try {
  await verify(1440, "light");
  await verify(1024, "dark");
} finally {
  await browser.close();
}
