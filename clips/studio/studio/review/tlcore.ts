/**
 * Timeline core (planning/TIMELINE-V2.md §3.1): the engine's structural edits applied to the player manifest in the
 * browser, the same way reel-engine does them, so the timeline and the player change the moment the mouse goes up.
 * The engine's manifest replaces this guess a few hundred ms later (exact in-points, gains, captions, look).
 *
 * Mirrors: edit.py (to_manual, move_cut, swap, set_audio, set_in, split, delete, set_transition, _fresh_shot),
 * edit_shot.py (trim_shot, move_shot, insert_shot incl. ripple), edit_motion.set_speed (length), resolve.py manual
 * cuts (shots back to back, frame-snapped, each its own length: the reel ends where the last one ends (Tiago 2026-12-05:
 * after the first auto-edit the person owns the length, nothing stretches to fill);
 * clip in-points floored to a frame and kept inside the clip) and its transition caps (even frame counts).
 * `apply` returns null when it can't predict the op honestly (transform, script, style…): the UI then waits for the
 * engine. A refusal the engine would make comes back as { refused: "<pt-BR message>" }.
 */
import type { CaptionChunk, ClipDuck, DuckShape, EditOp, GainKey, LookBox, OverlayClip, PlayerManifest, PlayerShot, Transition, VolPoint } from "../api";
import { gradeKey, hasCube, wantCube } from "./liveGrade.ts";
import { H, W } from "./frame.ts"; // the reel's frame (engine canvas.py), live
import { blockLocked, fxOp, setBlock } from "./tlFx.ts";
import { OV_LOCAL, overlayLocal, setAnimation, setBlend, setDuck, setFraming, setLookParams, setMix, setTextStyle, setTransform, updateTextLayer } from "./tlLocal.ts";

export const MIN_SHOT = 1.0;
type Src = PlayerManifest["sources"][string];
/** One draft shot (edit.py video[] item) + where it came from in the current manifest. */
type D = {
  src: string; kind: "clip" | "photo"; d: number; in?: number; rate: number; audio: string;
  tr?: { type: Transition["type"]; dur: number } | null;
  from: number | null; // index in the manifest's shots (null = new shot, or a shot resolve had dropped)
  hidden?: boolean; // past the narration end in the current manifest (resolve dropped it; we can't draw it)
  bite?: string; // it shows a soundbite (its clip-sound mode is the speaker's voice: the engine answers that one)
};
export type Result = PlayerManifest | { refused: string } | null;

const r4 = (x: number) => Math.round(x * 1e4) / 1e4;
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
export const isRefused = (r: Result): r is { refused: string } => !!r && "refused" in r;

class Refuse extends Error {}
const no = (msg: string): never => { throw new Refuse(msg); };

/** The draft's shot list as edit.to_manual / the engine's draft_d see it. */
function draftOf(m: PlayerManifest): D[] {
  const trs = new Map((m.transitions || []).map((x) => [x.shot, x]));
  const manual = m.cuts === "manual" && Array.isArray(m.draft_d) && m.draft_d.length >= m.shots.length;
  // edit.free_len: an older hand-cut draft is frozen on its first edit as the timeline shows it (the scenes resolve
  // kept, the last one as long as it plays), so nothing jumps; then the scenes set the length
  const freeze = manual && !m.free_len;
  const out: D[] = m.shots.map((s, k) => {
    const t = trs.get(k);
    const want = manual ? m.draft_tr?.[k] : undefined;
    return {
      src: s.src, kind: s.kind, d: manual && !(freeze && k === m.shots.length - 1) ? m.draft_d![k] : r4(s.t1 - s.t0), in: s.kind === "clip" ? s.in ?? 0 : undefined,
      rate: s.rate ?? 1, audio: s.audio, tr: t ? { type: t.type, dur: want ?? t.dur } : null, from: k, ...(s.bite ? { bite: s.bite } : {}),
    };
  });
  if (manual && !freeze) for (let k = m.shots.length; k < m.draft_d!.length; k++) {
    out.push({ src: "", kind: "photo", d: m.draft_d![k], rate: 1, audio: "mute", from: null, hidden: true });
  }
  return out;
}

const starts = (v: D[]) => { let t = 0; return v.map((x) => { const a = t; t += x.d; return a; }); };

function fresh(m: PlayerManifest, src: string, d: number): D {
  const it: Src | undefined = m.sources[src];
  if (!it) no("Mídia não encontrada no catálogo.");
  if (it!.kind === "photo") return { src, kind: "photo", d, rate: 1, audio: "mute", from: null };
  const scenes = [...(it!.scenes || [])].sort((a, b) => (b.t1 - b.t0) - (a.t1 - a.t0));
  const sc = scenes.find((s) => s.t1 - s.t0 >= d) ?? scenes[0];
  if (!sc) no("Este vídeo não tem cenas utilizáveis.");
  const dur = it!.dur ?? 0;
  if (d > dur - 0.05) no("Este vídeo é mais curto que a cena.");
  const peak = sc!.peak ?? (sc!.t0 + sc!.t1) / 2;
  const start = Math.max(0, Math.min(peak - d / 2, dur - d - 0.05));
  return { src, kind: "clip", d, in: r4(start), rate: 1, audio: it!.has_audio ? "under_vo" : "mute", from: null };
}

function roomEnd(m: PlayerManifest, v: D, extra: number) {
  if (v.kind === "photo") return extra;
  const dur = m.sources[v.src]?.dur ?? Infinity;
  return Math.max(0, Math.min(extra, (dur - 0.05 - (v.in ?? 0)) / v.rate - v.d));
}

/** Transitions removed by move_shot / insert_shot (edit_shot._drop_trans). */
function dropTr(v: D[], idx: number[]) {
  idx.forEach((i) => { if (v[i]) v[i].tr = null; });
  if (v[0]) v[0].tr = null;
}

function opOn(m: PlayerManifest, vid: D[], op: EditOp): void {
  const n = vid.length;
  const idx = (k: unknown, end = false) => {
    if (typeof k !== "number" || !Number.isInteger(k) || k < 0 || k >= n + (end ? 1 : 0)) no("Cena inválida.");
    return k as number;
  };
  switch (op.op) {
    case "move_cut": {
      const k = idx(op.k);
      if (k === 0) no("O início do vídeo não pode mudar.");
      const a = vid[k - 1];
      const b = vid[k];
      const old = starts(vid)[k];
      let delta = Math.max(-(a.d - MIN_SHOT), Math.min(b.d - MIN_SHOT, op.t - old));
      if (delta > 0) delta = roomEnd(m, a, delta);
      if (delta < 0 && b.kind === "clip") delta = Math.max(delta, -(b.in ?? 0) / b.rate);
      a.d = r4(a.d + delta);
      b.d = r4(b.d - delta);
      if (b.kind === "clip") b.in = r4((b.in ?? 0) + delta * b.rate);
      return;
    }
    case "swap": {
      const k = idx(op.k);
      const f = fresh(m, op.src, vid[k].d);
      vid[k] = { ...f, d: vid[k].d, tr: vid[k].tr };
      return;
    }
    case "set_audio": {
      const k = idx(op.k);
      if (vid[k].kind === "photo" && op.mode !== "mute") no("Foto não tem som.");
      if (!vid[k].bite) vid[k].audio = op.mode; // a soundbite's picture: the mode is the speaker's voice (the engine answers it)
      return;
    }
    case "set_in": {
      const k = idx(op.k);
      const v = vid[k];
      if (v.kind === "photo") no("Foto não tem trecho.");
      const dur = m.sources[v.src]?.dur ?? 0;
      v.in = r4(Math.max(0, Math.min(op.in, dur - 0.05 - v.d * v.rate)));
      v.from = v.from; // same shot, new window
      return;
    }
    case "split": {
      const st = starts(vid);
      const k = vid.findIndex((v, i) => st[i] + MIN_SHOT <= op.t && op.t <= st[i] + v.d - MIN_SHOT);
      if (k < 0) no("Coloque o cursor dentro de uma cena (a pelo menos 1 s das bordas).");
      const v = vid[k];
      const cut = op.t - st[k];
      const first: D = { ...v, d: r4(cut) };
      const second: D = { ...v, d: r4(v.d - cut), tr: null };
      if (v.kind === "clip") second.in = r4((v.in ?? 0) + cut * v.rate);
      vid.splice(k, 1, first, second);
      return;
    }
    case "delete": {
      const k = idx(op.k);
      if (n === 1) no("O vídeo precisa de pelo menos uma cena.");
      const gone = vid.splice(k, 1)[0];
      const dd = gone.d;
      if (k > 0 && roomEnd(m, vid[k - 1], dd) >= dd - 1e-3) vid[k - 1].d = r4(vid[k - 1].d + dd);
      else {
        const j = k < vid.length ? k : k - 1;
        vid[j].d = r4(vid[j].d + dd);
        if (j === k && vid[j].kind === "clip") vid[j].in = r4(Math.max(0, (vid[j].in ?? 0) - dd * vid[j].rate));
      }
      if (k === 0 && vid.length) vid[0].tr = null;
      return;
    }
    case "delete_shot": { // edit_shot.delete_shot: the later scenes close the gap, the last one follows the narration
      const k = idx(op.k);
      if (n === 1) no("O vídeo precisa de pelo menos uma cena.");
      vid.splice(k, 1);
      dropTr(vid, [k]);
      return;
    }
    case "set_transition": {
      const k = idx(op.k);
      if (k === 0) no("Não há corte antes da primeira cena.");
      vid[k].tr = op.type ? { type: op.type, dur: Math.max(0.1, Math.min(2, op.dur || 0.5)) } : null;
      return;
    }
    case "trim_shot": {
      const k = idx(op.k);
      const v = vid[k];
      if (v.kind === "photo") {
        if (op.d == null) no("Foto não tem trecho: arraste os cortes para mudar a duração.");
        if (op.d! < MIN_SHOT - 1e-6) no("A cena precisa ter pelo menos 1 s.");
        v.d = r4(Math.min(op.d!, 600));
        return;
      }
      if (op.in == null || op.out == null) no("Informe o início e o fim do trecho.");
      const end = (m.sources[v.src]?.dur ?? 0) - 0.05;
      const a = clamp(op.in!, 0, end);
      const b = clamp(op.out!, 0, end);
      if ((b - a) / v.rate < MIN_SHOT - 1e-6) no("O trecho precisa ter pelo menos 1 s dentro do vídeo.");
      v.in = r4(a);
      v.d = r4((b - a) / v.rate);
      return;
    }
    case "move_shot": {
      const k = idx(op.k);
      const to = idx(op.to);
      if (k === to) return;
      const follower = vid[k + 1];
      const [s] = vid.splice(k, 1);
      vid.splice(to, 0, s);
      dropTr(vid, [to, to + 1, follower ? vid.indexOf(follower) : -1]);
      return;
    }
    case "insert_shot": {
      const at = idx(op.at, true);
      const dur = r4(op.d ?? 3);
      if (dur < MIN_SHOT) no("A cena precisa ter pelo menos 1 s.");
      const f = { ...fresh(m, op.src, dur), d: dur };
      if (op.ripple) {
        vid.splice(at, 0, f);
        dropTr(vid, [at, at + 1]);
        return;
      }
      if (at > 0 && vid[at - 1].d - dur >= MIN_SHOT) vid[at - 1].d = r4(vid[at - 1].d - dur);
      else if (at < vid.length && vid[at].d - dur >= MIN_SHOT) {
        vid[at].d = r4(vid[at].d - dur);
        if (vid[at].kind === "clip") vid[at].in = r4((vid[at].in ?? 0) + dur * vid[at].rate);
      } else no("Não há espaço para a nova cena aqui: use uma duração menor ou encurte uma vizinha.");
      vid.splice(at, 0, f);
      dropTr(vid, [at + 1]);
      return;
    }
    case "set_speed": {
      const k = idx(op.k);
      const v = vid[k];
      if (v.kind === "photo") no("Foto não tem velocidade: arraste os cortes para mudar a duração.");
      const sh = v.from != null ? m.shots[v.from] : null; // resolve marks a shot under a soundbite (edl `bite`)
      if (sh && (m.bites || []).some((b) => b.src === sh.src && b.t0 < sh.t1 && sh.t0 < b.t1)) {
        no("Esta cena acompanha uma fala em destaque: a velocidade dela não muda.");
      }
      if (!(op.rate >= 0.5 && op.rate <= 2)) no("Velocidade fora do limite (0,5x a 2x).");
      const r = Math.round(op.rate * 1000) / 1000;
      const span = Math.min(v.d * v.rate, (m.sources[v.src]?.dur ?? 0) - 0.05 - (v.in ?? 0));
      const nd = r4(span / r);
      if (nd < MIN_SHOT - 1e-6) no("Nessa velocidade a cena ficaria com menos de 1 s: escolha um trecho maior antes.");
      v.rate = r;
      v.d = nd;
      return;
    }
    default:
      throw new Error("unpredictable");
  }
}

/** resolve.py, manual cuts: the draft laid out on the timeline (+ transitions), as a new manifest. Every shot keeps its own
 *  length and the reel ends with the last one (free length: a delete or trim shortens it, an extend or insert lengthens
 *  it; nothing is stretched or dropped to keep the narration's length). */
