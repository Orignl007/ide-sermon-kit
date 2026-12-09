/**
 * The overlay track "Sobreposição" in the live player (engine edit_overlay.py, player.json `overlays`): each clip is a
 * <video> (480p proxy) or <img> over the main video, slaved to the clock like a scene (in-point + time since t0), placed
 * like a scene's Refino transform (crop into the box, rotated about its centre; engine framing.tf_player) with real
 * opacity. The render draws the same picture through the scene machinery and a mask where the picture does not cover
 * the frame; "fit" (Ajustar) keeps the scene's blurred background. Row 0 is in front. The sound is scheduled by
 * player.ts (itemsFor), like a scene's.
 * Hidden faces (engine censor.py, ovCensor.ts): a canvas inside each clip's box (so it moves, fades and turns with the
 * clip) draws the clip's hidden boxes the way the render burns them into the clip's picture before its mask and opacity:
 * pixel / blur blocks sampled from the clip's own picture, or the solid box; solid until the picture is ready. A clip
 * whose faces the engine has not checked yet carries a "Rostos ainda não verificados" warning.
 */
import type { OverlayClip, PlayerManifest } from "../api";
import { Grader, type Lut } from "./playerGrade";
import { hidden } from "./playerLayers";
import { ovBoxes, ovKb, ovMap, ovQuad, ovRect, ovUnverified } from "./ovCensor";
import { W, H } from "./frame.ts"; // the reel's frame (live: 9:16 / 16:9 / 1:1)

/** an overlay's fit background canvas: a quarter of the frame (frame.ts, live) */
const bgW = () => W / 4;
const bgH = () => H / 4;
const CZ_Q = 0.5; // censor canvas backing store: half the stage, like player.ts

type Item = {
  o: OverlayClip; key: string; box: HTMLDivElement; media: HTMLVideoElement | HTMLImageElement; bg: HTMLCanvasElement; ready: boolean;
  cz: HTMLCanvasElement; warn: HTMLDivElement;
  /** The Efeitos filters draw the clip's picture through a table on a canvas next to it (playerGrade.ts Grader). */
  gr: Grader;
};

/** A drag preview of one clip's picture (Prévia handles): moved by mx / my px, scaled by f and turned by rot degrees about (cx, cy). */
export type OvPreview = { mx: number; my: number; f: number; rot: number; cx: number; cy: number };

export class OverlayClips {
  readonly layer: HTMLDivElement;
  private items = new Map<string, Item>();
  private prev: { id: string; p: OvPreview } | null = null;
  private gen = 0;
  private czTiny = document.createElement("canvas");
  private czMid = document.createElement("canvas");

  /** fxGrade(t): the filters of the Efeitos track active at t as one table (key null = none: the picture shows as it is). */
  constructor(private url: (rel: string) => Promise<string>, private onFrame: () => void,
    private fxGrade: (t: number) => { key: string | null; lut?: Lut } = () => ({ key: null })) {
    this.layer = document.createElement("div");
    this.layer.style.cssText = `position:absolute;inset:0;width:${W}px;height:${H}px;z-index:3;pointer-events:none;overflow:hidden`;
  }

  /** The element of clip `id` (the Prévia handles measure and move it). */
  elementOf(id: string): HTMLElement | null {
    return this.items.get(id)?.box ?? null;
  }

  preview(id: string, p: OvPreview | null): void {
    this.prev = p ? { id, p } : null;
  }

