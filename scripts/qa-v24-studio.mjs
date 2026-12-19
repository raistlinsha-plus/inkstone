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

function studioFixture(empty) {
  localStorage.setItem("inkstone:language", "zh-CN");
  const api = window.__TAURI_INTERNALS__,
    base = api.invoke;
  const model = {
    model: "clip-fixture",
    reference: "clip",
    baseUrl: "https://fixture.invalid/v1",
  };
  const versions = new Map(),
    jobs = new Map();
  window.studioCalls = [];
  api.invoke = async (command, args) => {
    if (
      ["image_generation_preview", "video_create", "video_check"].includes(
        command,
      )
    )
      window.studioCalls.push(command);
    if (command === "bootstrap") {
      const b = await base(command, args);
      b.settings.modelCatalog = { revision: 1, services: [], defaults: {} };
      if (empty)
        b.settings.chat = {
          ...b.settings.chat,
          model: "",
          enabled: false,
          baseUrl: "",
        };
      return b;
    }
    if (command === "quit_guard_ready") return;
    if (
      [
        "brief_impacts",
        "wiki_document_reviews",
        "image_generation_conversation",
      ].includes(command)
    )
      return [];
    if (command === "image_generation_settings")
      return {
        config: {
          model: empty ? "" : "image-fixture",
          baseUrl: empty ? "" : model.baseUrl,
          useChatKey: false,
        },
        chatEnabled: !empty,
        chatBaseUrl: "",
        hasKey: !empty,
      };
    if (command === "library_layout") return { folders: [], locations: {} };
    if (command === "image_generation_preview") {
      const c = document.createElement("canvas");
      c.width = 560;
      c.height = 320;
      const ctx = c.getContext("2d");
      ctx.fillStyle = "#dfeae2";
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.fillStyle = "#325848";
      ctx.font = "28px system-ui";
      ctx.fillText("Synthetic frame", 170, 170);
      return c.toDataURL();
    }
    if (command === "creation_put") {
      versions.set(args.id, args.version);
      return true;
    }
    if (command === "creation_list")
      return Array.from(versions, ([id, v]) => ({
        id,
        prompt: v.prompt,
        thumb: v.thumb,
        model: v.origin.model,
        createdAt: Date.now(),
      }));
    if (command === "creation_get") return versions.get(args.id);
    if (command === "video_models") return empty ? [] : [model];
    if (command === "video_create") {
      const job = {
        ...args,
        id: args.requestId,
        model: model.model,
        createdAt: Date.now(),
        status: "queued",
        hasImage: !!args.reference,
        progress: 0,
      };
      jobs.set(job.id, job);
      return job;
    }
    if (command === "video_check") {
      const job = jobs.get(args.id);
      job.status = "completed";
      job.progress = 100;
      return job;
    }
    if (command === "video_list") return Array.from(jobs.values());
    return base(command, args);
  };
}
async function verify(width, empty) {
  const page = await browser.newPage({
    viewport: { width, height: width === 960 ? 720 : 840 },
    locale: "zh-CN",
    colorScheme: width === 960 ? "dark" : "light",
  });
  const exceptions = [];
  page.on("pageerror", (e) => exceptions.push(e.message));
  page.setDefaultTimeout(8000);
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === url.origin
      ? route.continue()
      : route.abort(),
  );
  await page.addInitScript(
    "if(window===window.top){(" +
      installV07Fixture.toString() +
      ")();(" +
      studioFixture.toString() +
      ")(" +
      empty +
      ");}",
  );
  const button = (name) => page.getByRole("button", { name, exact: true });
  const check = async (label) => {
    const shell = page.locator(".studio-shell");
    await shell.waitFor();
    const ok = await shell.evaluate((node) =>
      [node, ...node.querySelectorAll(".studio-body,.studio-nav,footer")].every(
        (el) => el.scrollWidth <= el.clientWidth + 1,
      ),
    );
    assert.equal(ok, true, "studio overflow: " + label);
    if (process.env.INKSTONE_QA_OUTPUT)
      await shell.screenshot({
        path:
          process.env.INKSTONE_QA_OUTPUT +
          "/studio-" +
          width +
          "-" +
          label +
          ".png",
      });
  };
  try {
    await page.goto(url.href);
    await page
      .locator(".space-nav")
      .getByRole("button", { name: "AI 问答", exact: true })
      .click();
    if (!(await button("图片与视频").isVisible())) await button("工具").click();
    await button("图片与视频").click();
    await button("生成预览").waitFor();
    if (empty) {
      await page.getByLabel("图片描述").fill("testing");
      await check("noimage");
      assert.equal(await button("生成预览").isDisabled(), true);
      await button("视频").click();
      await page.getByLabel("视频描述").fill("测试短片");
      await button("模型设置").waitFor();
      await check("novideo");
      assert.equal(await button("核对视频请求").isDisabled(), true);
      await button("模型设置").click();
      await page.locator(".settings-modal").waitFor();
      assert.equal(await page.locator(".studio-shell").isVisible(), false);
      await page.keyboard.press("Escape");
      await page.locator(".studio-shell").waitFor();
      assert.equal(await page.getByLabel("视频描述").inputValue(), "测试短片");
    } else {
      await check("start");
      await button("创作流程").click();
      await button("文字生图").click();
      await page.getByLabel("流程图片描述").fill("湖畔的小灯");
      await button("保存模板").click();
      await check("recipe");
      await button("设置第一步").click();
      await button("生成预览").click();
      await button("让这版动起来").waitFor();
      await check("result");
      await button("让这版动起来").click();
      await page.getByLabel("视频模型").waitFor();
      await check("video");
      await button("核对视频请求").click();
      await button("确认发送并生成视频").waitFor();
      await check("review");
      await button("确认发送并生成视频").click();
      await button("查看进度").click();
      await button("下载到本机").waitFor();
      await button("关闭").click();
      if (!(await button("图片与视频").isVisible()))
        await button("工具").click();
      await button("图片与视频").click();
      await button("最近创作").click();
      await page.locator(".studio-list").waitFor();
      await check("recent");
      assert.equal(await page.locator(".studio-thumb img").count(), 1);
      await page
        .locator(".studio-list")
        .getByText("湖畔的小灯", { exact: true })
        .click();
      await button("让这版动起来").waitFor();
    }
    assert.deepEqual(
      await page.evaluate(() => window.studioCalls),
      empty ? [] : ["image_generation_preview", "video_create", "video_check"],
    );
    assert.deepEqual(exceptions, []);
    console.log("PASS", width, empty ? "no providers" : "image-video-history");
  } catch (e) {
    console.error(
      "Page errors:",
      exceptions,
      "Last page:",
      (await page.locator("body").innerText()).slice(-600),
    );
    throw e;
  } finally {
    await page.close();
  }
}
try {
  for (const w of [960, 1320])
    for (const empty of [true, false]) await verify(w, empty);
} finally {
  await browser.close();
}
