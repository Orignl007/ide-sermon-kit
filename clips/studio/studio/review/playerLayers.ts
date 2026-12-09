/**
 * Refino B in the live player (reel-engine edit_text.py, CONTRACT.md §7.2): house-caption drawing shared by the
 * captions and the text layers (per-chunk font/size/colour/anchor), the Texto/Elementos layers stacked by z with the
 * look graphics and captions, and the tracks' eyes/mutes. The render draws the same (edit_text.overlay_stack):
 * watermark < z order (look graphics z=100, captions z=200, layers own z) < cover.
 *
 * Stacking on the stage: wm 4, look graphics 5, caption box 6, captions 7, cover 8. A layer goes to the z-index of
 * the band it sits in (below graphics 4, between graphics and captions 5, above captions 7); layers are appended to
 * the stage in z order after those elements, so inside a band the DOM order matches the render's order.
 */
import type { CaptionBlock, CaptionChunk, PlayerLayer, PlayerManifest, TrackName } from "../api";
import { blendCss } from "./playerMotion";
import { DESIGN_H, DESIGN_W } from "./frame.ts"; // look pieces + elements: the 9:16 design frame


/** off = a canvas drag in progress (Prévia): shift dx/dy px and scale f about the anchor, drawn on every frame. */
export type CapEls = { cap: HTMLDivElement; box: HTMLDivElement; key: string; off?: { dx: number; dy: number; f: number } };

export function hidden(m: PlayerManifest, t: TrackName): boolean {
  return !!m.tracks?.[t]?.hidden;
}

export function muted(m: PlayerManifest, t: TrackName): boolean {
  return !!m.tracks?.[t]?.muted;
}

function rgba(hex: string, a: number): string {
  const h = hex.replace("#", "");
  return `rgba(${parseInt(h.slice(0, 2), 16)},${parseInt(h.slice(2, 4), 16)},${parseInt(h.slice(4, 6), 16)},${a})`;
}

/** Block style of a house caption block (font face, size, colour, shadow, keyword box). */
export function styleHouse(els: CapEls, c: CaptionBlock, zCap: number, zBox: number): void {
  const sh = c.text_shadow;
  els.cap.style.cssText =
    `position:absolute;left:${c.x}px;top:${c.y}px;white-space:pre;text-align:center;z-index:${zCap};` +
    `font-family:'${c.family}','Montserrat',sans-serif;font-weight:normal;font-size:${c.em}px;` +
    `line-height:${c.em * c.line_height}px;letter-spacing:${c.spacing}px;color:${c.fill};` +
    (c.stroke.width_px ? `-webkit-text-stroke:${c.stroke.width_px * 2}px ${c.stroke.color};paint-order:stroke fill;` : "") +
    (sh ? `text-shadow:${sh.offset[0]}px ${sh.offset[1]}px ${sh.blur_px}px ${rgba(sh.color, sh.opacity)};` : "") +
    "pointer-events:none;will-change:transform,opacity,filter";
  els.box.style.cssText =
    `position:absolute;visibility:hidden;z-index:${zBox};pointer-events:none;` +
    (c.highlight ? `background:${c.highlight.fill};border-radius:${c.highlight.radius_px}px` : "");
  els.key = "";
}

