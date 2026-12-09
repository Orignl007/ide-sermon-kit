// "Ajustar" — fine-tune a clip (engine v3) in the Kit IDE app. Bundled by esbuild into app/ajustar.js.
// Plays edit.json live through the same Remotion composition that renders the final MP4.
import React, {useEffect, useMemo, useRef, useState} from "react";
import {createRoot} from "react-dom/client";
import {Player, PlayerRef} from "@remotion/player";
import {Clip} from "../src/Clip";
import type {Edit, Segment} from "../src/types";

type Sel = {kind: "seg" | "shot" | "word" | "card" | "fx" | "sfx"; i: number} | null;
const api = async (p: string, body?: unknown) => {
  const r = await fetch(p, body === undefined ? {} : {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(body)});
  return r.json();
};
const r3 = (x: number) => Math.round(x * 1000) / 1000;
const fmt = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, "0")}`;
const SOUNDS = ["whoosh", "flash", "riser", "boom"];
const SND_PT: Record<string, string> = {whoosh: "whoosh", flash: "flash", riser: "subida", boom: "impacto"};

// ---- time remap when the speech cut changes: clip time -> source time -> new clip time ----
const toSrc = (t: number, segs: Segment[]) => {
  for (const g of segs) if (t <= g.at + (g.src_out - g.src_in) + 1e-6) return g.src_in + Math.max(0, t - g.at);
  const g = segs[segs.length - 1];
  return g.src_out;
};
const toClip = (s: number, segs: Segment[]): number | null => {
  for (const g of segs) if (s >= g.src_in - 1e-6 && s <= g.src_out + 1e-6) return g.at + (s - g.src_in);
  return null;
};
const nearClip = (s: number, segs: Segment[]) => {
  const c = toClip(s, segs);
  if (c !== null) return c;
  const nxt = segs.find((g) => g.src_in > s);
  return nxt ? nxt.at : segs[segs.length - 1].at + segs[segs.length - 1].src_out - segs[segs.length - 1].src_in;
};
const withSegments = (e: Edit, segsNew: Segment[]): Edit => {
  const old = e.segments;
  let at = 0;
  const segs = segsNew.filter((g) => g.src_out - g.src_in > 0.15).map((g) => {
    const o = {...g, at: r3(at)};
    at += g.src_out - g.src_in;
    return o;
  });
  const P = (t: number) => toClip(toSrc(t, old), segs);
  const R = (s: number, en: number) => {
    const a = nearClip(toSrc(s, old), segs), b = nearClip(toSrc(en, old), segs);
    return b - a > 0.1 ? [r3(a), r3(b)] : null;
  };
  const words = e.words.map((w) => ({...w, s: P(w.s), e: P(w.e)})).filter((w) => w.s !== null && w.e !== null)
    .map((w) => ({...w, s: r3(w.s as number), e: r3(w.e as number)}));
  const rng = <T extends {s: number; e: number}>(xs: T[]) =>
    xs.map((x) => {const r = R(x.s, x.e); return r ? {...x, s: r[0], e: r[1]} : null;}).filter(Boolean) as T[];
  const fx = e.fx.map((f) => {
    if (f.kind === "flash") {const p = P(f.s); return p === null ? null : {...f, s: r3(p)};}
    const r = R(f.s, f.e); return r ? {...f, s: r[0], e: r[1]} : null;
  }).filter(Boolean) as Edit["fx"];
  const sfx = e.sfx.map((x) => ({...x, t: r3(nearClip(toSrc(x.t, old), segs))}));
  const dur = r3(at);
  let shots = rng(e.shots).filter((s) => s.s < dur);
  if (!shots.length) shots = [{s: 0, e: dur, scale: 1, track: false}];
  shots[0].s = 0;
  for (let i = 0; i < shots.length; i++) shots[i].e = i + 1 < shots.length ? shots[i + 1].s : dur;
  return {...e, segments: segs, duration: dur, words, shots, cards: rng(e.cards), radio: rng(e.radio), fx, sfx,
    music: e.music ? {...e.music, swell_at: r3(Math.max(0, dur - 7))} : null};
};

function App() {
  const slug = new URLSearchParams(location.search).get("c") || "";
  const [clips, setClips] = useState<{slug: string; title: string}[]>([]);
  const [e, setE] = useState<Edit | null>(null);
  const [rev, setRev] = useState(0);
  const [sel, setSel] = useState<Sel>(null);
  const [t, setT] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [msg, setMsg] = useState("");
  const [music, setMusic] = useState<{name: string; path: string}[]>([]);
  const [learned, setLearned] = useState("");
  const player = useRef<PlayerRef>(null);
  const undo = useRef<Edit[]>([]);

  useEffect(() => {
    api("/api/clips").then((x) => setClips(x.clips || []));
    api("/api/clips/music").then((x) => setMusic(x.music || []));
    api("/api/learn").then((x) => setLearned(x.summary || ""));
  }, []);
  useEffect(() => {
    if (!slug) return;
    api(`/api/clip/props?c=${encodeURIComponent(slug)}`).then((x) => {setE(x); setRev((r) => r + 1);});
  }, [slug]);
  useEffect(() => {
    const p = player.current;
    if (!p || !e) return;
    const f = () => setT(p.getCurrentFrame() / e.fps);
    p.addEventListener("frameupdate", f);
    return () => p.removeEventListener("frameupdate", f);
  }, [e?.fps, rev]);
  useEffect(() => {
    const k = (ev: KeyboardEvent) => {
      if ((ev.target as HTMLElement).tagName === "INPUT" || (ev.target as HTMLElement).tagName === "TEXTAREA") return;
      if (ev.code === "Space") {ev.preventDefault(); player.current?.toggle();}
      if ((ev.ctrlKey || ev.metaKey) && ev.key === "z" && undo.current.length) {setE(undo.current.pop()!); setDirty(true);}
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);

  const base = `/clipfile?c=${encodeURIComponent(slug)}&f=`;
  const props = useMemo(() => {
    if (!e) return null;
    const u = (f?: string) => (f ? base + encodeURIComponent(f) + `&v=${rev}` : f);
    return {...e, voice: u(e.voice), source: {...e.source, file: u(e.source.file)!},
      music: e.music ? {...e.music, file: u(e.music.file)} : null, sfx: e.sfx.map((x) => ({...x, file: u(x.file)})),
      look: {...e.look, fonts: e.look.fonts.map((f) => ({...f, file: u(f.file)!}))}};
  }, [e, rev]);

  if (!slug) return (
    <div className="wrap"><h1>Ajustar cortes</h1><p className="sub">Escolha um corte para ajustar.</p>
      {clips.map((c) => <a key={c.slug} className="rec" href={`?c=${c.slug}`}>{c.title || c.slug}</a>)}
      {!clips.length && <p className="hint">Nenhum corte ainda. Gere os cortes na etapa Cortes.</p>}
      <h3 style={{marginTop: 28}}>O que o kit aprendeu com seus ajustes</h3>
      <p className="hint">Cada corte que você ajusta e renderiza ensina o kit. O que se repete em 2 cortes vira padrão.</p>
      <pre className="learn">{learned}</pre></div>);
  if (!e || !props) return <div className="wrap">Carregando…</div>;

  const change = (f: (x: Edit) => Edit) => {undo.current.push(e); if (undo.current.length > 60) undo.current.shift(); setE(f(structuredClone(e))); setDirty(true);};
  const seek = (s: number) => {player.current?.seekTo(Math.round(s * e.fps)); setT(s);};
  const save = async () => {
    setMsg("Salvando…");
    const x = await api(`/api/clip/save?c=${encodeURIComponent(slug)}`, e);
    if (x.ok) {setE(x.props); setRev((r) => r + 1); setDirty(false); setMsg("Salvo.");} else setMsg("Erro: " + (x.error || ""));
  };
  const render = async () => {
    if (dirty) await save();
    setMsg("Renderizando… (1–2 min)");
    const x = await api(`/api/clip/render?c=${encodeURIComponent(slug)}`, {});
    setMsg(x.ok ? "Renderizando no fundo (o kit anotou seus ajustes para aprender). O MP4 aparece na pasta dos cortes." : "Erro: " + (x.error || ""));
  };

  const D = e.duration;
  const pct = (s: number) => `${(s / D) * 100}%`;
  const wid = (a: number, b: number) => `${(Math.max(0.05, b - a) / D) * 100}%`;
  const isSel = (k: string, i: number) => sel && sel.kind === k && sel.i === i ? " sel" : "";

  // ---- add at playhead ----
  const addCut = () => change((x) => {
    const i = x.shots.findIndex((s) => t > s.s + 0.3 && t < s.e - 0.3);
    if (i < 0) return x;
    const s = x.shots[i];
    x.shots.splice(i + 1, 0, {s: r3(t), e: s.e, scale: s.scale > 1.05 ? 1 : 1.42, track: !(s.scale > 1.05)});
    s.e = r3(t);
    return x;
  });
  const addFlash = () => change((x) => {
    x.fx.push({kind: "flash", s: r3(t), frames: 7, color: "#ffffff"});
    x.sfx.push({t: r3(Math.max(0, t - 0.22)), sound: "whoosh", gain_db: -11}, {t: r3(t), sound: "flash", gain_db: -14});
    return x;
  });
  const addCard = () => change((x) => {
    const e2 = Math.min(D, t + 2);
    x.cards.push({s: r3(t), e: r3(e2), text: "texto do *cartão*", style: "black"});
    x.sfx.push({t: r3(Math.max(0, t - 0.75)), sound: "riser", gain_db: -14}, {t: r3(e2 - 0.15), sound: "boom", gain_db: -7});
    setSel({kind: "card", i: x.cards.length - 1});
    return x;
  });
  const addBW = (radio: boolean) => change((x) => {
    const e2 = Math.min(D, t + 3);
    x.fx.push({kind: "bw", s: r3(t), e: r3(e2)});
    if (radio) x.radio.push({s: r3(t), e: r3(e2)});
    return x;
  });
  const addSfx = () => change((x) => {x.sfx.push({t: r3(t), sound: "whoosh", gain_db: -11}); setSel({kind: "sfx", i: x.sfx.length - 1}); return x;});

  // ---- inspector ----
  const num = (label: string, v: number, set: (n: number) => void, step = 0.05) => (
    <label className="num">{label}
      <button onClick={() => set(r3(v - step))}>−</button>
      <input value={v.toFixed(2)} onChange={(ev) => {const n = parseFloat(ev.target.value); if (!isNaN(n)) set(n);}} />
      <button onClick={() => set(r3(v + step))}>+</button>
    </label>);
  let insp: React.ReactNode = <p className="hint">Clique num item da linha do tempo para ajustar. Espaço = play/pausa, Ctrl+Z = desfazer.</p>;
  if (sel?.kind === "seg" && e.segments[sel.i]) {
    const g = e.segments[sel.i];
    const setSeg = (k: "src_in" | "src_out", n: number) => change((x) => withSegments(x, x.segments.map((s, j) => j === sel.i ? {...s, [k]: r3(n)} : s)));
    insp = <><h3>Trecho de fala {sel.i + 1}</h3>
      <p className="hint">Ajuste onde o trecho começa e termina (se uma palavra ficou cortada, abra um pouco).</p>
      {num("Início", g.src_in, (n) => setSeg("src_in", n), 0.04)}
      {num("Fim", g.src_out, (n) => setSeg("src_out", n), 0.04)}
      <button className="danger" onClick={() => {change((x) => withSegments(x, x.segments.filter((_, j) => j !== sel.i))); setSel(null);}}>Remover este trecho</button>
      <p className="hint">Depois de mexer na fala, clique Salvar para ouvir o áudio novo.</p></>;
  } else if (sel?.kind === "shot" && e.shots[sel.i]) {
    const s = e.shots[sel.i];
    const tight = s.scale > 1.05;
    insp = <><h3>Plano {sel.i + 1} ({tight ? "fechado" : "aberto"})</h3>
      <div className="row"><button className={!tight ? "on" : ""} onClick={() => change((x) => {x.shots[sel.i] = {...s, scale: 1, track: false}; return x;})}>Aberto</button>
        <button className={tight ? "on" : ""} onClick={() => change((x) => {x.shots[sel.i] = {...s, scale: 1.42, track: true}; return x;})}>Fechado no rosto</button></div>
      {tight && <label className="num">Zoom <input type="range" min={1.1} max={2} step={0.02} value={s.scale}
        onChange={(ev) => change((x) => {x.shots[sel.i].scale = parseFloat(ev.target.value); return x;})} /> {s.scale.toFixed(2)}×</label>}
      {sel.i > 0 && num("Corte em", s.s, (n) => change((x) => {const v = Math.min(Math.max(n, x.shots[sel.i - 1].s + 0.3), s.e - 0.3); x.shots[sel.i].s = r3(v); x.shots[sel.i - 1].e = r3(v); return x;}))}
      {sel.i > 0 && <button className="danger" onClick={() => {change((x) => {x.shots[sel.i - 1].e = x.shots[sel.i].e; x.shots.splice(sel.i, 1); return x;}); setSel(null);}}>Tirar este corte</button>}</>;
  } else if (sel?.kind === "word" && e.words[sel.i]) {
    const w = e.words[sel.i];
    insp = <><h3>Palavra</h3>
      <input className="wide" value={w.w} onChange={(ev) => change((x) => {x.words[sel.i].w = ev.target.value; return x;})} />
      <div className="row"><button className={w.role === "hot" ? "on" : ""} onClick={() => change((x) => {x.words[sel.i].role = w.role === "hot" ? "body" : "hot"; return x;})}>
        {w.role === "hot" ? "Tirar destaque" : "Destacar (letra grande)"}</button></div>
      <p className="hint">Corrija aqui erros da transcrição (corrigido em 2 cortes, o kit passa a corrigir sozinho). A palavra destacada aparece grande, em itálico.</p></>;
  } else if (sel?.kind === "card" && e.cards[sel.i]) {
    const c = e.cards[sel.i];
    insp = <><h3>Cartão</h3>
      <textarea rows={2} value={c.text} onChange={(ev) => change((x) => {x.cards[sel.i].text = ev.target.value; return x;})} />
      <p className="hint">Palavras entre *asteriscos* ficam grandes. Ex.: qual foi a *última* vez?</p>
      <div className="row">{Object.keys(e.look.cards).map((k) => <button key={k} className={c.style === k ? "on" : ""}
        onClick={() => change((x) => {x.cards[sel.i].style = k; return x;})}>{k === "black" ? "Escuro" : k === "cream" ? "Claro" : k}</button>)}</div>
      {num("Início", c.s, (n) => change((x) => {x.cards[sel.i].s = n; return x;}))}
      {num("Fim", c.e, (n) => change((x) => {x.cards[sel.i].e = n; return x;}))}
      <button className="danger" onClick={() => {change((x) => {x.cards.splice(sel.i, 1); return x;}); setSel(null);}}>Remover cartão</button></>;
  } else if (sel?.kind === "fx" && e.fx[sel.i]) {
    const f = e.fx[sel.i];
    const ri = f.kind === "bw" ? e.radio.findIndex((r) => Math.abs(r.s - f.s) < 0.05) : -1;
    insp = f.kind === "flash" ? <><h3>Flash</h3>{num("Em", f.s, (n) => change((x) => {(x.fx[sel.i] as typeof f).s = n; return x;}), 1 / 30)}
      <button className="danger" onClick={() => {change((x) => {x.fx.splice(sel.i, 1); return x;}); setSel(null);}}>Remover flash</button></>
      : <><h3>Preto e branco</h3>
        {num("Início", f.s, (n) => change((x) => {(x.fx[sel.i] as typeof f).s = n; if (ri >= 0) x.radio[ri].s = n; return x;}))}
        {num("Fim", f.e, (n) => change((x) => {(x.fx[sel.i] as typeof f).e = n; if (ri >= 0) x.radio[ri].e = n; return x;}))}
        <label className="row"><input type="checkbox" checked={ri >= 0} onChange={() => change((x) => {
          if (ri >= 0) x.radio.splice(ri, 1); else x.radio.push({s: f.s, e: f.e}); return x;})} /> Voz de rádio neste trecho</label>
        <button className="danger" onClick={() => {change((x) => {x.fx.splice(sel.i, 1); if (ri >= 0) x.radio.splice(ri, 1); return x;}); setSel(null);}}>Remover</button></>;
  } else if (sel?.kind === "sfx" && e.sfx[sel.i]) {
    const x0 = e.sfx[sel.i];
    insp = <><h3>Efeito sonoro</h3>
      <div className="row">{SOUNDS.map((s) => <button key={s} className={x0.sound === s ? "on" : ""}
        onClick={() => change((x) => {x.sfx[sel.i] = {...x0, sound: s, file: undefined}; return x;})}>{SND_PT[s]}</button>)}</div>
      {num("Em", x0.t, (n) => change((x) => {x.sfx[sel.i].t = n; return x;}))}
      <label className="num">Volume <input type="range" min={-30} max={0} step={1} value={x0.gain_db}
        onChange={(ev) => change((x) => {x.sfx[sel.i].gain_db = parseFloat(ev.target.value); return x;})} /> {x0.gain_db} dB</label>
      <button className="danger" onClick={() => {change((x) => {x.sfx.splice(sel.i, 1); return x;}); setSel(null);}}>Remover som</button>
      {!x0.file && <p className="hint">Salve para carregar o som novo.</p>}</>;
  }

  const m = e.music;
  return (
    <div className="ed">
      <div className="top">
        <a href="?">← Cortes</a><b>{e.title || slug}</b><span className="hint">{fmt(t)} / {fmt(D)}</span>
        <span className="grow" /><span className="hint">{msg}</span>
        <button onClick={save} disabled={!dirty}>Salvar</button><button className="primary" onClick={render}>Renderizar MP4</button>
      </div>
      <div className="main">
        <div className="stage">
          <Player key={rev} ref={player} component={Clip as unknown as React.FC<Record<string, unknown>>}
            inputProps={props as unknown as Record<string, unknown>} durationInFrames={Math.max(1, Math.ceil(D * e.fps))}
            fps={e.fps} compositionWidth={e.size[0]} compositionHeight={e.size[1]} controls numberOfSharedAudioTags={16}
            style={{width: "100%", aspectRatio: "9 / 16", maxHeight: "62vh"}} />
        </div>
        <div className="side">
          <div className="tools"><b>No ponto atual:</b>
            <button onClick={addCut}>+ Corte</button><button onClick={addFlash}>+ Flash</button><button onClick={addCard}>+ Cartão</button>
            <button onClick={() => addBW(true)}>+ P&B com rádio</button><button onClick={() => addBW(false)}>+ P&B</button><button onClick={addSfx}>+ Som</button></div>
          <div className="insp">{insp}</div>
          <div className="insp"><h3>Música</h3>
            <label className="row"><input type="checkbox" checked={!!m} onChange={() => change((x) => {
              x.music = x.music ? null : {sound: "music", gain_db: -24, fade_in: 0.8, fade_out: 1.5, offset: 0, swell_db: 4, swell_at: Math.max(0, D - 7), duck_cards_db: -6};
              return x;})} /> Música de fundo</label>
            {m && <>
              <select value={(m as {pick?: string}).pick || ""} onChange={(ev) => change((x) => {x.music = {...x.music!, file: undefined}; (x.music as {pick?: string}).pick = ev.target.value; return x;})}>
                <option value="">(automática)</option>{music.map((s) => <option key={s.path} value={s.path}>{s.name}</option>)}</select>
              <label className="num">Volume <input type="range" min={-40} max={-10} step={1} value={m.gain_db}
                onChange={(ev) => change((x) => {x.music!.gain_db = parseFloat(ev.target.value); return x;})} /> {m.gain_db} dB</label>
              {num("Começar a música em", m.offset, (n) => change((x) => {x.music!.offset = Math.max(0, n); return x;}), 1)}
              {!m.file && <p className="hint">Salve para carregar a música escolhida.</p>}
              {!music.length && <p className="hint">Nenhuma música no kit ainda.</p>}</>}
          </div>
        </div>
      </div>
      <div className="tl" onClick={(ev) => {
        const r = (ev.currentTarget as HTMLElement).getBoundingClientRect();
        seek(Math.max(0, Math.min(D - 0.05, ((ev.clientX - r.left - 90) / (r.width - 100)) * D)));  // items stop propagation
      }}>
        {([
          ["Fala", e.segments.map((g, i) => <div key={i} className={"blk seg" + isSel("seg", i)} style={{left: pct(g.at), width: wid(g.at, g.at + g.src_out - g.src_in)}}
            onClick={(ev) => {ev.stopPropagation(); setSel({kind: "seg", i}); seek(g.at);}}>{i + 1}</div>)],
          ["Planos", e.shots.map((s, i) => <div key={i} className={"blk " + (s.scale > 1.05 ? "tight" : "wideshot") + isSel("shot", i)} style={{left: pct(s.s), width: wid(s.s, s.e)}}
            onClick={(ev) => {ev.stopPropagation(); setSel({kind: "shot", i}); seek(s.s + 0.01);}}>{s.scale > 1.05 ? "fechado" : "aberto"}</div>)],
          ["Palavras", e.words.map((w, i) => <div key={i} className={"word" + (w.role === "hot" ? " hot" : "") + isSel("word", i)} style={{left: pct(w.s)}}
            title={w.w} onClick={(ev) => {ev.stopPropagation(); setSel({kind: "word", i}); seek(w.s);}}>{w.w}</div>)],
          ["Cartões", e.cards.map((c, i) => <div key={i} className={"blk card" + isSel("card", i)} style={{left: pct(c.s), width: wid(c.s, c.e)}}
            onClick={(ev) => {ev.stopPropagation(); setSel({kind: "card", i}); seek(c.s + 0.3);}}>{c.text.replace(/\*/g, "")}</div>)],
          ["Efeitos", e.fx.map((f, i) => f.kind === "flash"
            ? <div key={i} className={"pin flash" + isSel("fx", i)} style={{left: pct(f.s)}} onClick={(ev) => {ev.stopPropagation(); setSel({kind: "fx", i}); seek(Math.max(0, f.s - 0.5));}}>⚡</div>
            : <div key={i} className={"blk bw" + isSel("fx", i)} style={{left: pct(f.s), width: wid(f.s, f.e)}} onClick={(ev) => {ev.stopPropagation(); setSel({kind: "fx", i}); seek(f.s);}}>
              P&B{e.radio.some((r) => Math.abs(r.s - f.s) < 0.05) ? " + rádio" : ""}</div>)],
          ["Sons", e.sfx.map((x, i) => <div key={i} className={"pin snd" + isSel("sfx", i)} style={{left: pct(x.t)}} title={SND_PT[x.sound] || x.sound}
            onClick={(ev) => {ev.stopPropagation(); setSel({kind: "sfx", i}); seek(Math.max(0, x.t - 0.5));}}>♪</div>)],
        ] as [string, React.ReactNode][]).map(([name, items]) => (
          <div key={name} className="trk"><span className="nm">{name}</span><div className="lane">{items}</div></div>
        ))}
        <div className="head" style={{left: `calc(90px + (100% - 100px) * ${t / D})`}} />
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
