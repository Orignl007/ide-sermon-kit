/** STUDIO API client — thin wrappers over apiFetch (Bearer injected).
 * Shapes follow reel-engine/CONTRACT.md §4–§6. */
import { useEffect, useRef, useState } from "react";
import { apiFetch } from "../lib/api";
import { sendChunked } from "./chunked";
import type { CapaText } from "./review/capaDraw";

export type JobState = "queued" | "running" | "paused" | "review" | "failed" | "done" | string;

export type StageRow = {
  name: string;
  status: "pending" | "running" | "done" | "skipped" | "failed" | string;
  started_at: string | null;
  ended_at: string | null;
  note: string | null;
};

export type JobError = { stage?: string; message?: string; detail?: string } | null;

export type JobSummary = {
  id: string;
  state: JobState;
  stage: string | null;
  rev: number;
  source_name: string | null;
  created_at: string | null;
  updated_at: string | null;
  cost_usd: number | null;
  error: JobError;
  waiting: string | null;
};

export type Job = Omit<JobSummary, "source_name"> & {
  stages: StageRow[];
  approved_rev: number | null;
  source: { path: string; name: string; fingerprint?: string } | null;
  stop_after: string | null;
  outputs: Record<string, string | null> | null;
  history?: { at: string; by: string; from: string; to: string; rev: number; notes: string | null }[];
  mission?: string | null;
  recipient?: string | null;
  notes?: { rev: number; open: number; total: number } | null;
  approving?: { rev: number; by: string; at: string } | null;
};

/** Timestamped review note of one rev (rev/NNN/notes.json). */
export type Note = {
  id: string; t: number; text: string; by: string; at: string; resolved: boolean;
  /** Revisar scope: absent = the exact moment t; span = t..t1; video = the whole reel. */
  scope?: "span" | "video"; t1?: number;
  /** A line rewritten in the Revisar teleprompter: narration id + the text it replaces ("Gerar vN+1" keeps it). */
  line?: string; orig?: string; edited_at?: string;
};
export type NoteScope = "moment" | "span" | "video";

export type Check = { id: string; ok: boolean; level: "ok" | "warn" | "info"; label: string; detail: string; t: number | null };

/** rev/NNN/player.json: the resolved EDL restated for the live player (reel-engine player.py). */
export type GainKey = [number, number];
/** A clip's ducking under the narration (engine duck.py): its shape, the style's, the merged narration stretches near
 *  the clip and its level before the duck. pre = how early it is fully down, down / up = fade lengths, post = how long
 *  it stays down after the narration. */
export type DuckShape = { db: number; pre: number; down: number; up: number; post: number };
export type ClipDuck = DuckShape & { def: DuckShape; spans: [number, number][]; base: number; on?: boolean };
export type PlayerShot = {
  t0: number; t1: number; src: string; kind: "clip" | "photo"; audio: string; keys: GainKey[];
  in?: number; out?: number; cx?: number; /** 16:9 / 1:1: vertical crop position (engine framing.face_cy) */ cy?: number;
  kb?: { from: [number, number, number]; to: [number, number, number] };
  /** S3 look: "bw" = the shot plays in black and white ("antes"). */
  grade?: "bw";
  /** Horizontal clip shown whole over a blurred copy (reel-engine framing.py; absent = fill/crop). */
  framing?: {
    mode: "fit_blur" | "card_text"; fg: [number, number, number, number]; blur: number; dim: number; zoom: number;
    /** card_text: rounded corners (px) + the engine's shadow PNG (job-relative) drawn under the card. */
    radius?: number; shadow_file?: string;
  };
  /** Held punch-in (engine cutaways.py): scale z about canvas point o (px @1080x1920), hard in and out. */
  zoom?: { z: number; o: [number, number] };
  /** A B-roll cutaway the engine put over continuous talking. */
  broll?: boolean;
  /** Refino set_transform (engine framing.tf_player; replaces framing + zoom): the crop [x0, y0, x1, y1] (source
   *  fractions) drawn into box [cx, cy, w, h] (px @1080x1920, before rotation), rotated `rot` degrees clockwise about
   *  its centre, at `opacity` over black; a photo's kb runs inside the box; fit = over a blurred background. */
  tf?: {
    box: [number, number, number, number]; rot: number; opacity: number; crop: [number, number, number, number];
    fit: "fill" | "fit"; bg?: { blur: number; dim: number; zoom: number };
  };
  /** Refino R4: fixed by hand; "Gerar vN+1" keeps it (unpin with {op: "unpin", target: "shot:<k>"}). */
  pinned?: boolean;
  /** Its sound was split off to a block on the Áudio track (engine edit_link.detach_audio): "Restaurar áudio". */
  detached?: boolean;
  /** The soundbite it shows: its sound is the speaker's voice, which goes with this picture (engine link_bites). */
  bite?: string;
  /** For a soundbite's picture: what its clip-sound mode does to that voice (mute / under_vo = ducks under the
   *  narration / ambient = its own level). Its `audio` stays "mute": the voice plays from `bites`. */
  voice?: "mute" | "under_vo" | "ambient" | "normal";
  /** Its ducking under the narration (or, for a soundbite's picture, its voice's): shape + stretches + level. */
  duck?: ClipDuck;
  /** Refino C (engine edit_color.py): the grade this shot gets (reel + its own fields), baked into one 3D LUT
   *  (`table` = job-relative JSON, drawn with WebGL2 by playerGrade.ts); `color` = the shot's own fields (inspector). */
  /** The hand volume change (dB) not yet in `keys`: set locally by set_volume until the engine's manifest brings the keys (tlLocal.ts). */
  gain_db?: number;
  cgrade?: ColorGrade & { key: string; table: string; live?: boolean }; // live: baked in the browser (liveGrade.ts) until the engine's table arrives
  color?: ColorGrade;
  /** Refino C: hand fades of the clip sound (s), on top of the edge fade. */
  fade_in?: number; fade_out?: number;
  /** Refino H (engine edit_motion.py): speed (source time = in + (t - t0) * rate), the engine-stretched clip sound
   *  (job-relative wav, plays from 0 over [t0, t1]) and the shot's animation per frame [t, scale, dx px, opacity]. */
  rate?: number; afile?: string; mo?: MotionKey[];
  /** The raw hand settings behind tf / rate / mo, for the inspector (engine player.py). */
  hand?: { transform?: ShotTransform; speed?: { rate: number; keep_pitch?: boolean }; anim?: AnimSpec };
};
export type ShotTransform = {
  crop?: "original" | "16:9" | "9:16" | "1:1"; fit?: "fill" | "fit"; x?: number; y?: number; scale?: number;
  rotation?: number; opacity?: number; bg?: "black" | "blur";
};
export type AnimKind = "none" | "push_in" | "pull_out" | "slide" | "fade";
export type AnimSpec = { in?: { kind: AnimKind; dur: number }; out?: { kind: AnimKind; dur: number }; loop?: { kind: AnimKind } };