function layout(m: PlayerManifest, vid: D[]): PlayerManifest {
  const fps = m.fps || 30;
  const snap = (t: number) => Math.round(Math.round(t * fps) / fps * 1e4) / 1e4;
  const keep = vid.slice();
  if (keep.some((v) => v.hidden)) throw new Error("unpredictable"); // a dropped shot comes back: only the engine knows it
  const kbDefault = m.shots.find((s) => s.kb)?.kb ?? { from: [1, 0.5, 0.5] as [number, number, number], to: [1.12, 0.5, 0.5] as [number, number, number] };
  const shots: PlayerShot[] = [];
  const map: (number | null)[] = [];
  const shift: number[] = [];
  let t = 0;
  keep.forEach((v) => {
    const t1 = snap(t + v.d);
    const old = v.from != null ? m.shots[v.from] : null;
    const base: PlayerShot = old && old.src === v.src ? { ...old } : { t0: 0, t1: 0, src: v.src, kind: v.kind, audio: v.audio, keys: [] };
    base.t0 = snap(t);
    base.t1 = snap(t + (t1 - t));
    base.audio = v.audio;
    if (v.rate !== 1) base.rate = v.rate; else delete base.rate;
    if (v.kind === "clip") {
      const dur = m.sources[v.src]?.dur ?? 0;
      if ((t1 - t) * v.rate > dur - 1 / fps) throw new Refuse("Uma cena ficou mais longa que o próprio vídeo.");
      const lastFrame = Math.floor(dur * fps) / fps;
      const span = snap(t1 - t) * v.rate;
      const i = Math.max(0, Math.floor(Math.min(v.in ?? 0, lastFrame - span) * fps + 0.002) / fps); // resolve.py: 4-decimal in-points
      base.in = i;
      base.out = snap(i + span);
      if (base.cx == null) base.cx = 0.5;
      delete base.kb;
    } else {
      base.kb = base.kb ?? kbDefault;
      delete base.in; delete base.out;
    }
    // where the source moved on the timeline (gain keys, motion keys and face boxes ride with it)
    const off = (s: PlayerShot) => s.t0 - (s.kind === "clip" ? (s.in ?? 0) / (s.rate ?? 1) : 0);
    const dt = old && old.src === v.src ? off(base) - off(old) : 0;
    if (old && old.src === v.src && Math.abs(dt) > 1e-6) {
      base.keys = old.keys.map(([a, b]) => [a + dt, b] as typeof old.keys[number]);
      if (old.mo) base.mo = old.mo.map((x) => [x[0] + dt, ...x.slice(1)] as typeof x);
    }
    map.push(old && old.src === v.src ? v.from : null);
    shift.push(dt);
    shots.push(base);
    t = t1;
  });
  const transitions: Transition[] = [];
  keep.forEach((v, k) => {
    if (!v.tr || k === 0) return;
    const a = shots[k - 1];
    const b = shots[k];
    const room = Math.min(a.t1 - a.t0, b.t1 - b.t0) - 2 / fps;
    const frames = Math.max(2, Math.min(v.tr.dur || 0.5, room, 2) * fps);
    transitions.push({ shot: k, at: b.t0, type: v.tr.type, dur: Math.round((2 * Math.floor(frames / 2)) / fps * 1e4) / 1e4 });
  });
  const tailEnd = Math.max(0, m.duration - (m.body ?? m.duration)); // the end card after the body keeps its length
  const out: PlayerManifest = {
    ...m, shots, transitions, cuts: "manual", draft_d: vid.map((v) => v.d), draft_tr: vid.map((v) => v.tr?.dur ?? null),
    body: snap(t), duration: snap(t + tailEnd), free_len: true,
  };
  // per-shot side tables keyed by shot index: hidden faces (absolute times) and hand mix ("shot:<k>")
  const back = new Map<number, number>();
  map.forEach((o, j) => { if (o != null && !back.has(o)) back.set(o, j); });
  if (m.censor) {
    out.censor = {
      ...m.censor,
      shots: m.censor.shots.filter((s) => back.has(s.k)).map((s) => {
        const j = back.get(s.k)!;
        const dt = shift[j];
        return {
          k: j, map: s.map.map((x) => [x[0] + dt, x[1], x[2], x[3], x[4]] as typeof x),
          boxes: s.boxes.map((b) => ({ ...b, keys: b.keys.map((x) => [x[0] + dt, x[1], x[2], x[3], x[4]] as typeof x) })),
        };
      }),
    };
  }
  if (m.mix) {
    const mix: NonNullable<PlayerManifest["mix"]> = {};
    Object.entries(m.mix).forEach(([key, v]) => {
      const mm = key.match(/^shot:(\d+)$/);
      if (!mm) mix[key] = v;
      else if (back.has(+mm[1])) mix[`shot:${back.get(+mm[1])}`] = v;
    });
    out.mix = mix;
  }
  return out;
}

const SHOT_OPS = new Set(["move_cut", "swap", "set_audio", "set_in", "split", "delete", "delete_shot", "set_transition", "trim_shot",
  "move_shot", "insert_shot", "set_speed"]);
const TRACK_OF: Record<string, string> = {
  move_cut: "video", swap: "video", set_audio: "video", set_in: "video", split: "video", delete: "video", delete_shot: "video",
  set_transition: "video", trim_shot: "video", move_shot: "video", insert_shot: "video", set_speed: "video",
};
const TRACK_PT: Record<string, string> = { video: "Vídeo", text: "Texto / Legendas", elements: "Elementos", color: "Ajuste de cor", narration: "Narração", music: "Música", overlay: "Sobreposição", fx: "Efeitos" };
/** The track an op edits (for its lock): shot ops -> Vídeo, colour -> Ajuste de cor, a layer -> its own track. */
function trackOfOp(m: PlayerManifest, op: EditOp): string | undefined {
  if (TRACK_OF[op.op]) return TRACK_OF[op.op];
  if (op.op === "set_color") return "color";
  if (op.op === "add_fx" || op.op === "update_fx" || op.op === "delete_fx" || op.op === "dup_fx") return "fx";
  if (op.op === "add_text") return "text";
  if (op.op === "add_element") return "elements";
  if (op.op === "set_caption_time" || op.op === "set_caption_text") return "text";
  if (["add_overlay", "update_overlay", "delete_overlay", "split_overlay", "dup_overlay", "overlay_to_main", "separate_broll"].includes(op.op)) return "overlay";
  if (op.op === "place_vo" || op.op === "split_vo" || op.op === "delete_vo" || op.op === "reset_vo") return "narration";
  if (op.op === "place_music" || op.op === "split_music" || op.op === "dup_music" || op.op === "delete_music") return "music";
  if (op.op === "add_music" || op.op === "set_music_kf" || op.op === "set_duck" || op.op === "place_sfx" || op.op === "delete_sfx" || op.op === "reset_sfx") return "music";
  if ((op.op === "set_volume" || op.op === "set_fade") && (op.target === "music" || op.target.startsWith("music:") || op.target.startsWith("sfx:"))) return "music";
  if (op.op === "update_layer" || op.op === "delete_layer") {
    const L = (m.layers || []).find((x) => x.id === op.id);
    return L ? (L.kind === "text" ? "text" : "elements") : undefined;
  }
  return undefined;
}
const GRADE_F = ["exposure", "contrast", "saturation", "temperature", "lut", "lut_strength"] as const;
/** A layer added here before the engine names it: the queue swaps this id for the engine's (editQueue.ts). */
export const TEMP_ID = "_new";
let tempN = 0;

/** add_text / add_element, ahead of the engine: the clip on its track at once. Nothing is drawn on the Prévia until the
 *  engine's answer (a text without chunks; an element without a file unless the same graphic is already in the reel). */
function addLayer(m: PlayerManifest, op: Extract<EditOp, { op: "add_text" | "add_element" }>): PlayerManifest {
  const L = m.layers || [];
  const body = m.body ?? m.duration;
  const fps = m.fps || 30;
  const fr = (x: number) => r4(Math.round(x * fps) / fps); // the engine puts layers on frames
  // edit_text._times / _text_in: the engine refuses a layer outside the video, shorter than 0.3 s (text) / 1 s
  // (element) or an empty text; a guess that clamps would show a layer the engine then takes back
  const min = op.op === "add_text" ? 0.3 : 1;
  const t0 = fr(op.t0);
  const t1raw = fr(op.t1);
  if (!(t0 >= 0 && t1raw <= body + 1e-3 && t1raw - t0 >= min - 1e-6)) {
    no(`Tempo inválido: a camada fica dentro do vídeo (0 a ${body.toFixed(1)} s) e dura pelo menos ${min} s.`);
  }
  if (op.op === "add_text") {
    const tx = String(op.text ?? "").replace(/\r/g, "").trim();
    if (!tx) no("O texto está vazio.");
    if (tx.length > 300 || tx.split("\n").length > 6) no("Texto longo demais (até 300 caracteres e 6 linhas).");
  }
  const t1 = Math.min(t1raw, r4(body));
  const z = Math.max(299, ...L.map((x) => x.z)) + 1;
  const id = `${TEMP_ID}${++tempN}`;
  if (op.op === "add_text") {
    const like = L.find((x) => x.kind === "text");
    // where the engine will draw it (its default: centred, 30 % down), so the box shown on the Prévia until the
    // engine answers is at the text's own place and not on the captions (a grab there used to move the captions)
    const cap = { ...(like?.kind === "text" ? like.cap : m.captions), chunks: [], x: Math.round(clamp(op.x ?? 0.5, 0, 1) * W), y: Math.round(clamp(op.y ?? 0.3, 0, 1) * H),
      ...(typeof op.size === "number" && op.size > 0 ? { em: op.size } : {}) };
    const text = String(op.text ?? "").replace(/\r/g, "").trim(); // the engine stores it trimmed (edit_text.add_text)
    return { ...m, layers: [...L, { id, kind: "text", t0, t1, z, text, cap }] };
  }
  const same = L.find((x) => x.kind === "element" && x.asset === op.asset);
  const el = same?.kind === "element" ? same : null;
  return { ...m, layers: [...L, { id, kind: "element", t0, t1, z, asset: op.asset, label: el?.label ?? null, placed: "auto",
    file: el?.file ?? "", x: el?.x ?? 0, y: el?.y ?? 0, scale: op.scale ?? el?.scale ?? 1, bbox: el?.bbox ?? null }] };
}

/** The logo's pieces are blocks of their own: "watermark" = the first, "watermark~N" = piece N (index in look.watermark.segs). */
export const wmSeg = (id: string): number | null => (id === "watermark" ? 0 : /^watermark~\d+$/.test(id) ? Number(id.slice(10)) : null);
export const wmId = (i: number) => (i <= 0 ? "watermark" : `watermark~${i}`);

/** The logo's pieces after an edit, as the engine's look_box.clean_spans + look_place.place leave them: sorted, inside the
 *  reel, none under MIN_WM, true overlaps merged (touching pieces stay apart), on frames; the last one that reaches the
 *  reel's end ends exactly there (the engine stores it as "follows the end"). */
function wmClean(segs: [number, number, number][], body: number, fps: number): [number, number, number][] {
  const snap = (t: number) => Math.round(Math.round(t * fps) / fps * 1e4) / 1e4;
  const out: [number, number, number][] = [];
  for (const [a0, z0, y] of [...segs].sort((p, q) => p[0] - q[0])) {
    let a = clamp(a0, 0, body);
    let z = clamp(z0, 0, body);
    if (z - a < MIN_WM - 1e-6) continue;
    const prev = out[out.length - 1];
    if (prev && a < prev[1] - 1e-3) { z = Math.max(z, prev[1]); a = out.pop()![0]; }
    out.push([snap(a), z >= body - 1e-3 ? r4(body) : snap(z), y]);
  }
  return out;
}

/** split_watermark / set_watermark_span / delete_watermark_span (engine look_box.py): the logo in pieces. */
function wmPieces(m: PlayerManifest, op: Extract<EditOp, { op: "split_watermark" | "set_watermark_span" | "delete_watermark_span" }>): Result {
  const lk = m.look;
  const wm = lk?.watermark;
  if (!lk || !wm) return { refused: "Esta versão não tem marca d'água." };
  const body = m.body ?? m.duration;
  const fps = m.fps || 30;
  const snap = (t: number) => Math.round(Math.round(t * fps) / fps * 1e4) / 1e4;
  let segs = wmClean(wm.segs, body, fps);
  let note = null as string | null;
  if (op.op === "split_watermark") {
    const t = snap(op.t);
    const i = segs.findIndex(([a, z]) => a + MIN_WM - 1e-6 <= t && t <= z - MIN_WM + 1e-6);
    if (i < 0) return { refused: "Coloque o cursor dentro do logo (a pelo menos 0,5 s das bordas) para dividir." };
    segs.splice(i, 1, [segs[i][0], t, segs[i][2]], [t, segs[i][1], segs[i][2]]);
    note = "Logo dividido.";
  } else {
    const i = Number(op.i);
    if (!Number.isInteger(i) || i < 0 || i >= segs.length) return { refused: "Pedaço do logo não encontrado nesta versão." };
    if (op.op === "delete_watermark_span") {
      if (segs.length < 2) return { refused: "Este é o único pedaço do logo. Para tirar o logo, desligue-o em Gráficos." };
      segs.splice(i, 1);
    } else {
      const a = op.t0 ?? segs[i][0];
      const z = op.t1 ?? segs[i][1];
      if (a < -1e-6 || z > body + 1e-3 || z - a < MIN_WM - 1e-6) return { refused: `Tempo inválido: o logo fica dentro do vídeo (0 a ${body.toFixed(1)} s) e cada pedaço dura pelo menos 0,5 s.` };
      segs[i] = [a, z, segs[i][2]];
      segs = wmClean(segs, body, fps);
    }
  }
  void note;
  const cur = lk.boxes?.watermark || { dx: 0, dy: 0, scale: 1 };
  const { dt: _a, dl: _b, ...bare } = wm;
  const spans = segs.map(([a, z]) => [a, z >= body - 1e-3 ? null : z] as [number, number | null]);
  const { dt: _c, dl: _d, ...box } = cur;
  return { ...m, look: { ...lk, watermark: { ...bare, segs }, boxes: { ...(lk.boxes || {}), watermark: { ...box, spans } } } };
}

/** split_layer (engine edit_text.split_layer): a text / element layer cut in two at t; the copy follows it. */
function splitLayer(m: PlayerManifest, op: Extract<EditOp, { op: "split_layer" }>): Result {
  const L = (m.layers || []).find((x) => x.id === op.id);
  if (!L) return { refused: "Camada não encontrada." };
  const fps = m.fps || 30;
  const t = r4(Math.round(op.t * fps) / fps);
  const min = L.kind === "text" ? 0.3 : 1;
  if (!(L.t0 + min - 1e-6 <= t && t <= L.t1 - min + 1e-6)) return { refused: `Coloque o cursor dentro desta camada (a pelo menos ${String(min).replace(".", ",")} s das bordas) para dividir.` };
  const copy = { ...L, id: `${TEMP_ID}${++tempN}`, t0: t } as typeof L;
  return { ...m, layers: (m.layers || []).flatMap((x) => (x.id === L.id ? [{ ...x, t1: t } as typeof L, copy] : [x])) };
}

export const MIN_GFX = 1.0; // s: the shortest a card / graphic may be trimmed to (engine look_place.MIN_GFX)
export const MIN_WM = 0.5; // s: the shortest the logo may be trimmed to (engine look_place.MIN_WM)
/** set_graphic_box, the engine's look_box.apply: the piece scales about its automatic centre c0, then moves by d.
 *  dt / dl (look_box + look_place `shifts` / `stretch`): the piece starts later and is longer than the look made it. */
