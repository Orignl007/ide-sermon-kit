/** Over the live player: the faces of rev/NNN/faces.json at the current time (click one to hide / show it: engine
 * censor_face), a hand-drawn box ("Desenhar área à mão": censor_box on the scene), the Instagram safe zones, and the
 * CapCut-style canvas handles: click anything in the Prévia to select it (top-most wins, the scene's picture last;
 * the letterbox clears), drag to move (snaps to the stage edges, centre and safe zone; Shift = one axis, Alt / Ctrl =
 * no snap), drag a corner to scale, the round handle to rotate (the picture), double-click a text to edit it in place,
 * right-click for the menu. Each gesture sends ONE EditOp that stores it, so the player matches the render. */
import { useEffect, useRef, useState } from "react";
import type { CensorKey, EditOp, FacesFile, PlayerLayer, PlayerManifest } from "../api";
import type { Sel } from "./controls";
import type { MenuHit, OnMenu } from "./util";
import { ovBoxes, ovOnScreen, underOverlay } from "./ovCensor";
import { wmId } from "./tlcore";
import { W, H } from "./frame"; // the reel's frame (live: 9:16 / 16:9 / 1:1)

type Box = [number, number, number, number];
export type CanvasItem = {
  kind: "gfx" | "wm" | "el" | "text" | "cap" | "vid" | "ov"; id: string; b: Box; label: string;
  /** What the inspector shows for it. */
  sel: Exclude<Sel, null>;
  /** Scale origin when it is not the box centre (text: its anchor, because the engine scales the font about it). */
  o?: [number, number];
  /** A layer's identity that does not change when the engine names it (editQueue.key: the temporary id it was added
   *  under, else its id). Unique, never built from its text or time (REVIEW-2 B4). */
  key?: string;
  /** The picture: its current rotation (deg), the only item with a rotate handle. */
  rot?: number;
  /** The caption moves vertically only and is scaled in the inspector. */
  vertical?: boolean;
};
/** mx / my = move, f = scale ratio, rot = rotation change (deg) about the origin (cx, cy). */
export type CanvasMove = { mx: number; my: number; f: number; cx: number; cy: number; rot: number };
/** A text drawn by the player, measured on the stage (EdlPlayer.boxOf). */
export type TextBox = {
  b: Box; o: [number, number];
  css: { fontFamily: string; fontSize: number; fontWeight: string; lineHeight: number; letterSpacing: string; color: string; textAlign: string };
};
export type BoxOf = (kind: "text" | "cap", id: string) => TextBox | null;

const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
const r4 = (x: number) => Math.round(x * 10000) / 10000;
const turn = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;

/** Where a text layer sits before the player has drawn it (just added, fonts still loading): its anchor and a size
 *  estimated from the characters, so it can be grabbed, moved and edited at once. */
function estText(L: Extract<PlayerLayer, { kind: "text" }>): TextBox {
  const cap = L.cap;
  const c = cap.chunks[0];
  const em = c?.em ?? cap.em;
  const lh = em * (c?.lh ?? cap.line_height);
  const sc = c?.scale ?? 1;
  const lines = c?.lines?.length ? c.lines : (L.text || "").split("\n");
  const w = Math.max(60, ...lines.map((x) => x.length * em * 0.6)) * sc;
  const h = Math.max(1, lines.length) * lh * sc;
  const x = c?.x ?? cap.x;
  const y = c?.y ?? cap.y;
  const align = c?.align ?? cap.align ?? "center";
  const x0 = align === "left" ? x : align === "right" ? x - w : x - w / 2;
  return { b: [x0, y - h / 2, x0 + w, y + h / 2], o: [x, y],
    css: { fontFamily: `'${c?.ff ?? cap.family}','Montserrat',sans-serif`, fontSize: em, fontWeight: "400", lineHeight: lh, letterSpacing: `${c?.spacing ?? cap.spacing}px`, color: c?.fill ?? cap.fill, textAlign: align } };
}

