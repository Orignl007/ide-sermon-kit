/** Shared bits of the Studio editor (Revisar + Editar). */
import type { ColorGrade, EditOp, PlayerManifest, PlayerShot, TransitionType } from "../api";

export const FPS = 30;
export const MIN_SHOT = 1;

export const tcode = (s: number) => {
  const n = Math.floor(s * FPS + 1e-4); // whole frames; 10 + 1/30 is 10.0333… and must read 10:01, not 10:00
  const sec = Math.floor(n / FPS);
  return `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}:${String(n % FPS).padStart(2, "0")}`;
};
/** The timecode split for display: "00:16" and ":15" (the frames part is drawn smaller and dimmer). */
export const tcParts = (s: number): [string, string] => { const c = tcode(s); return [c.slice(0, -3), c.slice(-3)]; };
export const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;

export const TRANS: { type: TransitionType; label: string; icon: string }[] = [
  { type: "dissolve", label: "Dissolver", icon: "blur_on" },
  { type: "fadewhite", label: "Flash branco", icon: "flash_on" },
  { type: "slideleft", label: "Deslizar", icon: "arrow_forward" },
  { type: "zoomin", label: "Zoom", icon: "zoom_in" },
];
export const transLabel = (t: string) => TRANS.find((x) => x.type === t)?.label ?? t;
export const transIcon = (t: string) => TRANS.find((x) => x.type === t)?.icon ?? "blur_on";

export const AUDIO: { mode: "mute" | "under_vo" | "ambient" | "normal"; label: string }[] = [
  { mode: "mute", label: "Mudo" },
  { mode: "normal", label: "Normal" },
  { mode: "under_vo", label: "Sob a narração" },
  { mode: "ambient", label: "Ambiente" },
];
/** One line per clip-sound mode (Phill 2026-11-25: "what's the difference?"). */
export const AUDIO_HINT: Record<string, string> = {
  mute: "Sem som.",
  normal: "Toca no volume normal e não muda com a narração.",
  under_vo: "Toca e abaixa sozinho enquanto a narração fala; volta quando ela para.",
  ambient: "Toca baixinho, como som de fundo, e não muda com a narração.",
};

/** Drag payloads between the library, the player and the timeline (custom MIME types, readable on dragover). */
export const DRAG_MEDIA = "application/x-studio-media";
export const DRAG_TRANS = "application/x-studio-trans";
export const DRAG_LUT = "application/x-studio-lut"; // a filter/LUT from Filtros, dropped on a clip or the colour track
export const DRAG_TEXT = "application/x-studio-text"; // a text preset from Texto (payload: JSON of the add_text fields, no times)
export const DRAG_EL = "application/x-studio-el"; // a library graphic from Elementos (payload: JSON {asset, dur})
export const DRAG_FX = "application/x-studio-fx"; // an effect / filter from Efeitos (payload: JSON of the add_fx fields, no times)
export const DRAG_MUSIC = "application/x-studio-music"; // a music asset from Áudio (payload: the asset id)

/** What a right-click landed on (CapCut parity 2026-11-13). The timeline, the Prévia and the library report it with
 *  `onMenu(hit, clientX, clientY)`; ReviewEditor owns the menu itself (menus.ts builds the items, ContextMenu draws). */
export type MenuHit =
  | { on: "clip"; k: number; t: number } // a video-track shot; t = timeline second under the cursor
  | { on: "trans"; k: number } // the transition into shot k
  | { on: "layer"; kind: "text" | "el"; id: string; t: number } // a hand-added text / element layer
  | { on: "cap"; key: string; i: number; t: number } // a caption chunk (follows the narration)
  | { on: "ov"; id: string; t: number } // a clip of the overlay track "Sobreposição"
  | { on: "fx"; id: string; t: number } // an effect / filter block of the track "Efeitos"
  | { on: "gfx"; id: string; t: number } // a look graphic (headline, CTA, end card, "watermark" = the logo)
  | { on: "col"; k: number | null; t: number } // a colour clip (k = a shot of it; null = the whole-reel grade)
  | { on: "vo"; id: string; t: number; part?: number; n?: number } // a narration block: `part` of its line; n = how many blocks are selected with it
  | { on: "mus"; t: number; k?: number; n?: number; sfx?: string | null } // a music block k, or a look entrance sound (sfx = its graphic's id)
  | { on: "empty"; track: string; t: number } // empty timeline area on a track row (or "ruler")
  | { on: "media"; src: string } // a media tile in the library
  | { on: "stage"; t: number }; // the Prévia with nothing under the cursor
export type OnMenu = (hit: MenuHit, x: number, y: number) => void;