function graphicBox(m: PlayerManifest, op: Extract<EditOp, { op: "set_graphic_box" }>): Result {
  const lk = m.look;
  if (!lk) return null;
  const cur = lk.boxes?.[op.id] || { dx: 0, dy: 0, scale: 1 };
  const isWm = op.id === "watermark";
  const g0 = lk.graphics.find((x) => x.id === op.id);
  const wm = lk.watermark;
  if (isWm && wm && cur.spans && (op.dt != null || op.dl != null)) { // the logo in pieces: "automatic time" puts the one piece back
    if (op.dt || op.dl) return { refused: "O logo está dividido em pedaços: arraste ou apare cada pedaço." };
    const body = m.body ?? m.duration;
    const { dt: _x, dl: _y, ...rest } = wm;
    const { spans: _sp, dt: _dt, dl: _dl, ...box } = cur;
    const boxes = { ...(lk.boxes || {}) };
    if (box.dx || box.dy || box.scale !== 1) boxes.watermark = box; else delete boxes.watermark;
    return { ...m, look: { ...lk, boxes, watermark: { ...rest, segs: [[r4(3 / (m.fps || 30)), r4(body), wm.segs[0][2]]] } } };
  }
  // the time shift and the length change: kept through a reset, stored clamped to what fits the reel
  let dt = cur.dt ?? 0;
  let dl = cur.dl ?? 0;
  let look = lk;
  const timed = op.dt != null || op.dl != null;
  if (timed && (op.dt || op.dl || g0 || isWm)) {
    if (isWm ? !wm?.segs.length : !g0 || g0.kind === "transition") {
      if (op.dt || op.dl) return { refused: isWm ? "Esta versão não tem marca d'água." : "Esta peça não muda de tempo: a transição fica no corte dela." };
    } else {
      const fps = m.fps || 30;
      const snap = (t: number) => Math.round(Math.round(t * fps) / fps * 1e4) / 1e4;
      const r3 = (x: number) => Math.round(x * 1000) / 1000;
      const body = m.body ?? m.duration;
      const [p0, p1, pdt, pdl, mn] = isWm ? [wm!.segs[0][0], wm!.segs[wm!.segs.length - 1][1], wm!.dt, wm!.dl, MIN_WM] : [g0!.t0, g0!.t1, g0!.dt, g0!.dl, MIN_GFX];
      const base = p0 - (pdt ?? 0); // where and how long the look made it
      const ln0 = p1 - p0 - (pdl ?? 0);
      dl = r3(clamp(clamp(op.dl ?? dl, -600, 600), mn - ln0, Math.max(mn - ln0, body - ln0)));
      dt = r3(clamp(clamp(op.dt ?? dt, -600, 600), -base, Math.max(-base, body - (ln0 + dl) - base)));
      if (isWm) {
        const ln = Math.min(Math.max(ln0 + dl, MIN_WM), body);
        const a = snap(clamp(base + dt, 0, Math.max(0, body - ln)));
        const z = snap(Math.min(body, a + ln));
        const { dt: _a, dl: _b, ...bare } = wm!;
        const eff = { dt: Math.round((a - base) * 1e4) / 1e4, dl: Math.round((z - a - ln0) * 1e4) / 1e4 };
        look = { ...lk, watermark: { ...bare, segs: [[a, z, wm!.segs[0][2]]], ...(dt || dl ? { ...(eff.dt ? { dt: eff.dt } : {}), ...(eff.dl ? { dl: eff.dl } : {}) } : {}) } };
      } else {
        const len = dl ? snap(Math.min(Math.max(ln0 + dl, MIN_GFX), body)) : ln0;
        const t0 = snap(clamp(base + dt, 0, Math.max(0, body - len)));
        const eff = Math.round((t0 - base) * 1e4) / 1e4;
        const effL = Math.abs(len - ln0) > 1e-6 ? Math.round((len - ln0) * 1e4) / 1e4 : 0;
        look = { ...lk,
          graphics: lk.graphics.map((x) => (x.id === op.id ? { ...x, t0, t1: snap(t0 + len), dt: eff || undefined, dl: effL || undefined } : x)),
          sfx: lk.sfx.map((x) => (x.for === op.id && !x.hand ? { ...x, t: t0, t1: x.t1 == null ? x.t1 : snap(Math.min(body, t0 + (x.t1 - x.t))) } : x)) };
      }
    }
  }
  const nx: LookBox = { ...(op.reset ? { dx: 0, dy: 0, scale: 1 }
    : { dx: clamp(op.dx ?? cur.dx, -1920, 1920), dy: clamp(op.dy ?? cur.dy, -1920, 1920), scale: clamp(op.scale ?? cur.scale, 0.3, 3) }), ...(dt ? { dt } : {}), ...(dl ? { dl } : {}), ...(isWm && cur.spans ? { spans: cur.spans } : {}) };
  const boxes = { ...(lk.boxes || {}) };
  if (op.reset && !dt && !dl && !nx.spans) delete boxes[op.id]; else boxes[op.id] = nx;
  if (look !== lk && op.dx == null && op.dy == null && op.scale == null && !op.reset) return { ...m, look: { ...look, boxes } };
  if (look !== lk) return graphicBox({ ...m, look: { ...look, boxes: { ...(lk.boxes || {}), [op.id]: { ...cur, dt: dt || undefined, dl: dl || undefined } } } }, { ...op, dt: undefined, dl: undefined });
  if (op.id === "watermark") {
    const wm = lk.watermark;
    if (!wm) return { refused: "Esta versão não tem marca d'água." };
    const w0 = wm.w / cur.scale, h0 = wm.h / cur.scale, x0 = wm.x - cur.dx;
    const w = Math.max(2, Math.round(w0 * nx.scale)), h = Math.max(2, Math.round(h0 * nx.scale));
    const segs = wm.segs.map(([a, z, y]) => [a, z, Math.round(y - cur.dy + (wm.h - h0) / 2 + nx.dy - (h - h0) / 2)] as [number, number, number]);
    return { ...m, look: { ...lk, boxes, watermark: { ...wm, w, h, x: Math.round(x0 + nx.dx), segs } } };
  }
  const g = lk.graphics.find((x) => x.id === op.id);
  if (!g?.bbox) return null;
  const [x0, y0, x1, y1] = g.bbox;
  const c0x = (x0 + x1) / 2 - cur.dx, c0y = (y0 + y1) / 2 - cur.dy;
  const k = nx.scale / cur.scale;
  const mv = (x: number, y: number): [number, number] => [c0x + nx.dx + (x - c0x - cur.dx) * k, c0y + nx.dy + (y - c0y - cur.dy) * k];
  const a = mv(x0, y0), b = mv(x1, y1);
  const n = op.reset || (nx.dx === 0 && nx.dy === 0 && nx.scale === 1)
    ? { ...g, ox: undefined, oy: undefined, scale: undefined }
    : { ...g, scale: nx.scale, ox: c0x + nx.dx - nx.scale * c0x, oy: c0y + nx.dy - nx.scale * c0y };
  return { ...m, look: { ...lk, boxes, graphics: lk.graphics.map((x) => (x.id === op.id ? { ...n, bbox: [a[0], a[1], b[0], b[1]] } : x)) } };
}

// ---------------------------------------------------------------- timeline blocks (engine edit_blocks.py)
// Caption blocks, narration blocks and music blocks move and trim. The same rules as the engine: one voice at a time
// (narration blocks and soundbites keep their order and never overlap), one music at a time, the reel ends with the
// narration (its last block's end + the tail), captions go with the narration block that plays their words unless
// they have their own time. Everything on frames.
export const MIN_CAP = 0.3;
export const MIN_VO = 0.3;
export const MIN_MUS = 0.5;
const CAP_TAIL = 0.6; // a caption may stay this long after its last word (engine captions.chunk_line)
type Vo = PlayerManifest["vo"][number];
type Mus = PlayerManifest["music"][number];
export type VoPart = { t0: number; t1: number; in: number; out: number };
const fpsOf = (m: PlayerManifest) => m.fps || 30;
const snapF = (m: PlayerManifest) => { const f = fpsOf(m); return (t: number) => r4(Math.round(t * f) / f); };
/** A narration line's wav length. */
export const voDur = (v: Vo) => v.dur ?? r4((v.nat ?? [v.t0, v.t1])[1] - (v.nat ?? [v.t0, v.t1])[0]);
/** A narration line's blocks (one whole block when it was never placed by hand; none when it is off the timeline). */
export const voParts = (v: Vo): VoPart[] => (v.off ? [] : v.parts?.length ? v.parts : [{ t0: v.t0, t1: v.t1, in: 0, out: voDur(v) }]);
export const VO_OFF = "Esta fala está fora do vídeo. Traga-a de volta antes (botão direito na trilha Narração).";

// ---------------------------------------------------------------- sub-rows of the Texto / Elementos tracks (engine edit_blocks.pack)
export const MAX_ROWS = 8;
export type RowItem = { id: string; t0: number; t1: number; lane?: number | null };
const laneIn = (it: RowItem) => (typeof it.lane === "number" && Number.isInteger(it.lane) && it.lane >= 0 ? it.lane : null);
/** The row of every block of one track: a block with a `lane` (put there by hand) takes that row, or the next one below
 *  that is free at its time; the others then take the first row free at their time, in time order. Rows left empty
 *  close up. first = the block that wins a row two hand-placed blocks want (the one being dropped). */
export function packRows(items: RowItem[], first?: string): Map<string, number> {
  const rows: [number, number][][] = [];
  const out = new Map<string, number>();
  const put = (it: RowItem, r0: number) => {
    let r = r0;
    while (r < rows.length && rows[r].some(([a, b]) => a < it.t1 - 1e-6 && it.t0 < b - 1e-6)) r++;
    while (rows.length <= r) rows.push([]);
    rows[r].push([it.t0, it.t1]);
    out.set(it.id, r);
  };
  const all = items.map((x, i) => ({ x, i }));
  all.filter((z) => laneIn(z.x) != null)
    .sort((p, q) => laneIn(p.x)! - laneIn(q.x)! || Number(p.x.id !== first) - Number(q.x.id !== first) || p.x.t0 - q.x.t0 || p.i - q.i)
    .forEach((z) => put(z.x, Math.min(laneIn(z.x)!, MAX_ROWS - 1)));
  all.filter((z) => laneIn(z.x) == null).sort((p, q) => p.x.t0 - q.x.t0 || p.i - q.i).forEach((z) => put(z.x, 0));
  const used = new Map([...new Set(out.values())].sort((a, b) => a - b).map((r, n) => [r, n]));
  out.forEach((r, k) => out.set(k, used.get(r)!));
  return out;
}
/** Block `id` dropped on row `lane` (one past the last = a new row): the row of every block whose row is now its own
 *  (`id` and the ones already placed by hand, at the rows they show on). Engine edit_blocks.move_row. */
export function moveRow(items: RowItem[], id: string, lane: number): Map<string, number> | { refused: string } {
  if (!Number.isInteger(lane) || lane < 0) return { refused: "Linha inválida." };
  const rows = packRows(items);
  if (!rows.has(id)) return { refused: "Bloco não encontrado." };
  const n = Math.max(...rows.values()) + 1;
  if (lane > Math.min(n, MAX_ROWS - 1)) return { refused: `Linha inválida (até ${MAX_ROWS} linhas nesta trilha).` };
  const hand = items.filter((x) => x.lane != null && x.id !== id).map((x) => ({ ...x, lane: rows.get(x.id)! }));
  const rest = items.filter((x) => x.lane == null && x.id !== id).map((x) => ({ ...x, lane: null }));
  const me = { ...items.find((x) => x.id === id)!, lane };
  const after = packRows([...hand, ...rest, me], id);
  return new Map([...hand, me].map((x) => [x.id, after.get(x.id)!]));
}

/** Two captions on screen at once: the one moved by hand sits one line above the other (engine edit_blocks.
 *  stack_captions), redone from where each caption sits by itself (`yb`, else `y`) and its block's top and bottom (`bb`). */
function restack(chunks: CaptionChunk[]): CaptionChunk[] {
  if (!chunks.some((c) => c.bb)) return chunks; // a manifest from before the engine sent the boxes
  const shift = (c: CaptionChunk, dy: number): CaptionChunk => (!dy ? c : { ...c, y: (c.y ?? 0) + dy, bb: c.bb ? [c.bb[0] + dy, c.bb[1] + dy] : c.bb,
    box: c.box ? [c.box[0], Math.round((c.box[1] + dy) * 10) / 10, c.box[2], Math.round((c.box[3] + dy) * 10) / 10] : c.box });
  const base = chunks.map((c) => { if (c.yb == null) return c; const { yb, ...b } = c; return shift(b, yb - (c.y ?? yb)); });
  const order = base.map((c, i) => ({ c, i })).sort((p, q) => Number(!!p.c.hand) - Number(!!q.c.hand) || p.c.t0 - q.c.t0 || p.i - q.i);
  const done: CaptionChunk[] = [];
  const out = base.slice();
  for (const { c: c0, i } of order) {
    let c = c0;
    const hits = done.filter((o) => o.t0 < c.t1 - 1e-6 && c.t0 < o.t1 - 1e-6);
    if (hits.length && !c.fy && c.bb && c.y != null) {
      const h = c.bb[1] - c.bb[0];
      let y = (c.bb[0] + c.bb[1]) / 2;
      const boxes = hits.flatMap((o) => (o.bb ? [o.bb] : []));
      for (let n = 0; n < 4; n++) {
        const clash = boxes.filter((b) => b[0] < y + h / 2 + 8 && y - h / 2 - 8 < b[1]);
        if (!clash.length) break;
        y = Math.min(...clash.map((b) => b[0])) - 10 - h / 2;
      }
      if (y - h / 2 >= 0.1 * H) {
        const ny = Math.round((Math.round((y / H) * 1e4) / 1e4) * H);
        c = { ...shift(c, ny - c.y), yb: c.y };
      }
    }
    done.push(c);
    out[i] = c;
  }
  return out;
}
/** Every block of the spine in time order: narration blocks and soundbites. */
export function spineBlocks(m: PlayerManifest): { id: string; part: number; t0: number; t1: number; bite: boolean }[] {
  return [
    ...m.vo.flatMap((v) => voParts(v).map((p, k) => ({ id: v.id, part: k, t0: p.t0, t1: p.t1, bite: false }))),
    ...(m.bites || []).map((b) => ({ id: b.id, part: 0, t0: b.t0, t1: b.t1, bite: true })),
  ].sort((a, b) => a.t0 - b.t0 || a.t1 - b.t1);
}
/** How late the reel's body can end: the last scene stretches to follow the narration, a clip only as long as its video. */
export function bodyMax(m: PlayerManifest): number {
  const s = m.shots[m.shots.length - 1];
  if (!s) return m.body ?? m.duration;
  if (s.kind !== "clip") return s.t0 + 600;
  return r4(s.t0 + ((m.sources[s.src]?.dur ?? 0) - 2 / fpsOf(m)) / (s.rate ?? 1));
}
/** The tail the engine leaves after the last narration block (style vo.tail_s), read off the manifest. */
const tailOf = (m: PlayerManifest) => Math.max(0, (m.body ?? m.duration) - Math.max(0, ...spineBlocks(m).map((b) => b.t1)));
/** Where narration block `part` of line `id` may sit: after the block before it, before the block after it (the last
 *  block: until the last scene runs out of video). */
