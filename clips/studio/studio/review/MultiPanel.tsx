/** Several things selected at once (Ctrl+click / Shift+click / marquee on the timeline, Phill 2026-11-26): the Inspector
 *  shows what they have in common and one change goes to all of them, in one edit (one undo step). A value they don't
 *  share shows "vários" until it is changed; then they all get the new value. Groups appear only for the items that have
 *  them, with how many that is ("Som · 3 de 5").
 *
 *  Keys (Timeline selection): vid:<k> scene, ov:<id> overlay clip, vo:<line>#<part> narration block, mus:<k> music block,
 *  sfx:<id> look sound, cap:<key> caption, lay:<id> text / element layer, fx:<id> effect block, gfx:<id> look piece. */
import { useContext, useEffect, useState } from "react";
import type { ClipDuck, DuckShape, EditOp, LutItem, PlayerManifest } from "../api";
import { Icon } from "../ui";
import { AudioModePicker, EditCtx, Grp, NumField, Pr, Slider, Switch } from "./controls";
import DuckGraph from "./DuckGraph";
import { ensureCube } from "./liveGrade";
import { AUDIO_HINT } from "./util";
import { H } from "./frame"; // the reel's frame (live: 9:16 / 16:9 / 1:1)

type Mode = "mute" | "under_vo" | "ambient" | "normal";
const SHAPE: (keyof DuckShape)[] = ["db", "pre", "down", "up", "post"];
const COLORS = ["#FFFFFF", "#000000", "#FCAC34", "#E46C14", "#2C9C94", "#F2E6D0"];
const ADJ: [string, string][] = [["exposure", "Exposição"], ["contrast", "Contraste"], ["saturation", "Saturação"], ["temperature", "Temperatura"]];

