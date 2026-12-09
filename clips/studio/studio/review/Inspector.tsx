/** Inspector (refino draft): one panel for the selected timeline item. Avançado: video = Vídeo [Básico / Recorte /
 * Trecho], Áudio, Velocidade, Animação, Cor, Rostos; caption = Texto (+ Animação for a text layer); graphic = Elemento
 * (+ Animação for an element layer); narration = Áudio, Voz; music = Áudio. Editar: video = Vídeo [Trecho /
 * Enquadrar], Som do clipe, Rostos. Every control is one engine edit op (CONTRACT.md §7). */
import { isDemo } from "../../lib/demo";
import { useContext, useEffect, useRef, useState } from "react";
import type { AnimKind, AnimSpec, ClipDuck, ColorGrade, DuckShape, EditOp, FacesFile, LutItem, PlayerManifest, TextAlign } from "../api";
import { DuckEditor } from "./DuckGraph";
import MultiPanel from "./MultiPanel";
import { Icon } from "../ui";
import { AudioModePicker, Chips, clamp, EditCtx, fmt, fmt1, Grp, NumField, Pr, Seg, Slider, Switch, type Sel } from "./controls";
import { fxLabel, musSel, ovLabel, selMus, selPart, selSfx, sfxOf, type Mode } from "./Timeline";
import { OverlayFaces, OverlayPicture, OverlaySound } from "./OverlayPanel";
import { BlockFlags, FxPanel } from "./FxPanel";
import { kfShown, sfxEnd, voParts, wmSeg } from "./tlcore";
import { ensureCube } from "./liveGrade";
import { SourceWindow } from "./SourceWindow";
import { ParamForm } from "./ParamForm";
import { AUDIO_HINT, colRun, srcName, TRANS } from "./util";
import VoicePanel from "./VoicePanel";
import { W, H } from "./frame"; // the reel's frame (live: 9:16 / 16:9 / 1:1)

const COLORS = ["#FFFFFF", "#FCAC34", "#E46C14", "#3FC1C9", "#111111"];

export function tabsFor(sel: Sel, mode: Mode, man: PlayerManifest | null): [string, string][] {
  if (!sel || !man) return [];
  switch (sel.kind) {
    case "vid": {
      const photo = man.shots[sel.k]?.kind === "photo"; // a photo has no sound, no clip window and no speed: no tab says "does not apply"
      return mode === "edit" ? (photo ? [["video", "Vídeo"], ["faces", "Rostos"]] : [["video", "Vídeo"], ["audio", "Som do clipe"], ["faces", "Rostos"]])
        : photo ? [["video", "Vídeo"], ["anim", "Animação"], ["cor", "Cor"], ["faces", "Rostos"]]
        : [["video", "Vídeo"], ["audio", "Áudio"], ["speed", "Velocidade"], ["anim", "Animação"], ["cor", "Cor"], ["faces", "Rostos"]];
    }
    case "cap": return [["texto", "Texto"]];
    case "text": return [["texto", "Texto"], ["anim", "Animação"]];
    case "gfx": return [["elemento", "Elemento"]];
    case "el": return [["elemento", "Elemento"], ["anim", "Animação"]];
    case "ov": return [["overlay", "Sobreposição"], ["audio", "Som"], ["faces", "Rostos"]];
    case "fx": return [["efeito", "Efeito"]];
    case "vo": return man.vo.find((x) => x.id === sel.id)?.audio || isDemo() ? [["audio", "Áudio"]] : [["audio", "Áudio"], ["voz", "Voz"]]; // demo: no Voz tab (the voice API is outside the demo allow-list) // a sent recording has no voice to change
    case "mus": return [["audio", "Áudio"]];
    case "col": return [["cor", "Cor"]];
    case "trans": return [["trans", "Transição"]];
  }
}

