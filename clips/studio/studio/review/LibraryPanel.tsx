/** Library (refino draft): one panel with icon tabs. Avançado: Mídia, Áudio, Texto, Elementos, Transições, Legendas,
 * Filtros, Ajustes | Roteiro, Notas, Publicação, Capa. Editar: Mídia, Transições, Elementos (on/off) | Roteiro, Notas,
 * Capa. Everything here is an engine op or route: insert_shot / swap, media upload, set_music, add_text, add_element,
 * set_transition, set_text_style, set_color, set_script, notes, post.txt, capa. */
import { isDemo, DEMO_NOTE } from "../../lib/demo";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  mediaBlob, mediaJson, studio, type AudioItem, type CapaResult, type Catalog, type EditOp, type ElementItem, type Job, type LutItem,
  type Note, type PlayerManifest,
} from "../api";
import { Icon } from "../ui";
import { clamp, fmt, fmt1, Seg, Switch, type Sel } from "./controls";
import EpidemicPanel from "./EpidemicPanel";
import { uploads } from "./uploadTray";
import ScriptEditor from "./ScriptEditor";
import { audioDrag, musAfter, musSel, selMus, selSfx, type Mode } from "./Timeline";
import { frames, libDrag } from "./frames";
import { apply, applyAll, dropLength, isRefused } from "./tlcore";
import { DRAG_EL, DRAG_FX, DRAG_LUT, DRAG_MEDIA, DRAG_MUSIC, DRAG_TEXT, DRAG_TRANS, srcName, TEXT_PRESETS, textFields, TRANS, type OnMenu } from "./util";
import { cssRatio } from "./frame";

const LIB: [string, string, string][] = [ // kit: the AQTS tabs (elements, transitions, LUT filters, script, notes, post, cover) are not here
  ["audio", "music_note", "Áudio"], ["texto", "title", "Texto"], ["legendas", "closed_caption", "Legendas"], ["efeitos", "auto_awesome", "Efeitos"],
  ["ajustes", "tune", "Ajustes"], ["midia", "perm_media", "Mídia"],
];
/** The element groups come from the library in English: shown in Portuguese, the ids are kept. */
const GROUP_PT: Record<string, string> = {
  "House: AQTS": "Casa AQTS", "Stamps, arrows & highlights": "Selos e setas", "Numbers & stats": "Números e dados", Elements: "Elementos",
  "Kinetic type": "Texto animado", "Titles & hooks": "Títulos e ganchos", "CTA & social": "Chamadas e redes", "End cards & logo": "Finais e logo",
  "Lower thirds & tags": "Etiquetas e lugares", "Explainer & documentary": "Explicativos", "Overlays & texture": "Texturas e luz", Outros: "Outros",
};
const groupPt = (g: string) => GROUP_PT[g] ?? g;
/** "AQTS house style before/after corner labels" -> "Before/after corner labels": the prefix says nothing on every tile. */
const tileName = (label: string) => { const n = label.replace(/^AQTS house style[:\s-]*/i, "").trim(); return n ? n[0].toUpperCase() + n.slice(1) : label; };
const EDIT_LIB = ["midia", "transicoes", "elementos", "|", "roteiro", "notas", "capa"];
export const libTabs = (mode: Mode) => (mode === "edit" ? LIB.filter((x) => EDIT_LIB.includes(x[0])) : LIB);

/** Job files as object URLs (thumbnails of LUTs / elements), revoked on change. */
function useBlobs(id: string, rels: string[]): Record<string, string> {
  const [m, setM] = useState<Record<string, string>>({});
  const key = rels.join("|");
  useEffect(() => {
    let alive = true;
    const made: string[] = [];
    Promise.all(rels.map(async (r) => { try { const u = URL.createObjectURL(await mediaBlob(id, r)); made.push(u); return [r, u] as const; } catch { return null; } }))
      .then((p) => { if (alive) setM(Object.fromEntries(p.filter(Boolean) as [string, string][])); });
    return () => { alive = false; made.forEach((u) => URL.revokeObjectURL(u)); };
  }, [id, key]); // eslint-disable-line react-hooks/exhaustive-deps
  return m;
}

const search = (q: string, setQ: (s: string) => void, ph: string) => (
  <label className="field" style={{ flex: 1 }}><Icon name="search" size={15} style={{ color: "var(--faint)" }} />
    <input placeholder={ph} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.stopPropagation()} /></label>
);

export default function LibraryPanel(props: {
  id: string; mode: Mode; job: Job; rev: number; man: PlayerManifest; catalog: Catalog | null; thumbs: Record<string, string>; notes: Note[];
  setNotes: (n: Note[]) => void; readOnly: boolean; busy: boolean; t: number; now: () => number; edit: (ops: EditOp[]) => void;
  sel: Sel; setSel: (s: Sel) => void; lib: string; setLib: (l: string) => void; luts: LutItem[]; seek: (t: number) => void;
  onGen: () => void; onAdded: (src: string, entry: PlayerManifest["sources"][string]) => void; capa: CapaState;
  toast: (s: string, tone?: "ok" | "bad") => void; onSaved: () => void; epoch: number; go: (w: string) => void;
  /** Library drag started: fetch the source's proxy now (player.preload), so it's ready on drop. */
  preload?: (src: string) => void;
  /** Right-click on a media tile (the editor owns the menu). */
  onMenu?: OnMenu;
}) {
  const { mode, lib, setLib } = props;
  const tabs = libTabs(mode);
  const cur = tabs.some((x) => x[0] === lib) ? lib : "midia";
  const up = useUploader(props);
  // files dragged in from the desktop land in Mídia from any tab; the panel is outlined while they hover
  const [over, setOver] = useState(false);
  const [audioDrop, setAudioDrop] = useState<{ n: number; files: File[] }>({ n: 0, files: [] }); // audio files dropped from the desktop: the Áudio tab sends them
  const depth = useRef(0);
  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer.types).includes("Files");
  return (
    <div className={`lib-root${over ? " dropping" : ""}`}
      onDragEnter={(e) => { if (hasFiles(e)) { depth.current++; setOver(true); } }}
      onDragOver={(e) => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; } }}
      onDragLeave={(e) => { if (hasFiles(e) && --depth.current <= 0) { depth.current = 0; setOver(false); } }}
      onDrop={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault(); depth.current = 0; setOver(false);
        const files = Array.from(e.dataTransfer.files);
        const sound = mode === "adv" ? files.filter((f) => AUDIO_OK.test(f.name)) : [];
        const rest = files.filter((f) => !sound.includes(f));
        if (sound.length) { setLib("audio"); setAudioDrop((d) => ({ n: d.n + 1, files: sound })); }
        if (rest.length) { if (!sound.length) setLib("midia"); void up.run(rest); }
      }}>
      <div className="itabs">
        {tabs.map(([k, i, n], j) => k === "|" ? <span key={j} className="vsep" /> : (
          <button key={k} className={k === cur ? "on" : ""} title={n} onClick={() => setLib(k)}><Icon name={i} size={21} /><span className="tl">{n}</span></button>
        ))}
      </div>
      <div style={{ flex: 1, display: "flex", minHeight: 0 }}>
        {cur === "midia" && <Midia {...props} up={up} />}
        {cur === "audio" && <MusicLib {...props} dropped={audioDrop} />}
        {cur === "texto" && <Texto {...props} />}
        {cur === "elementos" && (mode === "edit" ? <LookSwitches {...props} /> : <Elementos {...props} />)}
        {cur === "transicoes" && <Transicoes {...props} />}
        {cur === "legendas" && <Legendas {...props} />}
        {cur === "filtros" && <Filtros {...props} />}
        {cur === "efeitos" && <Efeitos {...props} />}
        {cur === "ajustes" && <Ajustes {...props} />}
        {cur === "roteiro" && <div className="libmain"><ScriptEditor man={props.man} cur={props.man.vo.findIndex((v) => !v.off && props.t >= v.t0 - 0.05 && props.t <= v.t1 + 0.3)}
          ro={props.readOnly} busy={props.busy} epoch={props.epoch} onSeek={props.seek} edit={props.edit} /></div>}
        {cur === "notas" && <Notas {...props} />}
        {cur === "publicacao" && <Publicacao {...props} />}
        {cur === "capa" && <Capa {...props} />}
      </div>
    </div>
  );
}
type LP = Parameters<typeof LibraryPanel>[0];

/** A double-click on a tile or "+" fires two clicks within ~300 ms: they count as one add. A deliberate second press is a
 *  second add (CapCut), whatever the engine is still doing with the first: edits queue (HANDS-ON-3 N1). */
let lastAdd = 0;
const once = (): boolean => { const n = performance.now(); if (n - lastAdd < 300) return false; lastAdd = n; return true; };

