/**
 * Local-first edits, part 2 (the inspector's controls): what the engine does to the manifest for set_transform,
 * set_volume / set_fade / set_duck, set_animation, set_blend, set_text_style / update_layer (look only), the logo's opacity.
 * Called by tlcore.apply for the ops it does not do itself. Every function mirrors the engine's own maths (named in each
 * comment) so the preview and the committed state show what the engine will confirm a moment later; the engine's manifest
 * still replaces this one (nothing here is the source of truth). A function returns null when the engine alone can say
 * (the control then waits for it, as before) and { refused } with the engine's own pt-BR message.
 */
import type { AnimSpec, CaptionBlock, EditOp, GainKey, MotionKey, OverlayClip, ParamValue, PlayerLayer, PlayerManifest, PlayerShot } from "../api";
import { musicWith } from "./tlcore.ts";
import { ASPECT, H, W } from "./frame.ts"; // the reel's frame (engine canvas.py), live

type Result = PlayerManifest | { refused: string } | null;
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
const rnd = (x: number, d: number) => { const k = 10 ** d; return Math.round(x * k) / k; };
const finite = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

// ---------------------------------------------------------------- set_transform (engine edit_shot.set_transform + framing.tf_layout)

const FIT_CY = 0.46, BLUR = 30, DIM = 0.72, ZOOM = 1.08; // framing.py
const CROPS: Record<string, number | null> = { original: null, "16:9": 16 / 9, "9:16": 9 / 16, "1:1": 1 };
type Tf = { crop: string; fit: "fill" | "fit"; x: number; y: number; scale: number; rotation: number; opacity: number; bg?: "black" | "blur" };
const TF0: Tf = { crop: "original", fit: "fill", x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 };

/** framing.mismatched: a picture whose shape is far from the frame's (9:16: wider than tall; 16:9 / 1:1: aspect ratios
 *  more than 1.35 apart) gets fit_blur. */
export function mismatched(sw: number, sh: number): boolean {
  if (!(sw > 0 && sh > 0)) return false;
  if (ASPECT === "9:16") return sw > sh;
  const a = W / H, c = sw / sh;
  return Math.max(a, c) / Math.min(a, c) > 1.35;
}

/** framing.geometry (fit_blur): the picture at 94 % of the frame's width, or of its height when that is tighter
 *  (centred), else a little above the middle. -> fg [x, y, w, h] (even px). */
export function fitBox(sw: number, sh: number): [number, number, number, number] {
  let fw = Math.round((W * 0.94) / 2) * 2;
  let fh = Math.round((fw * sh) / sw / 2) * 2;
  let cy = H * FIT_CY;
  if (fh > H * 0.94) { fh = Math.round((H * 0.94) / 2) * 2; fw = Math.round((fh * sw) / sh / 2) * 2; cy = H / 2; }
  const fy = Math.round((cy - fh / 2) / 2) * 2;
  return [Math.floor((W - fw) / 2), fy, fw, fh];
}

/** framing.tf_layout + tf_player: the shot's transform -> the player's `tf` (crop, box, rotation, opacity, fit, background). */
export function tfLayout(t: Tf, sw: number, sh: number, cxIn: number, cy?: number): NonNullable<PlayerShot["tf"]> {
  const cx = clamp(cxIn, 0, 1);
  const a = CROPS[t.crop];
  let x0 = 0, y0 = 0, x1 = 1, y1 = 1;
  if (a && Math.abs(sw / sh - a) > 1e-3) {
    if (sw / sh > a) { const f = (sh * a) / sw; x0 = (1 - f) * cx; x1 = x0 + f; }
    else { const f = sw / a / sh; y0 = (1 - f) / 2; y1 = y0 + f; }
  }
  const pw = sw * (x1 - x0), ph = sh * (y1 - y0);
  const s = (t.fit === "fill" ? Math.max : Math.min)(W / pw, H / ph);
  const bw = pw * s, bh = ph * s;
  let bx = W / 2, by = H / 2;
  if (t.fit === "fill" && x1 - x0 > 0.999) bx = W / 2 + (bw - W) * (0.5 - cx);
  if (t.fit === "fill" && y1 - y0 > 0.999 && cy !== undefined) by = H / 2 + (bh - H) * (0.5 - cy);
  if (t.fit === "fit") by = Math.min(Math.max(FIT_CY * H, bh / 2), H - bh / 2);
  const out: NonNullable<PlayerShot["tf"]> = {
    crop: [rnd(x0, 6), rnd(y0, 6), rnd(x1, 6), rnd(y1, 6)],
    box: [rnd(bx + t.x, 3), rnd(by + t.y, 3), rnd(bw * t.scale, 3), rnd(bh * t.scale, 3)],
    rot: t.rotation, opacity: t.opacity, fit: t.fit,
  };
  if (t.fit === "fit" || t.bg === "blur") out.bg = { blur: BLUR, dim: DIM, zoom: ZOOM }; // Ajustar / Fundo desfocado
  return out;
}

