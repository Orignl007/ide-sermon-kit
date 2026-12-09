/** STUDIO visual tokens + formatters. Dark navy with a sky-blue accent (Dash is
 * amber, Retina purple). pt-BR copy, American formats (12h clock, $). */
import type { CSSProperties } from "react";

export const S = {
  bg: "#0A0F1C",
  surface: "#111A2C",
  surface2: "#17223A",
  line: "rgba(255,255,255,0.08)",
  ink: "#E8EEF9",
  dim: "#8C9AB8",
  accent: "#0EA5E9",       // MUST stay 6-digit hex (alpha-concat idiom)
  accentLight: "#7DD3FC",  // readable accent on dark (text/borders)
  ok: "#34D399",
  warn: "#FBBF24",
  bad: "#F87171",
  display: "'Bebas Neue', 'Montserrat', Impact, system-ui, sans-serif",
  font: "'Montserrat', 'Segoe UI', system-ui, sans-serif",
  grad: "linear-gradient(135deg,#0EA5E9 0%,#0369A1 100%)",
  glow: "0 0 24px rgba(14,165,233,0.32)",
} as const;

export const STATE: Record<string, { label: string; color: string }> = {
  queued: { label: "Na fila", color: "#8C9AB8" },
  running: { label: "Processando", color: "#0EA5E9" },
  paused: { label: "Pausado", color: "#FBBF24" },
  review: { label: "Em revisão", color: "#34D399" },
  approved: { label: "Aprovado", color: "#34D399" },
  failed: { label: "Falhou", color: "#F87171" },
  done: { label: "Concluído", color: "#34D399" },
};

export const STAGE_LABEL: Record<string, string> = {
  catalog: "Catálogo",
  analyze: "Análise",
  translate: "Tradução",
  direct: "Roteiro",
  voice: "Narração",
  look: "Visual",
  retime: "Sincronia",
  resolve: "Montagem",
  graphics: "Gráficos",
  preview: "Prévia",
  deliver: "Entrega",
};

export const TAG_LABEL: Record<string, { label: string; color: string }> = {
  fact: { label: "Fato", color: "#34D399" },
  context: { label: "Contexto", color: "#7DD3FC" },
  request: { label: "Pedido", color: "#FBBF24" },
  greeting: { label: "Saudação", color: "#C4B5FD" },
};

export const FLAG_LABEL: Record<string, string> = {
  dark: "escuro",
  blurry: "desfocado",
  shaky: "tremido",
  short: "curto",
  silent: "sem áudio",
  overexposed: "estourado",
};

export const stageLabel = (s: string | null | undefined) => (s ? STAGE_LABEL[s] || s : "—");

/** "Sep 28, 5:05 PM" — 12h clock. */
export function fmtWhen(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

export const fmtCost = (v: number | null | undefined) => `$${(v ?? 0).toFixed(2)}`;

export function fmtDur(s: number | null | undefined): string {
  if (s == null || !Number.isFinite(s)) return "";
  const t = Math.round(s);
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
}

export function card(extra: CSSProperties = {}): CSSProperties {
  return { background: S.surface, border: `1px solid ${S.line}`, borderRadius: 18, padding: 18, ...extra };
}

export function chip(color: string): CSSProperties {
  return {
    fontSize: 11, fontWeight: 700, padding: "2px 10px", borderRadius: 999,
    background: `${color}1c`, color, display: "inline-block", whiteSpace: "nowrap",
  };
}

export function banner(color: string): CSSProperties {
  return {
    padding: "10px 14px", borderRadius: 12, fontSize: 13.5, background: `${color}14`,
    color, border: `1px solid ${color}44`, fontWeight: 600,
  };
}

export const h2: CSSProperties = {
  fontFamily: S.display, fontSize: 20, letterSpacing: "0.04em", color: S.ink,
  margin: "0 0 12px", fontWeight: 400,
};

export const btnPrimary: CSSProperties = {
  padding: "10px 20px", borderRadius: 999, border: "none", cursor: "pointer",
  background: S.grad, color: "#fff", fontWeight: 700, fontSize: 14,
  fontFamily: "inherit", boxShadow: S.glow,
};

export const btnGhost: CSSProperties = {
  padding: "8px 14px", borderRadius: 999, border: `1px solid ${S.line}`,
  background: "transparent", color: S.accentLight, cursor: "pointer",
  fontSize: 13, fontWeight: 600, fontFamily: "inherit", flexShrink: 0,
  display: "inline-flex", alignItems: "center", gap: 6,
};