export function voRoom(m: PlayerManifest, id: string, part: number): { lo: number; hi: number } {
  const seq = spineBlocks(m);
  const i = seq.findIndex((b) => !b.bite && b.id === id && b.part === part);
  if (i < 0) return { lo: 0, hi: 0 };
  // narration may overlap other lines and soundbites (Phill 2026-11-25): only the reel's start and the last scene's video stop it
  return { lo: 0, hi: Math.max(seq[i].t1, Math.max(...seq.map((b) => b.t1)), r4(bodyMax(m) - tailOf(m))) };
}
/** The block that plays source seconds a..b of its line (most overlap), else null. */
function partFor(parts: VoPart[], a: number, b: number): VoPart | null {
  let best: VoPart | null = null; let ov = 1e-6;
  for (const p of parts) { const o = Math.min(p.out, b) - Math.max(p.in, a); if (o > ov) { best = p; ov = o; } }
  return best;
}
const natOf = (c: CaptionChunk) => c.nat ?? [c.t0, c.t1, c.t0, Math.max(c.t0, c.t1 - 0.1)];
/** Where a caption is by itself: with the narration block that plays its words (null = those words were trimmed away). */
function capAuto(c: CaptionChunk, v: Vo | undefined, parts: VoPart[] | null, body: number, snap: (t: number) => number): [number, number] | null {
  const n = natOf(c);
  if (!v || !parts) return [n[0], n[1]];
  const n0 = (v.nat ?? [v.t0])[0];
  const p = partFor(parts, n[2] - n0, n[3] - n0);
  if (!p) return null;
  const sh = p.t0 - p.in - n0;
  const t0 = snap(Math.max(0, p.t0, n[0] + sh));
  const t1 = snap(Math.min(body, p.t1 + CAP_TAIL, n[1] + sh));
  return t1 - t0 < 0.2 ? null : [t0, t1];
}
const lineOf = (key: string | undefined) => (key || "").slice(0, Math.max(0, (key || "").lastIndexOf(":")));
/** The captions after line `id` got the blocks `parts` (null = back to its own place): those without their own time follow. */
function capsWith(m: PlayerManifest, id: string, parts: VoPart[] | null, body: number): PlayerManifest["captions"] {
  const snap = snapF(m);
  const v = m.vo.find((x) => x.id === id);
  const keep: CaptionChunk[] = []; const cut: CaptionChunk[] = [];
  for (const c of [...m.captions.chunks, ...(m.captions.cut || [])]) {
    if (c.hand || c.off || lineOf(c.key) !== id) { (m.captions.chunks.includes(c) ? keep : cut).push(c); continue; }
    const at = capAuto(c, v, parts, body, snap);
    if (!at) cut.push(c); else keep.push({ ...c, t0: at[0], t1: at[1], nat: natOf(c) });
  }
  keep.sort((a, b) => a.t0 - b.t0 || natOf(a)[0] - natOf(b)[0]);
  const { cut: _old, ...rest } = m.captions;
  return cut.length ? { ...rest, chunks: restack(keep), cut } : { ...rest, chunks: restack(keep) };
}

/** The reel's body ends at `body` now (the narration's end moved): the last scene follows, the end card, the logo and a
 *  music block that ran to the end move with it. The look's cards are the engine's to redo. */
function withBody(m: PlayerManifest, body: number): PlayerManifest {
  const old = m.body ?? m.duration;
  const manual = m.cuts === "manual";
  if (Math.abs(body - old) < 1e-6 && manual) return m;
  const dd = body - old;
  const dur = r4(m.duration + dd);
  const lk = m.look;
  const look = lk && Math.abs(dd) > 1e-6 ? {
    ...lk,
    ...(lk.end_card ? { end_card: { ...lk.end_card, t0: r4(lk.end_card.t0 + dd), t1: r4(lk.end_card.t1 + dd) } } : {}),
    ...(lk.watermark ? { watermark: { ...lk.watermark, segs: lk.watermark.segs.map(([a, z, y]) => [a, Math.min(body, Math.abs(z - old) < 1e-3 ? body : z), y] as [number, number, number]).filter(([a, z]) => z - a >= MIN_WM - 1e-6) } } : {}),
  } : lk;
  const music = Math.abs(dd) < 1e-6 ? m.music : m.music.flatMap((x) => {
    const t1 = Math.abs(x.t1 - m.duration) < 1e-3 ? dur : Math.min(x.t1, dur);
    return t1 - x.t0 < 0.2 ? [] : [{ ...x, t1, keys: keysFor(m.music, x.t0, t1) }];
  });
  return layout({ ...m, body, duration: dur, look, music }, draftOf(m));
}

/** Line `id` with the blocks `parts` (null = the engine's place): the line, its captions, the reel's end. */
function voWith(m: PlayerManifest, id: string, parts: VoPart[] | null): PlayerManifest {
  const snap = snapF(m);
  const v = m.vo.find((x) => x.id === id)!;
  const nat = v.nat ?? [v.t0, v.t1];
  const dur = voDur(v);
  const natural = !parts || (parts.length === 1 && parts[0].in === 0 && Math.abs(parts[0].out - dur) < 1e-3 && Math.abs(parts[0].t0 - nat[0]) < 1e-6);
  const { parts: _p, nat: _n, ...bare } = v;
  const nv: Vo = natural ? { ...bare, t0: nat[0], t1: nat[1], dur } : { ...bare, dur, parts: parts!, nat, t0: parts![0].t0, t1: parts![parts!.length - 1].t1 };
  const tail = tailOf(m);
  const vo = m.vo.map((x) => (x.id === id ? nv : x));
  const m1 = { ...m, vo };
  const body = snap(Math.max(0, ...spineBlocks(m1).map((b) => b.t1)) + tail);
  // the look's pieces anchored on this line go with it (the engine redoes the look; this is where they land)
  const d0 = nv.t0 - v.t0;
  let look = m.look;
  if (look && Math.abs(d0) > 1e-6 && voParts(v).length === 1 && voParts(nv).length === 1) {
    const ids = new Set(look.graphics.filter((g) => g.kind === "graphic" && g.line === id).map((g) => g.id));
    look = { ...look, graphics: look.graphics.map((g) => (ids.has(g.id) ? { ...g, t0: snap(g.t0 + d0), t1: snap(g.t1 + d0) } : g)),
      sfx: look.sfx.map((x) => (x.for && ids.has(x.for) && !x.hand ? { ...x, t: snap(x.t + d0), t1: x.t1 == null ? x.t1 : snap(x.t1 + d0) } : x)) };
  }
  return withBody({ ...m1, look, captions: capsWith(m1, id, natural ? null : parts, body) }, body);
}

/** delete_vo on a line's only block: the line leaves the timeline (no voice, no captions) and stays in the script. */
function voOff(m: PlayerManifest, id: string): PlayerManifest {
  const snap = snapF(m);
  const v = m.vo.find((x) => x.id === id)!;
  const nat = v.nat ?? [v.t0, v.t1];
  const { parts: _p, nat: _n, ...bare } = v;
  const tail = tailOf(m);
  const m1 = { ...m, vo: m.vo.map((x) => (x.id === id ? { ...bare, t0: nat[0], t1: nat[1], dur: voDur(v), off: true } : x)) };
  const body = snap(Math.max(0, ...spineBlocks(m1).map((b) => b.t1)) + tail);
  // its captions wait in `cut` (off): at their own place, or at the time they were given by hand
  const off = (c: CaptionChunk): CaptionChunk => { const n = natOf(c); const { yb: _y, lane: _l, ...b } = c; return c.hand ? { ...b, off: true } : { ...b, t0: n[0], t1: n[1], nat: n, off: true }; };
  const mine = (c: CaptionChunk) => lineOf(c.key) === id;
  const { cut: _old, ...rest } = m.captions;
  const cut = [...(m.captions.cut || []).map((c) => (mine(c) ? off(c) : c)), ...m.captions.chunks.filter(mine).map(off)];
  const chunks = restack(m.captions.chunks.filter((c) => !mine(c)));
  return withBody({ ...m1, captions: cut.length ? { ...rest, chunks, cut } : { ...rest, chunks } }, body);
}

/** reset_vo on a line that is off the timeline: back at its own place, with its captions. null = its place is taken
 *  by a neighbour that was moved (the engine then pushes it later: not guessed here). */
function voOn(m: PlayerManifest, id: string): PlayerManifest | null {
  const snap = snapF(m);
  const v = m.vo.find((x) => x.id === id)!;
  if (m.cuts !== "manual" || spineBlocks(m).some((b) => b.t0 < v.t1 - 1e-6 && v.t0 < b.t1 - 1e-6)) return null;
  const tail = tailOf(m);
  const { off: _o, ...bare } = v;
  const m1 = { ...m, vo: m.vo.map((x) => (x.id === id ? bare : x)) };
  const body = snap(Math.max(0, ...spineBlocks(m1).map((b) => b.t1)) + tail);
  const mine = (c: CaptionChunk) => !!c.off && lineOf(c.key) === id;
  const { cut: _old, ...rest } = m.captions;
  const back = (m.captions.cut || []).filter(mine).map((c) => { const { off: _f, ...b } = c; return b; });
  const cut = (m.captions.cut || []).filter((c) => !mine(c));
  const chunks = restack([...m.captions.chunks, ...back].sort((a, b) => a.t0 - b.t0 || natOf(a)[0] - natOf(b)[0]));
  return withBody({ ...m1, captions: cut.length ? { ...rest, chunks, cut } : { ...rest, chunks } }, body);
}

function placeVo(m: PlayerManifest, op: Extract<EditOp, { op: "place_vo" }>): Result {
  const snap = snapF(m);
  const v = m.vo.find((x) => x.id === op.id);
  if (!v) return { refused: (m.bites || []).some((b) => b.id === op.id) ? "Fala em destaque é a voz do próprio vídeo: ela acompanha a cena dela." : "Fala não encontrada." };
  if (v.off) return { refused: VO_OFF };
  const parts = voParts(v).map((p) => ({ ...p }));
  const k = op.part ?? 0;
  if (!Number.isInteger(k) || k < 0 || k >= parts.length) return { refused: "Trecho da fala não encontrado." };
  const dur = voDur(v);
  let { t0, in: i, out: o } = parts[k];
  if (op.in != null) i = snap(clamp(op.in, 0, dur));
  if (op.out != null) o = Math.min(dur, Math.max(0, op.out));
  if (o - i < MIN_VO - 1e-6) return { refused: "O trecho da fala precisa ter pelo menos 0,3 s." };
  if (op.t0 != null) t0 = op.t0;
  t0 = snap(Math.max(t0, 0)); // free (Phill 2026-11-25): it may overlap another line or a soundbite; the captions stack
  parts[k] = { t0, t1: snap(t0 + (o - i)), in: r4(i), out: r4(o) };
  return voWith(m, v.id, parts);
}

function splitVo(m: PlayerManifest, op: Extract<EditOp, { op: "split_vo" }>): Result {
  const snap = snapF(m);
  const t = snap(op.t);
  for (const v of m.vo) {
    if (op.id && v.id !== op.id) continue;
    const parts = voParts(v);
    const k = parts.findIndex((p) => p.t0 + MIN_VO - 1e-6 <= t && t <= snap(p.t0 + p.out - p.in) - MIN_VO + 1e-6);
    if (k < 0) continue;
    const p = parts[k];
    const cut = r4(p.in + (t - p.t0));
    const np = [...parts.slice(0, k), { t0: p.t0, t1: snap(p.t0 + (cut - p.in)), in: p.in, out: cut }, { t0: t, t1: snap(t + (p.out - cut)), in: cut, out: p.out }, ...parts.slice(k + 1)];
    return voWith(m, v.id, np);
  }
  return { refused: "Coloque o cursor dentro de uma fala da narração (a pelo menos 0,3 s das bordas)." };
}

/** Gain (dB) of the music mix at t, read off the blocks' keys (the ducking belongs to the timeline, not to a block). */
function gainAt(blocks: Mus[], t: number): number {
  const b = blocks.find((x) => t >= x.t0 - 1e-6 && t <= x.t1 + 1e-6 && x.keys.length) ?? [...blocks].filter((x) => x.keys.length)
    .sort((x, y) => Math.min(Math.abs(x.t0 - t), Math.abs(x.t1 - t)) - Math.min(Math.abs(y.t0 - t), Math.abs(y.t1 - t)))[0];
  if (!b) return 0;
  const ks = b.keys;
  if (t <= ks[0][0]) return ks[0][1];
  for (let i = 1; i < ks.length; i++) {
    if (t <= ks[i][0]) { const [ta, da] = ks[i - 1]; const [tb, db] = ks[i]; return tb > ta ? da + ((db - da) * (t - ta)) / (tb - ta) : db; }
  }
  return ks[ks.length - 1][1];
}
function keysFor(blocks: Mus[], t0: number, t1: number): Mus["keys"] {
  const inner = [...new Set(blocks.flatMap((b) => b.keys.map((k) => k[0])).filter((t) => t > t0 + 1e-6 && t < t1 - 1e-6))].sort((a, b) => a - b);
  return [t0, ...inner, t1].map((t) => [t, gainAt(blocks, t)] as Mus["keys"][number]);
}
/** The start nearest to t0 where a block of length ln fits between the other blocks inside 0..total (null = nowhere). */
export function freeSlot(t0: number, ln: number, others: [number, number][], total: number): number | null {
  const gaps: [number, number][] = [];
  let cur = 0;
  for (const [a, b] of [...others].sort((x, y) => x[0] - y[0])) {
    if (a - cur >= ln - 1e-6) gaps.push([cur, a]);
    cur = Math.max(cur, b);
  }
  if (total - cur >= ln - 1e-6) gaps.push([cur, total]);
  if (!gaps.length) return null;
  return gaps.map(([a, b]) => Math.min(Math.max(t0, a), b - ln)).reduce((best, x) => (Math.abs(x - t0) < Math.abs(best - t0) ? x : best));
}
/** The earlier guess, for a manifest without `audio`: blocks in time order, the gain read off the blocks' own keys. */
function musicOld(m: PlayerManifest, blocks: Mus[]): PlayerManifest {
  const fps = fpsOf(m);
  const out = [...blocks].sort((a, b) => a.t0 - b.t0).map((x) => ({ ...x, keys: keysFor(m.music, x.t0, x.t1) }));
  const fin = m.music.find((x) => x.fade_in > 0)?.fade_in ?? 1;
  const fout = m.music.find((x) => x.fade_out > 0 && Math.abs(x.t1 - m.duration) > 1e-3)?.fade_out ?? 2;
  out.forEach((x, i) => {
    const half = (x.t1 - x.t0) / 2;
    const joined = (a: Mus | undefined, b: Mus | undefined) => !!a && !!b && a.file === b.file && Math.abs(a.t1 - b.t0) < 0.5 / fps && Math.abs(a.src_in + a.t1 - a.t0 - b.src_in) < 0.05;
    x.fade_in = joined(out[i - 1], x) ? 0 : Math.min(x.fade_in || fin, half);
    x.fade_out = joined(x, out[i + 1]) ? 0 : Math.min(x.fade_out || fout, half);
  });
  const { mix: _mx, ...rest } = m;
  const mix = Object.fromEntries(Object.entries(m.mix || {}).filter(([k]) => !k.startsWith("music:"))); // per-block numbers: the engine's to redo
  return { ...rest, music: out, ...(m.mix ? { mix } : {}) };
}