/** Importing: one file after another with a progress line; the Importar button and desktop drops share this path. */
const OK_FILE = /\.(jpe?g|png|heic|mp4|mov)$/i;
type Uploader = { text: string; run: (files: File[]) => Promise<void>; added: number };
function useUploader(props: LP): Uploader {
  const cur = useRef(props); // always the latest props: onAdded must see the manifest the previous file produced
  cur.current = props;
  const [text, setText] = useState("");
  const [added, setAdded] = useState(0);
  const busy = useRef(false);
  const run = async (files: File[]) => {
    const { id, toast, readOnly } = cur.current;
    if (readOnly) { if (isDemo()) toast(DEMO_NOTE, "ok"); else toast("Esta versão é só para ver. Edite a versão atual para importar mídia.", "bad"); return; }
    if (busy.current || uploads.busy()) {
      const again = files.find((f) => uploads.has(f));
      toast(again ? `${again.name}: ${uploads.again(again)}` : "Já há um envio em andamento: veja o quadro de envios no canto da tela. Envie o próximo quando ele terminar.", "bad");
      return;
    }
    const ok = files.filter((f) => OK_FILE.test(f.name));
    const bad = files.filter((f) => !OK_FILE.test(f.name));
    if (bad.length) toast(`${bad.slice(0, 3).map((f) => f.name).join(", ")}${bad.length > 3 ? ` e mais ${bad.length - 3}` : ""}: tipo não aceito. Use JPG, PNG, HEIC, MP4 ou MOV.`, "bad");
    if (!ok.length) return;
    busy.current = true;
    let done = 0;
    for (const [i, f] of ok.entries()) {
      const label = ok.length > 1 ? `Enviando ${i + 1} de ${ok.length}` : `Enviando ${f.name}`;
      setText(`${label}…`);
      const k = uploads.start(f); // the corner card (bar, MB, time left) shows from every tab
      if (!k) { toast(`${f.name}: ${uploads.again(f)}`, "bad"); continue; }
      try {
        // a real percentage (Tiago 2026-12-05: a big video showed only "Enviando…"); then the engine prepares it
        const r = await studio.upload(id, f, (n, total) => { uploads.progress(k, n); setText(n >= total ? `${label}: preparando…` : `${label}… ${Math.floor((n / total) * 100)}%`); });
        uploads.preparing(k);
        const m = await studio.addMedia(id, r.file, f.name);
        uploads.done(k, m.existing ? "Esta mídia já estava no reel." : "Pronto: em Mídia → Enviadas por mim. Arraste para a linha do tempo.");
        cur.current.onAdded(m.item.id, m.player);
        setAdded((n) => n + 1);
        done++;
        if (ok.length === 1) toast(m.existing ? "Esta mídia já estava no reel." : `${f.name} adicionada. Arraste para a linha do tempo.`, "ok");
      } catch (e) { uploads.failed(k, `Não foi: ${(e as Error).message}`); toast(`${f.name}: ${(e as Error).message}`, "bad"); }
    }
    if (ok.length > 1 && done) toast(`${done} de ${ok.length} mídias adicionadas. Arraste para a linha do tempo.`, "ok");
    busy.current = false;
    setText("");
  };
  return { text, run, added };
}

/** Hover-scrub a clip's tile: the frame under the cursor (filmstrip frames from the player's proxy, frames.ts). */
function Scrub({ src, dur, onEnter }: { src: string; dur: number; onEnter: () => void }) {
  const cv = useRef<HTMLCanvasElement>(null);
  const at = useRef<number | null>(null);
  const paint = () => {
    const c = cv.current;
    if (!c || at.current == null) return;
    const f = frames.get(src, at.current * dur);
    const g = c.getContext("2d");
    if (!g || !f) return;
    c.width = c.clientWidth; c.height = c.clientHeight;
    const sc = Math.max(c.width / f.width, c.height / f.height);
    const w = f.width * sc; const h = f.height * sc;
    g.drawImage(f, (c.width - w) / 2, (c.height - h) / 2, w, h);
    g.fillStyle = "#E46C14"; g.fillRect(at.current * c.width - 1, 0, 2, c.height);
  };
  useEffect(() => frames.on(paint)); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <canvas ref={cv} className="scrub" onMouseEnter={onEnter}
      onMouseMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); at.current = Math.min(0.999, Math.max(0, (e.clientX - r.left) / r.width)); e.currentTarget.style.opacity = "1"; paint(); }}
      onMouseLeave={(e) => { at.current = null; e.currentTarget.style.opacity = "0"; }} />
  );
}

function Midia({ man, catalog, thumbs, edit, readOnly, t, preload, onMenu, up, setSel, toast }: LP & { up: Uploader }) {
  const [sub, setSub] = useState<"proj" | "mine">("proj");
  const [q, setQ] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const seen = useRef(up.added);
  useEffect(() => { if (up.added !== seen.current) { seen.current = up.added; setSub("mine"); } }, [up.added]);
  const mine = new Set((catalog?.items || []).filter((x) => (x as { added_by?: string }).added_by && !(x as { gap?: boolean }).gap).map((x) => x.id));
  const all = Object.entries(man.sources).filter(([sid, x]) => !x.gap && (sub === "mine") === mine.has(sid)) // the black "Vazio" is not media
    .filter(([sid]) => !q || srcName(man, sid).toLowerCase().includes(q.toLowerCase()));
  const used = (sid: string) => man.shots.some((s) => s.src === sid);
  const kAt = man.shots.findIndex((s) => t < s.t1);
  const insertAt = kAt < 0 ? man.shots.length : kAt + 1;
  /** The "+": exactly a drop on the cut after the playhead's scene (Timeline libDrop): same length, same ripple, same refusal. */
  const addAt = (sid: string) => {
    if (!once()) return;
    const op: EditOp = { op: "insert_shot", at: insertAt, src: sid, d: dropLength(man, sid), ripple: true };
    const r = apply(man, op);
    if (r && !isRefused(r) && insertAt >= man.shots.length && r.shots.length <= man.shots.length) {
      toast("O vídeo termina junto com a narração: não cabe uma cena depois da última. Mova o cursor para antes do fim ou solte a mídia num corte.", "bad");
      return;
    }
    edit([op]);
    setSel({ kind: "vid", k: insertAt });
  };
  return (
    <div className="libwrap">
      <div className="sub">
        <button className={sub === "proj" ? "on" : ""} onClick={() => setSub("proj")}>Mídia do reel<b>{Object.values(man.sources).filter((x) => !x.gap).length - mine.size}</b></button>
        <button className={sub === "mine" ? "on" : ""} onClick={() => setSub("mine")}>Enviadas por mim<b>{mine.size}</b></button>
      </div>
      <div className="libmain">
        <div className="libtool">
          <button className="rv-btn main" disabled={readOnly || !!up.text} title="Importar mídia (vários arquivos, ou arraste do computador)" onClick={() => file.current?.click()}><Icon name="upload" size={16} />Importar</button>
          <input ref={file} type="file" multiple accept=".jpg,.jpeg,.png,.heic,.mp4,.mov" hidden
            onChange={(e) => { const fs = Array.from(e.target.files || []); e.target.value = ""; if (fs.length) void up.run(fs); }} />
          {search(q, setQ, "Buscar mídias…")}
        </div>
        {up.text && <div className="rv-hint" style={{ padding: "0 10px 6px", display: "flex", gap: 6, alignItems: "center" }}><span className="spin" />{up.text}</div>}
        <div className="scroll">
          <div className="grid">
            {all.map(([sid, s]) => (
              <div key={sid} className="tile" draggable={!readOnly} title={`${srcName(man, sid)}: arraste para a linha do tempo (entre duas cenas para adicionar, no meio de uma cena para trocar)`}
                onDragStart={(e) => {
                  e.dataTransfer.setData(DRAG_MEDIA, sid); e.dataTransfer.effectAllowed = "copy";
                  libDrag.src = sid; preload?.(sid);
                  const im = (e.currentTarget as HTMLElement).querySelector(".im") as HTMLElement | null;
                  if (im) e.dataTransfer.setDragImage(im, 24, 24);
                }}
                onDragEnd={() => { libDrag.src = null; }}
                onContextMenu={(e) => { if (!onMenu) return; e.preventDefault(); onMenu({ on: "media", src: sid }, e.clientX, e.clientY); }}>
                <div className="im" style={{ aspectRatio: "1", backgroundImage: thumbs[sid] ? `url(${thumbs[sid]})` : undefined }}>
                  {s.kind === "clip" && s.dur ? <Scrub src={sid} dur={s.dur} onEnter={() => preload?.(sid)} /> : null}
                  {used(sid) && <span className="tag">na edição</span>}
                  {s.kind === "clip" && s.dur ? <span className="dur num">{fmt(s.dur)}</span> : null}
                  <button className="add" title={`Adicionar depois da cena ${insertAt} (o mesmo que soltar no corte seguinte)`}
                    onClick={(e) => { e.stopPropagation(); addAt(sid); }}><Icon name="add" size={16} /></button>
                </div>
                <div className="nm">{srcName(man, sid)}</div>
              </div>
            ))}
          </div>
          {!all.length && <div className="empty">{sub === "mine" ? "Nada enviado ainda. Use Importar ou arraste arquivos (JPG, PNG, MP4, MOV)." : "Nenhuma mídia."}</div>}
          <div className="rv-hint" style={{ padding: "0 10px 10px" }}>Arraste para uma cena para trocar, ou para um corte na linha do tempo para adicionar. Os arquivos originais nunca são alterados.</div>
        </div>
      </div>
    </div>
  );
}

