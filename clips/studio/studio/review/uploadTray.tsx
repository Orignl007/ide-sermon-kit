/** Files being sent from the editor (Mídia's Importar, drops on Mídia or the timeline), shown in one card in the corner
 *  (Tiago 2026-12-05: a 470 MB FX3 clip took 13 min on his line and the only sign was a small block on the timeline,
 *  so he dropped it again). Per file: a bar, MB sent of the total, speed and time left; then "preparando" while the
 *  engine makes its preview; then where it went. The same file dropped again while it is on its way is refused
 *  (uploads.start answers null). Leaving the page while something is sending asks first. */
import { useEffect, useSyncExternalStore } from "react";
import { Icon } from "../ui";

type Phase = "send" | "prep" | "load" | "done" | "error"; // load = the editor downloading a new clip's preview
type Up = { key: string; name: string; size: number; sent: number; phase: Phase; msg: string; samples: [number, number][] };

const ups = new Map<string, Up>();
const subs = new Set<() => void>();
let snap: Up[] = [];
const emit = () => { snap = [...ups.values()]; subs.forEach((f) => f()); };
const keyOf = (f: File) => `${f.name}|${f.size}|${f.lastModified}`;
const later = (key: string, ms: number) => window.setTimeout(() => { const u = ups.get(key); if (u && (u.phase === "done" || u.phase === "error")) { ups.delete(key); emit(); } }, ms);

export const uploads = {
  /** A new upload, or null when this very file is already on its way. */
  start(f: File): string | null {
    const k = keyOf(f);
    const cur = ups.get(k);
    if (cur && (cur.phase === "send" || cur.phase === "prep")) return null;
    ups.set(k, { key: k, name: f.name, size: f.size, sent: 0, phase: "send", msg: "", samples: [[performance.now(), 0]] });
    emit();
    return k;
  },
  progress(key: string, sent: number) {
    const u = ups.get(key);
    if (!u) return;
    const now = performance.now();
    u.sent = sent;
    u.samples.push([now, sent]);
    while (u.samples.length > 2 && now - u.samples[0][0] > 20000) u.samples.shift(); // speed over the last ~20 s
    if (sent >= u.size && u.phase === "send") { u.phase = "prep"; u.msg = ""; }
    emit();
  },
  preparing(key: string) { const u = ups.get(key); if (u) { u.phase = "prep"; u.sent = u.size; emit(); } },
  done(key: string, msg: string) { const u = ups.get(key); if (u) { u.phase = "done"; u.msg = msg; emit(); later(key, 8000); } },
  failed(key: string, msg: string) { const u = ups.get(key); if (u) { u.phase = "error"; u.msg = msg; emit(); later(key, 20000); } },
  busy: () => [...ups.values()].some((u) => u.phase === "send" || u.phase === "prep"),
  /** The editor downloads the preview of a clip added during this visit (Tiago 2026-12-05: a 2:45 clip's 47 MB preview
   *  took minutes on his line and the layer stayed blank with no sign). Shown like an upload, then gone. */
  loading(rel: string, name: string, got: number, total: number) {
    const k = `load|${rel}`;
    let u = ups.get(k);
    if (!u) {
      for (const [ok, o] of ups) if (o.name === name && o.phase === "done") ups.delete(ok); // one row per file: the upload's "pronto" becomes this
      u = { key: k, name, size: total, sent: 0, phase: "load", msg: "", samples: [[performance.now(), 0]] };
      ups.set(k, u);
    }
    u.size = total;
    uploads.progress(k, got);
    const v = ups.get(k)!;
    if (got >= total) { v.phase = "done"; v.msg = "Pronto: já aparece no player (e está em Mídia)."; later(k, 8000); }
    else v.phase = "load";
    emit();
  },
  loadFailed(rel: string) { const k = `load|${rel}`; if (ups.has(k)) uploads.failed(k, "Não consegui carregar a prévia: recarregue a página (F5)."); },
  /** This very file is on its way now. */
  has: (f: File) => { const u = ups.get(keyOf(f)); return !!u && (u.phase === "send" || u.phase === "prep"); },
  /** The message for a file dropped again while it is still on its way. */
  again: (f: File) => {
    const u = ups.get(keyOf(f));
    return `já está sendo enviado${u && u.phase === "send" ? ` (${Math.floor((u.sent / Math.max(1, u.size)) * 100)}%)` : ""}: veja o andamento no quadro de envios, no canto da tela.`;
  },
};

const MB = (b: number) => (b >= 1024 * 2 ** 20 ? `${(b / 2 ** 30).toFixed(2)} GB` : `${Math.round(b / 2 ** 20)} MB`);
const left = (s: number) => (s < 60 ? `${Math.max(5, Math.round(s / 5) * 5)} s` : s < 3600 ? `${Math.round(s / 60)} min` : `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`);

