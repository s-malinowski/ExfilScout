// Builds the installer without the paths of this computer, which would show the Windows user name.
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
const flags = [process.env.CARGO_HOME, homedir(), process.cwd()].filter(Boolean).map((p) => `--remap-path-prefix=${p}=.`);
const env = { ...process.env, CARGO_ENCODED_RUSTFLAGS: flags.join("\x1f") };
process.exit(spawnSync("npx tauri build", { stdio: "inherit", shell: true, env }).status ?? 1);