/** The pieces a person can move / scale at time t, bottom to top (watermark, graphics, element layers, text, caption). */
export function canvasItems(m: PlayerManifest, t: number, boxOf: BoxOf, keyOf: (id: string) => string = (x) => x): CanvasItem[] {
  const out: CanvasItem[] = [];
  const lk = m.look;
  const wm = lk?.watermark;
  const seg = wm?.segs.find(([a, z]) => t >= a && t < z);
  if (!m.tracks?.overlay?.hidden) { // the overlay clips on screen, back row first (they sit over the main video, under the logo)
    for (const o of [...(m.overlays ?? [])].sort((a, b) => b.row - a.row)) {
      if (t < o.t0 || t >= o.t1) continue;
      let b: Box = [0, 0, W, H];
      if (o.tf) { const [cx, cy, w, h] = o.tf.box; b = [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2]; }
      else { // full screen: the picture covers the canvas, like a scene's
        const src = m.sources[o.src];
        if (src?.w && src?.h) { const c = Math.max(W / src.w, H / src.h); b = [W / 2 - (src.w * c) / 2, H / 2 - (src.h * c) / 2, W / 2 + (src.w * c) / 2, H / 2 + (src.h * c) / 2]; }
      }
      out.push({ kind: "ov", id: o.id, key: `ov:${o.id}`, b, label: "Sobreposição", sel: { kind: "ov", id: o.id }, rot: o.tf?.rot ?? 0 });
    }
  }
  if (wm && seg) out.push({ kind: "wm", id: "watermark", b: [wm.x - wm.w / 2, seg[2], wm.x + wm.w / 2, seg[2] + wm.h], label: "Logo (marca d'água)", sel: { kind: "gfx", id: wmId(wm.segs.indexOf(seg)) } });
  if (!m.tracks?.elements?.hidden) {
    for (const g of lk?.graphics ?? []) {
      if (g.kind !== "transition" && g.bbox && t >= g.t0 && t < g.t1) {
        const label = lk?.items?.find((x) => x.id === g.id)?.label || g.label || "Gráfico";
        out.push({ kind: "gfx", id: g.id, b: [g.bbox[0], g.bbox[1], g.bbox[2], g.bbox[3]], label, sel: { kind: "gfx", id: g.id } });
      }
    }
    for (const L of m.layers ?? []) {
      if (L.kind === "element" && L.bbox && t >= L.t0 && t < L.t1) {
        out.push({ kind: "el", id: L.id, key: `el:${keyOf(L.id)}`, b: [L.bbox[0], L.bbox[1], L.bbox[2], L.bbox[3]], label: "Elemento", sel: { kind: "el", id: L.id } });
      }
    }
  }
  if (!m.tracks?.text?.hidden) {
    for (const L of m.layers ?? []) {
      if (L.kind !== "text" || t < L.t0 || t >= L.t1) continue;
      const tb = boxOf("text", L.id) ?? estText(L);
      out.push({ kind: "text", id: L.id, key: `text:${keyOf(L.id)}`, b: tb.b, o: tb.o, label: "Texto", sel: { kind: "text", id: L.id } });
    }
    const i = m.captions.chunks.findIndex((c) => t >= c.t0 && t < c.t1);
    const tb = m.captions.mode === "house" && i >= 0 ? boxOf("cap", "cap") : null;
    if (tb) out.push({ kind: "cap", id: "cap", b: tb.b, o: tb.o, label: "Legenda", sel: { kind: "cap", key: m.captions.chunks[i].key || "", i }, vertical: true });
  }
  // bottom to top = the player's own stacking (logo behind graphics, text above), so the click lands on what is seen
  return out;
}

/** The scale ratios an item can reach: the op clamps its value, so the live preview must stop at the same place. */
function fLimits(m: PlayerManifest, it: CanvasItem): [number, number] {
  const lim = (v: number, lo: number, hi: number): [number, number] => [lo / v, hi / v];
  if (it.kind === "el") { const L = m.layers?.find((x) => x.id === it.id); return lim(L && L.kind === "element" ? L.scale : 1, 0.25, 3); }
  if (it.kind === "text") {
    const L = m.layers?.find((x) => x.id === it.id);
    return lim((L && L.kind === "text" ? L.cap.chunks[0]?.em : undefined) ?? (L && L.kind === "text" ? L.cap.em : m.captions.em), 16, 200);
  }
  if (it.kind === "vid") return lim(m.shots[it.sel.kind === "vid" ? it.sel.k : 0]?.hand?.transform?.scale ?? 1, 0.25, 4);
  if (it.kind === "ov") return lim(m.overlays?.find((x) => x.id === it.id)?.hand?.scale ?? 1, 0.25, 4);
  if (it.kind === "cap") return [1, 1];
  return lim(m.look?.boxes?.[it.id]?.scale ?? 1, 0.3, 3);
}

/** The scene's picture at time t: where it is placed (a transform's box, a framed clip's card, else the whole canvas). */
function videoItem(m: PlayerManifest, t: number): CanvasItem | null {
  const k = m.shots.findIndex((x) => t >= x.t0 && t < x.t1);
  if (k < 0) return null;
  const sh = m.shots[k];
  let b: Box = [0, 0, W, H];
  if (sh.tf) { const [cx, cy, w, h] = sh.tf.box; b = [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2]; }
  else if (sh.framing) { const [x, y, w, h] = sh.framing.fg; b = [x, y, x + w, y + h]; }
  else {
    // the picture covers the canvas: the same box set_transform produces, so the handles do not jump on the first edit
    const src = m.sources[sh.src];
    if (src?.w && src?.h) {
      const c = Math.max(W / src.w, H / src.h);
      b = [W / 2 - (src.w * c) / 2, H / 2 - (src.h * c) / 2, W / 2 + (src.w * c) / 2, H / 2 + (src.h * c) / 2];
    }
  }
  return { kind: "vid", id: `vid:${k}`, b, label: "Vídeo", sel: { kind: "vid", k }, rot: sh.tf?.rot ?? 0 };
}