/** The transform fields of an op laid over `base` (engine edit_shot.set_transform / edit_overlay._tf_in): the new transform,
 *  { refused } with the engine's message, or null when the engine alone can say (a value that is not a number). */
function mergeTf(base: Tf, o: Record<string, unknown>): Tf | { refused: string } | null {
  const tf: Tf = { ...base };
  if ("crop" in o) { if (typeof o.crop !== "string" || !(o.crop in CROPS)) return { refused: "Recorte inválido (use original, 16:9, 9:16 ou 1:1)." }; tf.crop = o.crop; }
  if ("fit" in o) { if (o.fit !== "fill" && o.fit !== "fit") return { refused: "Use Preencher ou Ajustar." }; tf.fit = o.fit; }
  if ("bg" in o) { if (o.bg !== "black" && o.bg !== "blur") return { refused: "Fundo inválido (preto ou desfocado)." }; tf.bg = o.bg; }
  for (const [key, lo, hi] of [["x", -2160, 2160], ["y", -3840, 3840], ["scale", 0.25, 4], ["opacity", 0, 1]] as const) {
    const v = o[key];
    if (v === undefined || v === null) continue;
    if (!finite(v)) return null;
    tf[key] = rnd(clamp(v, lo, hi), 4);
  }
  if (o.rotation !== undefined && o.rotation !== null) {
    if (!finite(o.rotation)) return null;
    tf.rotation = rnd((((o.rotation + 180) % 360) + 360) % 360 - 180, 3);
  }
  return tf;
}

/** update_overlay's picture / sound fields on a clip that already has its new time (engine edit_overlay.update_overlay + the
 *  resolve that follows): the transform (scale, position, rotation, opacity, Preencher / Ajustar, recorte, reset), the
 *  in-point and the volume. The same set of fields tlcore.overlayOp lets through. null = the engine alone can say. */
export const OV_LOCAL = new Set(["crop", "fit", "x", "y", "scale", "rotation", "opacity", "reset_transform", "in", "vol"]);
export function overlayLocal(m: PlayerManifest, o: OverlayClip, op: Record<string, unknown>): OverlayClip | { refused: string } | null {
  let n: OverlayClip = o;
  const src = m.sources[o.src];
  if (op.reset_transform) {
    const { tf: _t, hand: _h, ...rest } = n;
    n = rest as OverlayClip;
  }
  if (["crop", "fit", "x", "y", "scale", "rotation", "opacity"].some((k) => k in op)) {
    if (!src?.w || !src?.h) return null;
    // the overlay's engine refuses a value outside the limits (a scene's clamps it)
    for (const [key, what, lo, hi] of [["x", "posição horizontal", -2160, 2160], ["y", "posição vertical", -3840, 3840], ["scale", "escala", 0.25, 4], ["opacity", "opacidade", 0, 1]] as const) {
      const v = op[key];
      if (finite(v) && (v < lo || v > hi)) return { refused: `Valor fora do limite: ${what}.` };
    }
    const tf = mergeTf({ ...TF0, ...(n.hand as Partial<Tf> | undefined) }, op);
    if (!tf || "refused" in tf) return tf;
    const plain = (Object.keys(TF0) as (keyof Tf)[]).every((k) => tf[k] === TF0[k]); // equal to the default = no transform
    if (plain) { const { tf: _t, hand: _h, ...rest } = n; n = rest as OverlayClip; }
    else n = { ...n, tf: tfLayout(tf, src.w, src.h, 0.5), hand: tf as OverlayClip["hand"] };
  }
  if ("vol" in op && op.vol !== undefined) {
    const v = op.vol === null ? 0 : op.vol;
    if (!finite(v)) return null;
    if (v < -40 || v > 12) return null; // the engine's refusal
    const nv = Math.abs(v) < 0.05 ? 0 : rnd(v, 1);
    const d = nv - (o.vol ?? 0);
    const { vol: _v, ...rest } = n;
    n = { ...rest, ...(nv ? { vol: nv } : {}), keys: n.keys.map(([t, db]) => [t, db + d] as GainKey) };
  }
  return n;
}

