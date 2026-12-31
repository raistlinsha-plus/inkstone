// Tauri copies bundle.macOS.files into Contents just before signing the app.
// Sign the nested binary first. Stage in a predictable ignored path even when
// Cargo's cache is elsewhere. Never take a previously built fixture CLI.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { rustTool } from "./rust-tools.mjs";

const cwd = fileURLToPath(new URL("../src-tauri/", import.meta.url));
const config = JSON.parse(readFileSync(join(cwd, "tauri.conf.json"), "utf8"));
const capture = (file, args) => execFileSync(file, args, { cwd, encoding: "utf8" }).trim();
const run = (file, args) => execFileSync(file, args, { cwd, stdio: "inherit" });

function stageCli() {
  const cargo = rustTool("cargo");
  const host = capture(rustTool("rustc"), ["-vV"]).match(/^host: (.+)$/m)?.[1];
  const target = process.env.TAURI_ENV_TARGET_TRIPLE || host;
  const universal = target === "universal-apple-darwin";
  const triples = universal ? ["aarch64-apple-darwin", "x86_64-apple-darwin"] : [target];
  const { target_directory: cache } = JSON.parse(
    capture(cargo, ["metadata", "--locked", "--no-deps", "--format-version", "1"]),
  );
  const binaries = triples.map((triple) => {
    if (!["aarch64-apple-darwin", "x86_64-apple-darwin"].includes(triple)) {
      throw new Error("Unsupported Inkstone CLI target");
    }
    const explicit = triple !== host || !!process.env.CARGO_BUILD_TARGET;
    const flags = explicit ? ["--target", triple] : [];
    run(cargo, ["build", "--locked", "--release", "-p", "inkstone-cli", ...flags]);
    return join(cache, explicit ? triple : "", "release", "inkstone-cli");
  });

  const destination = join(cwd, config.bundle.macOS.files["MacOS/inkstone-cli"]);
  const folder = dirname(destination);
  mkdirSync(folder, { recursive: true });
  const staging = mkdtempSync(join(folder, ".cli-"));
  try {
    const cli = join(staging, "inkstone-cli");
    if (universal) run("lipo", ["-create", ...binaries, "-output", cli]);
    else copyFileSync(binaries[0], cli);
    const identity = config.bundle.macOS.signingIdentity;
    run("codesign", ["--force", "--sign", identity, "--options", "runtime", cli]);
    run("codesign", ["--verify", "--strict", cli]);
    if (triples.includes(host)) {
      const version = capture(cli, ["--version"]);
      if (!version.startsWith(`inkstone-cli ${config.version} `)) throw Error("CLI version mismatch");
      console.log(version);
    }
    renameSync(cli, destination);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

if (process.platform === "darwin" &&
    (!process.env.TAURI_ENV_TARGET_TRIPLE || process.env.TAURI_ENV_TARGET_TRIPLE.endsWith("-apple-darwin"))) {
  stageCli();
}
