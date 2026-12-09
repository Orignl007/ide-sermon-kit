/**
 * The kit's local "engine": VidEditor's Studio talks to /studio/... (FAROL + reel-engine). In the kit there is no FAROL:
 * every call is answered here, in the browser, from the clip's edit.json (work/clips/<slug>/), and edits are applied by
 * VidEditor's own timeline core (tlcore.applyAll) on the player manifest, then written back as edit.json for the
 * Remotion render. Learning (tools/learn.py) still runs on Renderizar: it diffs edit.auto.json against this edit.json.
 */
import type { AudioItem, CaptionChunk, EditOp, JobDetail, LearnList, MusicBlock, PlayerFx, PlayerLayer, PlayerManifest, PlayerShot } from "../studio/api";
import { applyAll } from "../studio/review/tlcore";

const W = 1080, H = 1920, FPS = 30;
const r3 = (x: number) => Math.round(x * 1000) / 1000;
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** A word of the clip with its source seconds (src.mp4), so it follows the speech through any trim. */
export type KWord = { w: string; ss: number; se: number; role: string; g: number; slot: number };
/** What the kit keeps on the manifest beside VidEditor's own fields. */
export type KitSide = { words: KWord[]; hidden: number[]; base: Json; look: Json; durs: Record<string, number>; srcDur: number };
type KM = PlayerManifest & { kit: KitSide };
/** Anchored blocks keep where they sit in the speech: _ss = source second of t0, _t = the t0 that _ss was taken at. */
type Anch = { _ss?: number; _t?: number };

// ---------- time through the shots ----------
function srcOf(shots: PlayerShot[], t: number): number {
  let best = shots[0];
  for (const s of shots) { if (t >= s.t0 - 1e-6 && t < s.t1 - 1e-6) { best = s; break; } if (s.t0 <= t) best = s; }
  return (best?.in ?? 0) + (t - (best?.t0 ?? 0));
}
function clipOf(shots: PlayerShot[], ss: number): number | null {
  for (const s of shots) if (ss >= (s.in ?? 0) - 1e-6 && ss < (s.out ?? 0) - 1e-6) return s.t0 + (ss - (s.in ?? 0));
  return null;
}
const shotSig = (m: PlayerManifest) => m.shots.map((s) => `${r3(s.t0)}:${r3(s.t1)}:${r3(s.in ?? 0)}`).join("|");

// ---------- edit.json -> manifest ----------
function capStyle(look: Json) {
  const b = look?.captions?.body || {};
  return {
    family: b.font || "Inter Tight", weight: b.weight || 700, em: (b.size || 80) / 2, line_height: 1.1, spacing: 0, fill: b.color || "#FFFFFF",
    stroke: { color: "#000000", width_px: 0 }, shadow: 0, x: W / 2, y: H * 0.55, max_width: W * 0.84,
  };
}

