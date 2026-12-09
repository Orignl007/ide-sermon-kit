/** One small right-click menu for the whole editor (menus.ts builds the items). Opens at the cursor and stays inside the
 *  window; closes on a click outside, Esc, scroll, window blur or after an item runs; arrows + Enter work. No sub-menus. */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "../ui";

export type MenuEntry = {
  label: string; icon?: string; hint?: string; danger?: boolean; disabled?: boolean;
  /** Shown as the tooltip of a disabled row: why it cannot run now. */
  why?: string; run: () => void;
};
export type MenuItem = MenuEntry | "sep";

const usable = (it: MenuItem | undefined): it is MenuEntry => !!it && it !== "sep" && !it.disabled;

/** onWhy: a click on a greyed-out row says why it can't run (a toast), instead of doing nothing. */
export default function ContextMenu({ items, x, y, onClose, onWhy }: {
  items: MenuItem[]; x: number; y: number; onClose: () => void; onWhy?: (why: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const [act, setAct] = useState(-1); // nothing highlighted until the pointer or an arrow key picks a row
  const state = useRef({ act, items, onClose });
  state.current = { act, items, onClose };

  // flip up / left when the menu would leave the window, and never past its edges (shortcut hints stay readable)
  useLayoutEffect(() => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    const W = window.innerWidth; const H = window.innerHeight;
    const left = Math.max(6, Math.min(x + r.width + 8 > W ? x - r.width : x, W - r.width - 8));
    const top = Math.max(6, Math.min(y + r.height + 8 > H ? y - r.height : y, H - r.height - 8));
    setPos({ left, top });
  }, [x, y, items]);

  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    ref.current?.focus({ preventScroll: true });
    const close = () => state.current.onClose();
    const down = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) close(); };
    const step = (d: number) => {
      const n = state.current.items.length;
      let i = state.current.act < 0 ? (d > 0 ? -1 : 0) : state.current.act;
      for (let c = 0; c < n; c++) { i = (i + d + n) % n; if (usable(state.current.items[i])) { setAct(i); return; } }
    };
    const key = (e: KeyboardEvent) => {
      const stop = () => { e.preventDefault(); e.stopPropagation(); };
      if (e.key === "Escape") { stop(); close(); }
      else if (e.key === "ArrowDown") { stop(); step(1); }
      else if (e.key === "ArrowUp") { stop(); step(-1); }
      else if (e.key === "Enter") {
        stop();
        const it = state.current.items[state.current.act];
        if (usable(it)) { close(); it.run(); }
      } else if (e.key === "Tab") { stop(); close(); }
      // every other key waits while the menu is open: an undo or a delete under it would leave its rows pointing at
      // other clips (REVIEW-1 finding 10)
      else if (!["Shift", "Control", "Alt", "Meta"].includes(e.key)) stop();
    };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("keydown", key, true);
    window.addEventListener("scroll", close, true);
    window.addEventListener("wheel", close, { capture: true, passive: true });
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("wheel", close, true);
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
      // give focus back to where it was, unless the item moved it somewhere on purpose
      const cur = document.activeElement;
      if (back && document.contains(back) && (!cur || cur === document.body || ref.current?.contains(cur))) back.focus({ preventScroll: true });
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="ctxm" ref={ref} role="menu" tabIndex={-1} style={pos ? { left: pos.left, top: pos.top } : { left: x, top: y, visibility: "hidden" }}
      onContextMenu={(e) => e.preventDefault()}>
      {items.map((it, i) => it === "sep" ? <div key={i} className="ms" /> : (
        <div key={i} role="menuitem" aria-disabled={it.disabled || undefined} title={it.disabled ? it.why : undefined}
          className={`mi${i === act ? " act" : ""}${it.disabled ? " off" : ""}${it.danger ? " bad" : ""}`}
          onMouseEnter={() => usable(it) && setAct(i)}
          onClick={() => { if (it.disabled) { if (it.why) onWhy?.(it.why); return; } onClose(); it.run(); }}>
          {it.icon ? <Icon name={it.icon} size={16} /> : <span style={{ width: 16 }} />}
          <span>{it.label}</span>{it.hint && <span className="h">{it.hint}</span>}
        </div>
      ))}
    </div>
  );
}