// ---------------------------------------------------------------- music lanes, volume points, look sounds (engine edit_audio.py)
// With `m.audio` (a manifest made by the audio-editor engine) the music levels are redone here the engine's own way:
// keys = the block's level + the envelope layers (bed step, dip under speech) + its volume points, then its own volume;
// fades = the style's, capped at half the block, none where two blocks of one song meet and play on. An older manifest
// (no `m.audio`) keeps the earlier guess (the gain read off the blocks' own keys).
export const MIN_SFXB = 0.2; // a library sound effect on the music track may be this short
export const MAX_LANES = 4;
export const KF_DB: [number, number] = [-60, 12];
const MAX_KF = 32;
const r2 = (x: number) => Math.round(x * 100) / 100;
const r3 = (x: number) => Math.round(x * 1000) / 1000;
export const laneOf = (x: Mus) => x.lane ?? 0;
/** How many lanes the blocks use (at least 1). */
export const musLanes = (B: Mus[]) => Math.max(0, ...B.map(laneOf)) + 1;
/** The shortest a block may be: 0.5 s of music, 0.2 s of a library sound effect. */
export const musMin = (x: { asset?: string | null }) => ((x.asset || "").startsWith("sfx/") ? MIN_SFXB : MIN_MUS);
const SHORT = (x: { asset?: string | null }) => (musMin(x) < MIN_MUS ? "O efeito sonoro precisa ter pelo menos 0,2 s." : "O bloco de música precisa ter pelo menos 0,5 s.");

/** resolve._at: an envelope [[t, dB]] at t (held outside its points). */
/** The ducking curve of a clip (engine duck.env): per narration stretch, down from (a - pre - down) to (a - pre), back
 *  up from (b + post) to (b + post + up). */
export function duckEnv(spans: [number, number][], p: DuckShape): GainKey[] {
  return spans.flatMap(([a, b]) => [[a - p.pre - p.down, 0], [a - p.pre, p.db], [b + p.post, p.db], [b + p.post + p.up, 0]] as GainKey[]);
}
export const DUCK_RANGE: Record<keyof DuckShape, [number, number]> = { db: [-40, 0], pre: [0, 2], down: [0.02, 2], up: [0.02, 3], post: [0, 2] };
/** A shape after an op (null / reset = the style's). */
export function duckWith(d: ClipDuck, op: Partial<Record<keyof DuckShape, number | null>> & { reset?: boolean; on?: boolean }): ClipDuck {
  const n: ClipDuck = op.reset ? { ...d, ...d.def, on: true } : { ...d };
  for (const k of ["db", "pre", "down", "up", "post"] as (keyof DuckShape)[]) {
    if (!(k in op)) continue;
    const v = op[k];
    n[k] = v == null ? d.def[k] : Math.min(DUCK_RANGE[k][1], Math.max(DUCK_RANGE[k][0], v));
  }
  if (op.on !== undefined) n.on = op.on;
  return n;
}
/** The gain keys of a clip on [t0, t1]: its level + its ducking when on. */
export function duckKeys(d: ClipDuck, on: boolean, t0: number, t1: number, extra: GainKey[][] = []): GainKey[] {
  return gainKeys(d.base, [...(on && d.db < 0 && d.spans.length ? [duckEnv(d.spans, d)] : []), ...extra], t0, t1);
}

function setAudioDuck(m: PlayerManifest, op: Extract<EditOp, { op: "set_audio_duck" }>): Result {
  const tg = String(op.target || "");
  if (tg.startsWith("mus:")) {
    const k = Number(tg.slice(4));
    const b = m.music[k];
    if (!b?.duck) return null;
    const blocks = m.music.map((x, i) => (i === k ? { ...x, duck: duckWith(b.duck!, op) } : x));
    return musicWith(m, blocks as PlayerManifest["music"]);
  }
  if (tg.startsWith("ov:")) {
    const o = (m.overlays || []).find((x) => x.id === tg.slice(3));
    if (!o?.duck) return null;
    const d = duckWith(o.duck, op);
    return { ...m, overlays: (m.overlays || []).map((x) => (x === o ? { ...x, duck: d, keys: duckKeys(d, o.audio === "under_vo", o.t0, o.t1) } : x)) };
  }
  const k = Number(tg.slice(5));
  const s = m.shots[k];
  if (!tg.startsWith("shot:") || !s?.duck) return null;
  const d = duckWith(s.duck, op);
  const shots = m.shots.map((x, i) => (i === k ? { ...x, duck: d, ...(s.bite ? {} : { keys: duckKeys(d, s.audio === "under_vo", s.t0, s.t1) }) } : x));
  if (!s.bite) return { ...m, shots };
  // a soundbite's picture: its voice (the bite's parts under it) follows the new shape
  const bites = (m.bites || []).map((b) => (b.id !== s.bite || !b.parts ? b : {
    ...b, parts: b.parts.map((p) => (p.silent || p.base == null || p.t1 <= s.t0 || p.t0 >= s.t1 ? p
      : { ...p, keys: duckKeys({ ...d, base: p.base }, !!p.duck, p.t0, p.t1) })),
  }));
  return { ...m, shots, bites };
}
export { setAudioDuck };

export function envAt(pts: GainKey[], t: number): number {
  if (!pts.length || t <= pts[0][0]) return pts.length ? pts[0][1] : 0;
  for (let i = 1; i < pts.length; i++) {
    const [ta, da] = pts[i - 1]; const [tb, db] = pts[i];
    if (t <= tb) return tb > ta ? da + ((db - da) * (t - ta)) / (tb - ta) : db;
  }
  return pts[pts.length - 1][1];
}
/** resolve.gain_keys: base + the sum of the layers, at every layer point inside t0..t1. */
function gainKeys(base: number, layers: GainKey[][], t0: number, t1: number): GainKey[] {
  const ts = new Set<number>([t0, t1]);
  for (const pts of layers) for (const [t] of pts) if (t0 < t && t < t1) ts.add(r3(t));
  return [...ts].sort((a, b) => a - b).map((t) => [t, r2(base + layers.reduce((s, p) => s + envAt(p, t), 0))] as GainKey);
}
/** A block's volume points on the timeline (engine edit_audio.kf_layer). */
export const kfLayer = (b: Mus): GainKey[] => (b.kf || []).map(([s, db]) => [r4(b.t0 + s - b.src_in), db] as GainKey);
/** The dB a block's volume points add at timeline time t (0 without points). */
export const kfAt = (b: Mus, t: number): number => envAt(kfLayer(b), t);
/** The points of a block that sit inside it now (the others were trimmed away and wait outside). */
export const kfShown = (b: Mus): VolPoint[] => (b.kf || []).filter(([s]) => s >= b.src_in - 1e-3 && s <= b.src_in + (b.t1 - b.t0) + 1e-3);

/** Music blocks in the engine's order (time, then lane; a lane left empty closes up) with their levels and fades. */
export function musicWith(m: PlayerManifest, blocks: Mus[]): PlayerManifest {
  const A = m.audio;
  if (!A) return musicOld(m, blocks);
  const fps = fpsOf(m);
  const body = m.body ?? m.duration;
  const used = [...new Set(blocks.map(laneOf))].sort((a, b) => a - b);
  const out: Mus[] = blocks.map((x) => ({ ...x, lane: used.indexOf(laneOf(x)) })).sort((a, b) => a.t0 - b.t0 || laneOf(a) - laneOf(b));
  out.forEach((x) => {
    const sfx = x.kind === "sfx" || x.kind === "clip"; // a clip's own sound (edit_link): its level, short fades, its own ducking
    const toEnd = Math.abs(x.t1 - m.duration) < 1.5 / fps;
    const half = r3((x.t1 - x.t0) / 2);
    x.fade_in = Math.min(sfx ? A.def.sfx_fade : A.def.fade_in, half);
    x.fade_out = Math.min(sfx ? A.def.sfx_fade : toEnd && m.duration > body ? r3(m.duration - body) : A.def.fade_out, half);
    const kf = kfLayer(x);
    x.keys = x.base == null ? [] : x.kind === "clip" && x.duck ? duckKeys({ ...x.duck, base: x.base }, x.duck.on !== false, x.t0, x.t1, kf.length ? [kf] : [])
      : gainKeys(x.base, [...(sfx ? [] : A.env), ...(kf.length ? [kf] : [])], x.t0, x.t1);
  });
  const jin = new Set<Mus>(); const jout = new Set<Mus>();
  for (let ln = 0; ln < used.length; ln++) {
    const row = out.filter((x) => laneOf(x) === ln);
    for (let i = 1; i < row.length; i++) {
      const a = row[i - 1]; const b = row[i];
      if (a.asset === b.asset && Math.abs(a.t1 - b.t0) < 0.5 / fps && Math.abs(a.src_in + a.t1 - a.t0 - b.src_in) < 0.05) {
        jout.add(a); jin.add(b); a.fade_out = 0; b.fade_in = 0;
      }
    }
  }
  const reel = A.reel || {};
  const mix: NonNullable<PlayerManifest["mix"]> = Object.fromEntries(Object.entries(m.mix || {}).filter(([k]) => k !== "music" && !k.startsWith("music:")));
  out.forEach((x, k) => {
    const own = x.own || {};
    const db = own.db ?? reel.db;
    if (db) x.keys = x.keys.map(([t, v]) => [t, r2(v + db)] as GainKey);
    const dur = x.t1 - x.t0;
    const fin = own.fade_in != null ? own.fade_in : jin.has(x) ? null : reel.fade_in;
    const fout = own.fade_out != null ? own.fade_out : jout.has(x) ? null : reel.fade_out;
    if (fin != null) x.fade_in = r3(Math.min(fin, dur / 2));
    if (fout != null) x.fade_out = r3(Math.min(fout, dur / 2));
    mix[`music:${k}`] = { db: db || 0, fade_in: x.fade_in, fade_out: x.fade_out };
    if (k === 0) mix.music = mix["music:0"];
  });
  return { ...m, music: out, ...(m.mix ? { mix } : {}) };
}

function musicOp(m: PlayerManifest, op: Extract<EditOp, { op: "place_music" | "split_music" | "dup_music" | "delete_music" }>): Result {
  const snap = snapF(m);
  const total = m.duration;
  const B = m.music;
  const idx = (k: unknown) => (typeof k === "number" && Number.isInteger(k) && k >= 0 && k < B.length ? k : -1);
  if (op.op === "split_music") {
    const t = snap(op.t);
    const k = B.findIndex((b, j) => b.t0 + musMin(b) - 1e-6 <= t && t <= b.t1 - musMin(b) + 1e-6 && (op.k == null || op.k === j));
    if (k < 0) return { refused: "Coloque o cursor dentro da música (a pelo menos 0,5 s das bordas do bloco)." };
    const b = B[k];
    return musicWith(m, [...B.slice(0, k), { ...b, t1: t }, { ...b, t0: t, src_in: r4(b.src_in + (t - b.t0)) }, ...B.slice(k + 1)]);
  }
  const k = idx(op.k);
  if (k < 0) return { refused: "Bloco de música não encontrado." };
  const b = B[k];
  if (op.op === "delete_music") {
    const r = musicWith(m, B.filter((_, j) => j !== k));
    return !m.audio && B.length === 1 && r.mix ? { ...r, mix: Object.fromEntries(Object.entries(r.mix).filter(([key]) => key !== "music")) } : r;
  }
  if (op.op === "dup_music") {
    const ln = b.t1 - b.t0;
    let lane = laneOf(b);
    // right after it, or the next free place after it on its lane (never before it: CapCut)
    let at = freeSlot(b.t1, ln, [...B.filter((x) => laneOf(x) === lane).map((x) => [x.t0, x.t1] as [number, number]), [0, b.t1]], total);
    if (at == null) { // no room after it on its lane: the same time on a new lane under the others
      lane = musLanes(B); at = b.t0;
      if (lane >= MAX_LANES) return { refused: "Sem espaço livre para a cópia: encurte um bloco antes de duplicar." };
    }
    return musicWith(m, [...B, { ...b, t0: snap(at), t1: snap(at + ln), lane }]);
  }
  let lane = laneOf(b);
  if (op.lane != null) {
    lane = op.lane;
    if (!Number.isInteger(lane) || lane < 0 || lane > Math.min(musLanes(B), MAX_LANES - 1)) return { refused: `Faixa de áudio inválida (até ${MAX_LANES} faixas).` };
  }
  const others = B.filter((x, j) => j !== k && laneOf(x) === lane).map((x) => [x.t0, x.t1] as [number, number]);
  let t0 = op.t0; let t1 = op.t1;
  let ln = t1 - t0;
  if (!(ln >= musMin(b) - 1e-6)) return { refused: SHORT(b) };
  if (Math.abs(ln - (b.t1 - b.t0)) < 1e-3) {
    ln = b.t1 - b.t0;
    const at = freeSlot(Math.min(Math.max(0, t0), total - ln), ln, others, total);
    if (at == null) return { refused: "Não há espaço livre nesta faixa para este bloco." };
    t0 = at; t1 = at + ln;
  } else {
    const lo = Math.max(0, ...others.filter(([, z]) => z <= b.t0 + 1e-6).map(([, z]) => z));
    const hi = Math.min(total, ...others.filter(([a]) => a >= b.t1 - 1e-6).map(([a]) => a));
    t0 = Math.max(t0, lo); t1 = Math.min(t1, hi);
    if (t1 - t0 < musMin(b) - 1e-6) return { refused: SHORT(b) };
  }
  const nb = { ...b, t0: snap(t0), t1: snap(t1), src_in: op.src_in == null ? b.src_in : Math.max(0, op.src_in), lane };
  return musicWith(m, B.map((x, j) => (j === k ? nb : x)));
}

