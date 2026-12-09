/** The open reel's frame (engine canvas.py): 9:16 = 1080x1920, 16:9 = 1920x1080, 1:1 = 1080x1080. The short side is
 *  always 1080, so every size kept "px @1080" (font em, stroke, blur, logo width) means the same in every frame; positions
 *  are px of this frame. `W` / `H` are live bindings: every module that imports them sees the reel's frame after
 *  `setFrame` (ReviewEditor, when a player.json arrives). Looks and graphics are drawn on the 9:16 DESIGN frame and placed
 *  on another frame by the engine (ox / oy / scale). */
export type Aspect = "9:16" | "16:9" | "1:1";
export const ASPECTS: Record<Aspect, [number, number]> = { "9:16": [1080, 1920], "16:9": [1920, 1080], "1:1": [1080, 1080] };
export const ASPECT_LABEL: Record<Aspect, string> = { "9:16": "Vertical 9:16", "16:9": "Horizontal 16:9", "1:1": "Quadrado 1:1" };
export const DESIGN_W = 1080, DESIGN_H = 1920;

export let W = 1080;
export let H = 1920;
export let ASPECT: Aspect = "9:16";
/** The capa's text area (capa.py SAFE / SAFE_WIDE): Instagram's grid crop + right column on 9:16, the edges elsewhere. */
export let CAPA_SAFE: readonly [number, number, number, number] = [0.06, 0.125, 0.87, 0.875];

/** Make the reel's canvas {w, h} the frame for the player, the timeline core and the panels. -> true when it changed. */
export function setFrame(c: { w?: number; h?: number } | null | undefined): boolean {
  const w = Number(c?.w) || 1080, h = Number(c?.h) || 1920;
  if (w === W && h === H) return false;
  W = w;
  H = h;
  ASPECT = (Object.keys(ASPECTS) as Aspect[]).find((a) => ASPECTS[a][0] === w && ASPECTS[a][1] === h) ?? "9:16";
  CAPA_SAFE = ASPECT === "9:16" ? [0.06, 0.125, 0.87, 0.875] : [0.05, 0.08, 0.95, 0.92];
  return true;
}

/** CSS aspect-ratio of the frame ("1080 / 1920"). */
export const cssRatio = () => `${W} / ${H}`;