export function fromKit(e: Json, durs: Record<string, number>, srcDur: number): KM {
  const D = e.duration as number;
  const segs: Json[] = e.segments || [];
  const kshots: Json[] = e.shots || [];
  const segEnd = (g: Json) => g.at + (g.src_out - g.src_in);
  const cuts = [0, D, ...segs.flatMap((g) => [g.at, segEnd(g)]), ...kshots.flatMap((s) => [s.s, s.e])]
    .filter((x) => x >= 0 && x <= D).sort((a, b) => a - b);
  const pts: number[] = [];
  for (const x of cuts) if (!pts.length || x - pts[pts.length - 1] > 0.02) pts.push(x);
  const camX = (t: number) => { const c: Json[] = e.camera || []; let x = 0.5; for (const p of c) { if (p.t > t) break; x = p.x; } return x; };
  const fy = e.source?.face_y ?? 0.33;
  const shots: PlayerShot[] = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1], mid = (a + b) / 2;
    const g = segs.find((x) => mid >= x.at && mid < segEnd(x));
    if (!g) continue;
    const sh = kshots.find((x) => mid >= x.s && mid < x.e) || { scale: 1, track: false };
    const inn = g.src_in + (a - g.at);
    const s: PlayerShot = { t0: r3(a), t1: r3(b), src: "src", kind: "clip", audio: "normal", keys: [], in: r3(inn), out: r3(inn + (b - a)), cx: camX(mid) };
    if (sh.scale > 1.01) s.zoom = { z: sh.scale, o: [W / 2, Math.round(H * fy)] };
    shots.push(s);
  }
  const words: KWord[] = (e.words || []).map((w: Json) => {
    const ss = srcOf(shots, w.s);
    return { w: w.w, ss: r3(ss), se: r3(ss + (w.e - w.s)), role: w.role, g: w.g, slot: w.slot };
  });
  const layers: (PlayerLayer & Anch)[] = (e.cards || []).map((c: Json, i: number) => ({
    id: `card${i + 1}`, kind: "text", t0: c.s, t1: c.e, z: 300, text: c.text, kit: { style: c.style || "black" },
    cap: { ...capStyle(e.look), chunks: [] }, _ss: r3(srcOf(shots, c.s)), _t: c.s,
  }) as unknown as PlayerLayer & Anch);
  const fx: (PlayerFx & Anch & Json)[] = [];
  (e.fx || []).forEach((f: Json, i: number) => {
    if (f.kind === "bw") {
      const radio = (e.radio || []).some((r: Json) => Math.abs(r.s - f.s) < 0.3 && Math.abs(r.e - f.e) < 0.3);
      fx.push({ id: `bw${i}`, type: "bw" as never, t0: f.s, t1: f.e, row: 0, amount: 1, name: radio ? "P&B + rádio" : "P&B", radio, _ss: r3(srcOf(shots, f.s)), _t: f.s });
    } else if (f.kind === "flash") {
      const t0 = Math.max(0, f.s - 2 / FPS);
      fx.push({ id: `fl${i}`, type: "flash" as never, t0: r3(t0), t1: r3(t0 + 0.3), row: 1, amount: 1, name: "Flash", frames: f.frames || 7, color: f.color || "#ffffff", _ss: r3(srcOf(shots, t0)), _t: r3(t0) });
    }
  });
  (e.radio || []).forEach((r: Json, i: number) => { // a radio range with no B&W of its own
    if (!fx.some((f) => f.radio && Math.abs(f.t0 - r.s) < 0.3)) fx.push({ id: `rd${i}`, type: "radio" as never, t0: r.s, t1: r.e, row: 2, amount: 1, name: "Rádio", radio: true, _ss: r3(srcOf(shots, r.s)), _t: r.s });
  });
  const music: (MusicBlock & Anch)[] = [];
  const blocks: Json[] = e.blocks || [];
  if (blocks.length) {
    blocks.forEach((b) => music.push(blockOut(b, shots, durs)));
  } else {
    const mu = e.music;
    if (mu?.file) {
      const kf: [number, number][] = mu.swell_db ? [[r3(mu.offset + mu.swell_at), 0], [r3(mu.offset + Math.min(D, mu.swell_at + 2)), mu.swell_db]] : [];
      music.push({ file: mu.file, t0: 0, t1: D, src_in: mu.offset || 0, fade_in: mu.fade_in, fade_out: mu.fade_out, keys: [], asset: `music/${mu.sound || "music"}`,
        lane: 0, kind: "music", base: mu.gain_db, dur: durs[mu.file] || 600, title: titleOf(mu.file), kf, duck_cards_db: mu.duck_cards_db } as MusicBlock);
    }
    (e.sfx || []).forEach((x: Json) => {
      if (!x.file) return;
      const d = durs[x.file] || 2;
      music.push({ file: x.file, t0: r3(Math.max(0, x.t)), t1: r3(Math.min(D, Math.max(0, x.t) + d)), src_in: 0, fade_in: 0, fade_out: 0, keys: [],
        asset: `sfx/${x.sound}`, kind: "sfx", base: x.gain_db, dur: d, title: x.sound, sound: x.sound, _ss: r3(srcOf(shots, x.t)), _t: r3(Math.max(0, x.t)) } as unknown as MusicBlock & Anch);
    });
  }
  packLanes(music);
  const m: KM = {
    v: 2, job: e.slug || "", rev: 1, duration: D, fps: FPS, canvas: { w: W, h: H, fps: FPS }, target_s: null, recipient: null,
    master_db: 0, limit_db: -1.5, edge_fade: 0.02,
    sources: { src: { kind: "clip", proxy: "src.mp4", thumb: null, name: e.title || "Pregação", has_audio: true, w: e.source?.w, h: e.source?.h, dur: srcDur } },
    shots, vo: [], bites: [], music, transitions: [], overlays: [], groups: [],
    audio: { env: [], def: { fade_in: 0.8, fade_out: 1.5, sfx_fade: 0.02 }, duck: { on: false, db: -6, attack: 0.12, release: 0.3, def: { db: -6, attack: 0.12, release: 0.3 } }, max_lanes: 4 },
    captions: { ...capStyle(e.look), mode: "house", chunks: [] }, body: D, look: null, credits: [], layers, fx, tracks: {}, z: { graphics: 100, captions: 200 },
    text_fonts: [], text_warnings: [], free_len: true, cuts: "manual",
    kit: { words, hidden: [], base: e, look: e.look, durs, srcDur },
  } as unknown as KM;
  m.captions.chunks = chunksOf(m);
  return m;
}
const titleOf = (f: string) => f.split("/").pop()!.replace(/\.[a-z0-9]+$/i, "").replace(/__ES.*$/, "").replace(/[_-]+/g, " ");
function blockOut(b: Json, shots: PlayerShot[], durs: Record<string, number>): MusicBlock & Anch {
  const out = { file: b.file, t0: b.t0, t1: b.t1, src_in: b.src_in || 0, fade_in: b.fade_in || 0, fade_out: b.fade_out || 0, keys: [],
    asset: b.asset || `${b.kind}/${b.sound || "som"}`, kind: b.kind, base: b.gain_db, dur: durs[b.file] || b.dur || (b.t1 - b.t0), title: b.title || b.sound || titleOf(b.file),
    kf: b.kf || [], hidden: b.hidden, lane: b.lane, sound: b.sound, duck_cards_db: b.duck_cards_db } as unknown as MusicBlock & Anch;
  if (b.kind === "sfx") { out._ss = r3(srcOf(shots, b.t0)); out._t = b.t0; }
  return out;
}
function packLanes(B: MusicBlock[]) {
  const used: [number, number][][] = [[], [], [], []];
  for (const b of [...B].sort((x, y) => (x.kind === "music" ? -1 : 0) - (y.kind === "music" ? -1 : 0) || x.t0 - y.t0)) {
    if (typeof b.lane === "number") { used[b.lane]?.push([b.t0, b.t1]); continue; }
    const lane = [0, 1, 2, 3].find((l) => (b.kind === "music" ? true : l > 0) && !used[l].some(([a, c]) => a < b.t1 - 1e-6 && b.t0 < c - 1e-6)) ?? 3;
    b.lane = lane; used[lane].push([b.t0, b.t1]);
  }
}