/** "Title · Author" out of the credit line ("'Title' by Author - released under CC-BY 4.0..."); the line's start when it has another shape. */
function musicName(man: PlayerManifest): string {
  const c = (man.credits || [])[0] || "";
  const m = c.match(/^['"“‘]?(.+?)['"”’]? by (.+?)(?: - |\.|,|$)/);
  return m ? `${m[1]} · ${m[2]}` : c.split(/[,(]/)[0].trim();
}

/** The first words of a text, for the inspector's first line ("“Cartela final”" rather than an id). */
function words(txt: string, n = 5): string {
  const w = txt.replace(/\s+/g, " ").trim().split(" ");
  return `“${w.slice(0, n).join(" ")}${w.length > n ? "…" : ""}”`;
}

/** What the inspector's first line says is selected: a person's words, never an internal id. */
function nameOf(sel: Sel, man: PlayerManifest): string {
  if (!sel) return "";
  switch (sel.kind) {
    case "vid": return `Cena ${sel.k + 1} · ${srcName(man, man.shots[sel.k]?.src ?? "")}`;
    case "trans": return `Transição entre as cenas ${sel.k} e ${sel.k + 1}`;
    case "cap": return `Legenda ${sel.i + 1} · ${words(man.captions.chunks[sel.i]?.lines.join(" ") ?? "")}`;
    case "text": { const L = man.layers?.find((x) => x.id === sel.id); return `Texto · ${L && L.kind === "text" ? words(L.text) : "sem texto"}`; }
    case "gfx": return wmSeg(sel.id) != null ? ((man.look?.watermark?.segs.length ?? 0) > 1 ? `Logo · pedaço ${wmSeg(sel.id)! + 1}` : "Logo") : man.look?.items?.find((x) => x.id === sel.id)?.label || (sel.id === "end_card" ? "Cartela final" : "Gráfico");
    case "el": { const L = man.layers?.find((x) => x.id === sel.id); return `Elemento · ${L && L.kind === "element" ? L.label || L.asset : "sem nome"}`; }
    case "ov": { const o = man.overlays?.find((x) => x.id === sel.id); return `Sobreposição · ${o ? ovLabel(man, o) : "sem nome"}`; }
    case "fx": { const f = man.fx?.find((x) => x.id === sel.id); return `${f?.type === "vignette" ? "Efeito" : "Filtro"} · ${f ? fxLabel(f) : "sem nome"}`; }
    case "vo": { // a split line: which of its blocks
      const v = man.vo.find((x) => x.id === sel.id);
      if (v?.audio) return `Áudio enviado · ${v.audio.name}${(v.parts?.length ?? 0) > 1 ? ` · trecho ${selPart(sel) + 1}` : ""}`;
      return `Narração ${man.vo.slice(0, man.vo.findIndex((x) => x.id === sel.id)).filter((x) => !x.audio).length + 1}${(v?.parts?.length ?? 0) > 1 ? ` · trecho ${selPart(sel) + 1}` : ""}`;
    }
    case "mus": {
      const sid = selSfx(sel); // one of the look's entrance sounds: named by the graphic it comes with
      if (sid) return `Efeito sonoro · ${man.look?.items?.find((x) => x.id === sid)?.label || "entrada de um gráfico"}`;
      const b = man.music[selMus(sel)];
      const lib = !b || (b.kind !== "sfx" && !b.upload && man.music.every((z) => z.asset === b.asset)); // the credited song
      if (b?.kind === "clip") return `Áudio do clipe · ${b.title || "sem nome"}`;
      return `${b?.kind === "sfx" ? "Efeito sonoro" : b?.upload ? "Áudio enviado" : "Música"} · ${(lib && musicName(man)) || b?.title || "sem nome"}${man.music.length > 1 ? ` · bloco ${selMus(sel) + 1}` : ""}`;
    }
    case "col": {
      if (sel.k === undefined) return "Ajuste de cor · reel inteiro";
      const [a, b] = colRun(man, sel.k);
      return a === b ? `Filtro · cena ${a + 1}` : `Filtro · cenas ${a + 1} a ${b + 1}`;
    }
  }
}

export default function Inspector({ mode, man, sel, tab, setTab, edit, live = () => undefined, busy, saving, waiting, t, seek, faces, drawing, onDraw, onShowFaces, luts, go, thumbs, multi = 0, keys = [], layerKey = (x) => x, layerAlive = () => true, onReplaceOv = () => undefined }: {
  mode: Mode; man: PlayerManifest; sel: Sel; tab: string; setTab: (t: string) => void; edit: (ops: EditOp[]) => void; busy: boolean;
  /** The frames of a control being dragged: drawn at once, never saved (EditCtx -> Slider / NumField `ops`). */
  live?: (ops: EditOp[] | null) => void;
  /** An edit is in flight (the editor's queue is with the engine): reaches the Voz tab through the shared props. */
  saving?: boolean;
  /** A change the browser could not draw itself is with the engine: the name line says "atualizando…". */
  waiting?: boolean;
  t: number; seek: (t: number) => void; faces: FacesFile | null; drawing: number | null; onDraw: (k: number | null) => void;
  onShowFaces: () => void; luts: LutItem[]; go: (where: string) => void; thumbs: Record<string, string>;
  /** How many scenes (or layers) are multi-selected (0 or 1 = one thing selected, the normal inspector). */
  multi?: number;
  /** Everything selected, every kind (Timeline onKeys): two or more = MultiPanel, what they share edited together. */
  keys?: string[];
  /** A layer's identity that does not change when the engine names it (a new text's panel is not remounted then). */
  layerKey?: (id: string) => string;
  /** Is the layer still in the edit (a colour picked just before Delete is not sent to the deleted layer). */
  layerAlive?: (id: string) => boolean;
  /** "Substituir" on an overlay clip: opens the media picker at the button. */
  onReplaceOv?: (id: string, r: DOMRect) => void;
}) {
  const [focusText, setFocusText] = useState(false);
  const [focusDur, setFocusDur] = useState(false);
  const [focusEl, setFocusEl] = useState(false);
  const tabs = tabsFor(sel, mode, man);
  const cur = tabs.find((x) => x[0] === tab)?.[0] ?? tabs[0]?.[0];
  const [vsub, setVsub] = useState("recorte"); // kit: no free transform (the sermon render frames by face); Enquadrar first
  const photo = sel?.kind === "vid" && man.shots[sel.k]?.kind === "photo";
  const subs: [string, string][] = mode === "edit" ? (photo ? [["recorte", "Enquadrar"]] : [["trecho", "Trecho"], ["recorte", "Enquadrar"]])
    : photo ? [["recorte", "Enquadrar"]] : [["recorte", "Enquadrar"], ["trecho", "Trecho"]];
  useEffect(() => { if (tab.startsWith("video:")) { setVsub(tab.slice(6)); setTab("video"); } }, [tab, setTab]);
  // "texto:edit" (menu: Editar texto) = the Texto tab with the text field focused and selected, once
  useEffect(() => { if (tab === "texto:edit") { setFocusText(true); setTab("texto"); } }, [tab, setTab]);
  // "elemento:edit" (double-click on a graphic, in the timeline or the Prévia) = the Elemento tab with its first text field focused
  useEffect(() => { if (tab === "elemento:edit") { setFocusEl(true); setTab("elemento"); } }, [tab, setTab]);
  // "trans:dur" (menu: Duração…) = the Transição tab with the duration slider focused (arrows then change it)
  useEffect(() => { if (tab === "trans:dur") { setFocusDur(true); setTab("trans"); } }, [tab, setTab]);
  const vs = subs.find((s) => s[0] === vsub)?.[0] ?? subs[0][0];
  let body: React.ReactNode = <ReelSummary man={man} go={go} />;
  const many = (multi >= 2 || keys.length >= 2) && !!sel;
  const nMany = Math.max(multi, keys.length);
  if (many) body = <MultiPanel man={man} keys={keys.length >= 2 ? keys : []} edit={edit} busy={busy} luts={luts} />;
  else if (sel && cur) {
    const p = { man, edit, busy, saving };
    if (sel.kind === "vid" && man.shots[sel.k]) {
      const k = sel.k;
      body = cur === "video" ? (
        <>
          <div className="ins-sub"><Seg full items={subs} value={vs} onChange={setVsub} /></div>
          <div className="ins-body">{vs === "basico" ? <Basic {...p} k={k} /> : vs === "trecho" ? <Trecho {...p} k={k} thumb={thumbs[man.shots[k].src]} /> : <Recorte {...p} k={k} adv={mode === "adv"} />}</div>
        </>
      ) : cur === "speed" ? <div className="ins-body"><Speed {...p} k={k} /></div>
        : cur === "anim" ? <Anim {...p} id={`shot:${k}`} spec={man.shots[k].hand?.anim} />
        : cur === "cor" ? <Cor {...p} k={k} luts={luts} />
        : cur === "audio" ? <div className="ins-body"><ClipSound {...p} k={k} /></div>
        : <div className="ins-body"><Faces {...p} k={k} t={t} seek={seek} faces={faces} drawing={drawing} onDraw={onDraw} onShowFaces={onShowFaces} /></div>;
    } else if (sel.kind === "trans") body = <div className="ins-body"><Trans {...p} k={sel.k} focus={focusDur} onFocused={() => setFocusDur(false)} /></div>;
    else if (sel.kind === "cap" || sel.kind === "text") body = cur === "anim" && sel.kind === "text"
      ? <Anim {...p} id={sel.id} spec={(man.layers?.find((x) => x.id === sel.id) as { anim?: AnimSpec } | undefined)?.anim} layer />
      : <div className="ins-body"><TextStyle key={sel.kind === "text" ? layerKey(sel.id) : `cap${sel.i}`} {...p} sel={sel} go={go} focusText={focusText} onFocused={() => setFocusText(false)} alive={layerAlive} /></div>;
    else if (sel.kind === "gfx" || sel.kind === "el") body = cur === "anim" && sel.kind === "el"
      ? <Anim {...p} id={sel.id} spec={(man.layers?.find((x) => x.id === sel.id) as { anim?: AnimSpec } | undefined)?.anim} layer />
      : <div className="ins-body"><Element {...p} sel={sel} grab={focusEl} onGrabbed={() => setFocusEl(false)} /></div>;
    else if (sel.kind === "fx") body = <div className="ins-body"><FxPanel {...p} id={sel.id} luts={luts} /></div>;
    else if (sel.kind === "ov") body = <div className="ins-body">{cur === "audio" ? <OverlaySound {...p} id={sel.id} />
      : cur === "faces" ? <OverlayFaces {...p} id={sel.id} faces={faces} seek={seek} onShowFaces={onShowFaces} />
      : <OverlayPicture {...p} id={sel.id} onReplace={(r) => onReplaceOv(sel.id, r)} />}</div>;
    else if (sel.kind === "vo") body = cur === "voz" ? <div className="ins-body"><VoicePanel {...p} id={sel.id} /></div> : <div className="ins-body"><BlockTime man={man} sel={sel} edit={edit} busy={busy} /><Mix {...p} target={sel.id} /></div>;
    else if (sel.kind === "mus") body = <div className="ins-body">{selSfx(sel) ? <SfxPanel {...p} id={selSfx(sel)!} /> : <MusicPanel {...p} k={selMus(sel)} go={go} />}</div>;
    else if (sel.kind === "col") body = <Cor key={sel.k ?? "reel"} {...p} k={sel.k ?? null} luts={luts} run={sel.k === undefined ? undefined : colRun(man, sel.k)} />;
  }
  return (
    <EditCtx.Provider value={{ edit, live }}>
      <div className="phead" data-ins="1" style={{ height: 40 }}>
        <div className="tabs">{many ? <button className="on">Selecionados</button> : tabs.map(([k, n]) => <button key={k} className={k === cur ? "on" : ""} onClick={() => setTab(k)}>{n}</button>)}</div>
      </div>
      {sel && <div className="ins-name" title={many ? undefined : nameOf(sel, man)}>{many ? `${nMany} itens selecionados` : nameOf(sel, man)}{waiting && <span className="badge" style={{ marginLeft: 8, fontWeight: 400 }}>atualizando…</span>}</div>}
      <div style={{ flex: 1, display: "flex", flexDirection: "column", minHeight: 0 }}>{body}</div>
      {!many && sel && <BlockFlags man={man} sel={sel} edit={edit} busy={busy} />}
    </EditCtx.Provider>
  );
}

/** Nothing selected: what the reel is, and shortcuts to the library tabs that edit it. */
function ReelSummary({ man, go }: { man: PlayerManifest; go: (where: string) => void }) {
  const music = man.music.length ? musicName(man) || "sim" : "sem música";
  return (
    <div className="reel-sum">
      <h4>Reel</h4>
      <dl>
        <dt>Duração</dt><dd className="num">{fmt(man.duration)}</dd>
        <dt>Cenas</dt><dd className="num">{man.shots.length}</dd>
        <dt>Música</dt><dd>{music}</dd>
        <dt>Formato</dt><dd className="num">{man.canvas.w}×{man.canvas.h} · {man.canvas.fps} fps</dd>
      </dl>
      <div className="rv-hint">Clique num item da linha do tempo para ajustar. Ou abra:</div>
      <div className="reel-links">
        <button onClick={() => go("lib:legendas")}>Legendas</button>
      </div>
    </div>
  );
}

type P = { man: PlayerManifest; edit: (ops: EditOp[]) => void; busy: boolean; saving?: boolean }; // saving = an edit is with the engine (the Voz tab waits on it)

function Basic({ man, edit, busy, k }: P & { k: number }) {
  const tf = man.shots[k].hand?.transform || {};
  const tfOps = (f: Record<string, number>): EditOp[] => [{ op: "set_transform", k, ...f }];
  const set = (f: Record<string, number>) => edit(tfOps(f));
  return (
    <>
      <Grp title="Transformar" onReset={man.shots[k].hand?.transform ? () => edit([{ op: "set_transform", k, reset: true }]) : undefined}>
        <Pr label="Escala"><Slider min={25} max={400} def={100} value={Math.round((tf.scale ?? 1) * 100)} unit="%" disabled={busy} ops={(v) => tfOps({ scale: v / 100 })} /></Pr>
        <Pr label="Posição"><NumField k="X" value={Math.round(tf.x ?? 0)} disabled={busy} ops={(v) => tfOps({ x: clamp(v, -2160, 2160) })} />
          <NumField k="Y" value={Math.round(tf.y ?? 0)} disabled={busy} ops={(v) => tfOps({ y: clamp(v, -3840, 3840) })} /></Pr>
        <Pr label="Rotação"><NumField k="°" value={Math.round(tf.rotation ?? 0)} disabled={busy} ops={(v) => tfOps({ rotation: v })} />
          <button className="rv-btn" title="Girar a cena mais 90° no sentido horário" disabled={busy} onClick={() => set({ rotation: (((tf.rotation ?? 0) + 90 + 180) % 360) - 180 })}><Icon name="rotate_90_degrees_cw" size={17} />+90°</button>
          <span style={{ flex: 1 }} /></Pr>
        <Pr label="Fundo"><Chips items={[["black", "Preto", "square"], ["blur", "Desfocado", "blur_on"]]} cols={2} disabled={busy || tf.fit === "fit"}
          value={tf.fit === "fit" || tf.bg === "blur" ? "blur" : "black"} onChange={(v) => edit([{ op: "set_transform", k, bg: v }])} /></Pr>
        <div className="rv-hint">Fundo: o que aparece onde a imagem não cobre a tela (menor que 100%, girada ou movida). Desfocado = a mesma cena ampliada e borrada.</div>
        <div className="rv-hint">Posição em pixels do quadro {W}×{H}. Escala 100% = a cena como o FAROL enquadrou.{man.shots[k].kind === "photo" ? " Foto: a duração é a da cena; mude na linha do tempo." : ""}</div>
      </Grp>
      <Grp title="Opacidade">
        <Pr label="Opacidade"><Slider min={0} max={100} def={100} value={Math.round((tf.opacity ?? 1) * 100)} unit="%" disabled={busy} ops={(v) => tfOps({ opacity: v / 100 })} /></Pr>
      </Grp>
    </>
  );
}

function Recorte({ man, edit, busy, k, adv }: P & { k: number; adv: boolean }) {
  const sh = man.shots[k];
  const src = man.sources[sh.src];
  const tf = sh.hand?.transform;
  const horiz = sh.kind === "clip" && (src?.w ?? 0) > (src?.h ?? 0);
  const cur = tf ? (tf.fit === "fit" ? "fit" : "fill") : sh.framing?.mode === "fit_blur" ? "fit" : sh.framing?.mode === "card_text" ? "card" : "fill";
  const pick = (v: "fill" | "fit" | "card") => {
    if (tf) edit([{ op: "set_transform", k, fit: v === "fit" ? "fit" : "fill" }]);
    else edit([{ op: "set_framing", k, mode: v === "fit" ? "fit_blur" : v === "card" ? "card_text" : "fill" }]);
  };
  const items: ["fill" | "fit" | "card", string, string][] = [["fill", "Preencher", "fit_screen"], ["fit", "Inteiro, fundo desfocado", "blur_on"]];
  if (horiz && !tf) items.push(["card", "Cartão com título", "featured_video"]);
  return (
    <>
      <Grp title="Enquadrar">
        {horiz || tf ? <Chips items={items} value={cur} onChange={pick} disabled={busy} cols={items.length} />
          : <div className="rv-hint">Esta cena já é vertical e ocupa a tela toda.{adv ? " Use Proporção ou Básico para recortar." : ""}</div>}
      </Grp>
      {sh.kind === "clip" && (
        <Grp title="Aproximar">
          <Pr label="Plano fechado"><span style={{ flex: 1 }} className="rv-hint">{sh.zoom ? `${Math.round(sh.zoom.z * 100)}%, segue o rosto` : "plano aberto, câmera parada"}</span>
            <Switch on={!!sh.zoom} disabled={busy || !!tf} onChange={(on) => edit([{ op: "set_zoom", k, z: on ? 1.42 : 1 }])} /></Pr>
          {sh.zoom && <Pr label="Quanto"><Slider min={110} max={200} def={142} value={Math.round(sh.zoom.z * 100)} unit="%" disabled={busy} ops={(v) => [{ op: "set_zoom", k, z: v / 100 }]} /></Pr>}
        </Grp>
      )}
      {adv && (
        <Grp title="Proporção do recorte">
          <Chips cols={4} disabled={busy} value={tf ? tf.crop ?? "original" : null} onChange={(v) => edit([{ op: "set_transform", k, crop: v }])}
            items={[["original", "Original", "crop_free"], ["16:9", "16:9", "crop_16_9"], ["9:16", "9:16", "crop_portrait"], ["1:1", "1:1", "crop_square"]]} />
        </Grp>
      )}
    </>
  );
}

/** Trecho exato: drag the window along the clip (set_in, same length) or type in / out (trim_shot). */
function Trecho({ man, edit, busy, k, thumb }: P & { k: number; thumb?: string }) {
  const sh = man.shots[k];
  const src = man.sources[sh.src];
  const rate = sh.rate ?? 1;
  const len = (sh.t1 - sh.t0) * rate;
  const dur = src?.dur ?? 0;
  const [at, setAt] = useState(sh.in ?? 0);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => setAt(sh.in ?? 0), [sh.in, sh.src]);
  if (sh.kind !== "clip" || !dur) return <div className="rv-hint" style={{ padding: "12px 0" }}>Foto não tem trecho: ela fica na tela o tempo da cena.</div>;
  const down = (e: React.PointerEvent) => {
    if (busy) return;
    e.preventDefault();
    const r = ref.current!.getBoundingClientRect();
    const x0 = e.clientX;
    const a0 = at;
    let c = a0;
    const mv = (ev: PointerEvent) => { c = clamp(a0 + ((ev.clientX - x0) / r.width) * dur, 0, Math.max(0, dur - len - 0.05)); setAt(c); };
    const up = () => {
      window.removeEventListener("pointermove", mv);
      window.removeEventListener("pointerup", up);
      if (Math.abs(c - a0) > 0.02) edit([{ op: "set_in", k, in: c }]);
    };
    window.addEventListener("pointermove", mv);
    window.addEventListener("pointerup", up);
  };
  return (
    <Grp title="Trecho do clipe">
      <div id="src-window" className="rv-hint" style={{ marginBottom: 8 }}>Escolha a parte exata do vídeo usada nesta cena. Arraste a janela ou digite o início e o fim.</div>
      <div ref={ref} style={{ position: "relative", height: 46, borderRadius: 4, overflow: "hidden", background: "#000 0 0/auto 100% repeat-x", backgroundImage: thumb ? `url(${thumb})` : undefined }}>
        <div style={{ position: "absolute", left: `${(at / dur) * 100}%`, width: `${Math.max(2, (len / dur) * 100)}%`, top: 0, bottom: 0, border: "2px solid var(--accent)", borderRadius: 4, background: "var(--accentBg)", cursor: busy ? "default" : "grab" }}
          onPointerDown={down} title="Arraste para escolher o trecho" />
      </div>
      <div className="pr" style={{ marginTop: 10 }}><span className="lbl">Início / fim</span><div className="v">
        <NumField k="de" step={0.01} value={Math.round(at * 100) / 100} disabled={busy} onCommit={(v) => edit([{ op: "trim_shot", k, in: clamp(v, 0, dur - 1), out: clamp(v + len, v + 1, dur) }])} />
        <NumField k="até" step={0.01} value={Math.round((at + len) * 100) / 100} disabled={busy} onCommit={(v) => edit([{ op: "trim_shot", k, in: at, out: clamp(v, at + 1, dur) }])} />
      </div></div>
      <div className="rv-hint">Clipe original: {fmt(dur)}. A cena usa {fmt1(at)} a {fmt1(at + len)} ({len.toFixed(1).replace(".", ",")} s), em segundos do clipe.</div>
    </Grp>
  );
}

function Speed({ man, edit, busy, k }: P & { k: number }) {
  const sh = man.shots[k];
  if (sh.kind !== "clip") return <div className="rv-hint" style={{ padding: "12px 0" }}>Foto não tem velocidade: mude a duração da cena na linha do tempo.</div>;
  const rate = sh.hand?.speed?.rate ?? sh.rate ?? 1;
  const keep = sh.hand?.speed?.keep_pitch ?? true;
  const span = (sh.t1 - sh.t0) * rate;
  return (
    <Grp title="Velocidade" onReset={rate !== 1 ? () => edit([{ op: "set_speed", k, rate: 1 }]) : undefined}>
      <Pr label="Velocidade"><Slider min={50} max={200} step={5} def={100} value={Math.round(rate * 100)} unit="%" disabled={busy} onCommit={(v) => edit([{ op: "set_speed", k, rate: v / 100, keep_pitch: keep }])} /></Pr>
      <Pr label="Duração"><span className="num">{span.toFixed(1).replace(".", ",")} s do clipe → <b>{(sh.t1 - sh.t0).toFixed(1).replace(".", ",")} s</b> na tela</span></Pr>
      <Pr label="Manter o tom"><span style={{ flex: 1 }} /><Switch on={keep} disabled={busy || rate === 1} onChange={(on) => edit([{ op: "set_speed", k, rate, keep_pitch: on }])} /></Pr>
      <div className="rv-hint">A narração não muda de velocidade; as cenas seguintes andam e a última se ajusta ao fim da narração.</div>
    </Grp>
  );
}

const ANIM: Record<string, [AnimKind, string, string][]> = {
  in: [["none", "Nenhuma", "block"], ["push_in", "Aproximar lento", "zoom_in"], ["pull_out", "Afastar lento", "zoom_out"], ["slide", "Deslizar suave", "arrow_forward"], ["fade", "Aparecer", "visibility"]],
  out: [["none", "Nenhuma", "block"], ["push_in", "Aproximar lento", "zoom_in"], ["pull_out", "Afastar lento", "zoom_out"], ["slide", "Deslizar suave", "arrow_back"], ["fade", "Sumir", "visibility_off"]],
  loop: [["none", "Nenhuma", "block"], ["push_in", "Aproximar lento", "zoom_in"], ["pull_out", "Afastar lento", "zoom_out"]],
};
function Anim({ edit, busy, id, spec, layer }: P & { id: string; spec?: AnimSpec; layer?: boolean }) {
  const [slot, setSlot] = useState<"in" | "out" | "loop">(spec?.loop ? "loop" : spec?.out && !spec.in ? "out" : "in");
  const cur = (spec?.[slot]?.kind ?? "none") as AnimKind;
  const dur = slot === "loop" ? 0 : (spec?.[slot] as { dur?: number } | undefined)?.dur ?? 0.6;
  return (
    <>
      <div className="ins-sub"><Seg full items={[["in", "Entrada"], ["out", "Saída"], ["loop", "Contínua"]]} value={slot} onChange={setSlot} /></div>
      <div className="ins-body">
        <Grp title="Animação">
          <Chips items={ANIM[slot]} value={cur} disabled={busy} onChange={(kind) => edit([{ op: "set_animation", id, slot, kind, ...(slot !== "loop" ? { dur } : {}) }])} />
          {slot !== "loop" && cur !== "none" && (
            <div className="pr" style={{ marginTop: 12 }}><span className="lbl">Duração</span><div className="v">
              <Slider min={0.2} max={2} step={0.1} value={dur} unit=" s" disabled={busy} ops={(v) => [{ op: "set_animation", id, slot, kind: cur, dur: v }]} /></div></div>
          )}
          <div className="rv-hint" style={{ marginTop: 8 }}>Só movimentos calmos, com entrada e saída suaves. {slot === "loop" ? "Contínua substitui a entrada e a saída." : "Entrada e saída substituem a contínua."}{layer ? "" : " A cena inteira se move, enquadramento incluído."}</div>
        </Grp>
      </div>
    </>
  );
}

const SLIDERS: [keyof ColorGrade, string][] = [["exposure", "Exposição"], ["contrast", "Contraste"], ["saturation", "Saturação"], ["temperature", "Temperatura"]];
/** run = the scenes of the filter clip the panel was opened from (util.colRun): every change goes to all of them, in one batch. */
function Cor({ man, edit, busy, k, luts, run }: P & { k: number | null; luts: LutItem[]; run?: [number, number] }) {
  const [scope, setScope] = useState<"shot" | "reel">(k === null ? "reel" : "shot");
  const reel = !run && (scope === "reel" || k === null);
  const own: ColorGrade = reel ? man.color || {} : man.shots[k!]?.color || {};
  const base: ColorGrade = reel ? {} : man.color || {};
  const val = (f: keyof ColorGrade) => (own[f] ?? base[f] ?? 0) as number;
  const where = reel ? { all: true } : { k: k! };
  const lut = (own.lut ?? base.lut ?? "") || "";
  /** One edit: the same change on every scene of the clip (run), the reel or the one scene. */
  const gradeOps = (f: Record<string, unknown>): EditOp[] => (run
    ? Array.from({ length: run[1] - run[0] + 1 }, (_, i) => ({ op: "set_color", k: run[0] + i, ...f }) as EditOp)
    : [{ op: "set_color", ...where, ...f } as EditOp]);
  const grade = (f: Record<string, unknown>) => edit(gradeOps(f));
  const scenes = run ? (run[0] === run[1] ? `Cena ${run[0] + 1}` : `Cenas ${run[0] + 1} a ${run[1] + 1}`) : "";
  // the library LUT's data comes once (engine `luts --table`): with it the browser draws every colour edit while it is dragged
  const used = [man.color?.lut, ...man.shots.map((s) => s.color?.lut)].filter((x): x is string => !!x && x !== "none");
  const usedKey = [...new Set(used)].join("|");
  useEffect(() => { usedKey.split("|").filter(Boolean).forEach((id) => void ensureCube(man.job, id)); }, [man.job, usedKey]); // every LUT a scene uses: an edit of the reel grade also regrades them
  const [wantLut, setWantLut] = useState<string | null>(null); // the pick, shown at once while its data loads
  useEffect(() => setWantLut(null), [lut]);
  const pickLut = (id: string) => {
    setWantLut(id);
    if (!id) { grade({ lut: "none" }); return; }
    void ensureCube(man.job, id).then(() => grade({ lut: id })); // with the data the edit is drawn here at once; without it the engine answers
    window.setTimeout(() => setWantLut(null), 6000);
  };
  return (
    <>
      {k !== null && !run && <div className="ins-sub"><Seg full items={[["shot", "Esta cena"], ["reel", "Reel inteiro"]]} value={scope} onChange={setScope} /></div>}
      <div className="ins-body">
        <Grp title="LUT" onReset={Object.keys(own).length ? () => grade({ reset: true }) : undefined}>
          <Pr label="LUT"><select className="field" style={{ flex: 1, minWidth: 0 }} value={wantLut ?? (lut === "none" ? "" : lut)} disabled={busy}
            onChange={(e) => pickLut(e.target.value)}>
            <option value="">Nenhuma</option>{luts.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}</select></Pr>
          {lut && lut !== "none" && <Pr label="Intensidade"><Slider min={0} max={100} def={100} value={Math.round(((own.lut_strength ?? base.lut_strength ?? 1) as number) * 100)} unit="%" disabled={busy}
            ops={(v) => gradeOps({ lut_strength: v / 100 })} /></Pr>}
        </Grp>
        <Grp title="Ajustes">
          {SLIDERS.map(([f, n]) => <Pr key={f} label={n}><Slider min={-100} max={100} def={0} value={Math.round(val(f))} disabled={busy} ops={(v) => gradeOps({ [f]: v })} /></Pr>)}
          <div className="rv-hint">{run ? `${scenes}: cada ajuste vale para todas as cenas deste filtro.` : reel ? "Vale para todas as cenas que não têm cor própria." : "Só esta cena; o resto segue o reel."} A prévia e o vídeo final usam o mesmo cálculo.</div>
        </Grp>
      </div>
    </>
  );
}

/** Where a narration or music block sits on the timeline (it is moved and trimmed there, with the mouse). */
function BlockTime({ man, sel, edit, busy }: { man: PlayerManifest; sel: Sel; edit: (ops: EditOp[]) => void; busy: boolean }) {
  const v = sel?.kind === "vo" ? man.vo.find((x) => x.id === sel.id) : undefined;
  const p = v ? voParts(v)[selPart(sel)] : undefined;
  const b = sel?.kind === "mus" ? man.music[selMus(sel)] : undefined;
  const t0 = p?.t0 ?? b?.t0; const t1 = p?.t1 ?? b?.t1;
  if (t0 == null || t1 == null) return null;
  const from = p ? p.in : b!.src_in;
  const srcDur = (v ? v.dur : b?.dur) ?? 0; // the whole file's length
  const len = t1 - t0;
  return (
    <>
      <Grp title="Na linha do tempo">
        <Pr label="Tempo"><span className="rv-hint">{fmt1(t0)} – {fmt1(t1)} · {(t1 - t0).toFixed(1)} s</span></Pr>
        {from > 0.01 && <Pr label="Começa em"><span className="rv-hint">{fmt1(from)} do áudio</span></Pr>}
        <span className="rv-hint">Arraste o bloco para mover; puxe uma borda para aparar. Ctrl+B divide no cursor.</span>
      </Grp>
      <SourceWindow kind="audio" dur={srcDur} len={len} at={from} disabled={busy}
        onCommit={(at) => edit(v && sel?.kind === "vo"
          ? [{ op: "place_vo", id: v.id, part: selPart(sel), in: at, out: at + len }]
          : [{ op: "place_music", k: selMus(sel!), t0, t1, src_in: at }])} />
    </>
  );
}

/** A music block: where it is, its volume and fades, its volume points, the reel's ducking, replace / delete. */
function MusicPanel({ man, edit, busy, k, go }: P & { k: number; go: (where: string) => void }) {
  const b = man.music[k];
  if (!b) return null;
  const pts = kfShown(b);
  const dbs = (v: number) => (v <= -60 ? "mudo" : `${v > 0 ? "+" : ""}${v} dB`);
  return (
    <>
      <BlockTime man={man} sel={musSel(k)} edit={edit} busy={busy} />
      {(b.title || b.dur) && (
        <Grp title="Arquivo">
          <span className="rv-hint">{[b.title, b.dur ? `${fmt(b.dur)} de áudio` : null, b.upload ? "enviado por você" : null].filter(Boolean).join(" · ")}</span>
        </Grp>
      )}
      <Mix man={man} edit={edit} busy={busy} target={`music:${k}`} />
      {(
        <Grp title="Pontos de volume" onReset={pts.length ? () => edit([{ op: "set_music_kf", k, kf: [] }]) : undefined}>
          {pts.map(([s, db]) => (
            <Pr key={s} label={fmt1(b.t0 + s - b.src_in)}>
              <span className="rv-hint" style={{ flex: 1 }}>{dbs(db)}</span>
              <button className="rv-ib" title="Remover este ponto" disabled={busy} onClick={() => edit([{ op: "set_music_kf", k, kf: pts.filter((p) => p[0] !== s) }])}><Icon name="close" size={15} /></button>
            </Pr>
          ))}
          <div className="rv-hint">{pts.length
            ? "Arraste um ponto na linha do tempo para mudar o momento e o volume. Delete, ou arrastar para fora do bloco, remove."
            : "Clique na linha branca do bloco, na linha do tempo, para criar um ponto. Com dois ou mais pontos o volume sobe e desce entre eles."}</div>
        </Grp>
      )}
      {b.kind === "clip" ? <ClipDuck k={k} b={b} edit={edit} busy={busy} /> : b.kind !== "sfx" && <Ducking man={man} edit={edit} busy={busy} />}
      <div style={{ paddingTop: 10, display: "flex", gap: 8, flexWrap: "wrap" }}>
        {b.kind === "clip"
          ? <button className="rv-btn" disabled={busy} onClick={() => edit([{ op: "attach_audio", music: k }])}><Icon name="link" size={16} />Restaurar áudio no clipe</button>
          : <button className="rv-btn" onClick={() => go("lib:audio")}><Icon name="library_music" size={16} />Trocar música</button>}
        <button className="rv-btn" disabled={busy} onClick={() => edit([{ op: "delete_music", k }])}><Icon name="delete" size={16} />Excluir bloco</button>
      </div>
    </>
  );
}

/** "Baixar a música durante a fala": one setting for the whole reel (engine set_duck). */
/** A clip's sound split off to the Áudio track (engine edit_link): it goes down while the narration speaks, like the
 *  clip did (Phill 2026-11-25). Its own switch and depth; the music's ducking is a different setting. */

const duckTouched = (d: ClipDuck) => (["db", "pre", "down", "up", "post"] as (keyof DuckShape)[]).some((k) => Math.abs(d[k] - d.def[k]) > 1e-6);

function ClipDuck({ k, b, edit, busy }: { k: number; b: PlayerManifest["music"][number]; edit: P["edit"]; busy: boolean }) {
  const d = b.duck;
  if (!d) return null;
  const on = d.on !== false;
  const target = `mus:${k}`;
  return (
    <Grp title="Abaixar durante a narração" onReset={!on || duckTouched(d) ? () => edit([{ op: "set_audio_duck", target, reset: true }]) : undefined}
      right={<Switch on={on} disabled={busy} title={on ? "Desligar: o som do clipe fica no mesmo volume durante a narração" : "Ligar"} onChange={(v) => edit([{ op: "set_audio_duck", target, on: v }])} />}>
      {on ? (
        <>
          <DuckEditor target={target} d={d} edit={edit} busy={busy} />
          <div className="rv-hint">Arraste os pontos para mudar quanto baixa, quando começa e quanto tempo leva. Com a trilha alta, a mesma curva aparece no bloco da linha do tempo.</div>
        </>
      ) : <div className="rv-hint">O som do clipe fica no mesmo volume durante a narração.</div>}
    </Grp>
  );
}

function Ducking({ man, edit, busy }: P) {
  // a version opened before any edit of this kind has no numbers yet: the house style's (the first change brings the real ones)
  const d = man.audio?.duck ?? { on: true, db: -15, attack: 0.12, release: 0.3, def: { db: -15, attack: 0.12, release: 0.3 } };
  const touched = !d.on || d.db !== d.def.db || d.attack !== d.def.attack || d.release !== d.def.release;
  return (
    <Grp title="Baixar a música durante a fala" onReset={touched ? () => edit([{ op: "set_duck", reset: true }]) : undefined}
      right={<Switch on={d.on} disabled={busy} title={d.on ? "Desligar: a música fica no mesmo volume durante a fala" : "Ligar"} onChange={(on) => edit([{ op: "set_duck", on }])} />}>
      {d.on ? (
        <>
          <Pr label="Quanto baixa"><Slider min={-30} max={0} def={Math.round(d.def.db)} value={Math.round(d.db)} show={(v) => `${v} dB`} disabled={busy} ops={(v) => [{ op: "set_duck", db: v }]} /></Pr>
          <Pr label="Descida"><Slider min={0.05} max={2} step={0.01} def={d.def.attack} value={d.attack} unit=" s" disabled={busy} ops={(v) => [{ op: "set_duck", attack: v }]} /></Pr>
          <Pr label="Volta"><Slider min={0.1} max={3} step={0.05} def={d.def.release} value={d.release} unit=" s" disabled={busy} ops={(v) => [{ op: "set_duck", release: v }]} /></Pr>
          <div className="rv-hint">Vale para todas as músicas do vídeo. Os pontos de volume de cada bloco continuam valendo por cima.</div>
        </>
      ) : <div className="rv-hint">A música fica no mesmo volume durante a fala. Ajuste à mão com o volume ou com os pontos de volume.</div>}
    </Grp>
  );
}

/** One of the look's entrance sounds ("Efeitos sonoros"): its time, its own volume, back to its graphic, delete. */
function SfxPanel({ man, edit, busy, id }: P & { id: string }) {
  const x = sfxOf(man, id);
  if (!x) return null;
  const t1 = sfxEnd(x);
  const own = !!x.hand || !!x.cut || !!x.db;
  return (
    <>
      <Grp title="Na linha do tempo">
        <Pr label="Tempo"><span className="rv-hint">{fmt1(x.t)} – {fmt1(t1)} · {(t1 - x.t).toFixed(1)} s</span></Pr>
        <span className="rv-hint">{x.hand ? "Colocado à mão: não acompanha mais o gráfico dele." : "Acompanha o gráfico dele. Arraste para dar um tempo próprio; puxe uma borda para aparar."}</span>
      </Grp>
      <Grp title="Volume" onReset={x.db ? () => edit([{ op: "set_volume", target: `sfx:${id}`, db: null }]) : undefined}>
        <Pr label="Volume"><Slider min={-30} max={12} def={0} value={Math.round(x.db ?? 0)} show={(v) => `${v > 0 ? "+" : ""}${v} dB`} disabled={busy} ops={(v) => [{ op: "set_volume", target: `sfx:${id}`, db: v }]} /></Pr>
      </Grp>
      <div style={{ paddingTop: 10, display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button className="rv-btn" disabled={busy || !own} title={own ? undefined : "Este efeito sonoro já acompanha o gráfico dele."} onClick={() => edit([{ op: "reset_sfx", id }])}><Icon name="history" size={16} />Voltar ao gráfico</button>
        <button className="rv-btn" disabled={busy} onClick={() => edit([{ op: "delete_sfx", id }])}><Icon name="delete" size={16} />Excluir</button>
      </div>
    </>
  );
}

function Mix({ man, edit, busy, target }: P & { target: string }) {
  const m = man.mix?.[target] ?? man.mix?.[target.startsWith("music") ? "music" : target] ?? { db: 0, fade_in: 0, fade_out: 0 };
  const dbs = (v: number) => `${v > 0 ? "+" : ""}${v} dB`;
  return (
    <Grp title="Volume" onReset={m.db || target.startsWith("music") ? () => edit([{ op: "set_volume", target, db: null }, { op: "set_fade", target, in: null, out: null }]) : undefined}>
      <Pr label="Volume"><Slider min={-30} max={12} def={0} value={Math.round(m.db)} show={dbs} disabled={busy} ops={(v) => [{ op: "set_volume", target, db: v }]} /></Pr>
      <Pr label="Entrada suave"><Slider min={0} max={5} step={0.1} def={0} value={Math.round(m.fade_in * 10) / 10} unit=" s" disabled={busy} ops={(v) => [{ op: "set_fade", target, in: v }]} /></Pr>
      <Pr label="Saída suave"><Slider min={0} max={5} step={0.1} def={0} value={Math.round(m.fade_out * 10) / 10} unit=" s" disabled={busy} ops={(v) => [{ op: "set_fade", target, out: v }]} /></Pr>
      <div className="rv-hint">{target.startsWith("music") ? "Ajuste sobre o nível do FAROL: a música continua abaixando sob a narração." : "Ajuste sobre o nível do FAROL. O abaixar durante a narração (quando ligado) continua valendo por cima."}</div>
    </Grp>
  );
}

function ClipSound({ man, edit, busy, k }: P & { k: number }) {
  const sh = man.shots[k];
  const src = man.sources[sh.src];
  if (sh.kind !== "clip") return <div className="rv-hint" style={{ padding: "12px 0" }}>Foto não tem som.</div>;
  const bite = !!sh.bite; // the speaker's own voice (a soundbite): the mode is that voice's
  const def = bite ? "normal" : src?.has_audio ? "under_vo" : "mute"; // what the engine picks for a new clip
  const cur = bite ? sh.voice ?? "normal" : sh.audio;
  const m = man.mix?.[`shot:${k}`];
  const target = `shot:${k}`;
  const touched = cur !== def || !!m?.db || !!m?.fade_in || !!m?.fade_out || (!!sh.duck && duckTouched(sh.duck));
  return (
    <>
      <Grp title="Som do clipe" onReset={touched ? () => edit([{ op: "set_audio", k, mode: def }, { op: "set_volume", target, db: null }, { op: "set_fade", target, in: null, out: null }, { op: "set_audio_duck", target, reset: true }]) : undefined}>
        <AudioModePicker value={cur as "mute" | "under_vo" | "ambient" | "normal"} onChange={(mode) => edit([{ op: "set_audio", k, mode }])} disabled={busy} hasSound={!!src?.has_audio} />
        {!src?.has_audio && <div className="rv-hint" style={{ marginTop: 8 }}>Este vídeo não tem som.</div>}
        <div className="rv-hint" style={{ marginTop: 8 }}>{AUDIO_HINT[cur] ?? ""}{bite ? " É a fala da própria pessoa neste clipe." : ""}</div>
      </Grp>
      {cur === "under_vo" && sh.duck && (
        <Grp title="Abaixar durante a narração" onReset={duckTouched(sh.duck) ? () => edit([{ op: "set_audio_duck", target, reset: true }]) : undefined}>
          <DuckEditor target={target} d={sh.duck} edit={edit} busy={busy} />
          <div className="rv-hint">Arraste os pontos: quanto baixa, quanto antes da narração, e quanto tempo leva para descer e para voltar. Com a trilha do vídeo alta, a mesma curva aparece no clipe.</div>
        </Grp>
      )}
      {cur !== "mute" && <Mix man={man} edit={edit} busy={busy} target={target} />}
    </>
  );
}

function TextStyle({ man, edit, busy, sel, focusText, onFocused, go, alive }: P & { sel: Extract<Sel, { kind: "cap" } | { kind: "text" }>; focusText: boolean; onFocused: () => void; go: (where: string) => void; alive: (id: string) => boolean }) {
  const [all, setAll] = useState(true);
  const layer = sel.kind === "text" ? man.layers?.find((x) => x.id === sel.id) : undefined;
  const chunk = sel.kind === "cap" ? man.captions.chunks[sel.i] : undefined;
  const cap = layer && layer.kind === "text" ? layer.cap : man.captions;
  const c0 = layer && layer.kind === "text" ? layer.cap.chunks[0] : chunk;
  const fonts = man.text_fonts || [];
  const fam = (c0?.ff || cap.family || "").toLowerCase();
  const font = fonts.find((f) => fam.startsWith(f.family.toLowerCase()))?.family ?? "";
  const size = Math.round(c0?.em ?? cap.em);
  const color = (c0?.fill || cap.fill || "#FFFFFF").toUpperCase();
  const align = (c0?.align || cap.align || "center") as TextAlign;
  const y = Math.round(((c0?.y ?? cap.y) / H) * 100);
  const x = Math.round(((c0?.x ?? cap.x) / W) * 100); // the anchor of the alignment, as the player draws it
  const bold = (cap.weight ?? 700) >= 600 || /700|bold/i.test(fam);
  const italic = /italic/i.test(fam);
  const target = layer ? null : all ? "captions" : `chunk:${chunk?.key}`;
  const sendOps = (f: Record<string, unknown>): EditOp[] => (layer ? [{ op: "update_layer", id: layer.id, ...f }] : [{ op: "set_text_style", target: target!, ...f } as EditOp]);
  const send = (f: Record<string, unknown>) => edit(sendOps(f));
  const layerText = layer && layer.kind === "text" ? layer.text : "";
  const [txt, setTxt] = useState(layerText);
  const ta = useRef<HTMLTextAreaElement>(null);
  // a caption's own text field (set_caption_text): what the caption shows; the narration (Roteiro) is a different text
  const capShown = chunk ? (chunk.wt ?? chunk.lines.join(" ")) : "";
  const [ctxt, setCtxt] = useState(capShown);
  const cta = useRef<HTMLTextAreaElement>(null);
  const sent = useRef<string | null>(null); // Enter sends, then the blur it causes must not send the same text again
  useEffect(() => { sent.current = null; if (document.activeElement !== cta.current) setCtxt(capShown); }, [capShown]);
  const capSend = () => {
    if (!chunk?.key || ctxt === capShown || sent.current === ctxt) return;
    sent.current = ctxt;
    edit([{ op: "set_caption_text", key: chunk.key, text: ctxt }]); // an empty / too long text is refused with its reason
    if (!ctxt.trim() || ctxt.trim().length > 120 || ctxt.trim().split(/\s+/).length > 10) setCtxt(capShown);
  };
  // the field follows the layer's text (undo, the canvas editor) but never under the user's fingers: a new layer's
  // first manifest from the engine (or any other answer) arrives while they may be typing (REVIEW-2 B7)
  useEffect(() => { if (document.activeElement !== ta.current) setTxt(layerText); }, [layerText]);
  // the native picker fires on every drag: send once it settles. This component is keyed by the selection, and what is
  // waiting is sent to the layer it was picked for when the picker closes or the selection changes (never to the next one).
  const [pick, setPick] = useState<string | null>(null);
  const wait = useRef<{ v: string; cur: string; send: (f: Record<string, unknown>) => void; id?: string } | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const flush = () => {
    window.clearTimeout(timer.current);
    const w = wait.current;
    wait.current = null;
    if (w && w.v.toUpperCase() !== w.cur && (!w.id || alive(w.id))) w.send({ color: w.v.toUpperCase() }); // never to a layer just deleted (B11)
  };
  const flushRef = useRef(flush);
  flushRef.current = flush;
  useEffect(() => () => flushRef.current(), []);
  const api = useContext(EditCtx);
  const choose = (v: string) => {
    wait.current = { v, cur: color, send, id: layer?.id };
    setPick(v);
    api?.live(sendOps({ color: v.toUpperCase() })); // the picture follows the picker at once; the colour is sent when it settles
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { flush(); setPick(null); }, 450);
  };
  useEffect(() => { if (focusText) { ta.current?.focus(); ta.current?.select(); onFocused(); } }, [focusText, onFocused]);
  return (
    <>
      {!layer && <div style={{ paddingTop: 8 }}><Seg full items={[["all", "Todas as legendas"], ["one", "Só esta legenda"]]} value={all ? "all" : "one"} onChange={(v) => setAll(v === "all")} /></div>}
      <Grp title="Texto">
        {layer ? (
          <textarea ref={ta} className="ta" rows={3} value={txt} disabled={busy} maxLength={300} onChange={(e) => setTxt(e.target.value)}
            onKeyDown={(e) => { if (e.key !== "Escape") e.stopPropagation(); }} onBlur={() => txt.trim() && layer.kind === "text" && txt !== layer.text && send({ text: txt })} />
        ) : <textarea ref={cta} className="ta" rows={2} value={ctxt} disabled={busy || !chunk?.key || chunk.off} maxLength={120} aria-label="Texto da legenda"
          onChange={(e) => setCtxt(e.target.value)} onBlur={capSend}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); capSend(); cta.current?.blur(); } else if (e.key !== "Escape") e.stopPropagation(); }} />}
        {!layer && chunk?.orig != null && <button className="rv-btn" style={{ marginTop: 8 }} disabled={busy} onClick={() => edit([{ op: "set_caption_text", key: chunk.key!, reset: true }])}><Icon name="undo" size={16} />Voltar ao texto da fala</button>}
        {!layer && !chunk?.key && <div className="rv-hint" style={{ marginTop: 6, color: "var(--warn)" }}>Esta versão é anterior ao visual da casa: o texto das legendas só pode ser editado em uma versão nova (Gerar nova versão).</div>}
        {!layer && !!chunk?.key && <div className="rv-hint" style={{ marginTop: 6 }}>{chunk?.orig != null ? `A fala diz: “${chunk.orig}”. ` : ""}Este texto muda só o que aparece na tela, só nesta legenda. A narração e o áudio não mudam.</div>}
        <div className="rv-hint" style={{ marginTop: 6 }}>{layer ? "Texto livre: nomes e números sem fonte no envio aparecem como aviso." : "A palavra em destaque (amarela) é escolhida pelo kit; mudar o estilo aqui vale para o corte todo."}</div>
      </Grp>
      <Grp title="Estilo" onReset={!layer ? () => send({ reset: true }) : undefined}>
        <Pr label="Fonte"><select className="field" style={{ flex: 1 }} value={font} disabled={busy} onChange={(e) => send({ font: e.target.value })}>
          {!font && <option value="">Fonte da casa</option>}{fonts.map((f) => <option key={f.family} value={f.family}>{f.family}</option>)}</select></Pr>
        <Pr label="Tamanho"><Slider min={16} max={200} value={size} disabled={busy} ops={(v) => sendOps({ size: v })} /></Pr>
        <Pr label="Cor">{COLORS.map((c) => <button key={c} className={`swatch${color === c ? " on" : ""}`} style={{ background: c }} disabled={busy} title={c} onClick={() => send({ color: c })} />)}
          <input type="color" className="swatch-pick" title="Outra cor" disabled={busy} value={pick ?? (/^#[0-9A-F]{6}$/.test(color) ? color : "#FFFFFF")}
            onChange={(e) => choose(e.target.value)} onBlur={() => { flush(); setPick(null); api?.live(null); }} /></Pr>
        <Pr label="Formato"><div className="aligns">
          <button className={`rv-ib${bold ? " on" : ""}`} title="Negrito" disabled={busy} onClick={() => send({ bold: !bold })}><Icon name="format_bold" size={17} /></button>
          <button className={`rv-ib${italic ? " on" : ""}`} title="Itálico (só fontes com itálico de verdade)" disabled={busy} onClick={() => send({ italic: !italic })}><Icon name="format_italic" size={17} /></button>
          {(["left", "center", "right"] as TextAlign[]).map((a) => (
            <button key={a} className={`rv-ib${align === a ? " on" : ""}`} disabled={busy} title={a === "left" ? "À esquerda" : a === "right" ? "À direita" : "Centro"} onClick={() => send({ align: a })}>
              <Icon name={`format_align_${a}`} size={17} /></button>
          ))}
        </div></Pr>
      </Grp>
      <Grp title="Posição">
        <Pr label="Horizontal"><Slider min={0} max={100} def={50} value={clamp(x, 0, 100)} unit="%" disabled={busy} ops={(v) => sendOps({ x: v / 100 })} /></Pr>
        <Pr label="Altura na tela"><Slider min={10} max={90} value={clamp(y, 10, 90)} unit="%" disabled={busy} ops={(v) => sendOps({ y: v / 100 })} /></Pr>
        <div className="rv-hint">O FAROL avisa se o texto cair fora da zona segura ou sobre um rosto.</div>
      </Grp>
      {layer && <LayerTime man={man} edit={edit} busy={busy} id={layer.id} />}
    </>
  );
}

function LayerTime({ man, edit, busy, id }: P & { id: string }) {
  const L = man.layers?.find((x) => x.id === id);
  if (!L) return null;
  const body = man.body ?? man.duration;
  return (
    <Grp title="Tempo e camada">
      <Pr label="Início / fim"><NumField k="de" step={0.1} value={Math.round(L.t0 * 10) / 10} disabled={busy} onCommit={(v) => edit([{ op: "update_layer", id, t0: clamp(v, 0, L.t1 - 0.3) }])} />
        <NumField k="até" step={0.1} value={Math.round(L.t1 * 10) / 10} disabled={busy} onCommit={(v) => edit([{ op: "update_layer", id, t1: clamp(v, L.t0 + 0.3, body) }])} /></Pr>
      <Pr label="Ordem"><button className="rv-btn" title="Subir uma camada" disabled={busy} onClick={() => edit([{ op: "set_layer_order", id, dir: "up" }])}><Icon name="arrow_upward" size={15} />Para frente</button>
        <button className="rv-btn" title="Descer uma camada" disabled={busy} onClick={() => edit([{ op: "set_layer_order", id, dir: "down" }])}><Icon name="arrow_downward" size={15} />Para trás</button>
        <button className="rv-ib" title="Trazer para a frente" disabled={busy} onClick={() => edit([{ op: "set_layer_order", id, dir: "top" }])}><Icon name="vertical_align_top" size={18} /></button>
        <button className="rv-ib" title="Enviar para trás" disabled={busy} onClick={() => edit([{ op: "set_layer_order", id, dir: "bottom" }])}><Icon name="vertical_align_bottom" size={18} /></button></Pr>
      <button className="rv-btn quiet" title="Excluir (Del)" disabled={busy} onClick={() => edit([{ op: "delete_layer", id }])}><Icon name="delete" size={16} />Excluir</button>
    </Grp>
  );
}

function Element({ man, edit, busy, saving, sel, grab, onGrabbed }: P & { sel: Extract<Sel, { kind: "gfx" } | { kind: "el" }>; grab?: boolean; onGrabbed?: () => void }) {
  if (sel.kind === "gfx") {
    const gid = wmSeg(sel.id) != null ? "watermark" : sel.id; // every piece of a split logo is the same logo
    const item = man.look?.items?.find((x) => x.id === gid);
    const g = man.look?.graphics.find((x) => x.id === gid);
    const bx = man.look?.boxes?.[gid] || { dx: 0, dy: 0, scale: 1 };
    const movable = !!g?.bbox || (gid === "watermark" && !!man.look?.watermark);
    const boxOps = (f: { dx?: number; dy?: number; scale?: number; reset?: boolean }): EditOp[] => [{ op: "set_graphic_box", id: gid, ...f }];
    const box = (f: { dx?: number; dy?: number; scale?: number; reset?: boolean }) => edit(boxOps(f));
    const src = gid === "watermark" ? man.look?.watermark : sel.id === "end_card" ? man.look?.end_card : g;
    const params = src?.params, pdef = src?.pdef;
    const wm = gid === "watermark";
    return (
      <>
        {params && pdef && !wm && <ParamForm params={params} pdef={pdef} busy={busy} saving={saving} grab={grab} onGrabbed={onGrabbed}
          onSet={(k, v) => edit([{ op: "set_look_params", id: sel.id, params: { [k]: v } }])}
          onResetAll={() => edit([{ op: "set_look_params", id: sel.id, reset: true }])} />}
        {wm && params && (
          <Grp title="Aparência do logo">
            <Pr label="Opacidade"><Slider min={5} max={100} def={33} value={Math.round(Number(params.opacity) * 100)} unit="%" disabled={busy}
              ops={(v) => [{ op: "set_look_params", id: "watermark", params: { opacity: v / 100 } }]} /></Pr>
            <Pr label="Altura"><Slider min={10} max={95} def={70} value={Math.round(Number(params.y_pct) * 100)} unit="%" disabled={busy}
              ops={(v) => [{ op: "set_look_params", id: "watermark", params: { y_pct: v / 100 } }]} /></Pr>
          </Grp>
        )}
        {!params && gid !== "watermark" && <div className="rv-hint" style={{ padding: "10px 0" }}>Os textos e as cores deste gráfico se editam numa versão nova (Gerar nova versão): esta é anterior a esse recurso.</div>}
        <Grp title={gid === "watermark" ? "Marca d'água" : "Posição e tamanho"}>
          {item && <Pr label="Mostrar"><span style={{ flex: 1 }} /><Switch on={item.on} disabled={busy} onChange={(on) => edit([{ op: "set_graphic", id: gid, on }])} /></Pr>}
          {movable && <>
            <Pr label="Escala"><Slider min={30} max={300} def={100} value={Math.round(bx.scale * 100)} unit="%" disabled={busy} ops={(v) => boxOps({ scale: v / 100 })} /></Pr>
            <Pr label="Posição"><NumField k="X" value={Math.round(bx.dx)} disabled={busy} ops={(v) => boxOps({ dx: clamp(v, -1920, 1920) })} />
              <NumField k="Y" value={Math.round(bx.dy)} disabled={busy} ops={(v) => boxOps({ dy: clamp(v, -1920, 1920) })} /></Pr>
            {(bx.dx !== 0 || bx.dy !== 0 || bx.scale !== 1) && <Pr label=""><button className="rv-btn quiet" disabled={busy} onClick={() => box({ reset: true })}><Icon name="auto_fix_high" size={15} />Posição e tamanho automáticos</button></Pr>}
            <div className="rv-hint">Na Prévia: arraste para mover, puxe um canto para mudar o tamanho. Posição em pixels a partir de onde o FAROL colocou.</div>
          </>}
          {g && <Pr label="Mistura"><select className="field" style={{ flex: 1 }} value={g.blend || "normal"} disabled={busy} onChange={(e) => edit([{ op: "set_blend", id: sel.id, mode: e.target.value as "normal" | "screen" }])}>
            <option value="normal">Normal</option><option value="screen">Tela (screen)</option></select></Pr>}
          <div className="rv-hint">Peça do visual da casa, colocada pelo FAROL longe dos rostos.</div>
        </Grp>
        <PieceTime man={man} edit={edit} busy={busy} id={sel.id} />
      </>
    );
  }
  const L = man.layers?.find((x) => x.id === sel.id);
  if (!L || L.kind !== "element") return null;
  const cx = L.bbox ? Math.round(((L.bbox[0] + L.bbox[2]) / 2 / W) * 100) : 50;
  const cy = L.bbox ? Math.round(((L.bbox[1] + L.bbox[3]) / 2 / H) * 100) : 50;
  return (
    <>
      {L.params && L.pdef && <ParamForm params={L.params} pdef={L.pdef} busy={busy} saving={saving} grab={grab} onGrabbed={onGrabbed}
        onSet={(k, v) => edit([{ op: "update_layer", id: L.id, params: { [k]: v } }])}
        onResetAll={() => edit([{ op: "update_layer", id: L.id, params: { ...L.pdef } }])} />}
      <Grp title="Posição e tamanho">
        <Pr label="Escala"><Slider min={25} max={300} def={100} value={Math.round(L.scale * 100)} unit="%" disabled={busy} ops={(v) => [{ op: "update_layer", id: L.id, scale: v / 100 }]} /></Pr>
        <Pr label="Posição"><NumField k="X %" value={cx} disabled={busy} ops={(v) => [{ op: "update_layer", id: L.id, x: clamp(v, 0, 100) / 100, y: cy / 100 }]} />
          <NumField k="Y %" value={cy} disabled={busy} ops={(v) => [{ op: "update_layer", id: L.id, x: cx / 100, y: clamp(v, 0, 100) / 100 }]} /></Pr>
        {L.placed === "hand" && <Pr label=""><button className="rv-btn quiet" disabled={busy} onClick={() => edit([{ op: "update_layer", id: L.id, x: null, y: null }])}><Icon name="auto_fix_high" size={15} />Posição automática</button></Pr>}
        <Pr label="Mistura"><select className="field" style={{ flex: 1 }} value={L.blend || "normal"} disabled={busy} onChange={(e) => edit([{ op: "set_blend", id: L.id, mode: e.target.value as "normal" | "screen" }])}>
          <option value="normal">Normal</option><option value="screen">Tela (screen)</option></select></Pr>
        <div className="rv-hint">{L.placed === "hand" ? "Posição escolhida à mão: o FAROL só avisa se cobrir um rosto." : "Posição automática: fora dos rostos e da zona dos botões."}</div>
      </Grp>
      <LayerTime man={man} edit={edit} busy={busy} id={L.id} />
    </>
  );
}

/** When a house piece (card, graphic, logo) is on screen: start and end in seconds. One set_graphic_box (dt / dl are
 * counted from where and how long the look made it, so the fields turn the wanted times into those). */
function PieceTime({ man, edit, busy, id }: P & { id: string }) {
  const g = man.look?.graphics.find((x) => x.id === id);
  const wi = wmSeg(id);
  const wm = wi != null ? man.look?.watermark : undefined;
  const pieces = wm && man.look?.boxes?.watermark?.spans != null; // the logo cut into pieces: each piece has its own times
  if (!g && !wm) return null;
  if (g && g.kind === "transition") return null;
  if (wm && !wm.segs[wi!]) return null;
  const t0 = g ? g.t0 : pieces ? wm!.segs[wi!][0] : wm!.segs[0][0];
  const t1 = g ? g.t1 : pieces ? wm!.segs[wi!][1] : wm!.segs[wm!.segs.length - 1][1];
  const src = g ?? wm!;
  const base = t0 - (src.dt ?? 0);
  const ln0 = t1 - t0 - (src.dl ?? 0);
  const body = man.body ?? man.duration;
  const r3 = (x: number) => Math.round(x * 1000) / 1000;
  const set = (a: number, b: number) => edit([pieces ? { op: "set_watermark_span", i: wi!, t0: r3(a), t1: r3(b) } : { op: "set_graphic_box", id: wm ? "watermark" : id, dt: r3(a - base), dl: r3(b - a - ln0) }]);
  return (
    <Grp title="Tempo" onReset={(pieces || src.dt || src.dl) ? () => edit([{ op: "set_graphic_box", id: wm ? "watermark" : id, dt: 0, dl: 0 }]) : undefined}>
      <Pr label="Início / fim"><NumField k="de" step={0.1} value={Math.round(t0 * 10) / 10} disabled={busy} onCommit={(v) => set(clamp(v, 0, t1 - 0.5), t1)} />
        <NumField k="até" step={0.1} value={Math.round(t1 * 10) / 10} disabled={busy} onCommit={(v) => set(t0, clamp(v, t0 + 0.5, body))} /></Pr>
      <div className="rv-hint">Na linha do tempo você também arrasta o bloco e as bordas. Duração {Math.round((t1 - t0) * 10) / 10} s.</div>
    </Grp>
  );
}

function Trans({ man, edit, busy, k, focus, onFocused }: P & { k: number; focus?: boolean; onFocused?: () => void }) {
  const tr = (man.transitions || []).find((x) => x.shot === k);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { // menu "Duração…": the duration slider gets the keyboard
    if (!focus) return;
    box.current?.querySelector<HTMLInputElement>("input[type=range]")?.focus();
    onFocused?.();
  }, [focus, onFocused]);
  if (!tr) return <div className="empty">Corte seco.</div>;
  return (
    <div ref={box}><Grp title="Tipo e duração">
      <Pr label="Tipo"><select className="field" style={{ flex: 1 }} value={tr.type} disabled={busy} onChange={(e) => edit([{ op: "set_transition", k, type: e.target.value as typeof tr.type, dur: tr.dur }])}>
        {TRANS.map((x) => <option key={x.type} value={x.type}>{x.label}</option>)}</select></Pr>
      <Pr label="Duração"><Slider min={0.2} max={1.5} step={0.05} def={0.5} value={tr.dur} unit=" s" disabled={busy} ops={(v) => [{ op: "set_transition", k, type: tr.type, dur: v }]} /></Pr>
      <button className="rv-btn quiet" disabled={busy} onClick={() => edit([{ op: "set_transition", k, type: null }])}><Icon name="delete" size={16} />Remover (corte seco)</button>
    </Grp></div>
  );
}

