import { useEffect, useState } from "react";
import type { Objective, Task } from "./data";
import { assign, parse, type Guide, type Photo } from "./wiki";

const SITE = "https://escapefromtarkov.fandom.com", CACHE = "wiki-1", FRESH = 24 * 3600_000, PICTURES = 400;
export type Shot = Photo & { thumb: string; full: string; page: string; by: string; wide: number; high: number };
/** One page as it was last downloaded. `rev` names the version the text comes from. */
export type Page = { title: string; rev: number; at: number; guide: Guide; shots: Shot[] };

export const titleOf = (t: Task): string | undefined => {
  const name = t.wikiLink?.startsWith(`${SITE}/wiki/`) && t.wikiLink.slice(SITE.length + 6).split(/[?#]/)[0];
  try {
    return name ? decodeURIComponent(name).replace(/_/g, " ") : undefined;
  } catch {
    return undefined;
  }
};

const api = async (query: Record<string, string>) => {
  const r = await fetch(`${SITE}/api.php?${new URLSearchParams({ action: "query", format: "json", formatversion: "2", origin: "*", ...query })}`);
  if (!r.ok) throw new Error(`Wiki: ${r.status}`);
  return (await r.json()).query ?? {};
};
const store = () => caches.open(CACHE);
const key = (title: string) => `${SITE}/exfilscout/${encodeURIComponent(title)}`;
const kept = async (title: string): Promise<Page | undefined> => (await (await store()).match(key(title)))?.json();

/** Up to fifty pages in one request, then their pictures' addresses in as few as possible. Unchanged pages are not read again. */
async function download(titles: string[]): Promise<Page[]> {
  const { pages = [], redirects = [], normalized = [] } = await api({ titles: titles.join("|"), redirects: "1", prop: "revisions", rvprop: "ids|content", rvslots: "main" });
  const moved = new Map<string, string>([...normalized, ...redirects].map((r: { from: string; to: string }) => [r.from, r.to]));
  const end = (t: string) => { for (let i = 0; i < 4 && moved.has(t); i++) t = moved.get(t)!; return t; };
  const out: Page[] = [];
  for (const title of titles) {
    const rev = pages.find((p: { title: string; missing?: boolean }) => p.title === end(title) && !p.missing)?.revisions?.[0], old = await kept(title);
    if (old && rev?.revid === old.rev) out.push({ ...old, at: Date.now() });
    else out.push({ title, rev: rev?.revid ?? 0, at: Date.now(), guide: parse(rev?.slots.main.content ?? ""), shots: [] });
  }
  const fresh = out.filter((p) => !p.shots.length), names = [...new Set(fresh.flatMap((p) => p.guide.parts.flatMap((x) => x.photos.map((f) => f.file))))];
  const found = new Map<string, Omit<Shot, keyof Photo>>();
  for (let i = 0; i < names.length; i += 50) {
    const { pages: files = [], normalized: named = [] } = await api({ titles: names.slice(i, i + 50).map((n) => `File:${n}`).join("|"), prop: "imageinfo", iiprop: "url|size|user", iiurlwidth: "640" });
    const asked = new Map<string, string>(named.map((n: { from: string; to: string }) => [n.to, n.from]));
    for (const f of files) {
      const info = f.imageinfo?.[0];
      if (info) found.set((asked.get(f.title) ?? f.title).slice(5), { thumb: info.thumburl ?? info.url, full: info.url, page: info.descriptionurl, by: info.user ?? "", wide: info.width, high: info.height });
    }
  }
  for (const p of fresh) p.shots = p.guide.parts.flatMap((x) => x.photos).flatMap((f) => { const i = found.get(f.file); return i && i.thumb.startsWith("https://static.wikia.nocookie.net/") ? [{ ...f, ...i }] : []; });
  const c = await store();
  await Promise.all(out.map((p) => c.put(key(p.title), Response.json(p))));
  return out;
}

const running = new Map<string, Promise<Page>>();
/**
 * Guides by page title. A kept copy is given at once; one older than a day is checked again, and stays when the wiki cannot be reached.
 * Nothing is downloaded before a guide is opened or a raid is planned.
 */
export async function guides(titles: string[], seen: (p: Page) => void): Promise<void> {
  const due: string[] = [];
  for (const t of new Set(titles)) {
    const old = await kept(t);
    if (old) seen(old);
    if (!old || Date.now() - old.at > FRESH) due.push(t);
  }
  const ask = due.filter((t) => !running.has(t));
  for (let i = 0; i < ask.length; i += 50) {
    const part = ask.slice(i, i + 50), all = download(part);
    part.forEach((t, n) => running.set(t, all.then((p) => p[n])));
    void all.catch(() => {}).finally(() => part.forEach((t) => running.delete(t)));
  }
  await Promise.all(due.map(async (t) => {
    try {
      seen(await running.get(t)!);
    } catch (e) {
      if (!(await kept(t))) throw e;
    }
  }));
}

/** What the guide says and shows for one objective. Items to hand over have no place, so they take no part. */
export function about(page: Page, task: Task, objective?: string): { steps: string[]; shots: Shot[] } {
  const mine = objective && assign(page.guide, task.objectives.filter((o: Objective) => !["giveItem", "giveQuestItem"].includes(o.type)))[objective];
  return mine ? { steps: mine.steps, shots: page.shots.filter((s) => mine.photos.some((p) => p.file === s.file)) } : { steps: [], shots: [] };
}

/** A picture from the local copy, downloaded the first time it is looked at. The oldest make room once there are too many. */
async function picture(url: string, keep: boolean): Promise<Blob> {
  const c = await store(), had = await c.match(url);
  if (had) return had.blob();
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Picture: ${r.status}`);
  if (!keep) return r.blob();
  await c.put(url, r.clone());
  const all = (await c.keys()).filter((k) => !k.url.startsWith(SITE));
  await Promise.all(all.slice(0, Math.max(0, all.length - PICTURES)).map((k) => c.delete(k)));
  return r.blob();
}

/** Address of a picture kept on this computer, once `wanted` is true. */
export function usePicture(url: string | undefined, wanted = true, keep = true): string | undefined | null {
  const [src, setSrc] = useState<string | null>();
  useEffect(() => {
    setSrc(undefined);
    if (!url || !wanted) return;
    let live = true, made = "";
    picture(url, keep).then((b) => live && setSrc((made = URL.createObjectURL(b))), () => live && setSrc(null));
    return () => { live = false; if (made) URL.revokeObjectURL(made); };
  }, [url, wanted, keep]);
  return src;
}

export function useGuide(task: Task | undefined): { page?: Page; failed: boolean } {
  const title = task && titleOf(task), [state, set] = useState<{ title?: string; page?: Page; failed: boolean }>({ failed: false });
  useEffect(() => {
    set({ title, failed: false });
    if (!title) return;
    let live = true;
    guides([title], (page) => live && set({ title, page, failed: false })).catch(() => live && set({ title, failed: true }));
    return () => void (live = false);
  }, [title]);
  return state.title === title ? state : { failed: false };
}
