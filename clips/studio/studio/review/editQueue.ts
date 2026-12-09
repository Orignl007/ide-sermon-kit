/**
 * Local-first editing (planning/TIMELINE-V2.md §3.1). An edit shows at once (tlcore's guess), then goes to the engine
 * in a background queue, one request at a time, in order. The engine's manifest replaces the guess quietly when the
 * queue is empty; a refusal goes back to the last confirmed state with the engine's pt-BR message. Undo / redo show the
 * previous / next state at once and are queued as the engine's own undo / redo (one engine step per user step).
 */
import { studio, type EditOp, type EditResult, type PlayerManifest } from "../api";
import { applyAll, isRefused, outside, TEMP_ID } from "./tlcore";

/** temps: ids of the layers this step added locally (tlcore) before the engine named them. guessed: tlcore showed it.
 *  lost / warn: end scenes the guess pushed off the reel, and the warning said for them (checked against the engine). */
type Step = { ops: EditOp[]; idx: number | null; at: number; temps?: string[]; guessed?: boolean; user?: boolean; lost?: number; warn?: unknown; sig?: string };
/** waiting = a change of the user's that the browser could not draw itself is with the engine (the inspector says "atualizando…"). */
export type QueueState = { saving: boolean; pending: number; undo: boolean; redo: boolean; lastMs: number | null; waiting: boolean };
/** Optional listeners: renamed = the engine named layers added here (temporary id -> engine id); tail = an edit pushed
 *  n end scenes off the reel (the reel ends with the narration; returns a handle for the warning it showed); untail =
 *  that warning was wrong (the engine refused the step, or pushed off another number of scenes): take it back. */
export type QueueHooks = { renamed?: (ren: Map<string, string>) => void; tail?: (n: number) => unknown; untail?: (warn: unknown) => void;
  /** A dragged control's frame (preview) or its end (the state to show again): the player draws it, nothing is saved. */
  preview?: (m: PlayerManifest) => void };

/** Numbers are the value being edited, everything else says WHICH thing: two ops that differ only in a number are the
 *  same change (a slider dragged again before the first save went out). These keep their number: they pick the target. */
const IDENT = new Set(["k", "part", "at", "lane", "i", "idx", "index", "scene", "from", "to"]);
const COALESCE = new Set(["set_color", "set_transform", "set_volume", "set_fade", "set_duck", "set_animation", "set_text_style", "update_layer",
  "set_graphic_box", "set_look_params", "set_speed", "set_transition", "set_blend", "set_zoom", "update_fx"]);
const sigOf = (ops: EditOp[]): string | null =>
  ops.every((o) => COALESCE.has(o.op)) ? JSON.stringify(ops, (k, v) => (typeof v === "number" && !IDENT.has(k) ? 0 : v)) : null;

/** Every op field that can hold a layer id. */
const idOf = (o: EditOp) => ("id" in o && typeof (o as { id?: unknown }).id === "string" ? (o as { id: string }).id : null);

export class EditQueue {
  /** What the editor shows (a local guess while the engine works). */
  shown: PlayerManifest;
  /** Last manifest the engine confirmed. */
  confirmed: PlayerManifest;
  rev: number;
  /** Shown states of this session's steps; hist[pos] = now (null = waiting for the engine, no local guess). */
  private hist: (PlayerManifest | null)[];
  private pos = 0;
  private q: Step[] = [];
  private busy = false;
  private engineUndo: boolean;
  private engineRedo: boolean;
  private lastMs: number | null = null;
  /** The step the engine is working on now. */
  private cur: Step | null = null;
  /** A dragged control's frame is on screen (preview): the engine's answers must not repaint over it. */
  private previewing = false;
  /** Temporary layer id -> the engine's id, for this session: every op, state and selection that still holds a
   *  temporary id goes through it (one place, REVIEW-1 finding 1). */
  private ids = new Map<string, string>();
  /** The other way: the engine's id -> the temporary id it had (a layer's stable key for this session). */
  private keys = new Map<string, string>();

  constructor(
    private job: string, rev: number, m: PlayerManifest,
    private show: (m: PlayerManifest, why: "local" | "engine" | "revert") => void,
    private state: (s: QueueState) => void,
    private result: (r: EditResult, ops: EditOp[], before: PlayerManifest) => void,
    private fail: (msg: string, status?: number) => void,
    private hooks: QueueHooks = {},
  ) {
    this.shown = this.confirmed = m;
    this.rev = rev;
    this.hist = [m];
    this.engineUndo = !!m.undo_state?.undo;
    this.engineRedo = !!m.undo_state?.redo;
  }