/** add_music: one more block at t0, as long as the sound (op.dur, or a block of the same sound already here). */
function addMusic(m: PlayerManifest, op: Extract<EditOp, { op: "add_music" }>): Result {
  if (!m.audio) return null;
  const snap = snapF(m);
  const total = m.duration;
  const B = m.music;
  const same = B.find((x) => x.asset === op.asset);
  const dur = op.dur ?? same?.dur;
  if (dur == null || typeof op.t0 !== "number") return null;
  const kind = same?.kind ?? (op.asset.startsWith("sfx/") ? "sfx" : "music");
  const t0 = snap(clamp(op.t0, 0, total));
  const t1 = snap(Math.min(total, t0 + (dur > 0 ? dur : total)));
  if (t1 - t0 < musMin(op) - 1e-6) return { refused: "Não cabe aqui: o som é curto demais ou falta espaço até o fim do vídeo." };
  const n = musLanes(B);
  const free = (lane: number) => !B.some((x) => laneOf(x) === lane && x.t0 < t1 - 1e-6 && t0 < x.t1 - 1e-6);
  let order = Array.from({ length: n + 1 }, (_, i) => i);
  if (typeof op.lane === "number" && Number.isInteger(op.lane) && op.lane >= 0 && op.lane <= n) order = [op.lane, ...order.filter((x) => x !== op.lane)];
  const lane = order.find((x) => x < MAX_LANES && free(x));
  if (lane == null) return { refused: `Sem espaço: o vídeo já tem ${MAX_LANES} faixas de áudio ocupadas neste trecho.` };
  // an older reel-wide volume was set for the blocks that exist: they keep it, the new sound starts clean
  const reel = m.audio.reel || {};
  const had = Object.keys(reel).length > 0;
  const old = had ? B.map((x) => ({ ...x, own: { ...reel, ...(x.own || {}) } })) : B;
  const nb: Mus = { file: same?.file ?? "", t0, t1, src_in: 0, fade_in: 0, fade_out: 0, keys: [], asset: op.asset, lane, kind, base: same?.base, dur, title: same?.title };
  return musicWith(had ? { ...m, audio: { ...m.audio, reel: {} } } : m, [...old, nb]);
}

/** edit_audio.clean_kf: points in time order, s to the ms inside lo..hi, dB to 0.1, never two on one frame. */
function cleanKf(kf: unknown, lo: number, hi: number): VolPoint[] | null {
  if (kf == null) return [];
  if (!Array.isArray(kf) || kf.length > MAX_KF) return null;
  const pts: VolPoint[] = [];
  for (const p of kf) {
    if (!Array.isArray(p) || p.length !== 2 || typeof p[0] !== "number" || typeof p[1] !== "number" || !isFinite(p[0]) || !isFinite(p[1])) return null;
    pts.push([r3(clamp(p[0], lo, hi)), Math.round(clamp(p[1], KF_DB[0], KF_DB[1]) * 10) / 10]);
  }
  const out: VolPoint[] = [];
  for (const p of pts.map((x, i) => ({ x, i })).sort((a, b) => a.x[0] - b.x[0] || a.i - b.i).map((z) => z.x)) {
    if (out.length && p[0] - out[out.length - 1][0] < 1 / 30 - 1e-6) out[out.length - 1] = [out[out.length - 1][0], p[1]];
    else out.push(p);
  }
  return out;
}

function musicKf(m: PlayerManifest, op: Extract<EditOp, { op: "set_music_kf" }>): Result {
  const b = m.music[op.k];
  if (!Number.isInteger(op.k) || !b) return { refused: "Bloco de música não encontrado." };
  if (!m.audio) return null;
  const end = b.src_in + (b.t1 - b.t0);
  const kf = cleanKf(op.kf, b.src_in, end);
  if (!kf) return { refused: `Pontos de volume inválidos (até ${MAX_KF} por bloco).` };
  const gone = (b.kf || []).filter(([s]) => s < b.src_in - 1e-3 || s > end + 1e-3);
  const all = kf.length ? [...gone, ...kf].sort((p, q) => p[0] - q[0]) : [];
  const { kf: _old, ...bare } = b;
  return musicWith(m, m.music.map((x, j) => (j === op.k ? (all.length ? { ...bare, kf: all } : bare) : x)));
}

type Sfx = NonNullable<PlayerManifest["look"]>["sfx"][number];
export const MIN_SFX = 0.1;
/** A look sound's end on the timeline and its file's length. */
export const sfxEnd = (x: Sfx) => x.t1 ?? x.t + (x.dur ?? 0.5);
export const sfxDur = (x: Sfx) => x.dur ?? sfxEnd(x) - x.t;

/** place_sfx / delete_sfx (engine edit_audio.place_sfx + apply_sfx): a look entrance sound moved, trimmed or removed. */
function sfxOp(m: PlayerManifest, op: Extract<EditOp, { op: "place_sfx" | "delete_sfx" }>): Result {
  const lk = m.look;
  const i = lk ? lk.sfx.findIndex((x) => x.for === op.id) : -1;
  if (!lk || i < 0) return { refused: "Efeito sonoro não encontrado." };
  const x = lk.sfx[i];
  if (op.op === "delete_sfx") {
    return { ...m, look: { ...lk, sfx: lk.sfx.filter((_, j) => j !== i) },
      ...(m.audio ? { audio: { ...m.audio, sfx_off: [...(m.audio.sfx_off || []), op.id].sort() } } : {}) };
  }
  if (typeof op.t0 !== "number" || typeof op.t1 !== "number") return { refused: "Tempo inválido." };
  const snap = snapF(m);
  const body = m.body ?? m.duration;
  const dur = sfxDur(x);
  const curIn = x.in ?? 0;
  const curLen = sfxEnd(x) - x.t;
  let t = x.t; let hand = !!x.hand; let i0 = curIn; let len: number | null = x.cut ? curLen : null;
  if (Math.abs(op.t1 - op.t0 - curLen) < 1e-3) { // a move
    t = snap(clamp(op.t0, 0, Math.max(0, body - curLen))); hand = true;
  } else {
    i0 = clamp(op.src_in ?? curIn, 0, Math.max(0, dur - MIN_SFX));
    const t0 = Math.max(0, op.t0);
    const ln = Math.min(op.t1 - t0, dur - i0, body - t0);
    if (ln < MIN_SFX - 1e-6) return { refused: "O efeito sonoro precisa ter pelo menos 0,1 s." };
    if (Math.abs(t0 - x.t) > 1e-3 || hand) { t = snap(t0); hand = true; }
    i0 = r4(i0); len = r4(ln);
    if (i0 === 0 && len >= dur - 1e-3) len = null;
  }
  // edit_audio.apply_sfx
  i0 = clamp(i0, 0, Math.max(0, dur - MIN_SFX));
  const ln = len != null ? Math.min(len, dur - i0) : dur - i0;
  const nt = snap(clamp(t, 0, Math.max(0, body - MIN_SFX)));
  const nt1 = snap(Math.min(body, nt + ln));
  const cut = i0 > 0 || ln < dur - i0 - 1e-3 || len != null;
  const { hand: _h, in: _i, cut: _c, ...bare } = x;
  const nx: Sfx = { ...bare, t: nt, t1: nt1, ...(hand ? { hand: true } : {}), ...(cut ? { in: r4(i0), cut: true } : {}) };
  if (nt1 - nt < MIN_SFX - 1e-6) return { ...m, look: { ...lk, sfx: lk.sfx.filter((_, j) => j !== i) } };
  return { ...m, look: { ...lk, sfx: lk.sfx.map((z, j) => (j === i ? nx : z)) } };
}

// ---------------------------------------------------------------- the overlay track (engine edit_overlay.py)
const OV_MIN = 0.5;
const OV_SPLIT = 0.3;
const ovRows = (list: OverlayClip[]): OverlayClip[] => {
  const rows = packRows(list.map((o) => ({ id: o.id, t0: o.t0, t1: o.t1, lane: o.lane })));
  return list.map((o) => ({ ...o, row: rows.get(o.id) ?? 0 }));
};
const ovNextId = (list: OverlayClip[]) => `o${Math.max(0, ...list.map((o) => Number(/^o(\d+)$/.exec(o.id)?.[1] ?? 0))) + 1}`;
/** The clip as resolve makes it for [t0, t1]: its in-point floored to a frame and kept inside the media. */
function ovFit(m: PlayerManifest, o: OverlayClip, t0: number, t1: number, inn: number | undefined, keys: GainKey[]): OverlayClip {
  const snap = snapF(m);
  const f = fpsOf(m);
  const n: OverlayClip = { ...o, t0, t1, keys };
  if (o.kind === "clip") {
    const last = Math.floor((m.sources[o.src]?.dur ?? 1e9) * f) / f;
    const i = Math.max(0, Math.floor(Math.min(inn ?? 0, last - (t1 - t0)) * f + 0.002) / f);
    n.in = r4(i);
    n.out = snap(i + (t1 - t0));
  }
  return n;
}
/** Keys of a clip after a move / trim: the same shape shifted (a trim keeps the part inside the new range). */
const ovKeys = (keys: GainKey[], dt: number, t0: number, t1: number): GainKey[] => {
  if (!keys.length) return keys;
  const sh = keys.map(([t, d]) => [t + dt, d] as GainKey);
  const at = (t: number) => { let v = sh[0][1]; for (const [kt, d] of sh) if (kt <= t) v = d; return v; };
  return [[t0, at(t0)] as GainKey, ...sh.filter(([t]) => t > t0 + 1e-6 && t < t1 - 1e-6), [t1, at(t1)] as GainKey];
};

function overlayOp(m: PlayerManifest, op: Extract<EditOp, { op: "update_overlay" | "delete_overlay" | "split_overlay" | "dup_overlay" }>): Result {
  const list = m.overlays || [];
  const snap = snapF(m);
  const body = m.body ?? m.duration;
  const o = list.find((x) => x.id === op.id);
  if (!o) return { refused: "Clipe da sobreposição não encontrado." };
  const done = (l: OverlayClip[]): PlayerManifest => ({ ...m, overlays: ovRows(l) });
  if (op.op === "delete_overlay") return done(list.filter((x) => x.id !== o.id));
  if (op.op === "split_overlay") {
    const t = snap(Number(op.t));
    if (!(o.t0 + OV_SPLIT - 1e-6 <= t && t <= o.t1 - OV_SPLIT + 1e-6)) return { refused: "Coloque o cursor dentro do clipe da sobreposição (a pelo menos 0,3 s das bordas)." };
    const a = ovFit(m, o, o.t0, t, o.in, ovKeys(o.keys, 0, o.t0, t));
    const b = { ...ovFit(m, o, t, o.t1, (o.in ?? 0) + (t - o.t0), ovKeys(o.keys, 0, t, o.t1)), id: ovNextId(list) };
    return done([...list.flatMap((x) => (x.id === o.id ? [a, b] : [x]))]);
  }
  if (op.op === "dup_overlay") {
    const span = o.t1 - o.t0;
    let t0 = o.t1;
    if (t0 + OV_MIN > body) t0 = o.t0 >= OV_MIN ? Math.max(0, o.t0 - span) : o.t0;
    t0 = snap(t0);
    const t1 = snap(Math.min(body, t0 + span));
    const b = { ...ovFit(m, o, t0, t1, o.in, ovKeys(o.keys, t0 - o.t0, t0, t1)), id: ovNextId(list) };
    return done([...list.flatMap((x) => (x.id === o.id ? [x, b] : [x]))]);
  }
  // update_overlay: a move / trim / row, and the picture's own fields (scale, position, recorte, in-point, volume: tlLocal.overlayLocal);
  // a new media (Substituir), a sound mode and the name are the engine's to redraw
  const keys = Object.keys(op).filter((k) => k !== "op" && k !== "id");
  if (keys.some((k) => k !== "t0" && k !== "t1" && k !== "lane" && !OV_LOCAL.has(k))) return null;
  const own = keys.filter((k) => OV_LOCAL.has(k));
  let t0 = snap(clamp(Number(op.t0 ?? o.t0), 0, body));
  let t1 = snap(Math.min(Number(op.t1 ?? o.t1), body));
  if (t1 - t0 < OV_MIN - 1e-6) return { refused: "A sobreposição precisa de pelo menos 0,5 s dentro do vídeo." };
  let inn = o.in;
  if (o.kind === "clip") {
    if (Math.abs(t1 - t0 - (o.t1 - o.t0)) < 1e-3) { /* a move: the picture keeps its in-point */ }
    else if (Math.abs(t0 - o.t0) > 1e-3 && Math.abs(t1 - o.t1) < 1e-3) {
      inn = (o.in ?? 0) + (t0 - o.t0);
      if (inn < 0) { t0 = snap(t0 - inn); inn = 0; }
    }
    const room = (m.sources[o.src]?.dur ?? 1e9) - 0.05 - (inn ?? 0);
    if (t1 - t0 > room + 1e-3) {
      t1 = snap(t0 + room);
      if (t1 - t0 < OV_MIN - 1e-6) return { refused: "O vídeo acaba aqui: não há mais imagem para esticar a sobreposição." };
    }
  }
  if (own.includes("in") && o.kind === "clip") {
    const i = Number(op.in);
    if (!Number.isFinite(i)) return null;
    inn = Math.min(Math.max(0, i), (m.sources[o.src]?.dur ?? 1e9) - 0.05 - (t1 - t0));
  }
  let moved = ovFit(m, o, t0, t1, inn, ovKeys(o.keys, t0 - o.t0, t0, t1));
  if (own.some((k) => k !== "in")) {
    const r = overlayLocal(m, moved, op as unknown as Record<string, unknown>);
    if (!r || "refused" in r) return r;
    moved = r;
  }
  let next = list.map((x) => (x.id === o.id ? moved : x));
  if (op.lane != null) {
    const it = (x: OverlayClip): RowItem => ({ id: x.id, t0: x.t0, t1: x.t1, lane: x.lane });
    const rows = moveRow(next.map(it), o.id, Number(op.lane));
    if (!(rows instanceof Map)) return rows;
    next = next.map((x) => (rows.has(x.id) ? { ...x, lane: rows.get(x.id)! } : x));
  }
  return done(next);
}

const MAX_CAP_CHARS = 120;
const MAX_CAP_WORDS = 10; // engine edl.schema.json
/** set_caption_text (engine edit_blocks.set_caption_text + caption_texts): the caption shows the typed words; its time,
 *  keyword and row stay, the narration is not touched. The line breaks and the shrink to fit are the engine's (the layout
 *  needs the font): the prediction puts the words on one line with the style's case. */
