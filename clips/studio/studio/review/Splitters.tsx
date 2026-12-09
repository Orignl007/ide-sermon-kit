/** Resizable editor layout (planning/TIMELINE-V2.md §3.5): splitters between the viewer and the right side, the library
 * and the inspector, and the top area and the timeline. Min/max sizes, double-click = back to the default, sizes kept
 * in this browser (localStorage, per mode for the timeline height). The viewer keeps 9:16 inside whatever it gets. */
import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import type { Mode } from "./Timeline";

export type Lay = { plw?: number; insw?: number; tlh?: Partial<Record<Mode, number>> };
const KEY = "studio.layout.v1";

export function useLayout(): [Lay, (f: (l: Lay) => Lay) => void] {
  const [lay, setLay] = useState<Lay>(() => {
    try { return JSON.parse(localStorage.getItem(KEY) || "{}") as Lay; } catch { return {}; }
  });
  const set = useCallback((f: (l: Lay) => Lay) => {
    setLay((l) => {
      const n = f(l);
      try { localStorage.setItem(KEY, JSON.stringify(n)); } catch { /* private window: this session only */ }
      return n;
    });
  }, []);
  return [lay, set];
}

/** CSS variables for .rv (only what the person changed; the stylesheet has the defaults). */
export function layoutVars(l: Lay, mode: Mode, ratio = 9 / 16): Record<string, string> {
  const v: Record<string, string> = {};
  if (l.plw) v["--plw"] = `${l.plw}px`;
  else if (ratio > 1.2) v["--plw"] = "min(46vw, 760px)"; // a horizontal reel gets a wide viewer (the stylesheet's default is 9:16)
  else if (ratio > 0.8) v["--plw"] = "min(36vw, 560px)"; // a square one
  if (l.insw) v["--insw"] = `${l.insw}px`;
  const th = l.tlh?.[mode];
  if (th) v["--tlh"] = `${th}px`;
  return v;
}

type R = { l: number; t: number; w: number; h: number };
/** Smallest sizes (UX-CRITIQUE-1 finding 1): the preview stays usable, the inspector keeps its controls, and the library
 *  never gets narrower than its tab names need (measured from the tab bar, so it follows the font and the labels). */
