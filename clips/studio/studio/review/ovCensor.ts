/**
 * Face censoring on the overlay track (engine censor.py `_ov_player` / `_Plan.ov_boxes`). The engine ships, per source on
 * the overlay track, its face tracks as bare boxes in source fractions over source time (player.json `censor.src`) and,
 * per clip, its decision (`overlays[].cz {hide, keep, all, boxes}`). The boxes on screen are computed here from the
 * clip's CURRENT transform, in-point and time with the render's geometry (framing.src_to_canvas: crop, fill / fit,
 * scale, offset, rotation; censor._track_box: linear between keys, padded), so a box follows a drag, a trim or a split
 * before the engine answers. A face the clip's decision does not name (a predicted split / trim) follows the hand
 * choice, then the clip's / the reel's "Ocultar todos" (hidden by mistake beats shown by mistake).
 */
import type { OverlayClip, PlayerManifest } from "../api";
import { W, H } from "./frame.ts"; // the reel's frame (live: 9:16 / 16:9 / 1:1)

export type Aff = [number, number, number, number, number, number]; // X = a u + b v + c, Y = d u + e v + f
export type OvBox = { id: string; kind: "face" | "manual"; box: [number, number, number, number]; hidden: boolean };

/** A photo clip's slow zoom [z, kx, ky] at reel time t (engine framing._kb_at: linear from t0 to t1), null = still. */
export function ovKb(o: OverlayClip, t: number | null): [number, number, number] | null {
  if (!o.kb) return null;
  const [z0, x0, y0] = o.kb.from;
  const [z1, x1, y1] = o.kb.to;
  const p = t === null ? 0 : Math.min(Math.max((t - o.t0) / Math.max(o.t1 - o.t0, 1e-3), 0), 1);
  return [z0 + (z1 - z0) * p, x0 + (x1 - x0) * p, y0 + (y1 - y0) * p];
}

/** Source fractions -> canvas px for the clip (engine framing.src_to_canvas, with the photo's slow zoom at time t when it has one). null = no size known. */
export function ovMap(m: PlayerManifest, o: OverlayClip, t: number | null = null): Aff | null {
  const tf = o.tf;
  const [z, kx, ky] = ovKb(o, t) ?? [1, 0.5, 0.5];
  if (tf) {
    const [bx, by, bw, bh] = tf.box;
    const [x0, y0, x1, y1] = tf.crop;
    const au = (z * bw) / (x1 - x0);
    const cu = (kx * (1 - z) - (z * x0) / (x1 - x0) - 0.5) * bw;
    const av = (z * bh) / (y1 - y0);
    const cv = (ky * (1 - z) - (z * y0) / (y1 - y0) - 0.5) * bh;
    const r = (tf.rot * Math.PI) / 180;
    const c = Math.cos(r);
    const s = Math.sin(r);
    return [c * au, -s * av, c * cu - s * cv + bx, s * au, c * av, s * cu + c * cv + by];
  }
  const src = m.sources[o.src];
  const sw = Number(src?.w);
  const sh = Number(src?.h);
  if (!sw || !sh) return null;
  const k = Math.max(W / sw, H / sh); // no transform: the clip covers the frame, centred (a scene's plain fill)
  const a = sw * k;
  const e = sh * k;
  // the slow zoom: scale z about the picture point (kx, ky) of the frame (framing.layout inner; z = 1 changes nothing)
  return [z * a, 0, z * -(a - W) / 2 + (1 - z) * kx * W, 0, z * e, z * -(e - H) / 2 + (1 - z) * ky * H];
}

