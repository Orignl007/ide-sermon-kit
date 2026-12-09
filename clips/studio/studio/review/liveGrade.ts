/**
 * Colour grade in the browser, for edits that are still being dragged (local-first editing, Phill 2026-11-19: "I was
 * trying to change the intensity of color live and it was just taking too long").
 *
 * The engine bakes a shot's grade into one 33-point 3D LUT (reel_engine/edit_color.py grade_rgb + bake) and the player
 * samples that table. A slider drag cannot wait for that round trip, so this file bakes the SAME table here, with the
 * same maths, in a few milliseconds: exposure and temperature in linear light, contrast, saturation, clamp, then the
 * library LUT mixed in by `lut_strength`. The library LUT's data comes once per LUT from the engine (`luts --table`,
 * cached per job) as its own native table; until it is here a LUT edit is not predicted (the engine answers, as before).
 * When the engine's manifest arrives its baked table replaces this one (same picture, 16-bit rounding apart).
 */
import type { ColorGrade } from "../api"; // a type only: tlcore.ts (which imports this file) also runs under plain node (scripts/tlcore-check.mjs)
import type { Lut } from "./playerGrade.ts";

const N = 33; // the engine's baked size (edit_color.N)
const LUMA = [0.2126, 0.7152, 0.0722];

/** A library LUT: its own size, [b][g][r][3] (R fastest, as in the .cube file). */
export type Cube = { n: number; dmin: number[]; dmax: number[]; data: Float32Array };

const cubes = new Map<string, Cube>();
const loading = new Map<string, Promise<Cube | null>>();

export const hasCube = (lut: string): boolean => cubes.has(lut);
/** Who fetches a LUT's data when an edit needs it and it is not here yet (the editor sets it): the edit is still shown
 *  at once (the colour fields), its picture waits for the engine this time and is drawn here from the next one on. */
let wanted: ((lut: string) => void) | null = null;
export const setCubeWanted = (f: ((lut: string) => void) | null): void => { wanted = f; };
export const wantCube = (lut: string): void => wanted?.(lut);
/** A LUT's data from somewhere else (scripts/live-check.mjs gets it from the API under plain node). */
export function putCube(lut: string, c: Cube): void { cubes.set(lut, c); }

/** Fetches (once) the data of a library LUT; null when the engine has none (the edit then waits for the engine). */
export function ensureCube(job: string, lut: string): Promise<Cube | null> {
  const have = cubes.get(lut);
  if (have) return Promise.resolve(have);
  let p = loading.get(lut);
  if (!p) {
    p = import("../api")
      .then(async ({ studio, mediaJson }) => mediaJson<{ n: number; dmin: number[]; dmax: number[]; data: string }>(job, (await studio.lutTable(job, lut)).table))
      .then((j) => {
        if (!j) return null;
        const bin = atob(j.data);
        const u8 = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
        const c: Cube = { n: j.n, dmin: j.dmin, dmax: j.dmax, data: new Float32Array(u8.buffer) };
        cubes.set(lut, c);
        return c;
      })
      .catch(() => null)
      .finally(() => loading.delete(lut));
    loading.set(lut, p);
  }
  return p;
}

const srgbLin = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const linSrgb = (c: number) => {
  c = Math.max(c, 0);
  return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
};
const clip01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);

/** The grade fields of a shot as the engine's `effective()` leaves them (sliders that are not 0, the LUT and its strength). */
export function gradeKey(g: ColorGrade): string {
  const r = (x: number | undefined) => Math.round((x ?? 0) * 1000) / 1000;
  const lut = g.lut && g.lut !== "none" ? g.lut : "";
  return `live:${lut}|${r(g.exposure)}|${r(g.contrast)}|${r(g.saturation)}|${r(g.temperature)}|${lut ? r(g.lut_strength ?? 1) : ""}`;
}

/** edit_color.grade_rgb on the identity grid, as an N-point table. The per-channel steps (exposure, temperature,
 *  contrast) are computed once per grid value; saturation, the clamp and the LUT per voxel. */