function same(a: Sel, b: Sel): boolean {
  if (!a || !b || a.kind !== b.kind) return false;
  if (a.kind === "vid") return a.k === (b as typeof a).k;
  if (a.kind === "cap") return a.i === (b as typeof a).i;
  return "id" in a && a.id === (b as typeof a).id;
}

/** A gesture -> the engine op that stores it. */
export function canvasOp(m: PlayerManifest, it: CanvasItem, p: CanvasMove): EditOp {
  const scaled = Math.abs(p.f - 1) > 0.005;
  if (it.kind === "el") {
    const L = m.layers?.find((x) => x.id === it.id);
    const sc = L && L.kind === "element" ? L.scale : 1;
    return { op: "update_layer", id: it.id, x: Math.max(0, Math.min(1, (p.cx + p.mx) / W)), y: Math.max(0, Math.min(1, (p.cy + p.my) / H)),
      scale: Math.round(Math.max(0.25, Math.min(3, sc * p.f)) * 1000) / 1000 };
  }
  if (it.kind === "text") {
    const L = m.layers?.find((x) => x.id === it.id);
    const c0 = L && L.kind === "text" ? L.cap.chunks[0] : undefined;
    const cap = L && L.kind === "text" ? L.cap : m.captions;
    if (scaled) return { op: "update_layer", id: it.id, size: clamp(Math.round((c0?.em ?? cap.em) * p.f), 16, 200) };
    return { op: "update_layer", id: it.id, x: r4(clamp(((c0?.x ?? cap.x) + p.mx) / W, 0, 1)), y: r4(clamp(((c0?.y ?? cap.y) + p.my) / H, 0, 1)) };
  }
  if (it.kind === "cap") {
    const c = it.sel.kind === "cap" ? m.captions.chunks[it.sel.i] : undefined;
    return { op: "set_text_style", target: "captions", y: r4(clamp(((c?.y ?? m.captions.y) + p.my) / H, 0.1, 0.9)) };
  }
  if (it.kind === "ov") { // the same gestures as a scene's picture, stored on the clip
    const h = m.overlays?.find((x) => x.id === it.id)?.hand ?? {};
    if (Math.abs(p.rot) > 0.01) return { op: "update_overlay", id: it.id, rotation: Math.round(turn((it.rot ?? 0) + p.rot) * 10) / 10 };
    if (scaled) return { op: "update_overlay", id: it.id, scale: r4(clamp((h.scale ?? 1) * p.f, 0.25, 4)) };
    return { op: "update_overlay", id: it.id, x: Math.round((h.x ?? 0) + p.mx), y: Math.round((h.y ?? 0) + p.my) };
  }
  if (it.kind === "vid") {
    const k = it.sel.kind === "vid" ? it.sel.k : 0;
    const h = m.shots[k]?.hand?.transform ?? {};
    if (Math.abs(p.rot) > 0.01) return { op: "set_transform", k, rotation: Math.round(turn((it.rot ?? 0) + p.rot) * 10) / 10 };
    if (scaled) return { op: "set_transform", k, scale: r4(clamp((h.scale ?? 1) * p.f, 0.25, 4)) };
    return { op: "set_transform", k, x: Math.round((h.x ?? 0) + p.mx), y: Math.round((h.y ?? 0) + p.my) };
  }
  const cur = m.look?.boxes?.[it.id] || { dx: 0, dy: 0, scale: 1 };
  return { op: "set_graphic_box", id: it.id, dx: Math.round(cur.dx + p.mx), dy: Math.round(cur.dy + p.my),
    scale: Math.round(Math.max(0.3, Math.min(3, cur.scale * p.f)) * 1000) / 1000 };
}

function boxAt(keys: CensorKey[], t: number): Box | null {
  if (!keys.length || t < keys[0][0] - 0.15 || t > keys[keys.length - 1][0] + 0.15) return null;
  const i = keys.findIndex((k) => k[0] >= t);
  if (i <= 0) { const k = i === 0 ? keys[0] : keys[keys.length - 1]; return [k[1], k[2], k[3], k[4]]; }
  const a = keys[i - 1];
  const b = keys[i];
  const f = (t - a[0]) / (b[0] - a[0] || 1);
  return [1, 2, 3, 4].map((j) => a[j] + (b[j] - a[j]) * f) as Box;
}