/** The Áudio tab: the gallery of everything a music block may play (library music, calm sound effects, the files sent
 *  to this edition, the person's favourites) with search, filters, listening, stars, "Importar" and drops from the
 *  desktop. "+" adds the sound at the playhead as one more clip (CapCut); the swap button replaces the selected block. */
const AUDIO_OK = /\.(mp3|wav|m4a|aac|ogg)$/i;
const AUDIO_MAX_MB = 60;
const AUDIO_PAGE = 120;
type ATab = "music" | "sfx" | "upload" | "fav" | "epidemic" | "found";
// kit (Phill 2026-12-09): his own sounds first ("the ones you found are all terrible"), the found ones still there to pick
const ATABS: [ATab, string][] = [["sfx", "Seus sons"], ["fav", "Favoritos"], ["music", "Músicas"], ["found", "Encontrados"]];
const MINE = "Seus sons";
const MOOD_PT: Record<string, string> = {
  church: "Igreja", vlog: "Vlog", "real-estate": "Institucional", piano: "piano", "ambient-bed": "ambiente", "cinematic-build": "crescendo",
  strings: "cordas", acoustic: "acústica", upbeat: "animada", chill: "calma", lofi: "lo-fi", corporate: "corporativa", "luxury-house": "elegante",
  cinematic: "cinematográfica", electronic: "eletrônica", travel: "viagem", whoosh: "Sopro", swoosh: "Passagem", pop: "Pop", ui: "Clique", bell: "Sino", riser: "Subida", transition: "Transição",
  paper: "Papel", ambience: "Ambiente", impact: "Impacto",
};
const moodPt = (m: string | null) => (m ? m.split("/").map((x) => MOOD_PT[x] ?? x).join(" · ") : "");
const ENERGY_PT: Record<string, string> = { low: "Calma", medium: "Média", high: "Animada" };
/** One honest line about what the person may do with the sound. */
function licence(it: AudioItem): string {
  if (it.kind === "upload") return "Enviado por você · confira se pode usar este áudio";
  if (!it.license) return it.group || ""; // kit: where the sound comes from (Seus sons / Encontrados / Só neste PC)
  const l = it.license || "";
  if (/^CC0/i.test(l)) return "CC0 · uso livre, sem crédito";
  if (/^CC-BY/i.test(l)) return `${l} · uso livre com crédito (o FAROL já inclui)`;
  if (/mixkit/i.test(l)) return "Licença Mixkit · uso livre, sem crédito";
  return l || "Licença não informada";
}

