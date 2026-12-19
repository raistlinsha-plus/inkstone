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
  page.setDefaultTimeout(10000);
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
    let content=(${timelineData.toString()})();
    let hash;
    window.saves=[];
    api.invoke = async (command, args) => {
      if(command==="quit_guard_ready") return;
      if(command==="task_origin") return null;
      if(["brief_impacts","wiki_document_reviews","image_generation_conversation"].includes(command)) return [];
      if(command==="space_answer_rules") return {revision:0,previous:null,rules:{
        model:"",prompt:"",mode:"",readingMode:"auto",allowWeb:true,recall:60,limit:12,
        perDocument:12,wiki:true,expandParents:true,deduplicate:true,minScore:null,templates:[],testQuestions:[]
      }};
      if(command==="calendar_save"){
        if(args.expectedHash!==hash)throw Error("stale file");
        window.saves.push(content=args.content);
        return {hash:hash=crypto.randomUUID(), indexStale:false};
      }
      const result=await base(command,args);
      if(command==="calendar_list"){
        const doc={documentId:"club",path:"读书会.md",title:"读书会.md",hash:"initial"}; result.documents=[doc];
        doc.content=content;
        doc.hash=hash??=doc.hash;
      }
      return result;
    };
  }`);
  try {
    await page.clock.setFixedTime(new Date("2026-12-16T11:20:00+08:00"));
    await page.goto(url.href, { timeout: 45000 });
    const button = (name) => page.getByRole("button", { name, exact: true });

    await page
      .locator(".space-nav")
      .getByRole("button", { name: "任务", exact: true })
      .click();
    await button("甘特").click();
    const bar = page.locator(".tl-bar").first();
    await bar.waitFor();
    console.log(width, await page.locator(".tl-title").allTextContents());
    await page.screenshot({ path: `artifacts/v261/timeline/${width}.png` });
    assert.equal(await page.locator(".tl-empty").count(), 2);
    const grip = await bar.boundingBox();
    const track = await page.locator(".tl-track").first().boundingBox();
    const drag = async (cancel) => {
      await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
      await page.mouse.down();
      await page.mouse.move(
        grip.x + grip.width / 2 + track.width / 7,
        grip.y + grip.height / 2,
        { steps: 5 },
      );
      await page.locator(".tl-bar[data-drag=true]").waitFor();
      if (cancel) await page.keyboard.press("Escape");
      await page.mouse.up();
    };
    const prior = await bar.getAttribute("aria-label");
    await drag(true);
    assert.equal(await page.evaluate(() => window.saves.length), 0);
    await drag(false);
    await page.waitForFunction(() => window.saves.length === 1);
    assert.notEqual(await bar.getAttribute("aria-label"), prior);
    await button("撤销上次修改").click();
    await page.waitForFunction(() => window.saves.length === 2);
    assert.equal(await bar.getAttribute("aria-label"), prior);
    const resize = await bar.locator('i[data-adjust="end"]').boundingBox();
    await page.mouse.move(
      resize.x + resize.width / 2,
      resize.y + resize.height / 2,
    );
    await page.mouse.down();
    await page.mouse.move(
      resize.x + resize.width / 2 + track.width / 7,
      resize.y + resize.height / 2,
      { steps: 4 },
    );
    await page.mouse.up();
    await page.waitForFunction(() => window.saves.length === 3);
    assert.equal(await bar.textContent(), "4 天");
    await button("撤销上次修改").click();
    await page.waitForFunction(() => window.saves.length === 4);
    const empty = page.locator(".tl-empty").first();
    await empty.scrollIntoViewIfNeeded();
    const pending = await empty.boundingBox();
    await page.mouse.move(pending.x + 10, pending.y + pending.height / 2);
    await page.mouse.down();
    await page.mouse.move(
      pending.x + 10 + (track.width * 2) / 7,
      pending.y + pending.height / 2,
      { steps: 4 },
    );
    await page.mouse.up();
    await page.waitForFunction(() => window.saves.length === 5);
    assert.equal(await page.locator(".tl-empty").count(), 1);
    await button("撤销上次修改").click();
    await page.waitForFunction(() => window.saves.length === 6);
    const lastPlan = () =>
      page.evaluate(() => {
        const plans = [
          ...window.saves
            .at(-1)
            .matchAll(/inkstone-plan:v1 [\da-f-]+ ([\d-]{10}) ([\d-]{10})/g),
        ];
        return plans.at(-1).slice(1);
      });
    const rowY = pending.y + pending.height / 2;
    const atDay = (n) => track.x + ((n + 0.5) * track.width) / 7;
    const axisDays = await page
      .locator(".tl-head .tl-cell")
      .evaluateAll((nodes) => nodes.map((n) => n.title.slice(-10)));
    await page.mouse.click(atDay(2), rowY);
    await page.waitForFunction(() => window.saves.length === 7);
    assert.deepEqual(await lastPlan(), [axisDays[2], axisDays[2]]);
    assert.equal(await page.getByRole("dialog").count(), 0);
    await button("撤销上次修改").click();
    await page.waitForFunction(() => window.saves.length === 8);
    const range = async (cancel) => {
      await page.mouse.move(atDay(5), rowY);
      await page.mouse.down();
      await page.mouse.move(atDay(2), rowY, { steps: 6 });
      await page.locator(".tl-bar[data-drag=true]").waitFor();
      await page.mouse.move(atDay(2), rowY);
      await page.screenshot({
        path: `artifacts/v261/timeline/${width}-range.png`,
      });
      if (cancel) await page.keyboard.press("Escape");
      await page.mouse.up();
    };
    await range(true);
    assert.equal(await page.evaluate(() => window.saves.length), 8);
    await range(false);
    await page.waitForFunction(() => window.saves.length === 9);
    assert.deepEqual(await lastPlan(), [axisDays[2], axisDays[5]]);
    assert.equal(await page.getByRole("dialog").count(), 0);
    await button("撤销上次修改").click();
    await page.waitForFunction(() => window.saves.length === 10);
    const titles = () => page.locator(".tl-title").allTextContents();
    const names = await titles();
    const handles = page.locator(".tl-grip");
    const first = await handles.first().boundingBox();
    const handle = await handles.nth(3).boundingBox();
    await page.mouse.move(handle.x + 6, handle.y + 10);
    await page.mouse.down();
    await page.mouse.move(first.x + 6, first.y + 4, { steps: 10 });
    await page.locator(".tl-row[data-drop=before]").first().waitFor();
    await page.screenshot({
      path: `artifacts/v261/timeline/${width}-order.png`,
    });
    await page.mouse.up();
    assert.equal((await titles())[0], names[3]);
    await handles.first().press("ArrowDown");
    assert.equal((await titles())[1], names[3]);
    await page.keyboard.press("ArrowDown");
    const sorted = await titles();
    assert.equal(sorted[2], names[3]);
    assert.equal(await page.evaluate(() => window.saves.length), 10);
    await page.locator(".tl-calendar").click();
    await page.locator(".calendar-task-marker").first().waitFor();
    await page.screenshot({
      path: `artifacts/v261/timeline/${width}-calendar.png`,
    });
    const shiftPlan = async (direction, expected) => {
      const event = page
        .locator(".calendar-task-date")
        .filter({
          hasText:
            direction === 1 ? "计划 · 整理书目与章节" : "计划 · 制作电子邀请函",
        })
        .first();
      await event.waitFor();
      const rect = await event.boundingBox(),
        x = rect.x + rect.width * 0.25,
        y = rect.y + rect.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(
        x + (direction * rect.width) / (direction === 1 ? 2 : 3),
        y,
        { steps: 9 },
      );
      await page.mouse.up();
      await page.waitForFunction((n) => window.saves.length === n, expected);
      const [priorText, newText] = await page.evaluate(() =>
        window.saves.slice(-2),
      );
      const oldRange = [
        axisDays[direction === 1 ? 1 : 2],
        axisDays[direction === 1 ? 2 : 4],
      ].join(" ");
      const newRange = [axisDays[direction === 1 ? 2 : 1], axisDays[3]].join(
        " ",
      );
      assert.ok(priorText.includes(oldRange));
      assert.equal(newText, priorText.replace(oldRange, newRange));
    };
    await shiftPlan(1, 11);
    await page
      .locator(".calendar-view-tabs")
      .getByRole("button", { name: "月历" })
      .click();
    await page.locator(".inkstone-month").waitFor();
    await shiftPlan(-1, 12);
    await page.screenshot({
      path: `artifacts/v261/timeline/${width}-month-calendar.png`,
    });
    await page
      .locator(".calendar-view-tabs")
      .getByRole("button", { name: "甘特" })
      .click();
    await bar.waitFor();
    assert.deepEqual(await titles(), sorted);
    await page.getByLabel("任务排序").selectOption("date");
    await button("撤销上次修改").click();
    await page.waitForFunction(() => window.saves.length === 13);
    await button("撤销上次修改").click();
    await page.waitForFunction(() => window.saves.length === 14);
    assert.equal(
      await page.evaluate(() => window.saves.at(-1) === window.saves[9]),
      true,
    );
    assert.deepEqual(await titles(), names);
    await page.locator(".tl-empty").first().press("Enter");
    await page.getByLabel("计划开始日").first().waitFor();
    await page.screenshot({
      path: `artifacts/v261/timeline/${width}-edit.png`,
    });
    await page.keyboard.press("Escape");
    await button("周").click();
    assert.equal(await page.locator(".tl-head .tl-cell").count(), 4);
    await button("月").click();
    assert.equal(await page.locator(".tl-head .tl-cell").count(), 3);
    await page.screenshot({
      path: `artifacts/v261/timeline/${width}-month.png`,
    });
    const markers = await page
      .locator(".tl-row:has(.tl-marker.follow) .tl-marker")
      .evaluateAll((buttons) =>
        buttons.map((b) => b.getBoundingClientRect().x),
      );
    if (markers.length === 2)
      assert.ok(Math.abs(markers[1] - markers[0]) >= 13);
    await button("看板").click();
    await page.locator(".task-card").first().waitFor();
    await button("列表").click();
    assert.deepEqual(errors, []);
    console.log(width, "passed");
  } catch (e) {
    console.log(errors);
    await page.screenshot({
      path: `artifacts/v261/timeline/${width}-failed.png`,
    });
    throw e;
  } finally {
    await page.close();
  }
}
function timelineData() {
  const now = new Date();
  const monday = 1 - (now.getDay() || 7);
  const day = (n) => {
    const d = new Date(now);
    d.setDate(now.getDate() + monday + n);
    return [d.getFullYear(), d.getMonth() + 1, d.getDate()]
      .map((v) => String(v).padStart(2, "0"))
      .join("-");
  };
  const plans = [
    [-1, 1],
    [1, 2],
    [2, 4],
    [2, 3],
    [4, 5],
    [5, 7],
  ];
  return [
    "确定阅读会主题",
    "整理书目与章节",
    "制作电子邀请函",
    "确认分享嘉宾",
    "准备分享讲稿",
    "读书会彩排",
    "采购茶点",
    "整理现场照片",
  ]
    .map((title, i) => {
      const id = crypto.randomUUID();
      const meta = {
        id,
        due: day(i + 1),
        waiting: i === 3,
        followOn: i === 3 ? day(i) : undefined,
      };
      if (i === 2)
        meta.slot = {
          start: day(i) + "T08:00:00+08:00",
          end: day(i) + "T09:00:00+08:00",
          zone: "Asia/Shanghai",
        };
      const line =
        "- [ ] " +
        title +
        " <!--inkstone-task:v1 " +
        JSON.stringify(meta) +
        "-->";
      if (i >= plans.length) return line;
      return (
        line +
        "\n<!--inkstone-plan:v1 " +
        id +
        " " +
        day(plans[i][0]) +
        " " +
        day(plans[i][1]) +
        "-->"
      );
    })
    .join("\n");
}
try {
  await verify(960, 760, "Asia/Shanghai", "dark");
  await verify(1320, 840, "Asia/Shanghai", "light");
} finally {
  await browser.close();
}
