import { useContext } from "react";
import type { ClipDuck, DuckShape, EditOp } from "../api";
import { EditCtx, SLIDE_KEYS } from "./controls";
/** Editable "sound goes down under the narration" envelope: a small graph with four draggable points (the line drags
 * too: its low part = how far it goes down, a slope = its timing) plus five small sliders, two per row (Phill 2026-11-26:
 * no number boxes). Pure UI: the parent owns the values (onChange(p, final): final=false while dragging, true on release). */
import { useEffect, useRef, useState } from "react";

export type DuckParams = { db: number; pre: number; down: number; up: number; post: number };
type Pt = 1 | 2 | 3 | 4;
type Seg = "L" | "B" | "R"; // the fade down, the low stretch, the fade up

const W = 400, H = 132, PAD = 12;
const GW = W - PAD * 2;
const BAND_W = GW * 0.4;
const XS = PAD + (GW - BAND_W) / 2; // narration start
const XE = XS + BAND_W; // narration end
const PX = 22; // pixels per second (4 s fits on the left, 5 s on the right)
const Y0 = 24, Y40 = 108; // 0 dB and -40 dB
const YAX = 118;
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
const q = (x: number, step: number) => Math.round(x / step) * step;
const t2 = (x: number) => Math.round(x * 100) / 100;
const yOf = (db: number) => Y0 + (-db / 40) * (Y40 - Y0);
const dbOf = (y: number) => -((y - Y0) / (Y40 - Y0)) * 40;
const nf = (n: number) => String(t2(n)).replace(".", ",");
const R = {
  db: [-40, 0], pre: [0, 2], down: [0.02, 2], post: [0, 2], up: [0.02, 3],
} as const;