  private build(m: PlayerManifest, o: OverlayClip): Item {
    const src = m.sources[o.src];
    const box = document.createElement("div");
    box.style.cssText = `position:absolute;inset:0;width:${W}px;height:${H}px;overflow:hidden;visibility:hidden`;
    const bg = document.createElement("canvas");
    bg.width = bgW(); bg.height = bgH();
    bg.style.cssText = `position:absolute;inset:0;width:${W}px;height:${H}px;display:none`;
    let media: HTMLVideoElement | HTMLImageElement;
    if (o.kind === "clip") {
      const v = document.createElement("video");
      v.muted = true; v.playsInline = true; v.preload = "auto";
      v.addEventListener("loadeddata", this.onFrame);
      v.addEventListener("seeked", this.onFrame);
      media = v;
    } else {
      const im = document.createElement("img");
      im.addEventListener("load", this.onFrame);
      media = im;
    }
    const cz = document.createElement("canvas");
    cz.width = W * CZ_Q; cz.height = H * CZ_Q;
    cz.dataset.cz = o.id;
    cz.style.cssText = `position:absolute;inset:0;width:${W}px;height:${H}px;pointer-events:none`;
    box.append(bg, media, cz);
    const gr = new Grader(media, this.onFrame); // after the media is in its box: the filtered canvas sits next to it
    this.layer.appendChild(box);
    const warn = document.createElement("div");
    warn.dataset.czWarn = o.id;
    warn.textContent = "Rostos ainda não verificados";
    warn.style.cssText = "position:absolute;display:none;z-index:200;padding:10px 18px;border-radius:8px;background:rgba(20,20,20,.82);"
      + "color:#ffcc66;font:600 34px/1.2 system-ui,sans-serif;pointer-events:none;white-space:nowrap";
    this.layer.appendChild(warn);
    const it: Item = { o, key: this.keyOf(o), box, media, bg, ready: false, cz, warn, gr };
    const gen = this.gen;
    void this.url(src.proxy).then((u) => { if (gen === this.gen && this.items.get(o.id) === it) { media.src = u; it.ready = true; this.onFrame(); } });
    return it;
  }

  private keyOf(o: OverlayClip): string {
    return `${o.id}|${o.src}`;
  }

  /** The picture of a clip placed like a scene's transform (engine framing.tf_layout): the whole source at the box's scale,
   *  clipped to the crop, rotated about the box centre. No transform = full screen (cover). */
  private place(it: Item, pv: OvPreview | null, t: number): void {
    const { o, media, bg, box } = it;
    const tf = o.tf;
    const kb = ovKb(o, t); // a photo cutaway's slow zoom (null = still)
    if (!tf) { // (never `visibility` on the media: a visible child would show through its hidden box)
      media.style.cssText = `position:absolute;inset:0;width:${W}px;height:${H}px;object-fit:cover`;
      if (kb) { media.style.transformOrigin = `${kb[1] * 100}% ${kb[2] * 100}%`; media.style.transform = `scale(${kb[0]})`; }
      bg.style.display = "none";
      box.style.opacity = "1";
      box.style.transformOrigin = pv ? `${pv.cx}px ${pv.cy}px` : "";
      box.style.transform = pv ? `translate(${pv.mx}px,${pv.my}px) rotate(${pv.rot}deg) scale(${pv.f})` : "";
      return;
    }
    const [bx, by, bw, bh] = tf.box;
    const [x0, y0, x1, y1] = tf.crop;
    const ew = bw / (x1 - x0);
    const eh = bh / (y1 - y0);
    const lx = x0 * ew;
    const ly = y0 * eh;
    media.style.cssText = `position:absolute;left:0;top:0;width:${ew}px;height:${eh}px;object-fit:fill;transform-origin:0 0`;
    if (kb) { // the zoom inside the box (player.ts placeTf, engine framing.layout `inner`)
      const [z, kx, ky] = kb;
      const lz = lx + kx * bw * (1 - 1 / z);
      const lzy = ly + ky * bh * (1 - 1 / z);
      media.style.transform = `translate(${bx}px,${by}px) rotate(${tf.rot}deg) translate(${kx * bw - bw / 2}px,${ky * bh - bh / 2}px) `
        + `scale(${z}) translate(${-kx * bw - x0 * ew}px,${-ky * bh - y0 * eh}px)`;
      media.style.clipPath = `inset(${lzy}px ${ew - lz - bw / z}px ${eh - lzy - bh / z}px ${lz}px)`;
    } else {
      media.style.transform = `translate(${bx}px,${by}px) rotate(${tf.rot}deg) translate(${-bw / 2}px,${-bh / 2}px) translate(${-x0 * ew}px,${-y0 * eh}px)`;
      media.style.clipPath = `inset(${ly}px ${ew - lx - bw}px ${eh - ly - bh}px ${lx}px)`;
    }
    bg.style.display = tf.bg ? "block" : "none";
    box.style.opacity = String(tf.opacity);
    box.style.transformOrigin = pv ? `${pv.cx}px ${pv.cy}px` : "";
    box.style.transform = pv ? `translate(${pv.mx}px,${pv.my}px) rotate(${pv.rot}deg) scale(${pv.f})` : "";
  }