function MusicLib({ id, man, edit, readOnly, toast, sel, setSel, now, dropped }: LP & { dropped: { n: number; files: File[] } }) {
  const [list, setList] = useState<AudioItem[] | null>(null);
  const demo = isDemo(); // demo visitor: no Epidemic search (outside API), no sending / favouriting / removing files
  const [tab, setTab] = useState<ATab>("sfx");
  const [playing, setPlaying] = useState<string | null>(null);
  const [loading, setLoading] = useState<string | null>(null); // a preview that is being fetched (the button shows it at once)
  const [q, setQ] = useState("");
  const [style, setStyle] = useState("");
  const [energy, setEnergy] = useState("");
  const [len, setLen] = useState("");
  const [more, setMore] = useState(1);
  const [sending, setSending] = useState("");
  const au = useRef<HTMLAudioElement | null>(null);
  const gen = useRef(0); // every play / stop bumps it: an answer that arrives after a newer click is dropped, never played
  const url = useRef<string | null>(null);
  const pick = useRef<HTMLInputElement>(null);
  const busy = useRef(false);
  useEffect(() => { studio.audio(id).then((r) => setList(r.items)).catch(() => setList([])); }, [id]);
  useEffect(() => () => { gen.current++; au.current?.pause(); au.current = null; if (url.current) URL.revokeObjectURL(url.current); }, []);
  useEffect(() => { setStyle(""); setEnergy(""); setLen(""); setMore(1); stopPreview(); }, [tab]); // eslint-disable-line react-hooks/exhaustive-deps
  const used = new Set(man.music.map((b) => b.asset));
  const selK = sel?.kind === "mus" && !selSfx(sel) && man.music[selMus(sel)] ? selMus(sel) : man.music.length === 1 ? 0 : -1; // the block a swap replaces

  /** Stops whatever the gallery is playing or fetching, whatever state it is in (one preview at a time, always stoppable). */
  function stopPreview() {
    gen.current++;
    const a = au.current;
    au.current = null;
    if (a) { a.onended = null; a.pause(); }
    setPlaying(null);
    setLoading(null);
  }
  const play = async (m: AudioItem) => {
    if (playing === m.id || loading === m.id) { stopPreview(); return; } // the same button again = stop (also while it is still loading)
    stopPreview();
    if (!m.file) { toast("Este áudio não pode ser ouvido aqui, mas pode ser usado no vídeo.", "bad"); return; }
    const my = gen.current;
    setLoading(m.id);
    try {
      const blobUrl = URL.createObjectURL(await mediaBlob(id, m.file));
      if (gen.current !== my) { URL.revokeObjectURL(blobUrl); return; } // a newer click came first
      if (url.current) URL.revokeObjectURL(url.current);
      url.current = blobUrl;
      const a = new Audio(blobUrl);
      au.current = a;
      a.onended = () => { if (au.current === a) { au.current = null; setPlaying(null); } };
      await a.play();
      if (gen.current !== my) { a.pause(); return; }
      setLoading(null);
      setPlaying(m.id);
    } catch { if (gen.current === my) { stopPreview(); toast("Não consegui tocar este áudio.", "bad"); } }
  };
  /** A star on (or off) a gallery item: shown at once, put back with a toast if saving fails. Also used by the
   *  Epidemic Sound tab (Tiago, 2026-12-05) for a hit already in the library. */
  const setFav = (aid: string, on: boolean) => {
    setList((L) => (L || []).map((x) => (x.id === aid ? { ...x, fav: on } : x)));
    studio.audioFav(id, aid, on).catch(() => { setList((L) => (L || []).map((x) => (x.id === aid ? { ...x, fav: !on } : x))); toast("Não consegui salvar o favorito.", "bad"); });
  };
  const star = (m: AudioItem) => setFav(m.id, !m.fav);
  const ro = () => { if (readOnly) { if (demo) toast(DEMO_NOTE, "ok"); else toast("Esta versão é só para ver. Edite a versão atual para mudar o áudio.", "bad"); } return readOnly; };
  /** "+": one more clip at the playhead (a reel with no music gets a song as its bed, the whole reel). */
  const add = (m: AudioItem) => {
    if (ro() || !once()) return;
    if (!man.music.length && m.kind !== "sfx") { edit([{ op: "set_music", asset: m.id }]); setSel(musSel(0)); return; }
    const t0 = Math.round(clamp(now(), 0, Math.max(0, man.duration - 0.25)) * 1000) / 1000;
    const ops: EditOp[] = [{ op: "add_music", asset: m.id, t0, ...(m.duration_s ? { dur: m.duration_s } : {}) }];
    const r = applyAll(man, ops);
    if (isRefused(r)) { toast(r.refused, "bad"); return; }
    edit(ops);
    const k = musAfter(man, ops, -1);
    if (k >= 0) setSel(musSel(k));
  };
  const swap = (m: AudioItem) => {
    if (ro() || !once() || selK < 0) return;
    edit([{ op: "set_music", asset: m.id, k: selK }]);
    setSel(musSel(selK));
  };
  /** The blocks of the timeline that play this sound ("bloco 2 (0:12.0 a 0:20.0)"). */
  const usedBy = (m: AudioItem) => man.music.flatMap((b, k) => (b.asset === m.id ? [`bloco ${k + 1} (${fmt1(b.t0)} a ${fmt1(b.t1)})`] : []));
  /** A sent file off the list: refused while a block plays it (says which); the server moves the file to the Studio's
   *  trash folder, it is never erased (an undo that needs it brings it back). */
  const removeUp = async (m: AudioItem) => {
    if (ro()) return;
    const u = usedBy(m);
    if (u.length) { toast(`Este áudio está em uso na linha do tempo: ${u.join(", ")}. Tire ou troque ${u.length === 1 ? "esse bloco" : "esses blocos"} antes de remover o arquivo.`, "bad"); return; }
    if (playing === m.id || loading === m.id) stopPreview();
    try {
      await studio.audioRemove(id, m.id);
      setList((L) => (L || []).filter((x) => x.id !== m.id));
      toast(`"${m.title}" saiu dos Enviados. O arquivo foi para a lixeira do Studio, não foi apagado.`, "ok");
    } catch (e) { toast(e instanceof Error ? e.message : "Não consegui remover o áudio.", "bad"); }
  };
  /** Own files: one after another, checked here first (type, size) and again by the server (real audio). */
  const send = async (files: File[]) => {
    if (ro()) return;
    if (busy.current) { toast("Aguarde: ainda há áudios sendo enviados.", "bad"); return; }
    const bad = files.filter((f) => !AUDIO_OK.test(f.name));
    const big = files.filter((f) => AUDIO_OK.test(f.name) && f.size > AUDIO_MAX_MB * 2 ** 20);
    const ok = files.filter((f) => AUDIO_OK.test(f.name) && f.size <= AUDIO_MAX_MB * 2 ** 20);
    if (bad.length) toast(`${bad.slice(0, 3).map((f) => f.name).join(", ")}: tipo não aceito. Use MP3, WAV, M4A, AAC ou OGG.`, "bad");
    if (big.length) toast(`${big.slice(0, 3).map((f) => f.name).join(", ")}: grande demais (máximo ${AUDIO_MAX_MB} MB).`, "bad");
    if (!ok.length) return;
    busy.current = true;
    let done = 0;
    for (const [i, f] of ok.entries()) {
      setSending(`Enviando ${i + 1} de ${ok.length}…`);
      try {
        const r = await studio.audioUpload(id, f);
        setList((L) => [r.item, ...(L || []).filter((x) => x.id !== r.item.id)]);
        done++;
      } catch (e) { toast(`${f.name}: ${e instanceof Error ? e.message : "o envio falhou"}`, "bad"); }
    }
    busy.current = false;
    setSending("");
    if (done) { setTab("upload"); toast(done === 1 ? "Áudio enviado. Ele está em Enviados: use o + ou arraste para a linha do tempo." : `${done} áudios enviados. Eles estão em Enviados.`, "ok"); }
  };
  useEffect(() => { if (dropped.n) void send(dropped.files); }, [dropped.n]); // eslint-disable-line react-hooks/exhaustive-deps

  // a song rated Não (Phill 2026-12-05): "it should still show up if you search it up, but should not automatically be
  // suggested": listed for a typed search, in Favoritos, or while it is on the timeline
  const inTab = (list || []).filter((m) => (tab === "fav" ? m.fav : tab === "found" ? m.kind === "sfx" && m.group !== MINE : tab === "sfx" ? m.kind === "sfx" && m.group === MINE : m.kind === tab)
    && (!m.rejected || tab === "fav" || !!q.trim() || used.has(m.id)));
  const styles = [...new Set(inTab.map((m) => m.mood).filter((x): x is string => !!x))].sort((a, b) => moodPt(a).localeCompare(moodPt(b)));
  const energies = ["low", "medium", "high"].filter((e) => inTab.some((m) => m.energy === e));
  const lenOk = (d: number | null) => !len || d == null || (len === "s" ? d < 60 : len === "m" ? d >= 60 && d <= 180 : d > 180);
  const ql = q.trim().toLowerCase();
  const shown = inTab.filter((m) => (!ql || `${m.title} ${m.author ?? ""} ${moodPt(m.mood)} ${m.mood ?? ""} ${m.tags.join(" ")}`.toLowerCase().includes(ql))
    && (!style || m.mood === style) && (!energy || m.energy === energy) && lenOk(m.duration_s));
  const page = shown.slice(0, AUDIO_PAGE * more);
  const sel1 = (v: string, set: (s: string) => void, all: string, opts: [string, string][], title: string) => opts.length > 1 && (
    <select className="field" style={{ flex: 1, minWidth: 0, height: 26 }} title={title} value={v} onChange={(e) => { set(e.target.value); setMore(1); }}>
      <option value="">{all}</option>{opts.map(([k, n]) => <option key={k} value={k}>{n}</option>)}
    </select>
  );
  return (
    <div className="libmain">
      {tab !== "epidemic" && <div className="libtool">
        {search(q, (s) => { setQ(s); setMore(1); }, tab === "music" ? "Buscar músicas…" : "Buscar efeitos…")}
        {false && <button className="rv-btn" disabled={!!sending} title="Enviar um áudio do computador (MP3, WAV, M4A, AAC ou OGG, até 60 MB). Também dá para arrastar o arquivo para cá."
          onClick={() => pick.current?.click()}><Icon name="upload" size={16} />{sending || "Importar"}</button>}
        {!demo && <input ref={pick} type="file" multiple accept=".mp3,.wav,.m4a,.aac,.ogg,audio/*" style={{ display: "none" }}
          onChange={(e) => { const f = Array.from(e.target.files || []); e.target.value = ""; if (f.length) void send(f); }} />}
      </div>}
      <div className="phead" style={{ height: 34, padding: "0 8px" }}>
        <div className="tabs">{ATABS.filter(([k]) => !(demo && k === "epidemic")).map(([k, n]) => <button key={k} className={k === tab ? "on" : ""} onClick={() => setTab(k)}>{n}</button>)}</div>
      </div>
      {tab === "epidemic" && <EpidemicPanel id={id} man={man} edit={edit} readOnly={readOnly} sel={sel} setSel={setSel} now={now} toast={toast}
        onLibrary={() => studio.audio(id).then((r) => setList(r.items), () => undefined)}
        favs={new Set((list || []).filter((m) => m.fav).map((m) => m.id))} setFav={setFav} />}
      {tab !== "epidemic" && (styles.length > 1 || energies.length > 1 || tab === "music") && (
        <div className="libtool" style={{ gap: 6, paddingTop: 6 }}>
          {sel1(style, setStyle, tab !== "music" ? "Todos os tipos" : "Todos os estilos", styles.map((s) => [s, moodPt(s)]), tab !== "music" ? "Tipo de efeito" : "Estilo")}
          {sel1(energy, setEnergy, "Qualquer clima", energies.map((e) => [e, ENERGY_PT[e]]), "Clima")}
          {tab === "music" && sel1(len, setLen, "Qualquer duração", [["s", "Até 1 min"], ["m", "1 a 3 min"], ["l", "Mais de 3 min"]], "Duração")}
        </div>
      )}
      {tab !== "epidemic" && <div className="scroll row-list music">
        {list === null && <div className="rv-hint" style={{ padding: 8 }}>Carregando…</div>}
        {list !== null && tab === "music" && !ql && !style && !energy && !len && (
          <div className="li" onClick={() => (ro() ? undefined : man.music.length ? edit([{ op: "set_music", asset: null }]) : toast("A edição já está sem música.", "ok"))}>
            <Icon name="music_off" size={20} style={{ color: "var(--dim)" }} /><div className="t">Sem música<small>tira tudo da faixa Música: ficam a narração e o som dos vídeos</small></div>
            {!man.music.length && <span className="badge ok">na edição</span>}
          </div>
        )}
        {page.map((m) => (
          <div key={m.id} className="li" draggable={!readOnly} title={m.use || undefined}
            onDragStart={(e) => { e.dataTransfer.setData(DRAG_MUSIC, m.id); e.dataTransfer.effectAllowed = "copy"; libDrag.music = m.id; Object.assign(audioDrag, { dur: m.duration_s ?? 0, kind: m.kind, title: m.title }); }}
            onDragEnd={() => { libDrag.music = null; }}>
            <button className="rv-ib" title={playing === m.id ? "Parar" : loading === m.id ? "Carregando… clique para cancelar" : "Ouvir"} onClick={() => void play(m)}>
              <Icon name={playing === m.id ? "stop_circle" : loading === m.id ? "hourglass_top" : "play_circle"} size={22} style={{ color: "var(--accentInk)" }} /></button>
            <div className="t">{m.title}
              <small>{[m.author, moodPt(m.mood), m.energy ? ENERGY_PT[m.energy]?.toLowerCase() : null, m.duration_s ? (m.duration_s < 10 ? `${m.duration_s.toFixed(1)} s` : fmt(m.duration_s)) : null].filter(Boolean).join(" · ")}</small>
              <small style={{ opacity: 0.75 }}>{licence(m)}</small></div>
            {m.rejected && <span className="badge" title="Você marcou Não nesta música na revisão da biblioteca: ela não é sugerida nem posta automaticamente, mas pode ser usada à mão.">Não</span>}
            {used.has(m.id) && <span className="badge ok">na edição</span>}
            {!demo && <button className="rv-ib" title={m.fav ? "Tirar dos favoritos" : "Favoritar"} onClick={() => star(m)}>
              <Icon name="star" size={18} style={{ color: m.fav ? "var(--amber, #FCAC34)" : "var(--faint)", fontVariationSettings: m.fav ? "'FILL' 1" : undefined }} /></button>}
            {selK >= 0 && !used.has(m.id) && <button className="rv-ib" title={man.music.length > 1 ? `Trocar o som do bloco ${selK + 1} por este` : "Trocar a música do vídeo por esta"} onClick={() => swap(m)}><Icon name="swap_horiz" size={19} /></button>}
            {!demo && m.kind === "upload" && <button className="rv-ib" title={used.has(m.id) ? "Em uso na linha do tempo: tire o bloco antes de remover este arquivo" : "Remover dos Enviados (o arquivo vai para a lixeira do Studio, não é apagado)"}
              onClick={() => void removeUp(m)}><Icon name="delete" size={18} style={{ color: used.has(m.id) ? "var(--faint)" : undefined }} /></button>}
            <button className="rv-ib" title={!man.music.length && m.kind !== "sfx" ? "Usar como música do vídeo (ou arraste para a linha do tempo)" : "Adicionar no cursor, como mais um bloco (ou arraste para a linha do tempo)"} onClick={() => add(m)}><Icon name="add" size={19} /></button>
          </div>
        ))}
        {shown.length > page.length && <div className="li" onClick={() => setMore(more + 1)}><Icon name="expand_more" size={20} style={{ color: "var(--dim)" }} /><div className="t">Mostrar mais<small>{shown.length - page.length} restantes</small></div></div>}
        {list !== null && !shown.length && (
          <div className="rv-hint" style={{ padding: "10px 8px" }}>{tab === "upload" && !ql ? "Nenhum áudio enviado nesta edição. Use Importar, ou arraste um arquivo MP3, WAV, M4A, AAC ou OGG para cá."
            : tab === "fav" && !ql ? "Nenhum favorito ainda. Marque a estrela de uma música ou de um efeito para ele aparecer aqui." : "Nada encontrado com esses filtros."}</div>
        )}
        <div className="rv-hint" style={{ padding: "6px 8px" }}>O + põe o som no cursor como mais um bloco; arraste para escolher o lugar e a faixa. Volume, fades e pontos de volume ficam no painel do bloco.</div>
      </div>}
    </div>
  );
}