/** The caption chunks from the words: one chunk per phrase (g), words shown only where the speech still plays. */
function chunksOf(m: KM): CaptionChunk[] {
  const out: CaptionChunk[] = [];
  const byG = new Map<number, { w: KWord; s: number; e: number }[]>();
  for (const w of m.kit.words) {
    const s = clipOf(m.shots, (w.ss + w.se) / 2 - (w.se - w.ss) / 2 + 0.001);
    if (s == null) continue;
    if (!byG.has(w.g)) byG.set(w.g, []);
    byG.get(w.g)!.push({ w, s: r3(s), e: r3(s + (w.se - w.ss)) });
  }
  const gs = [...byG.keys()].sort((a, b) => byG.get(a)![0].s - byG.get(b)![0].s);
  gs.forEach((g, i) => {
    const ws = byG.get(g)!;
    const next = gs[i + 1] != null ? byG.get(gs[i + 1])![0].s : m.duration;
    const t0 = ws[0].s, t1 = r3(Math.min(next, ws[ws.length - 1].e + 0.45, m.duration));
    const text = ws.map((x) => x.w.w).join(" ");
    const hot = ws.findIndex((x) => x.w.role === "hot");
    if (m.kit.hidden.includes(g) || t1 <= t0) return;
    out.push({ t0, t1, lines: [text], scale: 1, emph: hot >= 0 ? hot : null, key: `g${g}`, wt: text, y: Math.round((ws[0].w.slot || 0.55) * H), x: W / 2, align: "center" } as CaptionChunk);
  });
  return out;
}