/** The Texto library's presets: [name, font, size, colour, sample text]. */
export const TEXT_PRESETS: [string, string, number, string, string][] = [
  ["Título", "Bebas Neue", 120, "#FCAC34", "TÍTULO"], ["Texto simples", "Montserrat", 64, "#FFFFFF", "Texto"],
  ["Destaque", "Playfair Display", 80, "#FFFFFF", "Destaque"], ["Número", "Bebas Neue", 160, "#3FC1C9", "+80"],
  ["Chamada", "Montserrat", 60, "#E46C14", "CHAMADA"], ["Nome na tela", "Montserrat", 52, "#FFFFFF", "Nome"],
];
/** The `add_text` fields of a preset (no times). */
export const textFields = ([, font, size, color, text]: (typeof TEXT_PRESETS)[number]) => ({ text, font, size, color, bold: true, y: 0.3 });
/** "Adicionar texto" without picking a preset: the first one whose font this reel has. */
export const defaultText = (m: PlayerManifest) => {
  const fonts = new Set((m.text_fonts || []).map((f) => f.family));
  const p = TEXT_PRESETS.find((x) => fonts.has(x[1]));
  return p ? textFields(p) : null;
};

/** Short name from the analysis ("Mulher carrega um colchão novo"), else the file name. */
export const srcName = (m: PlayerManifest, id: string) => m.sources[id]?.label || m.sources[id]?.name || id;
export const shotName = (m: PlayerManifest, s: PlayerShot) => srcName(m, s.src);

const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));

/** The engine's edit, applied locally so the player and timeline change at once; the server's manifest replaces it
 * about a second later (exact in-points, audio levels). null = no local preview for this op. */
export function applyLocal(m: PlayerManifest, op: EditOp): PlayerManifest | null {
  const shots = m.shots.map((s) => ({ ...s }));
  let trans = (m.transitions || []).map((x) => ({ ...x }));
  switch (op.op) {
    case "move_cut": {
      const a = shots[op.k - 1];
      const b = shots[op.k];
      if (!a || !b) return null;
      const t = clamp(op.t, a.t0 + MIN_SHOT, b.t1 - MIN_SHOT);
      const d = t - b.t0;
      a.t1 = t;
      if (a.kind === "clip") a.out = (a.out ?? 0) + d;
      b.t0 = t;
      if (b.kind === "clip") b.in = Math.max(0, (b.in ?? 0) + d);
      trans = trans.map((x) => (x.shot === op.k ? { ...x, at: t } : x));
      break;
    }
    case "set_transition": {
      trans = trans.filter((x) => x.shot !== op.k);
      if (op.type) {
        const a = shots[op.k - 1];
        const b = shots[op.k];
        const room = Math.min(a.t1 - a.t0, b.t1 - b.t0) - 2 / FPS;
        trans.push({ shot: op.k, at: b.t0, type: op.type, dur: clamp(op.dur ?? 0.5, 2 / FPS, Math.min(room, 2)) });
      }
      break;
    }
    case "swap": {
      const s = shots[op.k];
      const src = m.sources[op.src];
      if (!s || !src) return null;
      const d = s.t1 - s.t0;
      if (src.kind === "photo") {
        const kb = m.shots.find((x) => x.kb)?.kb ?? { from: [1, 0.5, 0.5], to: [1.12, 0.5, 0.5] };
        shots[op.k] = { t0: s.t0, t1: s.t1, src: op.src, kind: "photo", audio: "mute", keys: [], kb };
      } else {
        const sc = [...(src.scenes || [])].sort((x, y) => y.t1 - y.t0 - (x.t1 - x.t0))[0];
        const dur = src.dur ?? d;
        const start = clamp(sc ? (sc.t0 + sc.t1) / 2 - d / 2 : 0, 0, Math.max(0, dur - d - 0.05));
        shots[op.k] = { t0: s.t0, t1: s.t1, src: op.src, kind: "clip", audio: src.has_audio ? "under_vo" : "mute", keys: [], in: start, out: start + d, cx: 0.5 };
      }
      break;
    }
    case "set_audio":
      shots[op.k] = { ...shots[op.k], audio: op.mode };
      break;
    default:
      return null;
  }
  return { ...m, shots, transitions: trans };
}