function Texto({ man, edit, readOnly, t, toast, seek }: LP) {
  const fonts = new Set((man.text_fonts || []).map((f) => f.family));
  const body = man.body ?? man.duration;
  const presets = TEXT_PRESETS.filter((p) => fonts.has(p[1]));
  const fields = textFields;
  const add = (p: (typeof TEXT_PRESETS)[number]) => {
    if (!once()) return;
    if (t >= body - 0.3) { toast("O cursor está perto demais do fim da narração. Mova o cursor para antes para adicionar texto.", "bad"); return; }
    edit([{ op: "add_text", ...fields(p), t0: t, t1: Math.min(body, t + 3) }]);
    seek(Math.min(body - 0.05, t + 0.35)); // the house text fades in (0.25 s): at its own first frame there is nothing to see
  };
  return (
    <div className="libmain">
      <div className="rv-hint" style={{ padding: "8px 10px 0" }}>Clique ou arraste para a linha do tempo. Clicar põe o texto no tempo atual ({fmt(t)}, 3 s). Depois edite o texto e o estilo no painel ao lado.</div>
      <div className="scroll">
        <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fill,minmax(150px,1fr))" }}>
          {presets.map((p) => {
            const [n, f, size, color, sample] = p;
            return (
              <div key={n} className="tile" draggable={!readOnly} onClick={() => add(p)}
                onDragStart={(e) => { const j = fields(p); e.dataTransfer.setData(DRAG_TEXT, JSON.stringify(j)); e.dataTransfer.effectAllowed = "copy"; libDrag.text = j; }}
                onDragEnd={() => { libDrag.text = null; }}>
                <div className="im" style={{ aspectRatio: "16/8" }}><span style={{ fontFamily: `'${f}'`, fontSize: Math.min(30, size / 4), color, fontWeight: 700 }}>{sample}</span>
                  <button className="add" title="Adicionar no cursor" onClick={(e) => { e.stopPropagation(); add(p); }}><Icon name="add" size={16} /></button></div>
                <div className="nm">{n} · {f}</div>
              </div>
            );
          })}
        </div>
        {!presets.length && <div className="empty">Nenhuma fonte disponível.</div>}
      </div>
    </div>
  );
}

function Elementos({ id, man, edit, readOnly, t, toast, sel }: LP) {
  const [list, setList] = useState<ElementItem[] | null>(null);
  // an element layer is selected: a click can swap its graphic (same place, same time) instead of adding another
  const swapId = sel?.kind === "el" && man.layers?.some((x) => x.id === sel.id) ? sel.id : null;
  const [swap, setSwap] = useState(false);
  const [grp, setGrp] = useState("");
  const [q, setQ] = useState("");
  useEffect(() => { studio.elements(id).then((r) => setList(r.elements)).catch(() => setList([])); }, [id]);
  const groups = useMemo(() => [...new Set((list || []).map((x) => x.group || "Outros"))], [list]);
  const g = grp || groups[0] || "";
  const shown = (list || []).filter((x) => (q ? `${x.label} ${x.tags.join(" ")}`.toLowerCase().includes(q.toLowerCase()) : (x.group || "Outros") === g));
  const thumbs = useBlobs(id, shown.map((x) => x.thumb).filter(Boolean) as string[]);
  const body = man.body ?? man.duration;
  const dur = (x: ElementItem) => clamp(x.duration_s || 4, 1, 8);
  const add = (x: ElementItem) => {
    if (!once()) return;
    if (swap && swapId) { edit([{ op: "update_layer", id: swapId, asset: x.id }]); return; }
    if (t >= body - 1) { toast("O cursor está perto demais do fim da narração. Mova o cursor para antes para adicionar um elemento.", "bad"); return; }
    edit([{ op: "add_element", asset: x.id, t0: t, t1: Math.min(body, t + dur(x)) }]);
  };
  return (
    <div className="libwrap">
      <div className="sub">{groups.map((x) => <button key={x} className={x === g && !q ? "on" : ""} title={groupPt(x)} onClick={() => { setGrp(x); setQ(""); }}><span className="sn">{groupPt(x)}</span><b>{(list || []).filter((y) => (y.group || "Outros") === x).length}</b></button>)}</div>
      <div className="libmain">
        <div className="libtool">{search(q, setQ, "Buscar elementos…")}</div>
        {swapId && <div style={{ padding: "0 10px 6px" }}><Seg full value={swap ? "swap" : "add"} onChange={(v) => setSwap(v === "swap")} disabled={readOnly}
          items={[["add", "Adicionar no cursor"], ["swap", "Trocar o elemento selecionado"]]} /></div>}
        <div className="scroll">
          {list === null && <div className="rv-hint" style={{ padding: 10 }}>Carregando…</div>}
          <div className="grid">
            {shown.map((x) => (
              <div key={x.id} className="tile" title={`${tileName(x.label)}${x.use ? ` — ${x.use}` : ""}`} draggable={!readOnly} onClick={() => add(x)}
                onDragStart={(e) => { const j = { asset: x.id, dur: dur(x), label: x.label }; e.dataTransfer.setData(DRAG_EL, JSON.stringify(j)); e.dataTransfer.effectAllowed = "copy"; libDrag.el = j; }}
                onDragEnd={() => { libDrag.el = null; }}>
                <div className="im" style={{ backgroundImage: x.thumb && thumbs[x.thumb] ? `url(${thumbs[x.thumb]})` : undefined }}>
                  {!x.thumb && <Icon name="category" size={30} />}
                  {x.rating === "like" && !shown.every((y) => y.rating === "like") && <span className="fav" title="Favorito"><Icon name="star" size={13} /></span>}
                  <button className="add" title="Adicionar no cursor" onClick={(e) => { e.stopPropagation(); add(x); }}><Icon name="add" size={16} /></button>
                </div>
                <div className="nm">{tileName(x.label)}</div>
              </div>
            ))}
          </div>
          <div className="rv-hint" style={{ padding: "0 10px 10px" }}>Da biblioteca já avaliada. Os que você marcou como "não gostei" nunca aparecem. O FAROL coloca longe dos rostos; ajuste no painel ao lado.</div>
        </div>
      </div>
    </div>
  );
}

function LookSwitches({ man, edit, busy, readOnly }: LP) {
  const items = man.look?.items || [];
  const capsOn = !man.tracks?.text?.hidden;
  return (
    <div className="libmain">
      <div className="rv-hint" style={{ padding: 10 }}>Peças que o FAROL colocou neste reel. Desligue o que não quiser; para trocar ou mover, use Avançado.</div>
      <div className="scroll row-list">
        {items.map((it) => (
          <div key={it.id} className="li" style={{ cursor: "default" }}><Icon name="auto_awesome_motion" size={18} style={{ color: "var(--dim)" }} />
            <div className="t">{it.label}</div><Switch on={it.on} disabled={busy || readOnly} onChange={(on) => edit([{ op: "set_graphic", id: it.id, on }])} /></div>
        ))}
        <div className="li" style={{ cursor: "default" }}><Icon name="closed_caption" size={18} style={{ color: "var(--dim)" }} />
          <div className="t">Legendas</div><Switch on={capsOn} disabled={busy || readOnly} onChange={(on) => edit([{ op: "set_track", track: "text", hidden: !on }])} /></div>
      </div>
    </div>
  );
}

