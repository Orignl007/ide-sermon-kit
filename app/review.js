// ★ Revisar e postar: the autopilot's result. Review what was cut (Restore), the clips, the thumbnail, then Post.
// Loaded after app.js (uses its helpers: $, $$, api, S, SUG, ms, hms, esc, media, KIND, off, useProxy, ensureSug, save).
const AUTO_STEPS = ["Achar a gravação", "Cópia leve para o player", "Transcrição", "Análise de som e imagem", "Sugestões do Claude"];
const RVP = $("#rv-cutp");
let rvStop = null, rvKey = "", rvThumb = null, rvClipUse = {};  // clip index -> "post" | "send" | "none"
RVP.ontimeupdate = () => { if (rvStop != null && RVP.currentTime + off >= rvStop) { RVP.pause(); rvStop = null; } };

function rvTime(st) {
  const t0 = st.t0, t1 = st.t1 || Date.now() / 1000;
  return t0 ? ms(t1 - t0) : "";
}

function drawReview(tick) {
  const A = S.auto || {}, stage = A.stage;
  const done = ["revisar", "postando", "postado"].includes(stage) ||
    (!stage && S.sermon_out?.exists && Object.keys(S.clips_out || {}).length > 0);
  $("#rv-idle").hidden = !!stage || done;
  $("#rv-run").hidden = !stage || done;
  $("#rv-done").hidden = !done;
  if (stage && !done) return rvRun(A);
  if (!done || !SUG) return;
  const key = [S.sermon_out?.path, S.proxy?.mtime, JSON.stringify(S.clips_out), (S.thumbs?.items || []).length].join("|");
  if (!tick || key !== rvKey) { rvKey = key; rvFull(); }
  rvPostState();
  $("#rv-dirty").hidden = !S.dirty;
}

function rvRun(A) {
  const steps = A.steps || [];
  // the whole road from the start: the clip steps are named per clip once they exist
  const names = [...AUTO_STEPS];
  const clipSteps = steps.filter(x => /^Corte /.test(x.label)).map(x => x.label);
  names.push(...(clipSteps.length ? clipSteps : ["Os 5 cortes"]), "Abertura (gancho)", "Renderizando a pregação", "Miniaturas");
  steps.forEach(x => { if (!names.includes(x.label)) names.push(x.label); });
  $("#rv-runh").textContent = A.stage === "erro" ? "A edição parou" : "Editando o culto…";
  $("#rv-runsub").textContent = A.recording
    ? `${A.recording.split(/[\\/]/).pop()} · ${A.day || ""}${A.marked === false ? " · sem marcações do Midas (o Claude acha o começo e o fim)" : ""} · leva 1 a 2 horas; pode deixar o computador ligado na tomada`
    : "Procurando a gravação nos discos…";
  $("#rv-steps").innerHTML = names.map(n => {
    const x = steps.find(y => y.label === n) || {};
    const cls = x.status === "done" ? "ok" : (x.status === "running" || x.status === "waiting") ? "run" : "";
    const note = x.status === "running" ? "trabalhando… " + rvTime(x)
      : x.status === "done" ? rvTime(x) + (x.note ? " · " + esc(x.note) : "")
      : x.status === "error" ? "deu erro" : x.status === "waiting" ? "esperando o Claude" : "";
    return `<li><span class="dot ${cls}"></span>${esc(n)} <span class="hint">${note}</span></li>`;
  }).join("");
  $("#rv-wait").hidden = A.waiting !== "claude";
  $("#rv-err").hidden = A.stage !== "erro";
  $("#rv-err").textContent = A.error || "";
}

function rvFull() {
  ensureSug();
  const so = S.sermon_out || {};
  const v = $("#rv-sermon");
  if (so.exists && v.dataset.p !== so.path) { v.src = media(so.path); v.dataset.p = so.path; }
  const T = S.thumbs?.items || [];  // the video opens on the black intro: show the thumbnail until he plays it
  if (T.length) v.poster = "/thumb?f=" + encodeURIComponent(T[0].file);
  useProxy(RVP);
  const len = SUG.sermon.to - SUG.sermon.from - SUG.cuts.filter(c => c.on).reduce((a, c) => a + c.to - c.from, 0);
  $("#rv-h").textContent = SUG.meta?.tema || "Pronto para revisar";
  $("#rv-sub").textContent = `pregação com ~${Math.round(len / 60)} min${so.path ? " · " + so.path.split(/[\\/]/).pop() : ""}`;
  rvCuts(); rvClips(); rvThumbs(); rvMeta();
}