/** Refino C set_color fields: sliders -100..100 (0 = unchanged), lut = library id ("none" on a shot = no LUT there),
 *  lut_strength 0..1. */
export type ColorGrade = {
  exposure?: number; contrast?: number; saturation?: number; temperature?: number;
  lut?: string | null; lut_strength?: number;
};
/** Refino C: hand volume (dB offset over the engine's level) and effective fades (s) of one audio clip. */
export type AudioMix = { db: number; fade_in: number; fade_out: number };
/** CLI `luts` / GET /studio/jobs/{id}/luts. */
export type LutItem = {
  id: string; label: string; group: string | null; tags: string[]; use: string; license: string; author: string | null;
  thumb: string | null;
};
/** CLI `music` / GET /studio/jobs/{id}/music (file = job-relative copy for listening). */
export type MusicItem = {
  id: string; title: string; author: string | null; duration_s: number | null; mood: string | null; energy: string | null;
  bpm: number | null; tags: string[]; use: string; license: string; attribution: string | null; file: string; current: boolean;
};
/** One sound of the audio gallery (engine `audio list` / GET /studio/jobs/{id}/audio): library music, a library sound
 *  effect or a file sent to this edition. file = job-relative, for listening (null when it can't be served). */
export type AudioItem = {
  id: string; kind: "music" | "sfx" | "upload"; title: string; author: string | null; duration_s: number | null;
  mood: string | null; energy: string | null; bpm?: number | null; tags: string[]; use: string; license: string | null;
  attribution: string | null; file: string | null; fav: boolean; group: string;
  /** Rated Não in the library review (Phill 2026-12-05): never suggested or placed by itself; shown when searched for. */
  rejected?: boolean;
};
/** A volume point of a music block: [second of the block's own audio, dB over its level]. */
export type VolPoint = [number, number];
/** One music block of the timeline (engine edit_blocks.music). lane = its sub-row of the music track; kind sfx = a
 *  library sound effect (one level, no ducking); base = its level before its own volume (dB); own = its own volume /
 *  fades (set_volume / set_fade target "music:<k>"); kf = its volume points; dur = the file's length (s). */
export type MusicBlock = {
  file: string; t0: number; t1: number; src_in: number; fade_in: number; fade_out: number; keys: GainKey[]; asset: string | null;
  lane?: number; kind?: "music" | "sfx" | "clip"; base?: number; dur?: number; title?: string; kf?: VolPoint[]; upload?: boolean;
  /** kind "clip": a clip's sound split from it (engine edit_link): the link to its clip and the clip's source id. */
  link?: string; src?: string;
  /** kind "clip": it goes down while the narration speaks (engine set_audio_duck): on + its shape. */
  duck?: ClipDuck;
  own?: { db?: number; fade_in?: number; fade_out?: number };
  /** This block's own lock (refuses edits) / eye (hidden = silent): edit op set_block. */
  hidden?: boolean; locked?: boolean;
};
/** "Baixar a música durante a fala" (engine edit_audio.duck_of): db = how far under its open level the music sits
 *  while somebody speaks; attack / release = how fast it goes down and comes back (s); def = the style's numbers. */
export type Duck = { on: boolean; db: number; attack: number; release: number; def: { db: number; attack: number; release: number } };
/** [t, scale about the canvas centre (shots) / the item's anchor, dx px @1080, opacity]. */
export type MotionKey = [number, number, number, number];
export type BlendMode = "normal" | "screen";

/** S3 house look (player.json `look`): every overlay the render draws, with the same times. Files are job-relative. */
export type LookGraphic = {
  id: string; asset: string; kind: "headline" | "cta" | "graphic" | "transition"; t0: number; t1: number;
  file: string; label?: string | null; line?: string | null; bbox?: number[] | null;
  /** Refino H set_blend: CSS mix-blend-mode (render: ffmpeg blend=screen in RGB). */
  blend?: BlendMode;
  /** set_graphic_box: the whole 1080x1920 overlay scaled by `scale`, top-left at (ox, oy) (render: same overlay). */
  ox?: number; oy?: number; scale?: number;
  /** set_graphic_box dt: the seconds it really plays later (+) / earlier (-) than the look placed it (clamped to the reel).
   *  dl: the seconds it is longer (+) / shorter (-) than the look made it (its edges pulled on the timeline). */
  dt?: number; dl?: number;
  /** set_look_params: the spec's params as drawn (`params`) and the spec's defaults (`pdef`, their kind says text / colour /
   *  number / switch). The Inspector builds the "Elemento" form from these; absent in older player.json. */
  params?: Record<string, ParamValue>; pdef?: Record<string, ParamValue>;
};
export type ParamValue = string | number | boolean;
export type LookBox = { dx: number; dy: number; scale: number; dt?: number; dl?: number; spans?: [number, number | null][] }; // dt = seconds moved on the timeline, dl = seconds longer / shorter
export type PlayerLook = {
  graphics: LookGraphic[];
  format?: string | null;
  notes?: { what: string; why: string }[];
  cover?: { t0: number; t1: number; file: string };
  end_card?: { t0: number; t1: number; file: string; asset?: string; params?: Record<string, ParamValue>; pdef?: Record<string, ParamValue> };
  /** The logo. segs = when it shows [t0, t1, y]; dt / dl = moved / trimmed on the timeline by hand (as a graphic's). */
  watermark?: { file: string; w: number; h: number; x: number; opacity: number; segs: [number, number, number][]; dt?: number; dl?: number;
    params?: Record<string, ParamValue>; pdef?: Record<string, ParamValue> };
  /** The look's entrance sounds ("Efeitos sonoros"). for = its graphic (also its id for place_sfx / delete_sfx and the
   *  set_volume target "sfx:<for>"); dur = the file's length; hand = moved by hand (it no longer follows its graphic);
   *  cut = trimmed (it plays in .. in + t1 - t of the file); db = its own volume (already inside gain_db). */
  sfx: { file: string; t: number; t1?: number | null; gain_db: number; asset: string; for?: string | null;
    dur?: number; hand?: boolean; in?: number; cut?: boolean; db?: number }[];
  /** Editar: every planned piece with its switch (edit op set_graphic). */
  items?: { id: string; label: string; on: boolean; line?: string | null }[];
  /** set_graphic_box per piece (look graphic id or "watermark"): px moved from the automatic place + scale. */
  boxes?: Record<string, LookBox>;
};