function Transicoes({ man, edit, readOnly, t, toast }: LP) {
  const k = man.shots.length > 1 ? man.shots.reduce((b, s, i) => (i > 0 && Math.abs(s.t0 - t) < Math.abs(man.shots[b].t0 - t) ? i : b), 1) : -1;
  const tiles: [string, string, string][] = [["none", "Corte seco", "horizontal_rule"], ...TRANS.map((x) => [x.type, x.label, x.icon] as [string, string, string])];
  return (
    <div className="libmain">
      <div className="scroll">
        <div className="grid">
          {tiles.map(([type, n, ic]) => (
            <div key={type} className="tile" draggable={!readOnly} onDragStart={(e) => { e.dataTransfer.setData(DRAG_TRANS, type); e.dataTransfer.effectAllowed = "copy"; libDrag.trans = type; }}
              onDragEnd={() => { libDrag.trans = null; }}
              onClick={() => (k > 0 ? edit([{ op: "set_transition", k, type: type === "none" ? null : (type as "dissolve"), dur: 0.5 }]) : toast("Precisa de pelo menos duas cenas: a transição fica num corte entre elas.", "bad"))}>
              <div className="im"><Icon name={ic} size={28} /></div><div className="nm">{n}</div>
            </div>
          ))}
        </div>
        <div className="rv-hint" style={{ padding: "0 10px 10px" }}>Arraste para um corte na linha do tempo, ou clique para usar no corte mais perto do cursor{k > 0 ? ` (cena ${k} → ${k + 1})` : ""}. Só transições calmas, sem efeitos de luz.</div>
      </div>
    </div>
  );
}

const CAP_PRESETS: [string, Record<string, unknown> | null, string, string][] = [
  ["Casa AQTS", null, "Montserrat", "#FFFFFF"], ["Serifada", { font: "Playfair Display" }, "Playfair Display", "#FFFFFF"],
  ["Bebas", { font: "Bebas Neue" }, "Bebas Neue", "#FFFFFF"], ["Destaque âmbar", { color: "#FCAC34" }, "Montserrat", "#FCAC34"],
];
function Legendas({ man, edit, busy, readOnly }: LP) {
  const fonts = new Set((man.text_fonts || []).map((f) => f.family));
  const on = !man.tracks?.text?.hidden;
  const sample = man.captions.chunks[0]?.lines.join(" ").slice(0, 22) || "LEGENDA";
  return (
    <div className="libmain">
      <div className="libtool"><span className="lbl" style={{ flex: 1 }}>Legendas da narração (geradas pelo FAROL)</span><span className="lbl">Mostrar</span>
        <Switch on={on} disabled={busy || readOnly} onChange={(x) => edit([{ op: "set_track", track: "text", hidden: !x }])} /></div>
      <div className="scroll">
        <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fill,minmax(150px,1fr))" }}>
          {CAP_PRESETS.filter((p) => fonts.has(p[2])).map(([n, f, font, color]) => (
            <div key={n} className="tile" onClick={() => edit([f ? { op: "set_text_style", target: "captions", ...f } as EditOp : { op: "set_text_style", target: "captions", reset: true }])}>
              <div className="im" style={{ aspectRatio: "16/8" }}><span style={{ fontFamily: `'${font}'`, fontSize: 14, color, fontWeight: 700, letterSpacing: ".04em", textAlign: "center", padding: 6 }}>{sample}</span></div>
              <div className="nm">{n}</div>
            </div>
          ))}
        </div>
        <div className="rv-hint" style={{ padding: "0 10px 10px" }}>Vale para todas as legendas. Tamanho, cor e altura: clique numa legenda na faixa Texto.</div>
      </div>
    </div>
  );
}

function Filtros({ id, man, edit, sel, luts }: LP) {
  const k = sel?.kind === "vid" ? sel.k : null;
  // a selected scene gets the filter unless the person chose "Reel inteiro"; with nothing selected it is the whole reel
  const [pick, setScope] = useState<"shot" | "reel" | null>(null);
  const scope = k === null ? "reel" : pick ?? "shot";
  const [q, setQ] = useState("");
  const reel = scope === "reel" || k === null;
  const cur = (reel ? man.color?.lut : man.shots[k!]?.color?.lut ?? man.color?.lut) || "none";
  const shown = luts.filter((l) => !q || `${l.label} ${l.tags.join(" ")}`.toLowerCase().includes(q.toLowerCase()));
  const thumbs = useBlobs(id, shown.map((l) => l.thumb).filter(Boolean) as string[]);
  // click = this scene (or the whole reel); on a read-only version edit() says why instead of doing nothing
  const apply = (lut: string) => edit([{ op: "set_color", ...(reel ? { all: true } : { k: k! }), lut }]);
  const drag = (e: React.DragEvent, lut: string) => { e.dataTransfer.setData(DRAG_LUT, lut); e.dataTransfer.effectAllowed = "copy"; libDrag.lut = lut; };
  return (
    <div className="libmain">
      <div className="libtool">{search(q, setQ, "Buscar filtros e LUTs…")}
        {k !== null && <Seg items={[["shot", `Cena ${k + 1}`], ["reel", "Reel inteiro"]]} value={scope} onChange={setScope} />}</div>
      <div className="scroll">
        <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fill,minmax(150px,1fr))" }}>
          <div className={`tile${cur === "none" ? " cur" : ""}`} draggable onDragStart={(e) => drag(e, "none")} onClick={() => apply("none")}><div className="im" style={{ aspectRatio: "16/9" }}><Icon name="block" size={26} /></div><div className="nm">Nenhum</div></div>
          {shown.map((l) => (
            <div key={l.id} className={`tile${cur === l.id ? " cur" : ""}`} title={`${l.label} · ${l.license}: clique para aplicar ou arraste para uma cena`}
              draggable onDragStart={(e) => drag(e, l.id)} onClick={() => apply(l.id)}>
              <div className="im" style={{ aspectRatio: "16/9", backgroundImage: l.thumb && thumbs[l.thumb] ? `url(${thumbs[l.thumb]})` : undefined }} />
              <div className="nm">{l.label}</div>
            </div>
          ))}
        </div>
        <div className="rv-hint" style={{ padding: "0 10px 10px" }}>Clique para aplicar {reel ? "no reel inteiro" : `na cena ${k! + 1}`}, ou arraste o filtro para uma cena na linha do tempo (na faixa Ajuste de cor = reel inteiro). A intensidade e os ajustes finos ficam na aba Cor do painel ao lado.</div>
      </div>
    </div>
  );
}

/** Ready-made filters and effects (Efeitos tab): each is one add_fx block on the Efeitos track, as long as 3 s at the cursor
 *  (or where it is dropped), draggable in time, trimmed by its edges and stackable with the others. sw = the tile's swatch. */