function captionText(m: PlayerManifest, op: Extract<EditOp, { op: "set_caption_text" }>): Result {
  if (m.captions.mode !== "house") return { refused: "Esta versão é anterior ao visual da casa: o texto das legendas não muda aqui." };
  const all = [...m.captions.chunks, ...(m.captions.cut || [])];
  const c = all.find((x) => x.key === op.key);
  if (!c) return { refused: "Legenda não encontrada." };
  if (c.off) return { refused: "A fala desta legenda está fora do vídeo. Traga a fala de volta antes." };
  if (op.hide != null || c.hidden) return captionHide(m, c, op.hide ?? !op.reset);
  const shown = c.wt ?? c.lines.join(" ");
  const orig = c.orig ?? shown;
  let txt: string;
  if (op.reset) {
    if (c.orig == null) return { refused: "Esta legenda já mostra o texto da fala." };
    txt = orig;
  } else {
    if (typeof op.text !== "string") return { refused: "Texto inválido." };
    txt = op.text.split(/\s+/).filter(Boolean).join(" ");
    if (!txt) return { refused: "A legenda não pode ficar vazia. Use \"Voltar ao texto da fala\" para desfazer." };
    if (txt.length > MAX_CAP_CHARS || txt.split(" ").length > MAX_CAP_WORDS) return { refused: `Legenda longa demais (até ${MAX_CAP_WORDS} palavras e ${MAX_CAP_CHARS} caracteres).` };
    if (txt === shown) return { refused: "O texto não mudou." };
  }
  const joined = c.lines.join(" ");
  const cased = joined === shown.toUpperCase() && joined !== shown ? (s: string) => s.toUpperCase()
    : joined === shown.toLowerCase() && joined !== shown ? (s: string) => s.toLowerCase() : (s: string) => s;
  const { orig: _o, ...bare } = c;
  const nc: CaptionChunk = { ...bare, wt: txt, lines: [cased(txt)], ...(txt !== orig ? { orig } : {}) };
  const swap = (x: CaptionChunk) => (x === c ? nc : x);
  const { cut: _old, ...rest } = m.captions;
  const cut = (m.captions.cut || []).map(swap);
  const chunks = restack(m.captions.chunks.map(swap));
  return { ...m, captions: cut.length ? { ...rest, chunks, cut } : { ...rest, chunks } };
}

/** set_caption_text {hide} (Tiago 2026-12-06: "não dá" to delete a leftover caption): a hidden caption leaves the
 *  picture and goes to `cut` (hidden), its speech still plays; hide false (or reset) brings it back. */
function captionHide(m: PlayerManifest, c: CaptionChunk, hide: boolean): Result {
  if (hide === !!c.hidden) return { refused: hide ? "Esta legenda já foi apagada." : "Esta legenda já aparece." };
  const { cut: _old, ...rest } = m.captions;
  const { hidden: _h, ...bare } = c;
  const cut = hide ? [...(m.captions.cut || []), { ...bare, hidden: true }] : (m.captions.cut || []).filter((x) => x !== c);
  const chunks = restack(hide ? m.captions.chunks.filter((x) => x !== c) : [...m.captions.chunks, bare].sort((a, b) => a.t0 - b.t0));
  return { ...m, captions: cut.length ? { ...rest, chunks, cut } : { ...rest, chunks } };
}

function captionTime(m: PlayerManifest, op: Extract<EditOp, { op: "set_caption_time" }>): Result {
  const snap = snapF(m);
  if (m.captions.mode !== "house") return { refused: "Esta versão é anterior ao visual da casa: as legendas não mudam de tempo aqui." };
  const all = [...m.captions.chunks, ...(m.captions.cut || [])];
  const c = all.find((x) => x.key === op.key);
  if (!c) return { refused: "Legenda não encontrada." };
  if (c.off) return { refused: "A fala desta legenda está fora do vídeo. Traga a fala de volta antes." };
  const body = m.body ?? m.duration;
  let nc: CaptionChunk | null;
  if (!op.reset && op.t0 == null && op.t1 == null && op.lane != null) nc = c; // only its sub-row changes
  else if (op.reset) {
    if (!c.hand) return { refused: "Esta legenda já segue a narração." };
    const v = m.vo.find((x) => x.id === lineOf(c.key));
    const { hand: _h, ...bare } = c;
    const at = capAuto(bare, v, v?.parts?.length ? v.parts : null, body, snap);
    nc = at ? { ...bare, t0: at[0], t1: at[1] } : null;
    if (!at) return { ...m, captions: { ...m.captions, chunks: m.captions.chunks.filter((x) => x !== c), cut: [...(m.captions.cut || []), bare] } };
  } else {
    if (typeof op.t0 !== "number" || typeof op.t1 !== "number") return { refused: "Tempo inválido." };
    const t0 = snap(Math.min(Math.max(0, op.t0), body - MIN_CAP));
    const t1 = snap(Math.min(Math.max(t0 + MIN_CAP, op.t1), body));
    if (t0 < 0 || t1 - t0 < MIN_CAP - 1e-6) return { refused: "A legenda precisa de pelo menos 0,3 s dentro do vídeo." };
    nc = { ...c, t0, t1, hand: true, nat: natOf(c) };
  }
  let others = m.captions.chunks.filter((x) => x !== c);
  if (op.lane != null) { // its sub-row of the Texto track (engine edit_blocks.move_row)
    if (!m.captions.chunks.includes(c)) return { refused: "Esta legenda está fora do vídeo (a fala dela foi aparada)." };
    const it = (x: CaptionChunk): RowItem => ({ id: x.key || "", t0: x.t0, t1: x.t1, lane: x.lane });
    const rows = moveRow([...others.map(it), it(nc!)], c.key || "", op.lane);
    if (!(rows instanceof Map)) return rows;
    others = others.map((x) => (rows.has(x.key || "") ? { ...x, lane: rows.get(x.key || "")! } : x));
    nc = { ...nc!, lane: rows.get(c.key || "")! };
  }
  // same start: in the order of their own places (the engine sorts its list, which is in that order)
  const chunks = restack([...others, nc!].sort((a, b) => a.t0 - b.t0 || natOf(a)[0] - natOf(b)[0]));
  const cut = (m.captions.cut || []).filter((x) => x !== c);
  const { cut: _old, ...rest } = m.captions;
  return { ...m, captions: cut.length ? { ...rest, chunks, cut } : { ...rest, chunks } };
}

/** One op on a manifest. null = can't predict (wait for the engine); {refused} = the engine would refuse it. */
/** delete with gap (main-track magnet off): the scene's place stays, showing the job's black "Vazio" photo. null = the
 *  job has no gap photo yet (the engine makes it on this edit). */
function gapDelete(m: PlayerManifest, k: number): Result {
  const s = m.shots[k];
  if (!s || !Number.isInteger(k)) return { refused: "Cena inválida." };
  const gid = Object.keys(m.sources).find((x) => m.sources[x].gap);
  if (!gid) return null;
  const g = { t0: s.t0, t1: s.t1, src: gid, kind: "photo", audio: "mute", keys: [] } as unknown as PlayerShot;
  return { ...m, shots: m.shots.map((x, i) => (i === k ? g : x)), transitions: (m.transitions || []).filter((x) => x.shot !== k && x.shot !== k + 1) }; // no transition into or out of a gap
}

/** edit_overlay.overlay_to_main: the clip becomes a scene at the cut nearest its start (later scenes move right, as a
 *  library drop on the main track), with its own in-point and sound; it leaves the overlay track. */
/** edit_overlay.gap_place: where a clip of `span` s lands in a gap of `gd` s dropped `want` s after the gap's start ->
 *  [offset, length], or the refusal when the gap is too small. */
export function gapPlace(gd: number, span: number, want: number): [number, number] | string {
  if (span > gd + 1e-3) return `O espaço vazio (${gd.toFixed(1).replace(".", ",")} s) é menor que o clipe (${span.toFixed(1).replace(".", ",")} s). Encurte o clipe ou abra mais espaço.`;
  span = Math.min(span, gd);
  let off = Math.min(Math.max(want, 0), gd - span);
  if (off < MIN_SHOT) off = 0;
  const tl = gd - span - off;
  if (tl > 1e-3 && tl < MIN_SHOT) off = gd - span;
  if (off > 1e-3 && off < MIN_SHOT) { off = 0; span = gd; }
  return [r4(off), r4(span)];
}

function overlayToMain(m: PlayerManifest, id: string, into?: number, t0?: number): Result {
  const list = m.overlays || [];
  const o = list.find((x) => x.id === id);
  if (!o) return { refused: "Clipe da sobreposição não encontrado." };
  const span = r4(o.t1 - o.t0);
  if (span < MIN_SHOT - 1e-6) return { refused: "A cena da faixa principal precisa ter pelo menos 1 s." };
  if (into != null && !(Number.isInteger(into) && m.shots[into] && m.sources[m.shots[into].src]?.gap)) return { refused: "Solte o clipe sobre um espaço vazio da faixa principal." };
  const cuts = [...m.shots.map((s) => s.t0), m.shots[m.shots.length - 1].t1];
  let at = 0;
  cuts.forEach((c, i) => { if (Math.abs(c - o.t0) < Math.abs(cuts[at] - o.t0)) at = i; });
  if (into != null) at = into;
  const rest = list.filter((x) => x.id !== id);
  const m1 = { ...m, overlays: rest.length ? ovRows(rest) : undefined };
  if (into != null) { // the clip at its own length where it was dropped, the rest of the gap stays black
    const p = gapPlace(m.shots[into].t1 - m.shots[into].t0, span, (t0 ?? o.t0) - m.shots[into].t0);
    if (typeof p === "string") return { refused: p };
    const [off, len] = p;
    const vid = draftOf(m1);
    const g = vid[into];
    const gd = g.d;
    const dur = m.sources[o.src]?.dur ?? 0;
    const c: D = o.kind === "clip"
      ? { src: o.src, kind: "clip", d: len, in: r4(Math.max(0, Math.min(o.in ?? 0, dur - len - 0.05))), rate: 1, audio: o.audio, from: null }
      : { src: o.src, kind: "photo", d: len, rate: 1, audio: "mute", from: null };
    const hole = (x: number): D => ({ ...g, d: r4(x), tr: null, from: null });
    const tl = r4(gd - off - len);
    vid.splice(into, 1, ...(off > 1e-3 ? [hole(off)] : []), c, ...(tl > 1e-3 ? [hole(tl)] : []));
    return layout(m1, vid);
  }
  let r = apply(m1, { op: "insert_shot", at, src: o.src, d: span, ripple: true } as EditOp);
  if (!r || isRefused(r)) return r;
  if (o.kind === "clip") {
    r = apply(r, { op: "set_in", k: at, in: o.in ?? 0 } as EditOp);
    if (r && !isRefused(r) && r.shots[at] && r.shots[at].audio !== o.audio) r = apply(r, { op: "set_audio", k: at, mode: o.audio } as EditOp);
  }
  return r;
}

function shotToOverlay(m: PlayerManifest, k: number, gap = false): Result {
  const s = m.shots[k];
  if (!s || !Number.isInteger(k)) return { refused: "Cena inválida." };
  if (m.shots.length === 1 && !gap) return { refused: "O vídeo precisa de pelo menos uma cena na faixa principal." };
  const del = gap ? gapDelete(m, k) : apply(m, { op: "delete", k } as EditOp);
  if (!del || isRefused(del)) return del;
  const list = m.overlays || [];
  const snap = snapF(m);
  const t0 = snap(s.t0), t1 = snap(Math.min(s.t1, m.body ?? m.duration));
  const audio = (["mute", "under_vo", "ambient"].includes(String(s.audio)) ? s.audio : "mute") as OverlayClip["audio"];
  const base: OverlayClip = { id: ovNextId(list), src: s.src, kind: s.kind === "photo" ? "photo" : "clip", t0, t1, audio, row: 0, keys: [] };
  return { ...del, overlays: ovRows([...list, s.kind === "photo" ? base : ovFit(m, base, t0, t1, s.in ?? 0, [])]) };
}

/** edit_color.effective: the grade a shot gets (reel fields, then its own). */
function effGrade(reel: PlayerManifest["color"], own: PlayerManifest["color"]): Record<string, unknown> {
  const g = { ...(reel || {}), ...(own || {}) } as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const f of ["exposure", "contrast", "saturation", "temperature", "lut", "lut_strength"]) if (g[f] != null) out[f] = g[f];
  if (out.lut === "none" || out.lut === "") delete out.lut;
  if (!out.lut) delete out.lut_strength;
  return out;
}

/** After a colour edit: every shot whose effective grade changed gets a grade baked here (liveGrade.ts, the engine's
 *  maths) so the player shows it at once; the engine's own table replaces it when its manifest arrives. A grade that needs
 *  a library LUT the browser has not loaded yet keeps its old picture until the engine answers (the data is asked for). */
function regrade(old: PlayerManifest, m: PlayerManifest): Result {
  const shots = m.shots.map((s, i) => {
    const eff = effGrade(m.color, s.color);
    if (JSON.stringify(eff) === JSON.stringify(effGrade(old.color, old.shots[i]?.color))) return s;
    const { cgrade: _g, ...rest } = s;
    if (!eff.lut && !["exposure", "contrast", "saturation", "temperature"].some((f) => eff[f])) return rest;
    if (eff.lut && !hasCube(String(eff.lut))) { wantCube(String(eff.lut)); return s; }
    return { ...rest, cgrade: { ...eff, key: gradeKey(eff), table: "", live: true } } as PlayerShot;
  });
  return { ...m, shots };
}