const PL_MIN = 300;
const INS_MIN = 320;
const INS_MAX = 440;
const GAP = 6;
function libNeed(work: HTMLElement): number {
  const bar = work.querySelector(":scope > .top > .rv-panel:first-child .itabs") as HTMLElement | null;
  if (!bar) return 520;
  const bs = getComputedStyle(bar);
  const gap = parseFloat(bs.columnGap) || 0;
  let w = (parseFloat(bs.paddingLeft) || 0) + (parseFloat(bs.paddingRight) || 0);
  [...bar.children].forEach((el, i) => {
    const cs = getComputedStyle(el);
    const box = (parseFloat(cs.marginLeft) || 0) + (parseFloat(cs.marginRight) || 0) + (i ? gap : 0);
    if (el.classList.contains("vsep")) { w += box + (el as HTMLElement).offsetWidth; return; }
    const l = (el.querySelector(".tl") as HTMLElement | null) ?? (el as HTMLElement);
    w += box + Math.max(l.scrollWidth, 20) + (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
  });
  return Math.max(420, Math.ceil(w) + 4);
}

export default function Splitters({ work, lay, setLay, mode }: {
  work: HTMLElement | null; lay: Lay; setLay: (f: (l: Lay) => Lay) => void; mode: Mode;
}) {
  const [r, setR] = useState<{ player: R; tl: R; ins: R | null; lib: R | null } | null>(null);
  const [on, setOn] = useState<string | null>(null);
  const measure = useCallback(() => {
    if (!work) return;
    const w = work.getBoundingClientRect();
    const rel = (el: Element | null): R | null => {
      if (!el) return null;
      const b = el.getBoundingClientRect();
      return { l: b.left - w.left, t: b.top - w.top, w: b.width, h: b.height };
    };
    const player = rel(work.querySelector(":scope > .rv-panel.player"));
    const tl = rel(work.querySelector(":scope > .rv-panel.tlpanel"));
    const top = work.querySelector(":scope > .top");
    if (!player || !tl) return;
    setR({ player, tl, lib: rel(top?.children[0] ?? null), ins: rel(top?.children[1] ?? null) });
  }, [work]);
  useLayoutEffect(measure, [measure, lay, mode]);
  // a size kept from before (or a smaller window) that squeezes the library below its minimum: give the room back,
  // from the preview first, then from the inspector
  useEffect(() => {
    if (!work || !r?.lib || !r.ins) return;
    const short = libNeed(work) - r.lib.w;
    if (short <= 2) return;
    if (lay.plw && lay.plw > PL_MIN) { const v = Math.max(PL_MIN, Math.round(lay.plw - short)); setLay((l) => ({ ...l, plw: v })); return; }
    if (lay.insw && lay.insw > INS_MIN) { const v = Math.max(INS_MIN, Math.round(lay.insw - short)); setLay((l) => ({ ...l, insw: v })); }
  }, [r, work, lay.plw, lay.insw, setLay]);
  useEffect(() => {
    if (!work) return;
    const ro = new ResizeObserver(measure);
    ro.observe(work);
    return () => ro.disconnect();
  }, [work, measure]);
  if (!work || !r) return null;

  const drag = (which: "plw" | "tlh" | "insw") => (e: React.PointerEvent) => {
    e.preventDefault();
    const wr = work.getBoundingClientRect();
    setOn(which);
    const need = libNeed(work);
    const mv = (ev: PointerEvent) => {
      if (which === "plw") {
        const insW = r.ins?.w ?? INS_MIN; // the preview may take what the library can spare, never more
        const max = r.lib ? wr.width - 2 * GAP - GAP - insW - GAP - need : wr.width * 0.6;
        const v = Math.round(Math.min(Math.max(ev.clientX - wr.left - GAP, PL_MIN), Math.max(PL_MIN, max)));
        setLay((l) => ({ ...l, plw: v }));
      } else if (which === "tlh") {
        const v = Math.round(Math.min(Math.max(wr.bottom - 6 - ev.clientY, mode === "review" ? 90 : 120), wr.height * 0.72));
        setLay((l) => ({ ...l, tlh: { ...(l.tlh || {}), [mode]: v } }));
      } else {
        const topW = (r.lib?.w ?? 0) + (r.ins?.w ?? 0) + GAP;
        const v = Math.round(Math.min(Math.max(wr.right - GAP - ev.clientX, INS_MIN), Math.max(INS_MIN, Math.min(INS_MAX, topW - GAP - need))));
        setLay((l) => ({ ...l, insw: v }));
      }
    };
    const up = () => { setOn(null); window.removeEventListener("pointermove", mv); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", mv);
    window.addEventListener("pointerup", up);
  };
  const reset = (which: "plw" | "tlh" | "insw") => () => setLay((l) => {
    if (which === "tlh") { const t = { ...(l.tlh || {}) }; delete t[mode]; return { ...l, tlh: t }; }
    const n = { ...l }; delete n[which]; return n;
  });
  const p = r.player;
  return (
    <>
      <div className={`split v${on === "plw" ? " on" : ""}`} title="Arraste para mudar o tamanho da prévia (duplo clique: tamanho padrão)"
        style={{ left: p.l + p.w, top: p.t, height: p.h }} onPointerDown={drag("plw")} onDoubleClick={reset("plw")} />
      <div className={`split h${on === "tlh" ? " on" : ""}`} title="Arraste para mudar a altura da linha do tempo (duplo clique: padrão)"
        style={{ left: r.tl.l, top: r.tl.t - 6, width: r.tl.w }} onPointerDown={drag("tlh")} onDoubleClick={reset("tlh")} />
      {r.lib && r.ins && (
        <div className={`split v${on === "insw" ? " on" : ""}`} title="Arraste para mudar a largura do painel de ajustes (duplo clique: padrão)"
          style={{ left: r.lib.l + r.lib.w, top: r.lib.t, height: r.lib.h }} onPointerDown={drag("insw")} onDoubleClick={reset("insw")} />
      )}
    </>
  );
}
