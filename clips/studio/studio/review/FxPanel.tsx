/** Inspector panels of the Efeitos track (engine edit_fx.py): the effect / filter block's intensity, colour settings and
 *  time, and the lock / eye every block shares (set_block). Every control is one edit op; the sliders draw live while
 *  they are dragged (EditCtx) and the filter's table is baked in the browser (tlFx.ts). */
import { useEffect, useState } from "react";
import type { ColorGrade, EditOp, LutItem, PlayerManifest } from "../api";
import { Icon } from "../ui";
import { clamp, Grp, NumField, Pr, Slider, Switch, type Sel } from "./controls";
import { ensureCube } from "./liveGrade";
import { MIN_FX } from "./tlFx";

type P = { man: PlayerManifest; edit: (ops: EditOp[]) => void; busy: boolean };
const SLIDERS: [keyof ColorGrade, string][] = [["exposure", "Exposição"], ["contrast", "Contraste"], ["saturation", "Saturação"], ["temperature", "Temperatura"]];

/** A selected effect / filter block. */
export function FxPanel({ man, edit, busy, id, luts }: P & { id: string; luts: LutItem[] }) {
  const f = (man.fx || []).find((x) => x.id === id);
  const g: ColorGrade = f?.grade || {};
  const lut = (g.lut ?? "") || "";
  const [wantLut, setWantLut] = useState<string | null>(null); // the pick, shown at once while its data loads
  useEffect(() => setWantLut(null), [lut]);
  useEffect(() => { if (lut) void ensureCube(man.job, lut); }, [man.job, lut]);
  if (!f) return null;
  const body = man.body ?? man.duration;
  const ops = (o: Record<string, unknown>): EditOp[] => [{ op: "update_fx", id, ...o } as EditOp];
  const pickLut = (v: string) => {
    setWantLut(v);
    if (!v) { edit(ops({ lut: "none" })); return; }
    void ensureCube(man.job, v).then(() => edit(ops({ lut: v })));
    window.setTimeout(() => setWantLut(null), 6000);
  };
  const same = (man.fx || []).filter((x) => x.id !== id && x.t0 < f.t1 && f.t0 < x.t1).length;
  const kit = f.type === "bw" || f.type === "flash" || f.type === "radio";
  if (kit) return (
    <>
      <Grp title="Efeito">
        <Pr label="Tipo"><select className="field" style={{ flex: 1, minWidth: 0 }} value={f.type === "bw" && f.radio ? "bwr" : f.type} disabled={busy}
          onChange={(e) => { const v = e.target.value; edit(ops(v === "bwr" ? { type: "bw", radio: true, name: "P&B + rádio" } : v === "bw" ? { type: "bw", radio: false, name: "P&B" } : v === "radio" ? { type: "radio", radio: true, name: "Rádio" } : { type: "flash", radio: false, name: "Flash", t1: Math.min(body, f.t0 + 0.3) })); }}>
          <option value="bwr">Preto e branco + voz de rádio</option><option value="bw">Preto e branco</option><option value="radio">Só a voz de rádio</option><option value="flash">Flash branco</option></select></Pr>
        {f.type === "bw" && <Pr label="Voz de rádio"><Switch on={!!f.radio} disabled={busy} onChange={(on) => edit(ops({ radio: on, name: on ? "P&B + rádio" : "P&B" }))} /></Pr>}
        <div className="rv-hint">{f.type === "flash" ? "Um flash branco de 7 quadros no corte (o whoosh e o estalo ficam na faixa Música)." : "Use numa fala citada: quando o pregador fala como outra pessoa, ou a palavra de Deus."}</div>
      </Grp>
      <Grp title="Na linha do tempo">
        <Pr label="Início / fim"><NumField k="de" step={0.1} value={Math.round(f.t0 * 10) / 10} disabled={busy} onCommit={(v) => edit(ops({ t0: clamp(v, 0, f.t1 - MIN_FX) }))} />
          <NumField k="até" step={0.1} value={Math.round(f.t1 * 10) / 10} disabled={busy} onCommit={(v) => edit(ops({ t1: clamp(v, f.t0 + MIN_FX, body) }))} /></Pr>
        <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
          <button className="rv-btn" title="Duplicar (Ctrl+D)" disabled={busy} onClick={() => edit([{ op: "dup_fx", id }])}><Icon name="difference" size={16} />Duplicar</button>
          <button className="rv-btn quiet" title="Excluir (Del)" disabled={busy} onClick={() => edit([{ op: "delete_fx", id }])}><Icon name="delete" size={16} />Excluir</button>
        </div>
      </Grp>
    </>
  );
  return (
    <>
      <Grp title={f.type === "vignette" ? "Efeito" : "Filtro"} onReset={f.type === "grade" && Object.keys(g).length ? () => edit(ops({ reset: true })) : undefined}>
        <Pr label="Tipo"><select className="field" style={{ flex: 1, minWidth: 0 }} value={f.type} disabled={busy}
          onChange={(e) => edit(ops({ type: e.target.value }))}>
          <option value="grade">Filtro de cor</option><option value="vignette">Vinheta</option></select></Pr>
        <Pr label="Intensidade"><Slider min={0} max={100} def={100} value={Math.round(f.amount * 100)} unit="%" disabled={busy} ops={(v) => ops({ amount: v / 100 })} /></Pr>
        {f.type === "grade" && (
          <>
            <Pr label="LUT"><select className="field" style={{ flex: 1, minWidth: 0 }} value={wantLut ?? (lut === "none" ? "" : lut)} disabled={busy} onChange={(e) => pickLut(e.target.value)}>
              <option value="">Nenhuma</option>{luts.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}</select></Pr>
            {lut && lut !== "none" && <Pr label="Força do LUT"><Slider min={0} max={100} def={100} value={Math.round((g.lut_strength ?? 1) * 100)} unit="%" disabled={busy} ops={(v) => ops({ lut_strength: v / 100 })} /></Pr>}
            {SLIDERS.map(([k, n]) => <Pr key={k} label={n}><Slider min={-100} max={100} def={0} value={Math.round((g[k] ?? 0) as number)} disabled={busy} ops={(v) => ops({ [k]: v })} /></Pr>)}
          </>
        )}
        <div className="rv-hint">{same ? `Há ${same === 1 ? "outro efeito" : `outros ${same} efeitos`} neste mesmo trecho: eles se somam. A linha de baixo age primeiro e a de cima por último.` : "Age só entre o início e o fim do bloco, na imagem do vídeo (legendas, textos e elementos ficam por cima)."} A prévia e o vídeo final usam o mesmo cálculo.</div>
      </Grp>
      <Grp title="Na linha do tempo">
        <Pr label="Início / fim"><NumField k="de" step={0.1} value={Math.round(f.t0 * 10) / 10} disabled={busy} onCommit={(v) => edit(ops({ t0: clamp(v, 0, f.t1 - MIN_FX) }))} />
          <NumField k="até" step={0.1} value={Math.round(f.t1 * 10) / 10} disabled={busy} onCommit={(v) => edit(ops({ t1: clamp(v, f.t0 + MIN_FX, body) }))} /></Pr>
        <span className="rv-hint">Arraste o bloco para mover; puxe uma borda para aparar; arraste para outra linha para sobrepor.</span>
        <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
          <button className="rv-btn" title="Duplicar (Ctrl+D)" disabled={busy} onClick={() => edit([{ op: "dup_fx", id }])}><Icon name="difference" size={16} />Duplicar</button>
          <button className="rv-btn quiet" title="Excluir (Del)" disabled={busy} onClick={() => edit([{ op: "delete_fx", id }])}><Icon name="delete" size={16} />Excluir</button>
        </div>
      </Grp>
    </>
  );
}

