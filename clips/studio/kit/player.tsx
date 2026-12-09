/**
 * The kit's stand-in for VidEditor's EdlPlayer: the same methods the Studio calls (seek, play, peek, peaks…), but the
 * picture and sound come from the Remotion Player running the kit's own Clip composition, so what plays here is frame
 * for frame what Renderizar makes (cards, captions, flashes, B&W + radio, the face-tracked punch-ins, every sound).
 */
import { createRoot, type Root } from "react-dom/client";
import { Player, type PlayerRef } from "@remotion/player";
import { createRef } from "react";
import { Clip } from "../../src/Clip";
import type { PlayerManifest } from "../studio/api";
import { kitProps } from "./engine";

const FPS = 30;
type Loader = (rel: string) => Promise<Blob>;

export class EdlPlayer {
  onTime: ((t: number) => void) | null = null;
  onPlaying: ((p: boolean) => void) | null = null;
  private m: PlayerManifest;
  private peekM: PlayerManifest | null = null;
  private root: Root | null = null;
  private el: HTMLDivElement | null = null;
  private ref = createRef<PlayerRef>();
  private t = 0;
  private playing = false;
  private dead = false;
  private ctx: AudioContext | null = null;
  private dec = new Map<string, AudioBuffer | "loading" | "bad">();
  private peakCache = new Map<string, Float32Array>();
  private get: Loader | null = null;
  private bound = false;

  constructor(m: PlayerManifest) { this.m = m; }

  mount(container: HTMLElement): void {
    this.el = document.createElement("div");
    this.el.className = "kit-stage";
    this.el.style.cssText = "position:absolute;inset:0;background:#000";
    container.appendChild(this.el);
    this.root = createRoot(this.el);
    this.draw();
  }

  private draw(): void {
    if (!this.root || this.dead) return;
    const m = this.peekM ?? this.m;
    const props = kitProps(m);
    const frames = Math.max(1, Math.round(m.duration * FPS));
    this.root.render(
      <Player ref={this.ref} component={Clip as never} inputProps={props} durationInFrames={frames} fps={FPS}
        compositionWidth={m.canvas.w} compositionHeight={m.canvas.h} style={{ width: "100%", height: "100%" }}
        numberOfSharedAudioTags={24} acknowledgeRemotionLicense clickToPlay={false} />,
    );
    window.setTimeout(() => this.bind(), 0);
  }

  private bind(): void {
    const p = this.ref.current;
    if (!p || this.bound) return;
    this.bound = true;
    p.addEventListener("frameupdate", (ev) => {
      if (this.peekM && !this.playing) return;
      const f = (ev as unknown as { detail: { frame: number } }).detail.frame;
      this.t = f / FPS;
      this.onTime?.(this.t);
    });
    p.addEventListener("play", () => { this.playing = true; this.onPlaying?.(true); });
    p.addEventListener("pause", () => { this.playing = false; this.onPlaying?.(false); });
    p.addEventListener("ended", () => { this.playing = false; this.onPlaying?.(false); });
    p.seekTo(Math.round(this.t * FPS));
  }

  /** The kit decodes only what the timeline draws as waveforms (the voice and the sound blocks). */
  async load(get: Loader, onProgress?: (done: number, total: number) => void): Promise<void> {
    this.get = get;
    onProgress?.(1, 1);
  }
  settle(): void { /* Remotion draws every frame itself */ }

  get body(): number { return this.m.body ?? this.m.duration; }
  get duration(): number { return this.m.duration; }
  get rev(): number { return this.m.rev; }
  get time(): number { return this.t; }
  get isPlaying(): boolean { return this.playing; }

  async setManifest(m: PlayerManifest): Promise<void> {
    this.m = m;
    this.peekM = null;
    this.t = Math.min(this.t, m.duration);
    this.draw();
    this.onTime?.(this.t);
  }

  peek(t: number | null, m?: PlayerManifest): void {
    if (this.dead || this.playing) return;
    const p = this.ref.current;
    if (t == null) {
      if (this.peekM) { this.peekM = null; this.draw(); }
      p?.seekTo(Math.round(this.t * FPS));
      return;
    }
    if (m && m !== this.m && m !== this.peekM) { this.peekM = m; this.draw(); }
    else if (!m && this.peekM) { this.peekM = null; this.draw(); }
    p?.seekTo(Math.round(Math.max(0, Math.min((this.peekM ?? this.m).duration, t)) * FPS));
  }

  seek(t: number): void {
    this.t = Math.max(0, Math.min(this.m.duration, t));
    if (this.peekM) { this.peekM = null; this.draw(); }
    this.ref.current?.seekTo(Math.round(this.t * FPS));
    this.onTime?.(this.t);
  }
  async play(): Promise<void> { if (this.peekM) { this.peekM = null; this.draw(); } this.ref.current?.play(); }
  pause(): void { this.ref.current?.pause(); }
  toggle(): void { if (this.playing) this.pause(); else void this.play(); }

  preload(_src: string): void { /* one source, already streaming */ }
  prefetch(_srcs: string[]): void { /* idem */ }
  /** The source video for the timeline's filmstrips. */
  mediaUrl(_src: string): string | null {
    const slug = this.m.job;
    return `/clipfile?c=${encodeURIComponent(slug)}&f=src.mp4`;
  }

  /** Peak per 10 ms (0..1) for the timeline waveforms. The clip's own sound is the voice file (same timing as src.mp4). */
  peaks(rel: string, ver: number | string = 0): Float32Array | null {
    const file = rel === "src.mp4" ? "voice_full.wav" : rel;
    const key = `${file}@${ver}`;
    const hit = this.peakCache.get(key);
    if (hit) return hit;
    const b = this.dec.get(file);
    if (!b) { void this.decode(file); return null; }
    if (b === "loading" || b === "bad") return null;
    const ch = b.getChannelData(0);
    const step = Math.max(1, Math.round(b.sampleRate / 100));
    const out = new Float32Array(Math.ceil(ch.length / step));
    for (let i = 0, j = 0; i < ch.length; i += step, j++) {
      let mx = 0;
      for (let k = i; k < Math.min(ch.length, i + step); k += 4) { const v = Math.abs(ch[k]); if (v > mx) mx = v; }
      out[j] = mx;
    }
    this.peakCache.set(key, out);
    return out;
  }
  private async decode(file: string): Promise<void> {
    if (!this.get) return;
    this.dec.set(file, "loading");
    try {
      this.ctx ??= new AudioContext({ sampleRate: 16000 });
      const buf = await (await this.get(file)).arrayBuffer();
      this.dec.set(file, await this.ctx.decodeAudioData(buf));
    } catch { this.dec.set(file, "bad"); }
  }

  previewItem(): void { /* canvas drags on the preview are VidEditor's own player; the kit edits from the inspector */ }
  boxOf(): null { return null; }

  destroy(): void {
    this.dead = true;
    this.root?.unmount();
    this.el?.remove();
    void this.ctx?.close();
  }
}
