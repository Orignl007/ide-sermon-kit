/** The form of a graphic's motion-spec params (text, colours, sizes, switches), built from the spec itself: the engine
 * sends the values drawn (`params`) and the spec's defaults (`pdef`); the kind of a default says what the control is.
 * So every house piece (card, thanks, end card, logo) and every library element is editable without the UI knowing it.
 * Each change is one engine op; the engine draws the piece again with the new values (a few seconds). */
import { useEffect, useRef, useState } from "react";
import type { ParamValue } from "../api";
import { Icon } from "../ui";
import { clamp, Grp, NumField, Pr, Slider, Switch } from "./controls";

/** Words of a spec param name, in Portuguese ("kicker_y" -> "Sobretítulo · altura"). */
const WORD: Record<string, string> = {
  kicker: "sobretítulo", title: "título", text: "texto", sub: "subtítulo", label: "rótulo", word: "palavra", name: "nome", date: "data",
  place: "local", big: "número grande", line: "linha", quote: "citação", verse: "versículo", recipient: "destinatário", action: "chamada",
  headline: "manchete", handle: "perfil", link: "link", brand: "marca", detail: "detalhe", unit: "unidade", count: "contagem", cta: "chamada",
  pill: "etiqueta", reference: "referência", template: "modelo", amber: "âmbar", bar: "barra", card: "cartão", rule: "filete", bg: "fundo",
  stripe: "faixa", pin: "marcador", dot: "ponto", top: "topo", bottom: "base", center: "centro", edge: "borda", border: "borda", plate: "placa", paper: "papel", ink: "tinta", muted: "suave",
  accent: "destaque", color: "cor", teal: "verde-água", red: "vermelho", scrim: "película", haze: "névoa", bloom: "brilho", glow: "brilho",
  track: "trilho", icon: "ícone", photo: "foto", logo: "logo", tint: "tom", panel: "painel", done: "feito", thousands: "milhar",
  y: "altura", x: "posição", h: "altura", w: "largura", size: "tamanho", opacity: "opacidade", radius: "arredondado", gap: "espaço",
  pad: "margem", blur: "desfoque", scale: "escala", intensity: "intensidade", hue: "matiz", speed: "velocidade", from: "de", to: "até",
  total: "total", value: "valor", amount: "valor", number: "número", num: "número", step: "etapa", steps: "etapas", city: "cidade",
  country: "país", month: "mês", year: "ano", goal: "meta", progress: "progresso", pct: "%",
};
const SPECIAL: Record<string, string> = { y: "Altura", x: "Posição horizontal", text_y: "Altura do texto", title_y: "Altura do título", kicker_y: "Altura do sobretítulo", bar_y: "Altura da barra", bar_h: "Espessura da barra" };

