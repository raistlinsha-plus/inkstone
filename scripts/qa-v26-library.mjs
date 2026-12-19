// Run against a loopback production build with a synthetic library. No real IPC.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
await mkdir("artifacts/v260/creation", { recursive: true });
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
  page.setDefaultTimeout(9500);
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
    api.invoke = async (command, args) => {
      if(command==="quit_guard_ready") return;
      if(command==="task_origin") return null;
      if(["brief_impacts","wiki_document_reviews","image_generation_conversation"].includes(command)) return [];
      if(command==="space_answer_rules") return {revision:0,previous:null,rules:{
        model:"",prompt:"",mode:"",readingMode:"auto",allowWeb:true,recall:60,limit:12,
        perDocument:12,wiki:true,expandParents:true,deduplicate:true,minScore:null,templates:[],testQuestions:[]
      }};
      if(command==="library_layout") {
        window.layout ??= { folders:["活动","活动/夏季"], locations:{}, pinned:false, archived:false };
        if(args.action==="folder")window.layout.folders.push(args.value);
        return structuredClone(window.layout);
      }
      if(command==="library_create_document") {
        window.creation = args;
        const document = await base(command,args);
        window.layout.locations[document.id] = args.folder;
        return document;
      }
      return base(command,args);
    };
  }`);
  try {
    await page.goto(url.href);
    const button = (name) => page.getByRole("button", { name, exact: true });
    const item = (name) => page.getByRole("menuitem", { name, exact: true });
    const shot = async (id) =>
      page.screenshot({
        path: "artifacts/v260/creation/" + colorScheme + "-" + id + ".png",
      });
    const assertFocus = async (locator) =>
      assert(await locator.evaluate((el) => el === document.activeElement));
    const create = button("新建");
    await create.waitFor();
    await page
      .locator(".space-nav")
      .getByRole("button", { name: "我的文档", exact: true })
      .click();
    await page.locator(".library-heading").waitFor();
    assert.equal(await create.count(), 1);
    assert.equal(await button("新建空间").count(), 0);
    const row = await page
      .locator(".library-actions > button")
      .evaluateAll((buttons) =>
        buttons.map((button) => {
          const bounds = button.getBoundingClientRect();
          const icon = button.querySelector("svg").getBoundingClientRect();
          return {
            height: bounds.height,
            icon: icon.width,
            alignment: Math.abs(
              bounds.y + bounds.height / 2 - icon.y - icon.height / 2,
            ),
          };
        }),
      );
    assert.equal(row.length, 3);
    for (const metric of row) {
      assert.equal(metric.height, row[0].height);
      assert.equal(metric.icon, row[0].icon);
      assert(metric.alignment <= 1 && metric.height >= 32);
    }
    await shot("home");
    await button("当前空间").click();
    await item("新建空间").waitFor();
    assert.equal(await item("新建文件夹").count(), 0);
    await shot("spaces");
    await page.keyboard.press("Escape");
    await assertFocus(button("当前空间"));
    await create.click();
    await assertFocus(item("新建文档"));
    await shot("menu");
    await page.keyboard.press("ArrowDown");
    await assertFocus(item("新建白板"));
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog");
    const title = dialog.getByLabel("标题");
    await assertFocus(title);
    assert.equal(
      await title.evaluate((el) =>
        el.value.slice(el.selectionStart, el.selectionEnd),
      ),
      "未命名白板",
    );
    await shot("board");
    await page.keyboard.press("Escape");
    await assertFocus(create);
    await page.keyboard.press("ArrowUp");
    await assertFocus(item("生成图片"));
    await page.keyboard.press("Tab");
    await assertFocus(button("导入文档"));
    await create.click();
    await button("当前空间").click();
    await item("新建空间").waitFor();
    assert.equal(await item("新建文档").count(), 0);
    await page.keyboard.press("Escape");
    await create.click();
    await item("新建文件夹").click();
    await dialog.getByLabel("文件夹名称").fill("夏季");
    await dialog.getByLabel("创建位置").selectOption("活动");
    assert(await button("创建").isDisabled());
    await dialog.getByLabel("文件夹名称").fill("书单");
    await button("创建").click();
    await page.locator(".library-heading h1", { hasText: "书单" }).waitFor();
    await page
      .locator('button[aria-controls="workspace-context-sidebar"]')
      .click();
    assert.equal(await create.count(), 1);
    await create.click();
    const box = await page.getByRole("menu", { name: "新建" }).boundingBox();
    assert(
      box.x >= 0 && box.x + box.width <= width && box.y + box.height <= height,
    );
    await shot("collapsed");
    await item("新建文档").click();
    assert.equal(await dialog.getByLabel("创建位置").inputValue(), "活动/书单");
    await title.fill("周末计划");
    await shot("document");
    await title.press("Enter");
    await dialog.waitFor({ state: "hidden" });
    const request = await page.evaluate(() => window.creation);
    assert.deepEqual(request, {
      projectId: "qa-space",
      title: "周末计划.md",
      content: "",
      folder: "活动/书单",
    });
    await page
      .getByText("周末计划.md", { exact: true })
      .filter({ visible: true })
      .waitFor();
    assert.deepEqual(errors, []);
    console.log(width, "passed");
  } catch (e) {
    console.error(errors, (await page.locator("body").innerText()).slice(-650));
    await page.screenshot({ path: "artifacts/v260/creation/error.png" });
    throw e;
  } finally {
    await page.close();
  }
}
try {
  await verify(1320, 850, "Asia/Shanghai", "light");
  await verify(960, 730, "Asia/Shanghai", "dark");
} finally {
  await browser.close();
}
