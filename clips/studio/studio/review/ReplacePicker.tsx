/** "Substituir" picker: every photo and clip of the submission; picking one swaps the shot, cuts stay put. */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PlayerManifest } from "../api";
import { Icon } from "../ui";
import { srcName } from "./util";

export default function ReplacePicker({ man, k, ovId, anchor, thumbs, onPick, onClose }: {
  man: PlayerManifest; k: number; ovId?: string; anchor: DOMRect; thumbs: Record<string, string>;
  onPick: (src: string) => void; onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: anchor.left, top: anchor.bottom + 6 });
  const ov = ovId ? man.overlays?.find((x) => x.id === ovId) : undefined;
  const sh = ov ? { src: ov.src, t0: ov.t0, t1: ov.t1 } : man.shots[k];
  useLayoutEffect(() => {
    const h = ref.current?.offsetHeight ?? 300;
    const top = anchor.top > h + 12 ? anchor.top - h - 6 : Math.min(window.innerHeight - h - 8, anchor.bottom + 6);
    setPos({ left: Math.max(8, Math.min(window.innerWidth - 328, anchor.left)), top });
  }, [anchor]);
  useEffect(() => {
    const down = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    // capture + stop: the first Esc closes the picker only (it must not also deselect the scene under it)
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopImmediatePropagation(); e.preventDefault(); onClose(); } };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("keydown", key, true);
    return () => { window.removeEventListener("pointerdown", down, true); window.removeEventListener("keydown", key, true); };
  }, [onClose]);
  if (!sh) return null;
  const grid = (kind: "clip" | "photo") => (
    <div className="ed-swap">
      {Object.entries(man.sources).filter(([, s]) => s.kind === kind).map(([id]) => {
        const used = ov ? false : man.shots.some((x, i) => i !== k && x.src === id);
        return (
          <button key={id} className={id === sh.src ? "on" : ""} title={srcName(man, id)}
            style={{ backgroundImage: thumbs[id] ? `url(${thumbs[id]})` : undefined }}
            onClick={() => { if (id !== sh.src) onPick(id); onClose(); }}>
            {used && <i>em uso</i>}<span>{srcName(man, id)}</span>
          </button>
        );
      })}
    </div>
  );
  return (
    <div className="ed-pick" ref={ref} style={pos}>
      <div className="rh">
        <b>{ov ? "Substituir clipe da sobreposição" : `Substituir cena ${k + 1}`}</b>
        <span className="num">{(sh.t1 - sh.t0).toFixed(1)}s, {ov ? "o tempo não muda" : "o corte não muda"}</span>
        <button className="rv-ib" onClick={onClose} title="Fechar (Esc)"><Icon name="close" size={16} /></button>
      </div>
      <div className="ed-group">Vídeos</div>{grid("clip")}
      <div className="ed-group">Fotos</div>{grid("photo")}
    </div>
  );
}
