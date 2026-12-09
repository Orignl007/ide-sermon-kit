/** Inspector of a clip on the overlay track "Sobreposição" (engine edit_overlay.py): Imagem = the same controls a scene has
 *  (scale, position, rotation, opacity, crop, fill / fit), Som = mute / level, plus Substituir and the move to the main
 *  track. Every control is one engine edit op (update_overlay / overlay_to_main). Rostos = the faces of this clip
 *  (engine censor.py: the same hide state per face as the main track, this clip's own "Ocultar todos", the style). */
import type { EditOp, FacesFile, PlayerManifest } from "../api";
import { Icon } from "../ui";
import { AudioModePicker, Chips, clamp, fmt, fmt1, Grp, NumField, Pr, Slider, Switch } from "./controls";
import { ovUnverified } from "./ovCensor";
import { SourceWindow } from "./SourceWindow";
import { tfLayout } from "./tlLocal";
import { ovLabel } from "./Timeline";
import { AUDIO_HINT } from "./util";
import { H, W } from "./frame";
import { DuckEditor } from "./DuckGraph";

type P = { man: PlayerManifest; edit: (ops: EditOp[]) => void; busy: boolean };

/** "Rostos" of an overlay clip: its faces (a switch hides that person wherever the same media appears, main track or
 *  overlay), "Ocultar todos os rostos deste clipe", the reel-wide buttons and the style; the warning while the engine has
 *  not checked this clip's faces (the export refuses it meanwhile). */
export function OverlayFaces({ man, edit, busy, id, faces, seek, onShowFaces }: P & {
  id: string; faces: FacesFile | null; seek: (t: number) => void; onShowFaces: () => void;
}) {
  const o = man.overlays?.find((x) => x.id === id);
  if (!o) return null;
  if (!man.censor) return <div className="rv-hint" style={{ padding: "12px 0" }}>A detecção de rostos não está disponível nesta versão.</div>;
  if (man.censor.unavailable) return <div className="rv-hint ovcz-warn" style={{ margin: "10px 0", display: "flex", gap: 6, alignItems: "flex-start", color: "var(--warn)" }}><Icon name="warning" size={16} />{man.censor.unavailable}</div>;
  const bad = ovUnverified(man, o);
  const list = faces?.overlays?.find((x) => x.id === id)?.faces || [];
  const reel = faces?.all || man.censor.all || { on: false, except_speaker: false };
  const own = !!o.cz?.all;
  return (
    <>
      {bad && (
        <div className="rv-hint ovcz-warn" style={{ margin: "10px 0", display: "flex", gap: 6, alignItems: "flex-start", color: "var(--warn)" }}>
          <Icon name="warning" size={16} />Rostos ainda não verificados neste clipe. O FAROL procura os rostos ao salvar; até lá o vídeo não pode ser exportado.</div>
      )}
      <Grp title="Ocultar rostos">
        <div className="rv-hint" style={{ marginBottom: 8, display: "flex", gap: 6, alignItems: "center", color: "var(--warn)" }}><Icon name="lock" size={14} />Fica gravado no vídeo final. Os arquivos originais não mudam.</div>
        <Pr label="Todos os rostos deste clipe"><span style={{ flex: 1 }} />
          <Switch on={own} disabled={busy || bad} title={own ? "Mostrar os rostos deste clipe" : "Ocultar todos os rostos deste clipe"}
            onChange={(on) => edit([{ op: "censor_all", scope: "overlay", id, on, except_speaker: reel.except_speaker }])} /></Pr>
        {!list.length && !bad && <div className="rv-hint">Nenhum rosto detectado neste clipe.</div>}
        {list.map((f, i) => (
          <div key={f.id} className="face" onClick={() => { onShowFaces(); if (f.keys.length) seek(f.keys[0][0] + 0.05); }}>
            <span className={`fi${f.on ? " on" : ""}`}><Icon name={f.on ? "face_retouching_off" : "face"} size={20} /></span>
            <div>Rosto {i + 1}{f.speaker && <span className="badge" style={{ marginLeft: 6 }}>fala</span>}
              <small className="num">{f.keys.length ? `${fmt(f.keys[0][0])}–${fmt(f.keys[f.keys.length - 1][0])}` : ""}</small></div>
            <span onClick={(e) => e.stopPropagation()}><Switch on={f.on} disabled={busy} title={f.on ? "Mostrar" : "Ocultar"} onChange={(on) => edit([{ op: "censor_face", track_id: f.id, on }])} /></span>
          </div>
        ))}
        <div className="rv-hint" style={{ marginTop: 6 }}>A mesma pessoa é seguida sozinha quando some e volta, mas é aproximado: quem sai por mais de ~6 s ou volta longe pode precisar ser ocultado de novo à mão.</div>
        <div style={{ display: "flex", gap: 6, marginTop: 8, flexWrap: "wrap" }}>
          <button className="rv-btn quiet" disabled={busy} onClick={() => edit([{ op: "censor_all", scope: "reel", on: true, except_speaker: reel.except_speaker }])}>Ocultar todos no vídeo</button>
        </div>
        <div className="rv-hint" style={{ marginTop: 6 }}>Ocultar uma pessoa vale em todo o vídeo onde esta mídia aparece, na faixa principal e na sobreposição. "Todos os rostos deste clipe" também oculta o mesmo trecho desta mídia onde ele aparecer de novo. Ou clique num rosto na prévia.</div>
      </Grp>
      <Grp title="Estilo">
        <Chips value={man.censor.style} disabled={busy} onChange={(style) => edit([{ op: "set_censor_style", style }])}
          items={[["pixel", "Pixelado", "grid_on"], ["blur", "Pixelado + desfoque", "blur_on"], ["solid", "Bloco", "square"]]} />
      </Grp>
    </>
  );
}