/** Script parts and their match to the current lines (same rules as the engine's edit.diff_script). */
const words = (t: string) => t.toLowerCase().replace(/[^\wÀ-ú\s]/g, "").split(/\s+/).filter(Boolean);
const sim = (a: string, b: string) => {
  const A = new Set(words(a));
  const B = new Set(words(b));
  let n = 0;
  A.forEach((w) => B.has(w) && n++);
  return n / Math.max(1, new Set([...A, ...B]).size);
};
export function parseParts(text: string): { text: string; split?: boolean }[] {
  const out: { text: string; split?: boolean }[] = [];
  text.split(/\n+/).map((x) => x.trim()).filter(Boolean).forEach((p) => {
    const sents = (p.match(/[^.!?]+[.!?]+["”]?|[^.!?]+$/g) || [p]).map((x) => x.trim()).filter(Boolean);
    if (words(p).length > 16 && sents.length > 1) sents.forEach((x) => out.push({ text: x, split: true }));
    else out.push({ text: p });
  });
  return out;
}
export type DiffRow = { text: string; st: "same" | "edit" | "new"; id?: string; moved?: boolean; split?: boolean };
export function diffScript(lines: { id: string; text: string }[], text: string): { rows: DiffRow[]; removed: { id: string; text: string }[] } {
  const used = new Set<string>();
  const rows: DiffRow[] = parseParts(text).map((p) => {
    let best: { id: string; text: string } | null = null;
    let bs = 0;
    for (const l of lines) {
      if (used.has(l.id)) continue;
      const s = l.text === p.text ? 1.01 : sim(l.text, p.text);
      if (s > bs) { bs = s; best = l; }
    }
    if (best && bs > 1) { used.add(best.id); return { ...p, st: "same", id: best.id }; }
    if (best && bs >= 0.4) { used.add(best.id); return { ...p, st: "edit", id: best.id }; }
    return { ...p, st: "new" };
  });
  let hi = -1;
  rows.forEach((r) => {
    if (!r.id) return;
    const i = lines.findIndex((l) => l.id === r.id);
    if (i < hi) r.moved = true;
    hi = Math.max(hi, i);
  });
  return { rows, removed: lines.filter((l) => !used.has(l.id)) };
}

/** A text field: text / number / search inputs, a textarea, contenteditable. */
export function isTextField(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || !el.tagName) return false;
  if (el.isContentEditable || el.tagName === "TEXTAREA") return true;
  if (el.tagName !== "INPUT") return false;
  const ty = ((el as HTMLInputElement).type || "text").toLowerCase();
  return ["text", "number", "search", "email", "url", "tel", "password", "date", "time"].includes(ty);
}
const MOVE_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"]);
/** One rule for every shortcut handler of the editor (REVIEW-2 B3): does the focused control keep this key?
 *  A text field keeps every key but Escape (Esc leaves the field). A select keeps everything but Ctrl / Cmd
 *  shortcuts and Escape (letters type-ahead, Space / Enter open it, arrows, Home / End, Backspace). A slider keeps
 *  the arrows, Home / End and Page Up / Down; a checkbox Space; a radio Space and the arrows; a button, tab or switch
 *  Space and Enter. Everything else, and every Ctrl / Cmd shortcut, goes to the editor. */
export function typing(e: KeyboardEvent): boolean {
  const el = e.target as HTMLElement | null;
  if (!el || !el.tagName || e.key === "Escape") return false;
  if (isTextField(el)) return true;
  if (e.ctrlKey || e.metaKey) return false;
  if (el.tagName === "SELECT") return true;
  const space = e.key === " " || e.code === "Space";
  if (el.tagName === "INPUT") {
    const ty = ((el as HTMLInputElement).type || "").toLowerCase();
    if (ty === "range") return MOVE_KEYS.has(e.key);
    if (ty === "checkbox") return space;
    if (ty === "radio") return space || MOVE_KEYS.has(e.key);
    if (ty === "button" || ty === "submit" || ty === "reset" || ty === "color") return space || e.key === "Enter";
    return false;
  }
  const role = el.getAttribute("role");
  if (el.tagName === "BUTTON" || el.tagName === "SUMMARY" || (el.tagName === "A" && el.hasAttribute("href")) || role === "button" || role === "tab" || role === "switch" || role === "checkbox") {
    return space || e.key === "Enter";
  }
  return false;
}

const GRADE_F = ["exposure", "contrast", "saturation", "temperature", "lut", "lut_strength"] as const;
/** A shot's own grade as a comparable key ("" = none): shots in a row with the same key are one colour (filter) clip. */
export const gradeKey = (c?: ColorGrade) => {
  const v = GRADE_F.map((f) => c?.[f] ?? null);
  return v.some((x) => x != null) ? JSON.stringify(v) : "";
};
/** The scenes of one filter clip: first and last index of the run of scenes whose own grade equals scene k's
 *  ([k, k] when scene k has no grade of its own). An edit on a filter clip applies to every scene of it. */
export function colRun(m: PlayerManifest, k: number): [number, number] {
  const key = gradeKey(m.shots[k]?.color);
  if (!key) return [k, k];
  let a = k; let b = k;
  while (a > 0 && gradeKey(m.shots[a - 1].color) === key) a--;
  while (b < m.shots.length - 1 && gradeKey(m.shots[b + 1].color) === key) b++;
  return [a, b];
}