const FX_PRESETS: { id: string; name: string; icon: string; sw: string; op: Record<string, unknown> }[] = [
  { id: "pb", name: "Preto e branco", icon: "filter_b_and_w", sw: "linear-gradient(135deg,#222,#ddd)", op: { type: "grade", name: "Preto e branco", saturation: -100 } },
  { id: "sepia", name: "Sépia", icon: "filter_vintage", sw: "linear-gradient(135deg,#3b2a1a,#d8b27a)", op: { type: "grade", name: "Sépia", saturation: -60, temperature: 55, contrast: 10 } },
  { id: "quente", name: "Quente", icon: "wb_sunny", sw: "linear-gradient(135deg,#7a3b12,#ffc27a)", op: { type: "grade", name: "Quente", temperature: 35, saturation: 8 } },
  { id: "frio", name: "Frio", icon: "ac_unit", sw: "linear-gradient(135deg,#12324a,#9ad0f0)", op: { type: "grade", name: "Frio", temperature: -35 } },
  { id: "vivo", name: "Vívido", icon: "palette", sw: "linear-gradient(135deg,#a3225a,#2aa3a0)", op: { type: "grade", name: "Vívido", saturation: 40, contrast: 12 } },
  { id: "desbotado", name: "Desbotado", icon: "blur_on", sw: "linear-gradient(135deg,#6b7076,#cfd2d6)", op: { type: "grade", name: "Desbotado", saturation: -35, contrast: -18, exposure: 8 } },
  { id: "contraste", name: "Contraste", icon: "contrast", sw: "linear-gradient(135deg,#050505,#f5f5f5)", op: { type: "grade", name: "Contraste", contrast: 30 } },
  { id: "noturno", name: "Noturno", icon: "dark_mode", sw: "linear-gradient(135deg,#050a18,#27406b)", op: { type: "grade", name: "Noturno", exposure: -35, temperature: -25, saturation: -15 } },
];
const FX_EFFECTS = [ // kit: the sermon-clip effects (style/clips.json v3)
  { id: "flash", name: "Flash branco", icon: "flare", sw: "radial-gradient(circle,#fff 30%,#f6e7a1 70%,#333 100%)", op: { type: "flash", name: "Flash", amount: 1, frames: 7, color: "#ffffff" } },
  { id: "bwr", name: "P&B + voz de rádio", icon: "radio", sw: "linear-gradient(135deg,#eee,#222)", op: { type: "bw", name: "P&B + rádio", amount: 1, radio: true } },
  { id: "bw", name: "Preto e branco", icon: "contrast", sw: "linear-gradient(135deg,#ccc,#111)", op: { type: "bw", name: "P&B", amount: 1, radio: false } },
  { id: "radio", name: "Só voz de rádio", icon: "graphic_eq", sw: "linear-gradient(135deg,#3a4a5a,#111)", op: { type: "radio", name: "Rádio", amount: 1, radio: true } },
];
const FX_KIT_ONLY = true;
function Efeitos({ id, man, edit, readOnly, t, toast, sel, setSel, luts }: LP) {
  const [q, setQ] = useState("");
  const body = man.body ?? man.duration;
  const selId = sel?.kind === "fx" && man.fx?.some((x) => x.id === sel.id) ? sel.id : null;
  const [swap, setSwap] = useState(false);
  const ql = q.toLowerCase();
  const presets = [...FX_EFFECTS, ...(FX_KIT_ONLY ? [] : FX_PRESETS)].filter((p) => !ql || p.name.toLowerCase().includes(ql));
  const shown = luts.filter((l) => !ql || `${l.label} ${l.tags.join(" ")}`.toLowerCase().includes(ql));
  const thumbs = useBlobs(id, shown.map((l) => l.thumb).filter(Boolean) as string[]);
  const add = (pay: Record<string, unknown>) => {
    if (!once()) return;
    if (swap && selId) { edit([{ op: "update_fx", id: selId, reset: true, ...pay } as EditOp]); return; }
    if (t >= body - 0.5) { toast("O cursor está perto demais do fim da narração. Mova o cursor para antes para adicionar um efeito.", "bad"); return; }
    const nid = `f${Math.max(0, ...(man.fx || []).map((z) => Number(/^f(\d+)$/.exec(z.id)?.[1] ?? 0))) + 1}`;
    const flash = pay.type === "flash";
    const t0 = Math.round(t * 1e3) / 1e3;
    const ops: EditOp[] = [{ op: "add_fx", ...pay, t0, t1: Math.round(Math.min(body, t + (flash ? 0.3 : 2)) * 1e3) / 1e3 } as EditOp];
    if (flash) { // the flash's own sounds, as the engine places them: a whoosh just before, a camera flash on it
      const w = man.music.find((b) => b.kind === "sfx" && /whoosh/.test(b.asset || "")), fl = man.music.find((b) => b.kind === "sfx" && /flash/.test(b.asset || ""));
      if (w?.asset) ops.push({ op: "add_music", asset: w.asset, t0: Math.max(0, t0 - 0.22), dur: w.dur });
      if (fl?.asset) ops.push({ op: "add_music", asset: fl.asset, t0: t0 + 0.07, dur: fl.dur });
    }
    edit(ops);
    setSel({ kind: "fx", id: nid });
  };
  const drag = (e: React.DragEvent, pay: Record<string, unknown>) => { e.dataTransfer.setData(DRAG_FX, JSON.stringify(pay)); e.dataTransfer.effectAllowed = "copy"; libDrag.fx = pay; };
  const tile = (key: string, name: string, pay: Record<string, unknown>, im: React.ReactNode, style?: React.CSSProperties, title?: string) => (
    <div key={key} className="tile" title={title ?? `${name}: clique para pôr no cursor ou arraste para a linha do tempo`} draggable={!readOnly} onClick={() => add(pay)}
      onDragStart={(e) => drag(e, pay)} onDragEnd={() => { libDrag.fx = null; }}>
      <div className="im" style={{ aspectRatio: "16/9", ...style }}>{im}
        <button className="add" title={swap && selId ? "Trocar o efeito selecionado" : "Adicionar no cursor"} onClick={(e) => { e.stopPropagation(); add(pay); }}><Icon name={swap && selId ? "swap_horiz" : "add"} size={16} /></button></div>
      <div className="nm">{name}</div>
    </div>
  );
  return (
    <div className="libmain">
      <div className="libtool">{search(q, setQ, "Buscar efeitos e filtros…")}</div>
      {selId && <div style={{ padding: "0 10px 6px" }}><Seg full value={swap ? "swap" : "add"} onChange={(v) => setSwap(v === "swap")} disabled={readOnly}
        items={[["add", "Adicionar no cursor"], ["swap", "Trocar o selecionado"]]} /></div>}
      <div className="scroll">
        <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fill,minmax(150px,1fr))" }}>
          {presets.map((p) => tile(p.id, p.name, p.op, <Icon name={p.icon} size={26} />, { background: p.sw }))}
          {shown.map((l) => tile(`lut:${l.id}`, l.label, { type: "grade", name: l.label, lut: l.id }, null,
            { backgroundImage: l.thumb && thumbs[l.thumb] ? `url(${thumbs[l.thumb]})` : undefined }, `${l.label} · ${l.license}: clique para pôr no cursor ou arraste para a linha do tempo`))}
        </div>
        <div className="rv-hint" style={{ padding: "0 10px 10px" }}>Cada um vira um bloco na faixa Efeitos: arraste para mudar o momento, puxe as bordas para aparar, solte vários no mesmo trecho para somar (a linha de baixo age primeiro). A intensidade e os ajustes ficam no painel ao lado. Diferente da aba Filtros, que liga o filtro às cenas.</div>
      </div>
    </div>
  );
}

