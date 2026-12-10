import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// rustup's shims can live in CARGO_HOME or on the runner's system PATH.
export const cargoBin = join(process.env.CARGO_HOME || join(homedir(), ".cargo"), "bin");

export function rustTool(name) {
  const executable = process.platform === "win32" ? name + ".exe" : name;
  const shim = join(cargoBin, executable);
  return existsSync(shim) ? shim : executable;
}
