/** STUDIO shared bits: Material Symbols icon + job state badge. */
import type { CSSProperties } from "react";
import { STATE, S, chip } from "./theme";

export function Icon({ name, size = 18, style }: { name: string; size?: number; style?: CSSProperties }) {
  return (
    <span className="material-symbols-outlined" style={{ fontSize: size, lineHeight: 1, ...style }}>
      {name}
    </span>
  );
}

export function StateBadge({ state }: { state: string }) {
  const s = STATE[state] || { label: state, color: S.dim };
  return <span style={{ ...chip(s.color), fontSize: 11.5 }}>{s.label}</span>;
}
