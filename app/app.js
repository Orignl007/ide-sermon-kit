// Kit IDE app. Times are SOURCE seconds (as in the recording); the player plays a proxy that starts at `off`.
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const api = async (p, body) => {
  const r = await fetch(p, body === undefined ? {} : {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(body)});
  return r.json();
};
const hms = t => { t = Math.max(0, Math.round(t || 0)); return `${Math.floor(t / 3600)}:${String(Math.floor(t % 3600 / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`; };
const ms = t => { t = Math.max(0, Math.round(t || 0)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`; };
const parseT = s => { const p = String(s).trim().split(":").map(Number); if (p.some(isNaN)) return null; return p.reduce((a, b) => a * 60 + b, 0); };
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[c]));
const media = p => "/media?p=" + encodeURIComponent(p);
const KIND = {aviso: "Avisos", igreja: "Assunto interno", fora: "Fora do tema", piada: "Piada da casa", pausa: "Tempo morto", marcado: "Marcado no Midas", manual: "Corte seu"};

let S = {}, SUG = null, TR = [], view = localStorage.view || "gravacao", lastJob = "", scanData = null, selRec = 0;
let off = 0, cutStart = null, saveT = null, stopAt = null;

// ---------- views ----------
function show(v) {
  view = v; localStorage.view = v;
  $$("#tabs button").forEach(b => b.classList.toggle("on", b.dataset.v === v));
  $$(".view").forEach(s => s.classList.toggle("on", s.id === "v-" + v));
  ({revisar: drawReview, gravacao: drawScan, preparar: drawPrep, pregacao: drawSermon, cortes: drawClips, ajustar: loadAjustar, publicar: drawPublish})[v]?.();
}
$$("#tabs button").forEach(b => b.onclick = () => show(b.dataset.v));
document.addEventListener("click", e => {
  const c = e.target.closest("[data-copy]");
  if (c) { navigator.clipboard.writeText(c.dataset.copy); c.textContent = "Copiado"; setTimeout(() => c.textContent = "Copiar", 1200); }
});

// ---------- state polling ----------
async function poll() {
  try { S = await api("/api/state"); } catch { return; }
  $("#ver").textContent = "versão " + S.version;
  $("#upd").hidden = !(S.update && S.update.available);
  const f = S.files, done = {gravacao: !!S.session.source, preparar: f.signals, pregacao: f.suggest, cortes: Object.keys(S.clips_out).length > 0, publicar: S.sermon_out.exists};
  $$("#tabs button").forEach(b => b.classList.toggle("done", !!done[b.dataset.v]));
  const j = S.job, ft = $("#job");
  ft.hidden = j.status === "idle" || (j.name === "suggest" && j.status === "error");  // that case is explained in step 2
  ft.className = j.status === "error" ? "err" : j.status === "done" ? "ok" : "";
  $("#jobstep").textContent = j.status === "running" ? (j.step || "Trabalhando") + "…" : j.status === "done" ? "Pronto." : j.status === "error" ? "Deu erro: " + j.error : "";
  const last = (S.log || "").split("\n").filter(Boolean).pop() || "";
  $("#jobmsg").textContent = j.status === "running" ? last.slice(0, 140) : "";
  $("#jobpre").textContent = S.log || "";
  const key = j.name + j.status + j.ended;
  if (key !== lastJob) {
    const was = lastJob; lastJob = key;
    if (was && j.status !== "running") { await loadData(); show(view); }
  }
  if (view === "preparar") drawPrep();
  if (view === "revisar") drawReview(true);
  if (!SUG && f.suggest) { await loadData(); if (view === "preparar") drawPrep(); }
}
$("#joblog").onclick = () => $("#jobpre").hidden = !$("#jobpre").hidden;
$("#upd").onclick = async () => {
  $("#upd").textContent = "Atualizando…";
  const r = await api("/api/update", {});
  if (r.ok) setTimeout(() => location.reload(), 4000); else alert("Não consegui atualizar:\n" + r.out);
};

async function loadData() {
  SUG = S.files?.suggest ? await api("/api/suggest") : null;
  TR = S.files?.transcript ? await api("/api/transcript") : [];
  off = (S.proxy && S.proxy.offset) || 0;
}

// ---------- 1. Gravação ----------
$("#pick").onclick = async () => { const r = await api("/api/pick", {}); if (r.path) $("#folder").value = r.path; };
$("#scan").onclick = async () => {
  const folder = $("#folder").value.trim();
  if (!folder) return $("#folder").focus();
  $("#scanout").innerHTML = '<p class="hint">Procurando…</p>';
  const r = await api("/api/scan", {folder, date: $("#date").value || null});
  if (r.error) { $("#scanout").innerHTML = `<p class="warn">${esc(r.error)}</p>`; return; }
  scanData = r.marks;
  selRec = Math.max(0, scanData.recordings.findIndex(x => x.keep.length));
  drawScan();
};
function drawScan() {
  if (!$("#folder").value && S.session?.folder) $("#folder").value = S.session.folder;
  const out = $("#scanout");
  if (!scanData) {
    out.innerHTML = S.session?.source ? `<div class="card"><h3>Selecionado</h3><p>${esc(S.session.source)}<br><span class="hint">pregação de ${hms(S.session.from)} a ${hms(S.session.to)}</span></p></div>` : "";
    return;
  }
  const recs = scanData.recordings;
  let h = `<p class="sub">Culto de ${esc(scanData.day)}: ${recs.length} gravação(ões).</p>`;
  recs.forEach((r, i) => {
    const k = r.keep;
    const s0 = k.length && k[0].from != null ? k[0].from : 0, s1 = k.length && k[k.length - 1].to != null ? k[k.length - 1].to : r.duration;
    const name = r.path.split(/[\\/]/).pop();
    const marks = r.marks.map(m => `${hms(m.t)}  ${esc(m.label || (m.kind === "start" ? "Início do sermão" : "Fim do sermão"))}`).join("\n");
    h += `<div class="rec ${i === selRec ? "sel" : ""}" data-i="${i}">
      <div class="t"><b>${esc(name)}</b><span class="hint">começou ${r.started.slice(11)} · ${hms(r.duration)} · ${r.size_gb} GB</span></div>
      <div class="m">${marks || "Sem marcações do Midas nesta gravação."}${r.notes.length ? "\n" + r.notes.map(esc).join("\n") : ""}</div>
      ${k.length > 1 ? `<div class="m">${k.length} partes marcadas: o que fica entre elas sai do vídeo.</div>` : ""}
      ${(k.some(p => p.from == null || p.to == null)) ? '<div class="m warn">Falta uma marcação: confira o começo/fim na etapa 3.</div>' : ""}
      <div class="rng">Pregação de <input class="f" value="${hms(s0)}"> até <input class="t2" value="${hms(s1)}">
        <button class="primary use">Usar esta gravação</button></div></div>`;
  });
  if (scanData.marks_outside_recordings?.length) h += `<p class="warn">Marcações fora das gravações (o OBS não estava gravando?):<br>${scanData.marks_outside_recordings.map(esc).join("<br>")}</p>`;
  out.innerHTML = h;
  $$(".rec", out).forEach(el => {
    el.onclick = e => { if (e.target.tagName === "INPUT" || e.target.tagName === "BUTTON") return; selRec = +el.dataset.i; drawScan(); };
    $(".use", el).onclick = async () => {
      const r = recs[+el.dataset.i], a = parseT($(".f", el).value), b = parseT($(".t2", el).value);
      if (a == null || b == null || b <= a) return alert("Confira os horários (h:mm:ss).");
      const gaps = [];
      for (let i = 1; i < r.keep.length; i++) if (r.keep[i - 1].to != null && r.keep[i].from != null) gaps.push([r.keep[i - 1].to, r.keep[i].from]);
      for (const c of r.midas_cuts || []) if (c.from >= a && c.to <= b) gaps.push([c.from, c.to]);
      const clips = (r.midas_clips || []).filter(c => c.from >= a && c.to <= b).map(c => [c.from, c.to]);
      await api("/api/session", {source: r.path, from: a, to: b, date: scanData.day, track: 0, midas_gaps: gaps, midas_clips: clips, clip_out: {}, sermon_out: null});
      await poll(); show("preparar");
    };
  });
}

// ---------- 2. Preparar ----------
function drawPrep() {
  const s = S.session || {}, f = S.files || {}, j = S.job || {};
  $("#prepsel").textContent = s.source ? `${s.source.split(/[\\/]/).pop()} · pregação de ${hms(s.from)} a ${hms(s.to)} (${Math.round((s.to - s.from) / 60)} min)` : "Escolha a gravação na etapa 1.";
  const running = j.status === "running" && j.name === "prepare";
  const items = [["proxy", "Cópia leve para o player", "Cópia leve"], ["transcript", "Transcrição", "Transcrição"], ["signals", "Análise de som e imagem", "Análise"]];
  $("#checks").innerHTML = items.map(([k, label]) => {
    const now = running && j.step === label;
    return `<li><span class="dot ${f[k] ? "ok" : now ? "run" : ""}"></span>${label}${now ? ' <span class="hint">trabalhando…</span>' : ""}</li>`;
  }).join("");
  $("#prep").disabled = !s.source || j.status === "running";
  $("#prep").textContent = f.signals ? "Preparar de novo" : "Preparar tudo";
  const min = s.to ? Math.round((s.to - s.from) / 60) : 60;
  $("#prephint").textContent = f.signals ? "Pronto." : `Leva uns ${Math.max(3, Math.round(min / 4))}–${Math.max(5, Math.round(min / 2))} min. Pode deixar rodando.`;
  $("#ai").disabled = !f.signals || j.status === "running";
  $("#aihint").textContent = f.suggest ? `Pronto: ${SUG?.cuts?.length ?? 0} trechos para revisar, ${SUG?.clips?.length ?? 0} cortes.` : !f.signals ? "Depois de preparar." : "";
  $("#aichat").hidden = !(j.name === "suggest" && j.status === "error" && !f.suggest);
}
$("#prep").onclick = async () => {
  if (S.files.signals && !confirm("Preparar de novo apaga a transcrição atual. Continuar?")) return;
  await api("/api/prepare", {}); poll();
};
$("#ai").onclick = async () => {
  if (S.files.suggest && !confirm("Pedir de novo troca as sugestões atuais (seus cortes manuais ficam). Continuar?")) return;
  await api("/api/suggest/run", {}); poll();
};

// ---------- 3. Pregação ----------
const P = $("#player");
function useProxy(v) {
  if (!S.files?.proxy) return;
  const key = S.workdir + "|" + (S.proxy.offset ?? "") + "|" + (S.proxy.mtime ?? "");
  if (v.dataset.key !== key) { v.src = media(S.workdir + "/proxy.mp4") + "&k=" + encodeURIComponent(S.proxy.mtime ?? ""); v.dataset.key = key; }
}
function range() {
  const d = P.duration || ((S.session.to - S.session.from) + 240);
  return [off, off + d];
}
function save() {
  clearTimeout(saveT);
  saveT = setTimeout(() => api("/api/suggest", SUG), 400);
}
function ensureSug() {
  if (!SUG) SUG = {sermon: {from: S.session.from, to: S.session.to}, cuts: [], clips: [], meta: {}};
  SUG.sermon ||= {from: S.session.from, to: S.session.to};
  // Midas gaps become cuts once
  for (const [a, b] of S.session.midas_gaps || []) if (!SUG.cuts.some(c => c.kind === "marcado" && Math.abs(c.from - a) < 1)) SUG.cuts.push({from: a, to: b, kind: "marcado", why: "Entre duas marcações do Midas", on: true});
  SUG.cuts.sort((x, y) => x.from - y.from);
}
function drawSermon() {
  if (!S.session?.source || !S.files?.transcript) {
    $("#cuts").innerHTML = '<div class="empty">Prepare a gravação primeiro (etapa 2).</div>'; return;
  }
  ensureSug();
  useProxy(P);
  drawTimeline(); drawCuts(); drawTranscript();
}
function pct(t) { const [a, b] = range(); return ((t - a) / (b - a) * 100).toFixed(3) + "%"; }
function drawTimeline() {
  const tl = $("#tl"), sm = SUG.sermon;
  $$(".keep", tl).forEach(e => e.remove());
  const k = document.createElement("div"); k.className = "keep"; k.style.left = pct(sm.from); k.style.width = `calc(${pct(sm.to)} - ${pct(sm.from)})`; tl.prepend(k);
  $(".l-cut", tl).innerHTML = SUG.cuts.map(c => `<div class="blk ${c.on ? "" : "off"}" title="${esc(KIND[c.kind] || c.kind)}" style="left:${pct(c.from)};width:calc(${pct(c.to)} - ${pct(c.from)});background:var(--${c.kind})"></div>`).join("");
  $(".l-clip", tl).innerHTML = SUG.clips.map(c => `<div class="blk ${c.on ? "" : "off"}" style="left:${pct(c.from)};width:calc(${pct(c.to)} - ${pct(c.from)})"></div>`).join("");
}
$("#tl").onclick = e => { const r = e.currentTarget.getBoundingClientRect(), [a, b] = range(); seek(a + (e.clientX - r.left) / r.width * (b - a)); };
function seek(t, play = true, until = null) { P.currentTime = Math.max(0, t - off); stopAt = until; if (play) P.play(); }
function drawCuts() {
  const total = SUG.cuts.filter(c => c.on).reduce((s, c) => s + c.to - c.from, 0), len = SUG.sermon.to - SUG.sermon.from;
  $("#cutsum").textContent = `${ms(total)} cortados · pregação fica com ${Math.round((len - total) / 60)} min`;
  if (!SUG.cuts.length) { $("#cuts").innerHTML = '<div class="empty">Nada para cortar ainda. Peça as sugestões do Claude (etapa 2) ou marque à esquerda.</div>'; return; }
  $("#cuts").innerHTML = SUG.cuts.map((c, i) => `<div class="item ${c.on ? "" : "off"}" style="--k:var(--${c.kind})" data-i="${i}">
    <div class="t"><span><b>${hms(c.from)}</b> <span class="k">· ${ms(c.to - c.from)} · ${esc(KIND[c.kind] || c.kind)}</span></span>
    <span>${c.kind === "manual" ? '<button class="x" title="Apagar">✕</button>' : ""}<label class="sw" title="Cortar"><input type="checkbox" ${c.on ? "checked" : ""}><span></span></label></span></div>
    ${c.why ? `<div class="w">${esc(c.why)}</div>` : ""}</div>`).join("");
  $$("#cuts .item").forEach(el => {
    const c = SUG.cuts[+el.dataset.i];
    el.onclick = e => { if (e.target.closest(".sw,.x")) return; seek(c.from - 2, true, c.to + 2); };
    $("input", el).onchange = e => { c.on = e.target.checked; save(); drawTimeline(); drawCuts(); drawTranscript(); };
    const x = $(".x", el); if (x) x.onclick = () => { SUG.cuts.splice(+el.dataset.i, 1); save(); drawSermon(); };
  });
}
function cutAt(t) { return SUG.cuts.some(c => c.on && t >= c.from && t < c.to) || t < SUG.sermon.from || t >= SUG.sermon.to; }
function drawTranscript() {
  const q = $("#q").value.trim().toLowerCase();
  $("#tr").innerHTML = TR.filter(x => !q || x.t.toLowerCase().includes(q)).map(x => `<div data-s="${x.s}" class="${cutAt(x.s) ? "gone" : ""}"><span>${hms(x.s)}</span>${esc(x.t)}</div>`).join("");
}
$("#q").oninput = drawTranscript;
$("#tr").onclick = e => { const d = e.target.closest("[data-s]"); if (d) seek(+d.dataset.s); };
P.ontimeupdate = () => {
  const t = P.currentTime + off;
  $("#now").textContent = hms(t);
  const [a, b] = range(); $("#tl .ph").style.left = pct(t);
  if (stopAt && t >= stopAt) { P.pause(); stopAt = null; }
  const cur = $("#tr .cur"); const rows = $$("#tr [data-s]");
  let best = null; for (const r of rows) { if (+r.dataset.s <= t) best = r; else break; }
  if (best !== cur) { cur?.classList.remove("cur"); best?.classList.add("cur"); if (best && !$("#q").value) best.scrollIntoView({block: "nearest"}); }
};
P.onloadedmetadata = () => drawTimeline();
$("#setStart").onclick = () => { SUG.sermon.from = P.currentTime + off; save(); drawSermon(); };
$("#setEnd").onclick = () => { SUG.sermon.to = P.currentTime + off; save(); drawSermon(); };
$("#cutIn").onclick = () => { cutStart = P.currentTime + off; $("#cutOut").disabled = false; $("#cutIn").textContent = "Corte começa em " + hms(cutStart); };
$("#cutOut").onclick = () => {
  const t = P.currentTime + off;
  if (cutStart != null && t > cutStart + 0.5) { SUG.cuts.push({from: cutStart, to: t, kind: "manual", why: "", on: true}); SUG.cuts.sort((a, b) => a.from - b.from); save(); }
  cutStart = null; $("#cutOut").disabled = true; $("#cutIn").textContent = "Cortar a partir daqui"; drawSermon();
};

// ---------- 4. Cortes ----------
const CP = $("#cplayer");
CP.ontimeupdate = () => { if (stopAt && CP.currentTime + off >= stopAt) { CP.pause(); stopAt = null; } };
function drawClips() {
  if (!SUG || !SUG.clips?.length) { $("#clips").innerHTML = '<div class="empty">Sem cortes sugeridos ainda. Peça as sugestões do Claude na etapa 2.</div>'; drawOuts(); return; }
  useProxy(CP);
  $("#clips").innerHTML = SUG.clips.map((c, i) => `<div class="clip ${c.on ? "" : "off"}" data-i="${i}">
    <div class="n">${i + 1}</div>
    <div><input class="title" value="${esc(c.title)}" maxlength="60" placeholder="Nome do corte">
      <div class="meta"><button class="play">▶ Assistir</button>
        <input class="f" value="${hms(c.from)}" title="Começo"> → <input class="t2" value="${hms(c.to)}" title="Fim">
        <span class="badge dur">${ms(c.to - c.from)}</span><span class="badge">nota ${c.score}/10</span>
        ${S.clips_out[i]?.exists ? '<span class="badge">gerado</span>' : ""}</div>
      <div class="why">${esc(c.why)}</div>
      ${c.legenda ? `<details class="leg"><summary>Legenda do post</summary><textarea readonly rows="5">${esc(c.legenda)}</textarea><button class="copy">Copiar</button></details>` : ""}</div>
    <label class="sw" title="Gerar este"><input type="checkbox" ${c.on ? "checked" : ""}><span></span></label></div>`).join("");
  $$("#clips .clip").forEach(el => {
    const c = SUG.clips[+el.dataset.i];
    $(".title", el).oninput = e => { c.title = e.target.value; save(); };
    const cp = $(".copy", el); if (cp) cp.onclick = () => { navigator.clipboard.writeText(c.legenda); cp.textContent = "Copiado"; };
    $(".play", el).onclick = () => { CP.currentTime = Math.max(0, c.from - off); stopAt = c.to; CP.play(); $("#cpinfo").textContent = `Corte ${+el.dataset.i + 1}: ${c.title}`; };
    const upd = () => { const a = parseT($(".f", el).value), b = parseT($(".t2", el).value); if (a != null && b != null && b > a) { c.from = a; c.to = b; $(".dur", el).textContent = ms(b - a); save(); } };
    $(".f", el).onchange = upd; $(".t2", el).onchange = upd;
    $(".sw input", el).onchange = e => { c.on = e.target.checked; el.classList.toggle("off", !c.on); save(); };
  });
  $("#mkclips").disabled = S.job.status === "running";
  drawOuts();
}
function drawOuts() {
  const outs = Object.entries(S.clips_out || {}).filter(([, v]) => v.exists);
  $("#clipsout").innerHTML = outs.length ? outs.map(([i, v]) => `<div class="o"><video src="${media(v.path)}" controls preload="metadata"></video><div>${esc(v.path.split(/[\\/]/).pop())}</div></div>`).join("")
    + `<div><button id="openclips">Abrir pasta</button></div>` : '<p class="hint">Nenhum corte gerado ainda.</p>';
  const b = $("#openclips"); if (b) b.onclick = () => api("/api/open", {path: outs[0][1].path});
}
$("#mkclips").onclick = async () => {
  clearTimeout(saveT); await api("/api/suggest", SUG);
  const r = await api("/api/render/clips", {}); if (!r.ok) alert("Marque pelo menos um corte (ou espere o trabalho atual terminar)."); poll();
};

// ---------- 5. Publicar ----------
const MF = ["pregador", "tema", "texto_base", "titulo", "descricao", "tags"];
function drawPublish() {
  if (!SUG) { $("#sermhint").textContent = "Prepare e revise antes."; return; }
  SUG.meta ||= {};
  MF.forEach(k => { const el = $("#m-" + k); if (document.activeElement !== el) el.value = k === "tags" ? (SUG.meta.tags || []).join(", ") : (SUG.meta[k] || ""); });
  const len = SUG.sermon.to - SUG.sermon.from - SUG.cuts.filter(c => c.on).reduce((s, c) => s + c.to - c.from, 0);
  $("#sermhint").textContent = `Pregação final: ~${Math.round(len / 60)} min + vinheta. Renderizar leva ~${Math.max(5, Math.round(len / 60 * 0.7))} min.`;
  $("#mksermon").disabled = S.job.status === "running";
  const so = S.sermon_out;
  $("#sermout").innerHTML = so.exists ? `<div class="card"><h3>Pregação pronta</h3><p class="hint">${esc(so.path)}</p><video src="${media(so.path)}" controls preload="metadata" style="width:100%;max-height:50vh;background:#000;border-radius:6px"></video><div class="row"><button id="opens">Abrir pasta</button></div></div>` : "";
  const b = $("#opens"); if (b) b.onclick = () => api("/api/open", {path: so.path});
}
MF.forEach(k => $("#m-" + k).oninput = e => { SUG.meta[k] = k === "tags" ? e.target.value.split(",").map(s => s.trim()).filter(Boolean) : e.target.value; save(); });
$("#mksermon").onclick = async () => {
  if (!SUG.meta.titulo) return alert("Escreva o título primeiro.");
  clearTimeout(saveT); await api("/api/suggest", SUG);
  await api("/api/render/sermon", {}); poll();
};

// ---------- start ----------
// after every script (review.js defines drawReview) has run; a failed first poll must not stop the polling
document.addEventListener("DOMContentLoaded", async () => {
  try { await poll(); await loadData(); } catch (e) { console.error(e); }
  if (S.auto?.stage || !S.session?.source) view = "revisar";  // the autopilot's result is the home screen
  show(view);
  setInterval(poll, 1500);
});


// ---- 5. Ajustar (engine v3 fine-tune; opens ajustar.html per clip) ----
async function loadAjustar() {
  const r = await (await fetch("/api/clips")).json();
  const box = document.getElementById("ajlist");
  box.innerHTML = "";
  (r.clips || []).forEach(c => {
    const a = document.createElement("a");
    a.className = "rec"; a.href = "/studio.html?c=" + encodeURIComponent(c.slug); a.target = "_blank";
    a.style.cssText = "display:block;color:inherit;text-decoration:none";
    a.innerHTML = `<div class="t"><b></b><span class="hint">${Math.round(c.duration)}s · Ajustar →</span></div>`;
    a.querySelector("b").textContent = c.title || c.slug;
    box.appendChild(a);
  });
  document.getElementById("ajnone").hidden = !!(r.clips || []).length;
}