export type CaptionChunk = {
  t0: number; t1: number; lines: string[]; scale: number; emph: number | string | null;
  /** house captions: the line centre (px on 1080x1920) and the keyword box [x0, y0, x1, y1]. */
  y?: number; box?: number[] | null;
  /** Refino B: anchor x (px) of `align`, the stable key ("<line id>:<k>", op set_text_style target "chunk:<key>"),
   * and a chunk's own style: FontFace name (in the block's `fonts`), line height per em, em px, spacing px, fill. */
  x?: number; align?: TextAlign; key?: string; ff?: string; lh?: number; em?: number; spacing?: number; fill?: string;
  /** hand = it has its own time (set_caption_time). nat = [t0, t1, first word's start, last word's end] before any
   *  hand placement of it or of its narration line (the timeline core moves it with its narration block from these). */
  hand?: boolean; nat?: number[];
  /** wt = the words as they are shown (before the style's case); orig = the narration's words, set when a text was typed
   *  over them (set_caption_text): only the picture changed. */
  wt?: string; orig?: string;
  /** lane = its sub-row of the Texto track when it was put there by hand (else the rows are packed automatically).
   *  bb = the text block's top and bottom (px): two captions on screen at once are stacked by these (the moved one goes
   *  one line above); yb = where this one sits by itself when it was stacked; fy = it has a height of its own. */
  lane?: number; bb?: [number, number]; yb?: number; fy?: boolean;
  /** In `cut` only: its narration line is off the timeline (delete_vo); it comes back with the line (reset_vo). */
  off?: boolean;
  /** In `cut` only: deleted by hand ("Apagar legenda", set_caption_text hide); its speech still plays. */
  hidden?: boolean;
  /** Refino H: one frame of a text layer animation: scale about the anchor, dx px, opacity (replaces the fades). */
  fx?: { s: number; dx: number; a: number };
};
export type TextAlign = "left" | "center" | "right";
export type HouseCaptionStyle = {
  mode: "house"; font: string; text_shadow: { color: string; opacity: number; blur_px: number; offset: [number, number] } | null;
  highlight: { mode: "box"; fill: string; text: string; radius_px: number; pad_px: [number, number] } | null;
  animation: { in: string; in_s: number; out: string; out_s: number };
  blur_in_px: number; rise_px: number; pop_from: number;
  /** Refino B: block anchor alignment + extra fonts used by single chunks ({name: FontFace name, file}). */
  align?: TextAlign; fonts?: { name: string; file: string }[];
};
/** A caption-like block (house captions, or a Refino text layer's `cap`). */
export type CaptionBlock = PlayerManifest["captions"];

/** Refino B (engine edit_text.py): the six tracks' switches. */
export type TrackName = "text" | "elements" | "color" | "video" | "narration" | "music" | "overlay" | "fx";
/** An effect / filter block of the Efeitos track (engine edit_fx.py): a colour filter ("grade": the Cor fields) or a
 *  vignette, acting only between t0 and t1. row 0 = the top row (acts last). amount = intensity 0..1. cgrade = the
 *  filter's baked table (the amount already mixed in; live = made in the browser until the engine's arrives). */
export type PlayerFx = {
  id: string; type: "grade" | "vignette" | "bw" | "flash" | "radio"; t0: number; t1: number; row: number; amount: number; hidden?: boolean; locked?: boolean;
  /** kit: B&W with the radio voice; a flash's frames and colour */
  radio?: boolean; frames?: number; color?: string;
  name?: string; lane?: number; grade?: ColorGrade; cgrade?: ColorGrade & { key: string; table: string; live?: boolean };
};
/** A clip of the overlay track "Sobreposição" (engine edit_overlay.py): plays over the main video in [t0, t1] with its own
 *  transform (tf = the placed picture the render draws too; hand = the raw settings), sound and row (0 = in front). */
export type OverlayClip = {
  id: string; t0: number; t1: number; src: string; kind: "clip" | "photo"; audio: "mute" | "under_vo" | "ambient" | "normal"; row: number;
  keys: GainKey[]; in?: number; out?: number; tf?: PlayerShot["tf"]; hand?: ShotTransform; vol?: number; name?: string; lane?: number;
  hidden?: boolean; locked?: boolean; // this clip's own eye / lock (set_block)
  detached?: boolean; // its sound split off to a block of its own (edit_link.detach_audio)
  duck?: ClipDuck; // its ducking under the narration when "Sob a narração" (engine duck.py)
  /** A photo's slow zoom / pan (Ken Burns, like a main-track photo's): present only when it moves (a lifted photo cutaway). */
  kb?: { from: [number, number, number]; to: [number, number, number] };
  /** Face censoring decided by the engine for this clip (censor.py): hidden / kept face track ids, its "Ocultar todos",
   *  hand-drawn boxes ([t from the clip start, x, y, w, h]: canvas px, or source fractions with space "src", which follow
   *  the clip's transform), unverified = its faces were not checked. */
  cz?: { hide: string[]; keep: string[]; all: boolean; boxes?: { id: string; space?: "src"; keys: number[][] }[]; unverified?: boolean };
};
export type TrackState = { hidden?: boolean; locked?: boolean; muted?: boolean };
/** Refino B layers on the Texto / Elementos tracks, stacked by z with the look graphics (z.graphics) and captions
 * (z.captions). Text: a caption block with one chunk. Element: a 540 VP9-alpha webm of the whole 1080x1920 frame,
 * drawn at (x, y) px scaled by `scale`. */
export type PlayerLayer =
  // lane = its sub-row among the layers of its track when it was put there by hand (0 = the top row = in front)
  | { id: string; kind: "text"; t0: number; t1: number; z: number; lane?: number; hidden?: boolean; locked?: boolean; text: string; cap: CaptionBlock; anim?: AnimSpec }
  | { id: string; kind: "element"; t0: number; t1: number; z: number; lane?: number; hidden?: boolean; locked?: boolean; asset: string; label?: string | null;
      placed?: "auto" | "hand"; file: string; x: number; y: number; scale: number; bbox?: number[] | null;
      /** Refino H set_blend (its animation is baked into `file`). */
      blend?: BlendMode; anim?: AnimSpec;
      /** The spec's params as drawn + the spec's defaults (look_box.for_player). */
      params?: Record<string, ParamValue>; pdef?: Record<string, ParamValue> };
export type TextFont = { family: string; single: boolean; italic: boolean; bold_italic: boolean };
export type TextWarning = { id: string; what: string; why: string; t: number | null };
export type ElementItem = {
  id: string; label: string; use: string; area: string | null; tags: string[]; group: string | null;
  duration_s: number | null; rating: "like" | "meh" | null; params: Record<string, string>; thumb: string | null;
};
/** Soundbite: the speaker's own voice, played from the clip's proxy at `in` (engine soundbite.py). */
export type PlayerBite = {
  id: string; t0: number; t1: number; src: string; text: string; in: number; gain_db: number; fade_in?: number; fade_out?: number;
  /** It went with its picture shots (engine link_bites): each part plays in..out (seconds from the bite's start) at
   *  t0; a silent part's sound was split off to a block of its own. */
  parts?: { t0: number; t1: number; in: number; out: number; silent?: boolean; duck?: boolean; vol?: number; keys?: GainKey[];
    base?: number; fade_in?: number; fade_out?: number }[];
};

