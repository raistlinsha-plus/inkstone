// Synthetic cold and warm calendar macrobench, independent of the real library.
// Long-running IPC, storage and native WebKit costs need separate measurements.
import { createRequire } from "node:module";
import assert from "node:assert/strict";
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
const samples = Number(process.env.INKSTONE_QA_SAMPLES || 30);

function generate(count, events) {
  const timeZone = "Asia/Shanghai";
  const monday = new Date();
  monday.setDate(monday.getDate() + 1 - (monday.getDay() || 7));
  const day = (i) =>
    new Date(monday.getTime() + i * 86400000 + 8 * 3600000)
      .toISOString()
      .slice(0, 10);
  return Array.from({ length: count }, (_, i) => {
    const id = crypto.randomUUID(),
      documentId = "sample-" + i,
      title = "活动 " + i + ".md";
    const event = {
      id: crypto.randomUUID(),
      title: "日程 " + i,
      start: day(i % 14),
      end: day(1 + (i % 14)),
      timeZone,
      status: "planned",
      allDay: true,
      notes: "",
    };
    const source = {
      schema: "inkstone.calendar/v1",
      view: "month",
      id: crypto.randomUUID(),
      timeZone,
      events: [event],
    };
    const task =
      "- [ ] 任务 " +
      i +
      " <!--inkstone-task:v1 " +
      JSON.stringify({ id }) +
      "-->";
    return {
      documentId,
      title,
      path: "documents/" + documentId + "/" + title,
      hash: id,
      content:
        "# " +
        title +
        "\n\n" +
        task +
        "\n\n" +
        (i < events ? "```calendar\n" + JSON.stringify(source) + "\n```" : ""),
    };
  });
}
async function verify(width, count, events, colorScheme) {
  const page = await browser.newPage({
    viewport: { width, height: 760 },
    locale: "zh-CN",
    timezoneId: "Asia/Shanghai",
    colorScheme,
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === url.origin
      ? route.continue()
      : route.abort(),
  );
  await page.addInitScript(`if(window===window.top) {
    (${installV07Fixture.toString()})();
    localStorage.setItem("inkstone:language","zh-CN");
    localStorage.setItem("inkstone:appearance","${colorScheme}");
    localStorage.setItem("inkstone:panel-open","false");
    const api=window.__TAURI_INTERNALS__, base=api.invoke, data=(${generate.toString()})(${count},${events});
    api.invoke=async (command,args)=>{
      if(command==="quit_guard_ready")return;
      if(command==="task_origin")return null;
      if(["brief_impacts","wiki_document_reviews","image_generation_conversation"].includes(command))return [];
      if(command==="calendar_list")return {documents:structuredClone(data),warnings:[]};
      return base(command,args);
    };
  }`);
  await page.goto(url.href, { timeout: 45000 });
  page.setDefaultTimeout(12000);
  const nav = (name) =>
    page.locator(".space-nav").getByRole("button", { name, exact: true });
  const results = [];
  try {
    for (let i = 0; i <= samples; i++) {
      if (i) {
        await nav("任务").click();
        await page.waitForSelector(".task-workspace .task-quick-entry");
        await page.waitForFunction(
          () => !document.querySelector(".project-calendar"),
        );
      }
      await page.evaluate((expected) => {
        window.timing = new Promise((resolve, reject) => {
          const clicked = () => {
            const start = performance.now(),
              timing = {};
            const check = () => {
              const elapsed = Math.round((performance.now() - start) * 10) / 10;
              if (
                document.querySelector(
                  '.space-nav [aria-label="日历"][aria-current="page"]',
                )
              )
                timing.navigation ??= elapsed;
              const primary = document.querySelector(
                ".project-calendar button.calendar-primary:not(:disabled)",
              );
              if (primary) {
                const box = primary.getBoundingClientRect();
                if (
                  box.width > 0 &&
                  primary.contains(
                    document.elementFromPoint(
                      box.x + box.width / 2,
                      box.y + box.height / 2,
                    ),
                  )
                )
                  timing.interactive ??= elapsed;
              }
              if (
                document.querySelector(
                  ".project-calendar .calendar-regular-event",
                ) &&
                Number(
                  document.querySelector(".schedule-count")?.textContent,
                ) === expected
              )
                timing.content ??= elapsed;
              if (Object.keys(timing).length === 3) resolve(timing);
              else if (elapsed > 10000)
                reject(
                  Error(
                    JSON.stringify({
                      timing,
                      items:
                        document.querySelector(".schedule-count")?.textContent,
                      events: document.querySelectorAll(
                        ".calendar-regular-event",
                      ).length,
                      failure:
                        document.querySelector("[role=alert]")?.innerText,
                    }),
                  ),
                );
              else requestAnimationFrame(check);
            };
            requestAnimationFrame(check);
          };
          document
            .querySelector('.space-nav [aria-label="日历"]')
            .addEventListener("click", clicked, { capture: true, once: true });
        });
      }, count);
      await nav("日历").click();
      const timing = await page.evaluate(() => window.timing);
      if (!i) console.log({ cold: timing, width, count, events, colorScheme });
      else results.push(timing);
      await page.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      );
    }
    const p95 = Object.fromEntries(
      Object.keys(results[0]).map((key) => [
        key,
        results.map((v) => v[key]).sort((a, b) => a - b)[
          Math.ceil(samples * 0.95) - 1
        ],
      ]),
    );
    console.log({ samples, p95, width, count, events, colorScheme });
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}
try {
  await verify(960, 10, 4, "dark");
  await verify(1320, 1000, 200, "light");
} finally {
  await browser.close();
}