/** The nearest of the item's points to a target line within thr: how far to shift, and where the line is. */
function snapTo(pts: number[], lines: number[], thr: number): { d: number; at: number } | null {
  let best: { d: number; at: number } | null = null;
  for (const p of pts) for (const q of lines) if (Math.abs(q - p) <= thr && (!best || Math.abs(q - p) < Math.abs(best.d))) best = { d: q - p, at: q };
  return best;
}

type Gesture = { it: CanvasItem; el: HTMLElement; pid: number; mode: "move" | "scale" | "rot"; x0: number; y0: number; d0: number; a0: number; mc: [number, number]; p: CanvasMove };
type Editing = { id: string; text: string; ax: number; ay: number; css: TextBox["css"] };

/** The in-place text editor (double-click a text): Enter = new line, Ctrl+Enter or a click outside = save, Esc = cancel. */
function TextEdit({ ed, s, onDone }: { ed: Editing; s: number; onDone: (text: string | null) => void }) {
  const [txt, setTxt] = useState(ed.text);
  const done = useRef(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { const el = ref.current; if (el) { el.focus(); el.select(); } }, []);
  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    onDone(save && txt.trim() && txt !== ed.text ? txt : null);
  };
  const c = ed.css;
  const tx = c.textAlign === "left" || c.textAlign === "start" ? "0" : c.textAlign === "right" || c.textAlign === "end" ? "-100%" : "-50%";
  const rows = Math.max(1, txt.split("\n").length);
  return (
    <>
      <textarea ref={ref} className="tedit" value={txt} maxLength={300} wrap="off" rows={rows}
        style={{
          left: ed.ax * s, top: ed.ay * s, transform: `translate(${tx},-50%)`, fontFamily: c.fontFamily, fontWeight: c.fontWeight, color: c.color,
          fontSize: c.fontSize * s, lineHeight: `${c.lineHeight * s}px`, letterSpacing: c.letterSpacing, textAlign: c.textAlign as React.CSSProperties["textAlign"],
          fieldSizing: "content", minWidth: 120,
        } as React.CSSProperties}
        onChange={(e) => setTxt(e.target.value)} onBlur={() => finish(true)} onPointerDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          e.stopPropagation(); // the editor's shortcuts (Delete, Space, arrows) must not fire while typing
          if (e.key === "Escape") { e.preventDefault(); finish(false); }
          else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); finish(true); }
        }} />
      <div className="tehint" style={{ left: ed.ax * s, top: ed.ay * s + (rows * c.lineHeight * s) / 2 + 10, transform: `translateX(${tx})` }}>Ctrl+Enter confirma · Esc cancela</div>
    </>
  );
}

