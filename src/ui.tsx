import { Component, useState, type ReactNode } from "react";
import type { Game, Item, Trader } from "./data";
import { note } from "./report";
import { pierces, type Source, type Status } from "./logic";

export const rub = (n: number) => `${Math.round(n).toLocaleString("en-GB")} ₽`;
export const span = (s: number) => {
  const m = Math.max(0, Math.round(s / 60));
  return [Math.floor(m / 1440) && `${Math.floor(m / 1440)} d`, Math.floor((m % 1440) / 60) && `${Math.floor((m % 1440) / 60)} h`, `${m % 60} min`].filter(Boolean).slice(0, 2).join(" ");
};
export const STATUS: Record<Status, string> = { active: "Active", available: "Available", unsure: "Unconfirmed", locked: "Locked", complete: "Completed", failed: "Failed" };
export const Badge = ({ s }: { s: Status }) => <span className={`badge ${s}`}>{STATUS[s]}</span>;
export const Icon = ({ item, size = 36 }: { item?: Item; size?: number }) => (item ? <img className="icon" src={item.iconLink} width={size} height={size} alt="" loading="lazy" /> : <span className="icon" style={{ width: size, height: size }} />);
export const Counter = ({ value, max, onChange, label }: { value: number; max?: number; onChange: (n: number) => void; label: string }) => (
  <span className="counter" role="group" aria-label={label}>
    <button aria-label="Less" disabled={value <= 0} onClick={() => onChange(value - 1)}>−</button>
    <input type="number" aria-label={label} min={0} max={max} value={value} onChange={(e) => onChange(Math.min(max ?? Infinity, Math.max(0, Math.floor(Number(e.target.value)) || 0)))} />
    {max !== undefined && <small>/ {max.toLocaleString("en-GB")}</small>}
    <button aria-label="More" disabled={max !== undefined && value >= max} onClick={() => onChange(value + 1)}>+</button>
  </span>
);
export const GLYPHS = {
  shield: "M8 1.8 13.2 3.6V8c0 3-2.2 5.2-5.2 6.4C5 13.2 2.8 11 2.8 8V3.6Z", drop: "M8 1.8c2.6 3.3 4.1 5.6 4.1 7.8a4.1 4.1 0 0 1-8.2 0C3.9 7.400 5.400 5.100 8 1.8Z", cart: "M1.500 2.500h2l1.700 7.500h7l1.500-5.300H4.200M6 13.200h.01M11.500 13.200h.01",
  eye: "M1.500 8S4 3.500 8 3.500 14.500 8 14.500 8 12 12.500 8 12.500 1.500 8 1.500 8ZM8 6.200a1.800 1.800 0 1 0 0 3.600 1.800 1.800 0 0 0 0-3.600Z", hidden: "M1.500 8S4 3.500 8 3.500 14.500 8 14.500 8 12 12.500 8 12.500 1.500 8 1.500 8ZM3 13.500 13 2.500",
  aim: "M8 3.200a4.800 4.800 0 1 0 0 9.600 4.800 4.800 0 0 0 0-9.600ZM8 1v4M8 11v4M1 8h4M11 8h4",
  pin: "M5.500 2h5M6.500 2v4.500L4 9.500h8L9.500 6.500V2M8 9.500V14", update: "M8 2v8M4.700 6.900 8 10.200l3.300-3.300M3 13.500h10",
  lock: "M3.500 7.200h9v6.300h-9ZM5.300 7.200V5a2.700 2.700 0 0 1 5.400 0v2.200", auto: "M2 13V5.500L3.300 3l1.300 2.500V13ZM6.700 13V5.500L8 3l1.300 2.500V13ZM11.400 13V5.500L12.700 3 14 5.500V13Z", silencer: "M1.500 5.500h9.500v5H1.500ZM11 7h3.500v2H11M4.500 5.500v5M7.500 5.500v5",
  flag: "M4 14.500V2h8.500L10 5.300l2.500 3.300H4", find: "M6.800 2.200a4.600 4.600 0 1 0 0 9.200 4.600 4.600 0 0 0 0-9.200ZM10.200 10.200 14 14", stash: "M8 1.800v7.400M5 6.400l3 3 3-3M2.200 9v5h11.600V9",
  beacon: "M8 7.500v7M8 7.200v.1M5.400 10a3.700 3.700 0 1 1 5.200 0M3.200 12a6.600 6.600 0 1 1 9.600 0", kill: "M8 1.800a5.200 5.200 0 0 0-3.200 9.300V14h6.400v-2.900A5.200 5.200 0 0 0 8 1.800ZM5.300 7.300a.8.8 0 1 0 1.600 0 .8.8 0 1 0-1.600 0ZM9.100 7.300a.8.8 0 1 0 1.600 0 .8.8 0 1 0-1.600 0ZM8 14v-2",
  flare: "M8 1.500v3.200M8 11.300v3.200M1.500 8h3.200M11.300 8h3.200M3.400 3.400l2.200 2.200M10.400 10.400l2.200 2.200M12.600 3.400l-2.200 2.200M5.600 10.400l-2.200 2.200", give: "M2.300 4.800 8 2l5.700 2.800v6.400L8 14l-5.700-2.800ZM2.300 4.800 8 7.600l5.700-2.800M8 7.600V14",
  check: "M2.500 2.500h11v11h-11ZM5 8.200l2.200 2.200L11.200 6", unlock: "M3.500 7.200h9v6.300h-9ZM5.300 7.200V4.500a2.700 2.700 0 0 1 5.200-1", key: "M5 5a3 3 0 1 0 0 6 3 3 0 0 0 0-6ZM8 8h6.500v2.500M11.500 8v2",
  clock: "M8 1.800a6.200 6.200 0 1 0 0 12.400A6.200 6.200 0 0 0 8 1.800ZM8 4.500V8l2.400 1.600", people: "M6 2.500a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5ZM1.500 13.500c0-2.500 2-4 4.500-4s4.500 1.500 4.500 4M10.500 2.800a2.500 2.500 0 0 1 0 4.400M12 9.800c1.500.6 2.500 1.900 2.500 3.700",
  exit: "M7 2.200H2.800v11.600H7M6.500 8H14M11 5l3 3-3 3", gun: "M1.800 4.200h12.400v3.200H8.600l-1 2.600H5.900l-1 3.800H2.300l1.400-6.400H1.800Z", star: "M8 1.800l1.900 4 4.300.5-3.200 3 .9 4.300L8 11.400l-3.900 2.200.9-4.300-3.200-3 4.300-.5Z",
};
/** The picture for every type of objective, the same on the map and in the lists. */
const TYPES: Record<string, keyof typeof GLYPHS> = {
  visit: "flag", findQuestItem: "find", findItem: "find", plantItem: "stash", plantQuestItem: "stash", mark: "beacon", shoot: "kill", useItem: "flare",
  giveItem: "give", giveQuestItem: "give", sellItem: "give", extract: "exit", buildWeapon: "gun",
};
export const typeGlyph = (type: string) => TYPES[type] ?? "star";
/** A small picture that stands in for words. What it belongs to carries the name or title. */
export const Glyph = ({ n }: { n: keyof typeof GLYPHS }) => <svg className="glyph" viewBox="0 0 16 16" aria-hidden="true"><path d={GLYPHS[n]} /></svg>;
export const Kappa = () => <em className="kappa" title="Needed for the Kappa container">Kappa</em>;
/** Longer explanations wait behind a question mark, for the mouse and the keyboard. */
export const Info = ({ text }: { text: string }) => <span className="info" tabIndex={0} role="note" aria-label={text} data-tip={text}>?</span>;
/** One choice out of a few, with an optional count on each. */
export function Tabs<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string, number?][]; onChange: (v: T) => void }) {
  return <div className="tabs" role="group" aria-label={label}>{options.map(([k, name, n]) => <button key={k} aria-pressed={k === value} onClick={() => onChange(k)}>{name}{n !== undefined && <small>{n}</small>}</button>)}</div>;
}
export const Face = ({ trader, size = 32 }: { trader?: Trader; size?: number }) => <img className="face" src={trader?.imageLink} width={size} height={size} alt="" loading="lazy" />;
export const Bar = ({ value, max }: { value: number; max: number }) => <progress value={value} max={max || 1} />;
export const Tile = ({ label, value, children }: { label: string; value: ReactNode; children?: ReactNode }) => <div className="tile"><small>{label}</small><strong>{value}</strong>{children}</div>;
export const where = (game: Game, s: Source) => (s.via === "none" ? "not sold" : s.via === "flea" ? "Flea market" : `${game.traders[s.trader!]?.name} ${s.level}${s.via === "barter" ? ", barter" : ""}`);
/** Puts a text on the clipboard and says so. If Windows refuses, the text shows up to be copied by hand. */
export function Copy({ text, label, title, onCopy }: { text: () => string | Promise<string>; label: string; title?: string; onCopy?: () => void }) {
  const [state, setState] = useState<{ done?: boolean; text?: string }>({});
  const copy = async () => {
    const t = await text();
    try { await navigator.clipboard.writeText(t); setState({ done: true }); setTimeout(() => setState({}), 2500); } catch { setState({ text: t }); }
    onCopy?.();
  };
  return <><button type="button" title={title} onClick={() => void copy()}>{state.done ? "Copied ✓" : label}</button>{state.text && <textarea readOnly aria-label={label} value={state.text} onFocus={(e) => e.target.select()} />}</>;
}
/** An error while drawing leaves React with an empty window. This says so instead, and lets you go on. */
export class Safe extends Component<{ children: ReactNode; report: () => Promise<string> }, { broken?: boolean }> {
  state: { broken?: boolean } = {};
  static getDerivedStateFromError() { return { broken: true }; }
  componentDidCatch(error: unknown) { note(error); }
  render() {
    return this.state.broken ? <section className="page broken" role="alert"><h1>This page stopped working</h1><p>Your progress is saved. Open another page, or start the window again.</p>
      <div className="field"><button className="main" onClick={() => location.reload()}>Start again</button><Copy label="Copy a problem report" text={this.props.report} /></div></section> : this.props.children;
  }
}
const HOLDS = ["stopped", "sometimes goes through", "usually goes through"];
/** Armor classes 2 to 6, lit by how well a round gets through. */
export const Classes = ({ round }: { round: Item }) => <span className="classes">{[2, 3, 4, 5, 6].map((c) => { const p = pierces(round, c); return <i key={c} className={`p${p}`} title={`Armor class ${c}: ${HOLDS[p]}`}>{c}</i>; })}</span>;