const CONTENT = new Set(["text", "title", "kicker", "sub", "label", "name", "line", "quote", "verse", "word", "big", "headline", "recipient", "date", "place", "detail", "unit", "count"]);
/** A colour param named like a content word ("text" in the thanks card) reads "Cor do texto", never "Texto". */
const colorLabel = (k: string) => { const l = paramLabel(k); return CONTENT.has(k.split("_")[0]) && !k.includes("color") ? `Cor do ${l.toLowerCase()}` : l; };
export function paramLabel(k: string): string {
  if (SPECIAL[k]) return SPECIAL[k];
  const parts = k.split("_");
  if (parts.length > 1 && parts[parts.length - 1] === "color") { const b = paramLabel(parts.slice(0, -1).join("_")).toLowerCase(); return `Cor de ${b}`; }
  const w = parts.map((t) => { const m = t.match(/^([a-z]+)(\d+)$/); return m ? `${WORD[m[1]] ?? m[1]} ${m[2]}` : WORD[t] ?? t; });
  const s = w.join(" ").replace(/\s+/g, " ").trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const IMG = /\.(png|jpe?g|webp|svg|gif|mp4|webm|mov)$/i;
const HEX6 = /^#[0-9a-fA-F]{6}$/;
type Kind = "color" | "text" | "num" | "bool" | "skip";
function kindOf(d: ParamValue): Kind {
  if (typeof d === "boolean") return "bool";
  if (typeof d === "number") return "num";
  if (d.startsWith("#")) return "color";
  if (IMG.test(d)) return "skip"; // a picture path: replaced from the library, not typed
  return "text";
}
const sameV = (a: ParamValue | undefined, b: ParamValue | undefined) => (typeof a === "number" && typeof b === "number" ? Math.abs(a - b) < 1e-9 : a === b);

/** A text param: edits locally, sends when it loses focus (Enter sends too; Shift+Enter is a line break). */
function TextParam({ k, v, def, busy, onSet, grab }: { k: string; v: string; def: string; busy: boolean; onSet: (k: string, v: ParamValue) => void; grab?: boolean }) {
  const [txt, setTxt] = useState(v);
  const ta = useRef<HTMLTextAreaElement>(null);
  const sent = useRef<string | null>(null);
  useEffect(() => { sent.current = null; if (document.activeElement !== ta.current) setTxt(v); }, [v]);
  useEffect(() => { if (grab) { ta.current?.focus(); ta.current?.select(); } }, [grab]);
  const send = () => { if (txt === v || sent.current === txt) return; sent.current = txt; onSet(k, txt); };
  const rows = Math.min(4, Math.max(1, txt.split("\n").length));
  return (
    <div className="pt">
      <div className="pt-h"><span className="lbl">{paramLabel(k)}</span>
        {!sameV(v, def) && <button className="rv-ib" title="Voltar ao texto original deste gráfico" aria-label="Voltar ao original" disabled={busy} onClick={() => { setTxt(def); onSet(k, def); }}><Icon name="restart_alt" size={15} /></button>}</div>
      <textarea ref={ta} className="ta" rows={rows} value={txt} disabled={busy} maxLength={200} aria-label={paramLabel(k)}
        onChange={(e) => setTxt(e.target.value)} onBlur={send}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); ta.current?.blur(); } else if (e.key !== "Escape") e.stopPropagation(); }} />
    </div>
  );
}

/** A colour param: the native picker fires on every drag, so it is sent once it settles (or on blur / unmount). */
function ColorParam({ k, v, def, busy, onSet }: { k: string; v: string; def: string; busy: boolean; onSet: (k: string, v: ParamValue) => void }) {
  const [pick, setPick] = useState<string | null>(null);
  const wait = useRef<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const cur = useRef(v);
  cur.current = v;
  const send = useRef(onSet);
  send.current = onSet;
  const flush = () => {
    window.clearTimeout(timer.current);
    const w = wait.current;
    wait.current = null;
    if (w && w.toUpperCase() !== cur.current.toUpperCase()) send.current(k, w.toUpperCase());
  };
  const flushRef = useRef(flush);
  flushRef.current = flush;
  useEffect(() => () => flushRef.current(), []);
  const choose = (x: string) => { wait.current = x; setPick(x); window.clearTimeout(timer.current); timer.current = window.setTimeout(() => { flush(); setPick(null); }, 450); };
  const shown = pick ?? v;
  return (
    <Pr label={colorLabel(k)}>
      {HEX6.test(shown) ? <input type="color" className="swatch-pick" disabled={busy} value={shown.toLowerCase()} onChange={(e) => choose(e.target.value)} onBlur={() => { flush(); setPick(null); }} title="Escolher a cor" />
        : <span className="swatch" style={{ background: shown }} />}
      <input className="field num" style={{ flex: 1, minWidth: 0 }} value={shown} disabled={busy} maxLength={9} aria-label={paramLabel(k)}
        onChange={(e) => setPick(e.target.value)} onBlur={() => { if (pick && /^#[0-9a-fA-F]{6,8}$/.test(pick) && pick.toUpperCase() !== v.toUpperCase()) onSet(k, pick.toUpperCase()); setPick(null); }}
        onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); else if (e.key !== "Escape") e.stopPropagation(); }} />
      {!sameV(v.toUpperCase(), def.toUpperCase()) && <button className="rv-ib" title="Voltar à cor original" aria-label="Voltar à cor original" disabled={busy} onClick={() => onSet(k, def)}><Icon name="restart_alt" size={15} /></button>}
    </Pr>
  );
}

