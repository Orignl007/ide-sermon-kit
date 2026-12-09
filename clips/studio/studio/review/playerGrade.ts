/**
 * Refino C colour grade in the live player (engine reel_engine/edit_color.py, CONTRACT §7.3).
 *
 * The engine bakes each shot's grade (exposure, temperature, contrast, saturation, the library LUT at its strength)
 * into one 33-point 3D LUT and ships the table as rev assets (`shots[].cgrade.table`, JSON {n, fmt: "u16le", data:
 * base64}). The render applies the same table with ffmpeg lut3d (trilinear); here a WebGL2 canvas per picture element
 * draws the element's current frame through it as a 3D texture with linear filtering (= trilinear), so the numbers
 * match by construction. The canvas copies the element's CSS (object-fit, box, transform, clip-path) every draw and
 * sits right above it inside the shot's wrapper, so transforms, transitions, the B&W/opacity wrapper filter and the
 * hidden-face canvas stay where they are. All pictures share ONE WebGL2 context (see SharedGL). No WebGL2 (or a lost
 * context): the picture is drawn without the grade and a
 * warning is logged once.
 */
import type { PlayerManifest, PlayerShot } from "../api";
import { liveTable } from "./liveGrade.ts";

type Pic = HTMLVideoElement | HTMLImageElement;
export type Lut = { n: number; data: Float32Array };

let warned = false;
function warn(why: string) {
  if (warned) return;
  warned = true;
  console.warn(`[player] cor sem WebGL2 (${why}): o vídeo aparece sem o ajuste de cor; a renderização final tem.`);
}

/** The baked tables of a manifest, fetched once per key (job-relative JSON through the player's loader). */
export class Grades {
  private ready = new Map<string, Lut>();
  private loading = new Map<string, Promise<void>>();
  private failed = new Set<string>();

  /** onLoad: an engine table arrived (the player redraws: it replaces the stand-in drawn while it was on the way). */
  constructor(private blob: (rel: string) => Promise<Blob>, private onLoad?: () => void) {}

  preload(m: PlayerManifest): Promise<unknown> {
    return Promise.all([...m.shots.map((s) => s.cgrade), ...(m.fx ?? []).map((f) => f.cgrade)].filter((g) => g && !g.live).map((g) => this.load(g!)));
  }

  private load(g: NonNullable<PlayerShot["cgrade"]>): Promise<void> {
    let p = this.loading.get(g.key);
    if (!p) {
      p = this.blob(g.table)
        .then((b) => b.text())
        .then((txt) => {
          const j = JSON.parse(txt) as { n: number; fmt: string; data: string };
          const bin = atob(j.data);
          const u8 = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
          const u16 = new Uint16Array(u8.buffer);
          const f = new Float32Array(u16.length);
          for (let i = 0; i < u16.length; i++) f[i] = u16[i] / 65535;
          this.ready.set(g.key, { n: j.n, data: f });
          this.onLoad?.();
        })
        .catch(() => {
          this.loading.delete(g.key);
          this.failed.add(g.key); // not asked for again on every frame
        });
      this.loading.set(g.key, p);
    }
    return p;
  }

  get(g: PlayerShot["cgrade"] | undefined): Lut | undefined {
    if (!g) return undefined;
    // a grade made in the browser while an edit is dragged / waiting for the engine (liveGrade.ts): baked on demand
    if (g.live) return liveTable(g) ?? undefined;
    const t = this.ready.get(g.key);
    if (t) return t;
    // the engine's table is still on the way (a new manifest after an edit): draw the same grade from its fields, made
    // here, so the picture does not lose its colour for the moment in between
    if (!this.failed.has(g.key)) void this.load(g);
    return liveTable(g) ?? undefined;
  }
}

const VS = `#version 300 es
in vec2 p;
void main() { gl_Position = vec4(p, 0.0, 1.0); }`;
const FS = `#version 300 es
precision highp float;
precision highp sampler3D;
uniform sampler2D img;
uniform sampler3D lut;
uniform float n;
uniform int h;
out vec4 o;
void main() {
  ivec2 q = ivec2(gl_FragCoord.xy);
  vec3 c = texelFetch(img, ivec2(q.x, h - 1 - q.y), 0).rgb;
  o = vec4(texture(lut, (c * (n - 1.0) + 0.5) / n).rgb, 1.0);
}`;

/** ONE WebGL2 context for every picture of the player. It used to be one context per picture element: a reel with
 *  more than ~16 scenes went past Chrome's limit of live contexts, Chrome silently dropped the oldest, and the colour
 *  grade (LUT, exposure…) vanished from most scenes while the edit itself was saved (Phill, 2026-11-19: "the LUTs
 *  weren't applying any changes"). Now each picture keeps a plain 2D canvas and copies the graded frame from here. */
class SharedGL {
  canvas = document.createElement("canvas");
  gl: WebGL2RenderingContext | null = null;
  private uN: WebGLUniformLocation | null = null;
  private uH: WebGLUniformLocation | null = null;
  private img: WebGLTexture | null = null;
  private luts = new Map<string, WebGLTexture>();
  gen = 0; // bumped when the context is (re)made: per-picture caches redraw

  constructor() {
    this.canvas.addEventListener("webglcontextlost", (e) => {
      e.preventDefault(); // lets the browser restore it
      this.gl = null;
      this.luts.clear();
      warn("contexto perdido");
    });
    this.canvas.addEventListener("webglcontextrestored", () => this.init());
    this.init();
  }