/** A narration line's saved ElevenLabs choice (edit op set_line_voice). */
export type LineVoice = {
  model: string; voice_id: string; voice?: string; model_name?: string; gender?: string; language_code?: string;
  settings?: { stability?: number; similarity_boost?: number; style?: number; speed?: number; use_speaker_boost?: boolean };
  scope?: "line" | "all" | "from";
};

export type PlayerManifest = {
  v: number; job: string; rev: number; duration: number; fps: number; canvas: { w: number; h: number; fps: number };
  target_s: number | null; recipient: string | null; master_db: number; limit_db: number; edge_fade: number;
  sources: Record<string, {
    kind: "clip" | "photo"; proxy: string; thumb: string | null; name: string | null; label?: string | null; has_audio: boolean;
    w?: number | null; h?: number | null;
    dur?: number | null; scenes?: { id: string; t0: number; t1: number; peak?: number | null }[];
    /** The job's black "Vazio" photo: an empty stretch of the main track (main-track magnet off). */
    gap?: boolean;
  }>;
  shots: PlayerShot[];
  /** The overlay track's clips (a reel without any has no key). */
  overlays?: OverlayClip[];
  /** Groups (engine edit_groups.py): blocks of any track that move together; members are "<kind>:<id>" block keys
   *  (ov, lay, cap, gfx, sfx). ai = the AI's own bundle. */
  groups?: { id: string; name: string; members: string[]; ai?: boolean }[];
  bites?: PlayerBite[];
  transitions?: Transition[];
  vo: {
    id: string; t0: number; t1: number; file: string; ver?: number; gain_db: number; text: string; evidence: string[];
    fade_in?: number; fade_out?: number;
    /** dur = the wav's length. A hand-placed line (place_vo / split_vo): its blocks (each plays in..out of the wav at
     *  t0..t1; the line's t0 / t1 span them) and nat = where the engine would put the line. */
    dur?: number; parts?: { t0: number; t1: number; in: number; out: number }[]; nat?: [number, number];
    /** off = taken off the timeline by hand (delete_vo on its only block): no voice, no captions, still a line of the
     *  script (t0 / t1 = where it would be); reset_vo brings it back. */
    off?: boolean;
    voice?: LineVoice | null; voiced?: LineVoice | null; voice_changed?: boolean; // saved choice / what the audio was made with
    say?: string | null; mood?: string | null; // say = how the voice reads this line when someone wrote it by hand (set_line_say)
    /** A recording the missionary sent as a file (engine audio_voice.py): the block plays his own voice, nothing is synthesised;
     *  it moves, trims, splits and mixes like a narration block but is not script text and has no voice to change. */
    audio?: { src: string; name: string };
  }[];
  voice?: { engine: string | null; default: { model?: string; voice_id?: string; voice?: string; language_code?: string | null; voice_settings?: Record<string, number | boolean> }; lexicon?: { word: string; say: string }[] };
  music: MusicBlock[];
  /** What the timeline core needs to redo the music levels the engine's way: env = the envelope layers every
   *  music-kind block gets (the bed step around the talking, the dip under speech), def = the style's fades, reel = an
   *  older reel-wide volume / fades, duck = the ducking setting, sfx_off = look sounds removed by hand. */
  audio?: {
    env: GainKey[][]; def: { fade_in: number; fade_out: number; sfx_fade: number }; reel?: { db?: number; fade_in?: number; fade_out?: number };
    duck: Duck; max_lanes: number; sfx_off?: string[];
    /** How far a clip "Sob a narração" goes down by default (style under_vo_duck_db, dB). */
    clip_duck?: number;
  };
  captions: {
    family: string; weight: number; em: number; line_height: number; spacing: number; fill: string;
    stroke: { color: string; width_px: number }; shadow: number; x: number; y: number; max_width: number;
    chunks: CaptionChunk[];
    /** Captions whose words were all trimmed out of their narration line: not shown until the trim is undone. */
    cut?: CaptionChunk[];
  } & Partial<HouseCaptionStyle>;
  /** S3: the end of the last shot (an end card runs from body to duration). */
  body?: number;
  look?: PlayerLook | null;
  credits: string[];
  /** Editar: hand-made rev ("manual" cuts or "lines"), lines written by hand, names/numbers without a source. */
  cuts?: "manual" | "lines";
  /** Manual cuts: every draft shot's own length and asked-for transition length (timeline core, tlcore.ts). */
  draft_d?: number[]; draft_tr?: (number | null)[];
  /** The scenes set the reel's length (engine edit.free_len, 2026-12-05). false/absent on an older hand-cut draft not
   *  edited since: it still ends with the narration until its first edit freezes it as it plays. */
  free_len?: boolean;
  edited?: string[];
  warnings?: Record<string, string[]>;
  undo_state?: { undo: boolean; redo: boolean };
  /** Refino B: track switches, layer order of the fixed pieces, layers, the fonts a person may pick, warnings. */
  tracks?: Partial<Record<TrackName, TrackState>>;
  z?: { graphics: number; captions: number };
  layers?: PlayerLayer[];
  /** The Efeitos track (engine edit_fx.py): effect / filter blocks; a reel without any has no key. */
  fx?: PlayerFx[];
  text_fonts?: TextFont[];
  text_warnings?: TextWarning[];
  /** Refino R3b: hidden faces, drawn live the same way the render burns them (engine censor.py). */
  censor?: PlayerCensor | null;
  /** Refino C: the reel grade (set_color all) and every audio clip's hand volume + fades, keyed "music", a line id
   *  ("n3"), a soundbite id ("s1") or "shot:<k>" (the set_volume / set_fade target). */
  color?: ColorGrade;
  mix?: Record<string, AudioMix>;
  /** Refino R4: what is fixed by hand ("Gerar vN+1" keeps these; engine pins.py, CONTRACT.md §7.6). */
  pins?: Pin[];
};

/** kind: shot | line | caption | layer | look | censor | track | capa | <draft key> (music, framing, ...). */
export type Pin = { target: string; kind: string; label: string; at: string | null; by: string | null; op: string; fields?: string[] };

/** Refino R4: one entry of the version menu (GET /studio/jobs/{id}/revs). */
export type RevInfo = {
  rev: number; origin: "pipeline" | "reject" | "edit" | "restore"; from_rev: number | null; label: string;
  at: string | null; current: boolean; approved: boolean; preview: boolean; final: boolean; edits: number; editable: boolean;
};

