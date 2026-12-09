/**
 * Local-first part of the Efeitos track and of the lock / eye of a block (engine reel_engine/edit_fx.py): add_fx,
 * update_fx, delete_fx, dup_fx, set_block, and the gate that refuses an edit of a locked block. tlcore.apply calls
 * these; each mirrors the engine's own rules (same pt-BR messages) so the timeline and the player change the moment
 * the mouse goes up, and the engine's manifest replaces this guess a moment later.
 *
 * A filter ("grade") carries the Cor fields; its table is baked here (liveGrade.ts, the engine's maths, `live: true`)
 * until the engine's own arrives. A vignette has no table. The player (playerFx.ts) draws what is active at each time.
 */
import type { ColorGrade, EditOp, PlayerFx, PlayerManifest } from "../api";
import { gradeKey, hasCube, wantCube } from "./liveGrade.ts";
import { MAX_ROWS, moveRow, packRows } from "./tlcore.ts";

type Result = PlayerManifest | { refused: string } | null;
export const MIN_FX = 0.3;
/** Kit (IDE sermon clips): besides VidEditor's filter and vignette, black & white, the white flash and the radio voice. */
const KIT_FX = new Set(["grade", "vignette", "bw", "flash", "radio"]);
const kitFields = (o: Record<string, unknown>) => {
  const out: Record<string, unknown> = {};
  if (typeof o.radio === "boolean") out.radio = o.radio;
  if (typeof o.frames === "number") out.frames = o.frames;
  if (typeof o.color === "string") out.color = o.color;
  return out;
};
const GF = ["exposure", "contrast", "saturation", "temperature", "lut", "lut_strength"] as const;
const SLIDERS = ["exposure", "contrast", "saturation", "temperature"] as const;
export const LOCKED_MSG = "Este bloco está travado. Destrave o cadeado dele para editar.";
const r4 = (x: number) => Math.round(x * 1e4) / 1e4;
const fin = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

/** The row of every block (0 = the top one, acts last): edit_blocks.pack on the blocks' own lanes. */
export function fxRows(list: PlayerFx[]): Map<string, number> {
  return packRows(list.map((x) => ({ id: x.id, t0: x.t0, t1: x.t1, lane: x.lane })));
}
const withRows = (list: PlayerFx[]): PlayerFx[] => { const r = fxRows(list); return list.map((x) => ({ ...x, row: r.get(x.id) ?? 0 })); };

/** edit_fx._grade_of: the fields that count (a LUT "none" and a strength without a LUT are dropped). */
function gradeOf(f: Partial<ColorGrade> & Record<string, unknown>): ColorGrade {
  const g: Record<string, unknown> = {};
  for (const k of GF) if (f[k] != null) g[k] = f[k];
  if (g.lut === "none" || g.lut === "") delete g.lut;
  if (!g.lut) delete g.lut_strength;
  return g as ColorGrade;
}
const identity = (g: ColorGrade) => !g.lut && !SLIDERS.some((k) => !!g[k]);

/** The block with its live table (or without one): called after any change of its fields or amount. */
export function liveFx(f: PlayerFx, prev?: PlayerFx): PlayerFx {
  if (f.type !== "grade") { const { cgrade: _c, grade: _g, ...rest } = f; return rest; }
  const g = gradeOf(f.grade || {});
  const { cgrade: _old, ...rest } = f;
  const base = { ...rest, grade: g };
  if (identity(g)) return base;
  if (g.lut && !hasCube(String(g.lut))) { wantCube(String(g.lut)); return prev?.cgrade ? { ...base, cgrade: prev.cgrade } : base; }
  return { ...base, cgrade: { ...g, key: `${gradeKey(g)}@${f.amount}`, table: "", live: true } };
}

function gradeIn(op: Record<string, unknown>, into: Record<string, unknown>): { refused: string } | null {
  for (const f of SLIDERS) {
    if (!(f in op)) continue;
    const v = op[f];
    if (v === null) { delete into[f]; continue; }
    if (!fin(v)) return { refused: "Valor de cor inválido." };
    const x = Math.round(Math.min(100, Math.max(-100, v)) * 100) / 100;
    if (x === 0) delete into[f]; else into[f] = x;
  }
  if ("lut_strength" in op) {
    const v = op.lut_strength;
    if (v === null) delete into.lut_strength;
    else if (!fin(v)) return { refused: "Valor de cor inválido." };
    else into.lut_strength = Math.round(Math.min(1, Math.max(0, v)) * 100) / 100;
  }
  if ("lut" in op) {
    const v = op.lut;
    if (v != null && v !== "" && typeof v !== "string") return { refused: "LUT inválido." };
    if (v && v !== "none") into.lut = v; else delete into.lut;
  }
  if (!into.lut) delete into.lut_strength;
  return null;
}