  private init() {
    const gl = this.canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false, premultipliedAlpha: false,
      preserveDrawingBuffer: true });
    if (!gl) {
      warn("indisponível");
      return;
    }
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return s;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      warn(gl.getProgramInfoLog(prog) || "shader");
      return;
    }
    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, "p");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    gl.uniform1i(gl.getUniformLocation(prog, "img"), 0);
    gl.uniform1i(gl.getUniformLocation(prog, "lut"), 1);
    this.uN = gl.getUniformLocation(prog, "n");
    this.uH = gl.getUniformLocation(prog, "h");
    this.img = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.img);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    this.luts.clear();
    this.gl = gl;
    this.gen++;
  }

  private lutTex(gl: WebGL2RenderingContext, key: string, lut: Lut): WebGLTexture {
    let t = this.luts.get(key);
    if (!t) {
      if (this.luts.size > 64) { // grades come and go while editing: keep the GPU memory bounded
        for (const x of this.luts.values()) gl.deleteTexture(x);
        this.luts.clear();
      }
      t = gl.createTexture()!;
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_3D, t);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
        [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE]])
        gl.texParameteri(gl.TEXTURE_3D, k, v);
      // R fastest, then G, then B: the .cube order = width, height, depth
      gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB16F, lut.n, lut.n, lut.n, 0, gl.RGB, gl.FLOAT, lut.data);
      this.luts.set(key, t);
      gl.activeTexture(gl.TEXTURE0);
    }
    return t;
  }

  /** Draws `el` (w×h) through the grade into the shared canvas and copies it onto `out`. False without WebGL2. */
  render(el: Pic, w: number, h: number, key: string, lut: Lut, out: CanvasRenderingContext2D): boolean {
    const gl = this.gl;
    if (!gl || gl.isContextLost()) return false;
    const c = this.canvas;
    if (c.width < w || c.height < h) { // grows only: resizing every picture would reallocate per draw
      c.width = Math.max(c.width, w);
      c.height = Math.max(c.height, h);
    }
    gl.viewport(0, 0, w, h);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_3D, this.lutTex(gl, key, lut));
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.img);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, el);
    gl.uniform1f(this.uN, lut.n);
    gl.uniform1i(this.uH, h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    // the viewport is the canvas's bottom-left w×h corner
    out.drawImage(c, 0, c.height - h, w, h, 0, 0, w, h);
    return true;
  }
}

let shared: SharedGL | null = null;
const sharedGL = () => {
  if (!shared) {
    shared = new SharedGL();
    const s = shared;
    (window as unknown as { __gradeGL?: () => WebGL2RenderingContext | null }).__gradeGL = () => s.gl; // headless acceptance: lose / restore the context
  }
  return shared;
};

/** One per picture element: draws it graded on a canvas placed right after it in the DOM. */
export class Grader {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D | null;
  private key: string | null = null;
  private drawn = ""; // photo: what the canvas holds (src + key + context generation); video: redrawn every call
  private bg: { id: string; url: string } | null = null;
  private bgBusy = "";

  /** onReady: called when the element gets a new frame while graded (seeked / loaded), so a paused player redraws. */
  constructor(private el: Pic, private onReady: () => void) {
    const c = document.createElement("canvas");
    c.style.cssText = "position:absolute;visibility:hidden;pointer-events:none";
    el.after(c);
    this.canvas = c;
    this.ctx = c.getContext("2d");
    sharedGL();
    const again = () => {
      if (this.key) this.onReady();
    };
    el.addEventListener("seeked", again);
    el.addEventListener("loadeddata", again);
    el.addEventListener("load", again);
  }

  private size(): [number, number] {
    const e = this.el;
    return e instanceof HTMLVideoElement ? [e.videoWidth, e.videoHeight] : [e.naturalWidth, e.naturalHeight];
  }

  private ok(): boolean {
    const e = this.el;
    return e instanceof HTMLVideoElement ? e.readyState >= 2 && e.videoWidth > 0 : e.complete && e.naturalWidth > 0;
  }

  private hide(): Pic {
    this.key = null;
    this.canvas.style.visibility = "hidden";
    return this.el;
  }

  /** Draw the element's current frame through the grade `key` (call after its CSS is set for this frame). No grade,
   *  no table yet, no frame yet or no WebGL2 -> the canvas hides and the element itself shows. Returns what the
   *  background / hidden-face canvases should sample: the graded canvas (same pixel size as the element) or the
   *  element. */
  draw(key: string | null | undefined, lut: Lut | undefined): Pic | HTMLCanvasElement {
    const g = sharedGL();
    if (!key || !lut || !g.gl || !this.ctx || !this.ok()) return this.hide();
    const [w, h] = this.size();
    const c = this.canvas;
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
      this.drawn = "";
    }
    const id = `${this.el instanceof HTMLImageElement ? this.el.currentSrc : ""}|${key}|${g.gen}`;
    if (this.el instanceof HTMLVideoElement || this.drawn !== id) {
      if (!g.render(this.el, w, h, key, lut, this.ctx)) return this.hide();
      this.drawn = id;
    }
    this.key = key;
    c.style.cssText = this.el.style.cssText; // same box, object-fit, transform and clip as the element
    c.style.visibility = "inherit"; // never "visible": that would show through a hidden shot wrapper
    c.style.pointerEvents = "none";
    return c;
  }

  /** Photos: an object URL of the graded picture (for the blurred "fit" background <img>); undefined until made. */
  bgUrl(): string | undefined {
    const id = this.drawn;
    if (!this.key || !id) return undefined;
    if (this.bg?.id === id) return this.bg.url;
    if (this.bgBusy !== id) {
      this.bgBusy = id;
      this.canvas.toBlob((b) => {
        if (!b || this.drawn !== id) return;
        if (this.bg) URL.revokeObjectURL(this.bg.url);
        this.bg = { id, url: URL.createObjectURL(b) };
        this.onReady();
      });
    }
    return undefined;
  }

  destroy(): void {
    if (this.bg) URL.revokeObjectURL(this.bg.url);
    this.canvas.remove();
  }
}