/** Params that are a position or a size inside the frame (0..1 of the frame): a slider; every other number is a field. */
function NumParam({ k, v, def, busy, onSet }: { k: string; v: number; def: number; busy: boolean; onSet: (k: string, v: ParamValue) => void }) {
  const frac = !Number.isInteger(def) && def >= 0 && def <= 1 && !/blur|radius|spacing|speed/.test(k); // a share of the frame (or of 1): 0-100%
  const reset = !sameV(v, def) ? <button className="rv-ib" title="Voltar ao valor original" aria-label="Voltar ao valor original" disabled={busy} onClick={() => onSet(k, def)}><Icon name="restart_alt" size={15} /></button> : null;
  return (
    <Pr label={paramLabel(k)}>
      {frac ? <Slider min={0} max={1} step={0.005} value={clamp(v, 0, 1)} def={def} disabled={busy} show={(x) => `${Math.round(x * 100)}%`} onCommit={(x) => onSet(k, Math.round(x * 1000) / 1000)} />
        : <NumField k="" step={Number.isInteger(def) ? 1 : 0.01} value={v} disabled={busy} onCommit={(x) => onSet(k, x)} />}
      {reset}
    </Pr>
  );
}

export function ParamForm({ params, pdef, busy, saving, onSet: onSetNow, onResetAll, grab, onGrabbed }: {
  params: Record<string, ParamValue>; pdef: Record<string, ParamValue>; busy: boolean;
  /** An edit is with the engine: after a change here the piece shows "atualizando…" until it is done (the engine draws it again). */
  saving?: boolean;
  onSet: (k: string, v: ParamValue) => void; onResetAll?: () => void;
  /** Focus the first text field once (double-click on the piece). */
  grab?: boolean; onGrabbed?: () => void;
}) {
  useEffect(() => { if (grab) onGrabbed?.(); }, [grab, onGrabbed]);
  // the values above show at once; the picture is a video the engine draws again, so say so until it has
  const [upd, setUpd] = useState(false);
  useEffect(() => { if (!saving) setUpd(false); }, [saving]);
  useEffect(() => { if (!upd) return; const h = window.setTimeout(() => setUpd(false), 15000); return () => window.clearTimeout(h); }, [upd]);
  const onSet = (k: string, v: ParamValue) => { setUpd(true); onSetNow(k, v); };
  const keys = Object.keys(pdef);
  const of = (kind: Kind) => keys.filter((k) => kindOf(pdef[k]) === kind);
  const texts = of("text"), colors = of("color"), nums = of("num"), bools = of("bool");
  const val = (k: string) => (params[k] ?? pdef[k]);
  const changed = keys.some((k) => params[k] !== undefined && !sameV(params[k], pdef[k]));
  if (!keys.length || keys.every((k) => kindOf(pdef[k]) === "skip")) return <div className="rv-hint" style={{ padding: "10px 0" }}>Este gráfico não tem texto nem cores para ajustar.</div>;
  return (
    <>
      {texts.length > 0 && (
        <Grp title="Textos" right={upd ? <span className="badge">atualizando…</span> : undefined} onReset={onResetAll && changed ? onResetAll : undefined}>
          {texts.map((k, i) => <TextParam key={k} k={k} v={String(val(k))} def={String(pdef[k])} busy={busy} onSet={onSet} grab={grab && i === 0} />)}
          <div className="rv-hint">Enter aplica; Shift+Enter quebra a linha. O gráfico é desenhado de novo com o texto novo (alguns segundos). O FAROL não confere fatos no que você digita.</div>
        </Grp>
      )}
      {colors.length > 0 && <Grp title="Cores" right={!texts.length && upd ? <span className="badge">atualizando…</span> : undefined} onReset={!texts.length && onResetAll && changed ? onResetAll : undefined}>
        {colors.map((k) => <ColorParam key={k} k={k} v={String(val(k))} def={String(pdef[k])} busy={busy} onSet={onSet} />)}</Grp>}
      {nums.length > 0 && <Grp title="Medidas e ajustes">
        {nums.map((k) => <NumParam key={k} k={k} v={Number(val(k))} def={Number(pdef[k])} busy={busy} onSet={onSet} />)}
        <div className="rv-hint">Alturas e posições de 0 a 100% do quadro; medidas em pixels do quadro 1080×1920.</div></Grp>}
      {bools.length > 0 && <Grp title="Opções">
        {bools.map((k) => <Pr key={k} label={paramLabel(k)}><span style={{ flex: 1 }} /><Switch on={!!val(k)} disabled={busy} onChange={(on) => onSet(k, on)} /></Pr>)}</Grp>}
    </>
  );
}
