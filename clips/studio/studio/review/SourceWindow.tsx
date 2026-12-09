/** "Trecho da fonte" (CapCut's Trim): which part of the original file a clip shows, chosen on the whole source, without
 *  touching the clip's edges on the timeline. The window is as long as the clip; drag it along the source or type
 *  where it starts. Used for scenes, overlay clips, music blocks and narration blocks (id "src-window": the T key and the
 *  "Trecho da fonte" menu row scroll here and flash it). */
import { useEffect, useRef, useState } from "react";
import { clamp, fmt, fmt1, Grp, NumField, Pr } from "./controls";

export function SourceWindow({ dur, len, at, disabled, onCommit, thumb, kind, title = "Trecho da fonte" }: {
  dur: number; len: number; at: number; disabled?: boolean; onCommit: (at: number) => void; thumb?: string; kind: "video" | "audio"; title?: string;
}) {
  const [x, setX] = useState(at);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => setX(at), [at, dur, len]);
  const room = Math.max(0, dur - len);
  if (!dur || room < 0.05) {
    return <Grp title={title}><div id="src-window" className="rv-hint">Este clipe já usa a fonte inteira ({dur ? fmt(dur) : "tamanho desconhecido"}): não há outro trecho para escolher. Para usar menos, puxe uma borda na linha do tempo.</div></Grp>;
  }
  const put = (v: number) => { const c = clamp(Math.round(v * 100) / 100, 0, room); setX(c); if (Math.abs(c - at) > 0.01) onCommit(c); };
  const down = (e: React.PointerEvent) => {
    if (disabled) return;
    e.preventDefault();
    const r = ref.current!.getBoundingClientRect();
    const x0 = e.clientX;
    const a0 = x;
    let c = a0;
    const mv = (ev: PointerEvent) => { c = clamp(a0 + ((ev.clientX - x0) / r.width) * dur, 0, room); setX(c); };
    const up = () => {
      window.removeEventListener("pointermove", mv);
      window.removeEventListener("pointerup", up);
      if (Math.abs(c - a0) > 0.02) onCommit(Math.round(c * 100) / 100);
    };
    window.addEventListener("pointermove", mv);
    window.addEventListener("pointerup", up);
  };
  const key = (e: React.KeyboardEvent) => { // arrows move the window by 0.1 s (1 s with Shift), Home / End to the ends
    if (disabled) return;
    const step = e.shiftKey ? 1 : 0.1;
    const to = e.key === "ArrowLeft" ? x - step : e.key === "ArrowRight" ? x + step : e.key === "Home" ? 0 : e.key === "End" ? room : null;
    if (to == null) return;
    e.preventDefault();
    e.stopPropagation();
    put(to);
  };
  return (
    <Grp title={title}>
      <div id="src-window" className="rv-hint" style={{ marginBottom: 8 }}>
        Escolha qual parte {kind === "video" ? "do vídeo" : "do áudio"} aparece neste clipe. Arraste a janela (ou use as setas) sem mexer nas bordas na linha do tempo.</div>
      <div ref={ref} style={{ position: "relative", height: 46, borderRadius: 4, overflow: "hidden", background: kind === "audio" ? "var(--raised)" : "#000", backgroundImage: thumb ? `url(${thumb})` : undefined, backgroundSize: "auto 100%", backgroundRepeat: "repeat-x" }}>
        {kind === "audio" && <div aria-hidden style={{ position: "absolute", inset: 0, backgroundImage: "repeating-linear-gradient(90deg, rgba(255,255,255,.10) 0 2px, transparent 2px 6px)" }} />}
        <div role="slider" tabIndex={0} aria-label="Início do trecho na fonte" aria-valuemin={0} aria-valuemax={Math.round(room * 100) / 100} aria-valuenow={Math.round(x * 100) / 100}
          onKeyDown={key}
          style={{ position: "absolute", left: `${(x / dur) * 100}%`, width: `${Math.max(2, (len / dur) * 100)}%`, top: 0, bottom: 0, border: "2px solid var(--accent)", borderRadius: 4, background: "var(--accentBg)", cursor: disabled ? "default" : "grab", touchAction: "none" }}
          onPointerDown={down} title="Arraste para escolher o trecho" />
      </div>
      <div style={{ marginTop: 10 }}>
        <Pr label="Começa em"><NumField k="s" step={0.1} value={Math.round(x * 100) / 100} disabled={disabled} onCommit={put} /></Pr>
      </div>
      <div className="rv-hint">Fonte: {fmt(dur)}. O clipe usa {fmt1(x)} a {fmt1(x + len)} ({len.toFixed(1).replace(".", ",")} s), em tempo da fonte.</div>
    </Grp>
  );
}
