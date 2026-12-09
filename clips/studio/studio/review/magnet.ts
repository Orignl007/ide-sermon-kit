/** The main-track magnet (CapCut): on = scenes stay stuck together (Delete closes the gap, a scene dragged up to the
 *  overlay track lets the neighbours take its time); off = the scene's place stays, black ("Vazio"), until filled.
 *  On by default; each project (job) remembers its own choice, kept in this browser (`studio.magnet.<job>`). One value
 *  shared by the timeline, the menus and the Delete key: the editor tells it which project is open (setMagnetJob). */
import { useSyncExternalStore } from "react";

const keyOf = (job: string) => `studio.magnet.${job}`;
const read = (job: string) => { try { return localStorage.getItem(keyOf(job)) !== "off"; } catch { return true; } };
let jobId = "";
let on = true;
const subs = new Set<() => void>();

export const magnetOn = () => on;
/** The project now open: its saved magnet (none saved = on). */
export function setMagnetJob(job: string) {
  if (job === jobId) return;
  jobId = job;
  const v = job ? read(job) : true;
  if (v !== on) { on = v; subs.forEach((f) => f()); }
}
export function setMagnet(v: boolean) {
  on = v;
  if (jobId) { try { localStorage.setItem(keyOf(jobId), v ? "on" : "off"); } catch { /* private window: lasts this visit */ } }
  subs.forEach((f) => f());
}
export const useMagnet = () => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, magnetOn);
/** A scene op with the magnet off asks the engine to leave the place black instead of closing it. */
export const gapOp = <T extends object>(op: T): T & { gap?: true } => (on ? op : { ...op, gap: true as const });
