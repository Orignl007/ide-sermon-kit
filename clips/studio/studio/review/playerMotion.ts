/**
 * Refino H in the live player (reel-engine edit_motion.py, CONTRACT.md §7.8): clip speed, shot animation, blend.
 *
 * - Speed: source time = in + (t - t0) * rate (engine edit_motion.src_time); the proxy plays at `rate` slaved to the
 *   clock; the clip's sound comes from the engine's time-stretched copy (`afile`), not from WebAudio playbackRate.
 * - Shot animation: per-frame keys [t, scale, dx, opacity] computed by the engine (ease-in-out sine). Scale about the
 *   canvas centre (540, 960) + dx on the picture (not on the hidden-face canvas: its boxes already move with it);
 *   opacity as brightness() on the shot wrapper, over black, like the render's fade after the faces are burned in.
 * - Text layers: frames arrive as caption chunks with `fx` (playerLayers drawHouse); element layers: baked in the webm.
 * - Blend: CSS mix-blend-mode on the overlay element (render: ffmpeg blend=screen in RGB on the overlay's box).
 */
import type { BlendMode, MotionKey, PlayerShot } from "../api";

/** Source second a clip shot shows at reel time t. */
export function srcT(sh: PlayerShot, t: number): number {
  return (sh.in ?? 0) + (t - sh.t0) * (sh.rate ?? 1);
}

/** The proxy plays at the shot's rate while the clock runs. */
export function setRate(v: HTMLVideoElement, sh: PlayerShot): void {
  const r = sh.rate ?? 1;
  if (v.playbackRate !== r) v.playbackRate = r;
}

/** [scale, dx, opacity] at t: linear between the engine's per-frame keys, ends held. */
export function moAt(keys: MotionKey[] | undefined, t: number): [number, number, number] {
  if (!keys?.length) return [1, 0, 1];
  if (t <= keys[0][0]) return [keys[0][1], keys[0][2], keys[0][3]];
  const last = keys[keys.length - 1];
  if (t >= last[0]) return [last[1], last[2], last[3]];
  let lo = 0;
  let hi = keys.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (keys[mid][0] <= t) lo = mid;
    else hi = mid;
  }
  const a = keys[lo];
  const b = keys[hi];
  const r = (t - a[0]) / Math.max(b[0] - a[0], 1e-9);
  return [a[1] + (b[1] - a[1]) * r, a[2] + (b[2] - a[2]) * r, a[3] + (b[3] - a[3]) * r];
}

/** The shot's push/pull/slide on its picture element (scale about the canvas centre, then dx). */
export function placeShot(el: HTMLElement, sh: PlayerShot, t: number): void {
  if (!sh.mo) {
    if (el.style.transform) el.style.transform = "";
    return;
  }
  const [s, dx] = moAt(sh.mo, t);
  el.style.transformOrigin = "540px 960px";
  el.style.transform = `translateX(${dx}px) scale(${s})`;
}

/** The shot's fade (over black) folded into its wrapper filter (brightness, like the transform opacity). */
export function fadeFilter(filter: string, sh: PlayerShot, t: number): string {
  if (!sh.mo) return filter;
  const o = moAt(sh.mo, t)[2];
  if (o > 0.9999) return filter;
  return filter === "none" ? `brightness(${o})` : `${filter} brightness(${o})`;
}

export function blendCss(el: HTMLElement, mode: BlendMode | undefined): void {
  const m = mode === "screen" ? "screen" : "";
  if (el.style.mixBlendMode !== m) el.style.mixBlendMode = m;
}
