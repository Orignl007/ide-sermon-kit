/** Studio timeline v2 (planning/TIMELINE-V2.md §3.4): one canvas, drawn only for the visible range, with DOM only for
 * the track headers, the playhead and the tooltip. Revisar: Notas + Vídeo. Editar: Vídeo / Narração / Música. Avançado:
 * Texto/Legendas, Elementos, Ajuste de cor, Vídeo, Narração, Música, each with lock / eye / mute (engine set_track).
 *
 * Every drag previews its result live with the timeline core (tlcore.ts: the engine's own rules) and sends ONE op on
 * mouse-up: library drop = ghost + insertion line + the clips sliding apart (insert_shot ripple; on the middle of a
 * clip = swap), reorder (move_shot), edge trims with the edge frame in the viewer and a ±duration tooltip (trim_shot,
 * ripple; Alt = move the cut, move_cut), overlay layers move / trim in time (update_layer), transitions dropped on a cut.
 * Snapping (N) to cuts, the playhead, narration lines and layer edges with a guide line; hover skims the viewer (the
 * playhead stays put); ruler scrub; Ctrl+wheel zoom around the cursor, wheel scroll, Shift+Z fit, edge auto-scroll;
 * click / Shift+click / marquee selection.
 * CapCut parity (2026-11-13): right-click reports what is under the cursor (onMenu); the colour track holds filter /
 * adjustment clips (consecutive shots with the same own grade) that move and stretch cut by cut (set_color batch);
 * the logo is a clip on Elementos; overlapping Texto / Elementos items sit in sub-rows (lanes); a transition is a
 * box as wide as its duration with draggable edges; Texto / Elementos / Música drop from the library; several
 * selected clips move as one block (move_shot batch). */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ClipDuck, ColorGrade, EditOp, MusicBlock, Note, PlayerManifest, PlayerShot, TrackName, TransitionType, VolPoint } from "../api";
import { isDemo, DEMO_NOTE } from "../../lib/demo";
import { uploads } from "./uploadTray";
import { Icon } from "../ui";
import { clamp, fmt, fmt1, type Sel } from "./controls";
import { frames, libDrag, STEP } from "./frames";
import type { EdlPlayer } from "./player";
import { gapOp, magnetOn, setMagnet, useMagnet } from "./magnet";
import { gapPlace } from "./tlcore";
import { LOCKED_MSG, MIN_FX } from "./tlFx";
import { apply, applyAll, cutAtPlayhead, dropLength, DUCK_RANGE, duckEnv, envAt, freeSlot, isRefused, kfAt, kfShown, laneOf, MAX_LANES, MAX_ROWS, MIN_CAP, MIN_GFX, MIN_SFX, MIN_SHOT, MIN_VO, MIN_WM, musLanes, musMin, outside, packRows, sfxDur, sfxEnd, spineBlocks, TEMP_ID, voDur, voParts, voRoom, wmId, wmSeg } from "./tlcore";
import { defaultText, DRAG_EL, DRAG_FX, DRAG_LUT, DRAG_MEDIA, DRAG_MUSIC, DRAG_TEXT, DRAG_TRANS, gradeKey, shotName, transLabel, typing, type MenuHit, type OnMenu } from "./util";

export type Mode = "review" | "edit" | "adv";
type TrackKey = "notes" | TrackName;
const TRACK: Record<TrackKey, { n: string; i: string; eye?: boolean; mute?: boolean; main?: boolean }> = {
  notes: { n: "Notas", i: "sticky_note_2" },
  text: { n: "Texto", i: "title", eye: true },
  elements: { n: "Elementos", i: "category", eye: true },
  fx: { n: "Efeitos", i: "auto_awesome", eye: true },
  overlay: { n: "Sobreposição", i: "layers", eye: true, mute: true },
  color: { n: "Cor", i: "tune", eye: true },
  video: { n: "Vídeo", i: "movie", eye: true, mute: true, main: true },
  narration: { n: "Narração", i: "mic", mute: true },
  music: { n: "Música", i: "music_note", mute: true },
};
const MODE_TRACKS: Record<Mode, TrackKey[]> = {
  review: ["notes", "video"], edit: ["fx", "overlay", "video", "narration", "music"], adv: ["text", "elements", "fx", "color", "overlay", "video", "narration", "music"],
};
const RULER = 22;
const REELBAR = 11; // px: the labelled whole-reel grade bar above the filter clips
const ZMIN = 0.5; // zoom out past "fit" (the reel then takes half the width)
const LANE = 22; // px per sub-row of a Texto / Elementos track whose items overlap in time
const MLANE = 44; // px per lane of the music track (tall enough to draw a volume line with points)
/** Phill 2026-11-26 (CapCut): a clip with sound shows its pictures on top and a thin strip of its waveform under them;
 *  its ducking curve and points sit on that strip. AUD = the strip's height; a box shorter than AUD_MIN has none. */
const AUD = 22;
const AUD_MIN = 50;
const DUCK_DB = 30; // the curve's scale: 0 dB at the top of the strip, -30 dB (or deeper) at its bottom
/** A grab point of a ducking curve: a corner (1-4), or 5 = the low stretch (x .. x2, dragged up / down). a / b = the
 *  clip's box: at a cut the clip under the cursor wins. */
type DuckHit = { x: number; y: number; target: string; which: 1 | 2 | 3 | 4 | 5; d: ClipDuck; scale: number; x2?: number; a: number; b: number };
const SLANE = 22; // px: the "Efeitos sonoros" sub-row of the music track (the look's entrance sounds)
const KF_VIS: [number, number] = [-24, 6]; // dB the volume line shows from the bottom to the top of a block: about 1 px per dB (dragged below the bottom = silence)
const FADE_MAX = 10; // s (engine edit_color.FADE_MAX)
const PAD_R = 40; // px of room after the end
const EDGE = 6; // px: grab zone of a clip edge
const TRIM_BESIDE = 9; // px: trim zone on each side of a transition box, in the box's band (the box covers the cut there)
const TR_H = 16; // px: height of a transition box; it sits in the lower part of the clip row (CapCut)
const TR_BAND = 24; // px from the bottom of the clip row: where the transition boxes are hit-tested first; above it, the cut's edges trim
const SNAP_PX = 8;
const TR_MIN = 18; // px: narrowest transition box (keeps its glyph readable)
const TDUR: [number, number] = [0.2, 1.5]; // transition length on the timeline: the inspector's slider limits
const C = {
  fx: "#7A3B55", // an effect block (vignette); a filter block uses the colour clips' teal
  bg: "#151A22", line: "rgba(255,255,255,.06)", ruler: "#5E6878", ink: "#E8ECF2", dim: "#8F98A8",
  cap: "#463C7A", txt: "#5A4A9A", gfx: "#7A4A1E", el: "#8A5A24", ov: "#2D5B7A", wm: "#4A5568", col: "#1E5E5A", vid: "#222C3A", vo: "#285A82", mus: "#1F4F55", sfx: "#33486B",
  orange: "#E46C14", teal: "#2C9C94", tealL: "#5FD0C7", amber: "#FCAC34", sel: "#FFFFFF", note: "#E46C14",
};
/** A drag on something that can't move does nothing; this says why (one toast per drag). Captions, narration and
 *  music are blocks that move and trim (the shared block drag below). */
const FIXED: Record<string, string> = {
  gfx: "Este gráfico fica preso ao corte dele. Para tirá-lo, use Excluir.",
  end_card: "A cartela final fica sempre no fim do vídeo.",
};
/** A text / element / caption dropped below the last row of its kind when it is already alone on that row. */
const ALONE = "Este bloco já está sozinho na última linha do tipo dele: uma linha nova ficaria igual.";
/** A block dragged straight up or down that has no other row to go to: why (said on release). */
const VERT: Record<BK, string> = {
  lay: "Este bloco já está na primeira linha do tipo dele. Para criar outra linha, arraste-o para baixo da última.",
  cap: "Esta legenda já está na primeira linha das legendas (as linhas de cima são dos textos). Para criar outra linha, arraste-a para baixo da última.",
  gfx: "As peças do visual têm ordem fixa na tela (a logo atrás, as cartelas na frente): elas só mudam de tempo. Para empilhar algo à mão, use um elemento.",
  vo: "A narração tem uma linha só: uma fala de cada vez. Arraste para os lados para mudar o tempo.",
  mus: "Não há outra faixa de áudio nessa direção: arraste o bloco para baixo da última faixa para criar uma.",
  ov: "Este clipe já está na primeira linha da sobreposição. Para criar outra linha, arraste-o para baixo da última.",
  sfx: "Os efeitos sonoros do visual ficam na linha deles. Arraste para os lados para mudar o tempo.",
  fx: "Este efeito já está na primeira linha. Para criar outra linha, arraste-o para baixo da última.",
};
const RO_MSG = "Esta versão não pode ser editada agora.";
const lockMsg = (k: TrackKey) => `A trilha ${TRACK[k].n} está bloqueada. Desbloqueie o cadeado para editar.`;

/** A part of the selected music block under the cursor: one of its volume points (i = index in kfShown), its volume
 *  line (a click adds a point) or a fade handle. */
type Part = { kind: "kf"; i: number } | { kind: "line" } | { kind: "fade"; side: "in" | "out" };
type Hit =
  | { kind: "shot"; k: number; edge: "L" | "R" | null }
  | { kind: "layer"; id: string; edge: "L" | "R" | null }
  | { kind: "block"; bk: BK; id: string; edge: "L" | "R" | null; sel: Sel; part?: Part } // a caption / narration / music / sound block
  | { kind: "sel"; sel: Sel; t0: number; edge?: "L" | "R" | null } // edge: of a look piece that trims (a card, a graphic, the logo)
  | { kind: "trans"; k: number; edge: "L" | "R" | null }
  | { kind: "col"; a: number; b: number; k: number; edge: "L" | "R" | null } // a colour clip: shots a..b
  | { kind: "note"; t: number }
  | { kind: "empty"; track: TrackKey | null }
  | { kind: "ruler" };

type Drag =
  | { mode: "scrub" }
  | { mode: "move"; k: number; ks: number[]; grab: number; x: number; to: number; started: boolean; x0: number; ops: EditOp[]; up?: string; blind?: boolean } // up = the overlay clip id it becomes (dragged up onto Sobreposição); blind = the move can't be predicted here (the engine answers)
  | { mode: "trim"; k: number; side: "L" | "R"; x0: number; t0: number; t1: number; nd: number; op: EditOp | null; roll: boolean; cutT?: number; gdx: number }
  // the one move / trim drag of everything that is a block in time (blk): text and element layers, the look's cards,
  // graphics and logo, caption, narration, music and sound blocks. grp = the blocks that move together (the
  // multi-selection); ops = what a release sends; bump = why the block stopped short of the cursor, vert = why a drag
  // straight up or down changes nothing (both said on release)
  | { mode: "layer"; id: string; side: "L" | "R" | null; x0: number; t0: number; t1: number; n0: number; n1: number; started: boolean;
      blk: Blk; grp?: Blk[]; ops?: EditOp[]; bump?: string; vert?: string; y0?: number; down?: number } // down = the scene an overlay clip becomes (dragged onto the main track)
  // a volume point of music block k dragged in time and dB (pts = the block's shown points as they are now; off = dragged
  // off the block: released there, the point is removed); a fade handle dragged (v = the fade's length, s)
  | { mode: "kf"; k: number; i: number; pts: VolPoint[]; started: boolean; added: boolean; off: boolean; x0: number; y0: number; op: EditOp | null }
  | { mode: "fade"; k: number; side: "in" | "out"; x0: number; v0: number; v: number }
  // a point of a clip's ducking curve (1 = fade down starts, 2 = fully down, 3 = fade up starts, 4 = back up): its shape
  | { mode: "duck"; target: string; which: 1 | 2 | 3 | 4 | 5; d: ClipDuck; x0: number; y0: number; scale: number; started: boolean; op: EditOp | null }
  | { mode: "col"; a: number; b: number; k: number; side: "L" | "R" | null; x0: number; na: number; nb: number; started: boolean }
  | { mode: "tdur"; k: number; type: TransitionType; at: number; dur0: number; dur: number; x0: number; side: "L" | "R" }
  | { mode: "marquee"; x0: number; y0: number; x1: number; y1: number; add: boolean }
  | { mode: "fixed" } // a drag that can't do anything (its toast was shown), or one cancelled with Esc
  | { mode: "press"; x0: number; y0: number; hit: Hit; shift: boolean; ctrl: boolean };

/** A library drag over the timeline. ghost = where a text / element would land; lutKs = shots a filter lands on
 *  (null = the whole reel); block = why the drop can't apply (said on drop). */
type Lib = {
  src: string | null; trans: string | null; x: number; over: boolean; swapK?: number; cutK?: number;
  lut?: string; lutKs?: number[] | null; ghost?: { track: "text" | "elements" | "overlay"; t0: number; t1: number; label: string; lane?: number };
  music?: boolean; block?: string | null;
  /** An effect / filter from the Efeitos tab (or a LUT dragged onto the Efeitos track) over the timeline: where it would land (lane null = the first row free). */
  fxGhost?: { t0: number; t1: number; lane: number | null; label: string; vignette: boolean };
  /** An Áudio item over the music track: musK = the block it would replace; add = the block it would add (the preview holds it). */
  musK?: number; add?: { asset: string; t0: number; lane?: number; dur: number };
};
/** Files dragged in from the computer (Tiago 2026-12-05, CapCut): where they land. video = inserted at the cut `at`;
 *  overlay / music = from t0. block = why the drop can't apply (said on drop). */
type FileGhost = { track: "video" | "overlay" | "music"; t0: number; t1: number; at?: number; lane?: number; label: string; block?: string | null };
/** What the editor answers once a dropped file is uploaded: a media source (now also in Mídia) or an audio asset. */
export type FileUp = { kind: "media"; src: string; entry: PlayerManifest["sources"][string] } | { kind: "audio"; asset: string; dur: number };
const MEDIA_FILE = /\.(jpe?g|png|heic|mp4|mov)$/i;
const AUDIO_FILE = /\.(mp3|wav|m4a|aac|ogg)$/i;
const FILE_CAP = (f: File) => (AUDIO_FILE.test(f.name) ? 60 : /\.(mp4|mov)$/i.test(f.name) ? 2048 : 30) * 2 ** 20; // the server's caps
const fileNames = (fs: File[]) => `${fs.slice(0, 3).map((f) => f.name).join(", ")}${fs.length > 3 ? ` e mais ${fs.length - 3}` : ""}`;
/** The Áudio item being dragged from the library (set on dragstart): its length, kind and name (the timeline's ghost). */
export const audioDrag: { dur: number; kind: "music" | "sfx" | "upload"; title: string } = { dur: 0, kind: "music", title: "" };