function rvCuts() {
  const cuts = SUG.cuts;
  const total = cuts.filter(c => c.on).reduce((a, c) => a + c.to - c.from, 0);
  $("#rv-cutsum").textContent = `${cuts.filter(c => c.on).length} trechos · ${ms(total)}`;
  $("#rv-cuts").innerHTML = cuts.length ? cuts.map((c, i) => `<div class="item ${c.on ? "" : "restored"}" style="--k:var(--${c.kind})" data-i="${i}">
    <div class="t"><span><b>${hms(c.from)}</b> <span class="k">· ${ms(c.to - c.from)} · ${esc(KIND[c.kind] || c.kind)}</span></span>
    <button class="rs">${c.on ? "Restaurar" : "Fica no vídeo · Tirar"}</button></div>
    ${c.why ? `<div class="w">${esc(c.why)}</div>` : ""}</div>`).join("")
    : '<div class="empty">Nada foi tirado da pregação.</div>';
  $$("#rv-cuts .item").forEach(el => {
    const c = SUG.cuts[+el.dataset.i];
    el.onclick = e => {
      if (e.target.closest(".rs")) { c.on = !c.on; save(); rvCuts(); return; }
      RVP.currentTime = Math.max(0, c.from - 2 - off); rvStop = c.to + 1; RVP.play();
    };
  });
  const len = SUG.sermon.to - SUG.sermon.from;
  $("#rv-dirty").innerHTML = `Você restaurou trechos: ao postar, a pregação é renderizada de novo antes (uns ${Math.max(5, Math.round(len / 60 * 0.3))} min). O vídeo acima ainda é o anterior.`;
}

function rvClips() {
  const items = Object.entries(S.clips_out || {}).filter(([, v]) => v.exists).sort((a, b) => +a[0] - +b[0]);
  $("#rv-clips").innerHTML = items.length ? items.map(([i, v]) => {
    const c = SUG.clips[+i] || {}, slug = `corte-${String(+i + 1).padStart(2, "0")}`;
    const use = rvClipUse[i] || (rvClipUse[i] = (S.local?.clips_to ? "send" : "post"));
    return `<div class="rvclip ${use === "none" ? "off" : ""}" data-i="${i}"><video src="${media(v.path)}" controls preload="metadata"></video>
      <div class="t">${esc(c.title || v.path.split(/[\\/]/).pop())}</div>
      ${c.legenda ? `<div class="lg" title="${esc(c.legenda)}">${esc(c.legenda)}</div>` : ""}
      <div class="r"><select>${[["post", "Postar no YouTube"], ["send", "Mandar p/ editor"], ["none", "Não usar"]]
        .map(([k, t]) => `<option value="${k}" ${k === use ? "selected" : ""}>${t}</option>`).join("")}</select>
      <a href="/studio.html?c=${slug}" target="_blank">Ajustar</a></div></div>`;
  }).join("") : '<p class="hint">Nenhum corte pronto.</p>';
  $$("#rv-clips .rvclip").forEach(el => {
    $("select", el).onchange = e => {
      rvClipUse[el.dataset.i] = e.target.value;
      el.classList.toggle("off", e.target.value === "none");
      rvMail();
    };
  });
  rvMail();
}

const RV_STYLE = {classico: "Clássico", serifa: "Serifa", painel: "Painel"};
function rvThumbs() {
  const T = S.thumbs?.items || [];
  if (!T.some(t => t.file === rvThumb)) rvThumb = T.length ? T[0].file : null;
  const src = f => `/thumb?f=${encodeURIComponent(f)}&k=${Math.round(S.auto?.ready || 0)}`;
  if (!T.length) { $("#rv-thumbs").innerHTML = '<p class="hint">Sem miniaturas (o YouTube escolhe uma imagem do vídeo).</p>'; return; }
  if (T[0].shot == null) {  // older run: one list of finished thumbnails
    $("#rv-thumbs").innerHTML = T.map(t => `<label class="${t.file === rvThumb ? "sel" : ""}"><input type="radio" name="thumb" value="${esc(t.file)}" ${t.file === rvThumb ? "checked" : ""}><img src="${src(t.file)}" alt=""></label>`).join("");
    $$("#rv-thumbs input").forEach(r => r.onchange = () => { rvThumb = r.value; rvThumbs(); });
    return;
  }
  // photo of the preacher x design: pick each one separately, the big image shows the result
  const cur = T.find(t => t.file === rvThumb);
  const shots = [...new Set(T.map(t => t.shot))], styles = [...new Set(T.map(t => t.style))];
  const pick = (sh, st) => T.find(t => t.shot === sh && t.style === st) || T.find(t => t.shot === sh);
  const opt = (t, on, label) => `<button type="button" class="topt${on ? " sel" : ""}" data-f="${esc(t.file)}" title="${esc(label)}"><img src="${src(t.file)}" alt=""><span>${esc(label)}</span></button>`;
  $("#rv-thumbs").innerHTML = `<img class="tbig" src="${src(cur.file)}" alt="Miniatura escolhida">
    <div class="trow"><span class="tlab">Foto</span>${shots.map(sh => opt(pick(sh, cur.style), sh === cur.shot, `Foto ${sh}`)).join("")}</div>
    <div class="trow"><span class="tlab">Estilo</span>${styles.map(st => opt(pick(cur.shot, st), st === cur.style, RV_STYLE[st] || st)).join("")}</div>`;
  $$("#rv-thumbs .topt").forEach(b => b.onclick = () => { rvThumb = b.dataset.f; rvThumbs(); });
}