export function setTransform(m: PlayerManifest, op: Extract<EditOp, { op: "set_transform" }>): Result {
  const k = op.k;
  const s = Number.isInteger(k) ? m.shots[k] : undefined;
  if (!s) return { refused: "Cena inválida." };
  const { tf: _t, ...rest } = s;
  if (op.reset) {
    const { transform: _x, ...hand } = s.hand || {};
    const n = { ...rest, ...(Object.keys(hand).length ? { hand } : {}) } as PlayerShot;
    if (!Object.keys(hand).length) delete n.hand;
    return { ...m, shots: m.shots.map((x, i) => (i === k ? n : x)) };
  }
  const src = m.sources[s.src];
  if (!src?.w || !src?.h) return null;
  let cur = s.hand?.transform as Partial<Tf> | undefined;
  if (!cur) { // start from how the shot looks now: a whole-frame (fit) shot stays whole
    const mode = s.kind === "photo" ? "fill" : s.framing?.mode;
    cur = { fit: mode === "fit_blur" || mode === "card_text" ? "fit" : "fill" };
  }
  const tf = mergeTf({ ...TF0, ...cur }, op as unknown as Record<string, unknown>);
  if (!tf || "refused" in tf) return tf;
  const n = { ...rest, tf: tfLayout(tf, src.w, src.h, s.cx ?? 0.5, s.cy), hand: { ...s.hand, transform: tf } } as PlayerShot;
  return { ...m, shots: m.shots.map((x, i) => (i === k ? n : x)) };
}

// ---------------------------------------------------------------- set_framing (engine edit.set_framing + framing.geometry)

/** Preencher (fill) / Inteiro com fundo desfocado (fit_blur) of one clip. The card (card_text) needs the engine's shadow picture. */
export function setFraming(m: PlayerManifest, op: Extract<EditOp, { op: "set_framing" }>): Result {
  if (op.all) return null; // every horizontal clip: the engine decides which and keeps the line-anchored cuts
  const k = op.k;
  const s = typeof k === "number" && Number.isInteger(k) ? m.shots[k] : undefined;
  if (!s) return { refused: "Cena inválida." };
  if (op.mode !== "fill" && op.mode !== "fit_blur" && op.mode !== "card_text") return { refused: "Enquadramento inválido." };
  if (s.kind === "photo") return { refused: "Foto não tem esse ajuste." };
  if (op.mode === "card_text") return null;
  const src = m.sources[s.src];
  if (!src?.w || !src?.h) return null;
  const { framing: _f, ...rest } = s;
  let n: PlayerShot = rest as PlayerShot;
  if (op.mode === "fit_blur" && mismatched(src.w, src.h)) { // a clip of the frame's own shape is always filled
    n = { ...rest, framing: { mode: "fit_blur", fg: fitBox(src.w, src.h), blur: BLUR * Math.min(W, H) / 1080, dim: DIM, zoom: ZOOM } } as PlayerShot;
  }
  return { ...m, shots: m.shots.map((x, i) => (i === k ? n : x)) };
}

// ---------------------------------------------------------------- set_animation (engine edit_motion windows / keys)

const AMP = 0.06, SLIDE_PX = 54, FPS = 30;
const ease = (p: number) => (1 - Math.cos(Math.PI * clamp(p, 0, 1))) / 2;
type Win = [string, string, number, number]; // slot, kind, start, end

