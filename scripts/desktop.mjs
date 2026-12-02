import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { createRequire } from "node:module";
import { delimiter, join } from "node:path";
import "./check-toolchain.mjs";

const cli = createRequire(import.meta.url).resolve("@tauri-apps/cli/tauri.js");
const child = spawn(process.execPath, [cli, ...process.argv.slice(2)], {
  stdio: "inherit",
  env: {
    ...process.env,
    PATH: `${join(homedir(), ".cargo", "bin")}${delimiter}${process.env.PATH}`,
    CARGO_BUILD_JOBS: "2",
  },
});
child.on("exit", (code) => process.exit(code ?? 1));
