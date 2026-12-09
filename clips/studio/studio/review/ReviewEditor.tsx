/**
 * Studio editor, refino layout (planning/design-drafts/refino-draft, approved). Player on the left at full height.
 * Revisar (default): teleprompter Roteiro, Sugestões (notes with a scope), automatic checks, the post as an
 *   Instagram caption; "Gerar vN+1" (action reject) carries the suggestions and the rewritten lines to the engine.
 * Editar: a reduced library + inspector + Vídeo / Narração / Música. Avançado: CapCut packing, one library with icon
 *   tabs, one inspector for the selected clip, six tracks with eye / lock / mute.
 * Every edit shows at once in the live player and goes to the engine (`/edit`; the first one forks a hand-made rev).
 * Versions: menu with Restaurar (a new rev, nothing overwritten). Learning: GET /studio/learn (real prefs only).
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  mediaBlob, mediaJson, studio, useJobStream,
  type CapaResult, type Check, type EditOp, type EditResult, type FacesFile, type Job, type JobDetail, type LearnList, type LutItem, type Note,
  type PlayerManifest, type RevInfo,
} from "../api";
import { STATE, stageLabel } from "../theme";
import { Icon } from "../ui";
import { copyOf, duplicateOps, pasteOps, type Clip } from "./clipboard";
import { clock, fmt, type Sel } from "./controls";
import ContextMenu from "./ContextMenu";
import Inspector, { tabsFor } from "./Inspector";
import { useEditLock } from "./useEditLock";
import { isDemo, DEMO_NOTE } from "../../lib/demo";
import LibraryPanel, { type CapaState } from "./LibraryPanel";
import { UploadTray, UPTRAY_CSS, uploads } from "./uploadTray";
import CapaEditor from "./CapaEditor";
import { EdlPlayer } from "./player";
import { cutAtPlayhead } from "./tlcore";
import { menuFor } from "./menus";
import PlayerOverlay, { canvasOp } from "./PlayerOverlay"; // canvasOp: a Prévia gesture -> the EditOp that stores it
import ReplacePicker from "./ReplacePicker";
import Revisar from "./Revisar";
import Shortcuts from "./Shortcuts";
import Splitters, { layoutVars, useLayout } from "./Splitters";
import { STUDIO_CSS } from "./studioCss";
import Timeline, { colRemoveOps, selSfx, type FileUp, type Mode } from "./Timeline";
import { magnetOn, setMagnetJob } from "./magnet";
import { EditQueue, type QueueState } from "./editQueue";
import { ensureCube, setCubeWanted } from "./liveGrade";
import { FPS, isTextField, tcParts, typing, type MenuHit, type OnMenu } from "./util";
import { TEMP_ID } from "./tlcore";
import { home as homeApi } from "../home/homeApi";
import { ASPECT, ASPECT_LABEL, ASPECTS, setFrame, type Aspect } from "./frame";

const BUSY = new Set(["queued", "running"]);
const revDir = (rev: number) => `rev/${String(rev).padStart(3, "0")}`;
type Toast = { id: number; text: string; tone: "ok" | "bad" | "info" };
type LearnPop =
  | { kind: "gen"; rev: number; labels: string[]; notes: { text: string; applied: string[] }[]; suggestions: LearnList["suggestions"] }
  | { kind: "approved"; msg: string; prefs: LearnList["prefs"]; min: number };

export default function ReviewEditor({ id, onBack }: { id: string; onBack: () => void }) {
  const [d, setD] = useState<JobDetail | null>(null);
  const [err, setErr] = useState("");
  const [homeName, setHomeName] = useState(""); // display name set by "Renomear" on the home page (header only)
  useEffect(() => { homeApi.name(id).then(setHomeName).catch(() => undefined); }, [id]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [viewRev, setViewRev] = useState<number | null>(null);
  const [man, setMan] = useState<PlayerManifest | null>(null);
  const [loading, setLoading] = useState<{ msg: string; done?: number; total?: number } | null>({ msg: "Carregando…" });
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [mode, setMode] = useState<Mode>("adv"); // one full editor (AQTS 2026-11-12: "fewer tabs, more direct")
  const [sel, setSel] = useState<Sel>(null);
  const [insTab, setInsTab] = useState("video");
  const [lib, setLib] = useState("audio");
  const [epoch, setEpoch] = useState(0);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [verOpen, setVerOpen] = useState(false);
  const [aspAt, setAspAt] = useState<{ x: number; y: number } | null>(null); // the Proporção menu, open at this point
  const [showAppr, setShowAppr] = useState(false);
  const [genAsk, setGenAsk] = useState(false);
  const [gen, setGen] = useState<{ from: number } | null>(null);
  const [lpop, setLpop] = useState<LearnPop | null>(null);
  const [drawer, setDrawer] = useState(false);
  const [faces, setFaces] = useState<FacesFile | null>(null);
  const [showFaces, setShowFaces] = useState(false);
  const [safe, setSafe] = useState(false);
  const [drawing, setDrawing] = useState<number | null>(null);
  const [composeKey, setComposeKey] = useState(0);
  const [luts, setLuts] = useState<LutItem[]>([]);
  const [pick, setPick] = useState<{ k: number; r: DOMRect; ov?: string } | null>(null);
  const [stageEl, setStageEl] = useState<HTMLDivElement | null>(null);
  const [workEl, setWorkEl] = useState<HTMLElement | null>(null);
  const [lay, setLay] = useLayout();
  const playerRef = useRef<EdlPlayer | null>(null);
  const tlTime = useRef<((t: number) => void) | null>(null);
  const multiRef = useRef<number[]>([]);
  const multiLRef = useRef<string[]>([]); // Ctrl+click on text / element layers: the ids (Delete, Ctrl+C / X / V / D act on all)
  const [multiN, setMultiN] = useState(0); // how many scenes are multi-selected (the ref alone does not re-render the Inspector)
  const [selKeys, setSelKeys] = useState<string[]>([]); // everything selected, every kind (Timeline onKeys): MultiPanel
  const getPlayer = useCallback(() => playerRef.current, []);
  const adopt = useRef<number | null>(null);
  const engineRev = useRef<number | null>(null); // rev of the last manifest the engine sent with an edit
  const skipped = useRef<number | null>(null); // a rev whose load was skipped because a fork's answer was on its way
  const learnBtn = useRef<HTMLButtonElement>(null);
  const helpBtn = useRef<HTMLButtonElement>(null);
  const clipRef = useRef<Clip>(null); // Ctrl+C / X / V / D: this editor session only
  // Delete / Ctrl+B / Ctrl+D on a narration, music or sound block: the timeline says what the command does (it knows
  // the block multi-selection and the selected volume point); true = handled. The keys themselves live here only.
  const blockRef = useRef<((what: "delete" | "split" | "duplicate") => boolean) | null>(null);
  const groupRef = useRef<((what: "group" | "ungroup") => boolean) | null>(null);
  const prevAudio = useRef<Record<string, string>>({}); // a clip's sound mode before "Silenciar", to bring it back
  const [menu, setMenu] = useState<{ hit: MenuHit; x: number; y: number } | null>(null);
  const [help, setHelp] = useState(false);
  const openMenu: OnMenu = useCallback((hit, x, y) => setMenu({ hit, x, y }), []);
  const menuSig = useRef("");
  const job = d?.job;
  useLayoutEffect(() => { setMagnetJob(id); }, [id]); // the magnet is saved per project (on unless this project turned it off)

  // kit: Renderizar = save (already automatic) + the kit learns from the changes + the final video is made (tools/cliprender.py)
  const [kitRendering, setKitRendering] = useState(false);
  const kitRender = async () => {
    setKitRendering(true);
    try {
      const r = await fetch(`/api/clip/render?c=${encodeURIComponent(id)}`, { method: "POST", body: "{}" }).then((x) => x.json());
      if (r.ok) toast("Renderizando. O vídeo fica na pasta Cortes ajustados (1 a 2 minutos). O kit anotou seus ajustes para aprender.", "ok", 7000);
      else toast(r.error || "Não consegui renderizar.", "bad");
    } catch (e) { toast((e as Error).message, "bad"); }
    finally { setKitRendering(false); }
  };
  const toast = useCallback((text: string, tone: "ok" | "bad" | "info" = "info", ms?: number) => {
    const tid = Date.now() + Math.random();
    if (text === DEMO_NOTE) { tone = "info"; ms ??= 4000; } // the server's "só para ver" answer (a refused write in demo mode) is a note, not an error
    // the same words twice (a block of 3 moved, 13 scenes deleted at once) show once
    setToasts((x) => [...x.filter((y) => y.text !== text).slice(-3), { id: tid, text, tone }]);
    window.setTimeout(() => setToasts((x) => x.filter((y) => y.id !== tid)), ms ?? (tone === "bad" ? 5000 : 3200));
    return tid;
  }, []);
  const untoast = useCallback((tid: unknown) => setToasts((x) => x.filter((y) => y.id !== tid)), []);
  const saved = useCallback(() => setSavedAt(new Date()), []);

  const loadDetail = useCallback(() => {
    studio.job(id).then((x) => { setD(x); setNotes(x.notes || []); setErr(""); }).catch((e: Error) => setErr(e.message));
  }, [id]);
  useEffect(loadDetail, [loadDetail]);

  // "O FAROL aprendeu": after a new version (what the engine did with the suggestions + the learned defaults it used)
  const showGenPop = useCallback(async (rev: number) => {
    const [l, na, ni, pm] = await Promise.all([studio.learn(id).catch(() => null),
      mediaJson<{ notes: { text: string; applied: string[] }[] }>(id, `${revDir(rev)}/notes_applied.json`).catch(() => null),
      mediaJson<{ line_edits?: { text: string }[] }>(id, `${revDir(rev)}/notes_in.json`).catch(() => null),
      mediaJson<PlayerManifest>(id, `${revDir(rev)}/player.json`).catch(() => null)]);
    const labels = (l?.prefs || []).filter((p) => (l?.applied || []).includes(p.id)).map((p) => p.label_pt);
    const said = new Set((pm?.vo || []).map((v) => v.text.trim()));  // a rewritten line: is it in the new script word for word?
    const lines = (ni?.line_edits || []).map((e) => ({ text: e.text, applied: [said.has(e.text.trim()) ? "fala mantida palavra por palavra" : "o roteiro novo mudou esta fala"] }));
    setLpop({ kind: "gen", rev, labels, notes: [...lines, ...(na?.notes || [])], suggestions: l?.suggestions || [] });
  }, [id]);

  const lastKey = useRef("");
  useJobStream(id, (j: Job) => {
    setD((prev) => (prev ? { ...prev, job: j } : prev));
    const key = `${j.rev}:${j.state}`;
    if (lastKey.current && lastKey.current !== key && !BUSY.has(j.state)) loadDetail();
    lastKey.current = key;
    if (gen && j.rev === gen.from + 1 && !BUSY.has(j.state)) {
      setGen(null);
      setViewRev(null);
      if (j.state === "review") {
        toast(`v${j.rev} pronta. Você está vendo a nova versão.`, "ok");
        playerRef.current?.seek(0);
        window.setTimeout(() => void showGenPop(j.rev), 700);
      } else toast(`A v${j.rev} não ficou pronta: ${j.error?.message || j.state}`, "bad");
    }
  }, (e) => {
    if (e.event === "learn_recorded") {
      studio.learn(id).then((l) => setLpop({ kind: "approved", msg: String(e.msg || ""), prefs: l.prefs || [], min: l.rules?.min_count ?? 3 })).catch(() => undefined);
    }
  });

  const shownRev = useMemo(() => {
    if (!job) return null;
    if (viewRev) return viewRev;
    const fresh = !BUSY.has(job.state) && job.state !== "failed";
    const redoing = job.stages.some((s) => s.name === "preview" && s.status !== "done");
    return fresh || !redoing ? job.rev : Math.max(1, job.rev - 1);
  }, [job, viewRev]);
  const demo = isDemo(); // demo visitor: always read-only, no edit lock, nothing that writes (server refuses those with a 403)
  const lock = useEditLock(id, !demo); // one editor per video: somebody else editing = read-only here
  const readOnly = demo || !job || shownRev !== job.rev || !(job.state === "review" || job.state === "done") || lock.blocked;
  const lockWhy = lock.holder ? `${lock.holder.name} está editando este vídeo agora.` : "Ninguém está editando este vídeo agora.";

  // one player per editor; switching versions swaps its manifest
  useEffect(() => () => { playerRef.current?.destroy(); playerRef.current = null; }, [id]);
  useEffect(() => {
    if (!shownRev || !stageEl) return;
    if (adopt.current === shownRev) { adopt.current = null; return; }
    if (engineRev.current === shownRev && playerRef.current?.rev === shownRev) return; // the edit already brought it
    const forking = () => !!qRef.current?.inFlight && (shownRev === qRef.current.rev || shownRev === qRef.current.rev + 1);
    if (forking()) { skipped.current = shownRev; return; } // the edit's answer brings this rev's manifest
    let alive = true;
    let timer = 0;
    setLoading({ msg: "Carregando a prévia ao vivo…" });
    const attempt = async () => {
      try {
        const r = await studio.player(id, shownRev);
        if (!alive) return;
        if (!r.ready) {
          setLoading({ msg: "Preparando o player: cópias leves dos vídeos (cerca de 1 min na primeira vez)…" });
          timer = window.setTimeout(attempt, 4000);
          return;
        }
        const m = await mediaJson<PlayerManifest>(id, r.player);
        if (!alive || !m) return;
        if ((engineRev.current === shownRev && playerRef.current?.rev === shownRev) || forking()) { setLoading(null); return; } // an edit landed / is landing
        let p = playerRef.current;
        if (setFrame(m.canvas) && p) { p.destroy(); playerRef.current = p = null; } // another frame: a stage of its size
        if (!p) {
          p = new EdlPlayer(m);
          playerRef.current = p;
          p.onTime = (x) => tlTime.current?.(x);
          p.onPlaying = setPlaying;
          p.mount(stageEl);
          await p.load((rel) => getMedia.current(rel), (done, total) => alive && setLoading({ msg: "Carregando mídia…", done, total }));
          loadedOnce.current = true; // from now on a new clip's preview download shows in the corner card
        } else await p.setManifest(m);
        if (!alive) return;
        setMan(m);
        queueFor(shownRev, m);
        setLoading(null);
      } catch (e) {
        if (alive) setLoading({ msg: `Não foi possível carregar a prévia ao vivo. ${(e as Error).message || ""}` });
      }
    };
    void attempt();
    return () => { alive = false; window.clearTimeout(timer); };
  }, [id, shownRev, stageEl]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (mode !== "review" && man) playerRef.current?.prefetch(Object.keys(man.sources)); }, [mode, man]);
  useEffect(() => { if (mode !== "review" && !luts.length) studio.luts(id).then((r) => setLuts(r.luts)).catch(() => undefined); }, [mode, id, luts.length]);
  useEffect(() => {
    const iv = window.setInterval(() => { const p = playerRef.current; if (p) setT((x) => (x === p.time ? x : p.time)); }, 100);
    return () => window.clearInterval(iv);
  }, []);
  // faces of this rev (click-to-hide + the Rostos list); rebuilt by every edit
  useEffect(() => {
    if (!man?.censor?.faces) { setFaces(null); return; }
    mediaJson<FacesFile>(id, man.censor.faces).then(setFaces).catch(() => setFaces(null));
  }, [id, man]);
  // thumbnails of every catalog item
  useEffect(() => {
    if (!d?.catalog) return;
    let alive = true;
    const made: string[] = [];
    const items = d.catalog.items.filter((it) => it.thumb);
    Promise.all(items.map(async (it) => [it.id, URL.createObjectURL(await mediaBlob(id, it.thumb!))] as const))
      .then((pairs) => { pairs.forEach(([, u]) => made.push(u)); if (alive) setThumbs(Object.fromEntries(pairs)); })
      .catch(() => undefined);
    return () => { alive = false; made.forEach((u) => URL.revokeObjectURL(u)); };
  }, [id, d?.catalog]);

  // capa (engine capa.py): its own undo, never re-renders the video
  const [capaV, setCapaV] = useState(0);
  const [capaUrl, setCapaUrl] = useState<string | null>(null);
  const [capaSpec, setCapaSpec] = useState<CapaResult["spec"] | null>(null);
  const [capaUR, setCapaUR] = useState({ undo: false, redo: false });
  const [capaBusy, setCapaBusy] = useState(false);
  const [capaEd, setCapaEd] = useState(false); // the advanced capa editor replaces the library + inspector
  useEffect(() => {
    if (!shownRev) return;
    let alive = true;
    let made: string | null = null;
    mediaBlob(id, `${revDir(shownRev)}/thumb.jpg`).then((b) => { if (alive) { made = URL.createObjectURL(b); setCapaUrl(made); } }).catch(() => alive && setCapaUrl(null));
    mediaJson<CapaResult["spec"]>(id, `${revDir(shownRev)}/thumb.json`).then((s) => alive && setCapaSpec(s)).catch(() => undefined);
    mediaJson<{ pos: number; top: number }>(id, `${revDir(shownRev)}/capa/state.json`).then((s) => alive && s && setCapaUR({ undo: s.pos > 0, redo: s.pos < s.top })).catch(() => undefined);
    return () => { alive = false; if (made) URL.revokeObjectURL(made); };
  }, [id, shownRev, capaV, job?.stage]);
  const capa: CapaState = {
    url: capaUrl, spec: capaSpec, undo: capaUR.undo, redo: capaUR.redo, busy: capaBusy, v: capaV, rev: job?.rev ?? 0, revPath: revDir(shownRev ?? 0), open: () => setCapaEd(true),
    run: async (op, f = {}) => {
      if (!job || readOnly) return false;
      setCapaBusy(true);
      try {
        const r = await studio.capa(id, job.rev, op, f);
        setCapaSpec(r.spec); setCapaUR({ undo: r.undo, redo: r.redo }); setCapaV((x) => x + 1); saved();
        (r.notes || []).forEach((n) => toast(n, "info"));
        return true;
      } catch (e) { toast((e as Error).message, "bad"); return false; }
      finally { setCapaBusy(false); }
    },
  };

  // a colour edit that needs a library LUT whose data is not here yet asks for it (liveGrade.ts): the next one is drawn live
  useEffect(() => { setCubeWanted((l) => void ensureCube(id, l)); return () => setCubeWanted(null); }, [id]);
  const seek = useCallback((x: number) => playerRef.current?.seek(x), []);
  const pause = useCallback(() => playerRef.current?.pause(), []);
  const now = useCallback(() => playerRef.current?.time ?? 0, []);

  // local-first edits (editQueue.ts): the change shows at once (tlcore), the engine confirms in the background
  const qRef = useRef<EditQueue | null>(null);
  const [qs, setQs] = useState<QueueState>({ saving: false, pending: 0, undo: false, redo: false, lastMs: null, waiting: false });
  const cb = useRef({ result: (_r: EditResult, _o: EditOp[], _b: PlayerManifest) => {}, fail: (_m: string, _s?: number) => {} });
  cb.current.result = (r, ops, before) => {
    if (r.forked) { ownFork.current = r.rev; adopt.current = skipped.current === r.rev ? null : r.rev; skipped.current = null; setViewRev(null); loadDetail(); toast(`Criada a v${r.rev}, editada à mão. A v${r.rev - 1} fica guardada.`, "ok"); }
    saved();
    setEpoch((x) => x + 1);
    void before;
    // the end scenes that left the reel are said once, as a warning, by the queue (tail); the rest of the note stays
    const notes = r.notes.map((n) => n.split("; ").filter((x) => !/do fim saíram/.test(x)).join("; ").trim()).filter((n) => n && n !== ".");
    [...new Set(notes)].forEach((n) => toast(n, "ok"));
    const w = Object.values(r.warnings || {}).flat();
    if (w.length && ops.some((o) => o.op === "set_script" || o.op === "add_text" || (o.op === "update_layer" && "text" in o))) toast(`"${w.join('", "')}" não aparece no envio. Confira a fonte.`, "bad");
    if (r.secs && Number(r.secs.total) > 1.5) console.warn("studio: slow edit", ops.map((o) => o.op).join(","), r.secs);
  };
  cb.current.fail = (msg, status) => { toast(msg, "bad"); if (status === 409) loadDetail(); };
  const reframe = useRef<(m: PlayerManifest) => Promise<boolean>>(async () => false);
  reframe.current = async (m) => { // Proporção (or an undo / restore across it): the player is rebuilt on the new frame
    if (!setFrame(m.canvas)) return false;
    const old = playerRef.current, t = old?.time ?? 0;
    old?.destroy();
    playerRef.current = null;
    if (!stageEl) return true;
    const p = new EdlPlayer(m);
    playerRef.current = p;
    p.onTime = (x) => tlTime.current?.(x);
    p.onPlaying = setPlaying;
    p.mount(stageEl);
    await p.load((rel) => mediaBlob(id, rel), () => undefined);
    p.seek(Math.min(t, m.duration));
    return true;
  };
  const showM = useCallback((m: PlayerManifest, why?: string) => {
    if (why === "engine") engineRev.current = m.rev;
    setMan(m);
    void reframe.current(m).then((re) => { if (!re) void playerRef.current?.setManifest(m); });
  }, []);
  const queueFor = useCallback((rev: number, m: PlayerManifest) => {
    if (!qRef.current) {
      qRef.current = new EditQueue(id, rev, m, showM, setQs, (r, o, b) => cb.current.result(r, o, b), (s, st) => cb.current.fail(s, st), {
        // a layer added here got the engine's id: the selection follows it (queued ops / states are renamed by the queue)
        renamed: (ren) => setSel((s) => ((s?.kind === "text" || s?.kind === "el") && ren.has(s.id) ? { ...s, id: ren.get(s.id)! } : s)),
        // the reel ends with the narration: say at once when an edit pushed end scenes off it, and how to get them back
        tail: (n) => toast(`${n === 1 ? "1 cena do fim saiu" : `${n} cenas do fim saíram`} do reel: o vídeo termina junto com a narração. Desfaça (Ctrl+Z) ou encurte outra cena.`, "bad", 6500),
        untail: untoast, // the engine refused the step or counted differently: the warning goes (the right one replaces it)
        // a control being dragged (Inspector sliders): the player draws the frame, nothing is sent or saved
        preview: (pm) => { (window as unknown as { __tlLive?: unknown }).__tlLive = pm; void playerRef.current?.setManifest(pm); }, // __tlLive: the last live frame (headless checks)
      });
      setQs((x) => ({ ...x, undo: qRef.current!.canUndo, redo: qRef.current!.canRedo }));
    } else qRef.current.reset(rev, m);
  }, [id, showM, toast, untoast]);
  /** A layer's identity that survives the engine naming it (editQueue.key): Prévia items and the Inspector key on it. */
  const layerKey = useCallback((lid: string) => qRef.current?.key(lid) ?? lid, []);
  /** Is this layer still in the edit (what the editor shows now)? A pending colour is not sent to a deleted layer. */
  const layerAlive = useCallback((lid: string) => { const q = qRef.current; return !!q && (q.shown.layers || []).some((x) => x.id === q.real(lid)); }, []);
  /** The frames of a dragged control (Slider / number field): drawn at most once per animation frame, never queued. */
  const liveRaf = useRef(0);
  const liveOps = useRef<EditOp[] | undefined>(undefined);
  const live = useCallback((ops: EditOp[] | null) => {
    const q = qRef.current;
    if (!q) return;
    if (ops === null) { cancelAnimationFrame(liveRaf.current); liveRaf.current = 0; liveOps.current = undefined; q.preview(null); return; }
    if (readOnly) return;
    liveOps.current = ops;
    if (!liveRaf.current) liveRaf.current = requestAnimationFrame(() => {
      liveRaf.current = 0;
      const o = liveOps.current;
      liveOps.current = undefined;
      if (o) qRef.current?.preview(o);
    });
  }, [readOnly]);
  const edit = useCallback((ops: EditOp[]) => {
    const q = qRef.current;
    if (!job || !man || !q) return;
    cancelAnimationFrame(liveRaf.current); liveRaf.current = 0; liveOps.current = undefined; // a frame of the drag must not land after the edit
    if (demo) { toast("Demonstração: dá para explorar, mas nada é salvo.", "info"); return; }
    if (readOnly) { toast(lock.blocked ? lockWhy : shownRev !== job.rev ? `Você está vendo a v${shownRev}. Edite a versão atual (v${job.rev}).` : "Esta edição não pode ser mudada agora.", "bad"); return; }
    if (ops.length === 1 && ops[0].op === "undo") q.undo();
    else if (ops.length === 1 && ops[0].op === "redo") q.redo();
    else {
      const had = new Set((q.shown.layers || []).map((x) => x.id));
      if (!q.edit(ops) || !ops.some((o) => o.op === "add_text" || o.op === "add_element")) return;
      // a text / element added from anywhere (toolbar, menu, drop, paste, library) is selected at once, under its
      // temporary id; the queue renames it when the engine answers
      const L = (q.shown.layers || []).find((x) => !had.has(x.id) && x.id.startsWith(TEMP_ID));
      if (L) { setSel({ kind: L.kind === "text" ? "text" : "el", id: L.id }); setInsTab(L.kind === "text" ? "texto" : "elemento"); }
    }
  }, [job, man, readOnly, demo, shownRev, toast, lock.blocked, lockWhy]);
  const editing = qs.saving;
  /** The player's media fetch. After the first load, a big download (a clip added during this visit) reports its
   *  progress in the corner card: on a slow line the layer is blank until its preview arrives (Tiago 2026-12-05). */
  const loadedOnce = useRef(false);
  const getMedia = useRef((rel: string): Promise<Blob> => mediaBlob(id, rel));
  getMedia.current = (rel: string) => {
    const src = loadedOnce.current ? Object.values(manNow.current?.sources || {}).find((x) => x.proxy === rel) : undefined;
    if (!src) return mediaBlob(id, rel);
    const name = src.label || src.name || rel;
    return mediaBlob(id, rel, (got, total) => { if (total > 2 * 2 ** 20) uploads.loading(rel, name, got, total); })
      .catch((e) => { uploads.loadFailed(rel); throw e; });
  };
  /** A media file sent from this editor (Mídia's Importar, or a drop on the timeline): the queue, the player and the
   *  Mídia list know it at once. The latest manifest is read from a ref: several files arrive one after another. */
  const manNow = useRef(man);
  manNow.current = man;
  const addSource = useCallback((src: string, entry: PlayerManifest["sources"][string]) => {
    const m = manNow.current;
    if (!m) return;
    qRef.current?.addSource(src, entry);
    const m2 = { ...m, sources: { ...m.sources, [src]: entry } };
    manNow.current = m2;
    setMan(m2);
    void playerRef.current?.setManifest(m2).then(() => playerRef.current?.preload(src)); // its preview starts downloading now
    loadDetail();
  }, [loadDetail]);
  /** A file dropped on the timeline (Tiago 2026-12-05): uploaded like an Importar, so it is in Mídia / Áudio too. */
  const dropFile = useCallback(async (f: File, onProgress: (sent: number, total: number) => void): Promise<FileUp> => {
    const k = uploads.start(f); // the corner card: bar, MB, time left, then "preparando"
    if (!k) throw new Error(uploads.again(f));
    try {
      if (/\.(mp3|wav|m4a|aac|ogg)$/i.test(f.name)) {
        const r = await studio.audioUpload(id, f);
        uploads.done(k, "Pronto: na faixa de música (e na aba Áudio → Enviados).");
        return { kind: "audio", asset: r.item.id, dur: r.item.duration_s ?? 0 };
      }
      const r = await studio.upload(id, f, (n, total) => { uploads.progress(k, n); onProgress(n, total); });
      uploads.preparing(k);
      const m = await studio.addMedia(id, r.file, f.name);
      addSource(m.item.id, m.player);
      uploads.done(k, m.existing ? "Este vídeo já estava em Mídia (mesmo arquivo): posto na linha do tempo de novo." : "Pronto: na linha do tempo e em Mídia → Enviadas por mim.");
      return { kind: "media", src: m.item.id, entry: m.player };
    } catch (e) {
      uploads.failed(k, `Não foi: ${e instanceof Error ? e.message : "o envio falhou"}`);
      throw e;
    }
  }, [id, addSource]);
  // leaving while an edit is still saving asks first (the queue keeps flushing otherwise)
  useEffect(() => {
    if (!qs.saving) return;
    const ask = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; return ""; };
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [qs.saving]);
  useEffect(() => { if (mode !== "review" && !readOnly) studio.warm(id).catch(() => undefined); }, [mode, readOnly, id]);

  // selection is only what the user picked (CapCut): nothing selected = the inspector shows the reel
  const kAt = man ? man.shots.findIndex((s) => t >= s.t0 && t < s.t1) : -1;
  // another version on screen: nothing of the old one stays selected. Not when the version is this editor's own
  // first edit of a never-edited one (the engine forks vN+1 with the same clips): the selection stays where it was
  const ownFork = useRef<number | null>(null);
  useEffect(() => {
    const q = qRef.current;
    const mine = ownFork.current === shownRev || (!!q && q.inFlight && shownRev === q.rev + 1);
    ownFork.current = null;
    if (mine) return;
    setSel(null); setPick(null); setDrawing(null);
  }, [shownRev]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (sel && man && !tabsFor(sel, mode, man).some((x) => x[0] === insTab.split(":")[0])) setInsTab(tabsFor(sel, mode, man)[0]?.[0] ?? "video"); }, [sel, mode, man, insTab]);

  const delSel = useCallback(() => {
    if (!sel || !man) return;
    if (blockRef.current?.("delete")) return; // a narration / music / sound block (or a volume point of one)
    const many = multiRef.current.filter((k) => k < man.shots.length);
    const manyL = (sel.kind === "text" || sel.kind === "el") ? multiLRef.current.filter((id) => (man.layers || []).some((x) => x.id === id)) : [];
    if (sel.kind === "vid" && (many.length >= man.shots.length || man.shots.length < 2)) toast("O vídeo precisa de pelo menos uma cena.", "bad");
    else if (sel.kind === "vid" && many.length > 1) { // highest first: one engine step, one undo
      edit([...many].sort((a, b) => b - a).map((k) => (magnetOn() ? { op: "delete_shot", k } : { op: "delete", k, gap: true }) as EditOp));
      multiRef.current = []; setMultiN(0); setSel(null);
    } else if (sel.kind === "vid") { // magnet on: the gap closes (CapCut); off: the place stays, black ("Vazio")
      if (!magnetOn() && man.sources[man.shots[sel.k]?.src]?.gap) toast("Este espaço já está vazio. Ligue o ímã da faixa principal e exclua para fechar.", "info");
      else edit([magnetOn() ? { op: "delete_shot", k: sel.k } : { op: "delete", k: sel.k, gap: true }]);
      setSel(null);
    }
    else if (sel.kind === "trans") edit([{ op: "set_transition", k: sel.k, type: null }]);
    else if ((sel.kind === "text" || sel.kind === "el") && manyL.length > 1 && manyL.includes(sel.id)) { // one batch, one undo
      edit(manyL.map((id) => ({ op: "delete_layer", id }) as EditOp)); multiLRef.current = []; setMultiN(0); setSel(null);
    } else if (sel.kind === "text" || sel.kind === "el") { edit([{ op: "delete_layer", id: sel.id }]); setSel(null); }
    else if (sel.kind === "gfx" && man.look?.items?.some((x) => x.id === sel.id)) edit([{ op: "set_graphic", id: sel.id, on: false }]);
    else if (sel.kind === "col") edit(colRemoveOps(man, sel.k)); // the whole filter clip, not just the scene clicked
    else if (sel.kind === "cap") { edit([{ op: "set_caption_text", key: sel.key, hide: true }]); setSel(null); }
  }, [sel, man, edit, toast]);
  const split = useCallback(() => {
    const p = playerRef.current;
    if (!p) return;
    if (blockRef.current?.("split")) return; // a narration / music block under the cursor is cut, not the scene
    p.pause();
    edit([{ op: "split", t: p.time }]);
  }, [edit]);
  /** Ctrl+C / X / V / D (clipboard.ts builds the ops; every refusal says why). */
  const clipOp = useCallback((what: "copy" | "cut" | "paste" | "duplicate") => {
    if (!man) return;
    if (what === "duplicate" && blockRef.current?.("duplicate")) return; // a music block's copy (or why a narration block has none)
    if (what === "paste" || what === "duplicate") {
      const r = what === "paste" ? pasteOps(man, clipRef.current, playerRef.current?.time ?? t) : duplicateOps(man, sel, multiRef.current, multiLRef.current);
      if (typeof r === "string") { toast(r, "bad"); return; }
      const q = qRef.current;
      const was = q?.shown;
      edit(r.ops);
      if (r.sel) setSel(r.sel);
      if (what === "paste" && r.sel?.kind === "vid" && clipRef.current?.kind === "shots" && q && q.shown !== was) { // CapCut: the playhead ends up after the pasted clips
        const end = q.shown.shots[r.sel.k + clipRef.current.items.length - 1]?.t1;
        if (end != null) playerRef.current?.seek(Math.min(end, q.shown.duration - 1 / FPS));
      }
      if (r.note) toast(r.note, "info");
      return;
    }
    const c = copyOf(man, sel, multiRef.current, multiLRef.current);
    if (typeof c === "string" || !c) { toast(c || "Nada para copiar.", "bad"); return; }
    if (what === "cut") {
      if (readOnly) { edit([]); return; }
      if (c.kind === "shots" && c.items.length >= man.shots.length) { toast("O vídeo precisa de pelo menos uma cena.", "bad"); return; }
    }
    clipRef.current = c;
    if (what === "cut") delSel();
    else toast("Copiado.", "ok");
  }, [man, sel, t, readOnly, edit, toast, delSel]);
  const go = useCallback((w: string) => {
    switch (w) {
      case "group": case "ungroup": groupRef.current?.(w); return;
      case "delete": return delSel();
      case "split": return split();
      case "copy": case "cut": case "paste": case "duplicate": return clipOp(w);
      case "deselect": multiRef.current = []; multiLRef.current = []; setMultiN(0); setSel(null); return;
      case "help": setHelp(true); return;
      case "trim": { // CapCut's Trim: open "Trecho da fonte" for what is selected (the clip under the playhead when nothing is)
        let s = sel;
        if (!s || s.kind === "trans" || s.kind === "cap" || s.kind === "text" || s.kind === "gfx" || s.kind === "el") { if (kAt >= 0) { s = { kind: "vid", k: kAt }; setSel(s); } else { toast("Selecione um clipe, uma música ou uma narração.", "bad"); return; } }
        if (s.kind === "vid") { if (man?.shots[s.k]?.kind === "photo") { toast("Foto não tem trecho: ela mostra a imagem inteira.", "bad"); return; } setInsTab("video:trecho"); }
        else if (s.kind === "ov") { if (man?.overlays?.find((x) => x.id === s.id)?.kind === "photo") { toast("Foto não tem trecho: ela mostra a imagem inteira.", "bad"); return; } setInsTab("overlay"); }
        else if (s.kind === "mus" && selSfx(s)) { toast("Efeito sonoro não tem trecho para escolher.", "bad"); return; }
        else setInsTab("audio");
        // the panel renders after the tab change: bring the window into view and flash it once
        setTimeout(() => { const el = document.getElementById("src-window")?.closest(".rv-grp, section, div") as HTMLElement | null; el?.scrollIntoView({ block: "nearest" }); el?.animate([{ outline: "2px solid var(--accent)" }, { outline: "2px solid transparent" }], { duration: 900 }); }, 60);
        return;
      }
    }
    if (w.startsWith("lib:")) { setLib(w.slice(4)); return; }
    if (w === "ov:replace" && sel?.kind === "ov") { setPick({ k: -1, ov: sel.id, r: new DOMRect(window.innerWidth - 360, 120, 0, 0) }); return; }
    // clip-only tabs act on the clip under the playhead when something else is selected; the others stay on the selection
    // (an overlay clip keeps its selection for "faces": its own Rostos tab, not the scene under it)
    const clipTab = (/^(video|speed)/.test(w) || (w === "faces" && sel?.kind !== "ov")) || (w === "anim" && sel?.kind !== "text" && sel?.kind !== "el");
    if (clipTab && sel?.kind !== "vid" && kAt >= 0) setSel({ kind: "vid", k: kAt });
    if (w === "faces") setShowFaces(true);
    setInsTab(w === "text:edit" ? "texto:edit" : w === "elem:edit" ? "elemento:edit" : w);
  }, [delSel, split, clipOp, sel, kAt, man, toast]);

  // keyboard: Space, arrows (1 frame), C (comment), Esc; Editar/Avançado: S split, Q/W, Delete, Ctrl+Z / Ctrl+Y.
  // A focused control keeps its own keys (util.typing: one rule for every control type); the rest come here.
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (typing(e)) return;
      const p = playerRef.current;
      if (!p) return;
      const ctrl = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      // Esc in a text field only leaves the field (its blur saves it): one press, one thing
      if (e.key === "Escape" && isTextField(e.target)) { (e.target as HTMLElement).blur(); return; }
      if (e.code === "Space") { e.preventDefault(); if (!e.repeat) p.toggle(); }
      else if (e.key === "ArrowRight") { e.preventDefault(); p.seek(p.time + (e.shiftKey ? 1 : 1 / FPS)); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); p.seek(p.time - (e.shiftKey ? 1 : 1 / FPS)); }
      else if (e.key === "F1" || (e.key === "?" && !ctrl)) { e.preventDefault(); setHelp((x) => !x); }
      else if (e.key === "Escape") {
        // one press does one thing: the top-most popup closes (the right-click menu eats its own Esc), else the
        // face mode ends, else the selection clears
        if (menu) setMenu(null);
        else if (pick) setPick(null);
        else if (genAsk) setGenAsk(false);
        else if (lpop) setLpop(null);
        else if (help) setHelp(false);
        else if (verOpen) setVerOpen(false);
        else if (showAppr) setShowAppr(false);
        else if (drawing != null) setDrawing(null);
        else if (showFaces) setShowFaces(false);
        else go("deselect");
        if (document.activeElement instanceof HTMLElement && document.activeElement !== document.body) document.activeElement.blur();
      }
      else if (k === "c" && !ctrl) { e.preventDefault(); p.pause(); if (mode === "review") setComposeKey((x) => x + 1); else setLib("notas"); }
      else if (mode === "review") return;
      else if (ctrl && k === "g") { e.preventDefault(); groupRef.current?.(e.shiftKey ? "ungroup" : "group"); } // groups (edit_groups.py)
      else if ((k === "s" && !ctrl) || (k === "b" && ctrl)) { e.preventDefault(); split(); }
      else if (k === "t" && !ctrl && !e.altKey && !e.shiftKey) { e.preventDefault(); go("trim"); } // CapCut's Trim: choose the part of the source
      else if (ctrl && !e.shiftKey && (k === "c" || k === "x" || k === "v" || k === "d")) { e.preventDefault(); clipOp(k === "c" ? "copy" : k === "x" ? "cut" : k === "v" ? "paste" : "duplicate"); }
      else if ((k === "q" || k === "w") && !ctrl && man) {
        p.pause();
        const op = cutAtPlayhead(man, p.time, k === "q" ? "left" : "right");
        if (typeof op === "string") toast(op, "bad"); else edit([op]);
      } else if (e.key === "Delete" || e.key === "Backspace") delSel();
      else if (ctrl && k === "z" && e.shiftKey) { e.preventDefault(); if (qs.redo) edit([{ op: "redo" }]); }
      else if (ctrl && k === "z") { e.preventDefault(); if (qs.undo) edit([{ op: "undo" }]); }
      else if (ctrl && k === "y") { e.preventDefault(); if (qs.redo) edit([{ op: "redo" }]); }
    };
    // Space that went to the editor must not also "click" a focused control on keyup
    const up = (e: KeyboardEvent) => { if (e.code === "Space" && !typing(e)) e.preventDefault(); };
    // a button clicked with the mouse does not keep the keyboard (CapCut): Space then plays instead of clicking it
    // again. Tab to a button and it keeps Space / Enter (util.typing)
    const click = (e: MouseEvent) => {
      const b = (e.target as HTMLElement | null)?.closest?.("button, [role=tab], [role=switch]") as HTMLElement | null;
      if (b && e.detail > 0 && document.activeElement === b) b.blur();
    };
    window.addEventListener("keydown", on);
    window.addEventListener("keyup", up);
    window.addEventListener("click", click);
    return () => { window.removeEventListener("keydown", on); window.removeEventListener("keyup", up); window.removeEventListener("click", click); };
  }, [mode, man, qs.undo, qs.redo, edit, delSel, split, clipOp, go, menu, help, pick, drawing, verOpen, lpop, genAsk, showAppr, showFaces]);

  // the right-click menu's rows point at scenes / layers by index or id: when the edit under it changes them (the
  // engine's answer to an unpredicted step, a revert), the menu closes instead of acting on other clips (REVIEW-1 #10)
  const sigOf = (m: PlayerManifest | null) => (m ? `${m.shots.map((s) => `${s.src}:${Math.round((s.in ?? 0) * 10)}:${Math.round(s.t0 * 10)}`).join(",")}|${(m.layers || []).map((x) => layerKey(x.id)).join(",")}|${(m.transitions || []).map((x) => x.shot).join(",")}` : "");
  useEffect(() => { if (menu) menuSig.current = sigOf(man); }, [menu]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (menu && menuSig.current && sigOf(man) !== menuSig.current) setMenu(null); }, [man]); // eslint-disable-line react-hooks/exhaustive-deps

  // the face mode (dashed face boxes; a click hides / shows a face, nothing else on the Prévia is clickable) ends by
  // itself when the inspector leaves the Rostos tab or something else gets selected (HANDS-ON-2 P6)
  const facesAt = useRef<string | null>(null);
  const selKey = sel ? JSON.stringify(sel) : "";
  useEffect(() => { facesAt.current = showFaces ? selKey : null; }, [showFaces]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (showFaces && facesAt.current != null && facesAt.current !== selKey) setShowFaces(false); }, [selKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (showFaces && insTab !== "faces") setShowFaces(false); }, [insTab]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!job) {
    return (
      <div className="rv" data-mode="review"><style>{STUDIO_CSS}</style>
        <header className="appbar"><button className="homebtn" title="Voltar para as edições" aria-label="Voltar para as edições" onClick={onBack}><span className="hb-arrow"><Icon name="arrow_back" size={18} /></span><Icon name="home" size={19} /></button></header>
        {err ? <div style={{ padding: 40, textAlign: "center", color: "var(--bad)" }}>{err}</div> : (
          <div className="work" aria-busy="true" aria-label="Carregando" style={{ gridTemplateRows: "1fr" }}>
            <section className="rv-panel player"><div className="stage"><div className="load"><span className="spin" /></div></div></section>
            <section className="rv-panel"><div className="rv-skcol">
              <div className="rv-sk" style={{ height: 22, width: "40%" }} />
              {[92, 80, 86, 70, 88, 64].map((w, i) => <div key={i} className="rv-sk" style={{ height: 14, width: `${w}%` }} />)}
              <div style={{ flex: 1 }} /><div className="rv-sk" style={{ height: 56 }} />
            </div></section>
          </div>
        )}
      </div>
    );
  }

  const st = STATE[job.state] || { label: job.state, color: "#8A93A6" };
  const dur = man?.duration ?? 0;
  const rev = shownRev ?? job.rev;
  const openNotes = notes.filter((n) => !n.resolved);
  const delivering = BUSY.has(job.state) && job.stages.some((s) => s.name === "deliver");
  const running = job.stages.find((s) => s.status === "running");
  const genLabel = gen || (BUSY.has(job.state) && shownRev !== job.rev && !delivering)
    ? `Gerando v${job.rev}${running ? ` · ${stageLabel(running.name)}` : job.waiting ? ` · ${job.waiting}` : ""}…` : null;
  const remake = async () => {
    setGenAsk(false);
    try { await studio.action(id, "reject", job.rev); setGen({ from: job.rev }); pause(); loadDetail(); }
    catch (e) { toast((e as Error).message, "bad"); }
  };
  const restore = async (from: number) => {
    setVerOpen(false);
    try {
      const r = await studio.restore(id, from);
      adopt.current = r.rev;
      setMan(r.player);
      queueFor(r.rev, r.player);
      if (!(await reframe.current(r.player))) await playerRef.current?.setManifest(r.player);
      setViewRev(null);
      loadDetail();
      saved();
      toast(`v${r.rev} restaurada da v${from}. Nada foi apagado.`, "ok");
    } catch (e) { toast((e as Error).message, "bad"); }
  };
  const liveRev = !viewRev && BUSY.has(job.state) && shownRev != null && shownRev < job.rev ? job.rev : null; // the next version is being made: Revisar shows it as it appears
  const switchMode = (m: Mode) => {
    if (m === mode) return;
    pause(); setShowFaces(false); setDrawing(null); setPick(null); setMenu(null);
    setMode(m);
  };
  const updated = savedAt ?? (job.updated_at ? new Date(job.updated_at) : null);
  const roWhy = !readOnly ? null : demo ? DEMO_NOTE : lock.blocked ? lockWhy : shownRev !== job.rev ? `Você está vendo a v${shownRev}. Edite a versão atual (v${job.rev}).` : "Esta edição não pode ser mudada agora.";
  const menuItems = menu && man ? menuFor(menu.hit, {
    man, t: playerRef.current?.time ?? t, sel, multi: multiRef.current, ro: roWhy, clip: clipRef.current, prevAudio: prevAudio.current,
    go, edit, setSel, replace: (k) => setPick({ k, r: new DOMRect(menu.x, menu.y, 0, 0) }),
    faces: !!faces, showFaces, safe, toggleFaces: () => setShowFaces((x) => !x), toggleSafe: () => setSafe((x) => !x),
    fullscreen: () => void stageEl?.requestFullscreen?.().catch(() => undefined),
  }) : [];

  return (
    <div className="rv" data-mode={mode} style={layoutVars(lay, mode, man ? man.canvas.w / man.canvas.h : 9 / 16) as React.CSSProperties}><style>{STUDIO_CSS + UPTRAY_CSS}</style>
      <UploadTray />
      <header className="appbar">
        <button className="homebtn" title="Voltar para as edições" aria-label="Voltar para as edições" onClick={onBack}><span className="hb-arrow"><Icon name="arrow_back" size={18} /></span><Icon name="home" size={19} /></button>
        <span className="crumb"><button onClick={onBack}>Cortes</button><Icon name="chevron_right" size={15} /><b>{homeName || job.source?.name || job.id}</b></span>
        <div style={{ position: "relative", display: "none" }}>
          <button className="rv-btn" onClick={(e) => { e.stopPropagation(); setVerOpen((x) => !x); }}>v{rev}{rev !== job.rev ? ` de ${job.rev}` : ""}<Icon name="expand_more" size={16} /></button>
          {verOpen && <VersionMenu id={id} job={job} shown={rev} onView={(r) => { setViewRev(r === job.rev ? null : r); setVerOpen(false); }} onRestore={restore} onClose={() => setVerOpen(false)} />}
        </div>
        <span className="saved">{demo ? null : editing || capaBusy ? <><span className="spin" />Salvando…</> : updated ? <><Icon name="cloud_done" size={15} />Salvo automaticamente <span className="num">{clock(updated)}</span></> : null}</span>
        <span style={{ flex: 1 }} />
        <div className="seg modesw" role="group" aria-label="Modo da tela" style={{ display: "none" }}>
          <button className={mode === "review" ? "on" : ""} aria-pressed={mode === "review"} title="Revisar com IA: roteiro, sugestões e checagens. Depois é só gerar a próxima versão." onClick={() => switchMode("review")}><Icon name="auto_awesome" size={15} />Revisar com IA</button>
          <button className={mode !== "review" ? "on" : ""} aria-pressed={mode !== "review"} title="Editor: a linha do tempo completa" onClick={() => switchMode("adv")}><Icon name="movie_edit" size={15} />Editor</button>
        </div>
        <span style={{ flex: 1 }} />
        <button ref={helpBtn} className={`rv-ib${help ? " on" : ""}`} title="Atalhos (?)" onClick={() => setHelp((x) => !x)}><Icon name="keyboard" size={19} /></button>
        {!demo && <button ref={learnBtn} className={`rv-ib${lpop ? " ping" : ""}`} title="O que o kit aprendeu com seus ajustes" onClick={() => { setLpop(null); setDrawer((x) => !x); }}><Icon name="psychology" size={19} /></button>}
        {demo ? null : job.state === "done" && job.outputs?.final ? (
          <DownloadFinal id={id} rel={job.outputs.final} name={`${job.source?.name || job.id} v${job.approved_rev ?? job.rev}.mp4`} />
        ) : (
          <button className="rv-btn primary" disabled={editing || kitRendering} onClick={() => void kitRender()}>
            {kitRendering ? <><span className="spin" />Renderizando…</> : <><Icon name="movie" size={16} />Renderizar</>}
          </button>
        )}
        {showAppr && <ApprovePanel id={id} job={job} onClose={() => setShowAppr(false)} onSeek={seek} />}
      </header>
      <nav className="steps" style={{ display: "none" }}>
        {job.stages.map((s, i) => {
          const done = s.status === "done" || s.status === "skipped";
          return (
            <div key={s.name} className={`step${done ? " done" : s.status === "running" ? " cur" : s.status === "failed" ? " bad" : ""}`} title={s.note || undefined}>
              <span className="n num">{String(i + 1).padStart(2, "0")}</span>{stageLabel(s.name)}{done && <span className="ok"><Icon name="check_circle" size={14} /></span>}
            </div>
          );
        })}
      </nav>
      {job.state === "failed" && job.error && (
        <div className="banner" style={{ color: "var(--bad)" }}><Icon name="error" size={16} />
          <span style={{ flex: 1 }}>Falhou{job.error.stage ? ` em ${stageLabel(job.error.stage)}` : ""}: {job.error.message}</span>
          {!demo && <button className="rv-btn" onClick={() => studio.action(id, "retry", job.rev).then(loadDetail).catch((e: Error) => toast(e.message, "bad"))}>Tentar de novo</button>}</div>
      )}
      {lock.blocked && (
        <div className="banner"><Icon name="lock" size={16} />
          <span style={{ flex: 1 }}>{lockWhy} Você está vendo em modo leitura.</span>
          <button className="rv-btn primary" disabled={!lock.free} title={lock.free ? undefined : "Só dá para assumir quando o outro editor sair."} onClick={() => void lock.take()}><Icon name="edit" size={15} />Assumir edição</button></div>
      )}
      {readOnly && !lock.blocked && mode !== "review" && (
        <div className="banner"><Icon name="lock" size={16} />
          <span style={{ flex: 1 }}>{demo ? "Demonstração: toque o vídeo, passe pela linha do tempo e clique nos itens. Nada é salvo." : shownRev !== job.rev ? `Você está vendo a v${shownRev} (só leitura).` : BUSY.has(job.state) ? "O motor está trabalhando nesta edição. Aguarde para editar." : "Esta edição não pode ser mudada agora."}</span>
          {shownRev !== job.rev && <button className="rv-btn primary" onClick={() => setViewRev(null)}><Icon name="edit" size={15} />Editar a v{job.rev}</button>}</div>
      )}

      <main className="work" ref={setWorkEl}>
        <section className="rv-panel player">
          <div className="phead"><h3>Prévia</h3><span style={{ flex: 1 }} />
            {liveRev && <span className="rv-hint" style={{ marginRight: 6 }}>v{shownRev} · a v{liveRev} entra aqui quando ficar pronta</span>}
            <button className={`rv-ib${showFaces ? " on" : ""}`} title="Mostrar rostos detectados (clique num rosto para ocultar)" disabled={!faces} onClick={() => setShowFaces((x) => !x)}><Icon name="face" size={19} /></button>
            <button className={`rv-ib${safe ? " on" : ""}`} title="Zona segura do Instagram" onClick={() => setSafe((x) => !x)}><Icon name="border_outer" size={19} /></button></div>
          <div className="stage" ref={setStageEl}>
            {loading && (
              <div className="load"><span className="spin" /><span>{loading.msg}</span>
                {loading.total ? <div className="prog"><i style={{ width: `${((loading.done || 0) / loading.total) * 100}%` }} /></div> : null}</div>
            )}
            <PlayerOverlay stage={stageEl} man={man} t={t} faces={faces} layerKey={layerKey} showFaces={showFaces && !readOnly} safe={safe} draw={drawing}
              sel={sel} readOnly={readOnly}
              onOpen={(s2) => { setSel(s2); setInsTab("elemento:edit"); }}
              onPick={(s2) => { setSel(s2); if (s2?.kind === "gfx" || s2?.kind === "el") setInsTab("elemento"); if (readOnly && s2) edit([]); }}
              onLive={(it, p2) => playerRef.current?.previewItem(it.kind, it.id, p2)}
              onCommit={(it, p2) => { const q = qRef.current; const was = q?.shown; edit([canvasOp(man!, it, p2)]); return !!q && (q.shown !== was || q.inFlight); }}
              saving={editing} onGrab={() => playerRef.current?.pause()}
              boxOf={(kind, tid) => playerRef.current?.boxOf(kind, tid) ?? null}
              onText={(tid, text) => edit([{ op: "update_layer", id: tid, text }])}
              onMenu={openMenu} toast={toast}
              onFace={(tid, hide) => edit([{ op: "censor_face", track_id: tid, on: hide }])}
              onBox={(k, b) => { setDrawing(null); const sh = man!.shots[k]; edit([{ op: "censor_box", k, keys: [{ t: Math.max(0, t - sh.t0), ...b }] }]); }} />
            {showFaces && !readOnly && (
              <div className="facebar"><Icon name="face" size={15} /><span>Modo rostos: clique num rosto para ocultar ou mostrar. O resto da prévia volta ao sair.</span>
                <button className="rv-btn" onClick={() => setShowFaces(false)} title="Sair do modo rostos (Esc)">Sair</button></div>
            )}
          </div>
          <div className="transport">
            <span className="tc num">{tcParts(t)[0]}<i>{tcParts(t)[1]}</i></span><span className="td num">/ {tcParts(dur)[0]}<i>{tcParts(dur)[1]}</i></span><span style={{ flex: 1 }} />
            <button className="rv-ib" title="Quadro anterior (seta esquerda)" onClick={() => seek(t - 1 / FPS)}><Icon name="skip_previous" size={19} /></button>
            <button className="rv-ib" title="Reproduzir (Espaço)" disabled={!man} onClick={() => playerRef.current?.toggle()}><Icon name={playing ? "pause" : "play_arrow"} size={24} /></button>
            <button className="rv-ib" title="Próximo quadro (seta direita)" onClick={() => seek(t + 1 / FPS)}><Icon name="skip_next" size={19} /></button>
            <span style={{ flex: 1 }} />
            <button className="rv-ib asp-btn" title="Proporção do vídeo (9:16, 16:9 ou 1:1)" disabled={!man || readOnly}
              onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAspAt(aspAt ? null : { x: r.right, y: r.top }); }}>
              <i className="asp-ic" style={{ aspectRatio: `${ASPECTS[ASPECT][0]} / ${ASPECTS[ASPECT][1]}` }} /><span className="num">{ASPECT}</span></button>
            {aspAt && <>
              <div className="asp-shield" onMouseDown={() => setAspAt(null)} />
              <div className="asp-menu" role="menu" style={{ left: aspAt.x, top: aspAt.y }}>
                <b>Proporção</b>
                {(Object.keys(ASPECTS) as Aspect[]).map((a) => (
                  <button key={a} role="menuitemradio" aria-checked={a === ASPECT} className={a === ASPECT ? "on" : ""}
                    onClick={() => { setAspAt(null); if (a !== ASPECT) edit([{ op: "set_aspect", aspect: a }]); }}>
                    <i className="asp-ic" style={{ aspectRatio: `${ASPECTS[a][0]} / ${ASPECTS[a][1]}` }} />{ASPECT_LABEL[a]}
                    {a === ASPECT && <Icon name="check" size={15} />}</button>))}
                <small>Os textos e gráficos se ajustam ao novo quadro. Ctrl+Z desfaz.</small>
              </div></>}
            <button className="rv-ib" title="Tela cheia" onClick={() => stageEl?.requestFullscreen?.().catch(() => undefined)}><Icon name="fullscreen" size={19} /></button>
          </div>
        </section>

        {mode === "review" ? (
          <Revisar id={id} live={liveRev} job={job} rev={rev} man={man} notes={rev === job.rev ? notes : []} setNotes={setNotes} readOnly={readOnly} t={t} seek={seek} pause={pause} now={now}
            composeKey={composeKey} genLabel={genLabel} onGen={() => setGenAsk(true)} capaUrl={capaUrl} onSaved={saved} toast={toast} />
        ) : capaEd ? (
          <CapaEditor id={id} capa={capa} readOnly={readOnly} now={now} t={t} dur={dur} seek={seek} onClose={() => setCapaEd(false)} toast={toast} />
        ) : (
          <div className="top">
            <section className="rv-panel">
              {man && <LibraryPanel id={id} mode={mode} job={job} rev={rev} man={man} catalog={d.catalog} thumbs={thumbs} notes={rev === job.rev ? notes : []}
                setNotes={setNotes} readOnly={readOnly} busy={readOnly} t={t} now={now} edit={edit} sel={sel} setSel={setSel} lib={lib} setLib={setLib} onMenu={openMenu}
                luts={luts} seek={seek} onGen={() => setGenAsk(true)} capa={capa} toast={toast} onSaved={saved} epoch={epoch} go={go} preload={(src) => playerRef.current?.preload(src)}
                onAdded={addSource} />}
            </section>
            <section className="rv-panel">
              {man && <Inspector mode={mode} man={man} sel={sel} multi={multiN} keys={selKeys} layerKey={layerKey} layerAlive={layerAlive} tab={insTab} setTab={setInsTab} edit={edit} live={live} busy={readOnly} saving={editing} waiting={qs.waiting} t={t} seek={seek}
                faces={faces} drawing={drawing} onDraw={setDrawing} onShowFaces={() => setShowFaces(true)} luts={luts} go={go} thumbs={thumbs} onReplaceOv={(id, r) => !readOnly && setPick({ k: -1, r, ov: id })} />}
            </section>
          </div>
        )}

        <section className="rv-panel tlpanel" style={{ gridColumn: 2 }}>
          {man && <Timeline live={live} onKeys={setSelKeys} mode={mode} man={man} thumbs={thumbs} notes={rev === job.rev ? notes : []} sel={sel} setSel={setSel} t={t} timeRef={tlTime} player={getPlayer} multiRef={multiRef} multiLRef={multiLRef} onMulti={setMultiN} playing={playing}
            seek={seek} pause={pause} edit={edit} busy={readOnly} canUndo={qs.undo} canRedo={qs.redo} capaUrl={capaUrl} blockRef={blockRef} groupRef={groupRef}
            onCapa={() => { if (mode === "review") setMode("adv"); setCapaEd(true); }} go={go} onMenu={openMenu} toast={toast} onPick={(k, r) => !readOnly && setPick({ k, r })}
            onFile={readOnly ? undefined : dropFile} />}
        </section>
        <Splitters work={workEl} lay={lay} setLay={setLay} mode={mode} />
        {/* toasts: bottom centre, just above the timeline, never over the picture (HANDS-ON-3 N15) */}
        <div className="toasts">{toasts.map((x) => <div key={x.id} className={`toast ${x.tone}`}>{x.tone === "ok" && <Icon name="check_circle" size={16} />}{x.text}</div>)}</div>
      </main>

      {pick && man && <ReplacePicker man={man} k={pick.k} ovId={pick.ov} anchor={pick.r} thumbs={thumbs} onClose={() => setPick(null)} onPick={(src) => edit([pick.ov ? { op: "update_overlay", id: pick.ov, src } : { op: "swap", k: pick.k, src }])} />}
      {genAsk && (
        <div className="veil" onMouseDown={(e) => { if (e.target === e.currentTarget) setGenAsk(false); }}>
          <div className="dlg">
            <h3>Gerar v{job.rev + 1}?</h3>
            <div className="rv-hint" style={{ fontSize: 12 }}>O FAROL vai refazer o reel aplicando estas sugestões:</div>
            <ul>{openNotes.map((n) => <li key={n.id}>{n.line ? `Roteiro, fala ${(man?.vo.findIndex((v) => v.id === n.line) ?? -1) + 1}: “${n.text}”` : `${n.scope === "video" ? "Vídeo inteiro" : n.scope === "span" ? `Trecho ${fmt(n.t)}–${fmt(n.t1 ?? n.t)}` : fmt(n.t)}: ${n.text}`}</li>)}</ul>
            <div className="rv-hint" style={{ fontSize: 12 }}>O que você corrigiu à mão fica como está. As falas reescritas entram palavra por palavra e só as falas que mudarem ganham voz nova. A v{job.rev} continua guardada. Custa cerca de $0.05 e leva uns 2 minutos.</div>
            <div className="acts2"><button className="rv-btn quiet" onClick={() => setGenAsk(false)}>Cancelar</button>
              <button className="rv-btn primary" autoFocus onClick={() => void remake()}><Icon name="auto_awesome" size={16} />Gerar v{job.rev + 1}</button></div>
          </div>
        </div>
      )}
      {lpop && <LearnPopover pop={lpop} anchor={learnBtn.current} onClose={() => setLpop(null)} onAll={() => { setLpop(null); setDrawer(true); }}
        onApply={(op) => { setLpop(null); edit([op]); }} />}
      {help && <Shortcuts anchor={helpBtn.current} onClose={() => setHelp(false)} />}
      {menu && <ContextMenu items={menuItems} x={menu.x} y={menu.y} onClose={() => setMenu(null)} onWhy={(w) => toast(w, "info")} />}
      {!demo && drawer && <LearnDrawer id={id} onClose={() => setDrawer(false)} onApply={(op) => edit([op])} toast={toast} />}
    </div>
  );
}