function windows(an: AnimSpec | undefined, t0: number, t1: number): Win[] {
  const a = an || {};
  if (a.loop && (a.loop.kind === "push_in" || a.loop.kind === "pull_out")) return [["loop", a.loop.kind, t0, t1]];
  const on = (k?: string) => !!k && k !== "none";
  let di = a.in && on(a.in.kind) ? Number(a.in.dur) || 0 : 0;
  let dout = a.out && on(a.out.kind) ? Number(a.out.dur) || 0 : 0;
  const L = Math.max(t1 - t0, 1e-6);
  if (di + dout > L) { const k = L / (di + dout); di *= k; dout *= k; }
  const out: Win[] = [];
  if (di) out.push(["in", a.in!.kind, t0, t0 + di]);
  if (dout) out.push(["out", a.out!.kind, t1 - dout, t1]);
  return out;
}
function raw(ws: Win[], t: number): [number, number, number] {
  let f = 1, dx = 0, o = 1;
  for (const [slot, kind, w0, w1] of ws) {
    const p = ease((t - w0) / Math.max(w1 - w0, 1e-6));
    if (kind === "push_in") f *= slot === "in" ? 1 - AMP + AMP * p : 1 + AMP * p;
    else if (kind === "pull_out") f *= slot === "out" ? 1 - AMP * p : 1 + AMP * (1 - p);
    else if (kind === "slide") dx += slot === "in" ? SLIDE_PX * (1 - p) : -SLIDE_PX * p;
    else if (kind === "fade") o *= slot === "in" ? p : 1 - p;
  }
  return [f, dx, o];
}
/** edit_motion.keys for a shot: [t, scale, dx, opacity] at every frame (scale normalised so the canvas never shows an edge). */
function motionKeys(an: AnimSpec, t0: number, t1: number): MotionKey[] | null {
  const ws = windows(an, t0, t1);
  if (!ws.length) return null;
  const fmin = Math.min(1, raw(ws, t0)[0], raw(ws, t1)[0]);
  const n = Math.max(1, Math.round((t1 - t0) * FPS));
  const out: MotionKey[] = [];
  for (let i = 0; i <= n; i++) {
    const t = rnd(t0 + i / FPS, 4);
    const [f0, dx, o] = raw(ws, t);
    out.push([t, rnd((f0 / fmin) * (1 + (2 * Math.abs(dx)) / W), 5), rnd(dx, 2), rnd(o, 4)]);
  }
  return out;
}

export function setAnimation(m: PlayerManifest, op: Extract<EditOp, { op: "set_animation" }>): Result {
  const kinds = op.slot === "loop" ? ["none", "push_in", "pull_out"] : ["none", "push_in", "pull_out", "slide", "fade"];
  if (!["in", "out", "loop"].includes(op.slot)) return { refused: "Escolha entrada, saída ou contínua." };
  const kind = op.kind || "none";
  if (!kinds.includes(kind)) return { refused: op.slot !== "loop" ? "Animação não disponível (só as calmas: aproximar, afastar, deslizar, esmaecer)." : "Animação contínua: só aproximar ou afastar." };
  const dur = rnd(clamp(finite(op.dur) ? op.dur : 0.6, 0.2, 2), 3);
  const build = (cur: AnimSpec | undefined): AnimSpec | undefined => {
    const an: AnimSpec = { ...(cur || {}) };
    if (kind === "none") delete an[op.slot];
    else {
      (an as Record<string, unknown>)[op.slot] = op.slot === "loop" ? { kind } : { kind, dur };
      for (const s of op.slot === "loop" ? (["in", "out"] as const) : (["loop"] as const)) delete an[s];
    }
    return Object.keys(an).length ? an : undefined;
  };
  if (op.id.startsWith("shot:")) {
    const k = Number(op.id.slice(5));
    const s = Number.isInteger(k) ? m.shots[k] : undefined;
    if (!s) return { refused: "Cena inválida." };
    const an = build(s.hand?.anim);
    const { mo: _mo, ...rest } = s;
    const hand = { ...(s.hand || {}) };
    if (an) hand.anim = an; else delete hand.anim;
    const mo = an ? motionKeys(an, s.t0, s.t1) : null;
    const n = { ...rest, ...(mo ? { mo } : {}), ...(Object.keys(hand).length ? { hand } : {}) } as PlayerShot;
    if (!Object.keys(hand).length) delete n.hand;
    return { ...m, shots: m.shots.map((x, i) => (i === k ? n : x)) };
  }
  const L = (m.layers || []).find((x) => x.id === op.id);
  if (!L) return { refused: "Camada não encontrada." };
  const an = build((L as { anim?: AnimSpec }).anim);
  const n = { ...L } as PlayerLayer & { anim?: AnimSpec };
  if (an) n.anim = an; else delete n.anim; // the picture of a layer's animation is the engine's (text frames / baked video)
  return { ...m, layers: (m.layers || []).map((x) => (x.id === op.id ? n : x)) };
}