export type CensorStyle = "pixel" | "blur" | "solid";
/** [t, x0, y0, x1, y1]: reel seconds, canvas px @1080x1920; linear between keys (10 per second). */
export type CensorKey = [number, number, number, number, number];
export type PlayerCensor = {
  style: CensorStyle;
  /** pixel/blur: blocks across a box, gaussian sigma in blocks, smallest block (px), pixelated margin (blocks). */
  blocks: Record<string, number>; blur: Record<string, number>; min_block: number; margin: number;
  /** corner radius / shorter box side; solid fill colour. */
  radius: number; color: string;
  /** block = max(w / blocks, h / (blocks x tall)): a face cut by the frame edge keeps face-sized blocks (engine censor._block). */
  tall?: number;
  /** The face detector is missing on this machine while the edit hides faces: why (pt-BR). Nothing can be exported. */
  unavailable?: string;
  /** A later face track of a hidden person (same place, soon after), hidden like the earlier one: {track id: earlier id}. */
  inherited?: Record<string, string>;
  /** Source seconds where "Ocultar todos" set on one placement hides that footage everywhere: {source: [[a, b] | [null, null]]}. */
  src_all?: Record<string, (number | null)[][]>;
  /** rev/NNN/faces.json (every face track per shot, for "Ocultar este rosto"). */
  faces: string;
  /** censored shots: map = [t, a, c, e, f] keys (source fraction -> canvas px: X = a u + c, Y = e v + f). */
  shots: { k: number; map: [number, number, number, number, number][];
    boxes: { id: string; kind: "face" | "manual"; keys: CensorKey[] }[] }[];
  /** The overlay track (only when the reel has clips there): face tracks per source as bare boxes
   *  [source t, x0, y0, x1, y1] in source fractions (ok false = not checked: why), padding [side, top, bottom], the hand
   *  choices and the reel's "all". The player maps them through each clip's own transform (ovCensor.ts). */
  src?: Record<string, { ok: boolean; why?: string; kind?: string; tracks: { id: string; keys: number[][] }[] }>;
  pad?: [number, number, number]; sel?: Record<string, boolean>; all?: { on: boolean; except_speaker: boolean };
};
/** rev/NNN/faces.json: every face on screen per shot (5 keys per second, canvas px), its id and whether it's hidden. */
export type FacesFile = {
  v: number; rev: number; fps: number; style: CensorStyle; all: { on: boolean; except_speaker: boolean };
  shots: { k: number; src: string; faces: { id: string; on: boolean; speaker: boolean; keys: CensorKey[] }[] }[];
  /** the overlay track's clips, the same shape (id = the clip's id). */
  overlays?: { id: string; src: string; faces: { id: string; on: boolean; speaker: boolean; keys: CensorKey[] }[] }[];
};

export type TransitionType = "dissolve" | "fadewhite" | "slideleft" | "zoomin";
/** A transition into shot `shot`, centred on its cut at `at`. */
export type Transition = { shot: number; at: number; type: TransitionType; dur: number };

/** How a horizontal clip sits in the vertical frame (engine framing.py). */
export type Framing = "fill" | "fit_blur" | "card_text";