export default function PlayerOverlay({ stage, man, t, faces, showFaces, safe, draw, onFace, onBox, sel, readOnly, onPick, onOpen, onLive, onCommit, onMenu, toast, boxOf, onText, saving, onGrab, layerKey }: {
  stage: HTMLElement | null; man: PlayerManifest | null; t: number; faces: FacesFile | null; showFaces: boolean; safe: boolean;
  draw: number | null; onFace: (id: string, hide: boolean) => void; onBox: (k: number, b: { x: number; y: number; w: number; h: number }) => void;
  sel?: Sel; readOnly?: boolean; onPick?: (s: Sel) => void;
  /** Double-click on a graphic / element: select it and open its Inspector with the first text field focused. */
  onOpen?: (s: Sel) => void;
  onLive?: (it: CanvasItem, p: CanvasMove | null) => void;
  /** Sends the gesture as an edit; false = it was refused on the spot (the preview must go back at once). */
  onCommit?: (it: CanvasItem, p: CanvasMove) => boolean | void;
  /** An edit is with the engine (the preview of a gesture stays until it answers, then goes back whatever the answer). */
  saving?: boolean;
  /** A gesture starts: the editor stops playback (the item must not move away under the pointer). */
  onGrab?: () => void;
  onMenu?: OnMenu; toast?: (text: string, tone?: "ok" | "bad" | "info") => void;
  boxOf?: BoxOf; onText?: (id: string, text: string) => void;
  /** A layer's stable identity (editQueue.key). */
  layerKey?: (id: string) => string;
}) {
  const [r, setR] = useState({ l: 0, t: 0, s: 0 });
  const [drag, setDrag] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  // canvas handles: the gesture in progress, and the last committed one until the manifest catches up
  const g = useRef<Gesture | null>(null);
  const [live, setLive] = useState<{ id: string; mode: Gesture["mode"]; it: CanvasItem; p: CanvasMove } | null>(null);
  const [guide, setGuide] = useState<{ v: number | null; h: number | null }>({ v: null, h: null });
  const [ed, setEd] = useState<Editing | null>(null);
  const [, setTick] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const present = useRef<Map<string, CanvasItem>>(new Map()); // the items on screen now, by key (a gesture on one that left is dropped)
  // gestures sent to the engine and not answered yet: each one's displaced preview goes back when the queue settles,
  // even if another gesture is in progress then (REVIEW-1 #5)
  const pend = useRef<CanvasItem[]>([]);
  const liveRef = useRef(live);
  liveRef.current = live;
  const stop = useRef<() => void>(() => undefined);
  const active = draw === null && !showFaces && !!onPick;
  const cur = useRef({ onPick, onMenu, t });
  cur.current = { onPick, onMenu, t };
  useEffect(() => { // the window loses focus mid-drag: nothing will ever release the pointer
    const off = () => stop.current();
    window.addEventListener("blur", off);
    return () => window.removeEventListener("blur", off);
  }, []);
  // the item under the pointer left the screen (playback, a seek, an undo): end the gesture, commit nothing
  useEffect(() => { const G = g.current; if (G && !present.current.has(G.it.key ?? G.it.id)) stop.current(); });
  useEffect(() => { // Esc while an item is being moved / scaled / turned: nothing is committed, it goes back (capture: not also the shell's "deselect")
    const on = (e: KeyboardEvent) => { if (e.key === "Escape" && g.current) { e.preventDefault(); e.stopImmediatePropagation(); stop.current(); } };
    window.addEventListener("keydown", on, true);
    return () => window.removeEventListener("keydown", on, true);
  }, []);
  // the engine answered (or refused): whatever it said, the displaced preview goes back to the manifest
  useEffect(() => {
    if (saving) return;
    const kOf = (x: CanvasItem) => x.key ?? x.id;
    const busyK = g.current ? kOf(g.current.it) : null; // the gesture in progress keeps its own preview
    pend.current.forEach((x) => { if (kOf(x) !== busyK) onLive?.(x, null); });
    pend.current = pend.current.filter((x) => kOf(x) === busyK);
    const L = liveRef.current;
    if (L && kOf(L.it) !== busyK) setLive(null);
  }, [saving]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    setLive(null);
    // the player rebuilds its text elements a moment after a new manifest: measure them again once it has
    const a = setTimeout(() => setTick((n) => n + 1), 120);
    const b = setTimeout(() => setTick((n) => n + 1), 500);
    return () => { clearTimeout(a); clearTimeout(b); };
  }, [man]);
  useEffect(() => {
    if (!stage) return;
    const fit = () => {
      const s = Math.min(stage.clientWidth / W, stage.clientHeight / H);
      setR({ l: (stage.clientWidth - W * s) / 2, t: (stage.clientHeight - H * s) / 2, s });
    };
    const ro = new ResizeObserver(fit);
    ro.observe(stage);
    fit();
    return () => ro.disconnect();
  }, [stage]);
  // the letterbox (stage outside the picture): click clears the selection, right-click opens the stage menu
  useEffect(() => {
    if (!stage || !active) return;
    const outside = (e: Event) => { const el = e.target as HTMLElement; return !root.current?.contains(el) && !el.closest(".toasts, .load"); };
    const down = (e: PointerEvent) => { if (e.button === 0 && outside(e)) cur.current.onPick?.(null); };
    const menu = (e: MouseEvent) => {
      if (!outside(e)) return;
      e.preventDefault();
      cur.current.onPick?.(null);
      cur.current.onMenu?.({ on: "stage", t: cur.current.t }, e.clientX, e.clientY);
    };
    stage.addEventListener("pointerdown", down);
    stage.addEventListener("contextmenu", menu);
    return () => { stage.removeEventListener("pointerdown", down); stage.removeEventListener("contextmenu", menu); };
  }, [stage, active]);
  if (!man || !r.s) return null;
  const k = man.shots.findIndex((x) => t >= x.t0 && t < x.t1);
  // a face of the main track under an opaque overlay picture is not what the eye sees there: not clickable
  const list = showFaces && faces ? (faces.shots.find((x) => x.k === k)?.faces || []).filter((f) => {
    const b = boxAt(f.keys, t);
    return !b || !underOverlay(man, t, (b[0] + b[2]) / 2, (b[1] + b[3]) / 2);
  }) : [];
  // the overlay track's faces on top (engine censor.py; the boxes follow the clip's own transform: ovCensor.ts)
  const ovList = showFaces ? ovOnScreen(man, t).flatMap((o) => ovBoxes(man, o, t, true).map((f) => ({ ...f, o: o.id }))) : [];
  const vid = active ? videoItem(man, t) : null;
  const items = active ? canvasItems(man, t, boxOf ?? (() => null), layerKey) : [];
  present.current = new Map([...(vid ? [vid] : []), ...items].map((x) => [x.key ?? x.id, x] as const));
  /** The gesture's item under the id it has now: the engine names a just-added layer in the middle of a drag. */
  const renamed = (G: Gesture) => {
    const f = present.current.get(G.it.key ?? G.it.id);
    if (f && f.id !== G.it.id) G.it = { ...G.it, id: f.id, sel: f.sel };
  };
  const at = (e: React.PointerEvent) => {
    const b = root.current!.getBoundingClientRect();
    return { x: (e.clientX - b.left) / r.s, y: (e.clientY - b.top) / r.s };
  };
  const start = (e: React.PointerEvent, it: CanvasItem, mode: Gesture["mode"]) => {
    if (e.button !== 0) return; // right-click goes to onContextMenu
    e.preventDefault();
    e.stopPropagation();
    onPick?.(it.sel);
    if (readOnly) return;
    onGrab?.();
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const p = at(e);
    const mc: [number, number] = [(it.b[0] + it.b[2]) / 2, (it.b[1] + it.b[3]) / 2];
    const o = it.o ?? mc;
    g.current = { it, el, pid: e.pointerId, mode, x0: p.x, y0: p.y, d0: Math.max(8, Math.hypot(p.x - mc[0], p.y - mc[1])), a0: Math.atan2(p.y - mc[1], p.x - mc[0]), mc,
      p: { mx: 0, my: 0, f: 1, rot: 0, cx: o[0], cy: o[1] } };
  };
  const move = (e: React.PointerEvent) => {
    const G = g.current;
    if (!G) return;
    e.stopPropagation();
    if (e.buttons === 0) { cancel(); return; } // the button went up where we could not see it
    renamed(G);
    const p = at(e);
    let { mx, my, f, rot } = G.p;
    let gv: number | null = null;
    let gh: number | null = null;
    if (G.mode === "move") {
      mx = p.x - G.x0;
      my = p.y - G.y0;
      if (G.it.vertical) mx = 0;
      else if (e.shiftKey) { if (Math.abs(mx) >= Math.abs(my)) my = 0; else mx = 0; }
      if (!e.altKey && !e.ctrlKey) {
        const b = G.it.b;
        const edges = !G.it.rot; // a turned picture: its centre only
        const xs = edges ? [b[0], (b[0] + b[2]) / 2, b[2]] : [(b[0] + b[2]) / 2];
        const ys = edges ? [b[1], (b[1] + b[3]) / 2, b[3]] : [(b[1] + b[3]) / 2];
        const vl = [0, W / 2, W];
        const hl = [0, H / 2, H];
        if (safe) { vl.push(0.06 * W, 0.87 * W); hl.push(0.125 * H, 0.875 * H); } // the safe-zone rectangle
        const thr = 6 / r.s; // about 6 screen px
        const sx = G.it.vertical || (e.shiftKey && mx === 0) ? null : snapTo(xs.map((v) => v + mx), vl, thr);
        const sy = e.shiftKey && my === 0 ? null : snapTo(ys.map((v) => v + my), hl, thr);
        if (sx) { mx += sx.d; gv = sx.at; }
        if (sy) { my += sy.d; gh = sy.at; }
      }
    } else if (G.mode === "scale") { const [lo, hi] = fLimits(man, G.it); f = clamp(Math.hypot(p.x - G.mc[0], p.y - G.mc[1]) / G.d0, lo, hi); }
    else {
      const r0 = G.it.rot ?? 0;
      let tot = turn(r0 + ((Math.atan2(p.y - G.mc[1], p.x - G.mc[0]) - G.a0) * 180) / Math.PI);
      for (const q of [-180, -90, 0, 90]) if (Math.abs(tot - q) < 3) tot = q; // 0 / 90 / 180 / 270 within 3 degrees
      rot = tot - r0;
    }
    G.p = { ...G.p, mx, my, f, rot };
    setGuide({ v: gv, h: gh });
    setLive({ id: G.it.id, mode: G.mode, it: G.it, p: G.p });
    onLive?.(G.it, G.p);
  };
  /** Ends the gesture without an edit: the item goes back to where it is, the pointer is let go. */
  const cancel = () => {
    const G = g.current;
    g.current = null;
    setGuide({ v: null, h: null });
    if (!G) return;
    try { G.el.releasePointerCapture(G.pid); } catch { /* it is gone with the element */ }
    setLive(null);
    onLive?.(G.it, null);
  };
  stop.current = cancel;
  const end = (e: React.PointerEvent) => {
    const G = g.current;
    g.current = null;
    setGuide({ v: null, h: null });
    if (!G) return;
    e.stopPropagation();
    renamed(G);
    const moved = Math.abs(G.p.mx) > 1 || Math.abs(G.p.my) > 1 || Math.abs(G.p.f - 1) > 0.01 || Math.abs(G.p.rot) > 0.01;
    if (moved && onCommit?.(G.it, G.p) !== false) { pend.current = [...pend.current.filter((x) => (x.key ?? x.id) !== (G.it.key ?? G.it.id)), G.it]; return; } // the preview stays until the queue settles
    setLive(null); // not moved, or refused on the spot: back to where it is
    onLive?.(G.it, null);
  };
  const lost = () => { if (g.current) cancel(); };
  const menu = (e: React.MouseEvent, it: CanvasItem | null) => {
    e.preventDefault();
    e.stopPropagation();
    if (!it) { onPick?.(null); onMenu?.({ on: "stage", t }, e.clientX, e.clientY); return; }
    if (!same(sel ?? null, it.sel)) onPick?.(it.sel);
    const s = it.sel;
    const hit: MenuHit = s.kind === "cap" ? { on: "cap", key: s.key, i: s.i, t }
      : s.kind === "vid" ? { on: "clip", k: s.k, t }
      : s.kind === "ov" ? { on: "ov", id: s.id, t }
      : s.kind === "text" ? { on: "layer", kind: "text", id: s.id, t }
      : s.kind === "el" ? { on: "layer", kind: "el", id: s.id, t }
      : { on: "gfx", id: it.id, t };
    onMenu?.(hit, e.clientX, e.clientY);
  };
  const dbl = (it: CanvasItem) => {
    if (it.kind === "cap") { toast?.("A legenda acompanha a narração. Para mudar o texto, edite o Roteiro.", "info"); return; }
    if ((it.kind === "gfx" || it.kind === "el" || it.kind === "wm") && !readOnly) { onOpen?.(it.sel); return; }
    if (it.kind !== "text" || readOnly) return;
    const L = man.layers?.find((x) => x.id === it.id);
    const tb = L && L.kind === "text" ? boxOf?.("text", it.id) ?? estText(L) : null;
    if (L && L.kind === "text" && tb) setEd({ id: it.id, text: L.text, ax: tb.o[0], ay: tb.o[1], css: tb.css });
  };
  const toCanvas = (e: React.PointerEvent) => {
    const b = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return { x: Math.max(0, Math.min(W, (e.clientX - b.left) / r.s)), y: Math.max(0, Math.min(H, (e.clientY - b.top) / r.s)) };
  };
  /** A corner handle, kept inside the visible stage when the item reaches past it (a card wider than the picture). */
  const hpos = (c: string, x0: number, y0: number, x1: number, y1: number, rot: number): React.CSSProperties | undefined => {
    if (rot) return undefined;
    const edge = 9 / r.s;
    const hx = c.includes("w") ? Math.min(Math.max(x0, edge), x1) : Math.max(Math.min(x1, W - edge), x0);
    const hy = c.includes("n") ? Math.min(Math.max(y0, edge), y1) : Math.max(Math.min(y1, H - edge), y0);
    return { left: (hx - x0) * r.s - 5.5, top: (hy - y0) * r.s - 5.5, right: "auto", bottom: "auto" };
  };
  /** The rotate handle: below the picture, or just inside the stage when the picture reaches past the bottom. */
  const rpos = (x0: number, y0: number, x1: number, y1: number, rot: number): React.CSSProperties | undefined => {
    if (rot) return undefined;
    const cx = Math.min(Math.max((x0 + x1) / 2, 14 / r.s), W - 14 / r.s);
    const cy = Math.min(y1 + 32 / r.s, H - 14 / r.s);
    return { left: (cx - x0) * r.s - 6, top: (cy - y0) * r.s - 6, bottom: "auto", marginLeft: 0 };
  };
  const tbox = (it0: CanvasItem) => {
    const L = live && live.id === it0.id ? live : null;
    const it = L ? L.it : it0; // while it moves the player's own element is shifted too: measure from where it started
    let [x0, y0, x1, y1] = it.b;
    if (L) {
      const { mx, my, f, cx, cy } = L.p;
      [x0, y0, x1, y1] = [cx + mx + (x0 - cx) * f, cy + my + (y0 - cy) * f, cx + mx + (x1 - cx) * f, cy + my + (y1 - cy) * f];
    }
    const on = same(sel ?? null, it.sel);
    const rot = (it.rot ?? 0) + (L?.p.rot ?? 0);
    const handles = on && !readOnly && !it.vertical;
    const label = !L ? null : L.mode === "scale" ? `${Math.round(L.p.f * 100)}%` : L.mode === "rot" ? `${Math.round(turn(rot))}°` : null;
    const hint = it.kind === "vid" ? "Vídeo: arraste para mover, puxe um canto para mudar o tamanho, a bolinha para girar"
      : it.kind === "ov" ? "Sobreposição: arraste para mover, puxe um canto para mudar o tamanho, a bolinha para girar"
      : it.kind === "cap" ? "Legenda: arraste para cima ou para baixo (muda todas). O tamanho fica em Texto"
      : it.kind === "text" ? "Texto: arraste para mover, puxe um canto para mudar o tamanho, duplo clique para editar"
      : `${it.label}: arraste para mover, puxe um canto para mudar o tamanho`;
    return (
      <div key={`${it.kind}:${it.key ?? it.id}`} className={`tbox${it.kind === "vid" || it.kind === "ov" ? " vid" : ""}${on ? " sel" : ""}${readOnly ? " ro" : ""}`}
        title={readOnly ? it.label : hint}
        style={{ left: x0 * r.s, top: y0 * r.s, width: (x1 - x0) * r.s, height: (y1 - y0) * r.s, transform: rot ? `rotate(${rot}deg)` : undefined }}
        onPointerDown={(e) => start(e, it, "move")} onPointerMove={move} onPointerUp={end} onPointerCancel={cancel} onLostPointerCapture={lost}
        onDoubleClick={() => dbl(it)} onContextMenu={(e) => menu(e, it)}>
        {handles && (["nw", "ne", "sw", "se"] as const).map((c) => (
          <span key={c} className={`th ${c}`} style={hpos(c, x0, y0, x1, y1, rot)} onPointerDown={(e) => start(e, it, "scale")} onPointerMove={move} onPointerUp={end} onPointerCancel={cancel} onLostPointerCapture={lost} />
        ))}
        {handles && (it.kind === "vid" || it.kind === "ov") && (
          <span className={`th rot${y1 > H - 70 ? " in" : ""}`} style={rpos(x0, y0, x1, y1, rot)} title="Girar" onPointerDown={(e) => start(e, it, "rot")} onPointerMove={move} onPointerUp={end} onPointerCancel={cancel} onLostPointerCapture={lost} />
        )}
        {on && label && <span className="tlabel">{label}</span>}
      </div>
    );
  };
  return (
    <div className="ovl" ref={root} style={{ left: r.l, top: r.t, width: W * r.s, height: H * r.s, zIndex: 3 }}>
      {active && <div className="tbg" onPointerDown={(e) => { if (e.button === 0) onPick?.(null); }} onContextMenu={(e) => menu(e, null)} />}
      {vid && tbox(vid)}
      {items.map(tbox)}
      {guide.v !== null && <div className="tguide v" style={{ left: guide.v * r.s }} />}
      {guide.h !== null && <div className="tguide h" style={{ top: guide.h * r.s }} />}
      {ed && <TextEdit ed={ed} s={r.s} onDone={(text) => { const id = ed.id; setEd(null); if (text !== null) onText?.(id, text); }} />}
      {safe && (
        <>
          {/* Instagram: the grid crop and the caption / buttons area (same box the engine keeps text in) */}
          <div className="safez" style={{ left: 0.06 * W * r.s, top: 0.125 * H * r.s, width: 0.81 * W * r.s, height: 0.75 * H * r.s }}><span>Zona segura</span></div>
        </>
      )}
      {list.map((f) => {
        const b = boxAt(f.keys, t);
        if (!b) return null;
        return (
          <div key={f.id} className={`facehit${f.on ? " on" : ""}`} style={{ left: b[0] * r.s, top: b[1] * r.s, width: (b[2] - b[0]) * r.s, height: (b[3] - b[1]) * r.s }}
            onClick={() => onFace(f.id, !f.on)}><span>{f.on ? "Mostrar este rosto" : "Ocultar este rosto"}{f.speaker ? " (fala)" : ""}</span></div>
        );
      })}
      {ovList.map((f) => {
        const b = f.box;
        return (
          <div key={`${f.o}:${f.id}`} data-ov={f.o} className={`facehit${f.hidden ? " on" : ""}`} style={{ left: b[0] * r.s, top: b[1] * r.s, width: (b[2] - b[0]) * r.s, height: (b[3] - b[1]) * r.s }}
            onClick={() => onFace(f.id, !f.hidden)}><span>{f.hidden ? "Mostrar este rosto" : "Ocultar este rosto"} (sobreposição)</span></div>
        );
      })}
      {draw !== null && (
        <div className="drawlayer" title="Arraste para marcar a área a ocultar"
          onPointerDown={(e) => { e.preventDefault(); (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); const p = toCanvas(e); setDrag({ x0: p.x, y0: p.y, x1: p.x, y1: p.y }); }}
          onPointerMove={(e) => { if (drag) { const p = toCanvas(e); setDrag({ ...drag, x1: p.x, y1: p.y }); } }}
          onPointerUp={() => {
            if (drag) {
              const x = Math.min(drag.x0, drag.x1);
              const y = Math.min(drag.y0, drag.y1);
              const w = Math.abs(drag.x1 - drag.x0);
              const h = Math.abs(drag.y1 - drag.y0);
              setDrag(null);
              if (w >= 8 && h >= 8) onBox(draw, { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) });
            }
          }}>
          {drag && <div className="drawbox" style={{ left: Math.min(drag.x0, drag.x1) * r.s, top: Math.min(drag.y0, drag.y1) * r.s, width: Math.abs(drag.x1 - drag.x0) * r.s, height: Math.abs(drag.y1 - drag.y0) * r.s }} />}
        </div>
      )}
    </div>
  );
}