// ---------------------------------------------------------------- set_volume / set_fade / set_duck (engine edit_color._set_mix)

const FADE_MAX = 10;

export function setMix(m: PlayerManifest, op: Extract<EditOp, { op: "set_volume" | "set_fade" }>): Result {
  const target = String(op.target || "");
  const upd: { db?: number | null; fade_in?: number | null; fade_out?: number | null } = {};
  if (op.op === "set_volume") {
    if (op.db !== null && !finite(op.db)) return { refused: "Volume inválido." };
    upd.db = op.db === null ? null : rnd(clamp(op.db, -60, 12), 1);
  } else {
    const fade = (x: number | null | undefined) => { if (x === null) return null; if (!finite(x)) throw new Error("bad"); return rnd(clamp(x, 0, FADE_MAX), 2); };
    try {
      if ("in" in op) upd.fade_in = fade(op.in);
      if ("out" in op) upd.fade_out = fade(op.out);
    } catch { return { refused: "Duração de fade inválida." }; }
    if (!("in" in op) && !("out" in op)) return { refused: "Informe o fade de entrada e/ou de saída." };
  }
  const was = m.mix?.[target] ?? { db: 0, fade_in: 0, fade_out: 0 };
  const newDb = upd.db !== undefined ? upd.db ?? 0 : was.db;
  const delta = newDb - was.db;
  const next = (cur: number | undefined, u: number | null | undefined) => (u === undefined ? cur : u === null ? undefined : u);

  if (target.startsWith("music:")) { // one block's own volume / fades: the music levels are redone as the engine does (tlcore.musicWith)
    const k = Number(target.slice(6));
    const b = m.music[k];
    if (!b || !m.audio) return b ? null : { refused: "Bloco de música não encontrado." };
    const own = { ...(b.own || {}) };
    if (upd.db !== undefined) { if (upd.db === null || upd.db === 0) delete own.db; else own.db = upd.db; }
    if (upd.fade_in !== undefined) { if (upd.fade_in === null) delete own.fade_in; else own.fade_in = upd.fade_in; }
    if (upd.fade_out !== undefined) { if (upd.fade_out === null) delete own.fade_out; else own.fade_out = upd.fade_out; }
    const blocks = m.music.map((x, i) => (i === k ? { ...x, own: Object.keys(own).length ? own : undefined } : x));
    return musicWith(m, blocks as PlayerManifest["music"]);
  }
  const mixed = { db: newDb, fade_in: next(was.fade_in, upd.fade_in) ?? 0, fade_out: next(was.fade_out, upd.fade_out) ?? 0 };
  const withMix = (x: PlayerManifest): PlayerManifest => ({ ...x, mix: { ...(x.mix || {}), [target]: mixed } });
  if (target === "music") return null; // the reel-wide music level: the engine redoes every block
  if (target.startsWith("sfx:")) {
    const id = target.slice(4);
    const look = m.look;
    const x = look?.sfx.find((y) => y.for === id);
    if (!look || !x) return null;
    if (upd.fade_in !== undefined || upd.fade_out !== undefined) return null;
    const sfx = look.sfx.map((y) => (y === x ? { ...y, gain_db: y.gain_db + delta, db: upd.db === null || upd.db === 0 ? undefined : upd.db ?? y.db } : y));
    return withMix({ ...m, look: { ...look, sfx } });
  }
  const fades = <T extends { fade_in?: number; fade_out?: number }>(o: T): T => {
    const r = { ...o };
    const fi = next(o.fade_in, upd.fade_in); const fo = next(o.fade_out, upd.fade_out);
    if (fi === undefined) delete r.fade_in; else r.fade_in = fi;
    if (fo === undefined) delete r.fade_out; else r.fade_out = fo;
    return r;
  };
  if (target.startsWith("shot:")) {
    const k = Number(target.slice(5));
    const s = m.shots[k];
    if (!s) return { refused: "Cena inválida." };
    if (s.kind !== "clip") return { refused: "Foto não tem som." };
    const n = { ...fades(s), gain_db: rnd((s.gain_db ?? 0) + delta, 2) } as PlayerShot;
    if (!n.gain_db) delete n.gain_db;
    if (s.bite && m.bites) { // a soundbite's picture: its volume and fades are its voice's (the bite's parts under it)
      if (n.duck) n.duck = { ...n.duck, base: rnd(n.duck.base + delta, 2) };
      delete n.gain_db;
      const bites = m.bites.map((b) => (b.id !== s.bite || !b.parts ? b : {
        ...b, parts: b.parts.map((p) => (p.t1 <= s.t0 || p.t0 >= s.t1 ? p : {
          ...fades(p), ...(p.base != null ? { base: rnd(p.base + delta, 2) } : {}),
          ...(p.keys ? { keys: p.keys.map(([t, db]) => [t, rnd(db + delta, 2)] as [number, number]) } : {}),
        })),
      }));
      return withMix({ ...m, shots: m.shots.map((x, i) => (i === k ? n : x)), bites });
    }
    return withMix({ ...m, shots: m.shots.map((x, i) => (i === k ? n : x)) });
  }
  const v = m.vo.find((x) => x.id === target);
  if (v) return withMix({ ...m, vo: m.vo.map((x) => (x === v ? { ...fades(x), gain_db: rnd(x.gain_db + delta, 2) } : x)) });
  const b = (m.bites || []).find((x) => x.id === target);
  if (b) return withMix({ ...m, bites: (m.bites || []).map((x) => (x === b ? { ...fades(x), gain_db: rnd(x.gain_db + delta, 2) } : x)) });
  return { refused: "Áudio não encontrado." };
}