function VersionMenu({ id, job, shown, onView, onRestore, onClose }: {
  id: string; job: Job; shown: number; onView: (r: number) => void; onRestore: (r: number) => void; onClose: () => void;
}) {
  const [revs, setRevs] = useState<RevInfo[] | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { studio.revs(id).then((r) => setRevs(r.revs)).catch(() => setRevs([])); }, [id, job.rev]);
  useEffect(() => {
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    window.addEventListener("mousedown", down);
    return () => window.removeEventListener("mousedown", down);
  }, [onClose]);
  const when = (iso: string | null) => {
    if (!iso) return "";
    const d = new Date(iso);
    const today = new Date().toDateString() === d.toDateString();
    return `${today ? "hoje" : d.toLocaleDateString("pt-BR", { day: "numeric", month: "short" })}, ${clock(d)}`;
  };
  const can = job.state === "review" || job.state === "done";
  return (
    <div className="rv-panel vermenu" ref={ref} onMouseDown={(e) => e.stopPropagation()}>
      {revs === null && <div className="rv-hint" style={{ padding: 6 }}>Carregando…</div>}
      {revs?.map((r) => (
        <div key={r.rev} className={`vrow${r.rev === shown ? " view" : ""}`} onClick={() => onView(r.rev)} title="Ver esta versão">
          <Icon name={r.origin === "pipeline" || r.origin === "reject" ? "smart_toy" : "history"} size={18} />
          {(() => { // "v9 editada à mão a partir da v8": the title stays short, where it came from goes to the small line
            const [head, from] = r.label.split(/ a partir d[ae] /);
            return <div className="t">{head}<small>{from ? `de ${from} · ` : ""}{when(r.at)}{r.edits ? ` · ${r.edits} alteraç${r.edits > 1 ? "ões" : "ão"}` : ""}
              {r.current ? <b className="vb ok"> · atual</b> : r.approved ? <b className="vb"> · aprovada</b> : null}</small></div>;
          })()}
          {!r.current && !isDemo() && <button className="rv-btn quiet rst" disabled={!can} onClick={(e) => { e.stopPropagation(); onRestore(r.rev); }}>Restaurar</button>}
        </div>
      ))}
      <div className="rv-hint" style={{ padding: 6 }}>Restaurar cria uma nova versão (v{job.rev + 1}) a partir da escolhida. Nada é apagado.</div>
    </div>
  );
}