// ---------- after every edit ----------
/** Blocks anchored to the speech move with it when a cut changes; a block moved by hand takes its new place as anchor.
 *  Typed caption text goes back to the words, then the chunks are drawn again from the words. */
export function normalize(prev: KM, next: KM): KM {
  const n = { ...next, kit: { ...prev.kit, ...(next.kit || {}), words: [...(next.kit?.words || prev.kit.words)] } } as KM;
  // typed caption text (set_caption_text) and hidden captions
  const was = new Map(prev.captions.chunks.map((c) => [c.key, c]));
  const now = new Map(n.captions.chunks.map((c) => [c.key, c]));
  const hidden = new Set(n.kit.hidden);
  for (const [key, c] of now) {
    const old = was.get(key);
    if (!old || !key) continue;
    const typed = (c.wt ?? c.lines.join(" ")).trim(), had = (old.wt ?? old.lines.join(" ")).trim();
    if (typed === had) continue;
    const g = Number(key.slice(1));
    const ws = n.kit.words.filter((w) => w.g === g);
    const nw = typed.split(/\s+/).filter(Boolean);
    if (!ws.length) continue;
    if (nw.length === ws.length) nw.forEach((t, i) => { ws[i] = { ...ws[i], w: t }; });
    else { // spread the new words over the phrase's speech
      const a = ws[0].ss, b = ws[ws.length - 1].se, d = (b - a) / Math.max(1, nw.length);
      const hot = ws.find((w) => w.role === "hot");
      ws.splice(0, ws.length, ...nw.map((t, i) => ({ w: t, ss: r3(a + i * d), se: r3(a + (i + 1) * d), role: hot && i === nw.length - 1 ? "hot" : "body", g, slot: ws[0].slot })));
    }
    n.kit.words = [...n.kit.words.filter((w) => w.g !== g), ...ws].sort((x, y) => x.ss - y.ss);
  }
  for (const [key] of was) if (key && !now.has(key)) { // gone: hidden by hand, unless its speech was cut
    const g = Number(key.slice(1));
    if (n.kit.words.some((w) => w.g === g && clipOf(n.shots, w.ss + 0.001) != null)) hidden.add(g);
  }
  n.kit.hidden = [...hidden];
  const moved = shotSig(prev) !== shotSig(n);
  const fix = <T extends { t0: number; t1: number } & Anch>(x: T): T => {
    if (x._ss == null) return x;
    if (x._t == null || Math.abs(x.t0 - x._t) > 1e-3) return { ...x, _ss: r3(srcOf(n.shots, x.t0)), _t: x.t0 };
    if (!moved) return x;
    const nt = clipOf(n.shots, x._ss);
    if (nt == null) return x;
    const d = nt - x.t0;
    return { ...x, t0: r3(x.t0 + d), t1: r3(x.t1 + d), _t: r3(nt) };
  };
  n.layers = (n.layers || []).map((l) => fix(l as PlayerLayer & Anch));
  n.fx = (n.fx || []).map((f) => fix(f as PlayerFx & Anch));
  n.music = n.music.map((b) => (b.kind === "sfx" ? fix(b as MusicBlock & Anch) : b));
  n.captions = { ...n.captions, chunks: chunksOf(n) };
  return n;
}