/** set_duck: the settings the inspector shows. (The music's dip under speech is laid out by the engine: the sound changes when it answers.) */
export function setDuck(m: PlayerManifest, op: Extract<EditOp, { op: "set_duck" }>): Result {
  const d = m.audio?.duck;
  if (!m.audio || !d) return null;
  if (op.reset) return { ...m, audio: { ...m.audio, duck: { ...d, on: true, db: d.def.db, attack: d.def.attack, release: d.def.release } } };
  const n = { ...d };
  if (op.on !== undefined) n.on = !!op.on;
  for (const f of ["db", "attack", "release"] as const) {
    const v = op[f];
    if (v === undefined) continue;
    n[f] = v === null ? d.def[f] : v;
  }
  return { ...m, audio: { ...m.audio, duck: n } };
}

// ---------------------------------------------------------------- set_blend, the logo's opacity

export function setBlend(m: PlayerManifest, op: Extract<EditOp, { op: "set_blend" }>): Result {
  if (op.mode !== "normal" && op.mode !== "screen") return { refused: "Mistura inválida (normal ou tela)." };
  const put = <T extends { blend?: string }>(x: T): T => { const n = { ...x }; if (op.mode === "normal") delete n.blend; else n.blend = op.mode; return n; };
  const g = m.look?.graphics.find((x) => x.id === op.id);
  if (g && m.look) return { ...m, look: { ...m.look, graphics: m.look.graphics.map((x) => (x === g ? put(x) : x)) } };
  const L = (m.layers || []).find((x) => x.id === op.id);
  if (!L) return { refused: "Camada não encontrada." };
  if (L.kind !== "element") return { refused: "Só elementos e gráficos têm mistura." };
  return { ...m, layers: (m.layers || []).map((x) => (x === L ? put(L) : x)) };
}