const dots = (k: number, of: number) => (
  <span className="prog3">{Array.from({ length: of }, (_, i) => <i key={i} className={i < k ? "on" : ""} />)}</span>
);

/** Pops out of the brain icon; closes on any click outside. Only real data: what this version used / what was recorded. */
function LearnPopover({ pop, anchor, onClose, onAll, onApply }: {
  pop: LearnPop; anchor: HTMLElement | null; onClose: () => void; onAll: () => void; onApply: (op: EditOp) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    window.addEventListener("mousedown", down, true);
    return () => window.removeEventListener("mousedown", down, true);
  }, [onClose]);
  const r = anchor?.getBoundingClientRect();
  const pos = r ? { top: r.bottom + 10, right: Math.max(8, window.innerWidth - r.right - 6) } : { top: 52, right: 8 };
  return (
    <div className="lpop" ref={ref} style={pos}>
      {pop.kind === "gen" ? (
        <>
          <h4><Icon name="psychology" size={18} style={{ color: "var(--amber)" }} />O que o FAROL fez na v{pop.rev}</h4>
          {pop.notes.map((n, i) => (
            <div key={i} className="li2"><Icon name={n.applied.length ? "task_alt" : "edit_note"} size={17} style={{ color: "var(--dim)" }} />
              <div>“{n.text.length > 90 ? `${n.text.slice(0, 88)}…` : n.text}”<small>{n.applied.length ? `Aplicado: ${n.applied.join("; ")}` : "Enviada ao roteiro"}</small></div></div>
          ))}
          {pop.labels.map((l) => <div key={l} className="li2"><Icon name="auto_awesome" size={17} style={{ color: "var(--accentInk)" }} /><div>{l}<small>hábito aprendido, aplicado nesta versão</small></div></div>)}
          {(pop.suggestions || []).map((s) => (
            <div key={s.id} className="li2"><Icon name="lightbulb" size={17} style={{ color: "var(--amber)" }} />
              <div>{s.label_pt}<small><button className="rv-btn quiet" style={{ height: 22, padding: "0 6px" }} onClick={() => onApply(s.op)}>Aplicar</button> sugestão, nunca automática</small></div></div>
          ))}
          <div className="rv-hint" style={{ marginTop: 6 }}>O FAROL registra o que você decidiu quando você aprova. Uma mudança vira hábito depois de se repetir em 3 correções e 2 reels.</div>
        </>
      ) : (
        <>
          <h4><Icon name="psychology" size={18} style={{ color: "var(--amber)" }} />O FAROL aprendeu com esta revisão</h4>
          <div className="rv-hint" style={{ marginBottom: 6 }}>{pop.msg.replace(/^aprendizado:\s*/, "").replace(/^./, (c) => c.toUpperCase())}. Uma mudança só vira hábito depois de se repetir em reels parecidos.</div>
          {pop.prefs.slice(0, 5).map((p) => (
            <div key={p.id} className="li2"><Icon name={p.on ? "auto_awesome" : "do_not_disturb_on"} size={17} style={{ color: "var(--dim)" }} />
              <div>{p.label_pt}<small style={{ color: "var(--accentInk)" }}>Virou hábito {dots(Math.min(p.evidence.count, pop.min), pop.min)} {p.evidence.count} vezes em {p.evidence.reels} reels</small></div></div>
          ))}
          {!pop.prefs.length && <div className="li2"><Icon name="hourglass_empty" size={17} style={{ color: "var(--dim)" }} /><div>Nenhum hábito ainda<small>as decisões ficam anotadas até se repetirem</small></div></div>}
        </>
      )}
      <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 6 }}><button className="rv-btn quiet" onClick={onAll}>Ver tudo</button></div>
    </div>
  );
}

