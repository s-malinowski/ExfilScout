import { getVersion } from "@tauri-apps/api/app";

const errors: string[] = [];
/** Paths and addresses can hold the Windows user name or an email, and neither may end up in a report. */
export const clean = (text: string) =>
  text.replace(/([\\/]Users[\\/]+)[^\\/"'\n]+/gi, "$1…").replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "…@…").slice(0, 600);
/** Remembers the last few problems until the app closes. Nothing is written down or sent. */
export function note(error: unknown): void {
  const text = clean(error instanceof Error ? (error.stack ?? error.message) : String(error));
  if (errors.at(-1)?.slice(9) !== text) errors.push(`${new Date().toLocaleTimeString("en-GB")} ${text}`);
  errors.splice(0, errors.length - 5);
}
/** What helps to find a bug, to paste into an issue. */
export async function report(mode: string): Promise<string> {
  const ua = (navigator as { userAgentData?: { getHighEntropyValues: (k: string[]) => Promise<{ platformVersion?: string }> } }).userAgentData;
  const kernel = Number((await ua?.getHighEntropyValues(["platformVersion"]))?.platformVersion?.split(".")[0] ?? 0);
  return [
    "What happened:", "", "What I expected:", "", "```",
    `ExfilScout ${await getVersion()}, ${mode}`, `Windows ${kernel >= 13 ? "11" : kernel ? "10" : "unknown"}, WebView2 ${/Edg\/([\d.]+)/.exec(navigator.userAgent)?.[1] ?? "unknown"}`,
    `Screen ${Math.round(screen.width * devicePixelRatio)} × ${Math.round(screen.height * devicePixelRatio)} at ${Math.round(devicePixelRatio * 100)}%, window ${innerWidth} × ${innerHeight}`,
    ...(errors.length ? ["Last errors:", ...errors] : ["No errors since the start"]), "```",
  ].join("\n");
}