export default function DuckGraph({ value, def, onChange, disabled }: {
  value: DuckParams; def: DuckParams; onChange: (p: DuckParams, final: boolean) => void; disabled?: boolean;
}) {
  const [cur, setCur] = useState(value);
  const live = useRef(value);
  const drag = useRef<Pt | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const [hov, setHov] = useState<Pt | null>(null);
  const seg = useRef<{ s: Seg; x: number; y: number; p: DuckParams } | null>(null);
  useEffect(() => { if (drag.current === null && seg.current === null) { setCur(value); live.current = value; } }, [value]);
  /** A drag on the line: the low stretch moves up / down (how far it goes down); a slope moves left / right (pre / post). */
  const segDown = (s: Seg) => (e: React.PointerEvent) => {
    if (disabled) return;
    e.preventDefault(); (e.currentTarget as Element).setPointerCapture(e.pointerId);
    const [x, y] = toGraph(e);
    seg.current = { s, x, y, p: { ...live.current } };
  };
  const segMove = (e: React.PointerEvent) => {
    const g = seg.current;
    if (!g) return;
    const [x, y] = toGraph(e);
    const p = { ...g.p };
    if (g.s === "B") p.db = clamp(q(g.p.db - ((y - g.y) / (Y40 - Y0)) * 40, 0.5), R.db[0], R.db[1]);
    else if (g.s === "L") p.pre = clamp(t2(q(g.p.pre - (x - g.x) / PX, 0.01)), R.pre[0], R.pre[1]);
    else p.post = clamp(t2(q(g.p.post + (x - g.x) / PX, 0.01)), R.post[0], R.post[1]);
    set(p, false);
  };
  const segUp = (e: React.PointerEvent) => {
    if (!seg.current) return;
    seg.current = null;
    try { (e.currentTarget as Element).releasePointerCapture(e.pointerId); } catch { /* already released */ }
    onChange(live.current, true);
  };

  const set = (p: DuckParams, final: boolean) => { live.current = p; setCur(p); onChange(p, final); };
  const x2 = XS - cur.pre * PX, x1 = x2 - cur.down * PX, x3 = XE + cur.post * PX, x4 = x3 + cur.up * PX;
  const yd = yOf(cur.db);
  const pos: Record<Pt, [number, number]> = { 1: [x1, Y0], 2: [x2, yd], 3: [x3, yd], 4: [x4, Y0] };

  /** Move point `pt` to the graph position (px, py); returns the new params. */
  const moveTo = (pt: Pt, px: number, py: number): DuckParams => {
    const p = { ...live.current };
    const db = clamp(q(dbOf(py), 0.5), R.db[0], R.db[1]);
    if (pt === 1) p.down = clamp(t2(q((XS - p.pre * PX - px) / PX, 0.01)), R.down[0], R.down[1]);
    else if (pt === 2) { p.pre = clamp(t2(q((XS - px) / PX, 0.01)), R.pre[0], R.pre[1]); p.db = db; }
    else if (pt === 3) { p.post = clamp(t2(q((px - XE) / PX, 0.01)), R.post[0], R.post[1]); p.db = db; }
    else p.up = clamp(t2(q((px - XE) / PX - p.post, 0.01)), R.up[0], R.up[1]);
    return p;
  };
  const toGraph = (e: React.PointerEvent): [number, number] => {
    const r = svg.current!.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * W, ((e.clientY - r.top) / r.height) * H];
  };
  const reset = (pt: Pt) => {
    if (disabled) return;
    const p = { ...live.current };
    if (pt === 1) p.down = def.down; else if (pt === 2) { p.pre = def.pre; p.db = def.db; } else if (pt === 3) { p.post = def.post; p.db = def.db; } else p.up = def.up;
    set(p, true);
  };
  const tip = (pt: Pt) => pt === 1 ? `Descida ${nf(cur.down)} s` : pt === 2 ? `${nf(cur.db)} dB · ${nf(cur.pre)} s antes` : pt === 3 ? `${nf(cur.db)} dB · ${nf(cur.post)} s depois` : `Subida ${nf(cur.up)} s`;

  const line = `M${PAD},${Y0} L${x1},${Y0} L${x2},${yd} L${x3},${yd} L${x4},${Y0} L${W - PAD},${Y0}`;
  const area = `${line} L${W - PAD},${YAX} L${PAD},${YAX} Z`;
  const tipPt = hov ?? drag.current;
  const tw = tipPt ? tip(tipPt).length * 5.6 + 10 : 0;
  const tx = tipPt ? clamp(pos[tipPt][0] - tw / 2, 2, W - tw - 2) : 0;
  const ty = tipPt ? (pos[tipPt][1] < 60 ? pos[tipPt][1] + 12 : pos[tipPt][1] - 28) : 0;

  return (
    <div className="dg">
      <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="group" aria-label="Curva do volume sob a narração">
        <rect x={XS} y={8} width={BAND_W} height={YAX - 8} rx={3} fill="var(--accent)" opacity={0.09} />
        <text x={(XS + XE) / 2} y={YAX - 6} textAnchor="middle" fontSize={10} fill="var(--dim)">Narração</text>
        <line x1={PAD} x2={W - PAD} y1={Y0} y2={Y0} stroke="var(--line2)" strokeDasharray="2 3" />
        <line x1={PAD} x2={W - PAD} y1={yOf(-12)} y2={yOf(-12)} stroke="var(--line)" strokeDasharray="2 3" />
        <text x={PAD} y={Y0 - 5} fontSize={9} fill="var(--faint)">0 dB</text>
        <text x={PAD} y={yOf(-12) - 3} fontSize={9} fill="var(--faint)">−12</text>
        <line x1={PAD} x2={W - PAD} y1={YAX} y2={YAX} stroke="var(--line2)" />
        <line x1={XS} x2={XS} y1={YAX - 3} y2={YAX + 3} stroke="var(--dim)" /><line x1={XE} x2={XE} y1={YAX - 3} y2={YAX + 3} stroke="var(--dim)" />
        <path d={area} fill="var(--accent)" opacity={0.16} />
        <path d={line} fill="none" stroke="var(--accentInk)" strokeWidth={2} strokeLinejoin="round" />
        {/* the line itself: wide invisible strokes to grab (low stretch = up / down, slopes = left / right) */}
        {([["L", `M${x1},${Y0} L${x2},${yd}`, "ew-resize"], ["B", `M${x2},${yd} L${x3},${yd}`, "ns-resize"], ["R", `M${x3},${yd} L${x4},${Y0}`, "ew-resize"]] as [Seg, string, string][]).map(([s, d, cur0]) => (
          <path key={s} d={d} fill="none" stroke="transparent" strokeWidth={14} style={{ cursor: disabled ? "default" : cur0 }}
            onPointerDown={segDown(s)} onPointerMove={segMove} onPointerUp={segUp} onPointerCancel={segUp} />
        ))}
        {([1, 2, 3, 4] as Pt[]).map((pt) => {
          const [cx, cy] = pos[pt];
          return (
            <g key={pt} className="pt-h" tabIndex={disabled ? -1 : 0} role="slider" aria-label={tip(pt)} aria-valuetext={tip(pt)} aria-valuenow={0}
              style={{ cursor: disabled ? "default" : "grab", opacity: disabled ? 0.5 : 1 }}
              onPointerEnter={() => setHov(pt)} onPointerLeave={() => setHov((h) => (h === pt ? null : h))} onFocus={() => setHov(pt)} onBlur={() => setHov((h) => (h === pt ? null : h))}
              onPointerDown={(e) => { if (disabled) return; e.preventDefault(); (e.currentTarget as Element).setPointerCapture(e.pointerId); drag.current = pt; setHov(pt); }}
              onPointerMove={(e) => { if (drag.current !== pt) return; const [px, py] = toGraph(e); set(moveTo(pt, px, py), false); }}
              onPointerUp={(e) => { if (drag.current !== pt) return; drag.current = null; try { (e.currentTarget as Element).releasePointerCapture(e.pointerId); } catch { /* already released */ } onChange(live.current, true); }}
              onPointerCancel={() => { if (drag.current === pt) { drag.current = null; onChange(live.current, true); } }}
              onDoubleClick={() => reset(pt)}
              onKeyDown={(e) => {
                if (disabled) return;
                const k = e.key, m = e.shiftKey ? 10 : 1;
                const dx = k === "ArrowRight" ? 1 : k === "ArrowLeft" ? -1 : 0, dy = k === "ArrowUp" ? 1 : k === "ArrowDown" ? -1 : 0;
                if (!dx && !dy) return;
                e.preventDefault();
                // arrows move the point on screen: right = later in time, up = louder
                const p = { ...live.current };
                const s = 0.01 * m, d = 0.5 * m;
                if (pt === 1) p.down = p.down - dx * s;
                else if (pt === 2) { p.pre = p.pre - dx * s; p.db = p.db + dy * d; }
                else if (pt === 3) { p.post = p.post + dx * s; p.db = p.db + dy * d; }
                else p.up = p.up + dx * s;
                p.down = clamp(t2(p.down), R.down[0], R.down[1]); p.pre = clamp(t2(p.pre), R.pre[0], R.pre[1]); p.post = clamp(t2(p.post), R.post[0], R.post[1]);
                p.up = clamp(t2(p.up), R.up[0], R.up[1]); p.db = clamp(q(p.db, 0.5), R.db[0], R.db[1]);
                set(p, true);
              }}>
              <circle cx={cx} cy={cy} r={11} fill="transparent" />
              <circle className="dot" cx={cx} cy={cy} r={hov === pt ? 6.5 : 5.5} fill="#F2F4F7" stroke="var(--accent)" strokeWidth={1.5} />
            </g>
          );
        })}
        {tipPt && (
          <g pointerEvents="none">
            <rect x={tx} y={ty} width={tw} height={17} rx={3} fill="var(--raised)" stroke="var(--line2)" />
            <text x={tx + tw / 2} y={ty + 12} textAnchor="middle" fontSize={10.5} fill="var(--ink)">{tip(tipPt)}</text>
          </g>
        )}
      </svg>
      <div className="dg-sl">
        {([["db", "Quanto baixa", "dB", 0.5], ["pre", "Antes da fala", "s", 0.01], ["down", "Descida", "s", 0.01], ["post", "Depois da fala", "s", 0.01], ["up", "Subida", "s", 0.01]] as [keyof DuckParams, string, string, number][]).map(([k, label, unit, step]) => (
          <MiniSlider key={k} label={label} unit={unit} min={R[k][0]} max={R[k][1]} step={step} v={cur[k]} def={def[k]} disabled={disabled}
            onLive={(n) => set({ ...live.current, [k]: n }, false)} onDone={() => onChange(live.current, true)} />
        ))}
      </div>
    </div>
  );
}