  /** "Ajustar": the cropped picture cover-scaled, blurred and dimmed behind the placed one (render: framing.tf_vf). */
  private drawBg(it: Item): void {
    const tf = it.o.tf;
    if (!tf?.bg) return;
    const med = it.media;
    const w = med instanceof HTMLVideoElement ? med.videoWidth : med.naturalWidth;
    const h = med instanceof HTMLVideoElement ? med.videoHeight : med.naturalHeight;
    if (!w || !h || (med instanceof HTMLVideoElement && med.readyState < 2)) return;
    const g = it.bg.getContext("2d");
    if (!g) return;
    const [x0, y0, x1, y1] = tf.crop;
    const cw = w * (x1 - x0);
    const ch = h * (y1 - y0);
    const s = Math.max(bgW() / cw, bgH() / ch) * tf.bg.zoom;
    const k = bgW() / W;
    g.clearRect(0, 0, bgW(), bgH());
    g.filter = `blur(${tf.bg.blur * k}px) brightness(${tf.bg.dim})`;
    g.drawImage(med, w * x0, h * y0, cw, ch, (bgW() - cw * s) / 2, (bgH() - ch * s) / 2, cw * s, ch * s);
  }

  /** Draw the clips on at time t (call every frame the player draws). */
  draw(m: PlayerManifest, t: number, playing: boolean): void {
    const list = m.overlays ?? [];
    const ids = new Set(list.map((o) => o.id));
    for (const [id, it] of this.items) {
      const o = list.find((x) => x.id === id);
      if (!o || this.keyOf(o) !== it.key) { it.gr.destroy(); it.box.remove(); it.warn.remove(); this.items.delete(id); if (it.media instanceof HTMLVideoElement) it.media.pause(); }
    }
    const off = hidden(m, "overlay");
    for (const o of list) {
      let it = this.items.get(o.id);
      if (!it) { it = this.build(m, o); this.items.set(o.id, it); }
      it.o = o;
      const on = !off && !o.hidden && t >= o.t0 && t < o.t1; // o.hidden = this clip's own eye
      const med = it.media;
      const ok = it.ready && (med instanceof HTMLVideoElement ? med.readyState >= 2 : med.complete && med.naturalWidth > 0);
      it.box.style.zIndex = String(100 - o.row);
      if (!on) {
        it.box.style.visibility = "hidden";
        it.warn.style.display = "none";
        if (med instanceof HTMLVideoElement && !med.paused) med.pause();
        continue;
      }
      if (med instanceof HTMLVideoElement) {
        const want = Math.max(0, (o.in ?? 0) + (t - o.t0));
        if (playing) {
          if (med.paused) { if (med.readyState >= 1) med.currentTime = want; void med.play().catch(() => undefined); }
          else if (Math.abs(med.currentTime - want) > 0.15) med.currentTime = want;
        } else {
          if (!med.paused) med.pause();
          if (med.readyState >= 1 && Math.abs(med.currentTime - want) > 0.02) med.currentTime = want;
        }
      }
      const pv = this.prev && this.prev.id === o.id ? this.prev.p : null;
      this.place(it, pv, t);
      this.drawBg(it);
      const fx = this.fxGrade(t);
      const pic = ok ? it.gr.draw(fx.key, fx.lut) : it.media; // the Efeitos filters (the canvas copies the media's box)
      this.drawCensor(m, it, t, ok, pic);
      it.box.style.visibility = ok ? "visible" : "hidden";
      const bad = ovUnverified(m, o);
      it.warn.style.display = bad ? "block" : "none";
      if (bad) {
        const r = ovRect(o);
        it.warn.style.left = `${Math.min(Math.max(r[0] + 16, 8), W - 560)}px`;
        it.warn.style.top = `${Math.min(Math.max(r[1] + 16, 8), H - 80)}px`;
      }
    }
    void ids;
  }