export type EditOp =
  /** Proporção: the reel on another frame (engine edit_aspect.py; undo brings the old one back) */
  | { op: "set_aspect"; aspect: "9:16" | "16:9" | "1:1" }
  | { op: "move_cut"; k: number; t: number }
  | { op: "swap"; k: number; src: string }
  | { op: "set_audio"; k: number; mode: "mute" | "under_vo" | "ambient" | "normal" }
  | { op: "set_in"; k: number; in: number }
  | { op: "split"; t: number }
  | { op: "delete"; k: number; gap?: boolean }
  /** CapCut Delete: the later scenes close the gap (the plain `delete` keeps the cuts and stretches a neighbour). */
  | { op: "delete_shot"; k: number }
  | { op: "set_transition"; k: number; type: TransitionType | null; dur?: number }
  | { op: "refit" }
  | { op: "set_graphic"; id: string; on: boolean }
  | { op: "set_framing"; k?: number; all?: boolean; mode: Framing }
  | { op: "set_zoom"; k: number; z: number }
  // Refino shot ops (engine edit_shot.py, CONTRACT.md §7.1)
  | {
    op: "set_transform"; k: number; reset?: boolean; x?: number; y?: number; scale?: number; rotation?: number;
    opacity?: number; crop?: "original" | "16:9" | "9:16" | "1:1"; fit?: "fill" | "fit";
    /** Fundo: the picture's blurred copy wherever it does not cover the frame (engine framing.tf_layout bg) */
    bg?: "black" | "blur";
  }
  /** many faces at once (engine censor.op_faces): the panel's "Mostrar todos" on a reel with hundreds of faces */
  | { op: "censor_faces"; track_ids: string[]; on: boolean }
  | { op: "trim_shot"; k: number; in?: number; out?: number; d?: number }
  | { op: "move_shot"; k: number; to: number }
  | { op: "insert_shot"; at: number; src: string; d?: number; ripple?: boolean }
  | { op: "set_script"; text: string }
  | { op: "censor_face"; track_id: string; on: boolean }
  | { op: "censor_all"; scope: "reel" | "shot" | "overlay"; k?: number; id?: string; on: boolean; except_speaker?: boolean }
  | { op: "censor_box"; k?: number; ov?: string; id?: string; on?: boolean; keys?: { t: number; x: number; y: number; w: number; h: number }[] }
  | { op: "set_censor_style"; style: CensorStyle }
  | { op: "set_text_style"; target: string; font?: string | null; bold?: boolean | null; italic?: boolean | null;
      size?: number | null; color?: string | null; x?: number | null; y?: number | null; align?: TextAlign | null; reset?: boolean }
  | { op: "add_text"; text: string; t0: number; t1: number; x?: number; y?: number; font?: string; bold?: boolean;
      italic?: boolean; size?: number; color?: string; align?: TextAlign }
  | { op: "add_element"; asset: string; t0: number; t1: number; x?: number; y?: number; scale?: number;
      params?: Record<string, string | number | boolean> }
  | { op: "update_layer"; id: string; [field: string]: unknown }
  | { op: "delete_layer"; id: string }
  | { op: "set_layer_order"; id: string; z?: number; dir?: "up" | "down" | "top" | "bottom" }
  // the Efeitos track (engine edit_fx.py): effect / filter blocks that move, trim, stack; lane = the row (0 = top, one past the last = a new row)
  | ({ op: "add_fx"; type?: "grade" | "vignette"; t0: number; t1?: number; d?: number; lane?: number; amount?: number; name?: string } & { [f in keyof ColorGrade]?: ColorGrade[f] | null })
  | ({ op: "update_fx"; id: string; t0?: number; t1?: number; lane?: number; amount?: number; name?: string | null; type?: "grade" | "vignette";
       hidden?: boolean; locked?: boolean; reset?: boolean } & { [f in keyof ColorGrade]?: ColorGrade[f] | null })
  | { op: "delete_fx"; id: string }
  | { op: "dup_fx"; id: string }
  // the lock / the eye of one block: key = "fx:<id>" | "lay:<id>" | "ov:<id>" | "mus:<k>" (hidden = silent for music)
  | { op: "set_block"; key: string; hidden?: boolean; locked?: boolean }
  | { op: "set_track"; track: TrackName; hidden?: boolean; locked?: boolean; muted?: boolean }
  | { op: "unpin"; target: string }
  // Refino C (colour + audio) and H (motion)
  | ({ op: "set_color"; k?: number; all?: boolean; reset?: boolean } & { [f in keyof ColorGrade]?: ColorGrade[f] | null })
  | { op: "set_volume"; target: string; db: number | null }
  | { op: "set_fade"; target: string; in?: number | null; out?: number | null }
  | { op: "set_music"; asset: string | null; k?: number } // k = only that music block
  | { op: "revoice_line"; line: string; text?: string }
  | { op: "set_line_say"; line: string; say: string | null } // how the voice reads one line (the screen keeps the text)
  | { op: "set_pronunciation"; word: string; say: string | null } // team list: every reel reads `say` for `word`
  | { op: "revoice_changed"; lines?: string[] } // one new take for every line whose saved voice is not the one its audio has; a second click finds nothing and spends nothing
  | { op: "set_speed"; k: number; rate: number; keep_pitch?: boolean }
  | { op: "set_animation"; id: string; slot: "in" | "out" | "loop"; kind: AnimKind; dur?: number }
  | { op: "set_blend"; id: string; mode: BlendMode }
  // dt / dl = seconds a look piece (a card, a graphic, "watermark" = the logo) starts later and is longer than the look made it
  // a look piece's motion-spec params (text, colours, sizes...); null = back to the default; reset = all of them
  | { op: "set_look_params"; id: string; params?: Record<string, ParamValue | null>; reset?: boolean }
  | { op: "set_graphic_box"; id: string; dx?: number; dy?: number; scale?: number; dt?: number; dl?: number; reset?: boolean }
  // the logo in pieces (engine look_box.py): split at t, move / trim piece i (index in look.watermark.segs), delete piece i
  | { op: "split_watermark"; t: number }
  | { op: "set_watermark_span"; i: number; t0?: number; t1?: number }
  | { op: "delete_watermark_span"; i: number }
  | { op: "split_layer"; id: string; t: number } // a text / element layer cut in two at t (the copy shows from t)
  // timeline blocks (engine edit_blocks.py): a caption's own time, narration blocks (in / out = seconds of the
  // line's audio), music blocks (k = index in manifest.music; src_in = the second of the song its start plays)
  | { op: "set_caption_text"; key: string; text?: string; reset?: boolean; hide?: boolean } // the caption shows this text; the narration is not touched
  | { op: "set_caption_time"; key: string; t0?: number; t1?: number; reset?: boolean; lane?: number } // lane = its sub-row (one past the last = a new row)
  | { op: "place_vo"; id: string; part?: number; t0?: number; in?: number; out?: number }
  | { op: "split_vo"; t: number; id?: string }
  | { op: "delete_vo"; id: string; part: number }
  | { op: "reset_vo"; id: string }
  // linked audio (engine edit_link.py, Phill 2026-11-25): split a clip's sound off to a block / link it back; a line's
  // captions made again from its audio (hand times / typed text dropped)
  | { op: "detach_audio"; k?: number; overlay?: string }
  | { op: "attach_audio"; k?: number; overlay?: string; music?: number }
  | { op: "reset_captions"; id: string }
  | { op: "set_clip_duck"; k: number; on?: boolean; db?: number; reset?: boolean }
  | { op: "set_duck_depth"; target: string; db: number | null } // "shot:<k>" | "ov:<id>"
  // a clip's ducking shape (engine duck.py): target "shot:<k>" | "ov:<id>" | "mus:<k>"; null = back to the style's
  | { op: "set_audio_duck"; target: string; db?: number | null; pre?: number | null; down?: number | null; up?: number | null; post?: number | null; on?: boolean; reset?: boolean }
  | { op: "clip_captions"; k?: number; overlay?: string } // captions of what is said in a clip (text layers)
  | { op: "place_music"; k: number; t0: number; t1: number; src_in?: number; lane?: number } // lane = move it to that sub-row
  | { op: "split_music"; t: number; k?: number }
  | { op: "dup_music"; k: number }
  | { op: "delete_music"; k: number }
  // the audio editor (engine edit_audio.py). add_music: one more block at t0 (dur = the sound's length, a hint for
  // the timeline's guess: the engine reads the file). set_music_kf: all the volume points of block k. place_sfx /
  // delete_sfx / reset_sfx: a look entrance sound, by the id of its graphic.
  | { op: "add_music"; asset: string; t0: number; lane?: number; dur?: number }
  | { op: "set_music_kf"; k: number; kf: VolPoint[] }
  | { op: "set_duck"; on?: boolean; db?: number | null; attack?: number | null; release?: number | null; reset?: boolean }
  | { op: "place_sfx"; id: string; t0: number; t1: number; src_in?: number }
  | { op: "delete_sfx"; id: string }
  | { op: "reset_sfx"; id: string }
  // overlay track (engine edit_overlay.py): a clip over the main video. update_overlay: a move keeps the in-point, a left
  // trim moves it with the edge; src = Substituir; lane = its sub-row (0 = in front, one past the last = a new one).
  | { op: "add_overlay"; src: string; t0: number; t1?: number; d?: number; in?: number; audio?: "mute" | "under_vo" | "ambient" | "normal"; lane?: number } & ShotTransform
  | ({ op: "update_overlay"; id: string; t0?: number; t1?: number; in?: number; src?: string; reset_transform?: boolean;
       audio?: "mute" | "under_vo" | "ambient" | "normal"; vol?: number; name?: string; lane?: number } & ShotTransform)
  | { op: "delete_overlay"; id: string }
  | { op: "split_overlay"; id: string; t: number }
  | { op: "dup_overlay"; id: string }
  | { op: "group"; members: string[]; name?: string }
  | { op: "ungroup"; id: string }
  | { op: "rename_group"; id: string; name: string }
  | { op: "separate_broll" } // the AI's cutaways over a continuing main clip become overlay clips (one undo step)
  | { op: "shot_to_overlay"; k: number; gap?: boolean }
  | { op: "overlay_to_main"; id: string; into?: number; t0?: number }
  // [blocks ops]
  | { op: "set_line_voice"; lines: string[]; scope?: "line" | "all" | "from"; voice: LineVoice | null }
  // [voice ops]
  | { op: "undo" }
  | { op: "redo" };