function Faces({ man, edit, busy, k, t, seek, faces, drawing, onDraw, onShowFaces }: P & {
  k: number; t: number; seek: (t: number) => void; faces: FacesFile | null; drawing: number | null; onDraw: (k: number | null) => void; onShowFaces: () => void;
}) {
  if (man.censor?.unavailable) return <div className="rv-hint ovcz-warn" style={{ margin: "10px 0", display: "flex", gap: 6, alignItems: "flex-start", color: "var(--warn)" }}><Icon name="warning" size={16} />{man.censor.unavailable}</div>;
  if (!faces) return <div className="rv-hint" style={{ padding: "12px 0" }}>A detecção de rostos não está disponível nesta versão.</div>;
  const all = faces.all || { on: false, except_speaker: false };
  const map = new Map<string, { id: string; on: boolean; speaker: boolean; t0: number; t1: number; ks: Set<number> }>();
  faces.shots.forEach((s) => s.faces.forEach((f) => {
    if (!f.keys.length) return;
    const e = map.get(f.id) || { id: f.id, on: f.on, speaker: f.speaker, t0: Infinity, t1: -Infinity, ks: new Set<number>() };
    e.on = e.on || f.on;
    e.t0 = Math.min(e.t0, f.keys[0][0]);
    e.t1 = Math.max(e.t1, f.keys[f.keys.length - 1][0]);
    e.ks.add(s.k);
    map.set(f.id, e);
  }));
  (faces.overlays || []).forEach((s) => s.faces.forEach((f) => {
    if (!f.keys.length) return;
    const e = map.get(f.id) || { id: f.id, on: f.on, speaker: f.speaker, t0: Infinity, t1: -Infinity, ks: new Set<number>() };
    e.on = e.on || f.on;
    e.t0 = Math.min(e.t0, f.keys[0][0]);
    e.t1 = Math.max(e.t1, f.keys[f.keys.length - 1][0]);
    map.set(f.id, e);
  }));
  const list = [...map.values()].sort((a, b) => a.t0 - b.t0);
  const manual = man.censor?.shots.find((s) => s.k === k)?.boxes.filter((b) => b.kind === "manual") || [];
  const sh = man.shots[k];
  return (
    <>
      <Grp title="Ocultar rostos">
        <div className="rv-hint" style={{ marginBottom: 8, display: "flex", gap: 6, alignItems: "center", color: "var(--warn)" }}><Icon name="lock" size={14} />Fica gravado no vídeo final. Os arquivos originais não mudam.</div>
        <div style={{ display: "flex", gap: 6, marginBottom: 8, flexWrap: "wrap", alignItems: "center" }}>
          <button className="rv-btn" disabled={busy} onClick={() => edit([{ op: "censor_all", scope: "reel", on: true, except_speaker: all.except_speaker }])}>Ocultar todos</button>
          <button className="rv-btn quiet" disabled={busy} onClick={() => edit([{ op: "censor_all", scope: "reel", on: false, except_speaker: all.except_speaker },
            ...(list.some((f) => f.on) ? [{ op: "censor_faces" as const, track_ids: list.filter((f) => f.on).map((f) => f.id), on: false }] : [])])}>Mostrar todos</button>
          <span style={{ flex: 1 }} /><span className="lbl">exceto quem fala</span>
          <Switch on={all.except_speaker} disabled={busy} onChange={(x) => edit([{ op: "censor_all", scope: "reel", on: all.on, except_speaker: x }])} />
        </div>
        {!list.length && <div className="rv-hint">Nenhum rosto detectado neste reel.</div>}
        {list.map((f, i) => (
          <div key={f.id} className="face" onClick={() => { onShowFaces(); seek(f.t0 + 0.05); }}>
            <span className={`fi${f.on ? " on" : ""}`}><Icon name={f.on ? "face_retouching_off" : "face"} size={20} /></span>
            <div>Rosto {i + 1}{f.speaker && <span className="badge" style={{ marginLeft: 6 }}>fala</span>}
              <small className="num">{fmt(f.t0)}–{fmt(f.t1)}{f.ks.size ? ` · cena ${[...f.ks].map((x) => x + 1).join(", ")}` : ""}{(faces.overlays || []).some((s) => s.faces.some((x) => x.id === f.id)) ? " · sobreposição" : ""}</small></div>
            <span onClick={(e) => e.stopPropagation()}><Switch on={f.on} disabled={busy} title={f.on ? "Mostrar" : "Ocultar"} onChange={(on) => edit([{ op: "censor_face", track_id: f.id, on }])} /></span>
          </div>
        ))}
        <div className="rv-hint" style={{ marginTop: 6 }}>Ou clique num rosto no vídeo (botão de rosto na prévia).</div>
        <div className="rv-hint" style={{ marginTop: 6 }}>A mesma pessoa é seguida sozinha quando some e volta, mas é aproximado: quem sai por mais de ~6 s ou volta longe pode precisar ser ocultado de novo à mão.</div>
      </Grp>
      <Grp title="Estilo">
        <Chips value={faces.style} disabled={busy} onChange={(style) => edit([{ op: "set_censor_style", style }])}
          items={[["pixel", "Pixelado", "grid_on"], ["blur", "Pixelado + desfoque", "blur_on"], ["solid", "Bloco", "square"]]} />
      </Grp>
      <Grp title="Rosto não detectado?">
        <button className={`rv-btn${drawing === k ? " primary" : ""}`} disabled={busy} onClick={() => { if (drawing === k) onDraw(null); else { if (t < sh.t0 || t >= sh.t1) seek(sh.t0 + 0.05); onDraw(k); } }}>
          <Icon name="crop_free" size={16} />{drawing === k ? "Arraste no vídeo… (clique para cancelar)" : "Desenhar área à mão"}</button>
        {manual.map((b) => (
          <div key={b.id} className="li" style={{ padding: "5px 4px" }}><Icon name="crop_square" size={17} /><div className="t">Área {b.id} · cena {k + 1}</div>
            <button className="rv-ib" title="Remover" disabled={busy} onClick={() => edit([{ op: "censor_box", k, id: b.id, on: false }])}><Icon name="close" size={16} /></button></div>
        ))}
        <div className="rv-hint" style={{ marginTop: 8 }}>A área fica parada na cena {k + 1}. Os rostos detectados são seguidos durante o clipe, com folga. Depois de renderizar, o FAROL confere o vídeo de novo.</div>
      </Grp>
    </>
  );
}