  /** A manifest that came from elsewhere (version switch, restore, media added): start over from it. */
  reset(rev: number, m: PlayerManifest) {
    this.rev = rev;
    this.shown = this.confirmed = m;
    this.hist = [m];
    this.pos = 0;
    this.q = [];
    this.engineUndo = !!m.undo_state?.undo;
    this.engineRedo = !!m.undo_state?.redo;
    this.emit();
  }

  /** A source added to the catalog (Mídia upload): every state knows it, so a drop of it can be predicted. */
  addSource(src: string, entry: PlayerManifest["sources"][string]) {
    const add = (m: PlayerManifest | null) => (m ? { ...m, sources: { ...m.sources, [src]: entry } } : m);
    this.shown = add(this.shown)!;
    this.confirmed = add(this.confirmed)!;
    this.hist = this.hist.map(add);
  }

  private get idle() { return !this.busy && !this.q.length; }
  /** An edit is with the engine or waiting for it (its answer brings the manifest, also of a forked rev). */
  get inFlight() { return this.busy || this.q.length > 0; }
  /** Steps of this session undo at once; past them only when the queue is idle (the engine has the older states). */
  get canUndo() { return this.pos > 0 || (this.engineUndo && this.idle); }
  get canRedo() { return this.pos < this.hist.length - 1 || (this.engineRedo && this.idle); }

  private emit() {
    this.state({ saving: this.busy || this.q.length > 0, pending: this.q.length + (this.busy ? 1 : 0), undo: this.canUndo,
      redo: this.canRedo, lastMs: this.lastMs, waiting: [this.cur, ...this.q].some((s) => !!s && !!s.user && !s.guessed) });
  }

  /** The engine's id of a layer added here (the id itself when it is not a temporary one or not named yet). */
  real(id: string): string { return this.ids.get(id) ?? id; }
  /** A layer's identity that does not change when the engine names it (React keys, the Prévia's items, the Inspector):
   *  the temporary id it was added under in this session, else its id. Unique: temporary ids never repeat. */
  key(id: string): string { return this.keys.get(id) ?? id; }
  private mapOps(ops: EditOp[]): EditOp[] {
    return ops.map((o) => { const id = idOf(o); return id && this.ids.has(id) ? { ...o, id: this.ids.get(id)! } as EditOp : o; });
  }
  private renameIn(m: PlayerManifest | null, ren: Map<string, string>): PlayerManifest | null {
    if (!m?.layers?.some((x) => ren.has(x.id))) return m;
    return { ...m, layers: m.layers.map((x) => (ren.has(x.id) ? { ...x, id: ren.get(x.id)! } : x)) };
  }

  /** -> false when tlcore says the engine would refuse it (message passed to fail). */
  edit(raw: EditOp[]): boolean {
    const ops = this.mapOps(raw);
    const local = applyAll(this.shown, ops);
    if (isRefused(local)) { this.fail(local.refused); return false; }
    const sig = sigOf(ops);
    const tail = this.q[this.q.length - 1];
    if (sig && local && tail && tail.user && tail.sig === sig && tail.idx === this.pos && this.pos === this.hist.length - 1 && this.pos > 0) {
      // the same control edited again while its first save is still waiting: one engine step, one undo step, last value wins
      tail.ops = ops;
      this.hist[this.pos] = local;
      this.shown = local;
      this.previewing = false;
      this.show(local, "local");
      this.emit();
      return true;
    }
    this.hist = this.hist.slice(0, this.pos + 1);
    this.hist.push(local);
    this.pos = this.hist.length - 1;
    this.engineRedo = false;
    const had = new Set((this.shown.layers || []).map((x) => x.id));
    const temps = (local?.layers || []).filter((x) => x.id.startsWith(TEMP_ID) && !had.has(x.id)).map((x) => x.id);
    const lost = local ? outside(local) - outside(this.shown) : 0;
    if (local) { this.shown = local; this.show(local, "local"); }
    // said at once for a predicted step; the engine's answer confirms it, corrects it or takes it back
    const warn = lost > 0 ? this.hooks.tail?.(lost) : undefined;
    this.previewing = false;
    this.q.push({ ops, idx: this.pos, at: performance.now(), temps, guessed: !!local, user: true, lost: Math.max(0, lost), warn, sig: sig ?? undefined });
    this.kick();
    return true;
  }