// ---------- manifest -> edit.json ----------
export function toKit(m: KM): Json {
  const base = m.kit.base;
  const segs: Json[] = [];
  const shots: Json[] = [];
  for (const s of m.shots) {
    const last = segs[segs.length - 1];
    // VidEditor's timeline snaps a touched shot to whole frames: a 1-frame step is still the same continuous take
    if (last && Math.abs((s.in ?? 0) - last.src_out) < 0.05 && Math.abs(s.t0 - (last.at + last.src_out - last.src_in)) < 0.05) last.src_out = r3(s.out ?? 0);
    else segs.push({ src_in: r3(s.in ?? 0), src_out: r3(s.out ?? 0), at: r3(s.t0) });
    const z = s.zoom?.z ?? 1;
    const prev = shots[shots.length - 1];
    if (prev && Math.abs(prev.scale - z) < 1e-3 && Math.abs(prev.e - s.t0) < 0.02 && z <= 1.01) prev.e = r3(s.t1);
    else shots.push({ s: r3(s.t0), e: r3(s.t1), scale: z, track: z > 1.05 });
  }
  const words: Json[] = [];
  for (const c of m.captions.chunks) {
    const g = Number(String(c.key).slice(1));
    for (const w of m.kit.words.filter((x) => x.g === g)) {
      const s = clipOf(m.shots, w.ss + 0.001);
      if (s != null) words.push({ w: w.w, s: r3(s), e: r3(s + (w.se - w.ss)), role: w.role, g, slot: w.slot });
    }
  }
  words.sort((a, b) => a.s - b.s);
  const cards = (m.layers || []).filter((l) => l.kind === "text" && !l.hidden && !m.tracks?.text?.hidden)
    .map((l) => ({ s: r3(l.t0), e: r3(l.t1), text: (l as Json).text, style: (l as Json).kit?.style || "black" }));
  const fxs: Json[] = [], radio: Json[] = [];
  for (const f of (m.fx || []) as Json[]) {
    if (f.hidden || m.tracks?.fx?.hidden) continue;
    if (f.type === "bw") fxs.push({ kind: "bw", s: r3(f.t0), e: r3(f.t1) });
    if (f.type === "flash") fxs.push({ kind: "flash", s: r3(f.t0 + 2 / FPS), frames: f.frames || 7, color: f.color || "#ffffff" });
    if (f.radio) radio.push({ s: r3(f.t0), e: r3(f.t1) });
  }
  const muted = !!m.tracks?.music?.muted || !!m.tracks?.music?.hidden;
  const blocks = m.music.filter((b) => b.file && b.t0 < m.duration - 0.05).map((b) => ({ ...b, t1: Math.min(b.t1, m.duration) } as MusicBlock)).map((b) => {
    const x = b as Json;
    return { kind: b.kind === "music" ? "music" : "sfx", file: b.file, t0: r3(b.t0), t1: r3(b.t1), src_in: r3(b.src_in || 0),
      gain_db: (b.base ?? 0) + (b.own?.db ?? 0), fade_in: b.own?.fade_in ?? b.fade_in ?? 0, fade_out: b.own?.fade_out ?? b.fade_out ?? 0,
      kf: b.kf || [], hidden: !!b.hidden || muted, lane: b.lane, asset: b.asset, sound: x.sound || (b.asset || "").split("/").pop(), title: b.title,
      duck_cards_db: b.kind === "music" ? (x.duck_cards_db ?? base.music?.duck_cards_db ?? -6) : undefined };
  });
  // the older fields too: tools/learn.py reads music + sfx
  const mus = blocks.find((b) => b.kind === "music" && !b.hidden);
  const music = mus ? { ...(base.music || {}), sound: mus.sound, file: mus.file, gain_db: mus.gain_db, fade_in: mus.fade_in, fade_out: mus.fade_out, offset: mus.src_in, pick: mus.asset } : null;
  const sfx = blocks.filter((b) => b.kind === "sfx" && !b.hidden).map((b) => ({ t: b.t0, sound: b.sound, gain_db: b.gain_db, file: b.file }));
  const out = { ...base, duration: r3(m.duration), segments: segs, shots, words, cards, fx: fxs, radio, sfx, music, blocks,
    voice_live: { full: "voice_full.wav", radio: "voice_radio.wav" }, studio: { hidden: m.kit.hidden, tracks: m.tracks || {} } };
  delete (out as Json).look;
  return out;
}

