// Run against a loopback production build with a synthetic library. No real IPC.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { installV07Fixture } from "./testing/v07-fixture.mjs";

const { chromium } = createRequire(import.meta.url)(
  process.env.INKSTONE_QA_PLAYWRIGHT || "playwright-core",
);
const url = new URL(process.env.INKSTONE_QA_URL || "http://127.0.0.1:1420/");
assert.equal(url.hostname, "127.0.0.1");
const browser = await chromium.launch({
  executablePath:
    process.env.INKSTONE_QA_CHROME ||
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
});

async function verify(width, height, timezoneId, colorScheme) {
  const page = await browser.newPage({
    viewport: { width, height },
    timezoneId,
    locale: "zh-CN",
    colorScheme,
  });
  const errors = [];
  page.setDefaultTimeout(4200);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/*", (route) => {
    if (new URL(route.request().url()).origin === url.origin)
      return route.continue();
    errors.push("External request");
    return route.abort();
  });
  await page.addInitScript(`if(window === window.top) {
    (${installV07Fixture.toString()})();
    localStorage.setItem("inkstone:language","zh-CN");
    localStorage.setItem("inkstone:appearance","${colorScheme}");
    localStorage.setItem("inkstone:panel-open","false");
    const api = window.__TAURI_INTERNALS__;
    const base = api.invoke;
    const tasks = Array.from({length:9},(_,i) => "- [ ] 筹备阅读会 " + (i+1) +
      " <!--inkstone-task:v1 " + JSON.stringify({id:crypto.randomUUID(),due:"2026-08-10"})+"-->");
    api.invoke = async (command, args) => {
      if(command==="quit_guard_ready") return;
      if(command==="task_origin") return null;
      if(["brief_impacts","wiki_document_reviews","image_generation_conversation"].includes(command)) return [];
      if(command==="space_answer_rules") return {revision:0,previous:null,rules:{
        model:"",prompt:"",mode:"",readingMode:"auto",allowWeb:true,recall:60,limit:12,
        perDocument:12,wiki:true,expandParents:true,deduplicate:true,minScore:null,templates:[],testQuestions:[]
      }};
      const result=await base(command,args);
      if(command==="calendar_list") result.documents[0].content=tasks.join("\\n");
      return result;
    };
  }`);
  try {
    await page.goto(url.href);
    const button = (name) => page.getByRole("button", { name, exact: true });
    const queue = page.locator(".schedule-queue");
    const grid = page.locator(".inkstone-month");
    const cell = (date) =>
      grid.locator('[role=cell][data-date="' + date + '"]');
    await page
      .locator(".space-nav")
      .getByRole("button", { name: "日历", exact: true })
      .click();
    await queue.waitFor();
    await button("月历").click();
    await page.getByLabel("日历操作").click();
    await page.getByLabel("日历转到日期").fill("2026-08-10");
    await page.keyboard.press("Escape");
    const target = cell("2026-08-17");
    await target.waitFor();
    const aligned = async () => {
      const q = await queue.boundingBox();
      const m = await grid.boundingBox();
      assert.equal(q.x, m.x);
      assert.equal(q.width, m.width);
      assert.equal(q.y + q.height, m.y);
      assert.equal(
        await queue.evaluate((el) => getComputedStyle(el).borderBottomWidth),
        "0px",
      );
      assert.equal(
        await grid.evaluate((el) => getComputedStyle(el).borderTopWidth),
        "1px",
      );
      assert.equal(
        await grid.evaluate((el) => el.clientWidth >= el.scrollWidth - 1),
        true,
      );
      assert.equal(await grid.locator("[role=cell][data-date]").count(), 42);
    };
    await aligned();
    await cell("2026-08-10").locator('[aria-haspopup="dialog"]').click();
    const more = page.locator("[role=dialog][data-date]");
    await more.waitFor();
    await more.getByLabel("关闭", { exact: true }).waitFor();
    assert.equal(await more.locator(".calendar-task-date").count(), 9);
    await page.keyboard.press("Escape");
    await more.waitFor({ state: "hidden" });
    await queue.locator("summary").click();
    await aligned();
    const search = queue.getByRole("searchbox");
    await search.fill("阅读会 1");
    const task = queue.locator("button[data-task-key]");
    assert.equal(await task.count(), 1);
    const from = await task.boundingBox();
    const to = await target.boundingBox();
    await page.mouse.move(from.x + 20, from.y + 12);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y + to.height * 0.75, {
      steps: 18,
    });
    await page.mouse.up();
    const form = page.locator(".calendar-inspector .task-detail-form");
    await form.waitFor();
    assert.equal(
      await form.getByLabel("开始", { exact: true }).inputValue(),
      "2026-08-17 09:00",
    );
    assert.equal(
      await form.getByLabel("结束", { exact: true }).inputValue(),
      "2026-08-17 10:00",
    );
    assert.equal(
      await form.getByLabel("截止日", { exact: true }).inputValue(),
      "2026-08-10",
    );
    for (const selector of [
      ".date-field[data-clock] input",
      ".task-detail-submit button",
    ]) {
      for (const node of await form.locator(selector).all()) {
        const hit = await node.evaluate((el) => {
          const r = el.getBoundingClientRect();
          return [r.top + 4, r.bottom - 4].every((y) =>
            el.contains(document.elementFromPoint(r.x + r.width / 2, y)),
          );
        });
        assert.ok(hit, selector + " offscreen at " + width);
      }
    }
    await page.keyboard.press("Escape");
    await form.waitFor({ state: "hidden" });
    assert.equal(await queue.locator(".schedule-count").textContent(), "9");
    await search.focus();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await aligned();
    await target.getByRole("link").press("Enter");
    await page
      .locator(".inkstone-week [data-date='2026-08-17']")
      .first()
      .waitFor();
    assert.equal(await page.locator(".calendar-inspector").count(), 0);
    await button("月历").click();
    await target.waitFor();
    await page.getByLabel("筛选", { exact: true }).click();
    await page.getByLabel("显示任务").uncheck();
    await queue.waitFor({ state: "hidden" });
    assert.notEqual(
      await grid.evaluate((el) => getComputedStyle(el).borderTopLeftRadius),
      "0px",
    );
    assert.deepEqual(errors, []);
    assert.deepEqual(
      await page.evaluate(() => window.__INKSTONE_QA_UNKNOWN__),
      [],
    );
    console.log("Month passed", width, height, timezoneId, colorScheme);
  } catch (error) {
    if (process.env.INKSTONE_QA_OUT)
      await page.screenshot({
        path: process.env.INKSTONE_QA_OUT + "/failure-" + width + ".png",
      });
    throw error;
  } finally {
    await page.close();
  }
}
try {
  await verify(1180, 755, "Asia/Shanghai", "light");
  await verify(960, 640, "America/Los_Angeles", "dark");
} finally {
  await browser.close();
}
