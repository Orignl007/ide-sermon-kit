/**
 * The Efeitos track in the live player (engine reel_engine/edit_fx.py, player.json `fx`).
 *
 * Filters: every picture (each main-track scene, each overlay clip) is drawn through ONE 3D table made from the
 * filters active at that time: the picture's own scene grade first (when it has one), then the active blocks from the
 * BOTTOM row up to the top row, each table sampled (trilinear) at the values the ones before it gave. The render does
 * the same composition (edit_fx.compose) and applies it with lut3d, so both draw the same numbers. A block's table is
 * the engine's (u16, the intensity already mixed in) or, while an edit is in flight, one baked here (liveGrade.ts) and
 * mixed by amount below.
 * Vignette: a black layer with a radial alpha above the pictures (under the look): alpha = 0.9 * amount * smoothstep(
 * 0.35, 1, d), d = distance from the centre over the half diagonal (engine edit_fx.vig_alpha); several stack as
 * sequential black layers (1 - the product of (1 - alpha)).
 */
import type { PlayerFx, PlayerManifest } from "../api";
import type { Lut } from "./playerGrade.ts";
import { hidden } from "./playerLayers";

const N = 33;
const VIG_MAX = 0.9;
const VIG_FROM = 0.35;

/** The blocks that act at time t, in the order they act: bottom row first (edit_fx.slices). A vignette has no order. */
export function fxActive(m: PlayerManifest, t: number): PlayerFx[] {
  const list = m.fx;
  if (!list?.length || hidden(m, "fx")) return [];
  const body = m.body ?? m.duration;
  return list.filter((x) => !x.hidden && t >= x.t0 && t < Math.min(x.t1, body) && (x.type !== "grade" || !!x.cgrade)).sort((a, b) => b.row - a.row);
}

const ident = (() => {
  const d = new Float32Array(N * N * N * 3);
  let o = 0;
  for (let b = 0; b < N; b++) for (let g = 0; g < N; g++) for (let r = 0; r < N; r++) { d[o++] = r / (N - 1); d[o++] = g / (N - 1); d[o++] = b / (N - 1); }
  return d;
})();

/** The table mixed with "no change" by amount (edit_fx._mix_table). */
export function mixAmount(t: Lut, amount: number): Lut {
  if (amount >= 0.9999) return t;
  const out = new Float32Array(t.data.length);
  for (let i = 0; i < out.length; i++) out[i] = ident[i] + amount * (t.data[i] - ident[i]);
  return { n: t.n, data: out };
}

/** Samples table `t` (trilinear) at x = (r, g, b) in [0, 1] (edit_color._trilinear). */
function sample(t: Lut, r: number, g: number, b: number, out: number[]): void {
  const m = t.n, d = t.data;
  const cl = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
  const px = cl(r) * (m - 1), py = cl(g) * (m - 1), pz = cl(b) * (m - 1);
  const r0 = Math.min(Math.floor(px), m - 2), g0 = Math.min(Math.floor(py), m - 2), b0 = Math.min(Math.floor(pz), m - 2);
  const fr = px - r0, fg = py - g0, fb = pz - b0;
  const base = ((b0 * m + g0) * m + r0) * 3;
  const dR = 3, dG = m * 3, dB = m * m * 3;
  let lr = 0, lg = 0, lb = 0;
  for (let q = 0; q < 8; q++) {
    const ar = q & 1, ag = (q >> 1) & 1, ab = (q >> 2) & 1;
    const w = (ar ? fr : 1 - fr) * (ag ? fg : 1 - fg) * (ab ? fb : 1 - fb);
    const i = base + ar * dR + ag * dG + ab * dB;
    lr += d[i] * w; lg += d[i + 1] * w; lb += d[i + 2] * w;
  }
  out[0] = lr; out[1] = lg; out[2] = lb;
}

/** `first` (the picture's own grade; none = no change) then `rest`, each acting on what the one before gave. */
export function composeTables(first: Lut | undefined, rest: Lut[]): Lut {
  let cur = first && first.n === N ? first.data : ident;
  const v = [0, 0, 0];
  for (const t of rest) {
    const next = new Float32Array(cur.length);
    for (let i = 0; i < cur.length; i += 3) {
      sample(t, cur[i], cur[i + 1], cur[i + 2], v);
      next[i] = v[0] < 0 ? 0 : v[0] > 1 ? 1 : v[0]; next[i + 1] = v[1] < 0 ? 0 : v[1] > 1 ? 1 : v[1]; next[i + 2] = v[2] < 0 ? 0 : v[2] > 1 ? 1 : v[2];
    }
    cur = next;
  }
  return { n: N, data: cur };
}

/** The vignette's darkness (0..1) over a w x h picture (edit_fx.vig_alpha). */
export function vigAlpha(w: number, h: number, amount: number): Float32Array {
  const out = new Float32Array(w * h);
  const xs = new Float32Array(w);
  for (let x = 0; x < w; x++) { const u = ((x + 0.5) / w) * 2 - 1; xs[x] = u * u; }
  for (let y = 0; y < h; y++) {
    const v = ((y + 0.5) / h) * 2 - 1;
    for (let x = 0; x < w; x++) {
      const d = Math.sqrt(xs[x] + v * v) / Math.SQRT2;
      const s0 = Math.min(1, Math.max(0, (d - VIG_FROM) / (1 - VIG_FROM)));
      out[y * w + x] = VIG_MAX * amount * s0 * s0 * (3 - 2 * s0);
    }
  }
  return out;
}

/** The black layer for the vignettes active at once: one RGBA image, alpha = 1 - the product of (1 - alpha_i). */
export function vigImage(w: number, h: number, amounts: number[]): ImageData {
  const img = new ImageData(w, h);
  const keep = new Float32Array(w * h).fill(1);
  for (const a of amounts) { const al = vigAlpha(w, h, a); for (let i = 0; i < keep.length; i++) keep[i] *= 1 - al[i]; }
  for (let i = 0; i < keep.length; i++) img.data[i * 4 + 3] = Math.round((1 - keep[i]) * 255);
  return img;
}
