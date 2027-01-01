import { readFile, lstat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { resolve, dirname } from "node:path";
import { checkReleaseInfo } from "./verification/release-info.mjs";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
if (args.some((arg) => arg !== "--integrity") || args.length > 1)
  throw Error("Only --integrity is supported");
const integrity = args.includes("--integrity");
const manifest = JSON.parse(
  await readFile(resolve(root, "public-snapshot.json"), "utf8"),
);
if (manifest.version !== 1 || manifest.includesGitHistory !== false)
  throw Error("Expected explicit history-free public snapshot");
for (const [path, hash] of Object.entries(manifest.files)) {
  if (path.startsWith("/") || path.split("/").includes(".."))
    throw Error("Invalid public snapshot path");
  // Delivery fingerprints verify an unchanged archive, not future contributor edits.
  if (!integrity) continue;
  const full = resolve(root, path);
  if ((await lstat(full)).isSymbolicLink())
    throw Error("Symlink in public snapshot");
  if (
    createHash("sha256")
      .update(await readFile(full))
      .digest("hex") !== hash
  )
    throw Error(
      "Public snapshot changed; rerun exporter or regenerate its manifest: " +
        path,
    );
}
checkReleaseInfo(root);
const currentDocuments = [
  "README.md",
  "CHANGELOG.md",
  "CONTRIBUTING.md",
  "SECURITY.md",
  "docs/KNOWN-LIMITATIONS.md",
  "docs/GITHUB-READINESS-v0.6.5.md",
  "docs/README.zh-CN.md",
  "docs/PUBLIC-ARCHITECTURE.md",
  "docs/PRODUCT.md",
  "docs/PRODUCT.en.md",
  "docs/USER-MANUAL.zh-CN.md",
  "docs/USER-MANUAL.en.md",
  "docs/ROADMAP.zh-CN.md",
  "docs/DELIVERY-v1.5.0.md",
  "docs/DELIVERY-v1.5.0.en.md",
  "docs/KNOWLEDGE.md",
  "docs/KNOWLEDGE.en.md",
  "docs/HISTORY.md",
  "docs/HISTORY.zh-CN.md",
  "docs/DELIVERY-v4.9.6.md",
  "docs/DELIVERY-v4.9.6.en.md",
  "evals/v4.9.6/README.md",
  "docs/DELIVERY-v4.9.5.md",
  "docs/DELIVERY-v4.9.5.en.md",
  "docs/DELIVERY-v4.9.4.md",
  "docs/DELIVERY-v4.9.4.en.md",
  "docs/DELIVERY-v4.9.3.md",
  "docs/DELIVERY-v4.9.3.en.md",
  "docs/DELIVERY-v4.9.2.md",
  "docs/DELIVERY-v4.9.2.en.md",
  "docs/DELIVERY-v4.9.1.md",
  "docs/DELIVERY-v4.9.1.en.md",
  "docs/DELIVERY-v4.9.0.md",
  "docs/DELIVERY-v4.9.0.en.md",
  "docs/DELIVERY-v4.8.0.md",
  "docs/DELIVERY-v4.8.0.en.md",
  "docs/DELIVERY-v4.7.2.md",
  "docs/DELIVERY-v4.7.2.en.md",
  "docs/DELIVERY-v4.7.1.md",
  "docs/DELIVERY-v4.7.1.en.md",
  "docs/DELIVERY-v4.7.0.md",
  "docs/DELIVERY-v4.7.0.en.md",
  "docs/DELIVERY-v4.6.0.md",
  "docs/DELIVERY-v4.6.0.en.md",
  "docs/DELIVERY-v4.0.0.md",
  "docs/DELIVERY-v4.0.0.en.md",
  "docs/DELIVERY-v3.8.0.md",
  "docs/DELIVERY-v3.8.0.en.md",
  "docs/DELIVERY-v3.7.2.md",
  "docs/DELIVERY-v3.7.2.en.md",
  "docs/DELIVERY-v3.7.0.md",
  "docs/DELIVERY-v3.7.0.en.md",
  "docs/DELIVERY-v3.6.0.md",
  "docs/DELIVERY-v3.6.0.en.md",
  "docs/DELIVERY-v3.5.0.md",
  "docs/DELIVERY-v3.5.0.en.md",
  "evals/v3.5/README.md",
  "docs/DELIVERY-v3.4.0.md",
  "docs/DELIVERY-v3.4.0.en.md",
  "docs/DELIVERY-v3.3.1.md",
  "docs/DELIVERY-v3.3.1.en.md",
  "docs/DELIVERY-v3.3.0.md",
  "docs/DELIVERY-v3.3.0.en.md",
  "evals/v3.3/README.md",
  "docs/DELIVERY-v3.2.0.md",
  "docs/DELIVERY-v3.2.0.en.md",
  "docs/DELIVERY-v3.1.0.md",
  "docs/DELIVERY-v3.1.0.en.md",
  "docs/DELIVERY-v3.1.0-rc.1.md",
  "docs/DELIVERY-v3.1.0-rc.1.en.md",
  "evals/v3.1-rc/README.md",
  "docs/DELIVERY-v3.0.0.md",
  "docs/DELIVERY-v3.0.0.en.md",
  "docs/DELIVERY-v3.0.0-beta.1.md",
  "docs/DELIVERY-v3.0.0-beta.1.en.md",
  "docs/DELIVERY-v2.21.0.md",
  "docs/DELIVERY-v2.21.0.en.md",
  "docs/DELIVERY-v2.12.0.md",
  "docs/DELIVERY-v2.12.0.en.md",
  "docs/DELIVERY-v2.0.4.en.md",
  "docs/DELIVERY-v2.0.4.md",
  "evals/v2.0.4/README.md",
  "evals/v2.0.4/RUBRIC.md",
  "docs/DELIVERY-v2.0.0.en.md",
  "docs/DELIVERY-v2.0.0.md",
  "docs/WORKBENCH-v2.0.zh-CN.md",
  "docs/2.0-LIBRARY.zh-CN.md",
  "evals/v2.0.0/RESULTS.md",
  "evals/v2.0.0/images.md",
  "docs/DELIVERY-v1.18.1.md",
  "docs/DELIVERY-v1.18.1.en.md",
  "examples/v2.21-reading/README.md",
  "examples/v1.18-workbench/README.md",
  "docs/DELIVERY-v1.11.3.md",
  "docs/DELIVERY-v1.11.3.en.md",
  "docs/DELIVERY-v1.11.1.md",
  "docs/DELIVERY-v1.11.1.en.md",
  "docs/DELIVERY-v1.10.0.md",
  "docs/DELIVERY-v1.10.0.en.md",
  "docs/DELIVERY-v1.8.3.md",
  "docs/DELIVERY-v1.8.3.en.md",
  "docs/DELIVERY-v1.8.0.md",
  "docs/DELIVERY-v1.8.0.en.md",
  "examples/v1.8-workbench/README.md",
  "docs/DELIVERY-v1.7.0.md",
  "docs/DELIVERY-v1.7.0.en.md",
  "docs/DELIVERY-v1.6.0.md",
  "docs/DELIVERY-v1.6.0.en.md",
  "examples/v1.6-workbench/README.md",
  "docs/WINDOWS-ENGINEERING.zh-CN.md",
  "docs/DELIVERY-v1.4.1.md",
  "docs/DELIVERY-v1.4.0.md",
  "docs/DELIVERY-v1.4.0.en.md",
  "docs/DELIVERY-v1.2.0-beta.3.md",
  "docs/DELIVERY-v1.2.0-beta.3.en.md",
  "docs/design/v1.2-frontend-roadmap.zh-CN.md",
  "docs/DELIVERY-v1.2.0-beta.2.md",
  "docs/DELIVERY-v1.2.0-beta.1.md",
  "docs/DELIVERY-v1.2.0-beta.1.en.md",
  "docs/design/v1.2-integration.zh-CN.md",
  "docs/design/v1.1-tasks.zh-CN.md",
  "docs/design/localization.zh-CN.md",
  "docs/design/context-and-companion.zh-CN.md",
  "docs/design/after-rc4.zh-CN.md",
  "docs/ARCHITECTURE-4A.md",
  "docs/ARCHITECTURE-4A.zh-CN.md",
  "docs/QA-PIPELINE.zh-CN.md",
  "docs/TECH-STACK.md",
  "docs/PUBLIC-RELEASE-v0.6.6.md",
  "evals/v0.6.6/README.md",
  "evals/v0.6.6/RESULTS.md",
  "evals/v0.6.5/README.md",
  "docs/QUICKSTART.md",
  "docs/QUICKSTART.en.md",
  "docs/ROADMAP.md",
  "docs/LOCAL-INSTALLATION.md",
  "docs/LOCAL-INSTALLATION-HISTORY.md",
  "docs/MACOS_RELEASE.md",
  "docs/GITHUB-READINESS-v0.7.md",
  "docs/ARCHITECTURE-v0.7.md",
  "docs/TECH-STACK-v0.7.md",
  "docs/PRODUCT-v0.7.md",
  "docs/DELIVERY-v0.7-rc4.md",
  "docs/DELIVERY-v0.7-rc5.md",
  "docs/DELIVERY-v0.7.1.md",
  "docs/DELIVERY-v0.7.2.md",
  "docs/DELIVERY-v0.7.3.md",
  "docs/DELIVERY-v0.7.4.md",
  "docs/DELIVERY-v0.7.5.md",
  "docs/DELIVERY-v0.7.6.md",
  "docs/DELIVERY-v0.7.7.md",
  "docs/DELIVERY-v0.7.8.md",
  "docs/DELIVERY-INDEX-v0.7.8.md",
  "docs/DELIVERY-v0.8.0-rc1.md",
  "docs/DELIVERY-v0.8.0-rc2.md",
  "docs/DELIVERY-v0.8.0.md",
  "docs/DELIVERY-v0.8.3.md",
  "docs/DELIVERY-v0.8.4.md",
  "docs/DELIVERY-v0.8.5.md",
  "docs/DELIVERY-v0.8.6.md",
  "docs/DELIVERY-v0.8.7.md",
  "docs/DELIVERY-v0.9.0-beta.1.md",
  "docs/DELIVERY-v0.9.0-beta.2.md",
  "docs/DELIVERY-v0.9.1.md",
  "docs/DELIVERY-v0.9.2.md",
  "docs/DELIVERY-v0.9.3.md",
  "docs/DELIVERY-v0.9.4.md",
  "docs/DELIVERY-v0.9.5.md",
  "docs/DELIVERY-v0.9.6.md",
  "docs/DELIVERY-v1.0.0-rc.1.md",
  "docs/DELIVERY-v1.0.0-rc.2.md",
  "docs/DELIVERY-v1.0.0-rc.3.md",
  "docs/DELIVERY-v1.0.0-rc.4.md",
  "docs/EXTERNAL-TOOLS.zh-CN.md",
  "docs/EXTERNAL-TOOLS.en.md",
  "docs/design/v1.0.zh-CN.md",
  "evals/v1.0/RETRIEVAL.zh-CN.md",
  "evals/v1.0/rc5/README.md",
  "evals/v1.0/independent/README.zh-CN.md",
  "evals/v0.9.1/README.md",
  "docs/DELIVERY-v0.8.2.md",
  "docs/DELIVERY-v0.8.1.md",
  "docs/REVIEW-v0.7-rc4.md",
  "docs/launch/v0.7/README.md",
  "docs/launch/v0.7/RELEASE-NOTES.md",
  "docs/launch/v0.7/PR-BODY.md",
  "docs/launch/v0.7/OUTREACH.md",
  "docs/launch/v0.7.3/PROMOTION.md",
  "docs/launch/v0.7.3/RELEASE-v0.7.2.md",
  "docs/launch/v0.7.3/RELEASE-v0.7.3.md",
  "docs/launch/v0.7.8/RELEASE.md",
  "evals/v0.7.2/RESULTS.md",
  "evals/v0.7.5/README.md",
  "evals/v0.7.6/README.md",
  "evals/v0.8.0/README.md",
  "evals/v0.8.6/README.md",
  "examples/v0.7.3/README.md",
];
for (const file of currentDocuments) {
  const text = await readFile(resolve(root, file), "utf8");
  if (/\/Users\/[a-z][^/]*\//i.test(text))
    throw Error("Local home path in public documentation: " + file);
  for (const match of text.matchAll(/\[[^\]\n]*\]\(([^\s)]+)\)/g)) {
    const href = match[1].split("#")[0];
    if (!href || /^[a-z][\w+.-]*:/i.test(href)) continue;
    await lstat(
      resolve(dirname(resolve(root, file)), decodeURIComponent(href)),
    ).catch(() => {
      throw Error("Broken public link in " + file + ": " + href);
    });
  }
}
console.log(
  (integrity
    ? "Original public snapshot fingerprints and links verified; "
    : "Public documentation links verified; original delivery fingerprints not enforced on contributor edits; ") +
    Object.keys(manifest.files).length +
    " files in the historical snapshot; " +
    currentDocuments.length +
    " current documents checked. Native/API checks are separate.",
);