// "Janela pequena": 45 % of the frame's width, in the upper part (px of the reel's frame, frame.ts)
const winW = () => Math.round(W * 0.45), WIN_MAX = 900, winY = () => Math.round(-H * 0.156);
export function OverlayPicture({ man, edit, busy, id, onReplace }: P & { id: string; onReplace: (r: DOMRect) => void }) {
  const o = man.overlays?.find((x) => x.id === id);
  if (!o) return null;
  const tf = o.hand || {};
  const opsOf = (f: Record<string, unknown>): EditOp[] => [{ op: "update_overlay", id, ...f } as EditOp];
  const src = man.sources[o.src];
  const full = (tf.scale ?? 1) >= 0.995 && !tf.x && !tf.y;
  const small = !!o.tf && o.tf.box[2] <= WIN_MAX && o.tf.box[3] <= WIN_MAX;
  // "Janela pequena": the placed picture about WIN_W px wide whatever the media's shape (a wide photo's box is wider than the
  // frame at 100 %, so its window is the smallest the engine allows, 25 %: a landscape window)
  const winScale = () => {
    if (!src?.w || !src?.h) return 0.45;
    const w1 = tfLayout({ crop: tf.crop ?? "original", fit: "fill", x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 }, src.w, src.h, 0.5).box[2];
    return Math.round(Math.max(0.25, Math.min(1, winW() / Math.max(w1, 1))) * 1e3) / 1e3;
  };
  return (
    <>
      <Grp title="Imagem" onReset={o.hand ? () => edit([{ op: "update_overlay", id, reset_transform: true }]) : undefined}>
        <div style={{ display: "flex", gap: 6, marginBottom: 8 }}>
          <button className={`rv-btn${full ? " on" : ""}`} disabled={busy} title="O clipe cobre o quadro inteiro" aria-pressed={full}
            onClick={() => edit(opsOf({ scale: 1, x: 0, y: 0, rotation: 0 }))}><Icon name="fullscreen" size={16} />Tela cheia</button>
          <button className={`rv-btn${small ? " on" : ""}`} disabled={busy} title="O clipe vira uma janela pequena sobre o vídeo principal (arraste na Prévia para mudar de lugar)" aria-pressed={small}
            onClick={() => edit(opsOf({ scale: winScale(), x: 0, y: winY(), rotation: 0, fit: "fill" }))}><Icon name="picture_in_picture" size={16} />Janela pequena</button>
        </div>
        <Pr label="Escala"><Slider min={25} max={400} def={100} value={Math.round((tf.scale ?? 1) * 100)} unit="%" disabled={busy} ops={(v) => opsOf({ scale: v / 100 })} /></Pr>
        <Pr label="Posição"><NumField k="X" value={Math.round(tf.x ?? 0)} disabled={busy} ops={(v) => opsOf({ x: clamp(v, -2160, 2160) })} />
          <NumField k="Y" value={Math.round(tf.y ?? 0)} disabled={busy} ops={(v) => opsOf({ y: clamp(v, -3840, 3840) })} /></Pr>
        <Pr label="Rotação"><NumField k="°" value={Math.round(tf.rotation ?? 0)} disabled={busy} ops={(v) => opsOf({ rotation: v })} /><span style={{ flex: 1 }} /></Pr>
        <Pr label="Opacidade"><Slider min={0} max={100} def={100} value={Math.round((tf.opacity ?? 1) * 100)} unit="%" disabled={busy} ops={(v) => opsOf({ opacity: v / 100 })} /></Pr>
        <div className="rv-hint">Escala 100% = tela cheia. Menor que isso vira uma janela sobre o vídeo principal. Posição em pixels do quadro {W}×{H}. Também dá para arrastar e girar na Prévia.</div>
      </Grp>
      <Grp title="Enquadrar">
        <Chips cols={2} disabled={busy} value={tf.fit === "fit" ? "fit" : "fill"} onChange={(v) => edit(opsOf({ fit: v }))}
          items={[["fill", "Preencher", "fit_screen"], ["fit", "Inteiro, fundo desfocado", "blur_on"]]} />
        <div style={{ height: 8 }} />
        <Chips cols={4} disabled={busy} value={tf.crop ?? "original"} onChange={(v) => edit(opsOf({ crop: v }))}
          items={[["original", "Original", "crop_free"], ["16:9", "16:9", "crop_16_9"], ["9:16", "9:16", "crop_portrait"], ["1:1", "1:1", "crop_square"]]} />
      </Grp>
      {src?.kind === "clip" && (
        <SourceWindow kind="video" dur={src.dur ?? 0} len={o.t1 - o.t0} at={o.in ?? 0} disabled={busy}
          onCommit={(at) => edit([{ op: "update_overlay", id, in: at }])} />
      )}
      <Grp title="Clipe">
        <Pr label="Duração"><span className="num">{fmt1(o.t1 - o.t0)}</span><span className="rv-hint" style={{ marginLeft: 8 }}>{fmt1(o.t0)} – {fmt1(o.t1)}</span></Pr>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
          <button className="rv-btn" disabled={busy} onClick={(e) => onReplace(e.currentTarget.getBoundingClientRect())} title="Trocar a mídia deste clipe, no mesmo tempo"><Icon name="swap_horiz" size={16} />Substituir</button>
          <button className="rv-btn" disabled={busy} onClick={() => edit([{ op: "overlay_to_main", id }])} title="O clipe vira uma cena da faixa principal, no corte mais próximo"><Icon name="vertical_align_bottom" size={16} />Mover para a faixa principal</button>
        </div>
        <div className="rv-hint" style={{ marginTop: 6 }}>{ovLabel(man, o)}{src?.kind === "clip" ? "" : " · foto"}. Apagar este clipe nunca muda a faixa principal.</div>
      </Grp>
    </>
  );
}