/** A compact slider (label + value above a thin bar): dragged = live, released = saved, double click = the default. */
function MiniSlider({ label, unit, min, max, step, v, def, disabled, onLive, onDone }: {
  label: string; unit: string; min: number; max: number; step: number; v: number; def: number; disabled?: boolean;
  onLive: (n: number) => void; onDone: () => void;
}) {
  const pct = `${((v - min) / (max - min)) * 100}%`;
  const txt = unit === "dB" ? (v === 0 ? "não baixa" : `${nf(v)} dB`) : `${nf(v)} s`;
  return (
    <label className="dg-ms" onDoubleClick={() => { if (!disabled) { onLive(def); onDone(); } }} title="Duplo clique: volta ao padrão">
      <span className="dg-ms-h"><span>{label}</span><b>{txt}</b></span>
      <input type="range" min={min} max={max} step={step} value={v} disabled={disabled} style={{ "--p": pct } as React.CSSProperties}
        onChange={(e) => onLive(Number(e.target.value))} onPointerUp={onDone} onKeyUp={(e) => { if (SLIDE_KEYS.has(e.key)) onDone(); }} />
    </label>
  );
}

/** A clip's ducking shape (engine duck.py): the curve around a narration line, dragged here or on the timeline (a tall
 *  track shows the same points on the clip). Dragging previews live; letting go saves. */
export function DuckEditor({ target, d, edit, busy }: { target: string; d: ClipDuck; edit: (ops: EditOp[]) => void; busy: boolean }) {
  const api = useContext(EditCtx);
  const opOf = (p: DuckShape): EditOp => {
    const o: Record<string, unknown> = { op: "set_audio_duck", target };
    for (const k of ["db", "pre", "down", "up", "post"] as (keyof DuckShape)[]) o[k] = Math.abs(p[k] - d.def[k]) < 1e-6 ? null : p[k];
    return o as EditOp;
  };
  return (
    <DuckGraph value={{ db: d.db, pre: d.pre, down: d.down, up: d.up, post: d.post }} def={d.def} disabled={busy}
      onChange={(p, fin) => { if (fin) { api?.live(null); edit([opOf(p)]); } else api?.live([opOf(p)]); }} />
  );
}