/** One chunk at time t: the engine's anchor + keyword box, animated with the ASS ramps (fade, blur, rise, pop). */
export function drawHouse(els: CapEls, cs: CaptionBlock, c: CaptionChunk | undefined, t: number): void {
  if (!c) {
    if (els.key) {
      els.key = "";
      els.cap.textContent = "";
    }
    els.cap.style.visibility = "hidden";
    els.box.style.visibility = "hidden";
    return;
  }
  const align = c.align ?? cs.align ?? "center";
  const key = `${c.t0}:${c.lines.join("|")}:${c.key ?? ""}`;
  if (key !== els.key) {
    els.key = key;
    const s = els.cap.style;
    els.cap.textContent = c.lines.join("\n");
    const em = c.em ?? cs.em;
    s.top = `${c.y ?? cs.y}px`;
    s.left = `${c.x ?? cs.x}px`;
    s.textAlign = align;
    s.transformOrigin = align === "left" ? "0 50%" : align === "right" ? "100% 50%" : "50% 50%";
    s.fontFamily = `'${c.ff ?? cs.family}','Montserrat',sans-serif`;
    s.fontSize = `${em}px`;
    s.lineHeight = `${em * (c.lh ?? cs.line_height)}px`;
    s.letterSpacing = `${c.spacing ?? cs.spacing}px`;
    s.color = c.fill ?? cs.fill;
  }
  const an = cs.animation ?? { in: "fade", in_s: 0.25, out: "fade", out_s: 0.15 };
  const oS = an.out === "none" ? 0 : an.out_s;
  const p = an.in_s ? Math.min(1, Math.max(0, (t - c.t0) / an.in_s)) : 1;
  const q = oS ? Math.min(1, Math.max(0, (c.t1 - t) / oS)) : 1;
  const fx = c.fx; // Refino H: a text layer animation frame (engine edit_motion._text_frames)
  const a = (an.in === "none" ? 1 : p) * q * (fx?.a ?? 1);
  let blur = an.in === "blur" ? (cs.blur_in_px ?? 6) * (1 - p) : 0;
  if (an.out === "blur") blur = Math.max(blur, (cs.blur_in_px ?? 6) * (1 - q));
  const dy = an.in === "slide-up" || an.in === "word-rise" ? (cs.rise_px ?? 24) * (1 - p) : 0;
  const pf = cs.pop_from ?? 0.86;
  const o = els.off;
  const of = o?.f ?? 1;
  const sc = c.scale * (an.in === "word-pop" || an.in === "line-pop" ? pf + (1 - pf) * p : 1) * (fx?.s ?? 1) * of;
  const tx = align === "left" ? "0" : align === "right" ? "-100%" : "-50%";
  els.cap.style.visibility = "visible";
  els.cap.style.opacity = String(a);
  els.cap.style.filter = blur > 0.05 ? `blur(${blur.toFixed(2)}px)` : "none";
  els.cap.style.transform = `translate(${tx},-50%) translate(${(fx?.dx ?? 0) + (o?.dx ?? 0)}px,${dy + (o?.dy ?? 0)}px) scale(${sc})`;
  if (c.box && cs.highlight) {
    const [x0, y0, x1, y1] = c.box;
    const ax = c.x ?? cs.x;
    const ay = c.y ?? cs.y;
    const b = els.box.style;
    b.left = `${ax + (x0 - ax) * of + (o?.dx ?? 0)}px`;
    b.top = `${ay + (y0 + dy - ay) * of + (o?.dy ?? 0)}px`;
    b.width = `${(x1 - x0) * of}px`;
    b.height = `${(y1 - y0) * of}px`;
    b.opacity = String(a);
    b.visibility = "visible";
  } else els.box.style.visibility = "hidden";
}

/** Slave an overlay <video> (look graphic or element layer) to the clock: frame-exact seek while paused. */
export function syncClip(el: HTMLVideoElement, t0: number, t1: number, t: number, fps: number, playing: boolean): void {
  const on = t >= t0 && t < t1;
  el.style.visibility = on && el.readyState >= 2 ? "visible" : "hidden";
  // mid-frame: webm timestamps are whole ms, so frame k sits at round(k * 33.3) ms; aim between two frames
  const expected = Math.max(0, t - t0) + 0.5 / fps;
  if (!on) {
    if (!el.paused) el.pause();
    if (t < t0 && el.readyState >= 1 && el.currentTime > 0) el.currentTime = 0;
    return;
  }
  if (playing) {
    if (el.paused) {
      if (el.readyState >= 1) el.currentTime = expected;
      void el.play().catch(() => undefined);
    } else if (Math.abs(el.currentTime - expected) > 0.15) el.currentTime = expected;
  } else {
    if (!el.paused) el.pause();
    if (el.readyState >= 1 && Math.abs(el.currentTime - expected) > 0.02) el.currentTime = expected;
  }
}

type Built =
  | { L: Extract<PlayerLayer, { kind: "text" }>; els: CapEls }
  | { L: Extract<PlayerLayer, { kind: "element" }>; el: HTMLVideoElement };

/** The Texto/Elementos layers of one manifest, as stage elements. */
export class Layers {
  private built: Built[] = [];
  private key = "";
  private faces = new Set<string>();
  private gen = 0;

  constructor(
    private stage: HTMLDivElement,
    private url: (rel: string) => Promise<string>,
    private blob: (rel: string) => Promise<Blob>,
    private onFrame: () => void = () => undefined,
  ) {}

  private band(m: PlayerManifest, z: number): number {
    const zg = m.z?.graphics ?? 100;
    const zc = m.z?.captions ?? 200;
    return z < zg ? 4 : z < zc ? 5 : 7;
  }

