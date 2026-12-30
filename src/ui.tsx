import type { ReactNode } from "react";
import type { Item, Trader } from "./data";
import type { Status } from "./logic";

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
/** One choice out of a few, with an optional count on each. */
export function Tabs<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string, number?][]; onChange: (v: T) => void }) {
  return <div className="tabs" role="group" aria-label={label}>{options.map(([k, name, n]) => <button key={k} aria-pressed={k === value} onClick={() => onChange(k)}>{name}{n !== undefined && <small>{n}</small>}</button>)}</div>;
}
export const Face = ({ trader, size = 32 }: { trader?: Trader; size?: number }) => <img className="face" src={trader?.imageLink} width={size} height={size} alt="" loading="lazy" />;
export const Bar = ({ value, max }: { value: number; max: number }) => <progress value={value} max={max || 1} />;
export const Tile = ({ label, value, children }: { label: string; value: ReactNode; children?: ReactNode }) => <div className="tile"><small>{label}</small><strong>{value}</strong>{children}</div>;