  /** The clip's hidden faces at t on its own censor canvas (render: censor.part on the clip's picture, then mask and
   *  opacity: the canvas sits inside the clip's box, so the box's opacity and drag preview apply to it too). */
  private drawCensor(m: PlayerManifest, it: Item, t: number, ready: boolean, pic?: CanvasImageSource): void {
    const g = it.cz.getContext("2d");
    if (!g) return;
    g.clearRect(0, 0, it.cz.width, it.cz.height);
    const cz = m.censor;
    if (!cz) return;
    const o = it.o;
    const boxes = ovBoxes(m, o, t);
    if (!boxes.length) return;
    const A = ovMap(m, o, t);
    const med = it.media;
    const nw = med instanceof HTMLVideoElement ? med.videoWidth : med.naturalWidth;
    const nh = med instanceof HTMLVideoElement ? med.videoHeight : med.naturalHeight;
    const solid = cz.style === "solid" || !ready || !A || !nw || !nh; // nothing to sample yet: never show the face meanwhile
    const q = CZ_Q;
    const quad = o.tf && o.tf.fit !== "fit" ? ovQuad(o) : null; // the render masks a filled clip to its turned picture
    const crop = o.tf?.crop ?? [0, 0, 1, 1];
    for (const { box } of boxes) {
      const [x0, y0, x1, y1] = box;
      const bw = x1 - x0;
      const bh = y1 - y0;
      g.save();
      if (quad) {
        g.beginPath();
        quad.forEach(([x, y], i) => (i ? g.lineTo(x * q, y * q) : g.moveTo(x * q, y * q)));
        g.closePath();
        g.clip();
      }
      g.beginPath();
      g.roundRect(x0 * q, y0 * q, bw * q, bh * q, cz.radius * Math.min(bw, bh) * q);
      if (solid) {
        g.fillStyle = cz.color;
        g.fill();
        g.restore();
        continue;
      }
      g.clip();
      const bs = Math.max(bw / (cz.blocks[cz.style] ?? 10), bh / ((cz.blocks[cz.style] ?? 10) * (cz.tall ?? Infinity)), cz.min_block); // engine censor._block
      const mg = cz.margin * bs;
      const E = [Math.max(0, x0 - mg), Math.max(0, y0 - mg), Math.min(W, x1 + mg), Math.min(H, y1 + mg)];
      const nx = Math.max(1, Math.round((E[2] - E[0]) / bs));
      const ny = Math.max(1, Math.round((E[3] - E[1]) / bs));
      this.czTiny.width = nx;
      this.czTiny.height = ny;
      const tg = this.czTiny.getContext("2d")!;
      tg.imageSmoothingEnabled = true;
      tg.imageSmoothingQuality = "high";
      const sx = nx / (E[2] - E[0]);
      const sy = ny / (E[3] - E[1]);
      tg.setTransform(sx, 0, 0, sy, -E[0] * sx, -E[1] * sy); // canvas px -> tiny px
      tg.transform(A![0] / nw, A![3] / nw, A![1] / nh, A![4] / nh, A![2], A![5]); // source px -> canvas px (the clip's placement)
      const [cx0, cy0, cx1, cy1] = crop;
      tg.drawImage(pic ?? med, cx0 * nw, cy0 * nh, (cx1 - cx0) * nw, (cy1 - cy0) * nh, cx0 * nw, cy0 * nh, (cx1 - cx0) * nw, (cy1 - cy0) * nh);
      const mw = Math.max(1, Math.round((E[2] - E[0]) * q));
      const mh = Math.max(1, Math.round((E[3] - E[1]) * q));
      this.czMid.width = mw;
      this.czMid.height = mh;
      const mc = this.czMid.getContext("2d")!;
      mc.imageSmoothingEnabled = false;
      mc.drawImage(this.czTiny, 0, 0, mw, mh);
      const sig = (cz.blur[cz.style] ?? 0) * bs * q;
      g.filter = sig > 0.15 ? `blur(${sig.toFixed(2)}px)` : "none";
      g.drawImage(this.czMid, E[0] * q, E[1] * q, mw, mh);
      g.restore();
    }
  }

  /** Free the elements (a new manifest with other media, or the player is going away). */
  destroy(): void {
    this.gen++;
    for (const it of this.items.values()) { it.gr.destroy(); it.box.remove(); it.warn.remove(); if (it.media instanceof HTMLVideoElement) it.media.pause(); }
    this.items.clear();
  }
}