/** Capa (engine capa.py): the thumbnail of the current rev. */
export type CapaSpec = {
  source?: { kind: string; src?: string | null; t?: number | null };
  framing?: string; crop?: { zoom: number; x: number; y: number };
  text?: CapaText;
  /** size of the picked source (the engine writes it): the editor's live zoom / pan needs it. */
  src_size?: [number, number];
  edited?: boolean; mode?: string; pick?: { rank: number; of: number } | null;
};
export type CapaResult = { rev: number; thumb: string; spec: CapaSpec; undo: boolean; redo: boolean; notes: string[]; fonts?: Record<string, string>; logo?: string | null };
/** Learned preference (engine learn.py, CONTRACT.md §7.7). */
export type LearnPref = {
  id: string; kind: string; key: string; label_pt: string; on: boolean; use: "default" | "suggestion" | "prompt" | "info";
  evidence: { count: number; reels: number; of?: number; reels_in_context?: number };
  context: Record<string, string>;
};
export type LearnList = {
  updated: string | null; signals: number; reels: number; rules?: { min_count: number; min_reels: number };
  prefs: LearnPref[]; job?: string; rev?: number; applied?: string[]; mode?: string;
  suggestions?: { id: string; what: string; label_pt: string; op: EditOp }[];
};

export type EditResult = {
  rev: number; forked: boolean; undo: boolean; redo: boolean; notes: string[];
  warnings: Record<string, string[]>; player: PlayerManifest;
  /** engine seconds per step (voice, resolve, player, total). */
  secs?: Record<string, number | boolean>;
};

export type CatalogItem = {
  id: string;
  kind: "clip" | "photo" | string;
  file: string;
  orig_name: string;
  dur?: number;
  w?: number;
  h?: number;
  rotation?: number;
  has_audio?: boolean;
  capture_date?: string | null;
  thumb?: string | null;
  flags?: string[];
  lang?: string | null;
};

export type RecapLine = { n: number; text: string; tag: string | null; tag_source?: string };

export type Catalog = {
  source: string;
  items: CatalogItem[];
  recap?: { file: string; lines: RecapLine[] } | null;
  ignored?: { name: string; reason: string }[];
};

/** Who is editing a video right now (farol_core/studio/editlock.py). */
export type Editing = { user: string; name: string; since: number };
export type LockState = { mine: boolean; holder: Editing | null; ttl: number; can_edit: boolean };
export type JobDetail = { job: Job; editing?: Editing | null; catalog: Catalog | null; notes: Note[]; log: unknown[] };

export type Folder = { name: string; path: string; media_count: number; has_recap: boolean };

export type FolderList = {
  path: string | null;
  parent: string | null;
  name?: string;
  media_count?: number;
  has_recap?: boolean;
  folders: Folder[];
};

export type NewResult = { job: string; existing: boolean; changed: boolean };

export class StudioError extends Error {
  status: number;
  demo = false;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await apiFetch(url, init);
  let data: Record<string, unknown> = {};
  try {
    data = await r.json();
  } catch {
    /* non-JSON body */
  }
  if (!r.ok || data.ok === false) {
    const msg = typeof data.error === "string" ? data.error : `Erro ${r.status}`;
    const err = new StudioError(msg, r.status);
    if (typeof data.have === "number") (err as StudioError & { have?: number }).have = data.have; // a chunked upload resumes from here
    if (data.demo === true) err.demo = true; // demo mode: a write was refused ("só para ver"), not a failure
    throw err;
  }
  return data as T;
}

function post<T>(url: string, body: unknown): Promise<T> {
  return call<T>(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export const studio = {
  folders: (path = "") => call<FolderList>(`/studio/folders?path=${encodeURIComponent(path)}`),
  create: (source_path: string, stop_after: string | null, new_version = false, style?: string, mode?: string, target_s?: number, aspect?: string) =>
    post<NewResult>("/studio/new", { source_path, stop_after, new_version, ...(style ? { style } : {}), ...(mode ? { mode } : {}), ...(target_s ? { target_s } : {}), ...(aspect ? { aspect } : {}) }),
  jobs: () => call<{ jobs: JobSummary[] }>("/studio/jobs").then((d) => d.jobs),
  job: (id: string) => call<JobDetail>(`/studio/jobs/${encodeURIComponent(id)}`),
  lock: (id: string, tab: string, claim = true) => post<LockState>(`/studio/jobs/${encodeURIComponent(id)}/lock`, { tab, claim }),
  unlock: (id: string, tab: string) => apiFetch(`/studio/jobs/${encodeURIComponent(id)}/lock/release`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tab }), keepalive: true }).catch(() => undefined),
  action: (id: string, action: string, rev: number, extra?: { notes?: string; allow_leak?: boolean }) =>
    post<{ state: string; rev: number }>(`/studio/jobs/${encodeURIComponent(id)}/action`, { action, rev, ...extra }),
  note: (id: string, body: {
    op: "add" | "edit" | "resolve" | "reopen" | "delete"; rev: number; t?: number; text?: string; id?: string;
    scope?: NoteScope; t1?: number; line?: string; orig?: string;
  }) =>
    post<{ rev: number; notes: Note[] }>(`/studio/jobs/${encodeURIComponent(id)}/notes`, body),
  /** Start the job's engine worker (Editar / Avançado opened). */
  warm: (id: string) => post<{ warm: boolean }>(`/studio/jobs/${encodeURIComponent(id)}/warm`, {}),
  edit: (id: string, rev: number, ops: EditOp[]) =>
    post<EditResult>(`/studio/jobs/${encodeURIComponent(id)}/edit`, { rev, ops }),
  savePost: (id: string, rev: number, text: string) =>
    post<{ rev: number; text: string }>(`/studio/jobs/${encodeURIComponent(id)}/post`, { rev, text }),
  checks: (id: string) => call<{ rev: number; checks: Check[] }>(`/studio/jobs/${encodeURIComponent(id)}/checks`),
  /** Refino B: library graphics for add_element (thumb = job-relative, load with mediaBlob). */
  elements: (id: string) => call<{ elements: ElementItem[] }>(`/studio/jobs/${encodeURIComponent(id)}/elements`),
  revs: (id: string) => call<{ rev: number; revs: RevInfo[] }>(`/studio/jobs/${encodeURIComponent(id)}/revs`),
  restore: (id: string, from_rev: number) =>
    post<{ rev: number; from_rev: number; warnings: Record<string, string[]>; player: PlayerManifest }>(
      `/studio/jobs/${encodeURIComponent(id)}/restore`, { from_rev }),
  luts: (id: string) => call<{ luts: LutItem[] }>(`/studio/jobs/${encodeURIComponent(id)}/luts`),
  lutTable: (id: string, lut: string) => call<{ table: string }>(`/studio/jobs/${encodeURIComponent(id)}/luts/table?id=${encodeURIComponent(lut)}`),
  music: (id: string) => call<{ music: MusicItem[]; current: string | null }>(`/studio/jobs/${encodeURIComponent(id)}/music`),
  /** The audio gallery: library music, sound effects, sent files; a sent file's upload; a favourite's star. */
  audio: (id: string) => call<{ items: AudioItem[]; used: string[] }>(`/studio/jobs/${encodeURIComponent(id)}/audio`),
  audioUpload: async (id: string, file: File) => {
    const fd = new FormData();
    fd.append("file", file, file.name);
    return call<{ item: AudioItem }>(`/studio/jobs/${encodeURIComponent(id)}/audio/upload`, { method: "POST", body: fd });
  },
  audioFav: (id: string, item: string, on: boolean) =>
    post<{ id: string; fav: boolean }>(`/studio/jobs/${encodeURIComponent(id)}/audio/fav`, { id: item, on }),
  /** A sent audio off the "Enviados" list (moved to the trash folder, never erased; refused while a block plays it). */
  audioRemove: (id: string, item: string) => post<{ id: string }>(`/studio/jobs/${encodeURIComponent(id)}/audio/remove`, { id: item }),
  capa: (id: string, rev: number, op: string, fields: Record<string, unknown> = {}) =>
    post<CapaResult>(`/studio/jobs/${encodeURIComponent(id)}/capa`, { rev, op, ...fields }),
  learn: (job?: string) => call<LearnList>(`/studio/learn${job ? `?job=${encodeURIComponent(job)}` : ""}`),
  learnSet: (pid: string, on: boolean) => post<{ pref: LearnPref }>("/studio/learn", { id: pid, on }),
  /** Own media: upload, then add it to the catalog (engine `media add`). In 12 MB pieces with real progress
   *  (job_upload_routes.py): the Cloudflare tunnel drops any request over 100 MB (Tiago's 120 MB video, 2026-12-05). */
  upload: (id: string, file: File, onProgress?: (sent: number, total: number) => void, signal?: AbortSignal) => {
    const j = `/studio/jobs/${encodeURIComponent(id)}/upload`;
    return sendChunked<{ file: string }>({
      begin: () => post<{ file: string; chunk: number }>(`${j}/begin`, { name: file.name, size: file.size }),
      url: (fid, off) => `${j}/${fid}?offset=${off}`,
      finish: (fid) => post<{ file: string }>(`${j}/${fid}/finish`, {}),
    }, file, { sent: 0, chunk: 12 * 2 ** 20 }, (n) => onProgress?.(n, file.size), signal ?? new AbortController().signal);
  },
  addMedia: (id: string, file: string, name?: string) =>
    post<{ item: CatalogItem; existing: boolean; player: PlayerManifest["sources"][string] }>(
      `/studio/jobs/${encodeURIComponent(id)}/media`, { file, name }),
  player: (id: string, rev?: number) =>
    post<{ ready: boolean; rev: number; player: string }>(`/studio/jobs/${encodeURIComponent(id)}/player`, rev ? { rev } : {}),
};