  /** A control being dragged: draw the result of `ops` now (the same local guess an edit would show) without touching
   *  the history or the queue; null = the drag ended without an edit: show the state again. Nothing is saved. */
  preview(ops: EditOp[] | null) {
    if (!ops) {
      if (this.previewing) { this.previewing = false; this.hooks.preview?.(this.shown); }
      return;
    }
    const local = applyAll(this.shown, this.mapOps(ops));
    if (!local || isRefused(local)) return;
    this.previewing = true;
    this.hooks.preview?.(local);
  }

  undo() {
    if (this.pos > 0) {
      this.pos -= 1;
      const m = this.hist[this.pos];
      if (m) { this.shown = m; this.show(m, "local"); }
      this.q.push({ ops: [{ op: "undo" }], idx: this.pos, at: performance.now() });
    } else if (this.engineUndo && this.idle) {
      // before this session's first step: the engine knows the state; nothing to show until it answers
      this.hist = [null, ...this.hist];
      this.q.push({ ops: [{ op: "undo" }], idx: 0, at: performance.now() });
    } else return;
    this.kick();
  }

  redo() {
    if (this.pos < this.hist.length - 1) {
      this.pos += 1;
      const m = this.hist[this.pos];
      if (m) { this.shown = m; this.show(m, "local"); }
      this.q.push({ ops: [{ op: "redo" }], idx: this.pos, at: performance.now() });
    } else if (this.engineRedo && this.idle) {
      this.hist.push(null);
      this.pos = this.hist.length - 1;
      this.q.push({ ops: [{ op: "redo" }], idx: this.pos, at: performance.now() });
    } else return;
    this.kick();
  }

  private kick() {
    this.emit();
    if (this.busy) return;
    void this.loop();
  }

  private async loop() {
    this.busy = true;
    while (this.q.length) {
      const st = this.q.shift()!;
      this.cur = st;
      this.emit();
      const before = this.confirmed;
      try {
        const r = await studio.edit(this.job, this.rev, st.ops);
        this.lastMs = Math.round(performance.now() - st.at);
        this.rev = r.rev;
        this.confirmed = r.player;
        this.engineUndo = r.undo;
        this.engineRedo = r.redo;
        if (st.idx != null && st.idx < this.hist.length) this.hist[st.idx] = r.player;
        const gone = outside(r.player) - outside(before);
        if (st.user && !st.guessed && gone > 0) this.hooks.tail?.(gone);
        else if (st.user && st.guessed && Math.max(0, gone) !== st.lost) { // the guess was wrong: the engine's count is said
          if (st.warn !== undefined) this.hooks.untail?.(st.warn);
          if (gone > 0) this.hooks.tail?.(gone);
        }
        if (st.temps?.length) { // the engine named the new layers: from now on every place that holds a temp id uses its id
          const old = new Set((before.layers || []).map((x) => x.id));
          const named = (r.player.layers || []).filter((x) => !old.has(x.id)).map((x) => x.id);
          const ren = new Map(st.temps.map((t, i) => [t, named[i]] as const).filter(([, n]) => n));
          if (ren.size) {
            ren.forEach((v, k) => { this.ids.set(k, v); this.keys.set(v, this.keys.get(k) ?? k); });
            this.q.forEach((s) => { s.ops = this.mapOps(s.ops); });
            this.hist = this.hist.map((m) => this.renameIn(m, ren));
            const sh = this.renameIn(this.shown, ren)!;
            this.hooks.renamed?.(ren);
            if (sh !== this.shown) { this.shown = sh; if (this.q.length) this.show(sh, "local"); }
          }
        }
        if (!this.q.length) { // settled: the engine's manifest is what shows (same picture, exact numbers)
          const cur = st.idx === this.pos ? r.player : this.hist[this.pos] ?? r.player;
          this.shown = cur;
          if (!this.previewing) this.show(cur, "engine"); // not over a control that is being dragged right now
        }
        this.result(r, st.ops, before);
      } catch (e) {
        const err = e as Error & { status?: number };
        // refused: back to what the engine has, drop what was queued on top of it; their warnings no longer hold
        [st, ...this.q].forEach((x) => { if (x.warn !== undefined) this.hooks.untail?.(x.warn); });
        this.q = [];
        this.hist = [this.confirmed];
        this.pos = 0;
        this.shown = this.confirmed;
        this.show(this.confirmed, "revert");
        this.fail(err.message, err.status);
      }
    }
    this.busy = false;
    this.cur = null;
    this.emit();
  }
}