function line(u: Up): string {
  if (u.phase === "prep") return "Preparando o vídeo… (um vídeo 4K leva cerca de 1 minuto)";
  if (u.phase === "done" || u.phase === "error") return u.msg;
  const what = u.phase === "load" ? "Carregando a prévia: " : "";
  const [t0, b0] = u.samples[0];
  const [t1, b1] = u.samples[u.samples.length - 1];
  const bps = t1 - t0 > 1500 ? ((b1 - b0) / (t1 - t0)) * 1000 : 0;
  const speed = bps > 0 ? ` · ${(bps / 2 ** 20).toFixed(1)} MB/s · faltam ${left((u.size - u.sent) / bps)}` : "";
  return `${what}${MB(u.sent)} de ${MB(u.size)}${speed}`;
}

export function UploadTray() {
  const list = useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => snap);
  const sending = list.some((u) => u.phase === "send" || u.phase === "prep");
  const loadingNow = list.some((u) => u.phase === "load");
  useEffect(() => { // a file dropped where nothing takes it would make the browser open it, leaving the editor (and
    // stopping an upload): taken here, after every part of the page had its say
    const over = (e: DragEvent) => { if (!e.defaultPrevented && e.dataTransfer?.types.includes("Files")) { e.preventDefault(); e.dataTransfer.dropEffect = "none"; } };
    const drop = (e: DragEvent) => { if (!e.defaultPrevented && e.dataTransfer?.types.includes("Files")) e.preventDefault(); };
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => { window.removeEventListener("dragover", over); window.removeEventListener("drop", drop); };
  }, []);
  useEffect(() => { // closing or reloading the page would stop the upload: ask first
    if (!sending) return;
    const ask = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; return ""; };
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [sending]);
  if (!list.length) return null;
  return (
    <div className="uptray" role="status" aria-live="polite">
      <div className="uptray-h"><Icon name="upload" size={16} />{sending ? "Enviando arquivos: não feche esta página" : loadingNow ? "Carregando no editor" : "Envios"}</div>
      {list.map((u) => {
        const pct = u.phase === "send" || u.phase === "load" ? Math.floor((u.sent / Math.max(1, u.size)) * 100) : 100;
        return (
          <div key={u.key} className={`uptray-i ${u.phase}`}>
            <div className="uptray-n"><span title={u.name}>{u.name}</span>
              <b>{u.phase === "send" || u.phase === "load" ? `${pct}%` : u.phase === "prep" ? <span className="spin" /> : u.phase === "done" ? <Icon name="check_circle" size={16} /> : <Icon name="error" size={16} />}</b></div>
            <div className="uptray-bar"><i className={u.phase === "prep" ? "pulse" : ""} style={{ width: `${pct}%` }} /></div>
            <div className="uptray-s">{line(u)}</div>
          </div>
        );
      })}
    </div>
  );
}

export const UPTRAY_CSS = `
.uptray { pointer-events:none; /* never in the way of a drop on the timeline under it */ position:fixed; right:16px; bottom:16px; z-index:60; width:min(340px, calc(100vw - 32px)); background:var(--raised);
  border:1px solid var(--line2); border-radius:10px; padding:10px 12px; box-shadow:0 10px 30px rgba(0,0,0,.45); display:flex; flex-direction:column; gap:10px; }
.uptray-h { display:flex; align-items:center; gap:6px; font-weight:700; font-size:12px; color:var(--ink); }
.uptray-i { display:flex; flex-direction:column; gap:4px; }
.uptray-n { display:flex; align-items:center; gap:8px; font-size:12px; }
.uptray-n span { flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.uptray-n b { font-variant-numeric:tabular-nums; color:var(--accentInk); display:flex; align-items:center; }
.uptray-i.done .uptray-n b { color:var(--ok); } .uptray-i.error .uptray-n b { color:var(--bad); }
.uptray-bar { height:6px; border-radius:3px; background:var(--line2); overflow:hidden; }
.uptray-bar i { display:block; height:100%; background:var(--accent); border-radius:3px; transition:width .4s; }
.uptray-i.done .uptray-bar i { background:var(--ok); } .uptray-i.error .uptray-bar i { background:var(--bad); }
.uptray-bar i.pulse { animation:uptray-p 1.4s ease-in-out infinite; }
@keyframes uptray-p { 50% { opacity:.45; } }
@media (prefers-reduced-motion: reduce) { .uptray-bar i.pulse { animation:none; } }
.uptray-s { font-size:11px; color:var(--dim); font-variant-numeric:tabular-nums; }
`;