function LearnDrawer({ id, onClose, onApply, toast }: { id: string; onClose: () => void; onApply: (op: EditOp) => void; toast: (s: string, tone?: "ok" | "bad") => void }) {
  const [l, setL] = useState<LearnList | null>(null);
  const load = useCallback(() => studio.learn(id).then(setL).catch((e: Error) => toast(e.message, "bad")), [id, toast]);
  useEffect(() => { void load(); }, [load]);
  const use = { default: "aplicado em reels novos", suggestion: "só sugestão", prompt: "regra do texto do post", info: "só anotado" };
  return (
    <aside className="rv-panel drawer">
      <div className="phead"><h3><Icon name="psychology" size={17} />O que o FAROL aprendeu</h3><span style={{ flex: 1 }} /><button className="rv-ib" onClick={onClose}><Icon name="close" size={18} /></button></div>
      <div className="rv-hint" style={{ padding: "8px 10px" }}>Aprende sozinho com cada versão aprovada ({l ? `${l.signals} decisões de ${l.reels} reels` : "…"}). Uma mudança só vira hábito depois de se repetir em {l?.rules?.min_count ?? 3}+ correções e {l?.rules?.min_reels ?? 2}+ reels parecidos. Desligue o que estiver errado.</div>
      <div className="scroll">
        {(l?.suggestions || []).map((s) => (
          <div key={s.id} className="pref"><b>{s.label_pt}</b><button className="rv-btn" onClick={() => onApply(s.op)}>Aplicar</button><small>sugestão para este reel, nunca automática</small></div>
        ))}
        {l?.prefs.map((p) => (
          <div key={p.id} className="pref"><b>{p.label_pt}</b>
            <button className={`switch${p.on ? " on" : ""}`} title={p.on ? "Desligar" : "Ligar"} onClick={() => studio.learnSet(p.id, !p.on).then(() => load()).catch((e: Error) => toast(e.message, "bad"))} />
            <small>{p.evidence.count} vezes em {p.evidence.reels} reels · {use[p.use] || p.use}</small>
            <div className="ctx">{Object.entries(p.context || {}).map(([k, v]) => <span key={k} className="badge">{v}</span>)}</div></div>
        ))}
        {l && !l.prefs.length && <div className="empty">Nada aprendido ainda. Cada aprovação conta.</div>}
      </div>
    </aside>
  );
}