/** The one value all the items share, or undefined when they differ (or there are none). */
function common<T>(xs: T[]): T | undefined {
  if (!xs.length) return undefined;
  const a = JSON.stringify(xs[0]);
  return xs.every((x) => JSON.stringify(x) === a) ? xs[0] : undefined;
}
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export default function MultiPanel({ man, keys, edit, busy, luts }: {
  man: PlayerManifest; keys: string[]; edit: (ops: EditOp[]) => void; busy: boolean; luts: LutItem[];
}) {
  const api = useContext(EditCtx);
  // ---- what is selected
  const sh = keys.filter((x) => x.startsWith("vid:")).map((x) => Number(x.slice(4))).filter((k) => !!man.shots[k]);
  const ov = keys.filter((x) => x.startsWith("ov:")).map((x) => (man.overlays || []).find((o) => o.id === x.slice(3))).filter((o): o is NonNullable<typeof o> => !!o);
  const vo = [...new Set(keys.filter((x) => x.startsWith("vo:")).map((x) => x.slice(3).split("#")[0]))].filter((id) => man.vo.some((v) => v.id === id));
  const mus = keys.filter((x) => x.startsWith("mus:")).map((x) => Number(x.slice(4))).filter((k) => !!man.music[k]);
  const sfx = keys.filter((x) => x.startsWith("sfx:")).map((x) => x.slice(4));
  const caps = keys.filter((x) => x.startsWith("cap:")).map((x) => man.captions.chunks.find((c) => c.key === x.slice(4))).filter((c): c is NonNullable<typeof c> => !!c);
  const lays = keys.filter((x) => x.startsWith("lay:")).map((x) => (man.layers || []).find((l) => l.id === x.slice(4))).filter((l): l is NonNullable<typeof l> => !!l);
  const texts = lays.filter((l) => l.kind === "text");
  const total = keys.length;
  const clipSh = sh.filter((k) => man.shots[k].kind === "clip");
  const soundSh = clipSh.filter((k) => !!man.sources[man.shots[k].src]?.has_audio);
  const soundOv = ov.filter((o) => o.kind === "clip" && !!man.sources[o.src]?.has_audio);

  const parts = [
    sh.length && plural(sh.length, "cena", "cenas"), ov.length && plural(ov.length, "sobreposição", "sobreposições"),
    vo.length && plural(vo.length, "narração", "narrações"), (mus.length + sfx.length) && plural(mus.length + sfx.length, "áudio", "áudios"),
    caps.length && plural(caps.length, "legenda", "legendas"), lays.length && plural(lays.length, "camada", "camadas"),
  ].filter(Boolean).join(" · ");
  const of = (n: number) => (n < total ? ` · ${n} de ${total}` : "");

  // ---- sound
  const modeOf = (k: number): Mode => { const s = man.shots[k]; return (s.bite ? s.voice ?? "normal" : s.audio) as Mode; };
  const modes = [...soundSh.map(modeOf), ...soundOv.map((o) => o.audio as Mode)];
  const mode = common(modes);
  const setMode = (m: Mode): EditOp[] => [
    ...soundSh.map((k) => ({ op: "set_audio", k, mode: m }) as EditOp),
    ...soundOv.map((o) => ({ op: "update_overlay", id: o.id, audio: m }) as EditOp),
  ];
  const volT = [...soundSh.map((k) => `shot:${k}`), ...vo, ...mus.map((k) => `music:${k}`), ...sfx.map((id) => `sfx:${id}`)];
  const fadeT = [...soundSh.map((k) => `shot:${k}`), ...vo, ...mus.map((k) => `music:${k}`)];
  const mixOf = (t: string) => man.mix?.[t] ?? { db: 0, fade_in: 0, fade_out: 0 };
  const volVals = [...volT.map((t) => Math.round(mixOf(t).db)), ...soundOv.map((o) => Math.round(o.vol ?? 0))];
  const volOps = (v: number): EditOp[] => [
    ...volT.map((target) => ({ op: "set_volume", target, db: v }) as EditOp),
    ...soundOv.map((o) => ({ op: "update_overlay", id: o.id, vol: Math.max(-24, v) }) as EditOp),
  ];
  const fiVals = fadeT.map((t) => Math.round(mixOf(t).fade_in * 10) / 10);
  const foVals = fadeT.map((t) => Math.round(mixOf(t).fade_out * 10) / 10);
  // ducking: the items that go down under the narration now (their mode / switch)
  const duckT: { target: string; d: ClipDuck }[] = [
    ...soundSh.filter((k) => modeOf(k) === "under_vo" && man.shots[k].duck).map((k) => ({ target: `shot:${k}`, d: man.shots[k].duck! })),
    ...soundOv.filter((o) => o.audio === "under_vo" && o.duck).map((o) => ({ target: `ov:${o.id}`, d: o.duck! })),
    ...mus.filter((k) => man.music[k].kind === "clip" && man.music[k].duck && man.music[k].duck!.on !== false).map((k) => ({ target: `mus:${k}`, d: man.music[k].duck! })),
  ];
  const duckSame = common(duckT.map(({ d }) => SHAPE.map((f) => d[f])));
  const duckOps = (p: DuckShape): EditOp[] => duckT.map(({ target, d }) => {
    const o: Record<string, unknown> = { op: "set_audio_duck", target };
    for (const f of SHAPE) o[f] = Math.abs(p[f] - d.def[f]) < 1e-6 ? null : p[f];
    return o as EditOp;
  });
  const nSound = soundSh.length + soundOv.length + vo.length + mus.length + sfx.length;

  // ---- picture (scenes + overlay clips)
  const tfOf = (k: number) => man.shots[k].hand?.transform || {};
  const pic = [...sh.map((k) => ({ f: tfOf(k) as Record<string, number | undefined> })), ...ov.map((o) => ({ f: (o.hand || {}) as Record<string, number | undefined> }))];
  const tfVal = (f: string, d: number) => common(pic.map((p) => Math.round(((p.f[f] ?? d) as number) * (f === "scale" || f === "opacity" ? 100 : 1))));
  const tfOps = (f: Record<string, number>): EditOp[] => [
    ...sh.map((k) => ({ op: "set_transform", k, ...f }) as EditOp),
    ...ov.map((o) => ({ op: "update_overlay", id: o.id, ...f }) as EditOp),
  ];

  // ---- speed (clips of the main track; a soundbite's picture keeps its speed: its voice goes with it)
  const speedSh = clipSh.filter((k) => !man.shots[k].bite);
  const rates = speedSh.map((k) => Math.round((man.shots[k].rate ?? 1) * 100));
  // ---- colour (scenes)
  const gr = (k: number) => ({ ...(man.color || {}), ...(man.shots[k].color || {}) }) as Record<string, number | string | null | undefined>;
  const lut = common(sh.map((k) => (gr(k).lut && gr(k).lut !== "none" ? String(gr(k).lut) : "")));
  const colOps = (f: Record<string, unknown>): EditOp[] => sh.map((k) => ({ op: "set_color", k, ...f }) as EditOp);
  const [wantLut, setWantLut] = useState<string | null>(null);
  useEffect(() => setWantLut(null), [lut]);
  const pickLut = (id: string) => {
    setWantLut(id);
    if (!id) { edit(colOps({ lut: "none" })); return; }
    void ensureCube(man.job, id).then(() => edit(colOps({ lut: id })));
    window.setTimeout(() => setWantLut(null), 6000);
  };

  // ---- text (captions + text layers)
  const cap = man.captions;
  const tv = [
    ...caps.map((c) => ({ font: (c.ff || cap.family || "").toLowerCase(), size: Math.round(c.em ?? cap.em), color: (c.fill || cap.fill || "#FFFFFF").toUpperCase(), y: Math.round(((c.y ?? cap.y) / H) * 100) })),
    ...texts.map((l) => { const lc = (l as { cap: typeof cap }).cap; const c0 = lc.chunks[0]; return { font: (c0?.ff || lc.family || "").toLowerCase(), size: Math.round(c0?.em ?? lc.em), color: (c0?.fill || lc.fill || "#FFFFFF").toUpperCase(), y: Math.round(((c0?.y ?? lc.y) / H) * 100) }; }),
  ];
  const fonts = man.text_fonts || [];
  const fontOf = (f: string) => fonts.find((x) => f.startsWith(x.family.toLowerCase()))?.family ?? "";
  const tFont = common(tv.map((x) => fontOf(x.font)));
  const textOps = (f: Record<string, unknown>): EditOp[] => [
    ...caps.map((c) => ({ op: "set_text_style", target: `chunk:${c.key}`, ...f }) as EditOp),
    ...texts.map((l) => ({ op: "update_layer", id: l.id, ...f }) as EditOp),
  ];

  // ---- lock / eye (blocks that have them)
  const flagKeys = keys.filter((x) => /^(ov|mus|lay|fx):/.test(x));
  const flagOf = (key: string): { locked?: boolean; hidden?: boolean } | undefined => {
    const [kind, ...r] = key.split(":"); const id = r.join(":");
    return kind === "fx" ? (man.fx || []).find((x) => x.id === id) : kind === "lay" ? (man.layers || []).find((x) => x.id === id)
      : kind === "ov" ? (man.overlays || []).find((x) => x.id === id) : man.music[Number(id)];
  };
  const locked = common(flagKeys.map((x) => !!flagOf(x)?.locked));
  const hidden = common(flagKeys.map((x) => !!flagOf(x)?.hidden));

  const mixedHint = (v: unknown) => (v === undefined ? <span className="badge" style={{ marginLeft: 6 }}>vários</span> : null);

  return (
    <div className="ins-body multi">
      <div className="rv-hint" style={{ padding: "8px 0 4px" }}>{parts}. O que você mudar aqui vale para todos os selecionados (um só desfazer).</div>

      {nSound > 0 && (
        <Grp title={`Som${of(nSound)}`}>
          {soundSh.length + soundOv.length > 0 && (
            <>
              <AudioModePicker value={(mode ?? "") as Mode} onChange={(m) => edit(setMode(m))} disabled={busy} />
              <div className="rv-hint" style={{ marginTop: 6 }}>{mode ? AUDIO_HINT[mode] : "Os clipes estão em modos diferentes: escolha um para todos."}</div>
            </>
          )}
          <MixedSlider label="Volume" min={-30} max={12} def={0} vals={volVals} fmt={(v) => (v > 0 ? `+${v} dB` : `${v} dB`)} busy={busy} ops={volOps} />
          {fadeT.length > 0 && <>
            <MixedSlider label="Entrada suave" min={0} max={5} step={0.1} def={0} vals={fiVals} fmt={(v) => `${v} s`} busy={busy} ops={(v) => fadeT.map((target) => ({ op: "set_fade", target, in: v }) as EditOp)} />
            <MixedSlider label="Saída suave" min={0} max={5} step={0.1} def={0} vals={foVals} fmt={(v) => `${v} s`} busy={busy} ops={(v) => fadeT.map((target) => ({ op: "set_fade", target, out: v }) as EditOp)} />
          </>}
        </Grp>
      )}

      {duckT.length > 0 && (
        <Grp title={`Abaixar durante a narração${of(duckT.length)}`}>
          {!duckSame && <div className="rv-hint" style={{ marginBottom: 6 }}>As curvas são diferentes; ao mexer, todos ficam com esta.</div>}
          <DuckGraph value={{ db: duckT[0].d.db, pre: duckT[0].d.pre, down: duckT[0].d.down, up: duckT[0].d.up, post: duckT[0].d.post }} def={duckT[0].d.def} disabled={busy}
            onChange={(p, fin) => { if (fin) { api?.live(null); edit(duckOps(p)); } else api?.live(duckOps(p)); }} />
        </Grp>
      )}

      {pic.length > 0 && (
        <Grp title={`Imagem${of(pic.length)}`}>
          <MixedSlider label="Escala" min={25} max={400} def={100} vals={pic.map((p) => Math.round(((p.f.scale ?? 1) as number) * 100))} fmt={(v) => `${v}%`} busy={busy} ops={(v) => tfOps({ scale: v / 100 })} />
          <Pr label={<>Posição{mixedHint(tfVal("x", 0) === undefined || tfVal("y", 0) === undefined ? undefined : 1)}</>}>
            <NumField k="X" value={tfVal("x", 0) ?? 0} disabled={busy} ops={(v) => tfOps({ x: Math.max(-2160, Math.min(2160, v)) })} />
            <NumField k="Y" value={tfVal("y", 0) ?? 0} disabled={busy} ops={(v) => tfOps({ y: Math.max(-3840, Math.min(3840, v)) })} />
          </Pr>
          <MixedSlider label="Rotação" min={-180} max={180} def={0} vals={pic.map((p) => Math.round((p.f.rotation ?? 0) as number))} fmt={(v) => `${v}°`} busy={busy} ops={(v) => tfOps({ rotation: v })} />
          <MixedSlider label="Opacidade" min={0} max={100} def={100} vals={pic.map((p) => Math.round(((p.f.opacity ?? 1) as number) * 100))} fmt={(v) => `${v}%`} busy={busy} ops={(v) => tfOps({ opacity: v / 100 })} />
        </Grp>
      )}

      {speedSh.length > 0 && (
        <Grp title={`Velocidade${of(speedSh.length)}`}>
          <MixedSlider label="Velocidade" min={50} max={200} step={5} def={100} vals={rates} fmt={(v) => `${v}%`} busy={busy} commitOnly
            ops={(v) => speedSh.map((k) => ({ op: "set_speed", k, rate: v / 100 }) as EditOp)} />
          {speedSh.length < clipSh.length && <div className="rv-hint">Cenas com fala em destaque ficam na velocidade normal (a voz acompanha a cena).</div>}
        </Grp>
      )}

      {sh.length > 0 && (
        <Grp title={`Cor${of(sh.length)}`}>
          <Pr label={<>LUT{mixedHint(lut)}</>}>
            <select className="field" style={{ flex: 1, minWidth: 0 }} value={wantLut ?? lut ?? "__mixed"} disabled={busy} onChange={(e) => pickLut(e.target.value)}>
              {lut === undefined && wantLut === null && <option value="__mixed" disabled>vários</option>}
              <option value="">Nenhuma</option>{luts.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
            </select>
          </Pr>
          {ADJ.map(([f, n]) => (
            <MixedSlider key={f} label={n} min={-100} max={100} def={0} vals={sh.map((k) => Math.round(Number(gr(k)[f] ?? 0)))} fmt={(v) => String(v)} busy={busy} ops={(v) => colOps({ [f]: v })} />
          ))}
        </Grp>
      )}

      {tv.length > 0 && (
        <Grp title={`Texto${of(tv.length)}`}>
          <Pr label={<>Fonte{mixedHint(tFont)}</>}>
            <select className="field" style={{ flex: 1 }} value={tFont ?? "__mixed"} disabled={busy} onChange={(e) => edit(textOps({ font: e.target.value }))}>
              {tFont === undefined && <option value="__mixed" disabled>vários</option>}
              {fonts.map((f) => <option key={f.family} value={f.family}>{f.family}</option>)}
            </select>
          </Pr>
          <MixedSlider label="Tamanho" min={16} max={200} def={undefined} vals={tv.map((x) => x.size)} fmt={(v) => `${v} px`} busy={busy} ops={(v) => textOps({ size: v })} />
          <Pr label={<>Cor{mixedHint(common(tv.map((x) => x.color)))}</>}>
            {COLORS.map((c) => <button key={c} className={`swatch${common(tv.map((x) => x.color)) === c ? " on" : ""}`} style={{ background: c }} disabled={busy} title={c} onClick={() => edit(textOps({ color: c }))} />)}
          </Pr>
          <MixedSlider label="Altura na tela" min={10} max={90} def={undefined} vals={tv.map((x) => Math.max(10, Math.min(90, x.y)))} fmt={(v) => `${v}%`} busy={busy} ops={(v) => textOps({ y: v / 100 })} />
          <Pr label="Estilo">
            <button className="rv-ib" title="Negrito em todos" disabled={busy} onClick={() => edit(textOps({ bold: true }))}><Icon name="format_bold" size={17} /></button>
            <button className="rv-ib" title="Sem negrito em todos" disabled={busy} onClick={() => edit(textOps({ bold: false }))}><Icon name="format_clear" size={17} /></button>
            {(["left", "center", "right"] as const).map((a) => (
              <button key={a} className="rv-ib" disabled={busy} title={a === "left" ? "Todos à esquerda" : a === "right" ? "Todos à direita" : "Todos no centro"} onClick={() => edit(textOps({ align: a }))}>
                <Icon name={a === "left" ? "format_align_left" : a === "right" ? "format_align_right" : "format_align_center"} size={17} />
              </button>
            ))}
          </Pr>
        </Grp>
      )}

      {flagKeys.length > 0 && (
        <Grp title={`Blocos${of(flagKeys.length)}`}>
          <Pr label={<>Travar{mixedHint(locked)}</>}><span style={{ flex: 1 }} /><Switch on={!!locked} disabled={busy} onChange={(on) => edit(flagKeys.map((key) => ({ op: "set_block", key, locked: on }) as EditOp))} /></Pr>
          <Pr label={<>Ocultar / silenciar{mixedHint(hidden)}</>}><span style={{ flex: 1 }} /><Switch on={!!hidden} disabled={busy} onChange={(on) => edit(flagKeys.map((key) => ({ op: "set_block", key, hidden: on }) as EditOp))} /></Pr>
        </Grp>
      )}

      {nSound + pic.length + tv.length + flagKeys.length === 0 && (
        <div className="rv-hint" style={{ paddingTop: 10 }}>Estes itens não têm ajustes em comum. Escolha um deles para editar; Del, Ctrl+C e Ctrl+D valem para todos.</div>
      )}
    </div>
  );
}

/** A slider for several items: their shared value, or "vários" (the bar sits on the first item's value) until moved. */
function MixedSlider({ label, min, max, step = 1, def, vals, fmt, busy, ops, commitOnly }: {
  label: string; min: number; max: number; step?: number; def: number | undefined; vals: number[]; fmt: (v: number) => string; busy: boolean;
  ops: (v: number) => EditOp[]; commitOnly?: boolean;
}) {
  const api = useContext(EditCtx);
  if (!vals.length) return null;
  const same = common(vals);
  const start = same ?? vals[0];
  return (
    <Pr label={<>{label}{same === undefined && <span className="badge" style={{ marginLeft: 6 }}>vários</span>}</>}>
      <Slider min={min} max={max} step={step} def={def} value={start} disabled={busy} show={(v) => (same === undefined && v === start ? "vários" : fmt(v))}
        {...(commitOnly ? { onCommit: (v: number) => api?.edit(ops(v)) } : { ops })} />
    </Pr>
  );
}