const nextId = (list: PlayerFx[]) => `f${Math.max(0, ...list.map((x) => (/^f\d+$/.test(x.id) ? Number(x.id.slice(1)) : 0))) + 1}`;

function times(m: PlayerManifest, op: { t0?: unknown; t1?: unknown }, old?: PlayerFx): { t0: number; t1: number } | { refused: string } {
  const body = m.body ?? m.duration;
  const f = m.fps || 30;
  const snap = (t: number) => r4(Math.round(Math.round(t * f) / f * 1e4) / 1e4);
  if ((op.t0 != null && !fin(op.t0)) ) return { refused: "Valor inválido: início." };
  if ((op.t1 != null && !fin(op.t1))) return { refused: "Valor inválido: fim." };
  const a0 = op.t0 != null ? Number(op.t0) : old ? old.t0 : 0;
  const a1 = op.t1 != null ? Number(op.t1) : old ? old.t1 : a0 + 3;
  const t0 = snap(Math.min(Math.max(0, a0), body)), t1 = snap(Math.min(Math.max(0, a1), body));
  if (t1 - t0 < MIN_FX - 1e-6) return { refused: "O efeito precisa de pelo menos 0,3 s dentro do vídeo." };
  return { t0, t1 };
}

function setLane(list: PlayerFx[], id: string, lane: number): PlayerFx[] | { refused: string } {
  const r = moveRow(list.map((x) => ({ id: x.id, t0: x.t0, t1: x.t1, lane: x.lane })), id, lane);
  if (!(r instanceof Map)) return r;
  return list.map((x) => (r.has(x.id) ? { ...x, lane: r.get(x.id)! } : x));
}

export function fxOp(m: PlayerManifest, op: EditOp): Result {
  const list = m.fx ?? [];
  const put = (l: PlayerFx[]): PlayerManifest => { const fx = withRows(l); const { fx: _f, ...rest } = m; return fx.length ? { ...rest, fx } : (rest as PlayerManifest); };
  switch (op.op) {
    case "add_fx": {
      const typ = op.type ?? "grade";
      if (!KIT_FX.has(typ)) return { refused: "Tipo de efeito desconhecido." };
      const o = op as Record<string, unknown>;
      const t = times(m, { t0: o.t0, t1: o.t1 ?? (fin(o.d) && fin(o.t0) ? o.t0 + o.d : undefined) });
      if ("refused" in t) return t;
      let amount = 1;
      if (o.amount != null) { if (!fin(o.amount)) return { refused: "Intensidade inválida." }; amount = Math.round(Math.min(1, Math.max(0, o.amount)) * 100) / 100; }
      const grade: Record<string, unknown> = {};
      if (typ === "grade") { const bad = gradeIn(o, grade); if (bad) return bad; }
      const nm = String(o.name ?? "").trim().slice(0, 40);
      let f: PlayerFx = { id: nextId(list), type: typ, t0: t.t0, t1: t.t1, row: 0, amount, ...(nm ? { name: nm } : {}), ...(typ === "grade" ? { grade: grade as ColorGrade } : {}),
        ...kitFields(o) };
      f = liveFx(f);
      let l = [...list, f];
      if (op.lane != null) { const r = setLane(l, f.id, Number(op.lane)); if (!Array.isArray(r)) return r; l = r; }
      return put(l);
    }
    case "update_fx": {
      const i = list.findIndex((x) => x.id === op.id);
      if (i < 0) return { refused: "Efeito não encontrado." };
      const o = op as Record<string, unknown>;
      let f: PlayerFx = { ...list[i] };
      const prev = list[i];
      if (o.type != null && o.type !== f.type) {
        if (!KIT_FX.has(String(o.type))) return { refused: "Tipo de efeito desconhecido." };
        f = { id: f.id, type: o.type, t0: f.t0, t1: f.t1, row: f.row, amount: f.amount, ...(f.lane != null ? { lane: f.lane } : {}), ...(f.hidden ? { hidden: true } : {}), ...(f.locked ? { locked: true } : {}) };
      }
      if (f.type === "grade") {
        const g: Record<string, unknown> = o.reset ? {} : { ...(f.grade || {}) };
        const bad = gradeIn(o, g);
        if (bad) return bad;
        f.grade = g as ColorGrade;
      }
      if (o.amount != null) { if (!fin(o.amount)) return { refused: "Intensidade inválida." }; f.amount = Math.round(Math.min(1, Math.max(0, o.amount)) * 100) / 100; }
      if ("name" in o) { const nm = String(o.name ?? "").trim().slice(0, 40); if (nm) f.name = nm; else delete f.name; }
      if ("t0" in o || "t1" in o) { const t = times(m, { t0: o.t0, t1: o.t1 }, f); if ("refused" in t) return t; f.t0 = t.t0; f.t1 = t.t1; }
      for (const k of ["hidden", "locked"] as const) if (k in o) { if (o[k]) f[k] = true; else delete f[k]; }
      Object.assign(f, kitFields(o));
      f = liveFx(f, prev);
      let l = list.map((x, j) => (j === i ? f : x));
      if (op.lane != null) { const r = setLane(l, f.id, Number(op.lane)); if (!Array.isArray(r)) return r; l = r; }
      return put(l);
    }
    case "delete_fx": {
      if (!list.some((x) => x.id === op.id)) return { refused: "Efeito não encontrado." };
      return put(list.filter((x) => x.id !== op.id));
    }
    case "dup_fx": {
      const i = list.findIndex((x) => x.id === op.id);
      if (i < 0) return { refused: "Efeito não encontrado." };
      const f = list[i];
      const body = m.body ?? m.duration;
      const span = f.t1 - f.t0;
      const fps = m.fps || 30;
      const snap = (t: number) => r4(Math.round(Math.round(t * fps) / fps * 1e4) / 1e4);
      let t0 = f.t1;
      if (t0 + MIN_FX > body) t0 = Math.max(0, f.t0 - span);
      t0 = snap(t0);
      const { locked: _l, ...rest } = f;
      const b: PlayerFx = { ...rest, id: nextId(list), t0, t1: snap(Math.min(body, t0 + span)) };
      const l = [...list]; l.splice(i + 1, 0, b);
      return put(l);
    }
    default:
      return null;
  }
}

