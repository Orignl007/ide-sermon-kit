/** In-memory clipboard of the editor (one per editor session): video clips and text / element layers.
 *  Pure functions: they read the manifest and give back the EditOps (or a pt-BR reason in a string), ReviewEditor runs them. */
import type { EditOp, PlayerManifest } from "../api";
import type { Sel } from "./controls";
import { MIN_SHOT } from "./util";
import { W, H } from "./frame.ts"; // the reel's frame (live: 9:16 / 16:9 / 1:1)

const r4 = (x: number) => Math.round(x * 1e4) / 1e4;

type ShotCopy = { src: string; kind: "clip" | "photo"; d: number; in?: number; out?: number; rate: number; keepPitch?: boolean };
type TextCopy = { kind: "text"; d: number; f: { text: string; font?: string; size: number; color: string; bold: boolean; italic?: boolean; align: string; x?: number; y: number } };
type ElCopy = { kind: "el"; d: number; f: { asset: string; scale: number; x?: number; y?: number } };
/** Several text / element layers copied together (Ctrl+click on the timeline): each keeps its offset from the first. */
type LayersCopy = { kind: "layers"; d: number; items: { off: number; c: TextCopy | ElCopy }[] };
export type Clip = { kind: "shots"; items: ShotCopy[] } | TextCopy | ElCopy | LayersCopy | null;
export type Pasted = { ops: EditOp[]; sel?: Sel; note?: string };

/** Which track a clipboard fits: shots -> video, text -> text, el -> elements. */
export const clipTrack = (c: Clip) => {
  if (!c) return null;
  if (c.kind === "layers") return c.items.every((x) => x.c.kind === "text") ? "text" : c.items.every((x) => x.c.kind === "el") ? "elements" : "layers";
  return c.kind === "shots" ? "video" : c.kind === "text" ? "text" : "elements";
};
/** The layers a layer command works on: the multi-selection when the selected layer is in it, else just that one. */
export const layersOf = (sel: Sel, layers: string[]) => {
  if (sel?.kind !== "text" && sel?.kind !== "el") return [];
  return layers.length > 1 && layers.includes(sel.id) ? layers : [sel.id];
};

/** The clips a clip command works on: the multi-selection when the selected clip is in it, else just the selected one. */
export const shotsOf = (sel: Sel, multi: number[], n: number) => {
  if (sel?.kind !== "vid") return [];
  const many = multi.filter((k) => k < n).sort((a, b) => a - b);
  return many.length > 1 && many.includes(sel.k) ? many : [sel.k];
};

/** One text / element layer as a clipboard item. */
function layerCopy(man: PlayerManifest, L: NonNullable<PlayerManifest["layers"]>[number]): TextCopy | ElCopy {
  const d = r4(L.t1 - L.t0);
  if (L.kind === "element") {
    const hand = L.placed === "hand" && L.bbox;
    return { kind: "el", d, f: { asset: L.asset, scale: L.scale, ...(hand ? { x: r4(((L.bbox![0] + L.bbox![2]) / 2) / W), y: r4(((L.bbox![1] + L.bbox![3]) / 2) / H) } : {}) } };
  }
  const c0 = L.cap.chunks[0];
  const fam = (c0?.ff || L.cap.family || "").toLowerCase();
  const font = (man.text_fonts || []).find((f) => fam.startsWith(f.family.toLowerCase()))?.family;
  const x = c0?.x != null ? r4(c0.x / W) : undefined;
  return { kind: "text", d, f: {
    text: L.text, ...(font ? { font } : {}), size: Math.round(c0?.em ?? L.cap.em), color: (c0?.fill || L.cap.fill || "#FFFFFF").toUpperCase(),
    bold: (L.cap.weight ?? 700) >= 600 || /700|bold/i.test(fam), ...(/italic/i.test(fam) ? { italic: true } : {}),
    align: c0?.align || L.cap.align || "center", ...(x != null && x >= 0 && x <= 1 ? { x } : {}), y: r4((c0?.y ?? L.cap.y) / H),
  } };
}

/** What Ctrl+C takes from the selection (or why not). layers = the multi-selected text / element layers. */
export function copyOf(man: PlayerManifest, sel: Sel, multi: number[], layers: string[] = []): Clip | string {
  if (sel?.kind === "vid") {
    const items = shotsOf(sel, multi, man.shots.length).map((k): ShotCopy => {
      const s = man.shots[k];
      const fps = man.fps || 30;
      // on the frame, a hair past it: the engine floors in-points to a frame, and 19.3333 * 30 floors to 579, a frame early
      const fr = (x?: number) => (x == null ? x : Math.round((Math.round(x * fps) + 0.01) / fps * 1e5) / 1e5);
      return { src: s.src, kind: s.kind, d: r4(s.t1 - s.t0), in: fr(s.in), out: fr(s.out), rate: s.rate ?? 1, keepPitch: s.hand?.speed?.keep_pitch };
    });
    return items.length ? { kind: "shots", items } : "Nada para copiar.";
  }
  if (sel?.kind === "text" || sel?.kind === "el") {
    const Ls = layersOf(sel, layers).map((id) => man.layers?.find((x) => x.id === id)).filter((x): x is NonNullable<typeof x> => !!x).sort((a, b) => a.t0 - b.t0);
    if (!Ls.length) return "Nada para copiar.";
    if (Ls.length === 1) return layerCopy(man, Ls[0]);
    const t0 = Ls[0].t0;
    return { kind: "layers", d: r4(Math.max(...Ls.map((L) => L.t1)) - t0), items: Ls.map((L) => ({ off: r4(L.t0 - t0), c: layerCopy(man, L) })) };
  }
  return "Selecione uma cena, um texto ou um elemento para copiar.";
}