/** The block key of a selection that has its own lock / eye, with what those two switches are called ("" = none). */
export function flagKey(sel: Sel): { key: string; audio: boolean } | null {
  if (!sel) return null;
  if (sel.kind === "fx") return { key: `fx:${sel.id}`, audio: false };
  if (sel.kind === "text" || sel.kind === "el") return { key: `lay:${sel.id}`, audio: false };
  if (sel.kind === "ov") return { key: `ov:${sel.id}`, audio: false };
  if (sel.kind === "mus" && !sel.sfx) return { key: `mus:${sel.k ?? 0}`, audio: true };
  return null;
}

/** Lock + eye of ONE block (CapCut: the padlock and the eye of a clip). Locked: the block refuses moves, trims and edits
 *  until it is unlocked; hidden: not drawn / not heard in the preview and the export (a music block: silent). */
export function BlockFlags({ man, sel, edit, busy }: P & { sel: Sel }) {
  const fk = flagKey(sel);
  if (!fk) return null;
  const [kind, ...r] = fk.key.split(":");
  const id = r.join(":");
  const b: { locked?: boolean; hidden?: boolean } | undefined = kind === "fx" ? (man.fx || []).find((x) => x.id === id)
    : kind === "lay" ? (man.layers || []).find((x) => x.id === id) : kind === "ov" ? (man.overlays || []).find((x) => x.id === id) : man.music[Number(id)];
  if (!b) return null;
  return (
    <div className="grp" style={{ borderTop: "1px solid var(--line, rgba(255,255,255,.08))", paddingTop: 6 }}>
      <Pr label="Travar bloco"><Switch on={!!b.locked} disabled={busy} title="Travado, o bloco não anda nem muda até você destravar" onChange={(on) => edit([{ op: "set_block", key: fk.key, locked: on }])} /></Pr>
      <Pr label={fk.audio ? "Silenciar bloco" : "Ocultar bloco"}><Switch on={!!b.hidden} disabled={busy}
        title={fk.audio ? "Silenciado, o bloco fica na linha do tempo mas não toca" : "Oculto, o bloco fica na linha do tempo mas não aparece na prévia nem no vídeo final"}
        onChange={(on) => edit([{ op: "set_block", key: fk.key, hidden: on }])} /></Pr>
    </div>
  );
}