/** set_block {key, hidden?, locked?}: the lock / the eye of one block. */
export function setBlock(m: PlayerManifest, op: Extract<EditOp, { op: "set_block" }>): Result {
  if (op.hidden === undefined && op.locked === undefined) return { refused: "Nada para mudar." };
  const [kind, ...rest] = String(op.key || "").split(":");
  const id = rest.join(":");
  const flag = <T extends { hidden?: boolean; locked?: boolean }>(x: T): T => {
    const n = { ...x };
    if (op.hidden !== undefined) { if (op.hidden) n.hidden = true; else delete n.hidden; }
    if (op.locked !== undefined) { if (op.locked) n.locked = true; else delete n.locked; }
    return n;
  };
  if (kind === "fx") {
    if (!(m.fx || []).some((x) => x.id === id)) return { refused: "Bloco não encontrado." };
    return { ...m, fx: (m.fx || []).map((x) => (x.id === id ? flag(x) : x)) };
  }
  if (kind === "lay") {
    if (!(m.layers || []).some((x) => x.id === id)) return { refused: "Bloco não encontrado." };
    return { ...m, layers: (m.layers || []).map((x) => (x.id === id ? flag(x) : x)) };
  }
  if (kind === "ov") {
    if (!(m.overlays || []).some((x) => x.id === id)) return { refused: "Bloco não encontrado." };
    return { ...m, overlays: (m.overlays || []).map((x) => (x.id === id ? flag(x) : x)) };
  }
  if (kind === "mus") {
    const k = Number(id);
    if (!Number.isInteger(k) || !m.music[k]) return { refused: "Bloco de música não encontrado." };
    return { ...m, music: m.music.map((x, j) => (j === k ? flag(x) : x)) };
  }
  return { refused: "Este tipo de bloco não pode ser travado ou ocultado." };
}

/** edit_fx.block_locked: why an op may not run because it edits a block that is locked (null = allowed). */
export function blockLocked(m: PlayerManifest, op: EditOp): string | null {
  let b: { locked?: boolean } | undefined;
  const o = op as Record<string, unknown>;
  switch (op.op) {
    case "update_fx":
      b = (m.fx || []).find((x) => x.id === op.id);
      if (b && Object.keys(o).every((k) => ["op", "id", "locked", "hidden"].includes(k))) return null; // the lock / eye switches themselves
      break;
    case "delete_fx": b = (m.fx || []).find((x) => x.id === op.id); break;
    case "update_layer": case "delete_layer": case "set_layer_order": b = (m.layers || []).find((x) => x.id === o.id); break;
    case "update_overlay": case "delete_overlay": case "split_overlay": b = (m.overlays || []).find((x) => x.id === o.id); break;
    case "place_music": case "split_music": case "delete_music": case "set_music_kf": b = typeof o.k === "number" ? m.music[o.k] : undefined; break;
    case "set_volume": case "set_fade": if (String(o.target || "").startsWith("music:")) b = m.music[Number(String(o.target).slice(6))]; break;
    default: break;
  }
  return b?.locked ? LOCKED_MSG : null;
}

export { MAX_ROWS };
