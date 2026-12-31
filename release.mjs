// Builds the installer without the paths of this computer, which would show the Windows user name.
// With the update key present it also signs the installer and writes latest.json, which installed copies read to update themselves.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
const key = join(homedir(), ".tauri", "exfilscout.key");
const signed = existsSync(key);
const flags = [process.env.CARGO_HOME, homedir(), process.cwd()].filter(Boolean).map((p) => `--remap-path-prefix=${p}=.`);
const env = { ...process.env, CARGO_ENCODED_RUSTFLAGS: flags.join("\x1f"), ...(signed && { TAURI_SIGNING_PRIVATE_KEY: readFileSync(key, "utf8"), TAURI_SIGNING_PRIVATE_KEY_PASSWORD: "" }) };
if (signed) writeFileSync("dist-sign.json", JSON.stringify({ bundle: { createUpdaterArtifacts: true } }));
const { status } = spawnSync(`npx tauri build${signed ? " --config dist-sign.json" : ""}`, { stdio: "inherit", shell: true, env });
if (status) process.exit(status);
if (signed) {
  const { version } = JSON.parse(readFileSync("package.json", "utf8"));
  const dir = join(process.env.CARGO_TARGET_DIR ?? "src-tauri/target", "release", "bundle", "nsis");
  const file = `ExfilScout_${version}_x64-setup.exe`;
  const platform = { signature: readFileSync(join(dir, `${file}.sig`), "utf8"), url: `https://github.com/s-malinowski/ExfilScout/releases/download/v${version}/${file}` };
  writeFileSync(join(dir, "latest.json"), JSON.stringify({ version, pub_date: new Date().toISOString(), platforms: { "windows-x86_64": platform } }, null, 2));
  console.log(`Upload both to the release v${version}: ${file} and latest.json`);
} else console.log("No update key found, so this installer cannot be used for automatic updates.");