/** A job file as JSON (null if missing). */
export async function mediaJson<T>(jobId: string, rel: string): Promise<T | null> {
  const r = await apiFetch(mediaUrl(jobId, rel));
  return r.ok ? ((await r.json()) as T) : null;
}

/** A job file as a Blob (throws when it can't be fetched). */
export async function mediaBlob(jobId: string, rel: string, onProgress?: (got: number, total: number) => void): Promise<Blob> {
  const r = await apiFetch(mediaUrl(jobId, rel));
  if (!r.ok) throw new StudioError(`Arquivo indisponível (${r.status})`, r.status);
  const total = Number(r.headers.get("content-length") || 0);
  if (!onProgress || !r.body || !total) return r.blob();
  // read it piece by piece, saying how much arrived (a 47 MB preview takes minutes on a slow line)
  const reader = r.body.getReader();
  const parts: BlobPart[] = [];
  let got = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    onProgress(got, total);
  }
  return new Blob(parts, { type: r.headers.get("content-type") || "" });
}

/** Live job updates over /events (server-sent events read with fetch, since EventSource can't send the
 * Bearer header). Reconnects after a drop or the server's 10-min cap. */
export function useJobStream(jobId: string, onJob: (job: Job) => void, onLog?: (e: Record<string, unknown>) => void) {
  const cb = useRef({ onJob, onLog });
  cb.current = { onJob, onLog };
  useEffect(() => {
    const ac = new AbortController();
    let timer = 0;
    const connect = async () => {
      try {
        const r = await apiFetch(`/studio/jobs/${encodeURIComponent(jobId)}/events`, { signal: ac.signal });
        if (!r.ok || !r.body) throw new Error(String(r.status));
        const reader = r.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let i;
          while ((i = buf.indexOf("\n\n")) >= 0) {
            const block = buf.slice(0, i);
            buf = buf.slice(i + 2);
            let ev = "message";
            let data = "";
            for (const ln of block.split("\n")) {
              if (ln.startsWith("event:")) ev = ln.slice(6).trim();
              else if (ln.startsWith("data:")) data += ln.slice(5).trim();
            }
            if (!data) continue;
            try {
              const obj = JSON.parse(data);
              if (ev === "job") cb.current.onJob(obj as Job);
              else if (ev === "log") cb.current.onLog?.(obj);
            } catch {
              /* partial or bad event */
            }
          }
        }
      } catch {
        if (ac.signal.aborted) return;
      }
      if (!ac.signal.aborted) timer = window.setTimeout(connect, 2000);
    };
    connect();
    return () => {
      ac.abort();
      window.clearTimeout(timer);
    };
  }, [jobId]);
}

export function mediaUrl(jobId: string, rel: string): string {
  const path = rel.split("/").map(encodeURIComponent).join("/");
  return `/studio/media/${encodeURIComponent(jobId)}/${path}`;
}

/** Job media as an object URL. <img>/<video> can't send the Bearer header, so
 * fetch with apiFetch → Blob → URL.createObjectURL (CSP allows blob:). The URL
 * is revoked when the path changes or the component unmounts. */
export function useMediaUrl(jobId: string, rel: string | null | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    setUrl(null);
    if (!rel) return;
    let alive = true;
    let made: string | null = null;
    apiFetch(mediaUrl(jobId, rel))
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => {
        if (!b || !alive) return;
        made = URL.createObjectURL(b);
        setUrl(made);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [jobId, rel]);
  return url;
}

/** Job text file (script.md …) as a string; null while loading/missing. */
export function useMediaText(jobId: string, rel: string | null | undefined): string | null {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    setText(null);
    if (!rel) return;
    let alive = true;
    apiFetch(mediaUrl(jobId, rel))
      .then((r) => (r.ok ? r.text() : null))
      .then((t) => {
        if (alive && t !== null) setText(t);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [jobId, rel]);
  return text;
}
