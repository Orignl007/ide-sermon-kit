// edit.json (engine v3) as written by tools/clipplan.py + tools/director.py, plus the look from style/clips.json "v3".
export type Word = {w: string; s: number; e: number; role: "hot" | "small" | "body"; g: number; slot: number};
export type Card = {s: number; e: number; text: string; style: string};
export type Shot = {s: number; e: number; scale: number; track: boolean};
export type Fx =
  | {kind: "flash"; s: number; frames: number; color: string}
  | {kind: "bw"; s: number; e: number};
export type Sfx = {t: number; sound: string; gain_db: number; file?: string};
export type Music = {sound: string; file?: string; gain_db: number; fade_in: number; fade_out: number; offset: number;
  swell_db: number; swell_at: number; duck_cards_db?: number} | null;
export type Segment = {src_in: number; src_out: number; at: number};

export type TextStyle = {
  font: string; weight: number; size: number; color: string; case?: "lower" | "upper" | "none";
  italic?: boolean; spacing?: number; shadow?: string; stroke?: string;
};
export type CardStyle = {bg: string; text: TextStyle; accent: TextStyle};
export type Look = {
  grade: string;            // CSS filter for the video
  vignette: number;         // 0..1
  base_zoom: number;        // crop zoom on top of "cover" (wide shot)
  face_y: {wide: number; tight: number}; // where the face sits (0 top .. 1 bottom)
  captions: {body: TextStyle; small: TextStyle; hot: TextStyle; hot_bw_color: string;
    anim: {frames: number; blur: number}; max_width: number};
  cards: Record<string, CardStyle>;
  name_tag: TextStyle & {y: number; from: number; seconds: number};
  fonts: {family: string; file: string; weight?: number | string; style?: string}[];
};

export type Edit = {
  version: number; fps: number; size: [number, number]; duration: number; title: string; name: string;
  source: {file: string; w: number; h: number; face_y: number; face_cover: number};
  segments: Segment[]; shots: Shot[]; camera: {t: number; x: number}[]; words: Word[]; cards: Card[]; fx: Fx[];
  radio: {s: number; e: number}[]; sfx: Sfx[]; music: Music; voice?: string; look: Look;
  /** Ajustar (v4): the voice per segment from these files, and every audio block as the editor placed it. */
  voice_live?: {full: string; radio: string; gain_db?: number};
  blocks?: Block[];
};

/** A music or sound-effect block of the Ajustar timeline (VidEditor's MusicBlock, flattened for the render). */
export type Block = {kind: "music" | "sfx"; file: string; t0: number; t1: number; src_in: number; gain_db: number;
  fade_in: number; fade_out: number; kf?: [number, number][]; duck_cards_db?: number; hidden?: boolean; sound?: string};