/** A piece's params with a change merged in (null = the spec's default; reset = all defaults). */
function mergeParams(cur: Record<string, ParamValue> | undefined, pdef: Record<string, ParamValue> | undefined, ch: Record<string, ParamValue | null> | undefined, reset?: boolean): Record<string, ParamValue> {
  const out: Record<string, ParamValue> = reset ? { ...(pdef || {}) } : { ...(cur || {}) };
  for (const [k, v] of Object.entries(ch || {})) { if (v === null) { if (pdef && k in pdef) out[k] = pdef[k]; else delete out[k]; } else out[k] = v; }
  return out;
}

/** set_look_params: the values the inspector shows change at once. A house piece is a video the engine draws again with
 *  the new values (a few seconds): until it answers the old picture stays; only the logo's opacity is a plain number here. */
export function setLookParams(m: PlayerManifest, op: Extract<EditOp, { op: "set_look_params" }>): Result {
  const look = m.look;
  if (!look) return null;
  if (op.id === "watermark") {
    const wm = look.watermark;
    if (!wm) return null;
    const params = mergeParams(wm.params, wm.pdef, op.params, op.reset);
    const o = params.opacity;
    const opacity = finite(o) ? rnd(clamp(o, 0.05, 1), 3) : wm.opacity;
    return { ...m, look: { ...look, watermark: { ...wm, opacity, params } } };
  }
  if (op.id === "end_card" && look.end_card) return { ...m, look: { ...look, end_card: { ...look.end_card, params: mergeParams(look.end_card.params, look.end_card.pdef, op.params, op.reset) } } };
  const g = look.graphics.find((x) => x.id === op.id);
  if (!g) return null;
  return { ...m, look: { ...look, graphics: look.graphics.map((x) => (x === g ? { ...x, params: mergeParams(x.params, x.pdef, op.params, op.reset) } : x)) } };
}

/** update_layer with only `params` on an element: the values the inspector shows (the video is drawn again by the engine). */
export function updateElementParams(m: PlayerManifest, op: Extract<EditOp, { op: "update_layer" }>): Result {
  const L = (m.layers || []).find((x) => x.id === op.id);
  const keys = Object.keys(op).filter((k) => k !== "op" && k !== "id");
  if (!L || L.kind !== "element" || keys.length !== 1 || keys[0] !== "params") return null;
  const ch = op.params as Record<string, ParamValue | null>;
  return { ...m, layers: (m.layers || []).map((x) => (x === L ? { ...L, params: mergeParams(L.params, L.pdef, ch) } : x)) };
}

// ---------------------------------------------------------------- text look: colour, size, position, alignment (engine edit_text.set_text_style)

type Style = { size?: number | null; color?: string | null; x?: number | null; y?: number | null; align?: "left" | "center" | "right" | null };
const STYLE_KEYS = ["size", "color", "x", "y", "align"] as const;
const shiftBox = (box: number[] | null | undefined, dx: number, dy: number) => (box ? [box[0] + dx, box[1] + dy, box[2] + dx, box[3] + dy] : box);

/** The caption block with a look change applied to every chunk of it (all) or to one chunk: the block's own numbers and
 *  every chunk's own, with the keyword box moved / scaled together with the text (the engine lays them out again). */
