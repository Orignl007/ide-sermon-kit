/** Small shared controls of the Studio editor (refino draft): property rows, groups, sliders that commit once on
 * release, switches, segmented buttons and chips. Selection type shared by the timeline and the inspector. */
import { createContext, useContext, useEffect, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import type { EditOp } from "../api";
import { Icon } from "../ui";

/** What the inspector shows. k = index of player.json shots[]; key = caption chunk key; id = layer / graphic / line. */
export type Sel =
  | { kind: "vid"; k: number }
  | { kind: "trans"; k: number }
  | { kind: "cap"; key: string; i: number }
  | { kind: "text"; id: string }
  | { kind: "gfx"; id: string }
  | { kind: "el"; id: string }
  | { kind: "ov"; id: string } // a clip of the overlay track "Sobreposição"
  | { kind: "fx"; id: string } // an effect / filter block of the track "Efeitos"
  | { kind: "vo"; id: string; part?: number } // part = which block of the line (a split line has several); absent = the first
  | { kind: "mus"; k?: number; sfx?: string } // k = the music block (index in manifest.music); sfx = a look entrance sound instead (its graphic's id; k is then -1)
  | { kind: "col"; k?: number } // k = a scene of a colour clip on the timeline; absent = the whole-reel grade
  | null;

export const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
export const fmt = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
export const fmt1 = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, "0")}`;
/** "9:28 AM" (American 12-hour clock). */
export const clock = (d: Date) => d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

export function Grp({ title, children, onReset, right }: { title: ReactNode; children: ReactNode; onReset?: () => void; right?: ReactNode }) {
  return (
    <div className="grp">
      <h4>{title}<span className="r">{right}{onReset && <button className="rv-ib" title="Restaurar o padrão deste grupo" aria-label="Restaurar o padrão" onClick={onReset}><Icon name="restart_alt" size={16} /></button>}</span></h4>
      {children}
    </div>
  );
}

/** A slider that knows its default registers its reset here, so a double-click on the row's label resets it too. */
const ResetCtx = createContext<MutableRefObject<(() => void) | null> | null>(null);

export function Pr({ label, children }: { label: ReactNode; children: ReactNode }) {
  const reset = useRef<(() => void) | null>(null);
  return (
    <ResetCtx.Provider value={reset}>
      <div className="pr"><span className="lbl" onDoubleClick={() => reset.current?.()}>{label}</span><div className="v">{children}</div></div>
    </ResetCtx.Provider>
  );
}

/** What a control sends: `edit` = one committed change (queued, saved in the background), `live` = the frames of a drag
 *  (drawn at once, never saved; null = the drag ended without a change). Provided by the Inspector, used by Slider / NumField. */
export type EditApi = { edit: (ops: EditOp[]) => void; live: (ops: EditOp[] | null) => void };
export const EditCtx = createContext<EditApi | null>(null);

/** Round away float noise from stepping (0.1 + 0.2). */
const tidy = (n: number) => Math.round(n * 1e6) / 1e6;
const stepOf = (e: React.KeyboardEvent, step: number) => (e.key === "ArrowUp" ? 1 : -1) * step * (e.shiftKey ? 10 : 1);

/** A range + its value. While the thumb moves the picture follows at once (`onLive`, or `ops` through the Inspector's
 * EditCtx: nothing is sent); the value is committed once, when the thumb is released (one engine edit per change,
 * one undo step). `def` = the control's default: double-click the value (or the row label) to reset. Up/Down in the
 * value step it; Esc undoes a typed value. `ops` = the edit ops for a value: it does onLive + onCommit for you. */
/** The keys that move a slider: only these commit from the keyboard (a Ctrl+Z let go on a focused slider must not send its old value again). */
export const SLIDE_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"]);
export function Slider({ min, max, step = 1, value, onCommit, onLive, ops, unit = "", disabled, show, def }: {
  min: number; max: number; step?: number; value: number; onCommit?: (v: number) => void; onLive?: (v: number | null) => void;
  ops?: (v: number) => EditOp[]; unit?: string; disabled?: boolean; show?: (v: number) => string; def?: number;
}) {
  const [v, setV] = useState(value);
  const [txt, setTxt] = useState<string | null>(null);
  const skip = useRef(false);
  const reg = useContext(ResetCtx);
  const api = useContext(EditCtx);
  useEffect(() => setV(value), [value]);
  const live = (x: number | null) => { if (onLive) onLive(x); else if (ops && api) api.live(x === null ? null : ops(x)); };
  const send = (x: number) => { if (onCommit) onCommit(x); else if (ops && api) api.edit(ops(x)); };
  const timer = useRef(0);
  const commit = () => {
    window.clearTimeout(timer.current);
    if (skip.current) { skip.current = false; setV(value); live(null); return; }
    if (Math.abs(v - value) > 1e-9) { send(v); live(null); } else live(null);
  };
  // a click on the bar commits a beat later, so the two clicks of a double-click (= reset) never become edits
  const commitSoon = () => { window.clearTimeout(timer.current); timer.current = window.setTimeout(commit, def !== undefined ? 280 : 0); };
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const reset = () => {
    window.clearTimeout(timer.current);
    if (def === undefined || disabled) return;
    setV(def); live(null);
    if (Math.abs(value - def) > 1e-9) send(def);
  };
  useEffect(() => { if (reg && def !== undefined) { reg.current = reset; return () => { reg.current = null; }; } }); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <input type="range" min={min} max={max} step={step} value={v} disabled={disabled}
        onChange={(e) => { const n = Number(e.target.value); setV(n); live(n); }} onPointerUp={commitSoon} onKeyUp={(e) => { if (SLIDE_KEYS.has(e.key)) commit(); }} onBlur={commit}
        onDoubleClick={reset} title={def !== undefined ? "Duplo clique: volta ao padrão" : undefined}
        style={{ "--p": `${max > min ? clamp(((v - min) / (max - min)) * 100, 0, 100) : 0}%` } as React.CSSProperties} />
      <label className="field val" onDoubleClick={reset}><input className="num" disabled={disabled}
        value={txt ?? (show ? show(v) : `${Math.round(v * 100) / 100}${unit}`)}
        // while typing the field shows exactly what was typed (no "%" or clamping mid-word); it is clamped on commit
        onFocus={(e) => { const el = e.target; setTxt(String(Math.round(v * 100) / 100)); setTimeout(() => el.select(), 0); }}
        onChange={(e) => { setTxt(e.target.value); const n = parseFloat(e.target.value.replace(",", ".")); if (!Number.isNaN(n)) { setV(clamp(n, min, max)); live(clamp(n, min, max)); } }}
        onKeyDown={(e) => {
          const el = e.target as HTMLInputElement;
          if (e.key === "Enter") el.blur();
          else if (e.key === "Escape") { e.preventDefault(); skip.current = true; el.blur(); }
          else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            const n = clamp(tidy(v + stepOf(e, step)), min, max);
            setV(n);
            setTxt(String(n));
            if (Math.abs(n - value) > 1e-9) send(n);
          }
        }} onBlur={() => { setTxt(null); commit(); }} /></label>
    </>
  );
}

/** A number field that commits on Enter / blur; Up / Down step it (Shift = x10) and commit; Esc restores and leaves. */
export function NumField({ k, value, onCommit, onLive, ops, disabled, step = 1 }: {
  k: string; value: number; onCommit?: (v: number) => void; onLive?: (v: number | null) => void; ops?: (v: number) => EditOp[]; disabled?: boolean; step?: number;
}) {
  const [v, setV] = useState(String(value));
  const skip = useRef(false);
  const api = useContext(EditCtx);
  useEffect(() => setV(String(value)), [value]);
  const live = (x: number | null) => { if (onLive) onLive(x); else if (ops && api) api.live(x === null ? null : ops(x)); };
  const send = (x: number) => { if (onCommit) onCommit(x); else if (ops && api) api.edit(ops(x)); };
  const commit = () => {
    if (skip.current) { skip.current = false; setV(String(value)); live(null); return; }
    const n = parseFloat(v.replace(",", "."));
    if (!Number.isNaN(n) && Math.abs(n - value) > 1e-9) send(tidy(Math.round(n / step) * step)); else setV(String(value));
    live(null);
  };
  return (
    <label className="field"><span className="k">{k}</span>
      <input className="num" value={v} disabled={disabled} onBlur={commit}
        // the picture follows what is typed (the number is committed on Enter / blur)
        onChange={(e) => { setV(e.target.value); const n = parseFloat(e.target.value.replace(",", ".")); if (!Number.isNaN(n)) live(tidy(Math.round(n / step) * step)); }}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          else if (e.key === "Escape") { e.preventDefault(); skip.current = true; (e.target as HTMLInputElement).blur(); }
          else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            const cur = parseFloat(v.replace(",", "."));
            const n = tidy((Number.isNaN(cur) ? value : cur) + stepOf(e, step));
            setV(String(n));
            if (Math.abs(n - value) > 1e-9) send(n);
          }
        }} /></label>
  );
}

export function Switch({ on, onChange, disabled, title }: { on: boolean; onChange: (on: boolean) => void; disabled?: boolean; title?: string }) {
  const [p, pick] = usePending<boolean>(on);
  const shown = p ?? on;
  return <button className={`switch${shown ? " on" : ""}`} role="switch" aria-checked={shown} title={title} disabled={disabled} onClick={() => { pick(!shown); onChange(!shown); }} />;
}

/** The choice just made, shown at once while the engine computes it (an edit it must render can take seconds); it gives
 * way to the real value when that changes, or after a few seconds if the engine refused. */
function usePending<T extends string | boolean>(value: T | null): [T | null, (v: T) => void] {
  const [pend, setPend] = useState<T | null>(null);
  useEffect(() => setPend(null), [value]);
  useEffect(() => {
    if (pend === null) return;
    const h = setTimeout(() => setPend(null), 6000);
    return () => clearTimeout(h);
  }, [pend]);
  return [pend ?? value, setPend];
}

export function Seg<T extends string>({ items, value, onChange, full, disabled }: {
  items: [T, string][]; value: T; onChange: (v: T) => void; full?: boolean; disabled?: boolean;
}) {
  const [shown, pick] = usePending<T>(value);
  return (
    <div className={`seg${full ? " full" : ""}`}>
      {items.map(([k, n]) => <button key={k} className={k === shown ? "on" : ""} disabled={disabled} onClick={() => { if (k !== shown) { pick(k); onChange(k); } }}>{n}</button>)}
    </div>
  );
}

export type AudioMode = "mute" | "normal" | "under_vo" | "ambient";

/** Clip sound: a small "Mudo" button (secondary, red when on) + the three sound modes as one segmented control. */
export function AudioModePicker({ value, onChange, disabled, hasSound = true }: {
  value: AudioMode; onChange: (v: AudioMode) => void; disabled?: boolean; hasSound?: boolean;
}) {
  const [shown, pick] = usePending<AudioMode>(value);
  const go = (k: AudioMode) => { if (k !== shown) { pick(k); onChange(k); } };
  const items: [AudioMode, string, string][] = [["normal", "Normal", "volume_up"], ["under_vo", "Sob a narração", "volume_down"], ["ambient", "Ambiente", "surround_sound"]];
  return (
    <div className="amode">
      <button className={`mute${shown === "mute" ? " on" : ""}`} title="Mudo" aria-label="Mudo" aria-pressed={shown === "mute"} disabled={disabled} onClick={() => go("mute")}><Icon name="volume_off" size={16} /></button>
      <div className="seg">
        {items.map(([k, n, ic]) => (
          <button key={k} className={k === shown ? "on" : ""} disabled={disabled || !hasSound} onClick={() => go(k)}><Icon name={ic} size={15} />{n}</button>
        ))}
      </div>
    </div>
  );
}

export function Chips<T extends string>({ items, value, onChange, cols = 3, disabled }: {
  items: [T, string, string][]; value: T | null; onChange: (v: T) => void; cols?: number; disabled?: boolean;
}) {
  const [shown, pick] = usePending<T>(value);
  return (
    <div className="chips" style={{ gridTemplateColumns: `repeat(${cols}, 1fr)` }}>
      {items.map(([k, n, ic]) => (
        <button key={k} className={`chip${k === shown ? " on" : ""}`} disabled={disabled} onClick={() => { if (k !== shown) { pick(k); onChange(k); } }}>
          <Icon name={ic} size={19} />{n}
        </button>
      ))}
    </div>
  );
}

/** Word-level diff, Word-style tracked changes: removed words struck in red, added ones underlined in green. */
export function wordDiff(a: string, b: string): string {
  const A = a.split(/\s+/).filter(Boolean);
  const B = b.split(/\s+/).filter(Boolean);
  const L = Array.from({ length: A.length + 1 }, () => new Array<number>(B.length + 1).fill(0));
  for (let i = A.length - 1; i >= 0; i--) for (let j = B.length - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out: [string, string[]][] = [];
  const push = (k: string, w: string) => { const last = out[out.length - 1]; if (last && last[0] === k) last[1].push(w); else out.push([k, [w]]); };
  let i = 0;
  let j = 0;
  while (i < A.length || j < B.length) {
    if (i < A.length && j < B.length && A[i] === B[j]) { push("=", A[i]); i++; j++; }
    else if (i < A.length && (j >= B.length || L[i + 1][j] >= L[i][j + 1])) { push("-", A[i]); i++; }
    else { push("+", B[j]); j++; }
  }
  return out.map(([k, w]) => (k === "=" ? esc(w.join(" ")) : k === "-" ? `<del class="rm">${esc(w.join(" "))}</del>` : `<ins class="ad">${esc(w.join(" "))}</ins>`)).join(" ");
}