export default function Timeline({ mode, man, thumbs, notes, sel, setSel, t, timeRef, seek, pause, edit, busy, canUndo, canRedo,
  capaUrl, onCapa, go, onPick, player, multiRef, multiLRef, onMulti, playing, onMenu, toast, blockRef, groupRef, live: liveOp, onKeys, onFile }: {
  mode: Mode; man: PlayerManifest; thumbs: Record<string, string>; notes: Note[]; sel: Sel; setSel: (s: Sel) => void; t: number;
  timeRef: React.MutableRefObject<((t: number) => void) | null>; seek: (t: number) => void; pause: () => void;
  edit: (ops: EditOp[]) => void; busy: boolean; canUndo: boolean; canRedo: boolean; capaUrl: string | null; onCapa: () => void;
  /** A control being dragged: the player plays the result now, nothing saved (ReviewEditor.live; null = drag over). */
  live?: (ops: EditOp[] | null) => void;
  /** Everything selected, of every kind ("vid:<k>", "ov:<id>", "cap:<key>", "lay:<id>", ...): the Inspector edits what
   *  they share (MultiPanel). Called when it changes. */
  onKeys?: (keys: string[]) => void;
  go: (where: string) => void; onPick: (k: number, r: DOMRect) => void; player: () => EdlPlayer | null;
  multiRef: React.MutableRefObject<number[]>; onMulti?: (n: number) => void; playing: boolean;
  /** Ctrl+click on text / element layers: the multi-selected layer ids, for the editor shell (Delete, Ctrl+C / X / V / D). */
  multiLRef?: React.MutableRefObject<string[]>;
  onMenu?: OnMenu; toast?: (text: string, tone?: "ok" | "bad" | "info") => void;
  /** Filled here for the editor shell (the one owner of Delete / Ctrl+B / Ctrl+D): what the command does to a selected
   *  narration / music / sound block. true = handled (done, or refused with a toast). */
  blockRef?: React.MutableRefObject<((what: "delete" | "split" | "duplicate") => boolean) | null>;
  /** Filled here: Ctrl+G groups the selected blocks of any track, Ctrl+Shift+G dissolves the selected block's group. */
  groupRef?: React.MutableRefObject<((what: "group" | "ungroup") => boolean) | null>;
  /** A file dropped from the computer: upload it the way Mídia / Áudio do (it shows there too) and say what it became. */
  onFile?: (f: File, onProgress: (sent: number, total: number) => void) => Promise<FileUp>;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const headRows = useRef<HTMLDivElement>(null);
  const vbar = useRef<HTMLDivElement>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  const ph = useRef<HTMLDivElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const [zoom, setZoomS] = useState(1);
  const [snap, setSnap] = useState(true);
  const magnet = useMagnet();
  // each track's height, as a factor (CapCut: drag the bottom of a track header). Per viewer, kept in this browser
  const [hs, setHsS] = useState<Partial<Record<TrackKey, number>>>(() => { try { return JSON.parse(localStorage.getItem("studio.trackH") || "{}"); } catch { return {}; } });
  const setHs = (k: TrackKey, v: number | null) => setHsS((o) => {
    const n = { ...o };
    if (v == null || Math.abs(v - 1) < 0.04) delete n[k]; else n[k] = Math.round(clamp(v, 0.6, 4) * 100) / 100;
    try { localStorage.setItem("studio.trackH", JSON.stringify(n)); } catch { /* private window: the size lasts this visit */ }
    return n;
  });
  // hover skim (the viewer follows the mouse over the timeline): off unless switched on; the choice stays in this browser
  const [skim, setSkimS] = useState(() => { try { return localStorage.getItem("studio.skim") === "on"; } catch { return false; } });
  const setSkim = (v: boolean) => { setSkimS(v); try { localStorage.setItem("studio.skim", v ? "on" : "off"); } catch { /* private window: lasts this visit */ } };
  const [, setTick] = useState(0);
  const editable = mode !== "review" && !busy;
  const ts = man.tracks || {};
  const lanes = useMemo(() => packLanes(man), [man]);
  const mus = useMemo(() => musicRows(man), [man]);
  const fxN = useMemo(() => Math.max(1, ...(man.fx || []).map((x) => x.row + 1)), [man.fx]); // rows of the Efeitos track
  // a track with nothing on it is not drawn (the main video, Narração and the notes always are); while something that
  // belongs on it is dragged over the timeline (or a scene is pulled up), an empty drop row shows so it can be made
  const [zone, setZone] = useState<TrackKey | null>(null);
  const tracks = useMemo(() => MODE_TRACKS[mode].filter((k) => k === zone || !(
    k === "text" ? !lanes.text.length : k === "elements" ? !lanes.el.length : k === "overlay" ? !lanes.ov.length
    : k === "fx" ? !(man.fx || []).length : k === "color" ? !reelGrade(man) && !colClips(man).length : k === "music" ? !man.music.length && !mus.sfx : false)), [mode, zone, lanes, man, mus]);
  // everything the drawing reads lives in refs: a drag never re-renders React
  const S = useRef({
    w: 800, h: 200, sx: 0, sy: 0, fromBot: 0, totalH: 0, zoom: 1, snap: true, skim: true, hoverX: null as number | null, hoverY: 0, t: 0,
    zone: null as TrackKey | null, // an empty track shown as a drop row (setZone)
    drag: null as Drag | null, lib: null as Lib | null, preview: null as PlayerManifest | null, guide: null as number | null,
    files: null as FileGhost | null, pend: null as FileGhost | null, // files from the computer: where they'd land / the one uploading
    multi: new Set<number>(), multiL: new Set<string>(), anchor: -1, dirty: true,
    // selected caption / narration / music blocks ("<kind>:<id>"), the last one clicked, the hovered one
    multiB: new Set<string>(), anchorB: "", hov: "",
    inside: "" as string, // the group whose blocks are edited one by one (double click went inside)
    kfSel: null as { k: number; s: number } | null, // the volume point last clicked (Delete removes it)
    imgs: new Map<string, HTMLImageElement>(), autoV: 0, cursor: "default",
    shownLane: "", // the selected layer's lane last scrolled into view
    // waveforms: the last peaks seen per file (a volume edit gives the file a new version the player decodes later, or
    // never while its track is muted; the old shape stands in), and redraw retries while one is still missing
    pk: new Map<string, Float32Array>(), pkMiss: false, pkTries: 0,
    waiting: false, waitAt: 0, // an element still being prepared by the engine is on screen (its hatch is animated)
    duckHits: [] as DuckHit[], // the ducking points drawn this frame (content coordinates), for the press
    mix: false, // a Ctrl+click joined items of different kinds: the next selection sync keeps every set
    keysSig: "", // the selection last published (onKeys)
  });
  const st = S.current;
  st.zoom = zoom; st.snap = snap; st.skim = skim;
  /** The multi-selection for the editor shell: the ref (read by Delete / copy) and a count that re-renders the Inspector. */
  const pub = (ks: number[]) => { multiRef.current = ks; onMulti?.(ks.length > 1 ? ks.length : st.multiL.size > 1 ? st.multiL.size : 0); };
  /** The layer multi-selection for the editor shell (scenes and layers are never multi-selected together). */
  const pubL = (ids: string[]) => { st.multiL = new Set(ids); if (multiLRef) multiLRef.current = ids; onMulti?.(ids.length > 1 ? ids.length : st.multi.size > 1 ? st.multi.size : 0); };
  const live = useRef({ man, sel, tracks, thumbs, notes, mode, editable });
  live.current = { man, sel, tracks, thumbs, notes, mode, editable };

  const Dn = () => Math.max(0.1, live.current.man.duration);
  const fitPps = () => Math.max(2, (st.w - PAD_R) / Dn());
  const pps = () => fitPps() * st.zoom;
  const maxSx = () => Math.max(0, Dn() * pps() + PAD_R - st.w);
  const xOf = (tt: number) => tt * pps() - st.sx;
  const tOf = (x: number) => clamp((x + st.sx) / pps(), 0, Dn());
  const mlh = MLANE * (hs.music ?? 1); // px per music lane at the music track's height
  const rows = useMemo(() => {
    let y = RULER;
    return tracks.map((k) => {
      const s = hs[k] ?? 1;
      const n = k === "text" ? lanes.textN : k === "elements" ? lanes.elN : k === "overlay" ? lanes.ovN : k === "fx" ? fxN : k === "music" ? mus.lanes + (mus.sfx ? 1 : 0) : k === "narration" ? lanes.voN : 1;
      const ovk = k === "overlay" && lanes.ov.length > 0; // overlay clips show pictures: their rows are as tall as the main track's
      const lh = Math.round((ovk ? 72 : LANE) * s); // px per sub-row of this track (overlay clips: pictures + the sound strip)
      const r = { k, y, n, lh, h: Math.round(TRACK[k].main || ovk ? (n > 1 ? n * lh + 8 : 84 * s) : k === "music" ? mus.lanes * mlh + (mus.sfx ? SLANE : 0) + 8 : n > 1 ? n * lh + 8 : 36 * s) };
      y += r.h;
      return r;
    });
  }, [tracks, lanes, mus, hs, mlh, fxN]);
  /** The music track's sub-rows: its lanes (`total` = how many are drawn: a drag to a new lane squeezes one more into the
   *  same height until the engine answers), then "Efeitos sonoros". The whole row when it is the only sub-row. */
  const musLaneBox = (r: { y: number; h: number }, lane: number, total = mus.lanes) => {
    const h = (mus.lanes * mlh) / Math.max(total, 1);
    return { y: r.y + 4 + Math.min(lane, total - 1) * h, h };
  };
  const sfxBox = (r: { y: number; h: number }) => ({ y: r.y + 4 + mus.lanes * mlh, h: SLANE });
  /** The sub-row of the music track under content y: a lane (n = past the last one: a new lane), or the sounds' row. */
  const musSubAt = (r: { y: number; h: number }, y: number, total = mus.lanes): { sfx: boolean; lane: number } => {
    if (mus.sfx && y >= sfxBox(r).y) return { sfx: true, lane: 0 };
    const b0 = musLaneBox(r, 0, total);
    return { sfx: false, lane: clamp(Math.floor((y - b0.y) / b0.h), 0, total - 1) };
  };
  /** The box of one sub-row of a Texto / Elementos track (the whole row when it has one). total = how many sub-rows are
   *  drawn: a drag that makes a new one squeezes it into the same height until the engine answers (as the music lanes). */
  const laneBox = (r: { y: number; h: number; n: number; lh?: number }, lane: number, total = r.n) => {
    if (r.n <= 1 && total <= 1) return { y: r.y, h: r.h };
    const h = (r.n > 1 ? r.n * (r.lh ?? LANE) : r.h - 8) / Math.max(total, 1);
    return { y: r.y + 4 + Math.min(lane, total - 1) * h, h };
  };
  /** The sub-rows a text / element layer or a caption may move between: its track's row, the first sub-row of its
   *  kind there, how many its kind has, and the one it is on (counted from the first of its kind). */
  const rowGroup = (b: Blk): { r: { y: number; h: number; n: number }; from: number; n: number; own: number } | null => {
    if (b.bk === "ov") {
      const ro = rowOf("overlay");
      const io = lanes.ov.find((z) => z.id === b.id);
      return ro && io ? { r: ro, from: 0, n: lanes.ovN, own: io.lane } : null;
    }
    if (b.bk === "fx") {
      const rf = rowOf("fx");
      const it = (man.fx || []).find((z) => z.id === b.id);
      return rf && it ? { r: rf, from: 0, n: fxN, own: it.row } : null;
    }
    if (b.bk !== "lay" && b.bk !== "cap") return null;
    const text = b.bk === "cap" || b.sel?.kind === "text";
    const r = rowOf(text ? "text" : "elements");
    const it = (text ? lanes.text : lanes.el).find((z) => z.id === b.id && (b.bk === "cap" ? z.kind === "cap" : z.kind === "text" || z.kind === "el"));
    if (!r || !it) return null;
    const g = text ? lanes.textG : lanes.elG;
    const from = b.bk === "cap" ? g[0] : 0;
    return { r, from, n: b.bk === "cap" ? g[1] : g[0], own: it.lane - from }; // Elementos: g[0] is every row of the track
  };
  const totalH = rows.reduce((a, r) => a + r.h, RULER);
  st.totalH = totalH;
  const maxSy = () => Math.max(0, st.totalH - st.h);
  const setSy = (v: number) => { st.sy = clamp(v, 0, maxSy()); st.fromBot = maxSy() - st.sy; st.dirty = true; };
  const rowAt = (y: number) => rows.find((r) => y >= r.y && y < r.y + r.h) ?? null;
  const rowOf = (k: TrackKey) => rows.find((r) => r.k === k);
  /** The overlay layer ("camada") a clip / file released at y goes to (CapCut, Tiago 2026-12-05): anywhere above the main
   *  track. Inside Sobreposição, the layer under the cursor (under the last one = a new one behind); above it = layer 0,
   *  in front (whatever overlaps there moves one layer down: a new layer on top). null = not above the main track. */
  const ovLaneAt = (y: number): number | null => {
    const vr = rowOf("video");
    if (!vr || y >= vr.y || y < RULER + st.sy) return null;
    const ro = rowOf("overlay");
    if (!ro || y < ro.y) return 0;
    const b0 = laneBox(ro, 0);
    return y > b0.y + lanes.ovN * b0.h + 3 ? Math.min(lanes.ovN, MAX_ROWS - 1) : clamp(Math.floor((y - b0.y) / b0.h), 0, lanes.ovN - 1);
  };
  const redraw = useCallback(() => { S.current.dirty = true; }, []);

  // ---------------------------------------------------------------- sizing, frames, playhead
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => { st.w = el.clientWidth; st.h = el.clientHeight; st.sx = clamp(st.sx, 0, maxSx()); st.sy = clamp(maxSy() - st.fromBot, 0, maxSy()); st.dirty = true; setTick((x) => x + 1); });
    ro.observe(el);
    return () => ro.disconnect();
  }, [totalH]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => frames.on(redraw), [redraw]);
  // CapCut keeps the main track findable: the ruler stays on top and the rows scroll under it (st.sy). The view is
  // anchored to the bottom (fromBot = px scrolled up from it): it opens with Vídeo, Narração, Música in view, and sub-rows
  // coming or going above never push them away; the upper sub-rows are a wheel over the track heads or the scrollbar away
  useEffect(() => { st.sy = clamp(maxSy() - st.fromBot, 0, maxSy()); st.dirty = true; }, [lanes.textN, lanes.elN, lanes.ovN, tracks.length, mode, hs]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { frames.urlOf = (src) => player()?.mediaUrl(src) ?? null; }, [player]);
  useEffect(() => { st.dirty = true; st.preview = null; st.pkTries = 0; }, [man, sel, mode, notes, thumbs]); // eslint-disable-line react-hooks/exhaustive-deps
  // A new manifest (local guess, the engine, undo / redo): a selection whose item is gone clears, and a selection of
  // scenes (one, several, a transition, a filter clip: all held as scene indexes) follows its scenes when they were
  // re-indexed under it (an undo of an insert, an unpredicted step), or clears when that is not certain (REVIEW-1 #3).
  // A selection set together with the manifest (a move, a drop, a paste) was made for it and is left alone.
  const seen = useRef<{ man: PlayerManifest; sel: Sel }>({ man, sel });
  useEffect(() => {
    const was = seen.current;
    seen.current = { man, sel };
    if (was.man === man) return;
    const s0 = live.current.sel;
    if (st.multiL.size) { const ids = [...st.multiL].filter((id) => (man.layers || []).some((z) => z.id === id)); if (ids.length !== st.multiL.size) pubL(ids); }
    if ((s0?.kind === "text" || s0?.kind === "el") && !(man.layers || []).some((z) => z.id === s0.id)) { setSel(null); return; }
    if (st.multiB.size) { // block selections whose block is gone (a deleted music block, a trimmed-away caption)
      const ok = [...st.multiB].filter((z) => { const [bk, ...r] = z.split(":"); return !!blkOf(man, bk as BK, r.join(":")); });
      if (ok.length !== st.multiB.size) { st.multiB = new Set(ok); st.dirty = true; }
    }
    if (s0?.kind === "cap") { // a caption is held by its key: its index changes when a caption moves past another
      const i = man.captions.chunks.findIndex((c) => c.key === s0.key);
      if (i < 0) { setSel(null); return; }
      if (i !== s0.i) { setSel({ kind: "cap", key: s0.key, i }); return; }
    }
    if (s0?.kind === "vo" && !blkOf(man, "vo", `${s0.id}#${selPart(s0)}`)) { // its block is gone: the line's first block, or nothing (the line left the timeline)
      setSel(selPart(s0) > 0 && blkOf(man, "vo", `${s0.id}#0`) ? voSel(s0.id, 0) : null); return;
    }
    if (s0?.kind === "mus" && selSfx(s0)) { if (!sfxOf(man, selSfx(s0)!)) { setSel(null); return; } }
    else if (s0?.kind === "mus" && !man.music[selMus(s0)]) { setSel(man.music.length ? musSel(man.music.length - 1) : null); return; }
    if (st.kfSel && !(s0?.kind === "mus" && selMus(s0) === st.kfSel.k && (man.music[st.kfSel.k]?.kf || []).some((p) => Math.abs(p[0] - st.kfSel!.s) < 2e-3))) st.kfSel = null;
    if (was.sel !== sel) return;
    const ks = [...st.multi];
    if (s0?.kind !== "vid" && s0?.kind !== "trans" && !(s0?.kind === "col" && s0.k != null) && ks.length < 2) return;
    const map = (k: number) => remapShot(was.man, man, k);
    const nk = s0 && "k" in s0 && s0.k != null ? map(s0.k) : null;
    const nm = ks.map(map);
    const okMulti = nm.every((k) => k != null);
    const okSel = !s0 || !("k" in s0) || s0.k == null || (nk != null && (s0.kind !== "trans" || (man.transitions || []).some((z) => z.shot === nk)));
    if (!okSel || !okMulti) { st.multi = new Set(); st.anchor = -1; pub([]); setSel(null); st.dirty = true; return; }
    const same = nk === (s0 && "k" in s0 ? s0.k : null) && nm.every((k, i) => k === ks[i]);
    if (same) return;
    st.multi = new Set(nm as number[]);
    if (st.anchor >= 0) st.anchor = map(st.anchor) ?? -1;
    pub([...st.multi]);
    if (s0 && "k" in s0 && nk != null) setSel({ ...s0, k: nk } as Sel);
    st.dirty = true;
  }, [man, sel]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { // multi-selection follows a selection made elsewhere
    if (st.mix) { st.mix = false; pub([...st.multi]); st.dirty = true; return; } // a mixed Ctrl+click selection: keep it as it is
    if (sel?.kind === "vid") { if (!st.multi.has(sel.k) || st.multi.size === 1) { st.multi = new Set([sel.k]); st.anchor = sel.k; } }
    else { st.multi = new Set(); st.anchor = -1; }
    const L = sel?.kind === "text" || sel?.kind === "el" ? sel.id : null;
    pubL(L ? (st.multiL.has(L) && st.multiL.size > 1 ? [...st.multiL] : [L]) : []);
    const bkSel = selKey(sel);
    if (!bkSel) st.multiB = new Set(); else if (!st.multiB.has(bkSel)) { st.multiB = new Set([bkSel]); st.anchorB = bkSel; }
    if (st.kfSel && !(sel?.kind === "mus" && selMus(sel) === st.kfSel.k)) st.kfSel = null;
    pub([...st.multi]);
    st.dirty = true;
  }, [sel]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { // the selected text / element / graphic: its sub-row scrolls into view (a new layer is selected at once)
    const id = sel?.kind === "text" || sel?.kind === "el" || sel?.kind === "gfx" ? sel.id : sel?.kind === "cap" ? sel.key : null;
    if (!id) { st.shownLane = ""; return; }
    const r = rows.find((z) => z.k === (sel!.kind === "text" || sel!.kind === "cap" ? "text" : "elements"));
    const it = r && (r.k === "text" ? lanes.text : lanes.el).find((z) => z.id === id);
    if (!r || !it) return;
    const key = `${id}:${it.lane}:${r.y}`;
    if (key === st.shownLane) return;
    st.shownLane = key;
    const b = laneBox(r, it.lane);
    const top = st.sy + RULER; const bot = st.sy + st.h - 8;
    if (b.y < top) setSy(b.y - RULER - 4);
    else if (b.y + b.h > bot) setSy(b.y + b.h - st.h + 12);
  }, [sel, lanes, rows]); // eslint-disable-line react-hooks/exhaustive-deps
  const placePh = useCallback((tt: number) => {
    const moved = Math.abs(tt - st.t) > 1e-6; // a seek (keys, click, transport), not a scroll or zoom
    st.t = tt;
    let x = xOf(tt);
    const out = playingRef.current ? x > st.w - 40 || x < 0 : moved && (x > st.w - 2 || x < 0);
    if (out && !st.drag) { st.sx = clamp(tt * pps() - st.w * 0.2, 0, maxSx()); st.dirty = true; x = xOf(tt); }
    if (ph.current) { ph.current.style.transform = `translateX(${x}px)`; ph.current.style.display = x < -2 || x > st.w + 2 ? "none" : ""; }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const playingRef = useRef(playing);
  playingRef.current = playing;
  useEffect(() => { timeRef.current = placePh; placePh(t); return () => { timeRef.current = null; }; }, [placePh]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { placePh(t); }, [t, zoom]); // eslint-disable-line react-hooks/exhaustive-deps

  const setZoom = useCallback((z: number, anchorX?: number) => {
    const nz = clamp(z, ZMIN, 80);
    // keys and buttons zoom around the playhead when it is in view (CapCut), else around the middle of the view
    const xp = xOf(st.t);
    const ax = anchorX ?? (xp >= 0 && xp <= st.w ? xp : st.w / 2);
    const tc = (st.sx + ax) / pps();
    st.zoom = nz;
    st.sx = clamp(tc * pps() - ax, 0, maxSx());
    st.dirty = true;
    setZoomS(nz);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------------------------------------------------------------- drawing
  const imgOf = (url: string | undefined) => {
    if (!url) return null;
    let im = st.imgs.get(url);
    if (!im) { im = new Image(); im.onload = redraw; im.src = url; st.imgs.set(url, im); }
    return im.complete && im.naturalWidth ? im : null;
  };

  const draw = useCallback(() => {
    const c = cv.current;
    if (!c) return;
    const { man: m0, sel: sl, thumbs: th, notes: nts, mode: md } = live.current;
    const m = st.preview ?? m0;
    st.duckHits = []; // the ducking points of this frame (duckLine)
    { // the whole selection, every kind, for the Inspector (MultiPanel); one key per item
      const ks = [...new Set([...[...st.multi].map((k) => `vid:${k}`), ...st.multiB, ...[...st.multiL].map((id) => `lay:${id}`)])];
      const sig = ks.join("|");
      if (sig !== st.keysSig) { st.keysSig = sig; const cb = onKeys; if (cb) window.setTimeout(() => cb(ks), 0); }
    }
    // acceptance numbers (TIMELINE-V2-STATUS.md): mouse-up -> first frame drawn from the new manifest
    const T = window as unknown as { __tl?: { upAt: number; lat: number[]; m0: unknown; frames: number[] } };
    const tl = (T.__tl ??= { upAt: 0, lat: [], m0: null, frames: [] });
    if (tl.upAt && m0 !== tl.m0) { tl.lat.push(Math.round((performance.now() - tl.upAt) * 10) / 10); tl.upAt = 0; }
    const dpr = window.devicePixelRatio || 1;
    const W = st.w;
    const Hh = st.h; // the canvas is the visible area; the rows under the ruler are drawn shifted by st.sy
    if (c.width !== Math.round(W * dpr) || c.height !== Math.round(Hh * dpr)) {
      c.width = Math.round(W * dpr); c.height = Math.round(Hh * dpr); c.style.width = `${W}px`; c.style.height = `${Hh}px`;
    }
    const g = c.getContext("2d")!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, Hh);
    st.pkMiss = false;
    st.waiting = false;
    const P = pps();
    const vt0 = st.sx / P;
    const vt1 = (st.sx + W) / P;
    const vis = (a: number, b: number) => b >= vt0 && a <= vt1;
    g.font = "600 11px Inter, system-ui, sans-serif";
    g.textBaseline = "middle";
    // ruler
    const step = [1 / 30, 2 / 30, 5 / 30, 0.5, 1, 2, 5, 10, 15, 30, 60].find((s) => s * P >= 64) ?? 120;
    g.fillStyle = C.ruler;
    g.strokeStyle = "rgba(255,255,255,.12)";
    g.beginPath();
    for (let s = Math.floor(vt0 / step) * step; s <= vt1 + step; s += step) {
      const x = Math.round(xOf(s)) + 0.5;
      g.moveTo(x, RULER - 7); g.lineTo(x, RULER);
      const sub = step / 5;
      for (let j = 1; j < 5; j++) { const xs = Math.round(xOf(s + sub * j)) + 0.5; g.moveTo(xs, RULER - 3); g.lineTo(xs, RULER); }
      if (md !== "review" || step >= 1) {
        const lab = step < 1 ? `${fmt(Math.floor(s + 1e-6))}:${String(Math.round((s % 1) * 30)).padStart(2, "0")}` : fmt(s);
        g.fillText(lab, x + 3, 9);
      }
    }
    g.stroke();
    // rows: clipped under the ruler and scrolled by sy (content coordinates from here to the restore below)
    g.save();
    g.beginPath(); g.rect(0, RULER, W, Hh - RULER); g.clip();
    g.translate(0, -st.sy);
    for (const r of rows) {
      const L = ts[r.k as TrackName] || {};
      g.fillStyle = L.locked ? "rgba(0,0,0,.28)" : "transparent"; // a locked track: a flat darker lane
      g.fillRect(0, r.y, W, r.h);
      g.fillStyle = C.line;
      g.fillRect(0, r.y + r.h - 1, W, 1);
    }
    // the narration end (shots past it are cut): a thin amber line
    const body = m.body ?? m.duration;
    const clipBox = (x0: number, x1: number, y: number, h: number, fill: string, label: string, selOn: boolean, alpha = 1) => {
      const w = Math.max(3, x1 - x0 - 2);
      g.globalAlpha = alpha;
      g.fillStyle = fill;
      g.beginPath(); g.roundRect(x0, y + 4, w, h - 8, 4); g.fill();
      if (label && w > 18) {
        g.save(); g.beginPath(); g.rect(x0 + 6, y, w - 10, h); g.clip();
        g.fillStyle = "#fff"; g.fillText(label, x0 + 7, y + h / 2); g.restore();
      }
      if (selOn) { g.strokeStyle = C.sel; g.lineWidth = 2; g.beginPath(); g.roundRect(x0 + 1, y + 5, w - 2, h - 10, 4); g.stroke(); g.lineWidth = 1; }
      g.globalAlpha = 1;
    };
    /** A clip's ducking curve in the bottom half of its box (tall tracks only): the line + a point at each corner of
     *  every dip, dragged to change the clip's shape (same numbers as the Áudio tab's graph). */
    const duckLine = (target: string, d: ClipDuck | undefined, on: boolean, t0: number, t1: number, x0: number, x1: number, sy: number, sh: number) => {
      if (!d || !on || sh < 12 || md === "review" || x1 - x0 < 12) return;
      const top = sy + 1; const bot = sy + sh - 2; const span = bot - top - 3; // the sound strip under the pictures
      const yv = (db: number) => top + 3 + (Math.min(DUCK_DB, Math.max(0, -db)) / DUCK_DB) * span;
      const env = duckEnv(d.spans, d);
      g.save();
      g.beginPath(); g.rect(x0 + 1, sy, Math.max(0, x1 - x0 - 3), sh); g.clip();
      const ts = [t0, ...env.map((p) => p[0]).filter((t) => t > t0 && t < t1), t1];
      g.beginPath();
      ts.forEach((t, i) => { const X = xOf(t); const Y = yv(envAt(env, t)); if (i) g.lineTo(X, Y); else g.moveTo(X, Y); });
      g.lineTo(xOf(t1), top + 3); g.lineTo(xOf(t0), top + 3); g.closePath();
      g.fillStyle = "rgba(95,208,199,.16)"; g.fill();
      g.beginPath();
      ts.forEach((t, i) => { const X = xOf(t); const Y = yv(envAt(env, t)); if (i) g.lineTo(X, Y); else g.moveTo(X, Y); });
      g.strokeStyle = "#5FD0C7"; g.lineWidth = 1.5; g.stroke(); g.lineWidth = 1;
      g.restore();
      const dr = st.drag;
      for (const [a, b] of d.spans) {
        const lo = Math.max(xOf(a - d.pre), x0); const hi = Math.min(xOf(b + d.post), x1);
        if (hi - lo > 6) st.duckHits.push({ x: lo, x2: hi, y: yv(d.db), target, which: 5, d, scale: span / DUCK_DB, a: x0, b: x1 }); // the low stretch
        const pts: [number, number, 1 | 2 | 3 | 4][] = [[a - d.pre - d.down, 0, 1], [a - d.pre, d.db, 2], [b + d.post, d.db, 3], [b + d.post + d.up, 0, 4]];
        for (const [t, db, which] of pts) {
          if (t < t0 - 0.01 || t > t1 + 0.01) continue;
          const X = xOf(t); const Y = yv(db);
          const act = dr?.mode === "duck" && dr.target === target && dr.which === which;
          g.beginPath(); g.arc(X, Y, act ? 5 : 3.5, 0, Math.PI * 2);
          g.fillStyle = act ? C.sel : "#fff"; g.fill(); g.strokeStyle = "#2C9C94"; g.lineWidth = 1.5; g.stroke(); g.lineWidth = 1;
          st.duckHits.push({ x: X, y: Y, target, which, d, scale: span / DUCK_DB, a: x0, b: x1 });
        }
      }
    };
    /** The trim handles of a block (hovered or selected): a short bar inside each end, as on the video clips. */
    const handles = (x0: number, x1: number, y: number, h: number) => {
      const w = Math.max(3, x1 - x0 - 2);
      if (w < 14) return;
      g.fillStyle = C.sel;
      g.fillRect(x0 + 2, y + h / 2 - 6, 2.5, 12); g.fillRect(x0 + w - 4.5, y + h / 2 - 6, 2.5, 12);
    };
    /** A block's own eye / lock (set_block): hidden = darkened and hatched; locked = a small padlock at its right end. */
    const flagMarks = (x0: number, x1: number, y: number, h: number, lockedB: boolean, hid: boolean) => {
      const w = Math.max(3, x1 - x0 - 2);
      if (hid) {
        g.save(); g.beginPath(); g.roundRect(x0, y + 4, w, h - 8, 4); g.clip();
        g.fillStyle = "rgba(21,26,34,.55)"; g.fillRect(x0, y + 4, w, h - 8);
        g.strokeStyle = "rgba(255,255,255,.22)"; g.lineWidth = 1.5; g.beginPath();
        for (let xx = x0 - h; xx < x0 + w; xx += 9) { g.moveTo(xx, y + h - 4); g.lineTo(xx + h - 8, y + 4); }
        g.stroke(); g.restore(); g.lineWidth = 1;
      }
      if (lockedB && w > 22) {
        const px = x0 + w - 15, py = y + h / 2 - 5;
        g.fillStyle = "rgba(9,12,18,.72)"; g.beginPath(); g.roundRect(px - 3, py - 3, 16, 17, 4); g.fill();
        g.strokeStyle = "#fff"; g.lineWidth = 1.6; g.beginPath(); g.arc(px + 5, py + 2.5, 3.2, Math.PI, 0); g.stroke();
        g.fillStyle = "#fff"; g.beginPath(); g.roundRect(px, py + 3, 10, 7, 1.5); g.fill(); g.lineWidth = 1;
      }
    };
    const bOn = (bk: BK, id: string) => st.multiB.size > 1 && st.multiB.has(bkey(bk, id));
    // a block drag previews its result (st.preview): texts, elements, captions and look pieces then draw at their
    // previewed times, in their previewed sub-rows
    const LN = st.preview && (st.preview.captions !== m0.captions || st.preview.layers !== m0.layers || st.preview.look !== m0.look || st.preview.overlays !== m0.overlays) ? packLanes(st.preview) : lanes;
    const hiddenRow = (k: TrackName) => !!ts[k]?.hidden;
    const lockedRow = (k: TrackName) => !!ts[k]?.locked;
    for (const r of rows) {
      const y = r.y;
      const h = r.h;
      if (r.k === "notes") {
        for (const n of nts.filter((x) => !x.resolved && x.scope !== "video")) {
          if ((n.scope === "span" || n.line) && n.t1 != null) {
            if (!vis(n.t, n.t1)) continue;
            g.fillStyle = n.line ? "rgba(252,172,52,.25)" : "rgba(63,193,201,.25)";
            g.beginPath(); g.roundRect(xOf(n.t), y + 6, Math.max(4, xOf(n.t1) - xOf(n.t)), h - 12, 4); g.fill();
          } else if (vis(n.t - 1, n.t + 1)) {
            g.fillStyle = C.note;
            g.beginPath(); g.roundRect(xOf(n.t) - 9, y + 7, 18, h - 14, 4); g.fill();
          }
        }
        continue;
      }
      const dim = (hiddenRow(r.k as TrackName) ? 0.35 : 1) * (lockedRow(r.k as TrackName) ? 0.5 : 1); // a locked track looks locked
      if (r.k === "text" || r.k === "elements" || r.k === "overlay") {
        const fill = { cap: C.cap, text: C.txt, el: C.el, gfx: C.gfx, wm: C.wm, ov: C.ov };
        const total = Math.max(r.n, r.k === "text" ? LN.textN : r.k === "overlay" ? LN.ovN : LN.elN);
        for (const it of r.k === "text" ? LN.text : r.k === "overlay" ? LN.ov : LN.el) {
          const [a, b] = [it.t0, it.t1];
          if (!vis(a, b)) continue;
          let lb = laneBox(r, it.lane, total);
          if (lb.h < 20) lb = { y: lb.y - 3, h: lb.h + 6 }; // squeezed sub-rows: the clips keep a readable height
          const on = it.kind === "cap" ? (sl?.kind === "cap" && sl.key === it.id) || bOn("cap", it.id)
            : it.kind === "text" ? (sl?.kind === "text" && sl.id === it.id) || (st.multiL.size > 1 && st.multiL.has(it.id))
            : it.kind === "el" ? (sl?.kind === "el" && sl.id === it.id) || (st.multiL.size > 1 && st.multiL.has(it.id))
            : it.kind === "ov" ? (sl?.kind === "ov" && sl.id === it.id) || bOn("ov", it.id) : sl?.kind === "gfx" && sl.id === it.id;
          const wait = it.kind === "el" && it.id.startsWith(TEMP_ID); // not confirmed by the engine yet (HANDS-ON-3 N2)
          const ovc = it.kind === "ov" ? (m.overlays || []).find((z) => z.id === it.id) : undefined;
          if (ovc) // an overlay clip shows its pictures, like a scene of the main track (CapCut)
          { const strip = drawShot(g, m, { t0: ovc.t0, t1: ovc.t1, src: ovc.src, kind: ovc.kind, in: ovc.in, audio: ovc.audio, keys: [], detached: ovc.detached } as unknown as PlayerShot, -1, xOf(a), xOf(b), lb.y, lb.h, th, on, dim, P);
            if (strip && !lockedRow("overlay") && !ovc.locked) duckLine(`ov:${ovc.id}`, ovc.duck, ovc.audio === "under_vo", ovc.t0, ovc.t1, xOf(a), xOf(b), strip.y, strip.h); }
          else clipBox(xOf(a), xOf(b), lb.y, lb.h, fill[it.kind], wait ? `preparando…  ${it.label}` : it.label, on, wait ? dim * 0.55 : dim);
          const fl = it.kind === "text" || it.kind === "el" ? (m.layers || []).find((z) => z.id === it.id) : it.kind === "ov" ? ovc : undefined;
          if (fl && (fl.locked || fl.hidden)) flagMarks(xOf(a), xOf(b), lb.y, lb.h, !!fl.locked, !!fl.hidden);
          const gk = it.kind === "cap" ? bkey("cap", it.id) : it.kind === "ov" ? bkey("ov", it.id) : it.kind === "text" || it.kind === "el" ? bkey("lay", it.id) : bkey("gfx", it.id);
          const grp = (m.groups || []).find((z) => z.members.includes(gk));
          if (grp) { // a group member: a dashed outline in the group's colour (orange) with its name on the first block
            const x0 = xOf(a); const w = Math.max(3, xOf(b) - x0 - 2);
            g.save(); g.setLineDash(st.inside === grp.id ? [2, 3] : [5, 3]); g.strokeStyle = C.orange; g.lineWidth = 1.5;
            g.beginPath(); g.roundRect(x0 + 0.5, lb.y + 3.5, w, lb.h - 7, 4); g.stroke(); g.restore();
          }
          const hk = it.kind === "cap" ? bkey("cap", it.id) : it.kind === "ov" ? bkey("ov", it.id) : it.kind === "text" || it.kind === "el" ? bkey("lay", it.id) : it.id !== "end_card" ? bkey("gfx", it.id) : "";
          if (hk && (on || st.hov === hk) && md !== "review" && !wait && (it.kind !== "gfx" || !!blkOf(m, "gfx", it.id))) handles(xOf(a), xOf(b), lb.y, lb.h);
          if (wait) { // a moving hatch, no gradient: it is still being made
            const x0 = xOf(a); const w = Math.max(3, xOf(b) - x0 - 2);
            g.save(); g.beginPath(); g.roundRect(x0, lb.y + 4, w, lb.h - 8, 4); g.clip();
            g.strokeStyle = "rgba(255,255,255,.16)"; g.lineWidth = 3;
            const off = (performance.now() / 45) % 12;
            g.beginPath();
            for (let xx = x0 - lb.h + off; xx < x0 + w; xx += 12) { g.moveTo(xx, lb.y + lb.h); g.lineTo(xx + lb.h, lb.y); }
            g.stroke(); g.restore(); g.lineWidth = 1;
            st.waiting = true;
          }
        }
        const gh = st.lib?.over ? st.lib.ghost : null;
        if (gh && gh.track === r.k) { // a text / element from the library: where it lands, in the sub-row it will take
          const own = (r.k === "text" ? lanes.text : r.k === "overlay" ? lanes.ov : lanes.el).filter((it) => it.kind === "text" || it.kind === "el" || it.kind === "ov");
          let lane = gh.lane ?? 0;
          if (gh.lane == null) while (own.some((it) => it.lane === lane && it.t0 < gh.t1 && gh.t0 < it.t1)) lane++;
          const gb = laneBox(r, Math.min(lane, r.n - 1));
          clipBox(xOf(gh.t0), xOf(gh.t1), gb.y, gb.h, r.k === "text" ? C.txt : r.k === "overlay" ? C.ov : C.el, gh.label, false, 0.6);
          g.strokeStyle = C.orange; g.lineWidth = 2; g.beginPath(); g.roundRect(xOf(gh.t0) + 1, gb.y + 5, Math.max(3, xOf(gh.t1) - xOf(gh.t0) - 4), gb.h - 10, 4); g.stroke(); g.lineWidth = 1;
        }
      } else if (r.k === "fx") {
        const FXL = m.fx || [];
        const gh = st.lib?.over ? st.lib.fxGhost : undefined;
        const total = Math.max(r.n, ...FXL.map((z) => z.row + 1), gh && gh.lane != null ? gh.lane + 1 : 1);
        for (const f of FXL) {
          if (!vis(f.t0, f.t1)) continue;
          let lb = laneBox(r, f.row, total);
          if (lb.h < 20) lb = { y: lb.y - 3, h: lb.h + 6 };
          const on = (sl?.kind === "fx" && sl.id === f.id) || bOn("fx", f.id);
          const label = `${fxLabel(f)}${f.amount < 0.995 ? `  ${Math.round(f.amount * 100)}%` : ""}`;
          clipBox(xOf(f.t0), xOf(f.t1), lb.y, lb.h, f.type === "vignette" ? C.fx : C.col, label, on, dim);
          if (f.locked || f.hidden) flagMarks(xOf(f.t0), xOf(f.t1), lb.y, lb.h, !!f.locked, !!f.hidden);
          if ((on || st.hov === bkey("fx", f.id)) && md !== "review" && !f.locked) handles(xOf(f.t0), xOf(f.t1), lb.y, lb.h);
        }
        if (gh) { // a library effect / filter over the timeline: where it lands (the row under the cursor, else the first free one)
          let lane = gh.lane;
          if (lane == null) { lane = 0; while (FXL.some((z) => z.row === lane && z.t0 < gh.t1 && gh.t0 < z.t1)) lane++; }
          const gb = laneBox(r, Math.min(lane, total - 1), total);
          clipBox(xOf(gh.t0), xOf(gh.t1), gb.y, gb.h, gh.vignette ? C.fx : C.col, gh.label, false, 0.6);
          g.strokeStyle = C.orange; g.lineWidth = 2; g.beginPath(); g.roundRect(xOf(gh.t0) + 1, gb.y + 5, Math.max(3, xOf(gh.t1) - xOf(gh.t0) - 4), gb.h - 10, 4); g.stroke(); g.lineWidth = 1;
        } else if (!FXL.length) { g.fillStyle = "#5E6878"; g.fillText("Arraste um efeito ou filtro da aba Efeitos para cá.", Math.max(8, xOf(0) + 8), y + h / 2); }
      } else if (r.k === "color") {
        const grade = reelGrade(m);
        const clips = colClips(m);
        // with colour clips too, the reel-wide grade is a thin bar on top so the labels don't overlap
        if (grade && clips.length) { // the whole-reel grade: a labelled bar on top, the filter clips under it
          g.globalAlpha = dim; g.fillStyle = C.col; g.beginPath(); g.roundRect(xOf(0), y + 2, Math.max(3, xOf(body) - xOf(0) - 2), REELBAR, 3); g.fill();
          if (sl?.kind === "col" && sl.k == null) { g.strokeStyle = C.sel; g.lineWidth = 1.5; g.stroke(); g.lineWidth = 1; }
          g.font = "700 9px Inter, system-ui, sans-serif"; g.fillStyle = "rgba(255,255,255,.85)";
          g.fillText(`Reel inteiro${m.color?.lut && m.color.lut !== "none" ? ` · ${lutName(m.color.lut)}` : ""}`, Math.max(xOf(0), 0) + 6, y + 2 + REELBAR / 2 + 0.5);
          g.font = "600 11px Inter, system-ui, sans-serif";
          g.globalAlpha = 1;
        } else if (grade) clipBox(xOf(0), xOf(body), y, h, C.col, "Ajuste de cor · reel inteiro", sl?.kind === "col" && sl.k == null, dim);
        const top = grade && clips.length ? y + REELBAR - 1 : y;
        const hh = grade && clips.length ? h - REELBAR + 1 : h;
        const cd = st.drag?.mode === "col" && st.drag.started ? st.drag : null;
        for (const c of clips) {
          const a = m.shots[c.a].t0; const b = m.shots[c.b].t1;
          if (!vis(a, b)) continue;
          const lifted = cd && cd.a === c.a;
          const on = sl?.kind === "col" && sl.k != null && sl.k >= c.a && sl.k <= c.b;
          clipBox(xOf(a), xOf(b), top, hh, C.col, c.label, on && !lifted, lifted ? 0.3 * dim : dim);
        }
        // the clip being moved / stretched (or just released): its new place, cut by cut
        const gh = cd ? { na: cd.na, nb: cd.nb, label: clips.find((c) => c.a === cd.a)?.label ?? "" } : null;
        const lb = st.lib?.over && st.lib.lut && st.lib.lutKs?.length ? st.lib : null;
        const span = gh ? [gh.na, gh.nb, gh.label] as const : lb ? [lb.lutKs![0], lb.lutKs![lb.lutKs!.length - 1], lutName(lb.lut!)] as const : null;
        if (span && m.shots[span[0]] && m.shots[span[1]]) {
          const x0 = xOf(m.shots[span[0]].t0); const x1 = xOf(m.shots[span[1]].t1);
          clipBox(x0, x1, top, hh, C.col, span[2], false, 0.9);
          g.strokeStyle = gh ? C.orange : C.tealL; g.lineWidth = 2; g.beginPath(); g.roundRect(x0 + 1, top + 5, Math.max(3, x1 - x0 - 4), hh - 10, 4); g.stroke(); g.lineWidth = 1;
        }
        if (!grade && !clips.length && !span) {
          g.fillStyle = "#5E6878"; g.fillText("Sem ajuste de cor. Arraste um filtro para cá ou clique para ajustar o reel inteiro.", Math.max(8, xOf(0) + 8), y + h / 2);
        }
      } else if (r.k === "video") {
        const dr = st.drag;
        const lifted = dr?.mode === "move" && dr.started && (!dr.up || dr.blind) ? dr : null; // a blind drag-up still shows the scene following the cursor
        m.shots.forEach((s, i) => {
          if (!vis(s.t0, s.t1)) return;
          const isGap = lifted && st.preview && i >= lifted.to && i < lifted.to + lifted.ks.length;
          const trimL = dr?.mode === "trim" && dr.side === "L" && !dr.roll && dr.k === i ? dr : null;
          const a = trimL ? s.t0 + (dr as { nd: number }).nd : s.t0;
          if (isGap) { // where the lifted clip will land: an empty slot
            g.strokeStyle = C.orange; g.setLineDash([4, 3]);
            g.beginPath(); g.roundRect(xOf(s.t0) + 1, y + 5, Math.max(3, xOf(s.t1) - xOf(s.t0) - 3), h - 10, 4); g.stroke(); g.setLineDash([]);
            return;
          }
          const strip = drawShot(g, m, s, i, xOf(a), xOf(s.t1), y, h, th, (st.multi.has(i) && md !== "review") || (sl?.kind === "vid" && sl.k === i && md !== "review"), dim, P);
          if (trimL) { g.fillStyle = "rgba(228,108,20,.18)"; g.fillRect(xOf(s.t0), y + 4, xOf(a) - xOf(s.t0), h - 8); }
          if (strip && !lockedRow("video")) duckLine(`shot:${i}`, s.duck, s.bite ? s.voice === "under_vo" : s.audio === "under_vo", s.t0, s.t1, xOf(a), xOf(s.t1), strip.y, strip.h);
        });
        // past the narration end (a drop pushed them out): hatched, they'll be cut
        if (st.preview) {
          const ox = xOf(body);
          g.fillStyle = "rgba(252,172,52,.10)"; g.fillRect(ox, y + 4, W - ox, h - 8);
        }
        for (const x of m.transitions || []) { // a box centred on its cut, as wide as the transition lasts
          const tw = Math.max(TR_MIN, x.dur * P);
          if (!vis(x.at - tw / P, x.at + tw / P)) continue;
          const cx = xOf(x.at);
          const on = sl?.kind === "trans" && sl.k === x.shot;
          const by = y + h - 6 - TR_H; // lower part of the row: the clip edges above it stay trimmable
          g.fillStyle = on ? "#fff" : "#1C222C";
          g.beginPath(); g.roundRect(cx - tw / 2, by, tw, TR_H, 4); g.fill();
          g.strokeStyle = on ? C.sel : "rgba(95,208,199,.55)"; g.stroke();
          g.fillStyle = on ? "#1C222C" : C.tealL; g.font = "700 10px Inter, system-ui"; g.fillText(transGlyph(x.type), cx - 4, by + TR_H / 2 + 0.5); g.font = "600 11px Inter, system-ui, sans-serif";
        }
        for (const cz of m.censor?.shots || []) {
          const keys = cz.boxes.flatMap((b) => b.keys);
          if (!keys.length) continue;
          const a = Math.min(...keys.map((k) => k[0]));
          const b = Math.max(...keys.map((k) => k[0]));
          if (!vis(a, b)) continue;
          g.fillStyle = C.orange; g.fillRect(xOf(a), y + h - 6, Math.max(3, xOf(b) - xOf(a)), 3);
        }
        if (lifted) { // the lifted clip (or the block of selected clips) follows the cursor
          let lx = lifted.x - lifted.grab - lifted.ks.slice(0, lifted.ks.indexOf(lifted.k)).reduce((a, k) => a + (m0.shots[k].t1 - m0.shots[k].t0) * P, 0);
          g.globalAlpha = 0.85;
          for (const k of lifted.ks) {
            const s = m0.shots[k];
            const w = (s.t1 - s.t0) * P;
            drawShot(g, m0, s, k, lx, lx + w, y - 6, h, th, true, 1, P);
            lx += w;
          }
          g.globalAlpha = 1;
        }
        const lb = st.lib;
        if (lb?.over && lb.src && st.preview) { // library drop: the ghost at its real length + the insertion line
          const at = (st.preview as PlayerManifest & { _at?: number })._at;
          const s = at != null ? st.preview.shots[at] : null;
          if (s) {
            g.globalAlpha = 0.9;
            drawShot(g, st.preview, s, at!, xOf(s.t0), xOf(s.t1), y, h, th, false, 1, P);
            g.globalAlpha = 1;
            g.strokeStyle = C.orange; g.lineWidth = 2; g.beginPath(); g.roundRect(xOf(s.t0) + 1, y + 5, Math.max(3, xOf(s.t1) - xOf(s.t0) - 3), h - 10, 4); g.stroke(); g.lineWidth = 1;
            g.fillStyle = C.orange; g.fillRect(Math.round(xOf(s.t0)) - 1, st.sy + RULER, 3, Hh - RULER);
          }
        }
        if (lb?.over && lb.src && !st.preview && lb.swapK != null) {
          const k = lb.swapK;
          const s = m.shots[k];
          g.strokeStyle = C.orange; g.lineWidth = 3; g.beginPath(); g.roundRect(xOf(s.t0) + 1, y + 4, xOf(s.t1) - xOf(s.t0) - 3, h - 8, 4); g.stroke(); g.lineWidth = 1;
          g.fillStyle = "rgba(9,12,18,.8)"; g.fillRect(xOf(s.t0) + 4, y + h - 20, 70, 15); g.fillStyle = "#fff"; g.fillText("Substituir", xOf(s.t0) + 8, y + h - 12);
        }
        if (lb?.over && lb.lut && lb.lutKs !== undefined) {
          const ks = lb.lutKs;
          const tg = ks ? ks.map((k) => m.shots[k]).filter(Boolean) : m.shots;
          g.strokeStyle = C.teal; g.lineWidth = 3;
          tg.forEach((s) => { g.beginPath(); g.roundRect(xOf(s.t0) + 1, y + 4, xOf(s.t1) - xOf(s.t0) - 3, h - 8, 4); g.stroke(); });
          g.lineWidth = 1;
          const s0 = tg[0];
          if (s0) {
            const lbl = !ks ? "Filtro no reel inteiro" : ks.length > 1 ? "Aplicar filtro neste clipe de cor" : "Aplicar filtro nesta cena";
            g.fillStyle = "rgba(9,12,18,.85)"; g.fillRect(xOf(s0.t0) + 4, y + h - 20, g.measureText(lbl).width + 10, 15);
            g.fillStyle = "#fff"; g.fillText(lbl, xOf(s0.t0) + 9, y + h - 12);
          }
        }
        if (lb?.over && lb.trans) {
          const k = lb.cutK;
          if (k != null && m.shots[k]) { g.fillStyle = C.orange; g.fillRect(Math.round(xOf(m.shots[k].t0)) - 2, y, 4, h); }
        }
      } else if (r.k === "narration") {
        const vr = packLanes(m).voRows; // overlapping blocks in sub-rows (m may be a drag preview)
        const vn = Math.max(1, ...[...vr.values()].map((x) => x + 1));
        m.vo.forEach((v, i) => voParts(v).forEach((p, k, ps) => { // one clip per block of the line; the waveform is the block's own audio
          if (!vis(p.t0, p.t1)) return;
          const x0 = xOf(p.t0); const x1 = xOf(p.t1);
          const id = `${v.id}#${k}`;
          const { y, h } = laneBox(r, vr.get(id) ?? 0, vn);
          const on = (sl?.kind === "vo" && sl.id === v.id && selPart(sl) === k) || bOn("vo", id);
          clipBox(x0, x1, y, h, C.vo, "", on, (ts.narration?.muted ? 0.4 : 1) * (lockedRow("narration") ? 0.5 : 1));
          wave(g, peaksOf(v.file, v.ver ?? 0), x0, x1, y + 8, h - 16, p.in, p.in + (p.t1 - p.t0), vt0 - p.t0 + p.in, vt1 - p.t0 + p.in);
          g.fillStyle = "#fff"; g.save(); g.beginPath(); g.rect(x0 + 6, y, x1 - x0 - 10, h); g.clip();
          g.fillText(v.audio ? `Áudio · ${v.audio.name}${ps.length > 1 ? ` · ${k + 1}` : ""}` : md === "edit" && k === 0 ? v.text : `Narração ${m.vo.slice(0, i).filter((x) => !x.audio).length + 1}${ps.length > 1 ? ` · ${k + 1}` : ""}`, x0 + 7, y + h / 2); g.restore(); // a sent recording is not counted among the narration
          if ((on || st.hov === bkey("vo", id)) && md !== "review") handles(x0, x1, y, h);
        }));
      } else if (r.k === "music") {
        const cr = (m.credits || [])[0] || "";
        const mm = cr.match(/['"‘“]([^'"’”]+)['"’”]\s*(?:by|de|por)\s*([^-–,(]+)/i);
        const name = mm ? `${mm[1]} · ${mm[2].trim()}` : cr.split(/[-–,(]/)[0].trim() || "Música";
        if (st.lib?.over && st.lib.music) { // a music from the library: it replaces the bed
          g.fillStyle = "rgba(228,108,20,.14)"; g.fillRect(0, y + 2, W, h - 4);
          g.strokeStyle = C.orange; g.lineWidth = 2; g.strokeRect(1, y + 2, W - 2, h - 4); g.lineWidth = 1;
        }
        const nl = Math.max(mus.lanes, musLanes(m.music)); // a drag to a new lane: one more lane in the same height
        const mAlpha = (ts.music?.muted ? 0.4 : 1) * (lockedRow("music") ? 0.5 : 1);
        const addGhost = st.lib?.over ? st.lib.add : undefined;
        m.music.forEach((x, k) => {
          if (!vis(x.t0, x.t1)) return;
          const lb = musLaneBox(r, laneOf(x), nl);
          const x0 = xOf(x.t0); const x1 = xOf(x.t1);
          const one = sl?.kind === "mus" && !selSfx(sl) && (m.music.length === 1 || selMus(sl) === k);
          const on = one || bOn("mus", String(k));
          const ghost = !!addGhost && x.asset === addGhost.asset && Math.abs(x.t0 - addGhost.t0) < 0.02 && !m0.music.some((z) => z.asset === x.asset && Math.abs(z.t0 - x.t0) < 1e-3 && laneOf(z) === laneOf(x));
          clipBox(x0, x1, lb.y, lb.h, x.kind === "sfx" ? C.sfx : C.mus, "", on, ghost ? 0.7 : mAlpha);
          if (x.file) wave(g, peaksOf(x.file, 0), x0, x1, lb.y + 8, lb.h - 16, x.src_in, x.src_in + x.t1 - x.t0, vt0 - x.t0 + x.src_in, vt1 - x.t0 + x.src_in);
          fadeRamps(g, x0, x1, lb.y, lb.h, x.fade_in * P, x.fade_out * P);
          g.fillStyle = "#fff"; g.save(); g.beginPath(); g.rect(x0 + 4, lb.y, Math.max(0, x1 - x0 - 8), lb.h); g.clip();
          g.fillText(`${x.kind === "sfx" ? "" : "♪  "}${ghost ? audioDrag.title || "Áudio" : x.title || name}`, Math.max(x0, 0) + 7, lb.y + lb.h / 2); g.restore();
          if (x.locked || x.hidden) flagMarks(x0, x1, lb.y, lb.h, !!x.locked, !!x.hidden);
          if (ghost) { g.strokeStyle = C.orange; g.lineWidth = 2; g.beginPath(); g.roundRect(x0 + 1, lb.y + 5, Math.max(3, x1 - x0 - 4), lb.h - 10, 4); g.stroke(); g.lineWidth = 1; }
          if (st.lib?.over && st.lib.musK === k) { // an Áudio item over this block: it would replace its sound
            g.strokeStyle = C.orange; g.lineWidth = 3; g.beginPath(); g.roundRect(x0 + 1, lb.y + 4, Math.max(3, x1 - x0 - 3), lb.h - 8, 4); g.stroke(); g.lineWidth = 1;
            g.fillStyle = "rgba(9,12,18,.8)"; g.fillRect(Math.max(x0, 0) + 4, lb.y + lb.h - 19, 50, 14); g.fillStyle = "#fff"; g.fillText("Trocar", Math.max(x0, 0) + 8, lb.y + lb.h - 12);
          }
          if (x.kind === "clip" && !lockedRow("music") && !x.locked && lb.h >= 36) duckLine(`mus:${k}`, x.duck, x.duck?.on !== false, x.t0, x.t1, x0, x1, lb.y + lb.h - 4 - Math.min(AUD, lb.h / 2), Math.min(AUD, lb.h / 2));
          if (one && md !== "review" && st.multiB.size <= 1 && !lockedRow("music")) volLine(g, x, k, x0, x1, lb);
          if ((on || st.hov === bkey("mus", String(k))) && md !== "review") handles(x0, x1, lb.y, lb.h);
        });
        if (mus.sfx) { // the look's entrance sounds: small clips on their own sub-row
          const sb = sfxBox(r);
          const off = hiddenRow("elements") ? 0.35 : 1; // they are silent while Elementos is hidden (they come with its graphics)
          { // the row's name, in the first free space from the left (never under a sound)
            let lx = 6;
            for (const x of [...(m.look?.sfx || [])].sort((p, q) => p.t - q.t)) if (xOf(x.t) < lx + 92 && xOf(sfxEnd(x)) > lx - 4) lx = xOf(sfxEnd(x)) + 6;
            g.fillStyle = "#5E6878"; g.font = "600 10px Inter, system-ui, sans-serif"; g.fillText("Efeitos sonoros", lx, sb.y + sb.h / 2); g.font = "600 11px Inter, system-ui, sans-serif";
          }
          for (const x of m.look?.sfx || []) {
            if (!x.for || !vis(x.t, sfxEnd(x))) continue;
            const x0 = xOf(x.t); const x1 = xOf(sfxEnd(x));
            const on = (sl?.kind === "mus" && selSfx(sl) === x.for) || bOn("sfx", x.for);
            clipBox(x0, x1, sb.y, sb.h, C.sfx, "", on, off * (lockedRow("music") ? 0.5 : 1));
            wave(g, peaksOf(x.file, 0), x0, x1, sb.y + 6, sb.h - 12, x.in ?? 0, (x.in ?? 0) + sfxEnd(x) - x.t, vt0 - x.t + (x.in ?? 0), vt1 - x.t + (x.in ?? 0));
            if ((on || st.hov === bkey("sfx", x.for)) && md !== "review" && x1 - x0 > 26) handles(x0, x1, sb.y, sb.h);
          }
        }
      }
    }
    const dr = st.drag;
    if (dr?.mode === "marquee") {
      g.fillStyle = "rgba(44,156,148,.15)"; g.strokeStyle = C.teal;
      const x = Math.min(dr.x0, dr.x1); const y = Math.min(dr.y0, dr.y1);
      g.fillRect(x, y, Math.abs(dr.x1 - dr.x0), Math.abs(dr.y1 - dr.y0)); g.strokeRect(x + 0.5, y + 0.5, Math.abs(dr.x1 - dr.x0), Math.abs(dr.y1 - dr.y0));
    }
    for (const fg of [st.files, st.pend]) { // files from the computer: where they land, then the one uploading
      if (!fg) continue;
      const r = rows.find((z) => z.k === fg.track);
      if (!r) continue;
      const x0 = xOf(fg.t0); const x1 = Math.max(x0 + (fg === st.pend ? 190 : 40), xOf(fg.t1)); // the upload block is wide enough to read
      const lb = fg.track === "overlay" && fg.lane != null ? laneBox(r, Math.min(fg.lane, Math.max(0, r.n - 1))) : { y: r.y, h: r.h };
      clipBox(x0, x1, lb.y, Math.min(lb.h, 56), fg.track === "music" ? C.mus : fg.track === "overlay" ? C.ov : "#3A4250", fg.label, false, fg === st.pend ? 0.85 : 0.6);
      g.strokeStyle = C.orange; g.lineWidth = 2; g.setLineDash(fg === st.pend ? [5, 4] : []);
      g.beginPath(); g.roundRect(x0 + 1, lb.y + 5, Math.max(3, x1 - x0 - 4), Math.min(lb.h, 56) - 10, 4); g.stroke(); g.setLineDash([]); g.lineWidth = 1;
      if (fg.track === "video") { g.fillStyle = C.orange; g.fillRect(Math.round(x0) - 1, st.sy + RULER, 3, Hh - RULER); }
    }
    g.restore();
    if (headRows.current) headRows.current.style.transform = `translateY(${-st.sy}px)`;
    // narration end line
    const xb = xOf(body);
    if (xb > 0 && xb < W && md !== "review") { g.fillStyle = "rgba(252,172,52,.55)"; g.fillRect(Math.round(xb), RULER, 1, Hh - RULER); }
    // snap guide, skim line
    if (st.guide != null) { g.fillStyle = C.amber; g.fillRect(Math.round(xOf(st.guide)), 0, 1, Hh); }
    if (st.hoverX != null && !dr && st.skim && md !== "review") { g.fillStyle = C.orange; g.fillRect(Math.round(st.hoverX), 0, 1, Hh); }
    if (st.pkMiss && st.pkTries < 40) { st.pkTries++; window.setTimeout(redraw, 500); }
    // scrollbar
    if (bar.current) {
      const full = Dn() * P + PAD_R;
      const vw = Math.min(1, W / full);
      bar.current.style.display = vw >= 0.999 ? "none" : "";
      bar.current.style.width = `${vw * 100}%`;
      bar.current.style.left = `${(st.sx / full) * 100}%`;
    }
    if (vbar.current) { // vertical: only when the rows don't fit
      const vis = Hh - RULER; const all = totalH - RULER;
      vbar.current.style.display = all <= vis + 1 ? "none" : "";
      vbar.current.style.height = `${(vis / all) * 100}%`;
      vbar.current.style.top = `${(st.sy / all) * 100}%`;
    }
  }, [rows, lanes, totalH, ts]); // eslint-disable-line react-hooks/exhaustive-deps

  const peaksOf = (file: string, ver: number | string) => {
    const p = player()?.peaks(file, ver) ?? null;
    if (p) { st.pk.set(file, p); return p; }
    st.pkMiss = true;
    return st.pk.get(file) ?? null;
  };

  function drawShot(g: CanvasRenderingContext2D, m: PlayerManifest, s: PlayerShot, i: number, x0: number, x1: number, y: number, h: number,
    th: Record<string, string>, selOn: boolean, alpha: number, P: number): { y: number; h: number } | null {
    const w = Math.max(4, x1 - x0 - 2);
    const src = m.sources[s.src];
    // a clip with sound: a thin waveform strip under the pictures (CapCut); its ducking curve is drawn on it (duckLine)
    const aud = s.kind === "clip" && src?.has_audio && !src.gap && h >= AUD_MIN ? AUD : 0;
    let strip: { y: number; h: number } | null = null;
    g.save();
    g.globalAlpha *= alpha;
    g.beginPath(); g.roundRect(x0, y + 4, w, h - 8, 4); g.clip();
    if (m.sources[s.src]?.gap) { // an empty stretch of the main track (magnet off): black, dashed, "Vazio"
      g.fillStyle = "#07090C"; g.fillRect(x0, y + 4, w, h - 8);
      g.strokeStyle = selOn ? "#fff" : "#3A4250"; g.lineWidth = selOn ? 2 : 1; g.setLineDash([4, 3]);
      g.strokeRect(x0 + 1, y + 5, w - 2, h - 10); g.setLineDash([]);
      if (w > 40) { g.fillStyle = "#6B7586"; g.font = "600 11px Inter, system-ui, sans-serif"; g.fillText("Vazio", x0 + 7, y + 4 + Math.min(18, (h - 8) / 2 + 4)); }
      g.restore();
      return null;
    }
    g.fillStyle = C.vid; g.fillRect(x0, y + 4, w, h - 8);
    const top = y + 4 + 15;
    const ih = h - 8 - 15 - aud;
    const tw = Math.max(16, ih * 0.5625);
    const thumb = imgOf(th[s.src]);
    const W0 = Math.max(x0, 0);
    const W1 = Math.min(x0 + w, st.w);
    for (let x = x0 + Math.floor((W0 - x0) / tw) * tw; x < W1; x += tw) {
      let pic: CanvasImageSource | null = null;
      if (s.kind === "clip") {
        const tt = s.t0 + (x - x0 + tw / 2) / P;
        const srcT = (s.in ?? 0) + (tt - s.t0) * (s.rate ?? 1);
        pic = frames.get(s.src, Math.round(srcT / STEP) * STEP) ?? thumb;
      } else pic = thumb;
      if (pic) {
        const pw = (pic as HTMLCanvasElement).width || (pic as HTMLImageElement).naturalWidth;
        const phh = (pic as HTMLCanvasElement).height || (pic as HTMLImageElement).naturalHeight;
        const sc = Math.max(tw / pw, ih / phh);
        const sw = tw / sc; const sh = ih / sc;
        g.drawImage(pic, (pw - sw) / 2, (phh - sh) / 2, sw, sh, x, top, tw, ih);
      }
    }
    if (s.grade === "bw") { g.fillStyle = "rgba(0,0,0,.25)"; g.fillRect(x0, top, w, ih); }
    if (aud) {
      const ay = top + ih;
      const silent = s.detached || (s.bite ? s.voice === "mute" : s.audio === "mute"); // no sound here now: a flat, dim strip
      g.fillStyle = silent ? "#14181F" : "#123B3A"; g.fillRect(x0, ay, w, aud);
      g.fillStyle = "rgba(255,255,255,.08)"; g.fillRect(x0, ay, w, 1);
      if (!silent && src) {
        const rate = s.rate ?? 1;
        const a = s.in ?? 0; const b = a + (s.t1 - s.t0) * rate;
        g.globalAlpha *= 0.9;
        wave(g, peaksOf(src.proxy, 0), x0, x0 + w, ay + 3, aud - 6, a, b, a + (tOf(0) - s.t0) * rate, a + (tOf(st.w) - s.t0) * rate);
      }
      strip = { y: ay, h: aud };
    }
    g.fillStyle = "rgba(9,12,18,.78)"; g.fillRect(x0, y + 4, w, 15);
    g.fillStyle = "#E8ECF2"; g.font = "600 10.5px Inter, system-ui, sans-serif";
    const lab = `${s.pinned ? "• " : ""}${shotName(m, s)}`;
    const dur = `${(s.t1 - s.t0).toFixed(1)}s${s.rate ? ` ${s.rate}x` : ""}`;
    const dw = w > 70 ? g.measureText(dur).width + 10 : 0;
    g.save(); g.beginPath(); g.rect(x0 + 4, y + 4, Math.max(0, w - dw - 8), 15); g.clip(); g.fillText(lab, x0 + 6, y + 12); g.restore();
    if (dw) { g.fillStyle = "rgba(232,236,242,.65)"; g.fillText(dur, x0 + w - dw + 5, y + 12); }
    g.font = "600 11px Inter, system-ui, sans-serif";
    g.restore();
    if (selOn) {
      g.strokeStyle = C.sel; g.lineWidth = 2; g.beginPath(); g.roundRect(x0 + 1, y + 5, w - 2, h - 10, 4); g.stroke(); g.lineWidth = 1;
      g.fillStyle = C.sel; g.fillRect(x0 + 1, y + h / 2 - 8, 3, 16); g.fillRect(x0 + w - 4, y + h / 2 - 8, 3, 16);
    }
    void i;
    return strip;
  }

  // the draw loop: only when something changed
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      if (st.autoV && st.drag) { st.sx = clamp(st.sx + st.autoV, 0, maxSx()); st.dirty = true; onMoveRef.current?.(); }
      if (st.waiting && performance.now() - st.waitAt > 50) { st.waitAt = performance.now(); st.dirty = true; } // the "preparando…" hatch moves
      if (st.dirty) { st.dirty = false; draw(); placePh(st.t); }
      if (st.drag && st.drag.mode !== "press") { const T = window as unknown as { __tl?: { frames: number[]; fl?: number } }; const now = performance.now(); if (T.__tl) { if (T.__tl.fl) T.__tl.frames.push(now - T.__tl.fl); T.__tl.fl = now; } }
      else { const T = window as unknown as { __tl?: { fl?: number } }; if (T.__tl) T.__tl.fl = 0; }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [draw]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------------------------------------------------------------- hit testing + snapping
  /** The ducking point (or low stretch) under (x, y): corners first, the clip under the cursor first (at a cut). */
  const duckHitAt = (x: number, y: number): DuckHit | undefined => {
    const inClip = (p: DuckHit) => x >= p.a && x <= p.b;
    const pts = st.duckHits.filter((p) => p.which !== 5 && Math.hypot(p.x - x, p.y - y) <= 7);
    const pt = pts.find(inClip) ?? pts[0];
    if (pt) return pt;
    return st.duckHits.find((p) => p.which === 5 && x >= p.x && x <= (p.x2 ?? p.x) && Math.abs(p.y - y) <= 4);
  };
  const local = (e: { clientX: number; clientY: number }) => {
    const r = cv.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top + st.sy }; // y in content coordinates (rows scroll by sy)
  };
  const inRuler = (y: number) => y - st.sy < RULER;
  const hitAt = (x: number, y: number): Hit => {
    const { man: m } = live.current;
    if (inRuler(y)) return { kind: "ruler" };
    const r = rowAt(y);
    if (!r) return { kind: "empty", track: null };
    const tt = tOf(x);
    const near = (a: number) => Math.abs(xOf(a) - x) <= EDGE;
    if (r.k === "video") {
      // CapCut: the transition box sits in the lower part of the clip row at its cut. In that band the boxes are
      // tested first (every one, so a neighbour's trim zone never shadows a box: REVIEW-2 B5), then a narrow trim zone
      // beside each box; above the band the cut's clip edges trim as on any cut (HANDS-ON-3 N7)
      const tw = (d: number) => Math.max(TR_MIN, d * pps()) / 2; // half width of a transition box
      const band = y >= r.y + r.h - TR_BAND && y <= r.y + r.h - 2;
      if (band) {
        const trs = (m.transitions || []).map((z) => ({ z, dx: x - xOf(z.at), hw: tw(z.dur) }));
        const box = trs.find(({ dx, hw }) => Math.abs(dx) <= hw + 2);
        if (box) { const { z, dx, hw } = box; return { kind: "trans", k: z.shot, edge: Math.abs(dx - hw) <= 4 ? "R" : Math.abs(dx + hw) <= 4 ? "L" : null }; }
        for (const { z, dx, hw } of trs) {
          if (dx < -hw - 2 && dx >= -hw - 2 - TRIM_BESIDE) return { kind: "shot", k: z.shot - 1, edge: "R" };
          if (dx > hw + 2 && dx <= hw + 2 + TRIM_BESIDE) return { kind: "shot", k: z.shot, edge: "L" };
        }
      }
      const k = m.shots.findIndex((s) => tt >= s.t0 - EDGE / pps() && tt < s.t1 + EDGE / pps());
      if (k < 0) return { kind: "empty", track: "video" };
      // an edge belongs to the clip whose inside the cursor is on
      const s = m.shots[k];
      const kk = tt >= s.t1 - 1e-9 && k + 1 < m.shots.length ? k + 1 : k;
      const sh = m.shots[kk];
      const inside = tt >= sh.t0 && tt <= sh.t1;
      const k2 = inside ? kk : k;
      const s2 = m.shots[k2];
      if (near(s2.t0) && tt >= s2.t0) return { kind: "shot", k: k2, edge: "L" };
      if (near(s2.t1) && tt <= s2.t1) return { kind: "shot", k: k2, edge: k2 < m.shots.length - 1 ? "R" : null };
      return { kind: "shot", k: k2, edge: null };
    }
    if (r.k === "text" || r.k === "elements" || r.k === "overlay") { // the sub-row under the cursor, same lanes as the drawing
      const lane = r.n > 1 ? clamp(Math.floor((y - r.y - 4) / (r.lh ?? LANE)), 0, r.n - 1) : 0;
      const its = (r.k === "text" ? lanes.text : r.k === "overlay" ? lanes.ov : lanes.el).filter((it) => it.lane === lane);
      if (r.k === "overlay") {
        const o = its.find((it) => tt >= it.t0 - EDGE / pps() && tt <= it.t1 + EDGE / pps());
        return o ? { kind: "block", bk: "ov", id: o.id, edge: edgeIn(x, o.t0, o.t1), sel: { kind: "ov", id: o.id } } : { kind: "empty", track: "overlay" };
      }
      const L = its.find((it) => (it.kind === "text" || it.kind === "el") && tt >= it.t0 - EDGE / pps() && tt <= it.t1 + EDGE / pps());
      if (L) return { kind: "layer", id: L.id, edge: near(L.t0) ? "L" : near(L.t1) ? "R" : null };
      const f = its.find((it) => it.kind !== "text" && it.kind !== "el" && tt >= it.t0 && tt < it.t1);
      if (f?.kind === "cap") return { kind: "block", bk: "cap", id: f.id, edge: edgeIn(x, f.t0, f.t1), sel: { kind: "cap", key: f.id, i: f.i } };
      if (f) { const b = blkOf(m, "gfx", f.id); return { kind: "sel", sel: { kind: "gfx", id: f.id }, t0: f.t0, edge: b ? edgeIn(x, b.t0, b.t1) : null }; }
      return { kind: "empty", track: r.k };
    }
    if (r.k === "fx") { // the sub-row under the cursor; its block (the topmost row first is row 0)
      const lane = r.n > 1 ? clamp(Math.floor((y - r.y - 4) / (r.lh ?? LANE)), 0, r.n - 1) : 0;
      const f = (m.fx || []).find((z) => z.row === lane && tt >= z.t0 - EDGE / pps() && tt <= z.t1 + EDGE / pps());
      return f ? { kind: "block", bk: "fx", id: f.id, edge: edgeIn(x, f.t0, f.t1), sel: { kind: "fx", id: f.id } } : { kind: "empty", track: "fx" };
    }
    if (r.k === "color") {
      const clips = colClips(m);
      if (reelGrade(m) && clips.length && y < r.y + REELBAR + 4) return { kind: "sel", sel: { kind: "col" }, t0: 0 }; // the reel bar
      const c = clips.find((z) => tt >= m.shots[z.a].t0 - EDGE / pps() && tt <= m.shots[z.b].t1 + EDGE / pps());
      if (c) {
        const k = clamp(m.shots.findIndex((s) => tt >= s.t0 && tt < s.t1), c.a, c.b);
        return { kind: "col", a: c.a, b: c.b, k, edge: near(m.shots[c.a].t0) ? "L" : near(m.shots[c.b].t1) ? "R" : null };
      }
      return { kind: "sel", sel: { kind: "col" }, t0: 0 };
    }
    if (r.k === "narration") {
      const vr = packLanes(m).voRows;
      const lane = r.n > 1 ? clamp(Math.floor((y - r.y - 4) / (r.lh ?? LANE)), 0, r.n - 1) : 0;
      for (const pass of [true, false]) for (const v of m.vo) { // the block in the sub-row under the cursor first
        const k = voParts(v).findIndex((p, j) => tt >= p.t0 && tt < p.t1 && (!pass || (vr.get(`${v.id}#${j}`) ?? 0) === lane));
        if (k >= 0) { const p = voParts(v)[k]; return { kind: "block", bk: "vo", id: `${v.id}#${k}`, edge: edgeIn(x, p.t0, p.t1), sel: voSel(v.id, k) }; }
      }
      return { kind: "empty", track: "narration" };
    }
    if (r.k === "music") {
      const sub = musSubAt(r, y);
      if (sub.sfx) { // the sound drawn last is on top
        const s = [...(m.look?.sfx || [])].reverse().find((z) => z.for && tt >= z.t - 3 / pps() && tt < sfxEnd(z) + 3 / pps());
        return s ? { kind: "block", bk: "sfx", id: s.for!, edge: edgeIn(x, s.t, sfxEnd(s)), sel: sfxSel(s.for!) } : { kind: "empty", track: "music" };
      }
      const k = m.music.findIndex((z) => laneOf(z) === sub.lane && tt >= z.t0 && tt < z.t1);
      if (k < 0) return { kind: "empty", track: "music" };
      const sl = live.current.sel;
      const part = sl?.kind === "mus" && !selSfx(sl) && selMus(sl) === k && st.multiB.size <= 1 && live.current.mode !== "review"
        ? partAt(m.music[k], x, y, musLaneBox(r, sub.lane)) : undefined;
      const edge = part && part.kind !== "line" ? null : edgeIn(x, m.music[k].t0, m.music[k].t1);
      return { kind: "block", bk: "mus", id: String(k), edge, sel: musSel(k), ...(part && !edge ? { part } : {}) };
    }
    if (r.k === "notes") {
      const n = live.current.notes.find((z) => !z.resolved && Math.abs(xOf(z.t) - x) < 11);
      return n ? { kind: "note", t: n.t } : { kind: "empty", track: "notes" };
    }
    return { kind: "empty", track: r.k };
  };
  /** The edge of a block under x: a zone inside each end, narrower on a short block so its middle still moves it. */
  const edgeIn = (x: number, t0: number, t1: number): "L" | "R" | null => {
    const a = xOf(t0); const b = xOf(t1);
    const z = Math.min(EDGE + 2, (b - a) / 4);
    return x - a <= z ? "L" : b - x <= z ? "R" : null;
  };
  // ---- the volume line of the selected music block: dB over the block's height, its points, the fade handles
  const dbY = (db: number, lb: { y: number; h: number }) => {
    const top = lb.y + 8; const bot = lb.y + lb.h - 7;
    return top + ((KF_VIS[1] - clamp(db, KF_VIS[0], KF_VIS[1])) / (KF_VIS[1] - KF_VIS[0])) * (bot - top);
  };
  /** The dB under content y (whole dB; below the block's bottom = silence). */
  const yDb = (y: number, lb: { y: number; h: number }) => {
    const top = lb.y + 8; const bot = lb.y + lb.h - 7;
    if (y >= lb.y + lb.h - 1) return -60;
    return Math.round(KF_VIS[1] - ((clamp(y, top, bot) - top) / (bot - top)) * (KF_VIS[1] - KF_VIS[0])) + 0; // whole dB (+ 0: never -0)
  };
  const fadeX = (b: MusicBlock, side: "in" | "out") => (side === "in" ? xOf(b.t0 + b.fade_in) : xOf(b.t1 - b.fade_out));
  /** What part of the selected block is at (x, y): a point first, then a fade handle (top corners), then the line. */
  const partAt = (b: MusicBlock, x: number, y: number, lb: { y: number; h: number }): Part | undefined => {
    const pts = kfShown(b);
    const i = pts.findIndex(([s, db]) => Math.hypot(xOf(b.t0 + s - b.src_in) - x, dbY(db, lb) - y) <= 6);
    if (i >= 0) return { kind: "kf", i };
    if (xOf(b.t1) - xOf(b.t0) >= 40 && y <= lb.y + 12) {
      if (Math.abs(x - fadeX(b, "in")) <= 6) return { kind: "fade", side: "in" };
      if (Math.abs(x - fadeX(b, "out")) <= 6) return { kind: "fade", side: "out" };
    }
    if (Math.abs(dbY(kfAt(b, tOf(x)), lb) - y) <= 4) return { kind: "line" };
    return undefined;
  };
  /** Draws the line, its points and the fade handles on the selected block. */
  const volLine = (g: CanvasRenderingContext2D, b: MusicBlock, k: number, x0: number, x1: number, lb: { y: number; h: number }) => {
    if (x1 - x0 < 12) return;
    const pts = kfShown(b).map(([s, db]) => [xOf(b.t0 + s - b.src_in), dbY(db, lb), s] as [number, number, number]);
    g.save(); g.beginPath(); g.rect(x0, lb.y, x1 - x0, lb.h); g.clip();
    g.strokeStyle = "rgba(255,255,255,.9)"; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(x0, dbY(kfAt(b, b.t0), lb));
    pts.forEach(([px, py]) => g.lineTo(px, py));
    g.lineTo(x1 - 2, dbY(kfAt(b, b.t1), lb)); g.stroke(); g.lineWidth = 1;
    for (const [px, py, s] of pts) {
      const on = st.kfSel?.k === k && Math.abs(st.kfSel.s - s) < 2e-3;
      g.fillStyle = on ? C.orange : "#fff"; g.strokeStyle = "#0E1218";
      g.beginPath(); g.arc(px, py, on ? 4.5 : 3.5, 0, Math.PI * 2); g.fill(); g.stroke();
    }
    g.restore();
    if (x1 - x0 >= 40) for (const side of ["in", "out"] as const) { // fade handles: small squares on the top edge
      const fx = clamp(fadeX(b, side), x0 + 3, x1 - 5);
      g.fillStyle = "#fff"; g.strokeStyle = "#0E1218"; g.beginPath(); g.rect(fx - 3.5, lb.y + 4.5, 7, 7); g.fill(); g.stroke();
    }
  };
  /** Is y on the whole-reel grade's clip (full width when there are no filter clips, else the thin labelled bar)? */
  const onReelGrade = (m: PlayerManifest, y: number) => {
    const r = rowOf("color");
    return !!r && reelGrade(m) && (!colClips(m).length || y < r.y + REELBAR + 4);
  };
  /** Snap time tt to the nearest cut / playhead / narration edge / layer edge (not in `skip`), within SNAP_PX. */
  const snapT = (tt: number, skip: (x: number) => boolean = () => false, extra = false): number => {
    st.guide = null;
    if (!st.snap && !extra) return tt;
    const m = live.current.man;
    const c: number[] = [0, m.body ?? m.duration, st.t, ...m.shots.map((s) => s.t0), ...m.vo.flatMap((v) => voParts(v).flatMap((p) => [p.t0, p.t1])),
      ...(m.music.length > 1 ? m.music.flatMap((x) => [x.t0, x.t1]) : []),
      ...(m.layers || []).flatMap((L) => [L.t0, L.t1]), ...live.current.notes.filter((n) => !n.resolved).map((n) => n.t)];
    let best = tt; let bd = SNAP_PX / pps();
    for (const x of c) if (!skip(x) && Math.abs(x - tt) < bd) { bd = Math.abs(x - tt); best = x; }
    if (best !== tt) st.guide = best;
    return best;
  };

  // ---------------------------------------------------------------- pointer
  const onMoveRef = useRef<(() => void) | null>(null);
  const lastEv = useRef<{ clientX: number; clientY: number; altKey: boolean }>({ clientX: 0, clientY: 0, altKey: false });
  const setCursor = (c: string) => { if (st.cursor !== c && cv.current) { st.cursor = c; cv.current.style.cursor = c; } };
  const skimTo = (x: number | null) => {
    const p = player();
    if (!p) return;
    if (x == null || !st.skim || live.current.mode === "review" || playingRef.current) p.peek(null);
    else p.peek(tOf(x));
  };

  /** The group a block belongs to (null when none) and its blocks, as the move drag sees them. */
  const groupOf = (m: PlayerManifest, key: string) => (m.groups || []).find((g) => g.members.includes(key)) ?? null;
  const groupBlks = (m: PlayerManifest, key: string): Blk[] | null => {
    const g = groupOf(m, key);
    if (!g || st.inside === g.id) return null;
    const bs = g.members.map((k) => { const i = k.indexOf(":"); return blkOf(m, k.slice(0, i) as BK, k.slice(i + 1)); }).filter((z): z is Blk => !!z);
    return bs.length > 1 ? bs : null;
  };
  /** After a click: a member selects its whole group (unless the group was entered by a double click). */
  const pickGroup = (m: PlayerManifest, key: string) => {
    const g = groupOf(m, key);
    if (!g) { st.inside = ""; return; }
    if (st.inside && st.inside !== g.id) st.inside = "";
    if (st.inside === g.id) return;
    st.multiB = new Set(g.members);
    st.anchorB = key;
  };
  const locked = (k: TrackKey | null) => !!k && !!ts[k as TrackName]?.locked;
  /** The track an item lives on (for its lock), from a hit. */
  const trackOf = (h: Hit): TrackKey | null => {
    if (h.kind === "shot" || h.kind === "trans") return "video";
    if (h.kind === "col") return "color";
    if (h.kind === "layer") return layerTrack(live.current.man, h.id) as TrackKey;
    if (h.kind === "block") return BK_TRACK[h.bk];
    if (h.kind !== "sel" || !h.sel) return null;
    return ({ cap: "text", gfx: "elements", vo: "narration", mus: "music", col: "color" } as Record<string, TrackKey>)[h.sel.kind] ?? null;
  };
  /** The block under a hit has its own lock (set_block): it is selected by a click but never dragged. */
  const blkLocked = (h: Hit): boolean => {
    const m = live.current.man;
    if (h.kind === "layer") return !!(m.layers || []).find((z) => z.id === h.id)?.locked;
    if (h.kind !== "block") return false;
    if (h.bk === "ov") return !!(m.overlays || []).find((z) => z.id === h.id)?.locked;
    if (h.bk === "fx") return !!(m.fx || []).find((z) => z.id === h.id)?.locked;
    if (h.bk === "mus") return !!m.music[Number(h.id)]?.locked;
    return false;
  };
  const why = (k: TrackKey | null) => (live.current.editable ? lockMsg(k ?? "video") : RO_MSG);
  const startScrub = (x: number) => { pause(); st.drag = { mode: "scrub" }; seek(tOf(x)); player()?.peek(null); };

  const onDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return; // right button: onContextMenu only, never a drag or marquee
    const { x, y } = local(e);
    const dh = live.current.editable ? duckHitAt(x, y) : undefined;
    if (dh) { // a point of a clip's ducking curve: its shape follows the drag (the Áudio tab's graph too)
      (e.target as HTMLElement).setPointerCapture(e.pointerId);
      lastEv.current = e;
      pause();
      st.drag = { mode: "duck", target: dh.target, which: dh.which, d: dh.d, x0: x, y0: y, scale: dh.scale, started: false, op: null };
      return;
    }
    const hit = hitAt(x, y);
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    lastEv.current = e;
    if (hit.kind === "ruler") { startScrub(x); return; }
    st.drag = { mode: "press", x0: x, y0: y, hit, shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey };
    const { man: m, editable: ed } = live.current;
    if (!ed || locked(trackOf(hit)) || blkLocked(hit)) return;
    if (hit.kind === "shot" && hit.edge) {
      const s = m.shots[hit.k];
      const roll = e.altKey && (hit.edge === "L" ? hit.k > 0 : hit.k < m.shots.length - 1);
      pause();
      const cutT = hit.edge === "L" ? s.t0 : s.t1;
      // grabbed a few px off the cut (edge zone, or beside a transition box): the edge follows the cursor from where it was
      st.drag = { mode: "trim", k: hit.k, side: hit.edge, x0: x, t0: s.t0, t1: s.t1, nd: 0, op: null, roll, cutT, gdx: xOf(cutT) - x };
      setSel({ kind: "vid", k: hit.k });
    } else if (hit.kind === "layer" || (hit.kind === "sel" && gfxMoves(m, hit))) {
      // a text / element layer, or a look piece that moves and trims (a card, a graphic, the logo): the block drag
      if (hit.kind === "layer" && (e.ctrlKey || e.metaKey)) return; // Ctrl+click: added to / removed from the multi-selection on release
      const b = hit.kind === "layer" ? blkOf(m, "lay", hit.id) : blkOf(m, "gfx", hit.sel.id);
      if (!b) return;
      const gb = hit.edge ? null : groupBlks(m, bkey(b.bk, b.id)); // a member of a group drags the whole group
      st.drag = { mode: "layer", id: b.id, side: hit.edge ?? null, x0: x, y0: y, t0: b.t0, t1: b.t1, n0: b.t0, n1: b.t1, started: false, blk: b, grp: gb ?? [b] };
      if (gb) st.multiB = new Set(gb.map((z) => bkey(z.bk, z.id)));
      setSel(b.sel); // CapCut selects what you grab
    } else if (hit.kind === "block" && hit.part) { // the selected music block's volume line, a point of it, a fade handle
      const k = Number(hit.id);
      const b = m.music[k];
      const mr = rowOf("music")!;
      const lb = musLaneBox(mr, laneOf(b));
      if (hit.part.kind === "fade") {
        pause();
        st.drag = { mode: "fade", k, side: hit.part.side, x0: x, v0: hit.part.side === "in" ? b.fade_in : b.fade_out, v: hit.part.side === "in" ? b.fade_in : b.fade_out };
        return;
      }
      const pts = kfShown(b).map((p) => [p[0], p[1]] as VolPoint);
      let i = hit.part.kind === "kf" ? hit.part.i : -1;
      const added = i < 0;
      if (added) { // a click on the line: a new point there, at the line's own level (drag on to shape it)
        if (pts.length >= 24) { st.drag = { mode: "fixed" }; toast?.("Este bloco já tem muitos pontos de volume: apague um antes de criar outro.", "info"); return; }
        const tt = clamp(tOf(x), b.t0, b.t1);
        const s = Math.round((b.src_in + tt - b.t0) * 1000) / 1000;
        pts.push([s, Math.round(kfAt(b, tt) * 10) / 10]);
        pts.sort((p, q) => p[0] - q[0]);
        i = pts.findIndex((p) => p[0] === s);
      }
      pause();
      st.kfSel = { k, s: pts[i][0] };
      const op: EditOp | null = added ? { op: "set_music_kf", k, kf: pts } : null;
      st.drag = { mode: "kf", k, i, pts, started: false, added, off: false, x0: x, y0: y, op };
      if (op) { const r = apply(m, op); st.preview = r && !isRefused(r) ? r : null; showTip(x, `${dbTxt(pts[i][1])} · ${fmt1(clamp(tOf(x), b.t0, b.t1))}`); }
      void lb;
    } else if (hit.kind === "block") { // a caption / narration / music block: the same move / trim drag as a layer
      if (e.ctrlKey || e.metaKey || e.shiftKey) return; // Ctrl / Shift+click: the multi-selection, on release
      const b = blkOf(m, hit.bk, hit.id);
      if (!b) return;
      const key = bkey(hit.bk, hit.id);
      if (!(st.multiB.has(key) && st.multiB.size > 1)) st.multiB = new Set([key]); // a block of the multi-selection moves all of it
      st.anchorB = key;
      const gb = hit.edge ? null : groupBlks(m, key); // a member of a group drags the whole group, even inside a bigger selection
      if (gb) st.multiB = new Set(gb.map((z) => bkey(z.bk, z.id)));
      const grp = gb ?? (hit.edge ? [b] : [...st.multiB].filter((z) => z.startsWith(`${hit.bk}:`)).map((z) => blkOf(m, hit.bk, z.slice(hit.bk.length + 1))).filter((z): z is Blk => !!z));
      st.drag = { mode: "layer", id: hit.id, side: hit.edge, x0: x, y0: y, t0: b.t0, t1: b.t1, n0: b.t0, n1: b.t1, started: false, blk: b, grp: grp.length ? grp : [b] };
      setSel(b.sel);
    } else if (hit.kind === "col") {
      st.drag = { mode: "col", a: hit.a, b: hit.b, k: hit.k, side: hit.edge, x0: x, na: hit.a, nb: hit.b, started: false };
      setSel({ kind: "col", k: hit.k });
    } else if (hit.kind === "trans" && hit.edge) {
      const tr = (m.transitions || []).find((z) => z.shot === hit.k)!;
      pause();
      st.drag = { mode: "tdur", k: hit.k, type: tr.type, at: tr.at, dur0: tr.dur, dur: tr.dur, x0: x, side: hit.edge };
      setSel({ kind: "trans", k: hit.k });
    }
  };
  /** The playhead's top handle: press and drag scrubs, like the ruler. */
  const phDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || !cv.current) return;
    e.preventDefault(); e.stopPropagation();
    cv.current.setPointerCapture(e.pointerId);
    startScrub(local(e).x);
  };

  const onMove = (e: { clientX: number; clientY: number; altKey: boolean }) => {
    lastEv.current = e;
    const { x, y } = local(e);
    const xr = x;
    const dr = st.drag;
    const { man: m } = live.current;
    st.autoV = dr && dr.mode !== "press" && dr.mode !== "scrub" ? (x < 30 ? -Math.min(24, 30 - x) : x > st.w - 30 ? Math.min(24, x - st.w + 30) : 0) : 0;
    if (!dr) {
      const hit = hitAt(x, y);
      const ed = live.current.editable;
      const item = hit.kind !== "empty" && hit.kind !== "ruler" && hit.kind !== "note";
      const edge = (hit.kind === "shot" || hit.kind === "layer" || hit.kind === "col" || hit.kind === "trans" || hit.kind === "block" || (hit.kind === "sel" && gfxMoves(m, hit))) && hit.edge;
      const part = hit.kind === "block" && ed && !locked(trackOf(hit)) ? hit.part : undefined;
      setCursor(inRuler(y) ? "ew-resize" : item && (locked(trackOf(hit)) || blkLocked(hit)) ? "not-allowed" : !ed ? "default" : part ? (part.kind === "fade" ? "ew-resize" : part.kind === "kf" ? "pointer" : "copy") : edge ? "ew-resize"
        : hit.kind === "shot" || hit.kind === "layer" || hit.kind === "col" || hit.kind === "block" || gfxMoves(m, hit) ? "grab" : "default");
      st.hov = !ed || locked(trackOf(hit)) || blkLocked(hit) ? "" : hit.kind === "block" ? bkey(hit.bk, hit.id) : hit.kind === "layer" ? bkey("lay", hit.id) : hit.kind === "sel" && gfxMoves(m, hit) ? bkey("gfx", hit.sel.id) : "";
      st.hoverX = x; st.hoverY = y; st.dirty = true;
      const dhv = ed ? duckHitAt(x, y) : undefined;
      if (dhv) setCursor(dhv.which === 5 ? "ns-resize" : "grab"); // a ducking point, or its low stretch
      skimTo(x);
      return;
    }
    if (dr.mode === "scrub") { seek(tOf(x)); return; }
    if (dr.mode === "fixed") return;
    if (dr.mode === "press") {
      if (Math.hypot(x - dr.x0, y - dr.y0) < 4) return;
      const h = dr.hit;
      const ed = live.current.editable;
      const fixed = h.kind === "sel" && h.sel && h.sel.kind !== "col" ? FIXED[h.sel.kind === "gfx" ? (FIXED[h.sel.id] ? h.sel.id : "gfx") : h.sel.kind] : null;
      if (h.kind === "shot" && ed && !locked("video")) {
        if (m.shots.length < 2) return;
        const s = m.shots[h.k];
        pause();
        if (!st.multi.has(h.k)) { st.multi = new Set([h.k]); setSel({ kind: "vid", k: h.k }); }
        st.drag = { mode: "move", k: h.k, ks: [...st.multi].sort((a, b) => a - b), grab: dr.x0 - xOf(s.t0), x, to: h.k, started: true, x0: dr.x0, ops: [] };
      } else if (gfxMoves(m, h)) { st.drag = { mode: "fixed" }; toast?.(why("elements"), "bad"); return; } // locked or read-only (else the press started its block drag)
      else if (fixed) { st.drag = { mode: "fixed" }; toast?.(fixed, "info"); return; }
      else if (h.kind === "trans" && ed && !locked("video")) { st.drag = { mode: "fixed" }; toast?.("Arraste uma borda da transição para mudar a duração.", "info"); return; }
      else if (h.kind === "block" && ed && !locked(trackOf(h)) && !blkLocked(h)) st.drag = { mode: "marquee", x0: dr.x0, y0: dr.y0, x1: x, y1: y, add: true }; // Ctrl / Shift held
      else if (h.kind === "layer" || h.kind === "block" || h.kind === "col" || h.kind === "trans" || (h.kind === "shot" && ed)) { // locked or read-only
        st.drag = { mode: "fixed" }; toast?.(ed && !locked(trackOf(h)) && blkLocked(h) ? LOCKED_MSG : why(trackOf(h)), "bad"); return;
      } else if (h.kind === "empty" || h.kind === "sel" || h.kind === "note" || h.kind === "shot") {
        st.drag = { mode: "marquee", x0: dr.x0, y0: dr.y0, x1: x, y1: y, add: dr.shift || dr.ctrl };
      } else return;
    }
    const d2 = st.drag!;
    if (d2.mode === "move") {
      d2.x = x;
      // dragged up onto the Sobreposição track (CapCut): the scene leaves the main track and becomes an overlay clip where it is dropped
      const ro = live.current.tracks.includes("overlay") ? rowOf("overlay") : undefined;
      const vrow = rowOf("video");
      // Sobreposição has no clips (so no row): pulling a scene to the top of the main track makes the drop row appear
      if (!ro && vrow && d2.ks.length === 1 && !locked("overlay") && MODE_TRACKS[live.current.mode].includes("overlay") && y < vrow.y + 8) showZone("overlay");
      if (ro && vrow && d2.ks.length === 1 && !locked("overlay") && y >= RULER && y < vrow.y - 2) {
        const s = m.shots[d2.k];
        const id = `o${Math.max(0, ...(m.overlays || []).map((o) => Number(/^o(\d+)$/.exec(o.id)?.[1] ?? 0))) + 1}`;
        const span = s.t1 - s.t0;
        const t0 = clamp(tOf(x - d2.grab), 0, Math.max(0, (m.body ?? m.duration) - 0.5));
        d2.up = id;
        const ln = ovLaneAt(y); // the layer under the cursor (above the top one = in front)
        const moved = Math.abs(t0 - s.t0) > 0.04;
        d2.ops = [gapOp({ op: "shot_to_overlay" as const, k: d2.k }), ...(moved || ln != null ? [{ op: "update_overlay", id, ...(moved ? { t0, t1: t0 + span } : {}), ...(ln != null ? { lane: ln } : {}) } as EditOp] : [])];
        const r = applyAll(m, d2.ops);
        st.preview = r && !isRefused(r) ? r : null;
        // magnet off on a reel with no "Vazio" yet: the black filler only exists once the engine makes it, so this
        // move is not predicted here; it still goes, the engine answers (it used to be dropped silently on release)
        d2.blind = r === null;
        if (r === null) showTip(x, "Soltar para mover para a sobreposição");
        else if (isRefused(r)) showTip(x, r.refused);
        st.guide = null;
        player()?.peek(tOf(x));
        return;
      }
      if (d2.up) hideTip(); // back down from the overlay track
      d2.up = undefined;
      d2.blind = false;
      // slot: the other clips whose middle the cursor has passed. A drag with no sideways movement changes nothing
      // (it used to swap a long clip with a shorter neighbour on a straight vertical drag)
      const set = new Set(d2.ks);
      const tc = tOf(x);
      const to = m.shots.filter((s, i) => !set.has(i) && (s.t0 + s.t1) / 2 < tc).length;
      d2.to = to;
      d2.ops = Math.abs(x - d2.x0) < 4 ? [] : blockOps(m.shots.length, d2.ks, to);
      const r = d2.ops.length ? applyAll(m, d2.ops) : m;
      st.preview = r && !isRefused(r) ? r : null;
      st.guide = null;
      player()?.peek(tOf(x));
    } else if (d2.mode === "col") {
      if (!d2.started && Math.abs(x - d2.x0) < 3) return;
      d2.started = true;
      const n = m.shots.length;
      const tt = tOf(x);
      const cuts = [...m.shots.map((s) => s.t0), m.shots[n - 1].t1];
      const cutNear = () => cuts.reduce((bi, c, i) => (Math.abs(c - tt) < Math.abs(cuts[bi] - tt) ? i : bi), 0);
      if (d2.side === "L") { d2.na = Math.min(cutNear(), d2.b); d2.nb = d2.b; }
      else if (d2.side === "R") { d2.nb = Math.max(cutNear(), d2.a + 1) - 1; d2.na = d2.a; }
      else { // the body: keeps its length in shots, lands on the shots under the cursor
        const kNow = clamp(m.shots.findIndex((s) => tt >= s.t0 && tt < s.t1), 0, n - 1);
        d2.na = clamp(d2.a + (tt >= m.shots[n - 1].t1 ? n - 1 : kNow) - d2.k, 0, n - 1 - (d2.b - d2.a));
        d2.nb = d2.na + d2.b - d2.a;
      }
      st.guide = d2.side === "R" ? m.shots[d2.nb].t1 : m.shots[d2.na].t0;
      showTip(x, d2.na === d2.nb ? `Cena ${d2.na + 1}` : `Cenas ${d2.na + 1} – ${d2.nb + 1}`);
    } else if (d2.mode === "tdur") {
      const k = d2.k;
      const room = Math.min(m.shots[k - 1].t1 - m.shots[k - 1].t0, m.shots[k].t1 - m.shots[k].t0) - 2 / (m.fps || 30);
      // relative to where the edge was grabbed (the box is drawn at least TR_MIN wide, so its edge is not at dur / 2);
      // the box grows on both sides of the cut, so the edge moves half of the change
      const dd = ((d2.side === "R" ? 1 : -1) * 2 * (x - d2.x0)) / pps();
      d2.dur = Math.abs(x - d2.x0) < 2 ? d2.dur0 : clamp(Math.round((d2.dur0 + dd) * 20) / 20, TDUR[0], Math.max(TDUR[0], Math.min(TDUR[1], room)));
      const r = apply(m, { op: "set_transition", k, type: d2.type, dur: d2.dur });
      st.preview = r && !isRefused(r) ? r : null;
      showTip(x, `${d2.dur.toFixed(2)} s`);
    } else if (d2.mode === "trim") {
      const x = xr + d2.gdx; // eslint-disable-line @typescript-eslint/no-shadow
      const s = m.shots[d2.k];
      const src = m.sources[s.src];
      const rate = s.rate ?? 1;
      if (d2.roll) {
        const k = d2.side === "L" ? d2.k : d2.k + 1;
        const tt = snapT(tOf(x), (c) => Math.abs(c - m.shots[k].t0) < 1e-6, true); // the magnet sticks to the narration
        d2.op = { op: "move_cut", k, t: tt };
      } else if (d2.side === "R") {
        let edge = snapT(tOf(x), (c) => Math.abs(c - s.t1) < 1e-6);
        let nd = Math.max(MIN_SHOT, edge - s.t0);
        if (s.kind === "clip") nd = Math.min(nd, ((src?.dur ?? 0) - 0.05 - (s.in ?? 0)) / rate);
        edge = s.t0 + nd;
        d2.nd = nd - (s.t1 - s.t0);
        d2.op = s.kind === "clip" ? { op: "trim_shot", k: d2.k, in: s.in ?? 0, out: (s.in ?? 0) + nd * rate } : { op: "trim_shot", k: d2.k, d: nd };
      } else {
        const edge = snapT(tOf(x), (c) => Math.abs(c - s.t0) < 1e-6);
        let dt = Math.min(edge - s.t0, s.t1 - s.t0 - MIN_SHOT);
        dt = s.kind === "clip" ? Math.max(dt, -(s.in ?? 0) / rate) : Math.max(dt, -10);
        d2.nd = dt;
        const nd = s.t1 - s.t0 - dt;
        d2.op = s.kind === "clip" ? { op: "trim_shot", k: d2.k, in: (s.in ?? 0) + dt * rate, out: s.out ?? (s.in ?? 0) + (s.t1 - s.t0) * rate } : { op: "trim_shot", k: d2.k, d: nd };
      }
      const r = d2.op ? apply(m, d2.op) : null;
      const pv = r && !isRefused(r) ? r : null;
      // the left trim keeps a gap until release (CapCut magnet); the others ripple live
      st.preview = d2.side === "L" && !d2.roll ? null : pv;
      const ps = pv?.shots[d2.k];
      const shown = pv ?? m;
      const edgeT = d2.roll ? (d2.op as { t: number }).t : d2.side === "R" ? (ps ? ps.t1 - 1 / (m.fps || 30) : s.t1) : (ps ? ps.t0 : s.t0);
      player()?.peek(edgeT, d2.side === "L" && !d2.roll && pv ? pv : shown);
      const len = ps ? ps.t1 - ps.t0 : s.t1 - s.t0 - d2.nd;
      const delta = len - (s.t1 - s.t0);
      showTip(x, `${len.toFixed(1)} s  (${delta >= 0 ? "+" : "−"}${Math.abs(delta).toFixed(1)})`);
    } else if (d2.mode === "duck") {
      if (!d2.started && Math.hypot(x - d2.x0, y - d2.y0) < 3) return;
      d2.started = true;
      const d = d2.d;
      const dt = (x - d2.x0) / pps();
      const ddb = -(y - d2.y0) / Math.max(0.5, d2.scale);
      const cl = (k: keyof typeof DUCK_RANGE, v: number) => Math.round(clamp(v, DUCK_RANGE[k][0], DUCK_RANGE[k][1]) * (k === "db" ? 2 : 100)) / (k === "db" ? 2 : 100);
      const n = { db: d.db, pre: d.pre, down: d.down, up: d.up, post: d.post };
      if (d2.which === 1) n.down = cl("down", d.down - dt);
      if (d2.which === 2) { n.pre = cl("pre", d.pre - dt); n.db = cl("db", d.db + ddb); }
      if (d2.which === 3) { n.post = cl("post", d.post + dt); n.db = cl("db", d.db + ddb); }
      if (d2.which === 4) n.up = cl("up", d.up + dt);
      if (d2.which === 5) n.db = cl("db", d.db + ddb); // the low stretch: up / down only
      const o: Record<string, unknown> = { op: "set_audio_duck", target: d2.target };
      for (const k of ["db", "pre", "down", "up", "post"] as (keyof typeof n)[]) o[k] = Math.abs(n[k] - d.def[k]) < 1e-6 ? null : n[k];
      d2.op = o as EditOp;
      const r = apply(m, d2.op);
      st.preview = r && !isRefused(r) ? r : null;
      liveOp?.([d2.op]); // the player plays the new curve while it is dragged
      const sec = (v: number) => `${v.toFixed(2).replace(".", ",")} s`;
      const txt = d2.which === 5 ? dbTxt(n.db) : d2.which === 1 ? `descida ${sec(n.down)}` : d2.which === 4 ? `subida ${sec(n.up)}`
        : d2.which === 2 ? `${dbTxt(n.db)} · ${sec(n.pre)} antes` : `${dbTxt(n.db)} · ${sec(n.post)} depois`;
      showTip(x, txt);
    } else if (d2.mode === "kf") {
      const b = m.music[d2.k];
      const mr = rowOf("music");
      if (!b || !mr) return;
      if (!d2.started && Math.hypot(x - d2.x0, y - d2.y0) < 3) return;
      d2.started = true;
      const lb = musLaneBox(mr, laneOf(b));
      const end = b.src_in + (b.t1 - b.t0);
      const fps = m.fps || 30;
      // a point stays between its neighbours (two frames apart: the engine joins points on one frame) and inside the block
      const lo = d2.i > 0 ? d2.pts[d2.i - 1][0] + 2 / fps : b.src_in;
      const hi = d2.i < d2.pts.length - 1 ? d2.pts[d2.i + 1][0] - 2 / fps : end;
      const tt = snapT(clamp(tOf(x), b.t0, b.t1));
      const s = Math.round(clamp(b.src_in + tt - b.t0, lo, Math.max(lo, hi)) * 1000) / 1000;
      const db = yDb(y, lb);
      d2.off = y < lb.y - 28 || y > lb.y + lb.h + 28; // dragged off the block: released there, the point goes away
      d2.pts[d2.i] = [s, db];
      const kf = d2.off ? d2.pts.filter((_, j) => j !== d2.i) : d2.pts;
      d2.op = { op: "set_music_kf", k: d2.k, kf };
      st.kfSel = d2.off ? null : { k: d2.k, s };
      const r = apply(m, d2.op);
      st.preview = r && !isRefused(r) ? r : null;
      showTip(x, d2.off ? "Solte para remover o ponto" : `${dbTxt(db)} · ${fmt1(b.t0 + s - b.src_in)}`);
    } else if (d2.mode === "fade") {
      const b = m.music[d2.k];
      if (!b) return;
      const dd = ((d2.side === "in" ? 1 : -1) * (x - d2.x0)) / pps();
      d2.v = Math.abs(x - d2.x0) < 2 ? d2.v0 : Math.round(clamp(d2.v0 + dd, 0, Math.min(FADE_MAX, (b.t1 - b.t0) / 2)) * 10) / 10;
      st.preview = { ...m, music: m.music.map((z, j) => (j === d2.k ? { ...z, [d2.side === "in" ? "fade_in" : "fade_out"]: d2.v } : z)) };
      showTip(x, `${d2.side === "in" ? "Entrada suave" : "Saída suave"}: ${d2.v.toFixed(1)} s`);
    } else if (d2.mode === "layer") {
      // a block (layer, look piece, caption, narration, music, sound): one gesture; what differs is where it may go
      // (blkOf: the reel's ends, the neighbours, the audio it has). The result is previewed with the timeline core
      const b = d2.blk;
      // a block also starts moving on a drag straight up or down (to another sub-row / lane, or to hear why not)
      const dyv = y - (d2.y0 ?? y);
      if (!d2.started && Math.abs(x - d2.x0) < 3 && !(!d2.side && Math.abs(dyv) >= 6)) return;
      if (!d2.started) pause();
      d2.started = true;
      d2.vert = undefined;
      const f = m.fps || 30;
      const fr = (tt: number) => Math.round(tt * f) / f;
      const dt = (x - d2.x0) / pps();
      const own = (c: number) => Math.abs(c - b.t0) < 1e-6 || Math.abs(c - b.t1) < 1e-6;
      d2.bump = undefined;
      d2.down = undefined;
      let ops: EditOp[];
      // an overlay clip dragged down onto the main track (CapCut): into a black "Vazio" it fills that place; anywhere
      // else it becomes a scene at the cut nearest where it is dropped (the later scenes move right)
      const vr = rowOf("video");
      const ov = b.bk === "ov" && !d2.side && (d2.grp?.length ?? 1) <= 1 && vr && y >= vr.y && y < vr.y + vr.h && !locked("video")
        ? (m.overlays || []).find((z) => z.id === b.id) : undefined;
      if (ov) {
        const tc = tOf(x);
        const gk = m.shots.findIndex((s) => tc >= s.t0 && tc < s.t1 && !!m.sources[s.src]?.gap);
        const t0 = fr(clamp(b.t0 + dt, 0, Math.max(0, (m.body ?? m.duration) - 0.5)));
        let down: EditOp[];
        if (!magnetOn()) { // magnet off (CapCut): only into an empty stretch big enough, at the clip's own length, where dropped
          const p = gk >= 0 ? gapPlace(m.shots[gk].t1 - m.shots[gk].t0, ov.t1 - ov.t0, t0 - m.shots[gk].t0) : "Ímã desligado: solte o clipe num espaço vazio (preto) do tamanho dele.";
          if (typeof p === "string") {
            d2.ops = []; d2.down = undefined; st.preview = null;
            showTip(x, p); setCursor("not-allowed"); st.dirty = true;
            return;
          }
          down = [{ op: "overlay_to_main", id: ov.id, into: gk, t0 }];
          d2.down = gk + (p[0] > 1e-3 ? 1 : 0);
        } else {
          down = [...(Math.abs(t0 - ov.t0) > 0.02 ? [{ op: "update_overlay", id: ov.id, t0, t1: fr(t0 + ov.t1 - ov.t0) } as EditOp] : []), { op: "overlay_to_main", id: ov.id }];
          const st0 = Math.abs(t0 - ov.t0) > 0.02 ? t0 : ov.t0; // the engine's place: the cut nearest the clip's start
          const cuts = [...m.shots.map((s) => s.t0), m.shots[m.shots.length - 1].t1];
          let at = 0;
          cuts.forEach((c, i) => { if (Math.abs(c - st0) < Math.abs(cuts[at] - st0)) at = i; });
          d2.down = at;
        }
        d2.n0 = b.t0 + 1; d2.n1 = b.t1; // counts as a change on release
        d2.ops = down;
        const r = applyAll(m, down);
        st.preview = r && !isRefused(r) ? r : null;
        player()?.peek(tc, st.preview ?? undefined);
        showTip(x, !magnetOn() ? "Soltar no espaço vazio" : "Soltar para pôr na faixa principal (no corte mais próximo)");
        setCursor("grabbing");
        st.dirty = true;
        return;
      }
      // dragged over a track the block cannot go to (another media type): no change, and the reason on release
      const ownTrack: TrackKey = b.bk === "lay" && b.sel?.kind === "el" ? "elements" : BK_TRACK[b.bk]; // an element layer lives on Elementos, a text layer on Texto
      const over = !d2.side ? rowAt(y)?.k : undefined;
      // an overlay clip pulled above Sobreposição (Tiago 2026-12-05, CapCut): it goes on the layer in front (below)
      const ovUp = b.bk === "ov" && ovLaneAt(y) === 0 && y < (rowOf("overlay")?.y ?? 0);
      if (over && over !== ownTrack && over !== "notes" && Math.abs(dyv) >= 6 && !ovUp) {
        const msg = crossMsg(b.bk, over as TrackKey, ownTrack);
        if (msg) {
          d2.ops = []; d2.n0 = b.t0; d2.n1 = b.t1; d2.vert = msg; d2.bump = undefined; st.preview = null;
          showTip(x, "Não cabe nesta faixa"); setCursor("not-allowed"); st.dirty = true;
          return;
        }
      }
      if (d2.side === "L") {
        const want = snapT(b.t0 + dt, own);
        d2.n0 = fr(clamp(want, b.loL, b.t1 - b.min)); d2.n1 = b.t1;
        if (want < b.loL - 0.15) d2.bump = b.why.L;
        ops = [blockOp(m, b, d2.n0, d2.n1, "L")];
      } else if (d2.side === "R") {
        const want = snapT(b.t1 + dt, own);
        d2.n1 = fr(clamp(want, b.t0 + b.min, b.hiR)); d2.n0 = b.t0;
        if (want > b.hiR + 0.15) d2.bump = b.why.R;
        ops = [blockOp(m, b, d2.n0, d2.n1, "R")];
      } else {
        const len = b.t1 - b.t0;
        const g = d2.grp ?? [b];
        let a = b.t0 + dt;
        if (Math.abs(x - d2.x0) < 3) a = b.t0; // straight up or down (to another lane): the time does not change, no magnet
        else { const sa = snapT(a, own); if (sa !== a) a = sa; else { const sb = snapT(a + len, own); if (sb !== a + len) a = sb - len; } }
        let lane: number | undefined;
        if (b.bk === "mus" && g.length === 1) { // one music block: past a neighbour it lands in the nearest free place of
          // the lane under the cursor (below the last lane = a new one); a lane with no room leaves it on its own
          const k = Number(b.id);
          const own = laneOf(m.music[k]);
          const mr = rowOf("music");
          const n = musLanes(m.music);
          let want = own;
          if (mr) {
            const last = musLaneBox(mr, n - 1);
            want = y > last.y + last.h + 3 && n < MAX_LANES ? n : musSubAt(mr, clamp(y, mr.y, last.y + last.h - 1)).lane;
          }
          const slot = (ln: number) => freeSlot(clamp(a, 0, m.duration - len), len, m.music.filter((z, j) => j !== k && laneOf(z) === ln).map((z) => [z.t0, z.t1] as [number, number]), m.duration);
          let at = slot(want);
          if (at == null && want !== own) { d2.bump = "Não há espaço livre nessa faixa: o bloco ficou na dele."; want = own; at = slot(own); }
          a = at ?? b.t0;
          if (want !== own) lane = want;
        } else {
          const [lo, hi] = groupRange(m, g);
          const dd = clamp(a - b.t0, lo, hi);
          if (Math.abs(a - b.t0 - dd) > 0.15) d2.bump = a - b.t0 > dd ? b.why.hi : b.why.lo;
          a = b.t0 + dd;
          // one text / element / caption: the sub-row under the cursor among the rows of its kind (below the last one =
          // a new row; what is there at that time moves one row down, as the preview shows)
          const g0 = g.length === 1 && Math.abs(dyv) >= 6 ? rowGroup(b) : null;
          if (g0) {
            const top = laneBox(g0.r, g0.from).y; const hh = laneBox(g0.r, g0.from).h;
            const want = y > top + g0.n * hh + 3 ? g0.n : clamp(Math.floor((y - top) / hh), 0, g0.n - 1);
            if (want >= MAX_ROWS) d2.bump = `Esta trilha já tem ${MAX_ROWS} linhas: não cabe mais uma.`;
            else if (want !== g0.own) {
              // an element shares its rows with the look's pieces: the row must be free at the time it lands on
              const at = clamp(a, 0, m.duration - len);
              const busy = b.bk === "lay" && b.sel?.kind === "el" && lanes.el.some((z) => z.lane === want && !(z.kind === "el" && z.id === b.id) && z.t0 < at + len - 1e-6 && at < z.t1 - 1e-6);
              if (busy) d2.bump = "Não cabe: já há outro bloco nessa linha nesse horário.";
              else lane = want;
            }
          }
        }
        a = fr(a);
        const dd = a - b.t0;
        d2.n0 = a; d2.n1 = a + len;
        // the block furthest in the direction of the move goes first, so each one finds its place free
        ops = [...g].sort((p, q) => (dd > 0 ? q.t0 - p.t0 : p.t0 - q.t0)).map((z) => blockOp(m, z, fr(z.t0 + dd), fr(z.t0 + dd) + (z.t1 - z.t0), null));
        if (lane != null && ops.length === 1 && ops[0].op === "place_music") ops = [{ ...ops[0], lane }];
        // a text / element / caption: its row, with its time only when the time changed too (a caption put on another
        // row keeps following its narration)
        else if (lane != null && ops.length === 1 && ops[0].op === "update_layer") ops = [Math.abs(dd) < 0.005 ? { op: "update_layer", id: b.id, lane } : { ...ops[0], lane }];
        else if (lane != null && ops.length === 1 && ops[0].op === "update_overlay") ops = [Math.abs(dd) < 0.005 ? { op: "update_overlay", id: b.id, lane } : { ...ops[0], lane }];
        else if (lane != null && ops.length === 1 && ops[0].op === "update_fx") ops = [Math.abs(dd) < 0.005 ? { op: "update_fx", id: b.id, lane } : { ...ops[0], lane }];
        else if (lane != null && ops.length === 1 && ops[0].op === "set_caption_time") ops = [Math.abs(dd) < 0.005 ? { op: "set_caption_time", key: b.id, lane } : { ...ops[0], lane }];
        // straight up or down and no row to go to: say why on release (a text / element / caption: only when it was
        // pulled up from the first row of its kind; inside its own row it has simply not reached another one yet)
        const rowed = b.bk === "lay" || b.bk === "cap" || b.bk === "ov" || b.bk === "fx";
        if (lane == null && !d2.bump && Math.abs(dyv) >= 14 && Math.abs(x - d2.x0) < 6 && (!rowed || (dyv < 0 && rowGroup(b)?.own === 0))) d2.vert = VERT[b.bk];
      }
      d2.ops = ops;
      const r = applyAll(m, ops);
      st.preview = r && !isRefused(r) ? r : null;
      // a new row that closes up again changes nothing (the block is alone on the last row of its kind): said on release
      if (st.preview && ops.length === 1 && (ops[0].op === "update_layer" || ops[0].op === "set_caption_time" || ops[0].op === "update_overlay" || ops[0].op === "update_fx") && ops[0].lane != null && Math.abs(d2.n0 - d2.t0) < 0.01 && rowSig(m) === rowSig(st.preview)) {
        d2.ops = []; st.preview = null; d2.vert = ALONE;
      }
      player()?.peek(d2.side === "R" ? d2.n1 - 0.05 : d2.n0 + Math.min(0.3, (d2.n1 - d2.n0) / 2), st.preview ?? undefined);
      showTip(x, `${fmt1(d2.n0)} – ${fmt1(d2.n1)}  (${(d2.n1 - d2.n0).toFixed(1)} s)`);
    } else if (d2.mode === "marquee") {
      d2.x1 = x; d2.y1 = y;
      const vr = rowOf("video");
      const a = tOf(Math.min(d2.x0, x)); const b = tOf(Math.max(d2.x0, x));
      const hitV = vr && Math.max(d2.y0, y) >= vr.y && Math.min(d2.y0, y) <= vr.y + vr.h;
      const ks = hitV ? m.shots.map((s, i) => (s.t1 > a && s.t0 < b ? i : -1)).filter((i) => i >= 0) : [];
      st.multi = new Set([...(d2.add ? [...st.multi] : []), ...ks]);
      // no video clip under it: the blocks of the first row it crosses (captions, narration, music)
      const crosses = (k: TrackKey) => { const z = rowOf(k); return !!z && !locked(k) && Math.max(d2.y0, y) >= z.y && Math.min(d2.y0, y) <= z.y + z.h; };
      const bk: BK | null = ks.length || st.multi.size || live.current.mode === "review" ? null : crosses("text") ? "cap" : crosses("narration") ? "vo" : crosses("music") ? "mus" : null;
      st.multiB = new Set(bk ? allBlocks(m, bk).filter((z) => z.t1 > a && z.t0 < b).map((z) => bkey(bk, z.id)) : []);
    }
    setCursor(d2.mode === "marquee" ? "default" : d2.mode === "kf" ? "grabbing" : d2.mode === "move" || ((d2.mode === "layer" || d2.mode === "col") && !d2.side) ? "grabbing" : "ew-resize");
    st.dirty = true;
  };
  onMoveRef.current = () => onMove(lastEv.current);

  const onUp = (e: React.PointerEvent) => {
    const T = window as unknown as { __tl?: { upAt: number; m0: unknown } };
    if (T.__tl && st.drag && st.drag.mode !== "press" && st.drag.mode !== "scrub" && st.drag.mode !== "marquee" && st.drag.mode !== "fixed") { T.__tl.upAt = performance.now(); T.__tl.m0 = live.current.man; }
    const dr = st.drag;
    st.drag = null; st.autoV = 0; st.guide = null;
    if (dr?.mode === "move" && st.zone) showZone(null); // the overlay drop row of a scene drag goes (a clip made there keeps the track)
    hideTip();
    if (dr && dr.mode !== "press") setCursor("default");
    const { x } = local(e);
    const { man: m } = live.current;
    st.dirty = true;
    if (!dr) return;
    if (dr.mode === "press") {
      const h = dr.hit;
      // a locked track's items can't be selected (CapCut); the click still moves nothing
      if (h.kind !== "empty" && h.kind !== "ruler" && h.kind !== "note" && locked(trackOf(h)) && live.current.mode !== "review") return;
      if (h.kind === "shot") {
        const sl = live.current.sel;
        if (dr.ctrl && live.current.mode !== "review") { // Ctrl+click: add / remove one clip (other kinds stay selected)
          const n = new Set(st.multi); if (n.has(h.k)) n.delete(h.k); else n.add(h.k);
          st.multi = n;
          st.mix = st.multiB.size > 0 || st.multiL.size > 0;
          st.anchor = h.k;
          pub([...n]);
          if (n.size) setSel({ kind: "vid", k: n.has(h.k) ? h.k : [...n][n.size - 1] }); else setSel(null);
        } else if (dr.shift && live.current.mode !== "review" && (st.anchor >= 0 || sl?.kind === "vid")) { // Shift+click: the range
          const a = st.anchor >= 0 && st.anchor < m.shots.length ? st.anchor : (sl as { k: number }).k;
          st.multi = new Set(Array.from({ length: Math.abs(h.k - a) + 1 }, (_, i) => Math.min(a, h.k) + i));
          pub([...st.multi]);
          setSel({ kind: "vid", k: h.k });
        } else { st.multi = new Set([h.k]); st.anchor = h.k; setSel({ kind: "vid", k: h.k }); if (live.current.mode === "review") { pause(); seek(clamp(tOf(x), m.shots[h.k].t0, m.shots[h.k].t1 - 0.02)); } }
      } else if (h.kind === "layer") {
        const L = (m.layers || []).find((z) => z.id === h.id);
        const as = (Z: typeof L) => (Z!.kind === "text" ? { kind: "text" as const, id: Z!.id } : { kind: "el" as const, id: Z!.id });
        if (L && dr.ctrl && live.current.mode !== "review") { // Ctrl+click: add / remove one layer (CapCut multi-select)
          const sl = live.current.sel;
          const n = new Set(st.multiL.size ? st.multiL : (sl?.kind === "text" || sl?.kind === "el") ? [sl.id] : []);
          if (n.has(L.id)) n.delete(L.id); else n.add(L.id);
          st.mix = st.multi.size > 0 || st.multiB.size > 0; // scenes / blocks already selected stay selected
          pub([...st.multi]);
          pubL([...n]);
          const keep = n.has(L.id) ? L : (m.layers || []).find((z) => z.id === [...n][n.size - 1]);
          setSel(keep ? as(keep) : null);
          st.dirty = true;
          return;
        }
        if (L) { setSel(as(L)); st.multiB = new Set([bkey("lay", L.id)]); pickGroup(m, bkey("lay", L.id)); }
      } else if (h.kind === "block") {
        const key = bkey(h.bk, h.id);
        if ((dr.ctrl || dr.shift) && live.current.mode !== "review") { // Ctrl+click: add / remove one; Shift+click: up to here
          let n = new Set([...st.multiB]);
          const all = allBlocks(m, h.bk);
          const ia = all.findIndex((z) => bkey(h.bk, z.id) === st.anchorB); const ib = all.findIndex((z) => z.id === h.id);
          if (dr.shift && ia >= 0 && ib >= 0) n = new Set(all.slice(Math.min(ia, ib), Math.max(ia, ib) + 1).map((z) => bkey(h.bk, z.id)));
          else { if (n.has(key)) n.delete(key); else n.add(key); st.anchorB = key; }
          st.multiB = n;
          const last = [...n][n.size - 1];
          st.mix = st.multi.size > 0 || st.multiL.size > 0; // scenes / layers already selected stay selected
          setSel(n.has(key) ? h.sel : last ? blkOf(m, h.bk, last.slice(h.bk.length + 1))?.sel ?? null : null);
        } else { st.multiB = new Set([key]); st.anchorB = key; pickGroup(m, key); setSel(h.sel); st.multi = new Set(); st.multiL = new Set(); }
      } else if (h.kind === "sel") {
        setSel(h.sel); if (h.sel?.kind === "col") go("cor");
        if (h.sel?.kind === "gfx") { st.multiB = new Set([bkey("gfx", h.sel.id)]); pickGroup(m, bkey("gfx", h.sel.id)); }
      }
      else if (h.kind === "col") { setSel({ kind: "col", k: h.k }); go("cor"); }
      else if (h.kind === "trans") { setSel({ kind: "trans", k: h.k }); }
      else if (h.kind === "note") { pause(); seek(h.t + 0.02); }
      else if (h.kind === "empty") { pause(); seek(tOf(x)); st.inside = ""; if (live.current.mode !== "review") { st.multi = new Set(); setSel(null); } }
      pub([...st.multi]);
      return;
    }
    if (dr.mode === "move") {
      player()?.peek(null);
      if (dr.up && dr.ops.length && (st.preview || dr.blind)) { // onto the overlay track: one undo step, the new clip selected
        edit(dr.ops);
        st.multi = new Set(); pub([]);
        setSel({ kind: "ov", id: dr.up });
        if (st.preview) holdPreview();
        return;
      }
      if (dr.ops.length && st.preview) { // one batch = one undo step; the block stays selected at its new place
        edit(dr.ops);
        st.multi = new Set(dr.ks.map((_, i) => dr.to + i));
        pub([...st.multi]);
        setSel({ kind: "vid", k: dr.to + dr.ks.indexOf(dr.k) });
        holdPreview();
      } else st.preview = null;
      return;
    }
    if (dr.mode === "col") {
      if (!dr.started) { go("cor"); return; }
      const c = colClips(m).find((z) => z.a === dr.a);
      if (!c || (dr.na === dr.a && dr.nb === dr.b)) return;
      edit(colOps(c, dr.na, dr.nb));
      setSel({ kind: "col", k: clamp(dr.na + dr.k - dr.a, dr.na, dr.nb) });
      return;
    }

    if (dr.mode === "tdur") {
      if (Math.abs(dr.dur - dr.dur0) > 1e-3) { edit([{ op: "set_transition", k: dr.k, type: dr.type, dur: dr.dur }]); holdPreview(); }
      else st.preview = null;
      return;
    }
    if (dr.mode === "trim") {
      player()?.peek(null);
      if (dr.op && (dr.roll || Math.abs(dr.nd) > 0.02)) {
        const r = apply(live.current.man, dr.op);
        st.preview = r && !isRefused(r) ? r : null;
        edit([dr.op]);
        holdPreview();
      } else st.preview = null;
      return;
    }
    if (dr.mode === "duck") { // the ducking shape: one edit (the graph in the Áudio tab shows the same numbers)
      liveOp?.(null);
      if (dr.op && dr.started) {
        const r = apply(m, dr.op);
        if (isRefused(r)) { st.preview = null; toast?.(r.refused, "bad"); return; }
        st.preview = r;
        edit([dr.op]);
        holdPreview();
      } else st.preview = null;
      return;
    }
    if (dr.mode === "kf") { // a point added (a click on the line), moved, or dragged off the block (removed): one edit
      if (dr.op && (dr.added || dr.started)) {
        const r = apply(m, dr.op);
        if (isRefused(r)) { st.preview = null; toast?.(r.refused, "bad"); return; }
        st.preview = r;
        edit([dr.op]);
        holdPreview();
      } else st.preview = null;
      return;
    }
    if (dr.mode === "fade") {
      if (Math.abs(dr.v - dr.v0) > 0.04) { edit([{ op: "set_fade", target: `music:${dr.k}`, ...(dr.side === "in" ? { in: dr.v } : { out: dr.v }) }]); holdPreview(); }
      else st.preview = null;
      return;
    }
    if (dr.mode === "layer") { // a block moved, trimmed or put on another sub-row: one batch, one undo
      player()?.peek(null);
      const ops = dr.ops ?? [];
      const laneMove = ops.length === 1 && "lane" in ops[0] && ops[0].lane != null;
      if (dr.started && ops.length && (Math.abs(dr.n0 - dr.t0) > 0.01 || Math.abs(dr.n1 - dr.t1) > 0.01 || laneMove)) {
        const r = applyAll(m, ops);
        if (isRefused(r)) { st.preview = null; toast?.(r.refused, "bad"); return; }
        edit(ops);
        if (dr.down != null) { setSel({ kind: "vid", k: dr.down }); st.multi = new Set([dr.down]); pub([dr.down]); holdPreview(); return; }
        if (dr.blk.bk === "mus" && r && (dr.grp?.length ?? 1) === 1) { // a music block that jumped a neighbour or changed lane has a new index
          const k = musAfter(m, ops, Number(dr.blk.id));
          if (k >= 0) { st.multiB = new Set([bkey("mus", String(k))]); setSel(musSel(k)); }
        }
        holdPreview();
      } else {
        st.preview = null;
        if (dr.started && dr.vert && !dr.bump) toast?.(dr.vert, "info");
        // a plain click (no drag) on one item of a multi-selection: just that item (CapCut), unless it is a group member
        const key = bkey(dr.blk.bk, dr.blk.id);
        if (!dr.started && (st.multiB.size > 1 || st.multi.size || st.multiL.size) && !groupOf(m, key)) {
          st.multiB = new Set([key]); st.anchorB = key; st.multi = new Set(); st.multiL = new Set(); pub([]);
          setSel(dr.blk.sel);
        }
      }
      if (dr.started && dr.bump) toast?.(dr.bump, "info");
      return;
    }
    if (dr.mode === "marquee") {
      pub([...st.multi]);
      if (st.multi.size) setSel({ kind: "vid", k: [...st.multi][0] });
      else if (st.multiB.size) { // blocks: the first one is the selection, the others move / delete with it
        const [bk, ...rest] = [...st.multiB][0].split(":");
        st.anchorB = [...st.multiB][0];
        setSel(blkOf(m, bk as BK, rest.join(":"))?.sel ?? null);
      }
    }
  };

  /** Delete / split / duplicate on a selected narration or music block. false = not a block's business (the caller
   *  does what it did before). A refusal is said in a toast and counts as handled. */
  const blockCmd = (what: "delete" | "split" | "duplicate"): boolean => {
    const { man: m, sel: s, editable: ed } = live.current;
    const now = player()?.time ?? st.t;
    const kp = what === "delete" && s?.kind === "mus" ? st.kfSel : null;
    const r = kp && m.music[kp.k] ? [{ op: "set_music_kf", k: kp.k, kf: kfShown(m.music[kp.k]).filter((p) => Math.abs(p[0] - kp.s) > 2e-3) } as EditOp] // Delete with a volume point selected removes the point
      : blockCommand(m, s, what, now, [...st.multiB]);
    if (r == null || !s) return false;
    if (typeof r === "string") { toast?.(r, "info"); return true; }
    const tr: TrackKey = s.kind === "vo" ? "narration" : s.kind === "ov" ? "overlay" : s.kind === "fx" ? "fx" : s.kind === "gfx" || s.kind === "el" ? "elements" : s.kind === "text" || s.kind === "cap" ? "text" : s.kind === "trans" ? "video" : "music";
    if (!ed || locked(tr)) { toast?.(why(tr), "bad"); return true; }
    if (kp) { pause(); st.kfSel = null; edit(r); return true; }
    const after = applyAll(m, r);
    if (isRefused(after)) { toast?.(after.refused, "bad"); return true; }
    pause();
    edit(r);
    if (what === "delete") { st.multiB = new Set(); setSel(null); }
    else if (what === "duplicate" && after && s.kind === "ov") { // the copy of an overlay clip is selected
      const had = new Set((m.overlays || []).map((z) => z.id));
      const nw = (after.overlays || []).find((z) => !had.has(z.id));
      if (nw) { st.multiB = new Set([bkey("ov", nw.id)]); setSel({ kind: "ov", id: nw.id }); }
    } else if (what === "duplicate" && after && s.kind === "fx") { // the copy of an effect is selected
      const had = new Set((m.fx || []).map((z) => z.id));
      const nw = (after.fx || []).find((z) => !had.has(z.id));
      if (nw) { st.multiB = new Set([bkey("fx", nw.id)]); setSel({ kind: "fx", id: nw.id }); }
    } else if (what === "duplicate" && after) { // the copy is selected (CapCut)
      const k = musAfter(m, r, selMus(s), true);
      if (k >= 0) { st.multiB = new Set([bkey("mus", String(k))]); setSel(musSel(k)); }
    }
    return true;
  };
  const cmdRef = useRef(blockCmd);
  cmdRef.current = blockCmd;
  /** The block keys of everything selected that can be grouped (Ctrl+click on blocks of any track). */
  const selectedKeys = (): string[] => {
    const { sel: s } = live.current;
    const keys = new Set<string>([...st.multiB].filter((z) => /^(ov|lay|cap|gfx|sfx):/.test(z)));
    st.multiL.forEach((id) => keys.add(bkey("lay", id)));
    if (s?.kind === "cap") keys.add(bkey("cap", s.key));
    else if (s?.kind === "text" || s?.kind === "el") keys.add(bkey("lay", s.id));
    else if (s?.kind === "gfx") keys.add(bkey("gfx", s.id));
    else if (s?.kind === "ov") keys.add(bkey("ov", s.id));
    else if (s?.kind === "mus" && selSfx(s)) keys.add(bkey("sfx", selSfx(s)!));
    return [...keys];
  };
  const groupCmd = (what: "group" | "ungroup"): boolean => {
    const { man: m, editable: ed } = live.current;
    if (!ed) { toast?.(RO_MSG, "bad"); return true; }
    const keys = selectedKeys();
    if (what === "group") {
      if (keys.length < 2) { toast?.("Para agrupar, selecione dois ou mais blocos (Ctrl+clique em cada um) e aperte Ctrl+G.", "info"); return true; }
      pause();
      edit([{ op: "group", members: keys }]);
      st.multiB = new Set(keys);
      return true;
    }
    const g = keys.map((k) => groupOf(m, k)).find(Boolean);
    if (!g) { toast?.("Este bloco não está em um grupo.", "info"); return true; }
    pause();
    edit([{ op: "ungroup", id: g.id }]);
    st.inside = "";
    return true;
  };
  const grpRef = useRef(groupCmd);
  grpRef.current = groupCmd;
  useEffect(() => {
    if (!groupRef) return;
    groupRef.current = (what) => grpRef.current(what);
    return () => { groupRef.current = null; };
  }, [groupRef]);
  // The editor shell owns Delete / Ctrl+B / S / Ctrl+D (one key handler, ReviewEditor): it asks here first what the
  // command means for a selected narration / music / sound block (blockRef), then does its own for scenes and layers.
  useEffect(() => {
    if (!blockRef) return;
    blockRef.current = (what) => cmdRef.current(what);
    return () => { blockRef.current = null; };
  }, [blockRef]);
  /** Esc while something is being dragged: nothing is committed, the block is back, the tooltip goes (CapCut). The rest
   *  of the gesture (the mouse is still down) does nothing. */
  const cancelDrag = (): boolean => {
    const dr = st.drag;
    if (!dr || dr.mode === "press" || dr.mode === "fixed" || dr.mode === "scrub") return false;
    st.drag = { mode: "fixed" };
    st.preview = null; st.guide = null; st.autoV = 0; st.dirty = true;
    if (dr.mode === "kf" && dr.added) st.kfSel = null;
    if (dr.mode === "marquee") { st.multi = new Set(); st.multiB = new Set(); pub([]); }
    hideTip();
    player()?.peek(null);
    setCursor("default");
    return true;
  };
  const cancelRef = useRef(cancelDrag);
  cancelRef.current = cancelDrag;
  useEffect(() => { // capture phase: an Esc that cancels a drag is not also the shell's "deselect"
    const on = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (S.current.lib) { S.current.lib = null; S.current.preview = null; S.current.guide = null; S.current.dirty = true; } // a library drag: the browser cancels it; the ghost goes now
      if (cancelRef.current()) { e.preventDefault(); e.stopImmediatePropagation(); }
    };
    window.addEventListener("keydown", on, true);
    return () => window.removeEventListener("keydown", on, true);
  }, []);

  /** Acceptance counter: from now to the first frame drawn from a new manifest (window.__tl.lat). */
  const mark = () => { const T = window as unknown as { __tl?: { upAt: number; m0: unknown } }; if (T.__tl) { T.__tl.upAt = performance.now(); T.__tl.m0 = live.current.man; } };
  useEffect(() => { // test hooks for the acceptance run (headless Chrome)
    Object.assign(window, { __tlMark: mark, __tlShots: () => live.current.man.shots.length, __tlSeek: seek, __tlMan: () => live.current.man, __tlEdit: edit,
      __tlDrag: () => JSON.parse(JSON.stringify(st.drag ?? null)),
      __tlGeo: () => { const r = cv.current!.getBoundingClientRect(); return { left: r.left, top: r.top, pps: pps(), sx: st.sx, sy: st.sy, rows: rows.map((z) => ({ k: z.k, y: r.top + z.y - st.sy, h: z.h, n: z.n })), lanes: { text: lanes.text, el: lanes.el, ov: lanes.ov, textG: lanes.textG, elG: lanes.elG, fx: man.fx || [] }, multi: [...st.multi].sort((x, y) => x - y), sel: live.current.sel, multiB: [...st.multiB], preview: !!st.preview, drag: st.drag?.mode ?? null }; },
      // the music track for the acceptance run (client px): every lane's box, the sounds' row, and for block k its volume
      // points, where the line is at time t, and its fade handles
      __tlMus: (k?: number, t?: number) => {
        const cr = cv.current!.getBoundingClientRect(); const mr = rowOf("music"); const m = live.current.man;
        if (!mr) return null;
        const cy = (yy: number) => cr.top + yy - st.sy;
        const box = (b: { y: number; h: number }) => ({ y: cy(b.y), h: b.h, mid: cy(b.y + b.h / 2) });
        const b = k != null ? m.music[k] : undefined;
        const lb = b ? musLaneBox(mr, laneOf(b)) : null;
        return { lanes: Array.from({ length: mus.lanes }, (_, i) => box(musLaneBox(mr, i))), sfx: mus.sfx ? box(sfxBox(mr)) : null, bottom: cy(mr.y + mr.h), kfSel: st.kfSel,
          ...(b && lb ? { pts: kfShown(b).map(([s, db]) => ({ s, db, x: cr.left + xOf(b.t0 + s - b.src_in), y: cy(dbY(db, lb)) })),
            line: t != null ? { x: cr.left + xOf(t), y: cy(dbY(kfAt(b, t), lb)) } : null, yOf: Object.fromEntries([12, 6, 0, -6, -12, -18, -24, -30].map((d) => [d, cy(dbY(d, lb))])),
            fade: { in: { x: cr.left + fadeX(b, "in"), y: cy(lb.y + 8) }, out: { x: cr.left + fadeX(b, "out"), y: cy(lb.y + 8) } } } : {}) };
      } });
  });
  /** After a drop the live preview stays until the edited manifest arrives (the [man] effect clears it). */
  const holdPreview = () => { const p = st.preview; window.setTimeout(() => { if (st.preview === p) { st.preview = null; st.dirty = true; } }, 400); };
  const onLeave = () => { if (!st.drag) { st.hoverX = null; st.dirty = true; skimTo(null); setCursor("default"); } };
  const onDouble = (e: React.MouseEvent) => {
    const { x, y } = local(e);
    const h = hitAt(x, y);
    {
      const m = live.current.man;
      const key = h.kind === "block" ? bkey(h.bk, h.id) : h.kind === "layer" ? bkey("lay", h.id) : h.kind === "sel" && h.sel?.kind === "gfx" ? bkey("gfx", h.sel.id) : "";
      const g = key ? groupOf(m, key) : null;
      if (g && st.inside !== g.id) { // a group: the double click goes inside, to edit one block (CapCut: composite clip)
        st.inside = g.id; st.multiB = new Set([key]); st.anchorB = key; st.dirty = true;
        toast?.(`Dentro de “${g.name}”: edite um bloco de cada vez. Clique fora para sair.`, "info");
        return;
      }
    }
    if (h.kind === "layer") { // a text layer: edit its words in the inspector
      if (layerTrack(live.current.man, h.id) === "text") { setSel({ kind: "text", id: h.id }); go("text:edit"); }
      else { setSel({ kind: "el", id: h.id }); go("elem:edit"); } // a library element: its params, first text field focused
    } else if (h.kind === "sel" && h.sel?.kind === "gfx") { setSel(h.sel); go("elem:edit"); // a house card / graphic / logo
    } else if (h.kind === "trans") setSel({ kind: "trans", k: h.k });
    else if (h.kind === "shot" && live.current.editable) {
      const r = cv.current!.getBoundingClientRect();
      const s = live.current.man.shots[h.k];
      const vr = rowOf("video")!;
      onPick(h.k, new DOMRect(r.left + xOf(s.t0), r.top + vr.y - st.sy, xOf(s.t1) - xOf(s.t0), vr.h));
    }
  };
  /** Right-click: select what is under the cursor (a clip inside the multi-selection keeps it) and hand it to the menu. */
  const onCtx = (e: React.MouseEvent) => {
    if (!onMenu) return;
    e.preventDefault();
    if (st.drag) return;
    const { x, y } = local(e);
    const h = hitAt(x, y);
    const tt = tOf(x);
    const m = live.current.man;
    let hit: MenuHit;
    if (h.kind === "shot") {
      if (!(st.multi.has(h.k) && st.multi.size > 1)) { st.multi = new Set([h.k]); pub([h.k]); setSel({ kind: "vid", k: h.k }); }
      hit = { on: "clip", k: h.k, t: tt };
    } else if (h.kind === "trans") { setSel({ kind: "trans", k: h.k }); hit = { on: "trans", k: h.k }; }
    else if (h.kind === "layer") {
      const text = layerTrack(m, h.id) === "text";
      setSel(text ? { kind: "text", id: h.id } : { kind: "el", id: h.id });
      hit = { on: "layer", kind: text ? "text" : "el", id: h.id, t: tt };
    } else if (h.kind === "col") { setSel({ kind: "col", k: h.k }); hit = { on: "col", k: h.k, t: tt }; }
    else if (h.kind === "block") { // a block of the multi-selection keeps it
      const key = bkey(h.bk, h.id);
      if (!(st.multiB.has(key) && st.multiB.size > 1)) st.multiB = new Set([key]);
      st.anchorB = key;
      setSel(h.sel);
      const s = h.sel!;
      hit = s.kind === "cap" ? { on: "cap", key: s.key, i: s.i, t: tt } : s.kind === "vo" ? { on: "vo", id: s.id, t: tt, part: selPart(s), n: st.multiB.size }
        : s.kind === "mus" ? { on: "mus", t: tt, k: selMus(s), n: st.multiB.size, sfx: selSfx(s) } : s.kind === "ov" ? { on: "ov", id: s.id, t: tt } : s.kind === "fx" ? { on: "fx", id: s.id, t: tt } : { on: "empty", track: "text", t: tt };
    }
    else if (h.kind === "sel" && h.sel?.kind === "col" && h.sel.k == null && !onReelGrade(m, y)) { // empty part of the colour row
      st.multi = new Set(); pub([]); setSel(null);
      hit = { on: "empty", track: "color", t: tt };
    } else if (h.kind === "sel" && h.sel) {
      const s = h.sel;
      setSel(s);
      hit = s.kind === "gfx" ? { on: "gfx", id: s.id, t: tt } : { on: "col", k: null, t: tt };
    } else {
      if (h.kind === "empty") { st.multi = new Set(); pub([]); setSel(null); } // like a left click on empty space
      hit = { on: "empty", track: h.kind === "ruler" ? "ruler" : h.kind === "note" ? "notes" : h.kind === "empty" && h.track ? h.track : rows[rows.length - 1].k, t: tt };
    }
    st.dirty = true;
    onMenu(hit, e.clientX, e.clientY);
  };

  const onWheel = useCallback((e: WheelEvent) => {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) {
      const r = cv.current!.getBoundingClientRect();
      setZoom(S.current.zoom * Math.pow(1.0018, -e.deltaY), e.clientX - r.left);
    } else if (!e.shiftKey && Math.abs(e.deltaY) >= Math.abs(e.deltaX) && maxSy() > 0) {
      setSy(S.current.sy + e.deltaY); // plain wheel: the rows, when they don't all fit (CapCut)
    } else { // Shift+wheel, a sideways swipe, or rows that all fit: along the time
      const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      S.current.sx = clamp(S.current.sx + d, 0, maxSx());
      S.current.dirty = true;
      if (S.current.hoverX != null) skimTo(S.current.hoverX);
    }
  }, [setZoom]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const el = cv.current;
    if (!el) return;
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [onWheel]);

  // ---------------------------------------------------------------- library drag (HTML5 DnD)
  /** Why a drop on this track can't apply (null = it can). */
  const blockOf = (k: TrackKey) => (!live.current.editable ? RO_MSG : locked(k) ? lockMsg(k) : null);
  const showZone = (k: TrackKey | null) => { if (st.zone !== k) { st.zone = k; setZone(k); } };
  const libOver = (e: React.DragEvent) => {
    const types = e.dataTransfer.types;
    if (types.includes("Files")) { fileOver(e); return; }
    const media = types.includes(DRAG_MEDIA);
    const trans = types.includes(DRAG_TRANS);
    { // the track this item belongs on shows as a drop row while it is empty
      const zk: TrackKey | null = types.includes(DRAG_FX) ? "fx" : types.includes(DRAG_LUT) ? "color" : types.includes(DRAG_TEXT) ? "text" : types.includes(DRAG_EL) ? "elements" : types.includes(DRAG_MUSIC) ? "music" : media ? "overlay" : null;
      if (zk && zk !== st.zone && MODE_TRACKS[live.current.mode].includes(zk)) showZone(zk);
    }
    {
      const { y: fy } = local(e);
      const fr = rowOf("fx");
      const overFx = !!fr && fy >= fr.y && fy < fr.y + fr.h;
      if (types.includes(DRAG_FX) || (types.includes(DRAG_LUT) && overFx)) { // an effect / filter: a free block where it lands (the Efeitos track)
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        const { x } = local(e);
        const m = live.current.man;
        const body = m.body ?? m.duration;
        const t0 = clamp(snapT(tOf(x)), 0, Math.max(0, body - MIN_FX));
        const lane = overFx && fr ? clamp(Math.floor((fy - fr.y - 4) / (fr.lh ?? LANE)), 0, fr.n) : null;
        const vignette = libDrag.fx?.type === "vignette";
        st.lib = { src: null, trans: null, x, over: true, block: blockOf("fx"), fxGhost: { t0, t1: Math.min(body, t0 + 3), lane, label: String(libDrag.fx?.name ?? (libDrag.lut ? lutName(libDrag.lut) : "Filtro")), vignette } };
        st.preview = null;
        st.dirty = true;
        return;
      }
    }
    if (types.includes(DRAG_LUT)) { // accepted even on a read-only version: the drop then says why it can't apply
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      const { x, y } = local(e);
      const m = live.current.man;
      const cr = rowOf("color");
      const onColor = !!cr && y >= cr.y && y < cr.y + cr.h;
      const tt = tOf(x);
      const k = m.shots.findIndex((z) => tt >= z.t0 && tt < z.t1);
      // on a shot (video track, or empty colour track above it): that shot becomes a filter clip; on a colour clip:
      // all of its shots; past the end: the whole reel
      const c = onColor && k >= 0 ? colClips(m).find((z) => k >= z.a && k <= z.b) : undefined;
      const lutKs = c ? Array.from({ length: c.b - c.a + 1 }, (_, i) => c.a + i) : k < 0 ? null : [k];
      st.lib = { src: null, trans: null, x, over: true, lut: libDrag.lut || "", lutKs, block: blockOf("color") };
      st.preview = null;
      st.dirty = true;
      return;
    }
    const text = types.includes(DRAG_TEXT);
    if (text || types.includes(DRAG_EL) || types.includes(DRAG_MUSIC)) { // accepted even when blocked: the drop says why
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      const { x } = local(e);
      const m = live.current.man;
      const track: TrackKey = text ? "text" : types.includes(DRAG_EL) ? "elements" : "music";
      const lib: Lib = { src: null, trans: null, x, over: true, block: blockOf(track) };
      st.preview = null;
      if (track === "music") {
        // CapCut: an audio dropped on the timeline is one more clip where it lands. On a block it replaces that block's
        // sound; a reel with no music at all gets a song as its bed (the whole reel), as before.
        const asset = libDrag.music || "";
        const { y } = local(e);
        const mr = rowOf("music");
        const inRow = !!mr && y >= mr.y && y < mr.y + mr.h;
        const sub = mr && inRow ? musSubAt(mr, y) : null;
        const tt = tOf(x);
        const over = sub && !sub.sfx ? m.music.findIndex((z) => laneOf(z) === sub.lane && tt >= z.t0 && tt < z.t1) : -1;
        if (over >= 0) lib.musK = over;
        else if (!m.music.length && audioDrag.kind !== "sfx") lib.music = true;
        else if (asset) {
          const t0 = clamp(snapT(tt), 0, Math.max(0, m.duration - 0.2));
          lib.add = { asset, t0: Math.round(t0 * 1e4) / 1e4, dur: audioDrag.dur || 0, ...(sub && !sub.sfx ? { lane: sub.lane } : {}) };
          const r = lib.block ? null : apply(m, { op: "add_music", ...lib.add });
          if (isRefused(r)) lib.block = r.refused; else st.preview = r;
        }
      } else {
        const body = m.body ?? m.duration;
        const len = text ? 3 : libDrag.el?.dur ?? 4;
        const t0 = clamp(snapT(tOf(x)), 0, Math.max(0, body - (text ? 0.3 : 1)));
        const label = text ? String(libDrag.text?.text ?? "Texto") : libDrag.el?.label || "Elemento";
        lib.ghost = { track, t0, t1: Math.min(body, t0 + len), label: text ? `T  ${label}` : label };
      }
      st.lib = lib;
      st.dirty = true;
      return;
    }
    if (!media && !trans) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    const { x, y } = local(e);
    const lsrc = libDrag.src;
    const ovL = media && lsrc && MODE_TRACKS[live.current.mode].includes("overlay") ? ovLaneAt(y) : null;
    if (lsrc && ovL != null) { // media above the main track: one more clip over the main video, where it lands, on the layer under the cursor
      const mo = live.current.man;
      const body = mo.body ?? mo.duration;
      const t0 = clamp(snapT(tOf(x)), 0, Math.max(0, body - 0.5));
      const s = mo.sources[lsrc];
      const len = Math.min(3, s?.kind === "clip" ? (s.dur ?? 3) - 0.06 : 3);
      st.preview = null;
      st.lib = { src: lsrc, trans: null, x, over: true, block: blockOf("overlay"),
        ghost: { track: "overlay", t0, t1: Math.min(body, t0 + len), label: s?.label || s?.name || lsrc, lane: ovL } };
      st.dirty = true;
      return;
    }
    if (blockOf("video")) { st.lib = { src: null, trans: null, x, over: true, block: blockOf("video") }; return; }
    const m = live.current.man;
    const tt = tOf(x);
    const lib: Lib = { src: media ? libDrag.src : null, trans: trans ? libDrag.trans : null, x, over: true };
    st.preview = null;
    if (media && lib.src) {
      const vr = rowOf("video");
      const k = m.shots.findIndex((s) => tt >= s.t0 && tt < s.t1);
      const s = m.shots[k];
      const onMiddle = vr && y >= vr.y && y < vr.y + vr.h && s && tt > s.t0 + (s.t1 - s.t0) * 0.3 && tt < s.t1 - (s.t1 - s.t0) * 0.3;
      if (onMiddle && s.src !== lib.src && (e.altKey || (s.t1 - s.t0) * pps() > 90)) lib.swapK = k; // the middle of a clip = replace it
      else {
        const cuts = [...m.shots.map((z) => z.t0), m.shots[m.shots.length - 1].t1];
        let at = 0; let bd = Infinity;
        cuts.forEach((c, i) => { const d = Math.abs(c - tt); if (d < bd) { bd = d; at = i; } });
        at = Math.min(at, m.shots.length);
        const d = dropLength(m, lib.src);
        const r = apply(m, { op: "insert_shot", at, src: lib.src, d, ripple: true });
        if (r && !isRefused(r)) {
          if (at >= m.shots.length && r.shots.length <= m.shots.length) { // resolve drops a shot that starts at the narration end
            lib.block = "O vídeo termina junto com a narração: não cabe uma cena depois da última. Solte num corte para inserir, ou no meio de uma cena para trocar.";
          } else st.preview = Object.assign(r, { _at: at });
        }
      }
    } else if (trans) {
      let cut = 1; let bd = Infinity;
      m.shots.forEach((s, i) => { if (i && Math.abs(s.t0 - tt) < bd) { bd = Math.abs(s.t0 - tt); cut = i; } });
      lib.cutK = cut;
    }
    st.lib = lib;
    st.dirty = true;
  };
  useEffect(() => { // a drag from the library that ends anywhere (dropped elsewhere, Esc) takes its drop row away
    const end = () => { if (S.current.zone) { S.current.zone = null; setZone(null); } };
    window.addEventListener("dragend", end); window.addEventListener("drop", end);
    return () => { window.removeEventListener("dragend", end); window.removeEventListener("drop", end); };
  }, []);
  const libLeave = (e?: React.DragEvent) => {
    const to = e?.relatedTarget as Node | null;
    if (!to || !(e!.currentTarget as Node).contains(to)) showZone(null); // really out of the timeline (not onto one of its children)
    st.lib = null; st.preview = null; st.guide = null; st.files = null; st.dirty = true;
  };
  const r3 = (x: number) => Math.round(x * 1000) / 1000;

  // ---------------------------------------------------------------- files from the computer (Tiago 2026-12-05, CapCut)
  // Dropped on the timeline they are uploaded like an Importar (so they are in Mídia / Áudio too) and placed where they
  // fell: images / videos on the main video at the nearest cut (or on the overlay track under the cursor), audio on the
  // music track at the cursor. Several files: one after another from there.
  const fileRef = useRef(onFile);
  fileRef.current = onFile;
  const fileOver = (e: React.DragEvent) => {
    e.preventDefault(); // always: a file the browser opened itself would leave the editor
    e.dataTransfer.dropEffect = "copy";
    const { x, y } = local(e);
    const m = live.current.man;
    const md = live.current.mode;
    const items = Array.from(e.dataTransfer.items || []).filter((i) => i.kind === "file");
    const audio = items.length > 0 && items.every((i) => i.type.startsWith("audio/"));
    const fl = audio || !MODE_TRACKS[md].includes("overlay") ? null : ovLaneAt(y);
    const track: FileGhost["track"] = audio ? "music" : fl != null ? "overlay" : "video";
    const zk: TrackKey = audio ? "music" : "overlay";
    if (zk !== st.zone && MODE_TRACKS[md].includes(zk)) showZone(zk);
    const n = items.length;
    const label = n > 1 ? `${n} arquivos` : "Soltar para enviar";
    const tt = tOf(x);
    const block = isDemo() ? DEMO_NOTE : md === "review" ? "Abra o Editor para soltar arquivos na linha do tempo."
      : audio && !MODE_TRACKS[md].includes("music") ? "Áudio vai na faixa de música: abra o modo avançado."
      : blockOf(track) ?? (!fileRef.current ? "Aqui não dá para soltar arquivos." : null);
    let fg: FileGhost;
    if (track === "video") {
      const cuts = [...m.shots.map((z) => z.t0), m.shots[m.shots.length - 1].t1];
      let at = 0; let bd = Infinity;
      cuts.forEach((c, i) => { const d = Math.abs(c - tt); if (d < bd) { bd = d; at = i; } });
      fg = { track, at, t0: cuts[at], t1: cuts[at] + 3, label, block };
    } else if (track === "overlay") {
      const body = m.body ?? m.duration;
      const t0 = clamp(snapT(tt), 0, Math.max(0, body - 0.5));
      fg = { track, t0, t1: Math.min(body, t0 + 3), lane: fl ?? 0, label, block };
    } else {
      const t0 = clamp(snapT(tt), 0, Math.max(0, m.duration - 0.2));
      fg = { track, t0, t1: t0 + 4, label, block };
    }
    st.files = fg; st.lib = null; st.preview = null; st.dirty = true;
  };
  const placeFiles = async (files: File[], fg: FileGhost) => {
    if (!fileRef.current) return;
    if (st.pend) { // one upload at a time: the same file again is not sent twice (Tiago dropped his 470 MB clip again)
      const again = files.find((f) => uploads.has(f));
      toast?.(again ? `${again.name}: ${uploads.again(again)}` : "Já há um envio em andamento: veja o quadro de envios no canto da tela. Solte o próximo arquivo quando ele terminar.", "bad");
      return;
    }
    const kindOk = files.filter((f) => MEDIA_FILE.test(f.name) || AUDIO_FILE.test(f.name));
    const bad = files.filter((f) => !kindOk.includes(f));
    if (bad.length) toast?.(`${fileNames(bad)}: tipo não aceito. Use JPG, PNG, HEIC, MP4 ou MOV (ou MP3, WAV, M4A, AAC, OGG para áudio).`, "bad");
    const big = kindOk.filter((f) => f.size > FILE_CAP(f));
    if (big.length) toast?.(`${fileNames(big)}: grande demais (até 30 MB por imagem, 2 GB por vídeo, 60 MB por áudio).`, "bad");
    let go = kindOk.filter((f) => !big.includes(f));
    if (!MODE_TRACKS[live.current.mode].includes("music") && go.some((f) => AUDIO_FILE.test(f.name))) {
      toast?.("Áudio vai na faixa de música: abra o modo avançado para soltar áudio.", "bad");
      go = go.filter((f) => !AUDIO_FILE.test(f.name));
    }
    if (!go.length) return;
    let vAt = fg.at ?? null; // the next insertion cut on the main video (null: media go on the overlay track)
    let ovT = fg.t0; let muT = fg.t0;
    let placed = 0;
    for (const [i, f] of go.entries()) {
      const isAudio = AUDIO_FILE.test(f.name);
      const m = live.current.man;
      const track: FileGhost["track"] = isAudio ? "music" : vAt != null ? "video" : "overlay";
      const t0 = track === "music" ? muT : track === "overlay" ? ovT : (vAt! < m.shots.length ? m.shots[vAt!].t0 : m.shots[m.shots.length - 1].t1);
      st.pend = { track, t0, t1: t0 + 3, label: `Enviando ${i + 1} de ${go.length}…`, at: vAt ?? undefined, lane: fg.lane };
      st.dirty = true;
      try {
        const up = fileRef.current; // the latest one: each file sees the manifest the previous one made
        if (!up) break;
        const pend = st.pend;
        const r = await up(f, (n, total) => { // the upload block counts up, then says the engine is preparing it
          if (st.pend !== pend || !pend) return;
          const of = go.length > 1 ? ` ${i + 1} de ${go.length}` : "";
          pend.label = n >= total ? `Preparando${of}…` : `Enviando${of}… ${Math.floor((n / total) * 100)}%`;
          st.dirty = true;
        });
        const m2 = live.current.man;
        if (r.kind === "media" && track !== "music") {
          const mm = { ...m2, sources: { ...m2.sources, [r.src]: r.entry } };
          if (track === "video") {
            const at = Math.min(vAt!, mm.shots.length);
            const op: EditOp = { op: "insert_shot", at, src: r.src, d: dropLength(mm, r.src), ripple: true };
            const pr = apply(mm, op);
            if (isRefused(pr)) { toast?.(`${f.name}: ${pr.refused} Ficou em Mídia.`, "bad"); continue; }
            if (pr && at >= mm.shots.length && pr.shots.length <= mm.shots.length) {
              toast?.(`${f.name}: o vídeo termina junto com a narração, não cabe uma cena depois da última. Ficou em Mídia.`, "bad"); continue;
            }
            edit([op]);
            setSel({ kind: "vid", k: at });
            vAt = at + 1;
          } else {
            const body = mm.body ?? mm.duration;
            const len = Math.min(3, r.entry?.kind === "clip" ? (r.entry.dur ?? 3) - 0.06 : 3);
            const a = Math.min(ovT, Math.max(0, body - 0.5));
            const b = Math.min(body, a + len);
            edit([{ op: "add_overlay", src: r.src, t0: r3(a), t1: r3(b), ...(fg.lane != null ? { lane: fg.lane } : {}) }]);
            ovT = b;
          }
          placed++;
        } else if (r.kind === "audio") {
          const add = { asset: r.asset, t0: Math.round(Math.min(muT, Math.max(0, m2.duration - 0.2)) * 1e4) / 1e4, ...(r.dur ? { dur: r.dur } : {}) };
          const ops: EditOp[] = [{ op: "add_music", ...add }];
          const pr = apply(m2, ops[0]);
          if (isRefused(pr)) { toast?.(`${f.name}: ${pr.refused} Ficou na aba Áudio.`, "bad"); continue; }
          edit(ops);
          const k = musAfter(m2, ops, -1);
          if (k >= 0) { st.multiB = new Set([bkey("mus", String(k))]); setSel(musSel(k)); }
          muT = add.t0 + (r.dur || 4);
          placed++;
        }
      } catch (err) {
        toast?.(`${f.name}: ${err instanceof Error ? err.message : "o envio falhou"}`, "bad");
      } finally {
        st.pend = null; st.dirty = true;
      }
    }
    if (placed && go.length > 1) toast?.(`${placed} de ${go.length} arquivos na linha do tempo (e na Mídia).`, "ok");
  };
  const libDrop = (e: React.DragEvent) => {
    mark();
    if (st.files || e.dataTransfer.types.includes("Files")) { // files from the computer
      e.preventDefault();
      const fg = st.files;
      st.files = null; st.lib = null; st.preview = null; st.dirty = true;
      showZone(null);
      if (!fg) return;
      if (fg.block) { toast?.(fg.block, "bad"); return; }
      void placeFiles(Array.from(e.dataTransfer.files), fg);
      return;
    }
    const lib = st.lib;
    const pv = st.preview as (PlayerManifest & { _at?: number }) | null;
    st.lib = null; st.preview = null; st.guide = null; st.dirty = true;
    showZone(null);
    if (!lib) return;
    e.preventDefault();
    if (lib.block) { toast?.(lib.block, "bad"); return; }
    if (lib.fxGhost) { // an effect / filter dropped: a block at the cursor, in the row under it
      const g = lib.fxGhost;
      let pay: Record<string, unknown> | null = null;
      try { const raw = e.dataTransfer.getData(DRAG_FX); pay = raw ? JSON.parse(raw) : libDrag.fx ?? null; } catch { pay = libDrag.fx ?? null; }
      const lutId = e.dataTransfer.getData(DRAG_LUT) || libDrag.lut;
      if (!pay && lutId) pay = { type: "grade", lut: lutId, name: lutName(lutId) };
      if (!pay) return;
      const m = live.current.man;
      const id = `f${Math.max(0, ...(m.fx || []).map((z) => Number(/^f(\d+)$/.exec(z.id)?.[1] ?? 0))) + 1}`;
      edit([{ ...pay, op: "add_fx", t0: r3(g.t0), t1: r3(g.t1), ...(g.lane != null ? { lane: g.lane } : {}) } as EditOp]);
      st.multiB = new Set([bkey("fx", id)]);
      setSel({ kind: "fx", id });
      libDrag.fx = null; libDrag.lut = null;
      return;
    }
    const lut = e.dataTransfer.getData(DRAG_LUT) || lib.lut;
    if (lut && lib.lutKs !== undefined) {
      edit(lib.lutKs ? lib.lutKs.map((k) => ({ op: "set_color", k, lut }) as EditOp) : [{ op: "set_color", all: true, lut }]);
      if (lib.lutKs) setSel({ kind: "col", k: lib.lutKs[0] });
      libDrag.lut = null;
      return;
    }
    if (lib.music || lib.musK != null || lib.add) {
      const asset = e.dataTransfer.getData(DRAG_MUSIC) || libDrag.music;
      if (!asset) return;
      const m = live.current.man;
      if (lib.musK != null) { edit([{ op: "set_music", asset, k: lib.musK }]); setSel(musSel(lib.musK)); }
      else if (lib.add) {
        const ops: EditOp[] = [{ op: "add_music", ...lib.add, asset }];
        edit(ops);
        const k = musAfter(m, ops, -1);
        if (k >= 0) { st.multiB = new Set([bkey("mus", String(k))]); setSel(musSel(k)); }
      } else { edit([{ op: "set_music", asset }]); setSel(musSel(0)); }
      return;
    }
    if (lib.ghost?.track === "overlay") {
      const src = e.dataTransfer.getData(DRAG_MEDIA) || lib.src;
      if (src) edit([{ op: "add_overlay", src, t0: r3(lib.ghost.t0), t1: r3(lib.ghost.t1), ...(lib.ghost.lane != null ? { lane: lib.ghost.lane } : {}) }]);
      return;
    }
    if (lib.ghost) {
      const { track, t0, t1 } = lib.ghost;
      const raw = e.dataTransfer.getData(track === "text" ? DRAG_TEXT : DRAG_EL);
      let pay: Record<string, unknown> | null = null;
      try { pay = raw ? JSON.parse(raw) : null; } catch { pay = null; }
      if (track === "text") {
        const f = pay ?? libDrag.text;
        if (!f) return;
        edit([{ ...f, op: "add_text", text: String(f.text ?? "Texto"), t0: r3(t0), t1: r3(t1) } as EditOp]);
      } else {
        const asset = String(pay?.asset ?? libDrag.el?.asset ?? "");
        if (!asset) return;
        edit([{ op: "add_element", asset, t0: r3(t0), t1: r3(t1) }]);
      }
      return;
    }
    const src = e.dataTransfer.getData(DRAG_MEDIA) || lib.src;
    const tr = e.dataTransfer.getData(DRAG_TRANS) || lib.trans;
    if (src && lib.swapK != null) { edit([{ op: "swap", k: lib.swapK, src }]); setSel({ kind: "vid", k: lib.swapK }); }
    else if (src && pv && pv._at != null) {
      edit([{ op: "insert_shot", at: pv._at, src, d: dropLength(live.current.man, src), ripple: true }]);
      setSel({ kind: "vid", k: pv._at });
    } else if (tr && lib.cutK != null) {
      edit([{ op: "set_transition", k: lib.cutK, type: tr === "none" ? null : (tr as TransitionType), dur: 0.5 }]);
      setSel(tr === "none" ? null : { kind: "trans", k: lib.cutK });
      const cx = xOf(live.current.man.shots[lib.cutK]?.t0 ?? 0);
      if (tr !== "none" && Math.abs(cx - lib.x) > 14) toast?.(`Transição posta no corte mais próximo (entre as cenas ${lib.cutK} e ${lib.cutK + 1}).`, "info");
    }
  };

  // ---------------------------------------------------------------- tooltip
  const showTip = (x: number, text: string) => {
    const el = tip.current;
    if (!el) return;
    el.textContent = text;
    el.style.display = "block";
    el.style.transform = `translateX(${clamp(x - 40, 4, st.w - 120)}px)`;
  };
  const hideTip = () => { if (tip.current) tip.current.style.display = "none"; };

  // ---------------------------------------------------------------- keys (the editor shell has S / Q / W / Delete / Ctrl+Z)
  useEffect(() => {
    let shuttle = 0;
    const stopShuttle = () => { if (shuttle) { cancelAnimationFrame(shuttle); shuttle = 0; } };
    const on = (e: KeyboardEvent) => {
      if (typing(e)) return; // the same rule as the editor shell: a focused control keeps its own keys
      const k = e.key.toLowerCase();
      const ctrl = e.ctrlKey || e.metaKey;
      if (k === "n" && !ctrl && live.current.mode !== "review") { setSnap((x) => !x); return; }
      if (k === "z" && e.shiftKey && !ctrl) { e.preventDefault(); setZoom(1); S.current.sx = 0; return; }
      if (ctrl && (e.key === "=" || e.key === "+")) { e.preventDefault(); setZoom(S.current.zoom * 1.4); return; }
      if (ctrl && e.key === "-") { e.preventDefault(); setZoom(S.current.zoom / 1.4); return; }
      if ((e.key === "ArrowUp" || e.key === "ArrowDown") && !ctrl && !e.altKey) { // previous / next cut
        e.preventDefault(); pause();
        const m = live.current.man;
        const now = player()?.time ?? S.current.t;
        const cuts = [...m.shots.map((s) => s.t0), m.duration];
        seek(e.key === "ArrowUp" ? [...cuts].reverse().find((c) => c < now - 1e-3) ?? 0 : cuts.find((c) => c > now + 1e-3) ?? m.duration);
        return;
      }
      if (ctrl && k === "a" && live.current.mode !== "review") { // every video clip
        e.preventDefault();
        const all = live.current.man.shots.map((_, i) => i);
        S.current.multi = new Set(all); pub(all); S.current.dirty = true;
        setSel({ kind: "vid", k: 0 });
        return;
      }
      // Esc belongs to the editor shell (a popup first, else deselect: one press, one thing)
      if (e.key === "Home") { e.preventDefault(); pause(); seek(0); return; }
      if (e.key === "End") { e.preventDefault(); pause(); seek(live.current.man.duration); return; }
      if (k === "k" && !ctrl) { stopShuttle(); pause(); return; }
      if (k === "l" && !ctrl) { stopShuttle(); const p = player(); if (p && !p.isPlaying) void p.play(); return; }
      if (k === "j" && !ctrl) { // backwards at 1x (picture only: the mix plays forwards)
        pause(); stopShuttle();
        let last = performance.now();
        const step = (now: number) => {
          const p = player(); if (!p) return;
          const nt = p.time - (now - last) / 1000; last = now;
          p.seek(Math.max(0, nt));
          shuttle = nt > 0 ? requestAnimationFrame(step) : 0;
        };
        shuttle = requestAnimationFrame(step);
      }
    };
    window.addEventListener("keydown", on);
    return () => { window.removeEventListener("keydown", on); stopShuttle(); };
  }, [setZoom, pause, seek, player, setSel, multiRef]);

  // ---------------------------------------------------------------- scrollbar drag
  const barDown = (e: React.PointerEvent) => {
    e.preventDefault();
    const x0 = e.clientX; const s0 = st.sx;
    const full = Dn() * pps() + PAD_R;
    const mv = (ev: PointerEvent) => { st.sx = clamp(s0 + ((ev.clientX - x0) / st.w) * full, 0, maxSx()); st.dirty = true; };
    const up = () => { window.removeEventListener("pointermove", mv); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", mv);
    window.addEventListener("pointerup", up);
  };

  const vbarDown = (e: React.PointerEvent) => {
    e.preventDefault();
    const y0 = e.clientY; const s0 = st.sy;
    const k = (st.totalH - RULER) / Math.max(1, st.h - RULER);
    const mv = (ev: PointerEvent) => setSy(s0 + (ev.clientY - y0) * k);
    const up = () => { window.removeEventListener("pointermove", mv); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", mv);
    window.addEventListener("pointerup", up);
  };

  const setTrack = (tr: TrackName, f: "hidden" | "locked" | "muted") => edit([{ op: "set_track", track: tr, [f]: !ts[tr]?.[f] }]);
  const kAt = man.shots.findIndex((s) => t > s.t0 + 0.05 && t < s.t1 - 0.05);
  const multi = multiRef.current.length;
  /** "Adicionar texto": the first Texto preset at the playhead, 3 s (like a click on it in the library). */
  const addText = () => {
    go("lib:texto");
    const p = defaultText(man);
    const body = man.body ?? man.duration;
    if (!p) { toast?.("Nenhuma fonte de texto disponível nesta versão.", "bad"); return; }
    if (t >= body - 0.3) { toast?.("Coloque o cursor antes do fim da narração para pôr um texto.", "bad"); return; }
    edit([{ op: "add_text", ...p, t0: r3(t), t1: r3(Math.min(body, t + 3)) }]);
  };
  const canDup = sel?.kind === "vid" || sel?.kind === "text" || sel?.kind === "el" || sel?.kind === "mus";

  return (
    <>
      {mode !== "review" && (
        <div className="tlbar">
          <button className="rv-ib" title="Desfazer (Ctrl+Z)" disabled={busy || !canUndo} onClick={() => edit([{ op: "undo" }])}><Icon name="undo" size={19} /></button>
          <button className="rv-ib" title="Refazer (Ctrl+Shift+Z)" disabled={busy || !canRedo} onClick={() => edit([{ op: "redo" }])}><Icon name="redo" size={19} /></button>
          <span className="rv-sep" />
          <button className="rv-ib" title="Dividir (Ctrl+B)" disabled={busy} onClick={() => go("split")}><Icon name="vertical_split" size={19} /></button>
          <button className="rv-ib" title="Apagar à esquerda do cursor (Q)" disabled={busy || kAt < 0} onClick={() => { const op = cutAtPlayhead(man, t, "left"); if (typeof op !== "string") edit([op]); }}><Icon name="first_page" size={19} /></button>
          <button className="rv-ib" title="Apagar à direita do cursor (W)" disabled={busy || kAt < 0} onClick={() => { const op = cutAtPlayhead(man, t, "right"); if (typeof op !== "string") edit([op]); }}><Icon name="last_page" size={19} /></button>
          <button className="rv-ib" title={multi > 1 ? `Excluir as ${multi} cenas (Delete)` : "Excluir o selecionado (Delete)"} disabled={busy || !sel} onClick={() => go("delete")}><Icon name="delete" size={19} /></button>
          <button className="rv-ib" title="Duplicar (Ctrl+D)" disabled={busy || !canDup} onClick={() => go("duplicate")}><Icon name="content_copy" size={19} /></button>
          <span className="rv-sep" />
          <button className="rv-ib" title="Recortar / enquadrar" onClick={() => go("video:recorte")}><Icon name="crop" size={19} /></button>
          {mode === "adv" && <button className="rv-ib" title="Velocidade" onClick={() => go("speed")}><Icon name="speed" size={19} /></button>}
          <button className="rv-ib" title="Ocultar rosto" onClick={() => go("faces")}><Icon name="face_retouching_off" size={19} /></button>
          <button className="rv-ib" title="Trocar mídia" onClick={() => go("lib:midia")}><Icon name="swap_horiz" size={19} /></button>
          {mode === "adv" && (
            <>
              <span className="rv-sep" />
              <button className="rv-ib" title="Adicionar texto no cursor" onClick={addText}><Icon name="title" size={19} /></button>
              <button className="rv-ib" title="Adicionar elemento" onClick={() => go("lib:elementos")}><Icon name="category" size={19} /></button>
            </>
          )}
          <span style={{ flex: 1 }} />
          {outside(man) > 0 && (
            <span className="tlout" title="O vídeo termina junto com a narração: estas cenas do fim ficaram depois dela e não entram no reel. Desfaça (Ctrl+Z), ou encurte ou exclua outra cena para trazê-las de volta.">
              <Icon name="warning" size={15} />{outside(man) === 1 ? "1 cena fora do reel" : `${outside(man)} cenas fora do reel`}</span>
          )}
          <span className="rv-hint tlkeys">Alt + borda: mover o corte</span>
          <button className={`rv-ib${skim ? " on" : ""}`} title="Prévia ao passar o mouse na linha do tempo" onClick={() => setSkim(!skim)}><Icon name="preview" size={19} /></button>
          <button className={`rv-ib${snap ? " on" : ""}`} title="Ímã: encaixar nos cortes, no cursor e nas falas (N)" onClick={() => setSnap(!snap)}><Icon name="join" size={19} /></button>
          <button className={`rv-ib${magnet ? " on" : ""}`} aria-pressed={magnet}
            title={magnet ? "Ímã da faixa principal ligado: as cenas ficam grudadas (Excluir fecha o espaço). Clique para desligar." : "Ímã da faixa principal desligado: tirar uma cena deixa o lugar vazio (preto). Clique para ligar."}
            onClick={() => setMagnet(!magnet)}><Icon name={magnet ? "link" : "link_off"} size={19} /></button>
          <span className="rv-sep" />
          <button className="rv-ib" title="Menos zoom, em torno do cursor (Ctrl+−, Ctrl+roda)" onClick={() => setZoom(zoom / 1.4)}><Icon name="zoom_out" size={19} /></button>
          <input type="range" style={{ width: 110 }} title="Zoom (Ctrl + roda do mouse)" min={Math.log(ZMIN)} max={Math.log(80)} step={0.01} value={Math.log(zoom)} onChange={(e) => setZoom(Math.exp(Number(e.target.value)))} />
          <button className="rv-ib" title="Mais zoom, em torno do cursor (Ctrl+=, Ctrl+roda)" onClick={() => setZoom(zoom * 1.4)}><Icon name="zoom_in" size={19} /></button>
          <button className="rv-ib" title="Ajustar à tela (Shift+Z)" onClick={() => { setZoom(1); st.sx = 0; }}><Icon name="fit_screen" size={19} /></button>
        </div>
      )}
      <div className="tlbody">
        <div className="heads" onWheel={(e) => setSy(st.sy + e.deltaY)}>
          <div className="ruler" style={{ cursor: "default", height: RULER }} />
          <div className="hrows" ref={headRows}>
          {rows.map(({ k, h }) => {
            const L = ts[k as TrackName] || {};
            const tr = TRACK[k];
            return (
              <div key={k} className={`thead${tr.main ? " main" : ""}${L.locked ? " locked" : ""}`} style={{ height: h }}>
                <div className="thead-rs" title="Arraste para mudar a altura desta faixa (duplo clique: altura normal)"
                  onDoubleClick={() => setHs(k, null)}
                  onPointerDown={(e) => {
                    e.preventDefault();
                    const y0 = e.clientY; const s0 = hs[k] ?? 1; const h0 = h;
                    const mv = (ev: PointerEvent) => setHs(k, s0 * Math.max(16, h0 + ev.clientY - y0) / h0);
                    const up = () => { window.removeEventListener("pointermove", mv); window.removeEventListener("pointerup", up); };
                    window.addEventListener("pointermove", mv); window.addEventListener("pointerup", up);
                  }} />
                {tr.main && (
                  <button className="cover" title="Capa" style={{ backgroundImage: capaUrl ? `url(${capaUrl})` : undefined }} onClick={onCapa}><span>Capa</span></button>
                )}
                <span className="nm"><Icon name={tr.i} size={16} />{tr.main ? "" : tr.n}</span>
                {k !== "notes" && (
                  <>
                    <button className={`rv-ib${L.locked ? " on" : ""}`} title={L.locked ? "Desbloquear" : "Bloquear"} disabled={busy} onClick={() => setTrack(k as TrackName, "locked")}>
                      <Icon name={L.locked ? "lock" : "lock_open"} size={16} /></button>
                    {tr.eye ? (
                      <button className={`rv-ib${L.hidden ? " off" : ""}`} title={L.hidden ? "Mostrar" : "Ocultar"} disabled={busy} onClick={() => setTrack(k as TrackName, "hidden")}>
                        <Icon name={L.hidden ? "visibility_off" : "visibility"} size={16} /></button>
                    ) : <span className="gap" />}
                    {tr.mute ? (
                      <button className={`rv-ib${L.muted ? " off" : ""}`} title={L.muted ? "Ligar o som" : "Silenciar"} disabled={busy} onClick={() => setTrack(k as TrackName, "muted")}>
                        <Icon name={L.muted ? "volume_off" : "volume_up"} size={16} /></button>
                    ) : <span className="gap" />}
                  </>
                )}
              </div>
            );
          })}
          </div>
        </div>
        <div className="tlcv" ref={wrap} onDragOver={libOver} onDragLeave={libLeave} onDrop={libDrop}>
          <canvas ref={cv} onPointerDown={onDown} onPointerMove={(e) => onMove(e)} onPointerUp={onUp} onPointerCancel={(e) => { cancelDrag(); onUp(e); }}
            onPointerLeave={onLeave} onDoubleClick={onDouble} onContextMenu={onCtx} />
          <div className="tlph" ref={ph}><i onPointerDown={phDown} title="Arraste para mover o cursor" /></div>
          <div className="tltip" ref={tip} />
          <div className="tlsb"><div ref={bar} onPointerDown={barDown} /></div>
          <div className="tlvsb" style={{ top: RULER }}><div ref={vbar} onPointerDown={vbarDown} title="Rolar as faixas (roda do mouse; Shift+roda anda no tempo, Ctrl+roda dá zoom)" /></div>
        </div>
      </div>
    </>
  );
}

/** Where scene k of manifest o is in manifest n (REVIEW-1 #3): the same index when it still holds the same piece of
 *  the same media; else the one place that does; else the same index when the scene count did not change (it was
 *  edited in place: trim, swap, speed); else the one scene of the same media; else null (not certain: clear). */
function remapShot(o: PlayerManifest, n: PlayerManifest, k: number): number | null {
  const s = o.shots[k];
  if (!s) return null;
  const strong = (x: PlayerShot) => x.src === s.src && x.kind === s.kind && Math.abs((x.in ?? 0) - (s.in ?? 0)) < 0.1;
  if (n.shots[k] && strong(n.shots[k])) return k;
  const js = n.shots.flatMap((x, j) => (strong(x) ? [j] : []));
  if (js.length === 1) return js[0];
  if (js.length === 0 && o.shots.length === n.shots.length && k < n.shots.length) return k;
  const ws = n.shots.flatMap((x, j) => (x.src === s.src && x.kind === s.kind ? [j] : []));
  return js.length === 0 && ws.length === 1 ? ws[0] : null;
}

/** The name an effect / filter block shows: the one it was given, else its LUT's, else what it is. */
export function fxLabel(f: { type: string; name?: string; grade?: ColorGrade }): string {
  if (f.name) return f.name;
  if (f.type === "vignette") return "Vinheta";
  const lut = f.grade?.lut;
  return lut && lut !== "none" ? lutName(lut) : "Ajuste";
}

function layerTrack(m: PlayerManifest, id: string): string {
  return (m.layers || []).find((x) => x.id === id)?.kind === "text" ? "text" : "elements";
}

/** One item of the Texto / Elementos tracks in its sub-row. id = layer id, caption chunk key or look graphic id. */
type LaneItem = { kind: "cap" | "text" | "el" | "gfx" | "wm" | "ov"; id: string; i: number; t0: number; t1: number; label: string; lane: number };

/** Items that overlap in time go in sub-rows: greedy by start time (stable), hand-added layers above the look
 *  (captions, graphics, end card, logo). The timeline's drawing and hit-testing both read these lanes. */
function packLanes(m: PlayerManifest) {
  // tlcore packRows = the engine's edit_blocks.pack: a block put on a row by hand (own) keeps it, the others take the
  // first row free at their time, in time order
  type In = Omit<LaneItem, "lane"> & { own?: number | null };
  const pack = (items: In[], from: number) => {
    const rows = packRows(items.map((x, j) => ({ id: String(j), t0: x.t0, t1: x.t1, lane: x.own })));
    const out = items.map(({ own: _own, ...x }, j) => ({ ...x, lane: from + rows.get(String(j))! })).sort((a, b) => a.t0 - b.t0);
    return { out, n: items.length ? Math.max(...rows.values()) + 1 : 0 };
  };
  // the look's pieces and the logo pack separately (logo last): a card slid in time keeps its sub-row instead of
  // trading places with the logo, whose clip starts where the card used to. g = how many sub-rows each kind has
  // (hand-added layers, the look's pieces or the captions, the logo): a block moves between the rows of its kind
  const track = (layers: In[], look: In[]) => {
    const a = pack(layers, 0);
    const b = pack(look.filter((x) => x.kind !== "wm"), a.n);
    const c = pack(look.filter((x) => x.kind === "wm"), a.n + b.n);
    return { items: [...b.out, ...c.out, ...a.out], n: Math.max(1, a.n + b.n + c.n), g: [a.n, b.n, c.n] as [number, number, number] };
  };
  const L = m.layers || [];
  const lk = m.look;
  const text = track(
    L.flatMap((x) => (x.kind === "text" ? [{ kind: "text" as const, id: x.id, i: 0, t0: x.t0, t1: x.t1, label: `T  ${x.text}`, own: x.lane }] : [])),
    m.captions.chunks.map((c, i) => ({ kind: "cap" as const, id: c.key || "", i, t0: c.t0, t1: c.t1, label: c.lines.join(" "), own: c.lane })),
  );
  // Elementos: hand-added elements, the look's cards / graphics / end card and the logo all share the track's rows: a
  // block goes on the first row free at its time, a new row only when none is (the logo packs last, under the rest).
  // An element's own `lane` is the row it was dropped on (engine edit_text.set_lane).
  const elItems: In[] = [
    ...L.flatMap((x) => (x.kind === "element" ? [{ kind: "el" as const, id: x.id, i: 0, t0: x.t0, t1: x.t1, label: x.label || x.asset, own: x.lane }] : [])),
    ...(lk?.graphics || []).map((g) => ({ kind: "gfx" as const, id: g.id, i: 0, t0: g.t0, t1: g.t1, label: lk?.items?.find((x) => x.id === g.id)?.label || g.label || g.asset })),
    ...(lk?.end_card ? [{ kind: "gfx" as const, id: "end_card", i: 0, t0: lk.end_card.t0, t1: lk.end_card.t1, label: "Cartela final" }] : []),
  ];
  // the logo: one clip per segment where it shows (PlayerOverlay canvasItems reads the same segs)
  const wmItems: In[] = (lk?.watermark?.segs || []).map(([a, z], i) => ({ kind: "wm" as const, id: wmId(i), i, t0: a, t1: z, label: "Logo" }));
  const elRows = (() => {
    const r1 = packRows(elItems.map((x, j) => ({ id: String(j), t0: x.t0, t1: x.t1, lane: x.own })));
    const r2 = packRows([
      ...elItems.map((x, j) => ({ id: String(j), t0: x.t0, t1: x.t1, lane: r1.get(String(j))! })),
      ...wmItems.map((x, j) => ({ id: `w${j}`, t0: x.t0, t1: x.t1 })),
    ]);
    const out = [...elItems.map(({ own: _o, ...x }, j) => ({ ...x, lane: r2.get(String(j))! })), ...wmItems.map(({ own: _o, ...x }, j) => ({ ...x, lane: r2.get(`w${j}`)! }))];
    return { items: out.sort((a, b) => a.t0 - b.t0), n: out.length ? Math.max(...out.map((x) => x.lane)) + 1 : 0 };
  })();
  const el = { items: elRows.items, n: Math.max(1, elRows.n), g: [Math.max(1, elRows.n), 0, 0] as [number, number, number] };
  const ov = pack((m.overlays || []).map((o) => ({ kind: "ov" as const, id: o.id, i: 0, t0: o.t0, t1: o.t1, label: ovLabel(m, o), own: o.lane })), 0);
  // narration blocks may overlap (Phill 2026-11-25): the ones that do take the next sub-row of Narração
  const voRows = packRows(m.vo.filter((v) => !v.off).flatMap((v) => voParts(v).map((p, k) => ({ id: `${v.id}#${k}`, t0: p.t0, t1: p.t1 }))));
  const voN = Math.max(1, ...[...voRows.values()].map((x) => x + 1));
  return { text: text.items, textN: text.n, textG: text.g, el: el.items, elN: el.n, elG: el.g, ov: ov.out, ovN: Math.max(1, ov.n), voRows, voN };
}
/** The name of an overlay clip on the timeline: the one it was given, else its media's. */
export const ovLabel = (m: PlayerManifest, o: { name?: string; src: string; audio?: string }) =>
  o.name || m.sources[o.src]?.label || m.sources[o.src]?.name || o.src;
/** Which sub-row every text, element and caption is on (a drag to another row that changes none of this is not an edit). */
const rowSig = (m: PlayerManifest) => { const p = packLanes(m); return [...p.text, ...p.el, ...p.ov].filter((x) => x.kind !== "gfx" && x.kind !== "wm").map((x) => `${x.kind}:${x.id}:${x.lane}`).concat((m.fx || []).map((z) => `fx:${z.id}:${z.row}`)).sort().join("|"); };

/** A look piece the user can move and trim in time: the cards, the graphics and the logo (not the end card, which
 *  closes the reel, nor a cut's transition). */
function gfxMoves(m: PlayerManifest, h: Hit): h is Extract<Hit, { kind: "sel" }> & { sel: { kind: "gfx"; id: string } } {
  if (h.kind !== "sel" || h.sel?.kind !== "gfx") return false;
  return !!blkOf(m, "gfx", h.sel.id);
}

const GRADE_F = ["exposure", "contrast", "saturation", "temperature", "lut", "lut_strength"] as const;
/** The engine's LUT label (edit_color._lut_label): last path part after "__", underscores to spaces, Title Case. */
const lutName = (id: string) => (id.split("/").pop() || id).split("__").pop()!.replace(/_/g, " ").trim().toLowerCase()
  .replace(/(^|[^\p{L}])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase());
const reelGrade = (m: PlayerManifest) => !!m.color && Object.values(m.color).some((v) => v != null && v !== 0 && v !== "none");

type ColClip = { a: number; b: number; key: string; label: string; g: ColorGrade };
/** The ops that remove the colour clip covering shot k (all of its shots), or the reel-wide grade (k null). */
export const colRemoveOps = (m: PlayerManifest, k: number | null | undefined): EditOp[] => {
  if (k == null) return [{ op: "set_color", all: true, reset: true }];
  const c = colClips(m).find((z) => k >= z.a && k <= z.b) ?? { a: k, b: k };
  return Array.from({ length: c.b - c.a + 1 }, (_, i) => ({ op: "set_color", k: c.a + i, reset: true }) as EditOp);
};
/** CapCut-style filter / adjustment clips: consecutive shots with the same own grade, named by the LUT ("Ajuste" without). */
export function colClips(m: PlayerManifest): ColClip[] {
  const out: ColClip[] = [];
  m.shots.forEach((s, i) => {
    const key = gradeKey(s.color);
    if (!key) return;
    const last = out[out.length - 1];
    if (last && last.b === i - 1 && last.key === key) { last.b = i; return; }
    const lut = s.color!.lut;
    out.push({ a: i, b: i, key, g: s.color!, label: lut && lut !== "none" ? lutName(lut) : "Ajuste" });
  });
  return out;
}
/** A colour clip moved / stretched to shots na..nb: the shots it left lose their own grade, the shots it now covers
 *  get exactly its fields (null clears a field the target had). */
function colOps(c: ColClip, na: number, nb: number): EditOp[] {
  const ops: EditOp[] = [];
  for (let k = c.a; k <= c.b; k++) if (k < na || k > nb) ops.push({ op: "set_color", k, reset: true });
  const f = Object.fromEntries(GRADE_F.map((x) => [x, c.g[x] ?? null]));
  for (let k = na; k <= nb; k++) if (k < c.a || k > c.b) ops.push({ op: "set_color", k, ...f } as EditOp);
  return ops;
}

/** move_shot ops (applied in order, as tlcore and the engine do) that gather the clips `ks` (ascending) as one
 *  block at slot `to` among the other clips. Only the selected clips move, so the others keep their transitions. */
function blockOps(n: number, ks: number[], to: number): EditOp[] {
  if (ks.length >= n) return [];
  const set = new Set(ks);
  const others = Array.from({ length: n }, (_, i) => i).filter((i) => !set.has(i));
  let cur = Array.from({ length: n }, (_, i) => i);
  const ops: EditOp[] = [];
  ks.forEach((b, i) => {
    const k = cur.indexOf(b);
    const rest = cur.filter((x) => x !== b);
    const at = i > 0 ? rest.indexOf(ks[i - 1]) + 1 : to === 0 ? rest.indexOf(others[0]) : rest.indexOf(others[to - 1]) + 1;
    if (at !== k) ops.push({ op: "move_shot", k, to: at });
    rest.splice(at, 0, b);
    cur = rest;
  });
  return ops;
}

// ---------------------------------------------------------------- caption / narration / music blocks
/** A selection that names one narration block (`part` of its line) or one music block (`k` in manifest.music). */
export const voSel = (id: string, part = 0): Sel => ({ kind: "vo", id, part });
export const musSel = (k = 0): Sel => ({ kind: "mus", k });
export const selPart = (s: Sel): number => (s?.kind === "vo" ? s.part ?? 0 : 0);
export const selMus = (s: Sel): number => (s?.kind === "mus" ? s.k ?? 0 : 0);
/** One of the look's entrance sounds ("Efeitos sonoros") selected: a music-track selection that names the sound by the
 *  id of its graphic (k = -1: it is not a music block). */
export const sfxSel = (id: string): Sel => ({ kind: "mus", k: -1, sfx: id });
export const selSfx = (s: Sel): string | null => (s?.kind === "mus" ? s.sfx ?? null : null);
export const sfxOf = (m: PlayerManifest, id: string) => (m.look?.sfx || []).find((x) => x.for === id);

/** The music track's sub-rows: how many lanes its blocks use, and whether the look's sounds get their row. */
function musicRows(m: PlayerManifest): { lanes: number; sfx: boolean } {
  return { lanes: Math.min(MAX_LANES, musLanes(m.music)), sfx: (m.look?.sfx || []).some((x) => !!x.for) };
}

/** Where block k of m is after `ops` (-1 = not found): the engine re-orders the blocks by time and lane. copy = the
 *  new copy a dup_music made; k = -1 = the block an add_music made. */
export function musAfter(m: PlayerManifest, ops: EditOp[], k: number, copy = false): number {
  const tagged = { ...m, music: m.music.map((z, j) => ({ ...z, _id: j }) as MusicBlock) };
  const r = applyAll(tagged, ops);
  if (!r || isRefused(r)) return -1;
  const id = (z: MusicBlock) => (z as { _id?: number })._id;
  if (k < 0) return r.music.findIndex((z) => id(z) == null);
  const js = r.music.flatMap((z, j) => (id(z) === k ? [j] : []));
  if (!copy || js.length < 2) return js[0] ?? -1;
  const o = m.music[k]; // of the two, the copy is the one that is not where the original was
  return js.find((j) => Math.abs(r.music[j].t0 - o.t0) > 1e-3) ?? js.sort((a, b) => laneOf(r.music[b]) - laneOf(r.music[a]))[0];
}

/** The fades of an audio block, drawn on it: the part the sound is still coming up / going down is shaded. */
function fadeRamps(g: CanvasRenderingContext2D, x0: number, x1: number, y: number, h: number, fin: number, fout: number) {
  const w = Math.max(3, x1 - x0 - 2);
  const top = y + 4; const bot = y + h - 4;
  const lim = w / 2;
  g.save();
  g.beginPath(); g.roundRect(x0, top, w, h - 8, 4); g.clip();
  for (const [fw, ax, dir] of [[Math.min(fin, lim), x0, 1], [Math.min(fout, lim), x0 + w, -1]] as [number, number, number][]) {
    if (fw < 3) continue;
    g.fillStyle = "rgba(9,12,18,.42)";
    g.beginPath(); g.moveTo(ax, top); g.lineTo(ax + dir * fw, top); g.lineTo(ax, bot); g.closePath(); g.fill();
    g.strokeStyle = "rgba(255,255,255,.55)"; g.lineWidth = 1;
    g.beginPath(); g.moveTo(ax, bot); g.lineTo(ax + dir * fw, top); g.stroke();
  }
  g.restore();
}
const dbTxt = (db: number) => (db <= -60 ? "mudo" : `${db > 0 ? "+" : db < 0 ? "−" : ""}${Math.abs(db).toFixed(1)} dB`);

/** cap / vo / mus / sfx: caption, narration, music and look-sound blocks. lay = a text / element layer (id = its layer
 *  id), gfx = a look piece (a card, a graphic, "watermark" = the logo): they share the same move / trim drag. */
export type BK = "cap" | "vo" | "mus" | "sfx" | "lay" | "gfx" | "ov" | "fx";
const BK_TRACK: Record<BK, TrackKey> = { cap: "text", vo: "narration", mus: "music", sfx: "music", lay: "text", gfx: "elements", ov: "overlay", fx: "fx" };
/** The name of a block's media, for the message when it is dropped on a track that cannot hold it. */
const BK_KIND: Record<BK, string> = { cap: "legenda", vo: "narração", mus: "áudio", sfx: "efeito sonoro", lay: "texto ou elemento", gfx: "peça do visual", ov: "clipe de vídeo", fx: "efeito ou filtro" };
/** Why a block cannot go to track `over` (another media type), or null when that drop is handled elsewhere (an overlay clip onto the
 *  main track). Short, in pt-BR, and says where it can go. */
function crossMsg(bk: BK, over: TrackKey, own: TrackKey = BK_TRACK[bk]): string | null {
  if (own === over) return null;
  if (bk === "ov" && over === "video") return null; // overlay -> main track is a real move (overlay_to_main)
  const to = TRACK[over]?.n ?? "essa faixa";
  switch (bk) {
    case "fx": return over === "color"
      ? "A faixa Cor tem os filtros ligados às cenas. Um filtro solto no tempo fica na faixa Efeitos: solte numa linha dela."
      : `Efeitos e filtros só valem na faixa Efeitos: eles mudam a imagem, não são uma imagem nem um som (a faixa ${to} não os aceita).`;
    case "vo": return over === "music"
      ? "A narração não vai para a trilha de música: as falas vêm do Roteiro e definem o tempo do vídeo. Mude o tempo arrastando para os lados."
      : `A narração só fica na faixa Narração (a faixa ${to} não é de áudio de voz).`;
    case "mus": case "sfx": return over === "narration"
      ? "Música e efeitos sonoros não vão para a narração: ela só recebe as falas do Roteiro. Solte numa linha da faixa Música."
      : `Áudio só vai em faixas de áudio: solte numa linha da faixa Música (a faixa ${to} é de imagem).`;
    case "cap": case "lay": return `${bk === "cap" ? "Uma legenda" : own === "elements" ? "Um elemento" : "Um texto"} não cabe na faixa ${to}. Solte numa linha da faixa ${TRACK[own].n}${bk === "lay" ? " (texto e elemento têm faixas diferentes)" : ""}.`;
    default: return `${BK_KIND[bk][0].toUpperCase()}${BK_KIND[bk].slice(1)} não cabe na faixa ${to}. Solte numa linha da faixa ${TRACK[own].n}.`;
  }
}
const bkey = (bk: BK, id: string) => `${bk}:${id}`;
/** The block key of a caption / narration / music / sound selection ("" for anything else). */
const selKey = (s: Sel): string => (s?.kind === "fx" ? bkey("fx", s.id) : s?.kind === "ov" ? bkey("ov", s.id) : s?.kind === "cap" ? bkey("cap", s.key) : s?.kind === "vo" ? bkey("vo", `${s.id}#${selPart(s)}`)
  : s?.kind === "mus" ? (selSfx(s) ? bkey("sfx", selSfx(s)!) : bkey("mus", String(selMus(s)))) : "");
/** One block as the move / trim drag sees it. A move keeps t0 >= lo and t1 <= hi; the left edge stops at loL, the right
 *  one at hiR; min = shortest length. why = what to say when the block stops short of the cursor. */
type Blk = { bk: BK; id: string; t0: number; t1: number; min: number; lo: number; hi: number; loL: number; hiR: number; sel: Sel;
  why: { L?: string; R?: string; lo?: string; hi?: string } };
const VO_STOP = "Duas falas não tocam ao mesmo tempo: a fala parou na vizinha.";
const VO_END = "O vídeo termina junto com a narração, e a última cena não tem mais vídeo para acompanhar: a fala parou aqui.";
const MUS_STOP = "Uma música de cada vez: o bloco parou no vizinho.";

export function blkOf(m: PlayerManifest, bk: BK, id: string): Blk | null {
  const body = m.body ?? m.duration;
  if (bk === "fx") { // an effect / filter block: anywhere in the body
    const f = (m.fx || []).find((x) => x.id === id);
    return f ? { bk, id, t0: f.t0, t1: f.t1, min: MIN_FX, lo: 0, hi: body, loL: 0, hiR: body, sel: { kind: "fx", id }, why: {} } : null;
  }
  if (bk === "lay") { // a text / element layer: anywhere in the body
    const L = (m.layers || []).find((x) => x.id === id);
    if (!L) return null;
    const text = L.kind === "text";
    return { bk, id, t0: L.t0, t1: L.t1, min: text ? 0.3 : 1, lo: 0, hi: body, loL: 0, hiR: body, sel: text ? { kind: "text", id } : { kind: "el", id }, why: {} };
  }
  if (bk === "ov") { // a clip of the overlay track: anywhere in the body, no longer than its media from its in-point
    const o = (m.overlays || []).find((x) => x.id === id);
    if (!o) return null;
    const dur = m.sources[o.src]?.dur ?? null;
    const loL = o.kind === "clip" ? Math.max(0, o.t0 - (o.in ?? 0)) : 0;
    const hiR = o.kind === "clip" && dur != null ? Math.min(body, o.t0 + dur - 0.05 - (o.in ?? 0)) : body;
    return { bk, id, t0: o.t0, t1: o.t1, min: 0.5, lo: 0, hi: body, loL, hiR, sel: { kind: "ov", id },
      why: { L: "O vídeo começa aqui: não há imagem antes.", R: "O vídeo acaba aqui: não há mais imagem." } };
  }
  if (bk === "gfx") { // a card, a graphic or the logo: anywhere in the body (the engine makes the graphic again at a new length)
    const w = m.look?.watermark;
    const wi = wmSeg(id);
    if (wi != null) { // the logo: one block per piece it was split into (whole reel until it is); a piece stops at its neighbours
      const sg = w?.segs[wi];
      if (!sg) return null;
      const pieces = m.look?.boxes?.watermark?.spans != null;
      const lo = pieces ? (w!.segs[wi - 1]?.[1] ?? 0) : 0;
      const hi = pieces ? (w!.segs[wi + 1]?.[0] ?? body) : body;
      const t1 = pieces ? sg[1] : w!.segs[w!.segs.length - 1][1];
      const nb = "O logo parou no pedaço vizinho.";
      return { bk, id, t0: sg[0], t1, min: MIN_WM, lo, hi, loL: lo, hiR: hi, sel: { kind: "gfx", id }, why: pieces ? { L: nb, R: nb, lo: nb, hi: nb } : {} };
    }
    const g = m.look?.graphics.find((x) => x.id === id);
    return g && g.kind !== "transition" ? { bk, id, t0: g.t0, t1: g.t1, min: MIN_GFX, lo: 0, hi: body, loL: 0, hiR: body, sel: { kind: "gfx", id }, why: {} } : null;
  }
  if (bk === "cap") {
    const i = m.captions.chunks.findIndex((c) => c.key === id);
    const c = m.captions.chunks[i];
    return c ? { bk, id, t0: c.t0, t1: c.t1, min: MIN_CAP, lo: 0, hi: body, loL: 0, hiR: body, sel: { kind: "cap", key: id, i }, why: {} } : null;
  }
  if (bk === "vo") {
    const [lid, ps] = id.split("#");
    const part = Number(ps) || 0;
    const v = m.vo.find((x) => x.id === lid);
    const p = v && voParts(v)[part];
    if (!v || !p) return null;
    const { lo, hi } = voRoom(m, lid, part);
    const seq = spineBlocks(m);
    const last = seq.length > 0 && seq[seq.length - 1].id === lid && seq[seq.length - 1].part === part;
    const src0 = p.t0 - p.in; const src1 = p.t0 + voDur(v) - p.in;
    return { bk, id, t0: p.t0, t1: p.t1, min: MIN_VO, lo, hi, loL: Math.max(lo, src0), hiR: Math.min(hi, src1), sel: voSel(lid, part),
      why: { L: src0 > lo + 1e-6 ? "A fala começa aqui: não há áudio antes." : VO_STOP, R: src1 < hi - 1e-6 ? "A fala termina aqui: não há mais áudio." : last ? VO_END : VO_STOP,
        lo: lo > 0 ? VO_STOP : undefined, hi: last ? VO_END : VO_STOP } };
  }
  if (bk === "sfx") { // a look entrance sound: anywhere in the body, no longer than its file
    const x = sfxOf(m, id);
    if (!x) return null;
    const t1 = sfxEnd(x); const src0 = x.t - (x.in ?? 0);
    return { bk, id, t0: x.t, t1, min: MIN_SFX, lo: 0, hi: body, loL: Math.max(0, src0), hiR: Math.min(body, src0 + sfxDur(x)), sel: sfxSel(id),
      why: { L: "O efeito sonoro começa aqui: não há som antes.", R: "O efeito sonoro termina aqui: não há mais som." } };
  }
  const k = Number(id);
  const b = m.music[k];
  if (!b) return null;
  const row = m.music.filter((x, j) => j !== k && laneOf(x) === laneOf(b)); // its neighbours: the blocks of its own lane
  const prev = Math.max(0, ...row.filter((x) => x.t1 <= b.t0 + 1e-6).map((x) => x.t1));
  const next = Math.min(m.duration, ...row.filter((x) => x.t0 >= b.t1 - 1e-6).map((x) => x.t0));
  return { bk, id, t0: b.t0, t1: b.t1, min: musMin(b), lo: 0, hi: m.duration, loL: Math.max(prev, b.t0 - b.src_in), hiR: next, sel: musSel(k),
    why: { L: b.t0 - b.src_in > prev + 1e-6 ? "A música começa aqui: não há áudio antes do início dela." : prev > 0 ? MUS_STOP : undefined, R: next < m.duration - 1e-6 ? MUS_STOP : undefined, lo: MUS_STOP, hi: MUS_STOP } };
}

/** Every block of one kind, in time order. */
function allBlocks(m: PlayerManifest, bk: BK): { id: string; t0: number; t1: number }[] {
  const out = bk === "fx" ? (m.fx || []).map((x) => ({ id: x.id, t0: x.t0, t1: x.t1 })) : bk === "ov" ? (m.overlays || []).map((x) => ({ id: x.id, t0: x.t0, t1: x.t1 })) : bk === "lay" ? (m.layers || []).map((x) => ({ id: x.id, t0: x.t0, t1: x.t1 })) : bk === "gfx" ? [] : bk === "cap" ? m.captions.chunks.map((c) => ({ id: c.key || "", t0: c.t0, t1: c.t1 }))
    : bk === "vo" ? m.vo.flatMap((v) => voParts(v).map((p, k) => ({ id: `${v.id}#${k}`, t0: p.t0, t1: p.t1 })))
      : bk === "sfx" ? (m.look?.sfx || []).filter((x) => x.for).map((x) => ({ id: x.for!, t0: x.t, t1: sfxEnd(x) }))
        : m.music.map((x, k) => ({ id: String(k), t0: x.t0, t1: x.t1 }));
  return out.sort((a, b) => a.t0 - b.t0);
}

/** How far (seconds, [earliest, latest]) the blocks g of one kind may move together: to the reel's ends, and to the
 *  blocks on their track that are not moving (narration: soundbites too; the last narration block: as far as the last
 *  scene has video). Captions only stop at the reel's ends: they may overlap. */
function groupRange(m: PlayerManifest, g: Blk[]): [number, number] {
  const bk = g[0].bk;
  const FREE = ["cap", "sfx", "lay", "gfx", "ov", "fx", "vo"]; // narration too (Phill 2026-11-25): it may overlap
  if (g.every((b) => FREE.includes(b.bk))) return [Math.max(...g.map((b) => b.lo - b.t0)), Math.min(...g.map((b) => b.hi - b.t1))];
  const ids = new Set(g.map((b) => b.id));
  // narration: one row (with the soundbites); music: each lane by itself (blocks of different lanes may overlap)
  const seqs = bk === "vo" ? [spineBlocks(m).map((z) => ({ id: z.bite ? `!${z.id}` : `${z.id}#${z.part}`, t0: z.t0, t1: z.t1 }))]
    : Array.from({ length: musLanes(m.music) }, (_, ln) => m.music.map((x, k) => ({ id: String(k), t0: x.t0, t1: x.t1, ln: laneOf(x) })).filter((x) => x.ln === ln).sort((a, b) => a.t0 - b.t0));
  let lo = -Infinity; let hi = Infinity;
  for (const seq of seqs) seq.forEach((z, i) => {
    if (!ids.has(z.id)) return;
    const p = seq[i - 1]; const n = seq[i + 1];
    if (!p) lo = Math.max(lo, -z.t0); else if (!ids.has(p.id)) lo = Math.max(lo, p.t1 - z.t0);
    if (n && !ids.has(n.id)) hi = Math.min(hi, n.t0 - z.t1);
    else if (!n) hi = Math.min(hi, (bk === "vo" ? g.find((b) => b.id === z.id)!.hi : m.duration) - z.t1);
  });
  return [Math.min(0, lo), Math.max(0, hi)];
}

/** The op that puts block b at n0..n1 (side = the edge that was dragged; null = the block moved, same length). */
function blockOp(m: PlayerManifest, b: Blk, n0: number, n1: number, side: "L" | "R" | null): EditOp {
  const r = (x: number) => Math.round(x * 1e4) / 1e4;
  if (b.bk === "cap") return { op: "set_caption_time", key: b.id, t0: r(n0), t1: r(n1) };
  if (b.bk === "lay") return { op: "update_layer", id: b.id, t0: r(n0), t1: r(n1) };
  if (b.bk === "ov") return { op: "update_overlay", id: b.id, t0: r(n0), t1: r(n1) };
  if (b.bk === "fx") return { op: "update_fx", id: b.id, t0: r(n0), t1: r(n1) };
  if (b.bk === "gfx" && wmSeg(b.id) != null && m.look?.boxes?.watermark?.spans != null) { // a piece of the split logo: its own times
    return { op: "set_watermark_span", i: wmSeg(b.id)!, t0: r(n0), t1: r(n1) };
  }
  if (b.bk === "gfx") { // counted from where and how long the look made the piece (dt, dl), so add to what is applied
    const w = m.look?.watermark;
    const g = m.look?.graphics.find((x) => x.id === b.id);
    const [dt0, dl0] = b.id === "watermark" ? [w?.dt ?? 0, w?.dl ?? 0] : [g?.dt ?? 0, g?.dl ?? 0];
    const r3 = (x: number) => Math.round(x * 1000) / 1000;
    const dt = r3(n0 - (b.t0 - dt0));
    return side ? { op: "set_graphic_box", id: b.id, dt, dl: r3(n1 - n0 - (b.t1 - b.t0 - dl0)) } : { op: "set_graphic_box", id: b.id, dt };
  }
  if (b.bk === "vo") {
    const [lid, ps] = b.id.split("#");
    const part = Number(ps) || 0;
    const p = voParts(m.vo.find((x) => x.id === lid)!)[part];
    if (side === "L") return { op: "place_vo", id: lid, part, t0: r(n0), in: r(p.in + (n0 - p.t0)) };
    if (side === "R") return { op: "place_vo", id: lid, part, out: r(p.in + (n1 - p.t0)) };
    return { op: "place_vo", id: lid, part, t0: r(n0) };
  }
  if (b.bk === "sfx") {
    const s = sfxOf(m, b.id)!;
    return { op: "place_sfx", id: b.id, t0: r(n0), t1: r(n1), ...(side === "L" ? { src_in: r((s.in ?? 0) + (n0 - s.t)) } : {}) };
  }
  const k = Number(b.id);
  const x = m.music[k];
  return { op: "place_music", k, t0: r(n0), t1: r(n1), ...(side === "L" ? { src_in: r(x.src_in + (n0 - x.t0)) } : {}) };
}

/** What Delete / Ctrl+B / Ctrl+D do when a narration or music block is selected (the editor shell asks; null = not a
 *  block's business, the shell does its own thing). `keys` = the block multi-selection. */
export function blockCommand(m: PlayerManifest, sel: Sel, what: "delete" | "split" | "duplicate", t: number, keys: string[] = []): EditOp[] | string | null {
  if (sel?.kind === "gfx") { // the logo (cut into pieces here) or another piece of the look
    const wi = wmSeg(sel.id);
    if (wi == null) return what === "split" ? "Este gráfico não se divide: é uma animação inteira. Arraste o bloco ou puxe as bordas dele para escolher quando aparece." : null;
    const segs = m.look?.watermark?.segs ?? [];
    if (!segs[wi]) return null;
    if (what === "split") {
      const [a, z] = segs[wi];
      return t > a + MIN_WM - 1e-6 && t < z - MIN_WM + 1e-6 ? [{ op: "split_watermark", t }] : "Coloque o cursor dentro deste pedaço do logo (a pelo menos 0,5 s das bordas) para dividir.";
    }
    if (what === "duplicate") return "O logo não se duplica: divida-o (Ctrl+B) para escolher quando ele aparece.";
    const ids = keys.filter((z) => z.startsWith("gfx:")).map((z) => wmSeg(z.slice(4))).filter((z): z is number => z != null && !!segs[z]);
    const pick = [...new Set(ids.length > 1 && ids.includes(wi) ? ids : [wi])];
    if (pick.length >= segs.length) return [{ op: "set_graphic", id: "watermark", on: false }]; // every piece: the logo is off (Gráficos brings it back)
    return pick.sort((a, c) => c - a).map((i) => ({ op: "delete_watermark_span", i }) as EditOp);
  }
  if ((sel?.kind === "text" || sel?.kind === "el") && what === "split") { // a text / element layer: the cursor cuts it in two
    const L = (m.layers || []).find((x) => x.id === sel.id);
    if (!L) return null;
    const min = L.kind === "text" ? 0.3 : 1;
    return t > L.t0 + min - 1e-6 && t < L.t1 - min + 1e-6 ? [{ op: "split_layer", id: L.id, t }]
      : `Coloque o cursor dentro ${L.kind === "text" ? "deste texto" : "deste elemento"} (a pelo menos ${min === 1 ? "1" : "0,3"} s das bordas) para dividir.`;
  }
  if (sel?.kind === "cap" && what === "delete") { // "Apagar legenda": the caption leaves the picture, its speech stays
    const ks = keys.filter((z) => z.startsWith("cap:")).map((z) => z.slice(4)).filter((z) => m.captions.chunks.some((x) => x.key === z));
    return (ks.length > 1 && ks.includes(sel.key) ? ks : [sel.key]).map((key) => ({ op: "set_caption_text", key, hide: true }) as EditOp);
  }
  if (sel?.kind === "cap" && what === "split") return "Uma legenda não se divide: ela acompanha a fala. Para mudar as palavras, edite o Roteiro; para escolher quando aparece, arraste ou puxe as bordas dela.";
  if (sel?.kind === "trans" && what === "split") return "Uma transição não se divide. Selecione uma cena para dividi-la.";
  if (sel?.kind === "fx") { // an effect / filter block
    const f = (m.fx || []).find((x) => x.id === sel.id);
    if (!f) return null;
    if (what === "duplicate") return [{ op: "dup_fx", id: f.id }];
    if (what === "split") { // the cursor cuts it in two blocks with the same settings
      if (!(t > f.t0 + MIN_FX - 1e-6 && t < f.t1 - MIN_FX + 1e-6)) return "Coloque o cursor dentro deste efeito (a pelo menos 0,3 s das bordas) para dividir.";
      return [{ op: "update_fx", id: f.id, t0: f.t0, t1: t }, { op: "add_fx", type: f.type, t0: t, t1: f.t1, amount: f.amount, ...(f.name ? { name: f.name } : {}), ...(f.type === "grade" ? (f.grade || {}) : {}) } as EditOp];
    }
    const ids = keys.filter((z) => z.startsWith("fx:")).map((z) => z.slice(3)).filter((z) => (m.fx || []).some((x) => x.id === z));
    return (ids.length > 1 && ids.includes(f.id) ? ids : [f.id]).map((z) => ({ op: "delete_fx", id: z }) as EditOp);
  }
  if (sel?.kind === "ov") { // a clip of the overlay track; Delete never touches the main track
    const o = (m.overlays || []).find((x) => x.id === sel.id);
    if (!o) return null;
    if (what === "split") return t > o.t0 + 0.3 - 1e-6 && t < o.t1 - 0.3 + 1e-6 ? [{ op: "split_overlay", id: o.id, t }] : "Coloque o cursor dentro deste clipe da sobreposição (a pelo menos 0,3 s das bordas) para dividir.";
    if (what === "duplicate") return [{ op: "dup_overlay", id: o.id }];
    const ids = keys.filter((z) => z.startsWith("ov:")).map((z) => z.slice(3)).filter((z) => (m.overlays || []).some((x) => x.id === z));
    return (ids.length > 1 && ids.includes(o.id) ? ids : [o.id]).map((z) => ({ op: "delete_overlay", id: z }) as EditOp);
  }
  if (sel?.kind === "mus" && selSfx(sel)) { // one of the look's entrance sounds
    const id = selSfx(sel)!;
    if (!sfxOf(m, id)) return null;
    if (what === "split") return "Um efeito sonoro não se divide: puxe uma borda dele para aparar.";
    if (what === "duplicate") return "Para repetir um efeito sonoro, arraste-o da aba Áudio para a linha do tempo.";
    const ids = keys.filter((z) => z.startsWith("sfx:")).map((z) => z.slice(4)).filter((z) => sfxOf(m, z));
    return (ids.length > 1 && ids.includes(id) ? ids : [id]).map((z) => ({ op: "delete_sfx", id: z }) as EditOp);
  }
  if (sel?.kind === "mus") {
    const k = selMus(sel);
    const b = m.music[k];
    if (!b) return null;
    if (what === "split") return t > b.t0 + musMin(b) - 1e-6 && t < b.t1 - musMin(b) + 1e-6 ? [{ op: "split_music", t, k }] : "Coloque o cursor dentro deste bloco de música (a pelo menos 0,5 s das bordas) para dividir.";
    if (what === "duplicate") return [{ op: "dup_music", k }];
    const ks = keys.filter((z) => z.startsWith("mus:")).map((z) => Number(z.slice(4))).filter((z) => m.music[z]);
    return (ks.length > 1 && ks.includes(k) ? ks : [k]).sort((a, c) => c - a).map((z) => ({ op: "delete_music", k: z }) as EditOp);
  }
  if (sel?.kind === "vo") {
    const v = m.vo.find((x) => x.id === sel.id);
    if (!v) return null;
    const parts = voParts(v);
    if (what === "split") {
      const p = parts.find((z) => t > z.t0 + MIN_VO - 1e-6 && t < z.t1 - MIN_VO + 1e-6);
      return p ? [{ op: "split_vo", t, id: v.id }] : "Coloque o cursor dentro desta fala (a pelo menos 0,3 s das bordas) para dividir.";
    }
    if (what === "delete") { // one block of a split line, or the whole line off the timeline (it stays in the Roteiro); the multi-selection too
      const ids = keys.filter((z) => z.startsWith("vo:")).map((z) => z.slice(3));
      const mine = `${v.id}#${selPart(sel)}`;
      const all = (ids.length > 1 && ids.includes(mine) ? ids : [mine]).map((z) => ({ id: z.split("#")[0], part: Number(z.split("#")[1]) || 0 }));
      // the highest part of a line first, so the part numbers of one batch stay right
      return all.sort((a, b) => (a.id === b.id ? b.part - a.part : 0)).map((z) => ({ op: "delete_vo", id: z.id, part: z.part }) as EditOp);
    }
    if (what === "duplicate") return "A narração não se duplica: cada fala vem do Roteiro.";
  }
  return null;
}

function transGlyph(t: string) {
  return ({ dissolve: "D", fadewhite: "F", slideleft: "→", zoomin: "Z" } as Record<string, string>)[t] ?? transLabel(t)[0];
}

/** A waveform (peaks per 10 ms) between x0..x1, source seconds a..b on that span; only the visible part. */
function wave(g: CanvasRenderingContext2D, pk: Float32Array | null, x0: number, x1: number, y: number, h: number, a: number, b: number, va: number, vb: number) {
  if (!pk || x1 - x0 < 4) return;
  const span = b - a;
  const pxs = (x1 - x0) / span;
  const from = Math.max(x0, x0 + (va - a) * pxs);
  const to = Math.min(x1, x0 + (vb - a) * pxs);
  g.fillStyle = "rgba(255,255,255,.28)";
  const mid = y + h / 2;
  for (let x = Math.floor(from); x < to; x += 2) {
    const s0 = a + (x - x0) / pxs;
    const s1 = a + (x + 2 - x0) / pxs;
    let mx = 0;
    for (let i = Math.floor(s0 * 100); i < Math.ceil(s1 * 100) && i < pk.length; i++) if (i >= 0 && pk[i] > mx) mx = pk[i];
    const hh = Math.max(1, Math.min(1, mx * 1.6) * h);
    g.fillRect(x, mid - hh / 2, 1.5, hh);
  }
}