function rvTitle(name) {  // kit.json title_template; no name -> that part is dropped
  const t = (S.kit?.title_template || "{tema} | {pregador}").split("|").map(s => s.trim())
    .filter(s => name.trim() || !s.includes("{pregador}")).join(" | ");
  return t.replace("{tema}", SUG.meta.tema || "").replace("{pregador}", name.trim());
}

function rvMail() {
  const need = Object.values(rvClipUse).includes("send");
  $("#rv-mailrow").hidden = !need;
  const el = $("#rv-clipsto");
  if (document.activeElement !== el && !el.value) el.value = S.local?.clips_to || "";
  $("#rv-postbtn").textContent = S.post?.state === "postado" ? "Postado ✓" : need ? "Postar e mandar os cortes" : "Postar no YouTube";
}

function rvMeta() {
  SUG.meta = SUG.meta || {};
  for (const k of ["pregador", "titulo", "descricao"]) {
    const el = $("#rv-" + k);
    if (document.activeElement !== el) el.value = SUG.meta[k] || "";
    el.oninput = () => {
      const old = SUG.meta[k] || "";
      SUG.meta[k] = el.value;
      if (k === "pregador") {  // keep the title and description in step with the name
        const m = SUG.meta;
        if (!m.titulo || [rvTitle(old), rvTitle("")].includes(m.titulo)) { m.titulo = rvTitle(el.value); $("#rv-titulo").value = m.titulo; }
        if (m.descricao) {
          m.descricao = old.trim() ? m.descricao.split(old).join(el.value)
            : m.descricao.replace(/^(Pregador:|Pregação:)[ \t]*$/m, "$1 " + el.value);
          $("#rv-descricao").value = m.descricao;
        }
      }
      save();
    };
  }
  const k = S.kit || {};
  const vis = {PUBLIC: "público", UNLISTED: "não listado", PRIVATE: "privado"}[k.visibility] || "";
  $("#rv-chan").textContent = k.channel_name ? `canal: ${k.channel_name} · ${vis}` : "";
}

function rvPostState() {
  const p = S.post || {}, st = p.state || "novo";
  const busy = ["pedido", "renderizando", "postando"].includes(st);
  $("#rv-postbtn").disabled = busy || st === "postado" || S.job?.status === "running";
  rvMail();
  $("#rv-cancel").hidden = !(st === "pedido" || st === "renderizando");
  const links = Object.entries(p.links || {}).map(([k, u]) =>
    k === "email" ? `<div>Cortes enviados: ${esc(u)}</div>`
      : `<div>${k === "sermon" ? "Pregação" : "Corte " + (+k + 1)}: <a href="${esc(u)}" target="_blank">${esc(u)}</a></div>`).join("");
  let h = "";
  if (st === "renderizando") h = '<p class="note">Renderizando a pregação com os trechos restaurados. Depois o Claude posta sozinho.</p>';
  else if (st === "pedido") h = '<p class="note">Pedido enviado. O Claude vai postar pelo Chrome; você não precisa fazer nada.<br><span class="hint">Se nada acontecer em 2 minutos, abra o app Claude na pasta Kit IDE e escreva <b>posta no YouTube</b>.</span></p>';
  else if (st === "postando") h = `<p class="note">Postando… ${esc(p.progress || "")}</p><div class="links">${links}</div>`;
  else if (st === "postado") h = `<div class="card links"><h3>No ar</h3>${links}</div>`;
  else if (p.error) h = `<p class="warn">${esc(p.error)}</p>`;
  $("#rv-poststate").innerHTML = h;
}

$("#rv-postbtn").onclick = async () => {
  ensureSug();
  if (!(SUG.meta.pregador || "").trim()) { alert("Escreva o nome do pregador."); return $("#rv-pregador").focus(); }
  if (!(SUG.meta.titulo || "").trim()) { alert("Escreva o título."); return $("#rv-titulo").focus(); }
  clearTimeout(saveT);
  await api("/api/suggest", SUG);
  const ids = Object.keys(S.clips_out || {});
  const clips = ids.filter(i => (rvClipUse[i] || "post") === "post").map(Number);
  const send = ids.filter(i => rvClipUse[i] === "send").map(Number);
  const clips_to = $("#rv-clipsto").value.trim();
  if (send.length && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(clips_to)) { alert("Escreva o e-mail de quem edita os cortes."); return $("#rv-clipsto").focus(); }
  await api("/api/post", {thumb: rvThumb, clips, send, clips_to, notes: $("#rv-notes").value,
    meta: {pregador: SUG.meta.pregador, titulo: SUG.meta.titulo, descricao: SUG.meta.descricao}});
  poll();
};
$("#rv-cancel").onclick = async () => { await api("/api/post/cancel", {}); poll(); };
$("#rv-go").onclick = async () => {
  $("#rv-go").disabled = true;
  await api("/api/auto/start", {});
  setTimeout(() => { $("#rv-go").disabled = false; poll(); }, 1500);
};
