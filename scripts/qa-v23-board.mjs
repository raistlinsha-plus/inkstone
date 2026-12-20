// Run against a loopback production build with a synthetic library. No real IPC.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
await mkdir("artifacts/v23-board", { recursive: true });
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
      if(command==="board_vision"){
        if(!args.dataUrl.startsWith("data:image/jpeg")) throw Error("Expected JPEG");
        window.sent = true;
        return "建议在日落前到达港口。";
      }
      if(command==="export_png") { window.png=args.dataUrl.startsWith("data:image/png"); return; }
      return base(command,args);
    };
  }`);
  try {
    await page.goto(url.href);
    const button = (name) => page.getByRole("button", { name, exact: true });
    await button("搜索与继续").click();
    const search = page.getByRole("combobox", { name: "查找标题或原文" });
    await search.waitFor();
    assert.equal(
      await search.evaluate((el) => getComputedStyle(el).outlineStyle),
      "none",
    );
    await page.keyboard.press("Escape");
    await button("快记").click();
    await page.getByLabel("快记正文").fill("今天看海，明天回来继续写。");
    await page.keyboard.press("Escape");
    await button("快记").click();
    assert.match(await page.getByLabel("快记正文").inputValue(), /明天回来/);
    await button("保存笔记").click();
    await page.locator(".quick-note").waitFor({ state: "hidden" });
    await page
      .locator(".space-nav")
      .getByRole("button", { name: "我的文档", exact: true })
      .click();
    await button("新建").click();
    await page.getByRole("menuitem", { name: "新建白板", exact: true }).click();
    await page.getByRole("dialog").getByRole("textbox").fill("海边周末");
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "创建" })
      .click();
    const area = page.locator(".wb-area");
    await area.waitFor();
    const docTools = page.locator(".editor-toolbar .file-actions");
    assert.equal(
      await docTools.getByRole("button", { name: "保存文件" }).count(),
      0,
    );
    assert.equal(
      await docTools.getByRole("button", { name: "问这篇文档" }).count(),
      0,
    );
    assert.equal(await button("导出 PNG").count(), 1);
    assert.equal(await button("问白板文字").count(), 1);
    await page.locator(".toast").waitFor({ state: "hidden" });
    await button("文件操作").click();
    await page.getByRole("menuitem", { name: "问这篇文档" }).waitFor();
    await page.screenshot({
      path: "artifacts/v23-board/" + width + "-files.png",
    });
    await page.getByRole("menuitem", { name: "保存文件" }).click();
    await page
      .getByRole("menu", { name: "文件操作" })
      .waitFor({ state: "hidden" });
    await page.locator(".toast").waitFor({ state: "hidden" });
    await page.screenshot({
      path: "artifacts/v23-board/" + width + "-starter.png",
    });
    await button("流程图").click();
    assert.equal(await page.locator(".wb-card").count(), 5);
    assert.equal(await page.locator("[data-wire]").count(), 5);
    await page.screenshot({
      path: "artifacts/v23-board/" + width + "-flow.png",
    });
    const nodes = page.locator(".wb-card");
    const edges = page.locator("[data-wire]");
    const rect = nodes.filter({ hasText: "设计方案" });
    const textBox = rect.locator(".wb-text");
    const before = await textBox.boundingBox();
    await rect.dblclick();
    const field = page.getByRole("textbox", { name: "卡片内容" });
    await field.waitFor();
    const metrics = await field.evaluate((el) => {
      const s = getComputedStyle(el),
        p = getComputedStyle(el.parentElement);
      return [
        el === document.activeElement,
        s.outlineStyle,
        s.borderTopWidth,
        s.boxShadow,
        s.font === p.font,
        s.textAlign === p.textAlign,
      ];
    });
    assert.deepEqual(metrics, [true, "none", "0px", "none", true, true]);
    assert.deepEqual(await field.boundingBox(), before);
    await page.screenshot({
      path: "artifacts/v23-board/" + width + "-inline.png",
      caret: "initial",
    });
    // Composition confirmation on macOS must not finish the edit.
    await field.dispatchEvent("compositionstart");
    await page.keyboard.press("Escape");
    assert.equal(
      await field.evaluate((el) => el === document.activeElement),
      true,
    );
    await field.evaluate((el) => {
      el.dispatchEvent(
        new CompositionEvent("compositionend", { bubbles: true }),
      );
      const key = {
        key: "Enter",
        metaKey: true,
        bubbles: true,
        cancelable: true,
      };
      el.dispatchEvent(new KeyboardEvent("keydown", key));
      el.dispatchEvent(new KeyboardEvent("keyup", key));
    });
    assert.equal(await field.count(), 1);
    await page.keyboard.press("Escape");
    await field.waitFor({ state: "hidden" });
    assert.deepEqual(await textBox.boundingBox(), before);
    await button("专注模式").click();
    assert.ok((await area.boundingBox()).width > width - 5);
    await button("小地图").click();
    await page.locator(".wb-map").waitFor();
    await button("小地图").click();
    await button("退出专注").click();
    await nodes.first().click();
    await page.locator(".wb-card[data-picked] [data-port=bottom]").click();
    await page.locator(".wb-card textarea").fill("新分支");
    await page.keyboard.press("Escape");
    assert.equal(await nodes.count(), 6);
    assert.equal(await edges.count(), 6);
    await page.screenshot({
      path: "artifacts/v23-board/" + width + "-branch.png",
    });
    const drag = async (from, to) => {
      const a = await from.boundingBox(),
        b = await to.boundingBox();
      await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
      await page.mouse.down();
      await page.mouse.move(b.x + 3, b.y + b.height / 2, { steps: 18 });
      await page.mouse.up();
    };
    await drag(
      page.locator(".wb-card[data-picked] [data-port=right]"),
      nodes.nth(4),
    );
    assert.equal(await edges.count(), 7);
    const end = page.locator("[data-endpoint=to]");
    const dest = await nodes.nth(2).boundingBox();
    await drag(end, nodes.nth(2));
    assert.ok(Math.abs((await end.boundingBox()).x + 8 - dest.x) < 2);
    await button("取消选择").click();
    await area.focus();
    await page.keyboard.press("Control+a");
    await page.keyboard.press("Control+d");
    assert.equal(await nodes.count(), 12);
    assert.equal(await edges.count(), 14);
    await page.keyboard.press("Control+z");
    assert.equal(await nodes.count(), 6);
    await button("撤销").click(); // reconnect
    await button("撤销").click(); // second connector
    await button("撤销").click(); // label
    await button("撤销").click(); // branch
    await button("撤销").click(); // template
    assert.equal(await nodes.count(), 0);
    await page.getByTitle("原始大小", { exact: true }).click();
    const insert = async (x, y, text) => {
      await area.dblclick({ position: { x, y } });
      await field.fill(text);
      const writing = await field.boundingBox();
      await page.keyboard.press("Escape");
      assert.deepEqual(
        await page.locator(".wb-card[data-picked] .wb-text").boundingBox(),
        writing,
      );
    };
    const { width: w, height: h } = await area.boundingBox();
    await area.focus();
    await page.keyboard.press("r");
    await area.click({ position: { x: w / 2, y: h / 2 } });
    const centered = page.locator('.wb-card[data-shape="rect"][data-editing]');
    await centered.waitFor();
    await page.mouse.move(1, 1);
    await page.screenshot({
      path: "artifacts/v23-board/" + width + "-new-rect.png",
      caret: "initial",
    });
    await field.fill("准备材料\n检查清单");
    const lines = await field.boundingBox();
    assert.equal(
      await field.evaluate((el) => el.clientHeight === el.scrollHeight),
      true,
    );
    await page.screenshot({
      path: "artifacts/v23-board/" + width + "-multiline.png",
      caret: "initial",
    });
    await page.keyboard.press("Control+Enter");
    assert.deepEqual(await nodes.locator(".wb-text").boundingBox(), lines);
    await page.keyboard.press("Delete");
    assert.equal(await nodes.count(), 0);
    await insert(
      w * 0.25,
      h * 0.35,
      "周六 · 码头出发\n黄昏前到达旧灯塔，拍下潮水。",
    );
    await insert(w * 0.75, h * 0.35, "晚餐 · 白帆小馆\n记得确认末班车。");
    const cards = page.locator(".wb-card");
    await button("薄荷").click();
    await button("更换形状").click();
    await button("改为椭圆").click();
    await page.locator(".wb-card[data-oval]").waitFor();
    await button("更换形状").click();
    await button("改为矩形").click();
    await button("图层").click();
    await button("置于顶层").click();
    await button("图层").click();
    await button("置于底层").click();
    await button("图层").click();
    await button("置于顶层").click();
    await cards.first().click();
    await button("连线").click();
    await cards.filter({ hasText: "末班车" }).click();
    await page.getByLabel("连线说明").fill("步行 10 分钟");
    await button("取消选择").click();
    await button("引用资料").click();
    await page.locator(".wb-list button").filter({ hasText: "复盘" }).click();
    await page.getByRole("button", { name: "添加引用" }).click();
    assert.equal(await cards.count(), 3);
    const boardRect = await area.boundingBox();
    const c = await cards.filter({ hasText: "复盘" }).boundingBox();
    await page.mouse.move(c.x + 15, c.y + 42);
    await page.mouse.down();
    await page.mouse.move(
      c.x + 15,
      boardRect.y + h * 0.74 - c.height / 2 + 42,
      { steps: 10 },
    );
    await page.mouse.up();
    await button("取消选择").click();
    await button("自由绘制").click();
    await page.mouse.move(boardRect.x + 85, boardRect.y + 82);
    await page.mouse.down();
    await page.mouse.move(boardRect.x + 192, boardRect.y + 101, { steps: 18 });
    await page.mouse.up();
    await page.locator('.wb-card[data-kind="ink"]').waitFor();
    await page
      .locator(".wb-strip")
      .getByRole("button", { name: "撤销" })
      .click();
    await button("选择或框选").click();
    await cards.first().click();
    await button("分组框").click();
    await page.locator('.wb-card[data-kind="frame"] textarea').waitFor();
    await page.keyboard.press("Escape");
    await page
      .locator(".wb-strip")
      .getByRole("button", { name: "撤销" })
      .click();
    assert.equal(await cards.count(), 3);
    await button("缩小").click();
    await page.getByTitle("原始大小", { exact: true }).click();
    await button("导出 PNG").click();
    assert.ok(await page.evaluate(() => window.png));
    await page.screenshot({ path: "artifacts/v23-board/" + width + ".png" });
    await button("看图提问").click();
    await page.locator(".wb-vision img").waitFor();
    assert.equal(await page.evaluate(() => !!window.sent), false);
    await page.screenshot({
      path: "artifacts/v23-board/" + width + "-vision.png",
    });
    await button("确认发送").click();
    await button("保留为卡片").click();
    assert.equal(await cards.count(), 4);
    await page
      .locator(".wb-strip")
      .getByRole("button", { name: "撤销" })
      .click();
    assert.equal(await cards.count(), 3);
    await page
      .locator(".wb-strip")
      .getByRole("button", { name: "重做" })
      .click();
    assert.equal(await cards.count(), 4);
    await page.keyboard.press("Control+s");
    await button("源码").click();
    await docTools.getByRole("button", { name: "问这篇文档" }).waitFor();
    await docTools.getByRole("button", { name: "保存文件" }).waitFor();
    await button("白板").click();
    await cards.nth(3).waitFor();
    await cards.filter({ hasText: "末班车" }).click();
    await button("用选区创作").click();
    await page.locator(".studio-nav").waitFor();
    const idea = await page
      .locator('[role="dialog"] textarea')
      .evaluateAll((es) => es.map((e) => e.value).join(""));
    assert.match(idea, /末班车/);
    assert.doesNotMatch(idea, /潮水/);
    await page
      .locator("[role=dialog]")
      .getByRole("button", { name: "关闭", exact: true })
      .click();
    await button("问选区文字").click();
    const preview=await page.getByRole("region", {name:"待发送文字"}).innerText();
    assert.match(preview,/末班车/);
    assert.doesNotMatch(preview,/潮水/);
    await button("转到问答草稿").click();
    const draft = await page
      .locator("textarea")
      .evaluateAll((es) => es.map((e) => e.value).join(""));
    assert.match(draft, /末班车/);
    assert.equal(
      await page.locator(".composer-web-toggle input").isChecked(),
      false,
    );
    assert.doesNotMatch(draft, /潮水/);
    assert.deepEqual(errors, []);
    console.log(width, "passed");
  } catch (e) {
    console.error(errors, (await page.locator("body").innerText()).slice(-650));
    await page.screenshot({ path: "artifacts/v23-board/error.png" });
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
