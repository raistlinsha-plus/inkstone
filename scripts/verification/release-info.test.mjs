import { test } from "node:test";
import assert from "node:assert/strict";
import { checkDownloadPage, publishedChannel } from "./release-info.mjs";

const repo = "https://github.com/raistlinsha-plus/inkstone";
const fixture = `[Download 3.5.0 for Mac](${repo}/releases/tag/v3.5.0)
[Notes](docs/DELIVERY-v3.5.0.en.md)
Mac build 10317
git clone --branch v3.5.0 ${repo}.git
[Historical changes](docs/DELIVERY-v2.21.0.en.md)
`;

function check(text) {
  checkDownloadPage("README.md", text, "3.5.0", "10317");
}

test("current downloads can coexist with historical release notes", () => {
  check(fixture);
});
for (const marker of [
  "Download 3.5.0",
  "/tag/v3.5.0",
  "DELIVERY-v3.5.0",
  "--branch v3.5.0",
  "10317",
]) {
  test("release checks catch drift in " + marker, () => {
    assert.throws(() => check(fixture.replace(marker, "old")), /README.md/);
  });
}
test("a stale direct DMG or sample link fails even below a current header", () => {
  for (const link of [
    "Inkstone-v2.21.0-macos-arm64.dmg",
    "inkstone-3.3.1-knowledge.zip",
  ]) {
    assert.throws(() => check(fixture + link), /stale release target/);
  }
});

test("the Chinese edition checks its own label, release notes and build", () => {
  const text = fixture
    .replace("Download 3.5.0 for Mac", "下载 3.5.0 正式版")
    .replace("3.5.0.en.md", "3.5.0.md");
  const verify = (t) =>
    checkDownloadPage("docs/README.zh-CN.md", t, "3.5.0", "10317");
  verify(text);
  for (const stale of [
    text.replace("3.5.0", "3.5.01"),
    text.replace("10317", "103170"),
    text.replace("3.5.0.md", "3.5.0.en.md"),
  ]) {
    assert.throws(() => verify(stale), /README.zh-CN.md/);
  }
});

test("a stale stable-source headline fails even above a current download", () => {
  for (const headline of [
    "v2.21.0 stable source",
    "Stable 3.4.0",
    "正式版 3.2.0",
    "3.3.1 正式版",
  ]) {
    assert.throws(() => check(headline + "\n" + fixture), /conflicting stable/);
  }
});

test("local builds retain a verified public download and reject stale overrides", () => {
  const localBuild = {
    version: "3.7.2",
    build: "10326",
    publicVersion: "3.7.0",
    publicBuild: "10324",
  };
  const info = { version: "3.7.2", localBuild };
  assert.deepEqual(publishedChannel(info, "10326"), {
    version: "3.7.0",
    build: "10324",
  });
  assert.throws(() => publishedChannel(info, "10327"));
  assert.throws(() => publishedChannel({ ...info, version: "3.7.3" }, "10326"));
  assert.throws(() =>
    publishedChannel(
      { ...info, localBuild: { ...localBuild, publicBuild: "10326" } },
      "10326",
    ),
  );
  assert.deepEqual(publishedChannel({ version: "3.7.2" }, "10326"), {
    version: "3.7.2",
    build: "10326",
  });
});