export function OverlaySound({ man, edit, busy, id }: P & { id: string }) {
  const o = man.overlays?.find((x) => x.id === id);
  if (!o) return null;
  const src = man.sources[o.src];
  if (o.kind !== "clip" || !src?.has_audio) return <div className="rv-hint" style={{ padding: "12px 0" }}>{o.kind === "photo" ? "Foto não tem som." : "Este vídeo não tem som."}</div>;
  return (
    <Grp title="Som do clipe" onReset={o.audio !== "mute" || o.vol ? () => edit([{ op: "update_overlay", id, audio: "mute", vol: 0 }]) : undefined}>
      <AudioModePicker value={o.audio} onChange={(audio) => edit([{ op: "update_overlay", id, audio }])} disabled={busy} />
      {o.audio === "under_vo" && o.duck && (
        <div style={{ marginTop: 10 }}><DuckEditor target={`ov:${id}`} d={o.duck} edit={edit} busy={busy} /></div>
      )}
      {o.audio !== "mute" && (
        <Pr label="Volume"><Slider min={-24} max={12} def={0} step={1} value={Math.round(o.vol ?? 0)} unit=" dB" disabled={busy} ops={(v) => [{ op: "update_overlay", id, vol: v }]} /></Pr>
      )}
      <div className="rv-hint" style={{ marginTop: 8 }}>{AUDIO_HINT[o.audio] ?? ""} O som deste clipe toca junto com o da faixa principal.</div>
    </Grp>
  );
}