/** The 4 corners of the placed picture (canvas px), null = the whole frame. */
export function ovQuad(o: OverlayClip): [number, number][] | null {
  const tf = o.tf;
  if (!tf) return null;
  const [bx, by, bw, bh] = tf.box;
  const r = (tf.rot * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  return ([[-bw / 2, -bh / 2], [bw / 2, -bh / 2], [bw / 2, bh / 2], [-bw / 2, bh / 2]] as const)
    .map(([dx, dy]) => [bx + c * dx - s * dy, by + s * dx + c * dy] as [number, number]);
}

/** Where a clip's boxes are clipped to (engine censor.ov_rect): the picture's bounding box on the canvas. */
export function ovRect(o: OverlayClip): [number, number, number, number] {
  const q = ovQuad(o);
  if (!q) return [0, 0, W, H];
  return [Math.max(0, Math.min(...q.map((p) => p[0]))), Math.max(0, Math.min(...q.map((p) => p[1]))),
    Math.min(W, Math.max(...q.map((p) => p[0]))), Math.min(H, Math.max(...q.map((p) => p[1])))];
}

export function inQuad(q: [number, number][] | null, x: number, y: number): boolean {
  if (!q) return true;
  const s = q.map((p, i) => { const n = q[(i + 1) % 4]; return (n[0] - p[0]) * (y - p[1]) - (n[1] - p[1]) * (x - p[0]); });
  return s.every((v) => v >= 0) || s.every((v) => v <= 0);
}

/** Has the engine checked the faces of this clip's source? (No face model on this machine: the whole feature is off.) */
export function ovUnverified(m: PlayerManifest, o: OverlayClip): boolean {
  const cz = m.censor;
  if (!cz) return false;
  return !cz.src?.[o.src]?.ok || !!o.cz?.unverified;
}

function bareAt(keys: number[][], st: number | null): number[] | null {
  if (!keys.length) return null;
  if (st === null) return keys[0].slice(1);
  if (st < keys[0][0] - 1e-6 || st > keys[keys.length - 1][0] + 1e-6) return null;
  let lo = 0;
  let hi = keys.length; // bisect_right
  while (lo < hi) { const mid = (lo + hi) >> 1; if (keys[mid][0] <= st) lo = mid + 1; else hi = mid; }
  if (lo <= 0) return keys[0].slice(1);
  if (lo >= keys.length) return keys[keys.length - 1].slice(1);
  const a = keys[lo - 1];
  const b = keys[lo];
  const r = (st - a[0]) / Math.max(b[0] - a[0], 1e-9);
  return [1, 2, 3, 4].map((c) => a[c] + (b[c] - a[c]) * r);
}

function mapBox(A: Aff, b: number[]): [number, number, number, number] {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const u of [b[0], b[2]]) for (const v of [b[1], b[3]]) { xs.push(A[0] * u + A[1] * v + A[2]); ys.push(A[3] * u + A[4] * v + A[5]); }
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

function clipTo(b: number[], r: number[]): [number, number, number, number] | null {
  const c: [number, number, number, number] = [Math.max(b[0], r[0]), Math.max(b[1], r[1]), Math.min(b[2], r[2]), Math.min(b[3], r[3])];
  return c[2] - c[0] >= 2 && c[3] - c[1] >= 2 ? c : null;
}

function manualAt(keys: number[][], ts: number): [number, number, number, number] {
  let k: number[];
  if (ts <= keys[0][0] || keys.length === 1) k = keys[0];
  else if (ts >= keys[keys.length - 1][0]) k = keys[keys.length - 1];
  else {
    const j = keys.findIndex((x) => ts <= x[0]);
    const a = keys[j - 1];
    const b = keys[j];
    const r = (ts - a[0]) / Math.max(b[0] - a[0], 1e-9);
    k = a.map((v, i) => v + (b[i] - v) * r);
  }
  return [k[1], k[2], k[1] + k[3], k[2] + k[4]];
}

/** Is face `tid` hidden in clip o? The engine's decision first, then the hand choice, then a hide inherited from the
 *  same person's earlier track (engine censor.inherited), then "Ocultar todos" set on another placement of the same
 *  footage (engine `src_all`: a face of the track `keys` inside those source seconds), then the clip's / reel's "all". */
export function ovHidden(m: PlayerManifest, o: OverlayClip, tid: string, keys?: number[][]): boolean {
  const d = o.cz;
  if (d?.hide.includes(tid)) return true;
  if (d?.keep.includes(tid)) return false;
  const sel = m.censor?.sel ?? {};
  if (tid in sel) return !!sel[tid];
  if (m.censor?.inherited?.[tid]) return true;
  const spans = m.censor?.src_all?.[o.src] ?? [];
  if (keys?.length && spans.some(([a, b]) => a === null || b === null || (keys[0][0] <= b && keys[keys.length - 1][0] >= a))) return true;
  return d ? d.all : !!m.censor?.all?.on;
}

/** The face boxes of clip o at reel time t (canvas px): every face (all=true, for "Ocultar este rosto") or the hidden
 *  ones plus its hand-drawn boxes (what the render burns in). */
export function ovBoxes(m: PlayerManifest, o: OverlayClip, t: number, all = false): OvBox[] {
  const S = m.censor?.src?.[o.src];
  if (!S?.ok || t < o.t0 || t >= o.t1) return [];
  const A = ovMap(m, o, t);
  if (!A) return [];
  const pad = m.censor?.pad ?? [0.3, 0.4, 0.25];
  const dur = m.sources[o.src]?.dur ?? 1e9;
  const st = o.kind === "photo" ? null : Math.min(Math.max((o.in ?? 0) + (t - o.t0), 0), dur);
  const vis = ovRect(o);
  const out: OvBox[] = [];
  for (const tr of S.tracks) {
    const hid = ovHidden(m, o, tr.id, tr.keys);
    if (!all && !hid) continue;
    const b = bareAt(tr.keys, st);
    if (!b) continue;
    const w = b[2] - b[0];
    const h = b[3] - b[1];
    const p = [Math.max(0, b[0] - pad[0] * w), Math.max(0, b[1] - pad[1] * h), Math.min(1, b[2] + pad[0] * w), Math.min(1, b[3] + pad[2] * h)];
    const c = clipTo(mapBox(A, p), vis);
    if (c) out.push({ id: tr.id, kind: "face", box: c, hidden: hid });
  }
  if (!all) for (const mb of o.cz?.boxes ?? []) {
    // a source box (engine censor._box_canvas, space "src": [t, u, v, w, h] fractions) goes through the clip's CURRENT
    // geometry, so it follows a move / scale / turn / crop before the engine answers; an old canvas box stays put
    const k = manualAt(mb.keys, t - o.t0);
    const c = clipTo(mb.space === "src" ? mapBox(A, [k[0], k[1], k[2], k[3]]) : k, vis);
    if (c) out.push({ id: mb.id, kind: "manual", box: c, hidden: true });
  }
  return out;
}

/** The overlay clips on screen at t, bottom to top (the render's order), none when the track's eye is off. */
export function ovOnScreen(m: PlayerManifest, t: number): OverlayClip[] {
  if (m.tracks?.overlay?.hidden) return []; // the track's eye off (playerLayers.hidden; no runtime import: tlcore-check runs this in Node)
  return [...(m.overlays ?? [])].filter((o) => t >= o.t0 && t < o.t1).sort((a, b) => b.row - a.row);
}

/** Is canvas point (x, y) under an opaque overlay picture at t? (a main-track face there cannot be clicked) */
export function underOverlay(m: PlayerManifest, t: number, x: number, y: number): boolean {
  return ovOnScreen(m, t).some((o) => (o.tf?.opacity ?? 1) >= 0.999 && (o.tf?.fit === "fit" || inQuad(ovQuad(o), x, y)));
}