export function bakeLive(g: ColorGrade, cube?: Cube): Lut {
  const ev = (g.exposure ?? 0) / 50;
  const w = (g.temperature ?? 0) / 100;
  const c = g.contrast ?? 0;
  const s = g.saturation ?? 0;
  const gain = [1 + 0.15 * w, 1 + 0.03 * w, 1 - 0.15 * w];
  const gn = gain[0] * LUMA[0] + gain[1] * LUMA[1] + gain[2] * LUMA[2];
  const ch = [new Float64Array(N), new Float64Array(N), new Float64Array(N)]; // value of each channel at each grid step
  const k2 = Math.pow(2, c / 100);
  const e2 = Math.pow(2, ev);
  for (let ci = 0; ci < 3; ci++) {
    for (let i = 0; i < N; i++) {
      let x = i / (N - 1);
      if (ev || w) {
        let lin = srgbLin(x) * e2;
        if (w) lin *= gain[ci] / gn;
        x = linSrgb(lin);
      }
      if (c) x = (x - 0.5) * k2 + 0.5;
      ch[ci][i] = x;
    }
  }
  const lutOn = !!cube;
  const st = g.lut_strength ?? 1;
  const m = cube ? cube.n : 0;
  const cd = cube ? cube.data : null;
  const out = new Float32Array(N * N * N * 3);
  const sat = 1 + s / 100;
  let o = 0;
  for (let bi = 0; bi < N; bi++) {
    for (let gi = 0; gi < N; gi++) {
      for (let ri = 0; ri < N; ri++) {
        let r = ch[0][ri], gg = ch[1][gi], b = ch[2][bi];
        if (s) {
          const y = r * LUMA[0] + gg * LUMA[1] + b * LUMA[2];
          r = y + (r - y) * sat;
          gg = y + (gg - y) * sat;
          b = y + (b - y) * sat;
        }
        r = clip01(r); gg = clip01(gg); b = clip01(b);
        if (lutOn && cd) {
          // trilinear sample of the library LUT (edit_color._trilinear)
          const px = clip01((r - cube!.dmin[0]) / (cube!.dmax[0] - cube!.dmin[0])) * (m - 1);
          const py = clip01((gg - cube!.dmin[1]) / (cube!.dmax[1] - cube!.dmin[1])) * (m - 1);
          const pz = clip01((b - cube!.dmin[2]) / (cube!.dmax[2] - cube!.dmin[2])) * (m - 1);
          const r0 = Math.min(Math.floor(px), m - 2), g0 = Math.min(Math.floor(py), m - 2), b0 = Math.min(Math.floor(pz), m - 2);
          const fr = px - r0, fg = py - g0, fb = pz - b0;
          const base = ((b0 * m + g0) * m + r0) * 3;
          const dR = 3, dG = m * 3, dB = m * m * 3;
          let lr = 0, lg = 0, lb = 0;
          for (let q = 0; q < 8; q++) {
            const ar = q & 1, ag = (q >> 1) & 1, ab = (q >> 2) & 1;
            const wt = (ar ? fr : 1 - fr) * (ag ? fg : 1 - fg) * (ab ? fb : 1 - fb);
            const idx = base + ar * dR + ag * dG + ab * dB;
            lr += cd[idx] * wt; lg += cd[idx + 1] * wt; lb += cd[idx + 2] * wt;
          }
          r = clip01(r + (lr - r) * st);
          gg = clip01(gg + (lg - gg) * st);
          b = clip01(b + (lb - b) * st);
        }
        out[o++] = r; out[o++] = gg; out[o++] = b;
      }
    }
  }
  return { n: N, data: out };
}

const baked = new Map<string, Lut>();

/** The live table of a grade (cached by key; null when its library LUT is not loaded yet). */
export function liveTable(g: ColorGrade): Lut | null {
  const key = gradeKey(g);
  const hit = baked.get(key);
  if (hit) return hit;
  const lut = g.lut && g.lut !== "none" ? g.lut : "";
  const cube = lut ? cubes.get(lut) : undefined;
  if (lut && !cube) return null;
  if (baked.size > 48) baked.clear(); // a drag makes one per frame: keep the memory bounded
  const t = bakeLive(g, cube);
  baked.set(key, t);
  return t;
}
