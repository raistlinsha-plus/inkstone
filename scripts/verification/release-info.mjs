import { readFileSync } from "node:fs";
import { join } from "node:path";

const repo = "https://github.com/raistlinsha-plus/inkstone";
const read = (root, file) => readFileSync(join(root, file), "utf8");

function requireText(file, text, expected) {
  if (!text.includes(expected)) throw Error(`${file}: expected "${expected}"`);
}

export function checkDownloadPage(file, text, version, build) {
  const tag = "v" + version;
  const target = repo + "/releases/tag/" + tag;
  const header = text.split("\n").slice(0, 10).join("\n");
  // Historical notes below the landing section may refer to earlier releases.
  for (const [label] of header.matchAll(
    /v?\d+\.\d+\.\d+\s*(?:stable|正式版|稳定版)|(?:stable|正式版|稳定版)\s*v?\d+\.\d+\.\d+/gi,
  )) {
    const advertised = label.match(/\d+\.\d+\.\d+/)[0];
    if (advertised !== version)
      throw Error(`${file}: conflicting stable version ${advertised}`);
  }
  const link = header.match(
    /\[([^\]]+)\]\((https:\/\/github\.com\/[^)]+\/releases\/tag\/[^)]+)\)/,
  );
  if (
    !link ||
    link[2] !== target ||
    link[1].match(/\d+\.\d+\.\d+/)?.[0] !== version
  )
    throw Error(`${file}: download label and link must point to ${tag}`);
  if (!header.match(/\d{5,}/g)?.includes(build))
    throw Error(`${file}: expected Mac build ${build}`);
  requireText(
    file,
    header,
    "DELIVERY-" +
      tag +
      (file.endsWith(".en.md") || file === "README.md" ? ".en.md" : ".md"),
  );
  requireText(file, text, `git clone --branch ${tag} ${repo}.git`);
  for (const [path] of text.matchAll(
    /\/releases\/(?:tag|download)\/[^\s)]+|inkstone-[\d.]+-knowledge\.zip|Inkstone-v[^\s`/()]+\.dmg|--branch v\S+/g,
  )) {
    if (
      ![
        `/releases/tag/${tag}`,
        `inkstone-${version}-knowledge.zip`,
        `Inkstone-${tag}-macos-arm64.dmg`,
        `--branch ${tag}`,
        `/releases/download/${tag}/Inkstone-${tag}-macos-arm64.dmg`,
      ].includes(path)
    )
      throw Error(`${file}: stale release target ${path}`);
  }
}

// Native metadata must always agree. A prerelease can intentionally keep the
// previous stable download until a public release is ready.
export function publishedChannel({ version, localBuild }, build) {
  if (!localBuild) return { version, build };
  const { publicVersion, publicBuild } = localBuild;
  if (
    localBuild.version !== version ||
    localBuild.build !== build ||
    !/^\d+\.\d+\.\d+$/.test(publicVersion) ||
    !/^\d+$/.test(publicBuild) ||
    publicVersion === version ||
    Number(publicBuild) >= Number(build)
  ) {
    throw Error(
      "Local build and previous public release must be distinct and current",
    );
  }
  return { version: publicVersion, build: publicBuild };
}

export function checkReleaseInfo(root) {
  const json = (file) => JSON.parse(read(root, file));
  const { version } = json("package.json");
  const tauri = json("src-tauri/tauri.conf.json");
  const lock = json("package-lock.json");
  const build = tauri.bundle.macOS.bundleVersion;
  if (
    ![tauri.version, lock.version, lock.packages[""].version].every(
      (v) => v === version,
    ) ||
    !/^\d+$/.test(build)
  )
    throw Error(
      "Expected matching package, lockfile and Tauri versions plus a numeric Mac build",
    );
  for (const file of ["src-tauri/Cargo.toml", "src-tauri/Cargo.lock"]) {
    const data = read(root, file).replaceAll("\r\n", "\n");
    requireText(file, data, `name = "inkstone"\nversion = "${version}"`);
  }
  const plist = "src-tauri/Info.plist";
  const xml = read(root, plist).replace(
    /<\/key>\s*<string>/g,
    "</key><string>",
  );
  requireText(
    plist,
    xml,
    `<key>InkstoneReleaseVersion</key><string>${version}</string>`,
  );
  requireText(
    plist,
    xml,
    `<key>CFBundleShortVersionString</key><string>${version.split("-")[0]}</string>`,
  );
  if (version.includes("-")) return;
  const tag = "v" + version;
  const published = publishedChannel(json("package.json"), build);
  const title = read(root, "CHANGELOG.md").match(/^## .+$/m)?.[0] ?? "";
  for (const expected of [tag, build])
    requireText("CHANGELOG.md", title, expected);
  for (const file of [
    "README.md",
    "docs/README.zh-CN.md",
    "docs/QUICKSTART.md",
    "docs/QUICKSTART.en.md",
  ]) {
    const text = read(root, file);
    checkDownloadPage(file, text, published.version, published.build);
    if (published.version !== version) {
      const top = text.split("\n").slice(0, 10).join("\n");
      requireText(file, top, "DELIVERY-" + tag + ".");
      requireText(file, top, build);
    }
  }
  for (const file of [
    "docs/USER-MANUAL.zh-CN.md",
    "docs/USER-MANUAL.en.md",
    "docs/TECH-STACK.md",
    "docs/PRODUCT.md",
    "docs/PRODUCT.en.md",
    "docs/KNOWN-LIMITATIONS.md",
    "docs/LOCAL-INSTALLATION.md",
  ]) {
    const header = read(root, file).split("\n").slice(0, 10).join("\n");
    requireText(file, header, "DELIVERY-" + tag + ".");
    requireText(file, header, build);
  }
  for (const suffix of [".md", ".en.md"]) {
    const stable = "docs/DELIVERY-v" + published.version + suffix;
    const landing = read(root, stable).split("\n").slice(0, 10).join("\n");
    requireText(stable, landing, published.build);
    requireText(stable, landing, repo + "/releases/tag/v" + published.version);
    const file = "docs/DELIVERY-" + tag + suffix;
    const header = read(root, file).split("\n").slice(0, 10).join("\n");
    for (const expected of [
      version,
      build,
      repo + "/releases/tag/v" + published.version,
    ])
      requireText(file, header, expected);
  }
}