// ---------- the job state ----------
type St = { slug: string; m: KM; hist: KM[]; pos: number; props: Json; saveT: number };
const S = new Map<string, St>();
async function json(url: string, init?: RequestInit) {
  const r = await fetch(url, init);
  if (!r.ok) throw new Error(`${r.status}`);
  return r.json();
}
const loading = new Map<string, Promise<St>>();
/** One state per clip: the editor asks for it from several places at once on load, and they must all share it. */
function ensure(slug: string): Promise<St> {
  const had = S.get(slug);
  if (had) return Promise.resolve(had);
  if (!loading.has(slug)) loading.set(slug, load(slug).finally(() => loading.delete(slug)));
  return loading.get(slug)!;
}
async function load(slug: string): Promise<St> {
  const p = await json(`/api/studio/clip?c=${encodeURIComponent(slug)}`);
  const m = fromKit({ ...p.props, slug }, p.durs || {}, p.src_dur || 0);
  if (p.props?.studio?.hidden?.length) { m.kit.hidden = p.props.studio.hidden; m.captions.chunks = chunksOf(m); }
  if (p.props?.studio?.tracks) m.tracks = p.props.studio.tracks;
  m.kit.look = p.props.look;
  const st: St = { slug, m, hist: [m], pos: 0, props: p, saveT: 0 };
  S.set(slug, st);
  return st;
}
export function kitState(slug: string) { return S.get(slug); }
/** What the Remotion player plays for a manifest (the render gets the same, from edit.json + the look). */
export function kitProps(m: PlayerManifest): Json {
  const km = m as KM;
  const e = toKit(km);
  const slug = km.kit?.base?.slug || km.job;
  const url = (f: string) => (!f ? f : f.startsWith("lib/") ? `/libfile?id=${encodeURIComponent(f.slice(4))}` : `/clipfile?c=${encodeURIComponent(slug)}&f=${encodeURIComponent(f)}`);
  const look = JSON.parse(JSON.stringify(km.kit?.look || {}));
  (look.fonts || []).forEach((f: Json) => { f.file = url(f.file); });
  return { ...e, look, source: { ...e.source, file: url(e.source?.file || "src.mp4") },
    voice_live: { full: url("voice_full.wav"), radio: url("voice_radio.wav") },
    blocks: (e.blocks as Json[]).map((b) => ({ ...b, file: url(b.file) })), sfx: [], music: null, voice: undefined };
}
function save(st: St) {
  window.clearTimeout(st.saveT);
  st.saveT = window.setTimeout(() => {
    void fetch(`/api/clip/save?c=${encodeURIComponent(st.slug)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(toKit(st.m)) });
  }, 400);
}

const ok = (o: Json, status = 200) => new Response(JSON.stringify({ ok: status < 400, ...o }), { status, headers: { "Content-Type": "application/json" } });
const bad = (error: string, status = 400) => ok({ error }, status);

function detail(st: St): JobDetail {
  const now = new Date().toISOString();
  return {
    job: { id: st.slug, state: "review", stage: null, rev: 1, created_at: now, updated_at: now, cost_usd: null, error: null, waiting: null, stages: [],
      approved_rev: null, source: { path: "", name: st.m.sources.src.name || st.slug }, stop_after: null, outputs: null } as never,
    catalog: { source: "", items: [{ id: "src", kind: "clip", file: "src.mp4", orig_name: st.m.sources.src.name || "Pregação", dur: st.m.kit.srcDur, w: st.m.sources.src.w ?? 0, h: st.m.sources.src.h ?? 0, has_audio: true }] },
    notes: [], log: [],
  } as JobDetail;
}

function edit(st: St, ops: EditOp[]) {
  const undo = ops.length === 1 && ops[0].op === "undo", redo = ops.length === 1 && ops[0].op === "redo";
  if (undo || redo) {
    const to = st.pos + (undo ? -1 : 1);
    if (to < 0 || to >= st.hist.length) return bad("Nada para desfazer.", 409);
    st.pos = to; st.m = st.hist[to];
  } else {
    const pre = kitOps(st.m, ops);
    if ("refused" in pre) return bad(pre.refused, 422);
    const r = pre.ops.length ? applyAll(pre.m, pre.ops) : pre.m;
    if (!r || "refused" in r) return bad(r && "refused" in r ? r.refused : "Isto ainda não funciona no kit.", 422);
    const next = normalize(st.m, fill(r as KM, st));
    st.hist = [...st.hist.slice(0, st.pos + 1), next];
    st.pos = st.hist.length - 1;
    st.m = next;
  }
  save(st);
  return ok({ rev: 1, forked: false, undo: st.pos > 0, redo: st.pos < st.hist.length - 1, notes: [], warnings: {}, player: st.m });
}
/** The ops VidEditor's engine answers itself (not the browser's timeline core): done here for the kit. */
function kitOps(m: KM, ops: EditOp[]): { m: KM; ops: EditOp[] } | { refused: string } {
  let cur = m;
  const rest: EditOp[] = [];
  for (const op of ops) {
    if (op.op === "set_zoom") { // plano fechado (face-tracked punch-in) or aberto
      const shots = cur.shots.map((s, i) => (i !== op.k ? s : op.z > 1.01 ? { ...s, zoom: { z: Math.round(op.z * 100) / 100, o: s.zoom?.o ?? [W / 2, Math.round(H * (cur.kit.base.source?.face_y ?? 0.33))] as [number, number] } } : (({ zoom: _z, ...x }) => x)(s)));
      cur = { ...cur, shots: shots as PlayerShot[] };
    } else if (op.op === "set_music") { // the song of the video (or of block k), from the library
      const it = op.asset ? libItems.find((x) => x.id === op.asset) : null;
      if (op.asset && !it) return { refused: "Não achei esse som na biblioteca." };
      const file = it ? it.file! : "";
      let music = cur.music;
      if (!op.asset) music = music.filter((b) => b.kind !== "music");
      else if (op.k != null && music[op.k]) music = music.map((b, i) => (i === op.k ? { ...b, asset: it!.id, file, title: it!.title, dur: it!.duration_s ?? b.dur, src_in: 0 } : b));
      else {
        const bed = music.findIndex((b) => b.kind === "music");
        const nb = { file, t0: 0, t1: cur.duration, src_in: 0, fade_in: 0.8, fade_out: 1.5, keys: [], asset: it!.id, lane: 0, kind: "music", base: -24, dur: it!.duration_s ?? 600, title: it!.title } as MusicBlock;
        music = bed >= 0 ? music.map((b, i) => (i === bed ? { ...b, asset: nb.asset, file, title: nb.title, dur: nb.dur, src_in: 0 } : b)) : [...music, nb];
      }
      cur = { ...cur, music };
    } else rest.push(op);
  }
  return { m: cur, ops: rest };
}

/** A block added from the library has no file yet (the engine would fill it): the kit's library file. */
function fill(m: KM, st: St): KM {
  m.music = m.music.map((b) => {
    if (b.file || !b.asset) return b;
    const id = b.asset.split("/").pop()!;
    const it = libItems.find((x) => x.id.endsWith(id));
    return { ...b, file: `lib/${id}`, title: it?.title || b.title, base: b.base ?? (b.kind === "music" ? -24 : -12), sound: it?.title, ...(b.kind === "sfx" ? { _ss: r3(srcOf(m.shots, b.t0)), _t: b.t0 } : {}) } as MusicBlock;
  });
  void st;
  return m;
}
let libItems: AudioItem[] = [];

/** The kit's answer to one VidEditor Studio call. */
export async function kitFetch(url: string, opts?: RequestInit): Promise<Response> {
  const [path, qs] = url.split("?");
  const q = new URLSearchParams(qs || "");
  const body = opts?.body && typeof opts.body === "string" ? JSON.parse(opts.body) : {};
  let m: RegExpMatchArray | null;
  try {
    if ((m = path.match(/^\/studio\/media\/([^/]+)\/(.+)$/))) {
      const slug = decodeURIComponent(m[1]), rel = m[2].split("/").map(decodeURIComponent).join("/");
      if (/^rev\/\d+\/player\.json$/.test(rel)) return new Response(JSON.stringify((await ensure(slug)).m), { headers: { "Content-Type": "application/json" } });
      if (/^rev\/\d+\/(thumb\.(jpg|json)|capa\/)/.test(rel)) return new Response("", { status: 404 }); // VidEditor's cover / filmstrip cache: the kit has none
      if (rel.startsWith("lib/")) return fetch(`/libfile?id=${encodeURIComponent(rel.slice(4))}`);
      return fetch(`/clipfile?c=${encodeURIComponent(slug)}&f=${encodeURIComponent(rel)}`);
    }
    if (path === "/studio/learn") {
      if (opts?.method === "POST") return ok({ pref: (await json("/api/learn/set", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).pref });
      const l = await json("/api/learn");
      return ok({ updated: null, signals: l.signals || 0, reels: l.clips || 0, rules: { min_count: 2, min_reels: 2 }, prefs: l.prefs || [], applied: [] } as LearnList);
    }
    if ((m = path.match(/^\/studio\/jobs\/([^/]+)(\/.*)?$/))) {
      const slug = decodeURIComponent(m[1]), sub = m[2] || "";
      const st = await ensure(slug);
      switch (sub) {
        case "": return ok(detail(st) as unknown as Json);
        case "/events": return new Response(new ReadableStream({ start() { /* the kit never pushes job events */ } }));
        case "/player": return ok({ ready: true, rev: 1, player: "rev/001/player.json" });
        case "/edit": return edit(st, body.ops || []);
        case "/lock": return ok({ mine: true, holder: null, ttl: 9999, can_edit: true });
        case "/lock/release": return ok({});
        case "/warm": return ok({ warm: true });
        case "/luts": return ok({ luts: [] });
        case "/elements": return ok({ elements: [] });
        case "/checks": return ok({ rev: 1, checks: [] });
        case "/music": return ok({ music: [], current: null });
        case "/revs": return ok({ rev: 1, revs: [{ rev: 1, origin: "edit", from_rev: null, label: "Este corte", at: null, current: true, approved: false, preview: false, final: false, edits: st.pos, editable: true }] });
        case "/audio": {
          const r = await json(`/api/audio?c=${encodeURIComponent(slug)}`);
          libItems = r.items || [];
          const used = st.m.music.map((b) => b.asset).filter(Boolean);
          return ok({ items: libItems, used });
        }
        case "/audio/fav": return ok(await json("/api/audio/fav", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
        case "/action": {
          if (body.action === "approve") { await json(`/api/clip/render?c=${encodeURIComponent(slug)}`, { method: "POST", body: "{}" }); return ok({ job: detail(st).job }); }
          return bad("Isto não existe no kit.");
        }
        default: return bad("Isto não existe no kit.", 404);
      }
    }
    if (path === "/studio/jobs") return ok({ jobs: [] });
    void q;
    return bad("Isto não existe no kit.", 404);
  } catch (e) {
    console.error("kit engine", url, e);
    return bad(`Erro do kit: ${(e as Error).message}`, 500);
  }
}
(globalThis as unknown as { __kit: unknown }).__kit = { S, toKit }; // debugging handle (devtools)