  /** FontFaces for the captions' single-chunk fonts and every text layer (block font + its chunks' fonts). */
  async fonts(m: PlayerManifest): Promise<void> {
    const want: { name: string; file: string }[] = [...(m.captions.fonts ?? [])];
    for (const L of m.layers ?? []) {
      if (L.kind !== "text") continue;
      want.push({ name: L.cap.family, file: L.cap.font ?? "" }, ...(L.cap.fonts ?? []));
    }
    await Promise.all(want.filter((f) => f.file && !this.faces.has(f.name)).map(async (f) => {
      this.faces.add(f.name);
      try {
        const face = new FontFace(f.name, await (await this.blob(f.file)).arrayBuffer());
        await face.load();
        document.fonts.add(face);
      } catch {
        this.faces.delete(f.name);
      }
    }));
  }

  /** Rebuild the layer elements for manifest m (layers are few; elements are recreated on every edit). When nothing
   *  new has to be fetched the elements exist as soon as this returns (a text just added must be draggable at once:
   *  the first await only happens for a font or an element file that has not been seen yet). */
  async set(m: PlayerManifest): Promise<void> {
    // (an element's params / pdef are what the inspector shows: the picture only changes with the engine's new file)
    const key = JSON.stringify([m.layers ?? [], m.z], (k, v) => (k === "params" || k === "pdef" ? undefined : v));
    if (key === this.key) return; // same layers (a shot edit): keep the elements
    this.key = key;
    const gen = ++this.gen;
    const fresh = (m.layers ?? []).some((L) => L.kind === "text" && [L.cap.family, ...(L.cap.fonts ?? []).map((f) => f.name)].some((n) => n && !this.faces.has(n)));
    if (fresh) {
      await this.fonts(m);
      if (gen !== this.gen) return; // a newer manifest arrived while the font loaded: it builds the layers
    } else void this.fonts(m); // nothing new to wait for
    this.clear();
    this.key = key;
    const order = (m.layers ?? []).map((L, i) => ({ L, i })).filter(({ L }) => !L.hidden).sort((a, b) => a.L.z - b.L.z || a.i - b.i); // a block with its own eye off is not drawn
    for (const { L } of order) {
      const zi = this.band(m, L.z);
      if (L.kind === "text") {
        const els: CapEls = { cap: document.createElement("div"), box: document.createElement("div"), key: "" };
        styleHouse(els, L.cap, zi, zi);
        els.cap.style.visibility = "hidden";
        this.stage.append(els.box, els.cap);
        this.built.push({ L, els });
      } else {
        const el = document.createElement("video");
        el.muted = true;
        el.playsInline = true;
        el.preload = "auto";
        el.style.cssText =
          `position:absolute;left:${L.x}px;top:${L.y}px;width:${DESIGN_W * L.scale}px;height:${DESIGN_H * L.scale}px;` +
          `visibility:hidden;z-index:${zi};pointer-events:none`;
        void this.url(L.file).then((u) => { if (u && el.isConnected) el.src = u; }).catch(() => undefined); // the file arrives on its own
        blendCss(el, L.blend); // Refino H set_blend
        el.addEventListener("seeked", this.onFrame); // a paused player draws again when the frame lands
        el.addEventListener("loadeddata", this.onFrame);
        this.stage.appendChild(el);
        this.built.push({ L, el });
      }
    }
    this.onFrame();
  }

  /** A canvas drag preview of a text layer ends (the edit landed or was refused). */
  clearOff(): void {
    for (const b of this.built) if ("els" in b) b.els.off = undefined;
  }

  /** The drawn parts of a text layer (for the Prévia drag preview and its box). */
  textOf(id: string): CapEls | undefined {
    for (const b of this.built) if ("els" in b && b.L.id === id) return b.els;
    return undefined;
  }

  /** The DOM element of an element layer (for the Prévia drag preview). */
  elementOf(id: string): HTMLElement | undefined {
    for (const b of this.built) if ("el" in b && b.L.id === id) return b.el;
    return undefined;
  }

  draw(m: PlayerManifest, t: number, playing: boolean): void {
    const noText = hidden(m, "text");
    const noEl = hidden(m, "elements");
    for (const b of this.built) {
      if ("els" in b) {
        const c = noText ? undefined : b.L.cap.chunks.find((x) => t >= x.t0 && t < x.t1);
        drawHouse(b.els, b.L.cap, c, t);
      } else if (noEl) {
        b.el.style.visibility = "hidden";
        if (!b.el.paused) b.el.pause();
      } else syncClip(b.el, b.L.t0, b.L.t1, t, m.fps, playing);
    }
  }

  pause(): void {
    for (const b of this.built) if ("el" in b) b.el.pause();
  }

  clear(): void {
    this.key = "";
    for (const b of this.built) {
      if ("els" in b) {
        b.els.cap.remove();
        b.els.box.remove();
      } else {
        b.el.pause();
        b.el.removeAttribute("src");
        b.el.remove();
      }
    }
    this.built = [];
  }
}
