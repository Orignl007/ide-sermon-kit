/**
 * Filmstrip frames for the timeline and the library's hover-scrub (planning/TIMELINE-V2.md §3.4): small frames grabbed
 * from the player's 480p proxies (keyframe every 0.5 s, so seeks are cheap) on a hidden <video> per source, every
 * 0.5 s of source time, on demand, then kept. Also the shared state of a drag that started in the library (the
 * timeline can't read dataTransfer during dragover).
 */
export const STEP = 0.5;
const H = 72; // px height of a stored frame

type Strip = { v: HTMLVideoElement; frames: Map<number, HTMLCanvasElement>; want: number[]; busy: boolean; url: string };

export class FrameCache {
  urlOf: (src: string) => string | null = () => null;
  private strips = new Map<string, Strip>();
  private subs = new Set<() => void>();
  private raf = 0;

  on(fn: () => void): () => void {
    this.subs.add(fn);
    return () => this.subs.delete(fn);
  }

  private changed() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => { this.raf = 0; this.subs.forEach((f) => f()); });
  }

  /** The frame nearest to source time t (null while it's being grabbed). */
  get(src: string, t: number): HTMLCanvasElement | null {
    const q = Math.max(0, Math.round(t / STEP));
    let s = this.strips.get(src);
    if (!s) {
      const url = this.urlOf(src);
      if (!url) return null;
      const v = document.createElement("video");
      v.muted = true;
      v.preload = "auto";
      v.playsInline = true;
      v.src = url;
      s = { v, frames: new Map(), want: [], busy: false, url };
      this.strips.set(src, s);
      v.addEventListener("loadeddata", () => this.pump(src));
    }
    const hit = s.frames.get(q);
    if (hit) return hit;
    if (!s.want.includes(q)) {
      s.want.push(q);
      if (s.want.length > 60) s.want.shift();
    }
    this.pump(src);
    // nearest frame we already have, so a strip never shows holes while it fills in
    let best: HTMLCanvasElement | null = null;
    let bd = Infinity;
    s.frames.forEach((c, k) => { const d = Math.abs(k - q); if (d < bd) { bd = d; best = c; } });
    return best;
  }

  private pump(src: string) {
    const s = this.strips.get(src);
    if (!s || s.busy || !s.want.length || s.v.readyState < 2) return;
    const q = s.want.pop()!; // newest request first (what's on screen now)
    if (s.frames.has(q)) { this.pump(src); return; }
    s.busy = true;
    const v = s.v;
    const done = () => {
      v.removeEventListener("seeked", done);
      const w = Math.max(1, Math.round((H * (v.videoWidth || 9)) / (v.videoHeight || 16)));
      const c = document.createElement("canvas");
      c.width = w;
      c.height = H;
      try { c.getContext("2d")!.drawImage(v, 0, 0, w, H); s.frames.set(q, c); } catch { /* not decodable */ }
      s.busy = false;
      this.changed();
      this.pump(src);
    };
    v.addEventListener("seeked", done);
    const t = Math.min(q * STEP, Math.max(0, (v.duration || 0) - 0.05));
    if (Math.abs(v.currentTime - t) < 1e-3) { v.currentTime = t + 0.001; } else v.currentTime = t;
  }
}

export const frames = new FrameCache();

/** A drag that started in the library or the transitions panel (read by the timeline on dragover). */
export const libDrag: {
  src: string | null; trans: string | null; lut?: string | null;
  /** CapCut parity: a Texto preset / Elementos graphic / Áudio music being dragged (set on dragstart, cleared on dragend). */
  text?: Record<string, unknown> | null; el?: { asset: string; dur: number; label?: string } | null; music?: string | null;
  /** An Efeitos tile (add_fx fields: type, name, grade fields, amount) being dragged. */
  fx?: Record<string, unknown> | null;
} = { src: null, trans: null, lut: null, text: null, el: null, music: null, fx: null };