export function apply(m: PlayerManifest, op: EditOp): Result {
  try {
    const tr = trackOfOp(m, op);
    if (tr && m.tracks?.[tr as keyof typeof m.tracks]?.locked) {
      return { refused: `A trilha ${TRACK_PT[tr]} está bloqueada. Desbloqueie o cadeado para editar.` };
    }
    const bl = blockLocked(m, op); // one block locked by hand (set_block): its edits are refused
    if (bl) return { refused: bl };
    if (op.op === "delete" && op.gap) return gapDelete(m, op.k);
    if (SHOT_OPS.has(op.op)) {
      const vid = draftOf(m);
      opOn(m, vid, op);
      const out = layout(m, vid);
      if (op.op === "set_speed" && out.shots[op.k]) { // the inspector reads the raw setting (hand.speed), not only the length
        const sh = out.shots[op.k];
        const hand = { ...(sh.hand || {}) };
        const rate = Math.round(op.rate * 1000) / 1000;
        if (Math.abs(rate - 1) < 1e-6) delete hand.speed;
        else hand.speed = { rate, keep_pitch: op.keep_pitch ?? sh.hand?.speed?.keep_pitch ?? true };
        const n = { ...sh, hand: Object.keys(hand).length ? hand : undefined };
        if (!n.hand) delete n.hand;
        return { ...out, shots: out.shots.map((x, i) => (i === op.k ? n : x)) };
      }
      return out;
    }
    switch (op.op) {
      case "set_track": {
        const cur = m.tracks?.[op.track] || {};
        const next = { ...cur };
        (["hidden", "locked", "muted"] as const).forEach((f) => { if (op[f] !== undefined) next[f] = op[f]; });
        return { ...m, tracks: { ...(m.tracks || {}), [op.track]: next } };
      }
      case "update_layer": {
        const L = (m.layers || []).find((x) => x.id === op.id);
        if (!L) return { refused: "Camada não encontrada." };
        const keys = Object.keys(op).filter((k) => k !== "op" && k !== "id");
        if (L.kind === "element" && keys.length && keys.every((k) => k === "x" || k === "y" || k === "scale") && L.bbox
          && (op.x ?? 0) !== null && (op.y ?? 0) !== null) { // a Prévia move / scale: same box maths as the engine
          const [b0, b1, b2, b3] = L.bbox;
          const cx = (b0 + b2) / 2, cy = (b1 + b3) / 2;
          const s2 = clamp(Number(op.scale ?? L.scale), 0.25, 3), k = s2 / L.scale;
          const nx = op.x !== undefined ? clamp(Number(op.x), 0, 1) * W : cx, ny = op.y !== undefined ? clamp(Number(op.y), 0, 1) * H : cy;
          const n = { ...L, scale: s2, x: nx - (cx - L.x) * k, y: ny - (cy - L.y) * k, placed: "hand",
            bbox: [nx + (b0 - cx) * k, ny + (b1 - cy) * k, nx + (b2 - cx) * k, ny + (b3 - cy) * k] } as typeof L;
          return { ...m, layers: (m.layers || []).map((x) => (x.id === op.id ? n : x)) };
        }
        if (keys.some((k) => k !== "t0" && k !== "t1" && k !== "lane")) return updateTextLayer(m, op); // a text's look is drawn here; text / params / place: the engine
        const body = m.body ?? m.duration;
        const t0 = clamp(Number(op.t0 ?? L.t0), 0, body);
        const t1 = clamp(Number(op.t1 ?? L.t1), 0, body);
        if (t1 - t0 < (L.kind === "text" ? 0.3 : 1) - 1e-6) return null;
        const dt = t0 - L.t0;
        const moved = Math.abs(t1 - t0 - (L.t1 - L.t0)) < 1e-6; // a move keeps the length; a trim changes it
        const n = { ...L, t0, t1 } as typeof L;
        if (n.kind === "text") {
          n.cap = { ...n.cap, chunks: n.cap.chunks.map((c) => (moved ? { ...c, t0: c.t0 + dt, t1: c.t1 + dt } : { ...c, t0, t1 })) };
        }
        let layers = (m.layers || []).map((x) => (x.id === op.id ? n : x));
        if (op.lane != null) { // its sub-row among the layers of its track; the stacking order follows the rows (edit_text.set_lane)
          const it = (x: (typeof layers)[number]): RowItem => ({ id: x.id, t0: x.t0, t1: x.t1, lane: x.lane });
          const pool = layers.filter((x) => x.kind === L.kind);
          // an element's lane is the row it was dropped on among ALL the blocks of the Elementos track (look pieces
          // included), not among the layers alone (engine edit_text.set_lane); text layers keep the layers-only rows
          let laned: typeof pool;
          if (L.kind === "element") {
            const ln = Number(op.lane);
            if (!Number.isInteger(ln) || ln < 0 || ln >= MAX_ROWS) return { refused: `Linha inválida (até ${MAX_ROWS} linhas nesta trilha).` };
            laned = pool.map((x) => (x.id === L.id ? { ...x, lane: ln } : x));
          } else {
            const rows = moveRow(pool.map(it), L.id, Number(op.lane));
            if (!(rows instanceof Map)) return rows;
            laned = pool.map((x) => (rows.has(x.id) ? { ...x, lane: rows.get(x.id)! } : x));
          }
          const shown = packRows(laned.map(it));
          const zs = laned.map((x) => x.z).sort((a, b) => b - a);
          const order = laned.map((x, i) => ({ x, i })).sort((p, q) => shown.get(p.x.id)! - shown.get(q.x.id)! || q.x.z - p.x.z || p.i - q.i);
          const next = new Map(order.map(({ x }, j) => [x.id, { ...x, z: zs[j] }]));
          layers = layers.map((x) => next.get(x.id) ?? x);
        }
        return { ...m, layers };
      }
      case "delete_layer":
        return { ...m, layers: (m.layers || []).filter((x) => x.id !== op.id) };
      case "add_text":
      case "add_element":
        return addLayer(m, op);
      case "add_fx": case "update_fx": case "delete_fx": case "dup_fx":
        return fxOp(m, op);
      case "set_block":
        return setBlock(m, op);
      case "set_color": { // edit_color: the given fields replace the grade's (null clears one); reset starts from none
        const num = (f: string, x: unknown) => { // the engine's _num: clamped, 2 decimals
          if (typeof x !== "number" || !Number.isFinite(x)) return no("Valor de cor inválido.");
          const [lo, hi] = f === "lut_strength" ? [0, 1] : [-100, 100];
          return Math.round(Math.min(hi, Math.max(lo, x)) * 100) / 100;
        };
        const grade = (cur: PlayerManifest["color"]) => {
          const n: Record<string, unknown> = op.reset ? {} : { ...(cur || {}) };
          for (const f of GRADE_F) if (op[f] !== undefined) { if (op[f] === null) delete n[f]; else n[f] = f === "lut" ? op[f] : num(f, op[f]); }
          return n as NonNullable<PlayerManifest["color"]>;
        };
        if (op.all) { // the reel grade (edit_color, all): null / 0 / "none" remove a field; no slider and no LUT = no grade
          const n: Record<string, unknown> = op.reset ? {} : { ...(m.color || {}) };
          for (const f of GRADE_F) {
            if (op[f] === undefined) continue;
            const x = op[f] === "" ? null : f === "lut" || op[f] === null ? op[f] : num(f, op[f]);
            if (x == null || x === "none" || (f !== "lut" && f !== "lut_strength" && x === 0)) delete n[f]; else n[f] = x;
          }
          const any = ["exposure", "contrast", "saturation", "temperature", "lut"].some((f) => !!n[f]);
          const { color: _c, ...rest } = m;
          return regrade(m, any ? { ...rest, color: n as NonNullable<PlayerManifest["color"]> } : rest);
        }
        if (typeof op.k !== "number" || !m.shots[op.k]) return { refused: "Cena inválida." };
        return regrade(m, { ...m, shots: m.shots.map((s, i) => {
          if (i !== op.k) return s;
          const { color: _old, ...rest } = s;
          const c = grade(_old);
          return Object.keys(c).length ? { ...rest, color: c } : rest;
        }) });
      }
      case "set_graphic_box":
        return graphicBox(m, op);
      case "split_watermark": case "set_watermark_span": case "delete_watermark_span":
        return wmPieces(m, op);
      case "split_layer":
        return splitLayer(m, op);
      case "set_caption_time":
        return captionTime(m, op);
      case "set_caption_text":
        return captionText(m, op);
      case "update_overlay":
      case "delete_overlay":
      case "split_overlay":
      case "dup_overlay":
        return overlayOp(m, op);
      case "group": {
        const mem = [...new Set(op.members)];
        if (mem.length < 2) return { refused: "Selecione pelo menos dois blocos para agrupar." };
        const gs = (m.groups || []).map((g) => ({ ...g, members: g.members.filter((x) => !mem.includes(x)) }));
        const n = Math.max(0, ...(m.groups || []).map((g) => Number(g.id.slice(1)) || 0)) + 1;
        const name = String(op.name || "").trim().slice(0, 40) || `Grupo ${n}`;
        return { ...m, groups: [...gs, { id: `g${n}`, name, members: mem }].filter((g) => g.members.length >= 2) };
      }
      case "ungroup": {
        if (!(m.groups || []).some((g) => g.id === op.id)) return { refused: "Grupo não encontrado." };
        return { ...m, groups: (m.groups || []).filter((g) => g.id !== op.id) };
      }
      case "rename_group": {
        if (!(m.groups || []).some((g) => g.id === op.id)) return { refused: "Grupo não encontrado." };
        if (!String(op.name || "").trim()) return { refused: "O grupo precisa de um nome." };
        return { ...m, groups: (m.groups || []).map((g) => (g.id === op.id ? { ...g, name: String(op.name).trim().slice(0, 40) } : g)) };
      }
      case "add_overlay": // the engine picks the in-point, sound and place of a new clip
      case "separate_broll": // this changes the main track too: the engine answers
        return null;
      case "overlay_to_main":
        return overlayToMain(m, op.id, op.into, op.t0);
      case "shot_to_overlay": // edit_overlay.shot_to_overlay: the scene leaves the main track (as Excluir) and sits on the overlay track over the same time
        return shotToOverlay(m, op.k, !!op.gap);
      case "place_vo":
        return placeVo(m, op);
      case "split_vo":
        return splitVo(m, op);
      case "delete_vo": {
        const v = m.vo.find((x) => x.id === op.id);
        if (!v) return { refused: "Fala não encontrada." };
        if (v.off) return { refused: "Esta fala já está fora do vídeo." };
        const parts = voParts(v);
        if (!Number.isInteger(op.part) || op.part < 0 || op.part >= parts.length) return { refused: "Trecho da fala não encontrado." };
        if (parts.length < 2) { // its only block: the line leaves the timeline and stays in the script
          if (spineBlocks(m).every((b) => !b.bite && b.id === v.id)) return { refused: "O vídeo precisa de pelo menos uma fala: é a narração que define onde ele termina." };
          return voOff(m, v.id);
        }
        return voWith(m, v.id, parts.filter((_, j) => j !== op.part));
      }
      case "reset_vo": {
        const v = m.vo.find((x) => x.id === op.id);
        if (!v) return { refused: "Fala não encontrada." };
        if (v.off) return voOn(m, v.id); // back on the timeline with its captions
        if (!v.parts?.length || !v.nat) return { refused: "Esta fala já está no lugar original." };
        if (m.cuts !== "manual") return null;
        const nat = v.nat;
        // its own place may be taken by a neighbour that was moved: the engine then pushes it later (not guessed here)
        if (spineBlocks(m).some((b) => b.id !== v.id && b.t0 < nat[1] - 1e-6 && nat[0] < b.t1 - 1e-6)) return null;
        return voWith(m, v.id, null);
      }
      case "place_music":
      case "split_music":
      case "dup_music":
      case "delete_music":
        return musicOp(m, op);
      case "add_music":
        return addMusic(m, op);
      case "set_music_kf":
        return musicKf(m, op);
      case "place_sfx":
      case "delete_sfx":
        return sfxOp(m, op);
      case "set_graphic": {
        if (op.on) return null;
        const lk = m.look;
        if (!lk) return null;
        return {
          ...m, look: {
            ...lk, graphics: (lk.graphics || []).filter((g) => g.id !== op.id),
            items: (lk.items || []).map((x) => (x.id === op.id ? { ...x, on: false } : x)),
            ...(op.id === "end_card" ? { end_card: null } : {}), ...(op.id === "cover" ? { cover: null } : {}),
          },
        } as PlayerManifest;
      }
      case "set_transform": return setTransform(m, op);
      case "set_framing": return setFraming(m, op);
      case "set_animation": return setAnimation(m, op);
      case "set_volume":
      case "set_fade": return setMix(m, op);
      case "set_duck": return setDuck(m, op);
      case "set_audio_duck": return setAudioDuck(m, op);
      case "set_blend": return setBlend(m, op);
      case "set_look_params": return setLookParams(m, op);
      case "set_text_style": return setTextStyle(m, op);
      default:
        return null;
    }
  } catch (e) {
    if (e instanceof Refuse) return { refused: e.message };
    return null;
  }
}

/** CapCut Q / W: trim away the part of the clip under the playhead that is left (Q) or right (W) of it, and the
 *  shots after it close up (trim_shot ripples). Split + delete didn't do this: the engine fills a deleted gap by
 *  stretching the previous shot (AQTS QA 2026-11-12). Returns the op, or a pt-BR reason it can't. */
export function cutAtPlayhead(m: PlayerManifest, t: number, side: "left" | "right"): EditOp | string {
  const k = m.shots.findIndex((x) => t > x.t0 + 0.05 && t < x.t1 - 0.05);
  if (k < 0) return "Coloque o cursor dentro de uma cena.";
  const s = m.shots[k];
  const keep = side === "left" ? s.t1 - t : t - s.t0;
  if (keep < 1 - 1e-6) return "O trecho que sobra ficaria com menos de 1 s.";
  if (s.kind !== "clip") return { op: "trim_shot", k, d: Math.round(keep * 1000) / 1000 };
  const rate = s.rate ?? 1;
  const i0 = s.in ?? 0;
  const o0 = s.out ?? i0 + (s.t1 - s.t0) * rate;
  const at = i0 + (t - s.t0) * rate; // the clip second under the playhead
  return side === "left"
    ? { op: "trim_shot", k, in: Math.round(at * 1000) / 1000, out: o0 }
    : { op: "trim_shot", k, in: i0, out: Math.round(at * 1000) / 1000 };
}

/** Scenes that are in the edit but past the narration end (resolve leaves them out of the reel; the draft keeps them,
 *  so undo, or room made elsewhere, brings them back). An edit that raises this pushed end scenes off the reel. */
export const outside = (m: PlayerManifest | null | undefined): number =>
  m && m.cuts === "manual" && Array.isArray(m.draft_d) ? Math.max(0, m.draft_d.length - m.shots.length) : 0;

/** A batch, in order (all must be predictable; a refusal stops it). */
export function applyAll(m: PlayerManifest, ops: EditOp[]): Result {
  let cur: PlayerManifest = m;
  for (const op of ops) {
    const r = apply(cur, op);
    if (!r || isRefused(r)) return r;
    cur = r;
  }
  return cur;
}

/** For the timeline: a shot's real duration in a drop (library ghost): photo 3 s, clip its best scene up to 5 s. */
export function dropLength(m: PlayerManifest, src: string): number {
  const it = m.sources[src];
  if (!it) return 3;
  if (it.kind === "photo") return 3;
  const dur = it.dur ?? 3;
  const best = Math.max(0, ...(it.scenes || []).map((s) => s.t1 - s.t0));
  return r4(clamp(Math.min(best || dur, 5), MIN_SHOT, Math.max(MIN_SHOT, dur - 0.1)));
}