function ApprovePanel({ id, job, onClose, onSeek }: { id: string; job: Job; onClose: () => void; onSeek: (t: number) => void }) {
  const [checks, setChecks] = useState<Check[] | null>(null);
  const [err, setErr] = useState("");
  const [sent, setSent] = useState(false);
  useEffect(() => { if (job.state === "review") studio.checks(id).then((r) => setChecks(r.checks)).catch((e: Error) => setErr(e.message)); }, [id, job.state]);
  const deliver = job.stages.find((s) => s.name === "deliver");
  const go = async () => { setErr(""); try { await studio.action(id, "approve", job.rev); setSent(true); } catch (e) { setErr((e as Error).message); } };
  const icon = (c: Check) => (c.ok ? ["check_circle", "var(--ok)"] : c.level === "info" ? ["info", "var(--dim)"] : ["warning", "var(--warn)"]);
  const [okOpen, setOkOpen] = useState(false);
  const probs = (checks || []).filter((c) => !c.ok);
  const oks = (checks || []).filter((c) => c.ok);
  const row = (c: Check) => { const [ic, col] = icon(c); return (
    <div className="row" key={c.id} style={{ cursor: c.t != null ? "pointer" : undefined }} onClick={() => c.t != null && onSeek(c.t)}>
      <span style={{ color: col }}><Icon name={ic} size={15} /></span><div>{c.label}<small>{c.detail}</small></div></div>); };
  const running = BUSY.has(job.state) && !!deliver;
  // the render finished: the header now has the download button, so the panel closes (it used to stay on "Na fila…")
  useEffect(() => { if (sent && job.state === "done") onClose(); }, [sent, job.state, onClose]);
  useEffect(() => { if (sent && job.state === "failed") { setSent(false); setErr(job.error?.message || "A renderização falhou."); } }, [sent, job.state, job.error]);
  return (
    <div className="rv-pop">
      <div style={{ fontWeight: 700, marginBottom: 6 }}>{running || sent ? `Exportando a v${job.rev}` : `Aprovar a v${job.rev}`}</div>
      {!running && !sent && (
        <>
          {!checks && !err && <p className="rv-hint">Conferindo…</p>}
          {probs.map(row)}
          {oks.length > 0 && (
            <div className="row okrow" style={{ cursor: "pointer" }} onClick={() => setOkOpen((x) => !x)} title={okOpen ? "Esconder" : "Ver as verificações"}>
              <span style={{ color: "var(--ok)" }}><Icon name="check_circle" size={15} /></span>
              <div>{oks.length === 1 ? "1 verificação ok" : `${oks.length} verificações ok`}</div><Icon name={okOpen ? "expand_less" : "expand_more"} size={16} /></div>
          )}
          {okOpen && oks.map(row)}
          <p className="rv-hint" style={{ margin: "8px 0" }}>Exporta o vídeo final em 1080p e o FAROL anota o que você decidiu. Envio ao Google Drive ainda não existe.</p>
        </>
      )}
      {(running || sent) && (
        <>
          <div className="row"><span className="spin" /><div>{job.waiting || (deliver?.status === "running" ? "Exportando em 1080p…" : "Na fila…")}<small>Pode fechar este painel; o status aparece no topo.</small></div></div>
          <div className="prog"><i style={{ width: deliver?.status === "running" ? "60%" : "10%" }} /></div>
        </>
      )}
      {err && <p style={{ color: "var(--bad)", margin: "6px 0" }}>{err}</p>}
      <div style={{ display: "flex", gap: 6, justifyContent: "flex-end", marginTop: 6 }}>
        <button className="rv-btn quiet" onClick={onClose}>{running || sent ? "Fechar" : "Cancelar"}</button>
        {!running && !sent && <button className="rv-btn primary" disabled={!checks} onClick={go}>Aprovar e exportar</button>}
      </div>
    </div>
  );
}

function DownloadFinal({ id, rel, name }: { id: string; rel: string; name: string }) {
  const [busy, setBusy] = useState(false);
  const get = async () => {
    setBusy(true);
    try {
      const u = URL.createObjectURL(await mediaBlob(id, rel));
      const a = document.createElement("a");
      a.href = u; a.download = name; a.click();
      window.setTimeout(() => URL.revokeObjectURL(u), 10000);
    } finally { setBusy(false); }
  };
  return <button className="rv-btn primary" disabled={busy} onClick={get}><Icon name="download" size={16} />{busy ? "Baixando…" : "Baixar vídeo final"}</button>;
}