function Ajustes({ edit, setSel, go }: LP) {
  const presets: [string, string, EditOp | null][] = [
    ["Reel inteiro", "movie", null], ["Mais quente", "wb_sunny", { op: "set_color", all: true, temperature: 30 }],
    ["Mais contraste", "contrast", { op: "set_color", all: true, contrast: 25 }], ["Preto e branco", "filter_b_and_w", { op: "set_color", all: true, saturation: -100 }],
    ["Original", "restart_alt", { op: "set_color", all: true, reset: true }],
  ];
  return (
    <div className="libmain">
      <div className="scroll" style={{ padding: 12 }}>
        <div className="rv-hint" style={{ marginBottom: 10 }}>Ajuste de cor do reel inteiro (as cenas com cor própria mantêm a delas). Para uma cena só, selecione-a e use a aba Cor.</div>
        <div className="grid" style={{ padding: 0 }}>
          {presets.map(([n, ic, op]) => (
            <div key={n} className="tile" onClick={() => { if (!op) { setSel({ kind: "col" }); go("cor"); } else edit([op]); }}>
              <div className="im"><Icon name={ic} size={28} /></div><div className="nm">{n}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

type Applied = { id?: string | null; t: number; text: string; applied: string[]; script: boolean };
function Notas({ id, rev, job, notes, setNotes, readOnly, now, seek, onGen, toast, onSaved }: LP) {
  const [text, setText] = useState("");
  const [carried, setCarried] = useState<Applied[]>([]);
  useEffect(() => {
    mediaJson<{ notes: Applied[] }>(id, `rev/${String(rev).padStart(3, "0")}/notes_applied.json`).then((x) => setCarried(x?.notes || [])).catch(() => setCarried([]));
  }, [id, rev, job.stage]);
  const open = notes.filter((n) => !n.resolved);
  const add = async () => {
    if (!text.trim()) return;
    try { const r = await studio.note(id, { op: "add", rev, t: now(), text: text.trim() }); setNotes(r.notes); setText(""); onSaved(); }
    catch (e) { toast((e as Error).message, "bad"); }
  };
  const where = (n: Note) => (n.scope === "video" ? "vídeo" : n.line ? "roteiro" : fmt(n.t));
  return (
    <div className="libmain">
      <div className="scroll row-list">
        {carried.length > 0 && <div className="rv-hint" style={{ padding: "4px 8px" }}>Sugestões da v{rev - 1} nesta versão:</div>}
        {carried.map((n, i) => (
          <div key={`c${i}`} className="li" onClick={() => seek(n.t)}><span className="num" style={{ color: "var(--faint)", width: 40 }}>{fmt(n.t)}</span>
            <div className="t">{n.text}<small style={{ color: n.applied.length ? "var(--ok)" : undefined }}>{n.applied.length ? `Aplicado: ${n.applied.join("; ")}` : "Enviada ao roteiro"}</small></div></div>
        ))}
        {open.map((n) => (
          <div key={n.id} className="li" onClick={() => n.scope !== "video" && seek(n.t)}><span className="num" style={{ color: "var(--accentInk)", width: 40 }}>{where(n)}</span>
            <div className="t">{n.text}<small>{n.by} · {n.line ? "fala reescrita" : n.scope === "span" ? `trecho até ${fmt(n.t1 ?? n.t)}` : "sugestão"}</small></div></div>
        ))}
        {!open.length && !carried.length && <div className="empty">Nenhuma nota. Escreva abaixo: ela fica no tempo atual do vídeo.</div>}
      </div>
      {!readOnly && (
        <>
          <div style={{ padding: 8, display: "flex", gap: 6, borderTop: "1px solid var(--line)" }}>
            <label className="field" style={{ flex: 1 }}><input placeholder="Nota no tempo atual…" value={text} onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") void add(); }} /></label>
            <button className="rv-btn" disabled={!open.length} onClick={onGen}><Icon name="auto_awesome" size={16} />Gerar v{job.rev + 1} com as notas</button>
          </div>
          <div className="rv-hint" style={{ padding: "0 10px 8px" }}>O que você corrigiu à mão (<Icon name="push_pin" size={12} />) fica como está na v{job.rev + 1}.</div>
        </>
      )}
    </div>
  );
}

function Publicacao({ id, rev, job, readOnly, toast, onSaved }: LP) {
  const [text, setText] = useState<string | null>(null);
  const [saved, setSaved] = useState("");
  useEffect(() => {
    mediaBlob(id, `rev/${String(rev).padStart(3, "0")}/post.txt`).then((b) => b.text()).then((x) => { setText(x); setSaved(x); }).catch(() => { setText(""); setSaved(""); });
  }, [id, rev, job.stage]);
  const save = async () => {
    if (text === null || text === saved || readOnly) return;
    try { const r = await studio.savePost(id, rev, text); setSaved(r.text); onSaved(); toast("Texto do post salvo", "ok"); }
    catch (e) { toast((e as Error).message, "bad"); }
  };
  return (
    <div className="libmain">
      <div className="libtool"><b style={{ flex: 1 }}>Texto da publicação</b>
        <button className="rv-btn quiet" disabled={!text} onClick={() => text && navigator.clipboard.writeText(text).then(() => toast("Copiado", "ok"))}><Icon name="content_copy" size={16} />Copiar</button></div>
      <textarea className="ta" style={{ flex: 1, margin: "0 8px", width: "auto", resize: "none", padding: 10, lineHeight: 1.5 }} value={text ?? ""} readOnly={readOnly}
        placeholder={text === null ? "Carregando…" : "Esta versão ainda não tem texto de post."} maxLength={2200}
        onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.stopPropagation()} onBlur={() => void save()} />
      <div className="rv-hint num" style={{ textAlign: "right", padding: "4px 10px 8px" }}>{(text || "").length}/2200 · o FAROL aprende com o que você muda</div>
    </div>
  );
}

export type CapaState = { url: string | null; spec: CapaResult["spec"] | null; undo: boolean; redo: boolean; run: (op: string, f?: Record<string, unknown>) => Promise<boolean>; busy: boolean;
  /** v: bumps when the engine wrote a new capa; rev / revPath: the rev the capa belongs to; open: the advanced editor. */
  v: number; rev: number; revPath: string; open: () => void };
const CAPA_FONTS = ["Bebas Neue", "Oswald", "Anton", "Montserrat", "Archivo Black", "Poppins", "Playfair Display", "Raleway", "Lato", "Inter", "DM Sans", "Cormorant Garamond"];
const CAPA_COLORS = ["#FCAC34", "#FFFFFF", "#E46C14", "#3FC1C9"];
function Capa({ id, capa, readOnly, now, toast }: LP) {
  const tx = capa.spec?.text || {};
  // the title is edited with real line breaks; the engine reads a typed \n as a line break
  const [title, setTitle] = useState(tx.title || "");
  const [kicker, setKicker] = useState(tx.kicker || "");
  useEffect(() => { setTitle(tx.title || ""); setKicker(tx.kicker || ""); }, [tx.title, tx.kicker]);
  const file = useRef<HTMLInputElement>(null);
  const off = readOnly || capa.busy;
  const y = tx.y ?? 0.66;
  const pos = y < 0.33 ? "top" : y < 0.55 ? "mid" : "bot";
  const importImg = async (f: File) => {
    try { const r = await studio.upload(id, f); await capa.run("import", { file: r.file }); }
    catch (e) { toast((e as Error).message, "bad"); }
    finally { if (file.current) file.current.value = ""; }
  };
  return (
    <div className="libmain">
      <div className="scroll"><div className="capa-wrap">
        <div className="capa-cv" style={{ aspectRatio: cssRatio(), backgroundImage: capa.url ? `url(${capa.url})` : undefined, opacity: capa.busy ? 0.5 : 1 }} />
        <div style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 0, flex: 1 }}>
          <div style={{ display: "flex", alignItems: "center" }}><b style={{ flex: 1 }}>Capa</b>
            <button className="rv-ib" title="Desfazer" disabled={off || !capa.undo} onClick={() => void capa.run("undo")}><Icon name="undo" size={18} /></button>
            <button className="rv-ib" title="Refazer" disabled={off || !capa.redo} onClick={() => void capa.run("redo")}><Icon name="redo" size={18} /></button></div>
          <div className="rv-hint" style={{ marginBottom: 4 }}>Separada do vídeo: mudar a capa não renderiza o reel de novo.</div>
          <div className="capa-act">
            <button className="rv-btn main" disabled={off} onClick={() => void capa.run("generate")}><Icon name="auto_awesome" size={16} />Gerar com IA</button>
            {capa.spec?.pick && capa.spec.pick.of > 1 && <button className="rv-btn" disabled={off} onClick={() => void capa.run("generate", { n: ((capa.spec?.pick?.rank ?? 0) + 1) % (capa.spec?.pick?.of ?? 1) })}><Icon name="autorenew" size={16} />Outra sugestão</button>}
            <button className="rv-btn" disabled={off} onClick={() => void capa.run("frame", { t: Math.round(now() * 100) / 100 })}><Icon name="frame_inspect" size={16} />Quadro atual ({fmt(now())})</button>
            <button className="rv-btn" disabled={off} onClick={() => file.current?.click()}><Icon name="upload" size={16} />Importar imagem</button>
            <button className="rv-btn" style={{ gridColumn: "1 / -1" }} onClick={() => capa.open()}><Icon name="tune" size={16} />Editor avançado</button>
          </div>
          <input ref={file} type="file" accept=".jpg,.jpeg,.png" hidden onChange={(e) => e.target.files?.[0] && void importImg(e.target.files[0])} />
          <div className="pr" style={{ marginTop: 10, gridTemplateColumns: "70px 1fr" }}><span className="lbl">Chamada</span>
            <label className="field"><input value={kicker} disabled={off} onChange={(e) => setKicker(e.target.value)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
              onBlur={() => kicker !== (tx.kicker || "") && void capa.run("text", { kicker })} /></label></div>
          <div className="pr" style={{ gridTemplateColumns: "70px 1fr" }}><span className="lbl">Título</span>
            <label className="field" style={{ height: "auto", padding: "6px 8px" }}><textarea rows={3} value={title} disabled={off} onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.stopPropagation()}
              onBlur={() => title !== (tx.title || "") && void capa.run("text", { title: title.replace(/\r?\n/g, "\\n") })} title="Enter quebra a linha"
              style={{ border: "none", background: "none", outline: "none", resize: "none", width: "100%", color: "inherit", font: "inherit", lineHeight: 1.35 }} /></label></div>
          <div className="pr" style={{ gridTemplateColumns: "70px 1fr" }}><span className="lbl">Fonte</span><div className="v">
            <select className="field" style={{ flex: 1, minWidth: 0 }} value={tx.font || "Bebas Neue"} disabled={off} onChange={(e) => void capa.run("text", { font: e.target.value })}>
              {CAPA_FONTS.map((f) => <option key={f}>{f}</option>)}</select></div></div>
          <div className="pr" style={{ gridTemplateColumns: "70px 1fr" }}><span className="lbl">Cor</span><div className="v">
            {CAPA_COLORS.map((c) => <button key={c} className={`swatch${(tx.color || "").toUpperCase() === c ? " on" : ""}`} style={{ background: c }} disabled={off} onClick={() => void capa.run("text", { color: c })} />)}</div></div>
          <div className="pr" style={{ gridTemplateColumns: "70px 1fr" }}><span className="lbl">Posição</span>
            <Seg items={[["top", "Topo"], ["mid", "Meio"], ["bot", "Embaixo"]]} value={pos} disabled={off}
              onChange={(v) => void capa.run("text", { y: v === "top" ? 0.16 : v === "mid" ? 0.42 : 0.66 })} /></div>
          <div className="rv-hint">Rostos ocultos no vídeo também ficam ocultos na capa. O texto fica sempre dentro da área que o Instagram mostra.</div>
        </div>
      </div></div>
    </div>
  );
}