function restyleCap(cap: CaptionBlock, st: Style, only?: string, carded: (c: CaptionBlock["chunks"][number]) => boolean = () => false): CaptionBlock {
  const out: CaptionBlock = { ...cap };
  const em0 = cap.em;
  const hit = (c: CaptionBlock["chunks"][number]) => only === undefined || c.key === only;
  if (only === undefined) {
    if (st.size != null) out.em = st.size;
    if (st.color != null) out.fill = st.color;
    if (st.align != null) out.align = st.align;
    if (st.x != null) out.x = rnd(st.x * W, 0);
    if (st.y != null) out.y = rnd(st.y * H, 0);
  }
  const chunk = (c: CaptionBlock["chunks"][number]) => {
    if (!hit(c)) return c;
    const n = { ...c };
    const ax = c.x ?? cap.x, ay = c.y ?? cap.y;
    const k = st.size != null ? st.size / (c.em ?? em0) : 1; // (the bottom-anchored block height)
    let nx = ax, ny = ay;
    if (st.x != null) nx = rnd(st.x * W, 0);
    // a caption the look put away from a card on screen stays where the look put it when the block's place changes
    const own = !carded(c);
    if (st.y != null && (only !== undefined || own)) ny = rnd(st.y * H, 0);
    if (st.size != null && c.bb && !own && only === undefined) { // a bigger / smaller text of a moved caption keeps its block's bottom edge: its centre (y) and edges follow (engine caption layout)
      const h = (c.bb[1] - c.bb[0]) * k;
      ny = rnd(c.bb[1] - h / 2, 1);
      n.bb = [rnd(c.bb[1] - h, 1), c.bb[1]];
    }
    if (c.box) {
      const [x0, y0, x1, y1] = c.box;
      n.box = shiftBox([x0, y0, x1, y1], nx - ax, ny - ay); // the keyword box is not scaled with the text: the engine's grows far less than the letters (it lays the words out again)
    }
    if (st.x != null && (c.x !== undefined || only !== undefined)) n.x = nx;
    if (c.y !== undefined && ny !== ay) n.y = ny;
    else if (st.y != null && only !== undefined) n.y = ny;
    if (only === undefined) { // "todas": the block's number rules, the chunks' own of the same fields go
      if (st.size != null) delete n.em;
      if (st.color != null) delete n.fill;
      if (st.align != null) delete n.align;
    } else {
      if (st.size != null) n.em = st.size;
      if (st.color != null) n.fill = st.color;
      if (st.align != null) n.align = st.align;
    }
    return n;
  };
  out.chunks = cap.chunks.map(chunk);
  return out;
}

// Only the colour and the horizontal place are drawn here (they match the engine to the pixel, scripts/live-check.mjs). The size and
// the height of a caption depend on how the engine lays the words out and moves them off cards and faces: the engine's.
const LOCAL_STYLE = ["color", "x"];
const onlyLook = (o: Record<string, unknown>) => Object.keys(o).every((k) => k === "op" || k === "target" || k === "id" || LOCAL_STYLE.includes(k));

export function setTextStyle(m: PlayerManifest, op: Extract<EditOp, { op: "set_text_style" }>): Result {
  const o = op as unknown as Record<string, unknown>;
  if (!onlyLook(o) || op.reset) return null; // font, bold, italic, reset: the engine picks the face and lays the text out again
  const st: Style = {};
  for (const k of STYLE_KEYS) if (o[k] !== undefined) {
    if (o[k] === null) return null;
    (st as Record<string, unknown>)[k] = o[k];
  }
  if (st.size != null && !finite(st.size)) return null;
  const t = op.target;
  const carded = (c: CaptionBlock["chunks"][number]) => (m.look?.graphics || []).some((g) => g.kind !== "transition" && g.t0 < c.t1 && c.t0 < g.t1);
  if (t === "captions" || t === "todas") return m.captions.mode === "house" ? { ...m, captions: restyleCap(m.captions, st, undefined, carded) } : null;
  if (t.startsWith("chunk:")) {
    if (st.y != null) return null; // where one caption sits is decided with the look (faces, cards): the engine's
    const key = t.slice(6);
    return m.captions.mode === "house" && m.captions.chunks.some((c) => c.key === key) ? { ...m, captions: restyleCap(m.captions, st, key) } : null;
  }
  const L = (m.layers || []).find((x) => x.id === t);
  if (!L || L.kind !== "text") return null;
  return { ...m, layers: (m.layers || []).map((x) => (x === L ? { ...L, cap: restyleCap(L.cap, st) } : x)) };
}

/** update_layer on a text layer with only look fields (colour, size, position, alignment): same as set_text_style. */
export function updateTextLayer(m: PlayerManifest, op: Extract<EditOp, { op: "update_layer" }>): Result {
  const L = (m.layers || []).find((x) => x.id === op.id);
  if (L && L.kind === "element") return updateElementParams(m, op);
  if (!L || L.kind !== "text") return null;
  const o = op as unknown as Record<string, unknown>;
  if (!onlyLook(o)) return null;
  const st: Style = {};
  for (const k of STYLE_KEYS) if (o[k] !== undefined) {
    if (o[k] === null) return null;
    (st as Record<string, unknown>)[k] = o[k];
  }
  return { ...m, layers: (m.layers || []).map((x) => (x === L ? { ...L, cap: restyleCap(L.cap, st) } : x)) };
}