/** Paste video clips so the first one lands at index `at` (ripple, like a library drop). One batch: insert, then restore
 *  the trim and the speed (insert_shot alone picks the source's best scene and plays at 1x). */
function pasteShots(man: PlayerManifest, items: ShotCopy[], at: number, pre: EditOp[] = []): Pasted {
  const ops: EditOp[] = [...pre];
  let note: string | undefined;
  items.forEach((c, i) => {
    const k = at + i;
    if (c.kind === "photo") { ops.push({ op: "insert_shot", at: k, src: c.src, d: c.d, ripple: true }); return; }
    const span = r4((c.out ?? 0) - (c.in ?? 0));
    if (span >= MIN_SHOT) {
      // insert_shot refuses a length within 0.05 s of the clip's end (a whole-clip shot can end one frame before it):
      // insert a hair shorter, the trim right after puts the exact window back
      const room = Math.floor(((man.sources[c.src]?.dur ?? Infinity) - 0.1) * 1000) / 1000;
      ops.push({ op: "insert_shot", at: k, src: c.src, d: Math.max(MIN_SHOT, Math.min(span, room)), ripple: true }, { op: "trim_shot", k, in: c.in, out: c.out });
      if (c.rate !== 1) ops.push({ op: "set_speed", k, rate: c.rate, keep_pitch: c.keepPitch });
    } else { // a slow-motion piece under 1 s of source cannot be rebuilt in steps: same media, same start, same length
      ops.push({ op: "insert_shot", at: k, src: c.src, d: c.d, ripple: true }, { op: "set_in", k, in: c.in ?? 0 });
      note = "Colada sem a velocidade: o trecho do vídeo é curto demais para refazê-la.";
    }
  });
  return { ops, sel: { kind: "vid", k: at }, note };
}

function pasteLayer(man: PlayerManifest, c: TextCopy | ElCopy, t0: number): Pasted | string {
  const body = man.body ?? man.duration;
  const min = c.kind === "text" ? 0.3 : 1;
  const a = Math.max(0, r4(t0));
  const b = r4(Math.min(body, a + c.d));
  if (b - a < min - 1e-6) return "Não há espaço depois do cursor para colar aqui. Mova o cursor para mais cedo.";
  return { ops: [c.kind === "text" ? { op: "add_text", t0: a, t1: b, ...c.f } as EditOp : { op: "add_element", t0: a, t1: b, ...c.f }] };
}

/** Several layers: each at t + its offset, one batch (one undo); none is cut short below its minimum. */
function pasteLayers(man: PlayerManifest, c: LayersCopy, t0: number): Pasted | string {
  const ops: EditOp[] = [];
  for (const it of c.items) {
    const r = pasteLayer(man, it.c, t0 + it.off);
    if (typeof r === "string") return r;
    ops.push(...r.ops);
  }
  return { ops };
}

const END_MSG = "O vídeo termina junto com a narração: não cabe uma cena depois da última. Ponha o cursor antes do fim para colar ali.";

/** Ctrl+V (CapCut): clips land at the playhead. Inside a scene (1 s or more from its edges) the scene is split there
 *  and the clips go in between; near a cut they go on that cut. Layers start at the playhead. One batch = one undo. */
export function pasteOps(man: PlayerManifest, c: Clip, t: number): Pasted | string {
  if (!c) return "A área de transferência está vazia. Copie uma cena, um texto ou um elemento (Ctrl+C).";
  if (c.kind === "layers") return pasteLayers(man, c, t);
  if (c.kind !== "shots") return pasteLayer(man, c, t);
  const n = man.shots.length;
  const k = man.shots.findIndex((s) => t >= s.t0 && t < s.t1);
  if (k < 0) return END_MSG;
  const s = man.shots[k];
  if (t - s.t0 >= MIN_SHOT && s.t1 - t >= MIN_SHOT) return pasteShots(man, c.items, k + 1, [{ op: "split", t: r4(t) }]);
  const at = t - s.t0 < s.t1 - t ? k : k + 1;
  if (at >= n) return END_MSG;
  return pasteShots(man, c.items, at);
}

/** Ctrl+D: a copy right after the original (a layer starts where the original ends if it fits, else at the same time). */
export function duplicateOps(man: PlayerManifest, sel: Sel, multi: number[], layers: string[] = []): Pasted | string {
  const c = copyOf(man, sel, multi, layers);
  if (typeof c === "string" || !c) return c || "Nada para duplicar.";
  if (c.kind === "shots") {
    const after = Math.max(...shotsOf(sel, multi, man.shots.length)) + 1;
    if (after >= man.shots.length) return "O vídeo termina junto com a narração: não cabe uma cópia depois da última cena. Duplique uma cena antes dela.";
    return pasteShots(man, c.items, after);
  }
  const body = man.body ?? man.duration;
  if (c.kind === "layers") { // the group again right after itself when it fits, else at the same time
    const Ls = layersOf(sel, layers).map((id) => man.layers?.find((x) => x.id === id)).filter((x): x is NonNullable<typeof x> => !!x);
    const a = Math.min(...Ls.map((L) => L.t0)); const b = Math.max(...Ls.map((L) => L.t1));
    return pasteLayers(man, c, b + c.d <= body + 1e-6 ? b : a);
  }
  const L = man.layers?.find((x) => x.id === (sel as { id: string }).id)!;
  return pasteLayer(man, c, L.t1 + c.d <= body + 1e-6 ? L.t1 : L.t0);
}
