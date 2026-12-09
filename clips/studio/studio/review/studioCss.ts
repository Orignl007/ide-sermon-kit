/** Studio editor styles, from the approved refino draft (planning/design-drafts/refino-draft): flat dark, two surface
 * tones, almost no borders, no gradients. AQTS orange = action, teal = selection / now, amber = whole video / AI. */
export const STUDIO_CSS = `
.rv { --bg:#0E1218; --panel:#151A22; --raised:#1C222C; --hover:#222937; --line:rgba(255,255,255,.045); --line2:rgba(255,255,255,.08);
  --ink:#E8ECF2; --dim:#8F98A8; --faint:#5E6878; --accent:#2C9C94; --accentInk:#5FD0C7; --accentBg:rgba(44,156,148,.16);
  --orange:#E46C14; --amber:#FCAC34; --tealL:#3FC1C9; --ok:#34D399; --warn:#FCAC34; --bad:#F87171;
  --cap:#463C7A; --gfx:#7A4A1E; --col:#1E5E5A; --vid:#222C3A; --vo:#285A82; --mus:#1F4F55; --tlh:300px;
  --plw:calc((100dvh - 44px - 30px - 6px - 34px - 42px) * .5625 + 2px);
  position:fixed; inset:0; display:flex; flex-direction:column; background:var(--bg); color:var(--ink);
  font:500 12px/1.35 'Montserrat','Segoe UI',system-ui,sans-serif; user-select:none; overflow:hidden; }
.rv[data-mode=review] { --tlh:132px; } .rv[data-mode=edit] { --tlh:236px; }
.rv * { box-sizing:border-box; }
.rv button, .rv input, .rv select, .rv textarea { font:inherit; color:inherit; }
.rv .num { font-variant-numeric:tabular-nums; }
.rv :focus-visible { outline:1px solid var(--accent); outline-offset:1px; }
.rv ::-webkit-scrollbar { width:7px; height:7px; } .rv ::-webkit-scrollbar-thumb { background:#2A3140; border-radius:4px; }
.rv .material-symbols-outlined { font-weight:300; vertical-align:middle; }
.rv button:disabled { opacity:.4; cursor:default; pointer-events:none; }
.rv-btn { height:26px; padding:0 10px; border-radius:4px; border:1px solid transparent; background:var(--raised); cursor:pointer; display:inline-flex; align-items:center; gap:6px; font-weight:600; white-space:nowrap; }
.rv-btn:hover { background:var(--hover); }
.rv-btn.primary { background:var(--orange); border-color:var(--orange); color:#fff; } .rv-btn.primary:hover { background:#F07A22; }
.rv-btn.quiet { background:transparent; color:var(--dim); } .rv-btn.quiet:hover { background:var(--hover); color:var(--ink); }
.rv-btn.on { background:var(--accentBg); color:var(--accentInk); }
.rv-ib { width:28px; height:28px; border-radius:4px; border:none; background:transparent; color:var(--dim); cursor:pointer; display:inline-flex; align-items:center; justify-content:center; flex-shrink:0; padding:0; }
.rv-ib:hover { background:var(--hover); color:var(--ink); } .rv-ib.on { color:var(--accentInk); } .rv-ib.off { color:var(--faint); }
.rv-sep { width:1px; height:18px; background:var(--line2); margin:0 4px; flex-shrink:0; }
.rv-panel { background:var(--panel); border-radius:8px; min-height:0; min-width:0; display:flex; flex-direction:column; position:relative; overflow:hidden; }
.phead { height:34px; display:flex; align-items:center; gap:2px; padding:0 6px; border-bottom:1px solid var(--line); flex-shrink:0; }
.phead h3 { margin:0 6px; font-size:12px; font-weight:700; display:flex; align-items:center; gap:6px; }
.tabs { display:flex; gap:2px; height:100%; }
.tabs button { border:none; background:none; cursor:pointer; color:var(--dim); font-weight:600; padding:0 10px; display:inline-flex; align-items:center; gap:5px; box-shadow:inset 0 -2px 0 transparent; font-size:12.5px; }
.tabs button:hover { color:var(--ink); } .tabs button.on { color:var(--accentInk); box-shadow:inset 0 -2px 0 var(--accent); }
.seg { display:inline-flex; border:1px solid var(--line2); border-radius:4px; overflow:hidden; }
.seg button { border:none; background:var(--raised); height:26px; padding:0 10px; cursor:pointer; color:var(--dim); font-weight:600; }
.seg button + button { border-left:1px solid var(--line2); } .seg button.on { background:var(--accentBg); color:var(--accentInk); }
.modesw { border-radius:7px; } .modesw button { height:30px; padding:0 14px; display:inline-flex; align-items:center; gap:6px; white-space:nowrap; }
.dg-sl { display:grid; grid-template-columns:1fr 1fr; gap:6px 14px; margin-top:8px; }
.dg-ms { display:flex; flex-direction:column; gap:2px; min-width:0; cursor:default; }
.dg-ms-h { display:flex; justify-content:space-between; font-size:11px; color:var(--dim); white-space:nowrap; }
.dg-ms-h b { color:var(--ink); font-weight:600; }
.seg.full { display:flex; width:100%; } .seg.full button { flex:1 1 auto; white-space:nowrap; padding:0 8px; } /* a longer label (Sob a narração) takes the room it needs, on one line */
.field { height:28px; border:1px solid transparent; background:var(--bg); border-radius:4px; padding:0 8px; display:inline-flex; align-items:center; gap:6px; min-width:0; }
.field input { border:none; background:none; outline:none; width:100%; min-width:0; }
.field .k { color:var(--faint); font-size:10.5px; }
select.field { padding:0 6px; color:var(--ink); }
.lbl { color:var(--dim); }
.switch { width:30px; height:17px; border-radius:9px; background:var(--line2); position:relative; cursor:pointer; border:none; flex-shrink:0; padding:0; }
.switch::after { content:""; position:absolute; top:2px; left:2px; width:13px; height:13px; border-radius:50%; background:var(--dim); transition:left .15s, background .15s; }
.switch.on { background:var(--accent); } .switch.on::after { left:15px; background:#fff; }
.badge { font-size:10.5px; border:1px solid var(--line2); color:var(--dim); padding:0 5px; border-radius:3px; white-space:nowrap; }
.badge.ok { color:var(--ok); border-color:rgba(52,211,153,.35); } .badge.warn { color:var(--warn); border-color:rgba(252,172,52,.4); }
.rv input[type=range] { -webkit-appearance:none; appearance:none; width:100%; min-width:40px; height:16px; margin:0; background:transparent; cursor:pointer; --p:0%; --trk:rgba(255,255,255,.13); }
.rv input[type=range]::-webkit-slider-runnable-track { height:4px; border-radius:2px; background:linear-gradient(to right, var(--accent) 0, var(--accent) var(--p), var(--trk) var(--p), var(--trk) 100%); }
.rv input[type=range]::-webkit-slider-thumb { -webkit-appearance:none; appearance:none; width:13px; height:13px; margin-top:-4.5px; border-radius:50%; border:none; background:#F2F4F7; box-shadow:0 1px 3px rgba(0,0,0,.55), 0 0 0 0 rgba(95,208,199,.28); transition:transform .12s, box-shadow .12s; }
.rv input[type=range]:hover::-webkit-slider-thumb { transform:scale(1.15); }
.rv input[type=range]:focus-visible::-webkit-slider-thumb, .rv input[type=range]:active::-webkit-slider-thumb { transform:scale(1.2); box-shadow:0 1px 3px rgba(0,0,0,.55), 0 0 0 4px rgba(95,208,199,.28); }
.rv input[type=range]::-moz-range-track { height:4px; border-radius:2px; background:var(--trk); border:none; }
.rv input[type=range]::-moz-range-progress { height:4px; border-radius:2px; background:var(--accent); }
.rv input[type=range]::-moz-range-thumb { width:13px; height:13px; border-radius:50%; border:none; background:#F2F4F7; box-shadow:0 1px 3px rgba(0,0,0,.55); transition:transform .12s, box-shadow .12s; }
.rv input[type=range]:hover::-moz-range-thumb { transform:scale(1.15); }
.rv input[type=range]:focus-visible::-moz-range-thumb, .rv input[type=range]:active::-moz-range-thumb { transform:scale(1.2); box-shadow:0 1px 3px rgba(0,0,0,.55), 0 0 0 4px rgba(95,208,199,.28); }
.rv input[type=range]:focus-visible { outline:none; }
.rv input[type=range]:disabled { cursor:default; opacity:.4; }
.rv input[type=range]:disabled::-webkit-slider-thumb { transform:none; box-shadow:0 1px 2px rgba(0,0,0,.4); }
.rv input[type=range]:disabled::-moz-range-thumb { transform:none; }
/* clip sound mode: a small "Mudo" button, then the three modes as the primary segmented control */
.amode { display:flex; gap:6px; align-items:stretch; width:100%; }
.amode .mute { width:30px; height:30px; flex-shrink:0; border:1px solid var(--line2); border-radius:4px; background:var(--raised); color:var(--dim); cursor:pointer; display:inline-flex; align-items:center; justify-content:center; padding:0; }
.amode .mute:hover:not(:disabled) { color:var(--ink); background:var(--hover); }
.amode .mute.on { background:rgba(248,113,113,.16); color:var(--bad); border-color:rgba(248,113,113,.4); }
.amode .seg { flex:1; min-width:0; }
.amode .seg button { flex:1 1 0; min-width:0; height:30px; padding:0 4px; display:inline-flex; align-items:center; justify-content:center; gap:3px; white-space:nowrap; font-size:11.5px; }
.amode .seg button:disabled, .amode .mute:disabled { opacity:.4; cursor:default; }
/* duck graph */
.dg { width:100%; } .dg svg { display:block; width:100%; height:auto; touch-action:none; user-select:none; }
.dg .pt-h { cursor:grab; outline:none; } .dg .pt-h:focus-visible .dot { stroke:#fff; stroke-width:2; }
.dg .rd { display:grid; grid-template-columns:repeat(5,1fr); gap:4px; margin-top:6px; }
.dg .rd label { display:flex; flex-direction:column; gap:2px; font-size:10px; color:var(--dim); min-width:0; }
.dg .rd input { width:100%; min-width:0; height:24px; box-sizing:border-box; border:1px solid transparent; background:var(--bg); color:var(--ink); border-radius:4px; padding:0 5px; font:inherit; font-size:11.5px; font-variant-numeric:tabular-nums; }
.dg .rd input:focus { border-color:var(--accent); outline:none; } .dg .rd input:disabled { opacity:.4; }
.rv-hint { color:var(--faint); font-size:11px; line-height:1.45; }
/* app bar */
.appbar { height:44px; display:flex; align-items:center; gap:8px; padding:0 10px; flex-shrink:0; position:relative; }
.mark { font-family:'Bebas Neue',sans-serif; font-size:22px; letter-spacing:.08em; color:var(--accentInk); display:flex; align-items:center; gap:6px; background:none; border:none; cursor:pointer; padding:0; }
.crumb { color:var(--dim); display:flex; align-items:center; gap:4px; min-width:0; overflow:hidden; }
.crumb button { background:none; border:none; color:var(--dim); cursor:pointer; padding:0; } .crumb button:hover { color:var(--ink); }
.crumb b { color:var(--ink); font-weight:700; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.saved { color:var(--faint); display:inline-flex; align-items:center; gap:4px; font-size:11px; white-space:nowrap; }
.modes { display:flex; border:1px solid var(--line); border-radius:4px; padding:2px; margin:0 auto; background:var(--bg); }
.modes button { border:none; background:none; height:26px; padding:0 14px; border-radius:3px; cursor:pointer; color:var(--dim); font-weight:600; display:inline-flex; align-items:center; gap:6px; }
.modes button.on { background:var(--raised); color:var(--ink); box-shadow:inset 0 -2px 0 var(--accent); }
.vermenu { position:absolute; top:40px; width:360px; z-index:30; padding:6px; box-shadow:0 12px 40px rgba(0,0,0,.55); }
.vrow { display:flex; align-items:center; gap:8px; padding:6px; border-radius:4px; cursor:pointer; }
.vrow:hover { background:var(--hover); } .vrow.view { background:var(--accentBg); }
.vrow .t { flex:1; min-width:0; } .vrow small { color:var(--faint); display:block; }
.vrow small .vb { font-weight:700; color:var(--accentInk); } .vrow small .vb.ok { color:var(--ok); }
.vrow { position:relative; } .vrow .rst { position:absolute; right:6px; top:50%; transform:translateY(-50%); opacity:0; transition:opacity .12s; background:var(--raised); } .vrow:hover .rst, .vrow .rst:focus-visible { opacity:1; }
.steps { display:flex; gap:2px; padding:0 6px 6px; flex-shrink:0; }
.step { flex:1; height:24px; display:flex; align-items:center; gap:6px; padding:0 8px; color:var(--dim); font-weight:600; font-size:11px; border-bottom:2px solid var(--line2); min-width:0; white-space:nowrap; overflow:hidden; }
.step .n { color:var(--faint); } .step .ok { color:var(--ok); margin-left:auto; }
.step.done { border-bottom-color:rgba(52,211,153,.5); } .step.cur { border-bottom-color:var(--accent); color:var(--ink); } .step.bad { border-bottom-color:var(--bad); color:var(--bad); }
.banner { margin:0 6px 6px; padding:6px 10px; background:var(--raised); border-radius:6px; display:flex; align-items:center; gap:8px; flex-shrink:0; }
/* workspace */
.work { position:relative; flex:1; display:grid; grid-template-columns:var(--plw) 1fr; grid-template-rows:1fr var(--tlh); gap:6px; padding:0 6px 6px; min-height:0; }
.player { grid-row:1 / span 2; }
.top { display:grid; grid-template-columns:1fr var(--insw, minmax(360px, 440px)); gap:6px; min-height:0; }
.review3 { display:grid; grid-template-columns:1fr 1fr 340px; gap:6px; min-height:0; }
.stage { flex:1; display:flex; align-items:center; justify-content:center; background:#000; position:relative; overflow:hidden; min-height:0; }
.transport { height:42px; display:flex; flex-wrap:nowrap; white-space:nowrap; align-items:center; gap:6px; padding:0 6px; flex-shrink:0; border-top:1px solid var(--line); container-type:inline-size; overflow:hidden; }
.transport .tc { color:var(--accentInk); font-size:11.5px; } .transport .td { color:var(--dim); font-size:11.5px; }
.transport .tc i, .transport .td i { font-style:normal; font-size:9.5px; opacity:.6; }
.asp-btn { gap:5px; padding:0 6px; width:auto; color:var(--dim); font-size:11.5px; }
.asp-ic { display:inline-block; height:13px; border:1.5px solid currentColor; border-radius:2px; box-sizing:border-box; flex-shrink:0; }
.asp-shield { position:fixed; inset:0; z-index:60; }
.asp-menu { position:fixed; z-index:61; transform:translate(-100%, calc(-100% - 6px)); min-width:200px; display:flex; flex-direction:column; padding:6px; gap:2px; background:var(--panel, #fff); border:1px solid var(--line); border-radius:8px; box-shadow:0 8px 24px rgba(0,0,0,.18); }
.asp-menu b { font-size:11px; color:var(--dim); font-weight:700; padding:4px 8px 6px; text-transform:none; }
.asp-menu button { display:flex; align-items:center; gap:10px; padding:7px 8px; border:0; background:none; border-radius:6px; font:inherit; font-size:13px; color:var(--ink, inherit); cursor:pointer; text-align:left; }
.asp-menu button:hover { background:var(--hover, rgba(0,0,0,.05)); }
.asp-menu button.on { color:var(--accentInk); font-weight:600; }
.asp-menu button .asp-ic { height:16px; }
.asp-menu button svg, .asp-menu button .material-symbols-rounded { margin-left:auto; }
.asp-menu small { font-size:11px; color:var(--dim); padding:6px 8px 2px; line-height:1.35; max-width:220px; white-space:normal; }
@container (max-width: 330px) { .transport .td { display:none; } }
.ovl { position:absolute; pointer-events:none; }
.tbox { position:absolute; pointer-events:auto; cursor:move; border:1px dashed transparent; border-radius:2px; touch-action:none; }
.tbox:hover { border-color:rgba(255,255,255,.7); box-shadow:0 0 0 1px rgba(0,0,0,.35); }
.tbox.sel { border:2px solid var(--accentInk); box-shadow:0 0 0 1px rgba(0,0,0,.6), inset 0 0 0 1px rgba(0,0,0,.35); }
.tbox.ro { cursor:pointer; }
.tbox .th { position:absolute; width:14px; height:14px; background:#fff; border:2px solid var(--accentInk); box-shadow:0 0 0 1px rgba(0,0,0,.6); border-radius:3px; touch-action:none; }
.tbox .th::before { content:""; position:absolute; inset:-8px; } /* the grab area is 30 px, the square 14 */
.tbox.sel .th { z-index:5; } /* the selected item's corners stay grabbable over an identical item on top of it */
.tbox .th.nw { left:-9px; top:-9px; cursor:nwse-resize; } .tbox .th.se { right:-9px; bottom:-9px; cursor:nwse-resize; }
.tbox .th.ne { right:-9px; top:-9px; cursor:nesw-resize; } .tbox .th.sw { left:-9px; bottom:-9px; cursor:nesw-resize; }
.tbox .tlabel { position:absolute; left:50%; top:-26px; transform:translateX(-50%); background:var(--accent); color:#fff; font-size:10.5px; font-weight:700; padding:1px 5px; border-radius:3px; white-space:nowrap; }
.tguide { position:absolute; pointer-events:none; background:#E46C14; }
.tguide.v { top:0; bottom:0; width:1px; } .tguide.h { left:0; right:0; height:1px; }
.facehit { position:absolute; border:1px dashed rgba(255,255,255,.7); border-radius:3px; cursor:pointer; pointer-events:auto; }
.facehit.on { border-color:var(--orange); border-style:solid; }
.facehit:hover { border-color:var(--accentInk); }
.facehit span { position:absolute; top:-19px; left:-1px; font-size:10px; background:var(--accent); color:#04121C; padding:1px 4px; border-radius:3px; white-space:nowrap; display:none; font-weight:700; }
.facehit:hover span { display:block; }
.safez { position:absolute; border:1px dashed rgba(252,172,52,.7); }
.safez span { position:absolute; left:4px; top:2px; font-size:10px; color:var(--amber); }
.drawlayer { position:absolute; inset:0; cursor:crosshair; pointer-events:auto; background:rgba(0,0,0,.15); }
.drawbox { position:absolute; border:2px solid var(--orange); background:rgba(228,108,20,.15); border-radius:3px; }
.toasts { position:absolute; left:calc(var(--plw) + 12px); right:6px; bottom:calc(var(--tlh) + 14px); display:flex; flex-direction:column; justify-content:flex-end; gap:4px; align-items:center; pointer-events:none; z-index:20; }
.toast { max-width:min(640px, 96%); }
.toast { background:var(--raised); border-radius:8px; padding:7px 12px; box-shadow:0 6px 18px rgba(0,0,0,.45); font-size:11.5px; text-align:center; display:flex; gap:6px; align-items:center; animation:dlgin .25s ease-out; }
.toast.ok .material-symbols-outlined { color:var(--ok); } .toast.bad { color:var(--warn); }
.load { position:absolute; inset:0; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:8px; color:var(--dim); text-align:center; padding:20px; z-index:4; }
.load .prog { width:60%; height:3px; background:var(--line2); border-radius:2px; overflow:hidden; } .load .prog i { display:block; height:100%; background:var(--accent); }
/* library */
.itabs { display:flex; gap:1px; padding:4px 4px 0; border-bottom:1px solid var(--line); flex-shrink:0; overflow-x:auto; scrollbar-width:none; }
.itabs::-webkit-scrollbar { display:none; }
.itabs button { border:none; background:none; cursor:pointer; color:var(--dim); display:flex; flex-direction:column; align-items:center; gap:3px; padding:5px 6px 6px; min-width:max-content; flex:1 0 auto; font-size:10.5px; font-weight:600; border-radius:4px 4px 0 0; box-shadow:inset 0 -2px 0 transparent; }
.itabs button .tl { white-space:nowrap; padding:0 1px; }
.itabs button:hover { color:var(--ink); background:var(--hover); } .itabs button.on { color:var(--accentInk); box-shadow:inset 0 -2px 0 var(--accent); }
.itabs .vsep { width:1px; background:var(--line2); margin:8px 4px; flex-shrink:0; }
.libwrap { flex:1; display:grid; grid-template-columns:172px 1fr; min-height:0; }
.sub { padding:6px; overflow:auto; border-right:1px solid var(--line); display:flex; flex-direction:column; gap:2px; }
.sub button { border:none; background:none; text-align:left; height:30px; padding:0 8px; border-radius:4px; cursor:pointer; color:var(--dim); font-weight:600; display:flex; align-items:center; gap:6px; flex-shrink:0; }
.sub button:hover { background:var(--hover); color:var(--ink); } .sub button.on { background:var(--accentBg); color:var(--accentInk); }
.sub button b { margin-left:auto; font-weight:500; color:var(--faint); flex-shrink:0; }
.sub button .sn { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.libmain { display:flex; flex-direction:column; min-height:0; min-width:0; flex:1; }
.libtool { display:flex; gap:6px; padding:8px; align-items:center; flex-shrink:0; }
.scroll { overflow:auto; flex:1; min-height:0; }
.grid { display:grid; grid-template-columns:repeat(auto-fill, minmax(112px, 1fr)); gap:10px; padding:4px 8px 10px; align-content:start; }
.tile { cursor:grab; min-width:0; }
.tile .im { aspect-ratio:16/10; border-radius:4px; background:center/cover var(--raised); position:relative; overflow:hidden; display:flex; align-items:center; justify-content:center; outline:1px solid var(--line); color:var(--dim); }
.tile:hover .im { outline-color:var(--accent); } .tile.cur .im { outline:2px solid var(--accent); }
.tile .tag { position:absolute; top:4px; left:4px; font-size:9.5px; background:rgba(9,12,18,.8); padding:1px 4px; border-radius:3px; color:var(--accentInk); }
.tile .dur { position:absolute; right:4px; top:4px; font-size:10px; background:rgba(9,12,18,.75); padding:1px 4px; border-radius:3px; color:var(--ink); }
.tile .add { position:absolute; right:4px; bottom:4px; width:22px; height:22px; border-radius:4px; background:var(--accent); color:#04121C; display:flex; opacity:0; align-items:center; justify-content:center; border:none; cursor:pointer; padding:0; }
.tile:hover .add, .tile:focus-within .add, .tile .add:focus-visible { opacity:1; }
.tile .nm { font-size:11px; line-height:1.3; color:var(--dim); margin-top:4px; overflow:hidden; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; word-break:break-word; }
.tile .fav { position:absolute; top:4px; left:4px; width:20px; height:20px; border-radius:4px; background:rgba(9,12,18,.8); color:var(--amber); display:flex; align-items:center; justify-content:center; }
.tile .fav .material-symbols-outlined { font-variation-settings:'FILL' 1; }
.row-list { padding:4px 8px; }
.li { display:flex; align-items:center; gap:10px; padding:7px 8px; border-radius:4px; cursor:pointer; }
.li:hover { background:var(--hover); } .li .t { flex:1; min-width:0; } .li small { color:var(--dim); display:block; }
.row-list.music .li { max-width:560px; } /* the "+" stays near the title on a wide panel */
.capa-cv { aspect-ratio:9/16; width:170px; align-self:flex-start; border-radius:4px; background:center/cover #000; flex-shrink:0; }
/* inspector */
.ins-sub { display:flex; padding:8px 10px 0; }
.ins-body { flex:1; overflow:auto; padding:4px 12px 12px; }
.ins-name { padding:10px 12px 4px; display:block; color:var(--ink); font-size:12.5px; font-weight:700; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.grp { padding:10px 0; border-bottom:1px solid var(--line); } .grp:last-child { border-bottom:none; }
.grp > h4 { margin:0 0 10px; font-size:12px; font-weight:700; display:flex; align-items:center; gap:6px; }
.grp > h4 .r { margin-left:auto; display:flex; gap:2px; align-items:center; } .grp > h4 .rv-ib { width:24px; height:24px; }
.pr { display:grid; grid-template-columns:92px 1fr; align-items:center; gap:8px; margin-bottom:9px; } .pr:last-child { margin-bottom:0; }
.pr .v { display:flex; align-items:center; gap:8px; min-width:0; } .pr .v .val { width:64px; flex-shrink:0; }
.aligns { display:flex; gap:1px; background:var(--bg); border-radius:4px; padding:2px; width:max-content; }
.aligns .rv-ib { width:30px; height:26px; }
.chips { display:grid; gap:6px; }
.chip { height:54px; border:1px solid var(--line2); background:var(--raised); border-radius:4px; cursor:pointer; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:3px; color:var(--dim); font-weight:600; font-size:11px; padding:0 4px; text-align:center; }
.chip.on { border-color:var(--accent); color:var(--accentInk); background:var(--accentBg); }
.face { display:grid; grid-template-columns:32px 1fr auto; gap:8px; align-items:center; padding:5px 4px; border-radius:4px; cursor:pointer; }
.face:hover { background:var(--hover); } .face small { color:var(--faint); display:block; }
.face .fi { width:32px; height:32px; border-radius:4px; background:var(--raised); display:flex; align-items:center; justify-content:center; color:var(--dim); }
.face .fi.on { color:var(--orange); }
.swatch { width:26px; height:26px; border-radius:4px; cursor:pointer; border:1px solid var(--line2); padding:0; }
.swatch.on { border:2px solid var(--accent); }
.empty { color:var(--faint); text-align:center; padding:40px 20px; }
.pt { margin-bottom:10px; } .pt:last-of-type { margin-bottom:6px; } .pt-h { display:flex; align-items:center; justify-content:space-between; min-height:22px; color:var(--dim); font-size:12px; }
.ta { width:100%; background:var(--bg); border:none; border-radius:4px; padding:6px 8px; outline:none; resize:none; line-height:1.45; color:var(--ink); user-select:text; }
/* Revisar */
.mid { flex:1; display:flex; flex-direction:column; justify-content:center; padding:0 18px; gap:4px; min-height:0; overflow:auto; }
.mid.top0 { justify-content:flex-start; padding-top:10px; }
.tp { font-size:13px; line-height:1.5; color:var(--faint); padding:8px 10px; border-radius:6px; transition:color .3s, font-size .3s, background .3s; cursor:pointer; flex-shrink:0; }
.tp.now { color:#F2F4F7; font-size:16px; background:var(--accentBg); }
.tp .ts { display:block; font-size:10.5px; color:var(--accent); font-variant-numeric:tabular-nums; user-select:none; }
.tp:hover:not(.now) { color:var(--dim); } .tp.editing { background:var(--raised); cursor:text; }
.tp textarea { width:100%; border:none; background:transparent; color:#fff; font-size:15px; line-height:1.5; resize:none; outline:none; padding:0; overflow:hidden; }
.tp .eh, .nt .eh { font-size:10.5px; color:var(--faint); margin-top:4px; }
.tp.live { color:#E3E7EE; } .tp.live .ts { color:var(--tealL); } .livechip { display:inline-flex; align-items:center; gap:6px; color:var(--tealL); }
.dotlive { width:7px; height:7px; border-radius:50%; background:var(--tealL); animation:livepulse 1.4s ease-in-out infinite; }
@keyframes livepulse { 50% { opacity:.3; } } @media (prefers-reduced-motion: reduce) { .dotlive { animation:none; } }
.tp.edited .ts::after { content:" · alteração sugerida"; color:var(--amber); }
del.rm { color:#F87171; text-decoration:line-through; text-decoration-thickness:1.5px; background:rgba(248,113,113,.10); border-radius:2px; }
ins.ad { color:#4ADE80; text-decoration:underline; text-underline-offset:2px; background:rgba(74,222,128,.10); border-radius:2px; }
.stack { display:flex; flex-direction:column; gap:6px; width:100%; max-width:380px; margin:0 auto; }
.nt { background:var(--raised); border-radius:10px; padding:9px 11px; font-size:12.5px; line-height:1.45; cursor:pointer; position:relative; user-select:text; }
.nt.fresh { animation:ntup .45s cubic-bezier(.2,.8,.2,1); }
.nt:hover { background:var(--hover); } .nt .w { font-size:10.5px; font-weight:700; margin-bottom:2px; font-variant-numeric:tabular-nums; }
.nt .bx { position:absolute; right:4px; top:4px; display:flex; opacity:0; background:var(--hover); border-radius:6px; } .nt:hover .bx { opacity:1; }
.nt .bx .rv-ib { width:24px; height:24px; }
.nt.editing { background:var(--hover); cursor:default; }
.nt textarea { width:100%; border:none; background:transparent; color:#fff; font-size:13px; line-height:1.45; resize:none; outline:none; padding:0; overflow:hidden; }
@keyframes ntup { from { opacity:0; transform:translateY(56px) scale(.96); } to { opacity:1; transform:none; } }
.cbox { background:var(--raised); border-radius:12px 12px 0 0; overflow:hidden; max-height:0; padding:0 12px; transition:max-height .35s cubic-bezier(.2,.8,.2,1), padding .35s; }
.cbox.open { max-height:180px; padding:12px; }
.cbox textarea { width:100%; border:none; background:transparent; resize:none; height:56px; font-size:13.5px; color:var(--ink); outline:none; padding:0; user-select:text; }
.cbox textarea::placeholder { color:var(--faint); }
.scope { display:flex; gap:4px; margin-top:6px; }
.scope button { flex:1; border:none; border-radius:6px; background:var(--bg); color:var(--dim); font-size:11px; font-weight:600; padding:6px 0; cursor:pointer; }
.scope button.on.m { background:rgba(228,108,20,.2); color:#F59A55; } .scope button.on.t { background:rgba(63,193,201,.16); color:var(--tealL); } .scope button.on.v { background:rgba(252,172,52,.16); color:var(--amber); }
.cbtn { border:none; background:var(--orange); color:#fff; font-weight:700; font-size:13.5px; height:44px; border-radius:12px; cursor:pointer; display:flex; align-items:center; justify-content:center; gap:8px; width:100%; transition:border-radius .35s, background .2s; }
.cbtn:hover { background:#F07A22; } .cbtn.joined { border-radius:0 0 12px 12px; } .cbtn .t { font-weight:500; opacity:.85; font-variant-numeric:tabular-nums; }
.gen3 { border:1px solid rgba(252,172,52,.35); background:rgba(252,172,52,.08); color:var(--amber); font-weight:700; font-size:13.5px; cursor:pointer; margin:8px auto 14px; height:40px; width:calc(100% - 36px); max-width:380px; border-radius:10px; display:flex; align-items:center; justify-content:center; gap:8px; flex-shrink:0; }
.gen3:hover { background:rgba(252,172,52,.14); }
.gen3.busy { cursor:default; color:var(--dim); border-color:var(--line2); background:var(--raised); }
.spin { width:15px; height:15px; border-radius:50%; border:2px solid var(--line2); border-top-color:var(--amber); animation:spin .8s linear infinite; flex-shrink:0; display:inline-block; }
@keyframes spin { to { transform:rotate(360deg); } }
.veil { position:fixed; inset:0; background:rgba(5,7,10,.62); z-index:90; display:flex; align-items:center; justify-content:center; animation:fadein .18s ease-out; }
.dlg { width:420px; background:var(--panel); border-radius:12px; padding:18px; display:grid; gap:12px; animation:dlgin .22s cubic-bezier(.2,.8,.2,1); }
.dlg h3 { margin:0; font-size:15px; } .dlg ul { margin:0; padding:0 0 0 18px; color:var(--dim); max-height:160px; overflow:auto; line-height:1.5; user-select:text; }
.dlg .acts2 { display:flex; justify-content:flex-end; gap:8px; } .dlg .rv-btn { height:34px; padding:0 14px; }
@keyframes fadein { from { opacity:0; } } @keyframes dlgin { from { opacity:0; transform:translateY(8px) scale(.98); } }
.lpop { position:fixed; z-index:85; width:340px; background:var(--panel); border-radius:12px; padding:14px; box-shadow:0 12px 40px rgba(0,0,0,.55); transform-origin:top right; animation:popin .32s cubic-bezier(.2,.8,.2,1); }
.lpop::before { content:""; position:absolute; top:-6px; right:14px; width:12px; height:12px; background:var(--panel); transform:rotate(45deg); border-radius:2px; }
@keyframes popin { from { opacity:0; transform:scale(.6) translate(10px, -14px); } }
.lpop h4 { margin:0 0 4px; font-size:13.5px; display:flex; align-items:center; gap:6px; }
.li2 { display:grid; grid-template-columns:18px 1fr; gap:8px; padding:8px 0; border-top:1px solid var(--line2); font-size:12.5px; line-height:1.4; }
.li2 small { display:block; color:var(--faint); margin-top:2px; }
.prog3 { display:inline-flex; gap:3px; margin-left:4px; vertical-align:1px; } .prog3 i { width:7px; height:7px; border-radius:50%; background:var(--line2); } .prog3 i.on { background:var(--accent); }
.ping { color:var(--amber) !important; }
.drawer { position:fixed; top:44px; right:6px; width:380px; bottom:6px; z-index:40; box-shadow:0 12px 40px rgba(0,0,0,.55); }
.pref { padding:10px; border-bottom:1px solid var(--line); display:grid; grid-template-columns:1fr auto; gap:4px 10px; }
.pref small { color:var(--faint); grid-column:1; } .pref .ctx { display:flex; gap:4px; flex-wrap:wrap; grid-column:1; }
.ig { background:#000; color:#F5F5F5; font:400 14px/18px -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif; overflow:auto; flex:1; }
.ig b { font-weight:600; }
.ig .media { position:relative; height:64px; width:100%; background:center bottom/cover #111; }
.ig .media .mu { position:absolute; right:10px; bottom:10px; width:28px; height:28px; border-radius:50%; background:rgba(38,38,38,.85); display:flex; align-items:center; justify-content:center; }
.ig .acts { display:flex; align-items:center; gap:16px; padding:10px 12px 6px; }
.ig .acts .material-symbols-outlined { color:#F5F5F5; }
.ig .send { transform:rotate(-25deg) translateY(-2px); }
.ig .body { padding:0 12px 12px; }
.ig .txt { white-space:pre-wrap; outline:none; border-radius:4px; word-break:break-word; user-select:text; cursor:text; }
.ig .txt:focus { box-shadow:0 0 0 1px #363636; }
.ig .tag { color:#E0F1FF; } .ig .more { color:#A8A8A8; cursor:pointer; } .ig .grey { color:#A8A8A8; margin-top:6px; } .ig .date { color:#A8A8A8; font-size:12px; margin-top:6px; }
.qc { display:flex; align-items:center; gap:8px; padding:6px 10px; } .qc.click { cursor:pointer; } .qc.click:hover { background:var(--hover); }
.qc .material-symbols-outlined { color:var(--ok); } .qc.warn .material-symbols-outlined { color:var(--warn); }
.qc small { color:var(--faint); margin-left:auto; text-align:right; }
/* timeline */
.tlbar { height:40px; display:flex; align-items:center; gap:1px; padding:0 6px; border-bottom:1px solid var(--line); flex-shrink:0; }
.tlbody { flex:1; display:grid; grid-template-columns:184px 1fr; min-height:0; overflow:hidden; }
.heads { border-right:1px solid var(--line); overflow:hidden; }
.ruler { height:22px; border-bottom:1px solid var(--line); position:relative; color:var(--faint); font-size:10px; cursor:ew-resize; }
.ruler span { position:absolute; top:5px; transform:translateX(-50%); pointer-events:none; }
.rv[data-mode=review] .ruler span { display:none; }
.thead { height:36px; display:flex; align-items:center; padding:0 4px 0 10px; border-bottom:1px solid var(--line); position:relative; }
.thead-rs { position:absolute; left:0; right:0; bottom:-3px; height:7px; cursor:ns-resize; z-index:2; }
.thead-rs:hover, .thead-rs:active { background:linear-gradient(transparent 2px, var(--accent) 2px, var(--accent) 4px, transparent 4px); }
.thead.main { height:54px; }
.thead .nm { flex:1; display:flex; align-items:center; gap:7px; color:var(--dim); font-weight:600; white-space:nowrap; min-width:0; overflow:hidden; }
.thead .rv-ib { width:24px; height:24px; color:var(--faint); } .thead .gap { width:24px; flex-shrink:0; }
.thead .rv-ib:hover { color:var(--ink); } .thead .rv-ib.on { color:var(--orange); background:none; }
.thead.locked .nm { opacity:.5; }
.cover { width:42px; height:44px; border-radius:4px; background:center/cover var(--raised); cursor:pointer; position:relative; flex-shrink:0; margin-right:6px; border:none; padding:0; outline:1px solid var(--line2); }
.cover span { position:absolute; left:0; right:0; bottom:0; font-size:9.5px; text-align:center; background:rgba(9,12,18,.8); padding:1px 0; font-weight:700; color:var(--ink); }
.cover:hover { outline-color:var(--accent); }
.scroller { overflow-x:auto; overflow-y:hidden; position:relative; }
.lanes { position:relative; min-height:100%; }
.lane { height:36px; border-bottom:1px solid var(--line); position:relative; }
.lane.main { height:54px; } .lane.locked { background:rgba(255,255,255,.018); } .lane.hidden .clip { opacity:.3; }
.clip { position:absolute; top:4px; bottom:4px; border-radius:4px; padding:0 7px; display:flex; align-items:center; gap:5px; overflow:hidden; white-space:nowrap; font-size:11px; font-weight:600; cursor:pointer; color:#fff; }
.clip.sel { outline:2px solid #fff; outline-offset:-1px; z-index:2; } .clip.drop { outline:2px solid var(--accent); }
.clip .lab { position:relative; z-index:1; text-shadow:0 1px 2px rgba(0,0,0,.6); overflow:hidden; text-overflow:ellipsis; }
.c-cap { background:var(--cap); } .c-txt { background:#5A4A9A; } .c-gfx { background:var(--gfx); } .c-el { background:#8A5A24; } .c-col { background:var(--col); }
.c-vid { background:var(--vid) 0 16px / auto calc(100% - 16px) repeat-x; padding:0; flex-direction:column; align-items:stretch; gap:0; }
.c-vid .vl { font-size:10.5px; padding:2px 6px; background:rgba(9,12,18,.7); display:flex; gap:4px; align-items:center; overflow:hidden; text-overflow:ellipsis; }
.c-vo { background:var(--vo); } .c-mus { background:var(--mus); }
.cut { position:absolute; top:0; bottom:0; width:12px; margin-left:-6px; z-index:3; cursor:ew-resize; }
.cut:hover::after, .cut.over::after { content:''; position:absolute; left:5px; top:3px; bottom:3px; width:2px; border-radius:1px; background:#fff; }
.cut.over::after { background:var(--accent); width:4px; left:4px; }
.trans { position:absolute; top:18px; width:18px; height:18px; margin-left:-9px; background:var(--raised); border-radius:4px; z-index:4; display:flex; align-items:center; justify-content:center; cursor:pointer; color:var(--accentInk); }
.trans.sel { outline:2px solid #fff; }
.cen { position:absolute; bottom:2px; height:4px; background:var(--orange); border-radius:2px; z-index:3; pointer-events:none; }
.nmark { position:absolute; top:6px; bottom:6px; width:22px; margin-left:-11px; border-radius:4px; background:var(--orange); color:#fff; display:flex; align-items:center; justify-content:center; cursor:pointer; z-index:2; }
.nmark.span { margin-left:0; background:rgba(63,193,201,.25); color:var(--tealL); }
.nmark.script { background:rgba(252,172,52,.25); color:var(--amber); margin-left:0; }
.nmark:hover { outline:2px solid #fff; }
.playhead { position:absolute; top:0; bottom:0; width:2px; margin-left:-1px; background:#fff; z-index:5; pointer-events:none; }
.playhead::before { content:""; position:absolute; top:0; left:-5px; border:6px solid transparent; border-top-color:#fff; }
/* script editor (library Roteiro) */
.rv-scroll { flex:1; overflow:auto; padding:6px 8px 8px; }
.rv-foot { border-top:1px solid var(--line); padding:6px 8px; display:flex; flex-wrap:wrap; gap:6px; justify-content:flex-end; align-items:center; flex-shrink:0; }
.rv-sub { display:flex; margin:6px 8px 0; flex-shrink:0; }
.rv-sub button { flex:1; border:none; background:var(--raised); height:26px; cursor:pointer; color:var(--dim); font-weight:600; }
.rv-sub button:first-child { border-radius:4px 0 0 4px; } .rv-sub button:last-child { border-radius:0 4px 4px 0; }
.rv-sub button.on { background:var(--accentBg); color:var(--accentInk); }
.rv-line { display:grid; grid-template-columns:18px 1fr auto; column-gap:8px; row-gap:1px; padding:6px; border-radius:4px; border:1px solid transparent; cursor:pointer; }
.rv-line:hover { background:var(--hover); } .rv-line.cur { border-color:var(--accent); background:var(--accentBg); }
.rv-line .i { color:var(--faint); text-align:center; } .rv-line .d { color:var(--accentInk); font-size:11px; }
.rv-line .meta { grid-column:2 / 4; color:var(--faint); font-size:10.5px; display:flex; align-items:center; gap:4px; }
.ed-tx { outline:none; line-height:1.4; border-radius:3px; cursor:text; min-width:0; font-weight:600; user-select:text; }
.ed-tx[contenteditable=true]:focus { background:var(--bg); box-shadow:0 0 0 1px var(--accent); }
.ed-tx[data-ph]:empty::before { content:attr(data-ph); color:var(--faint); }
.ed-tag { font-size:9.5px; font-weight:700; text-transform:uppercase; letter-spacing:.03em; border:1px solid var(--line2); border-radius:3px; padding:0 4px; margin-right:5px; color:var(--dim); flex-shrink:0; }
.ed-tag.nova, .ed-drow.new .ed-tag { color:var(--ok); border-color:rgba(52,211,153,.4); }
.ed-tag.editada, .ed-drow.edit .ed-tag { color:var(--accentInk); border-color:rgba(95,208,199,.4); }
.ed-drow.del .ed-tag { color:var(--warn); }
.ed-warn { grid-column:2 / 4; color:var(--warn); font-size:10.5px; display:flex; gap:3px; align-items:center; }
.ed-box { width:100%; min-height:180px; field-sizing:content; resize:vertical; background:var(--bg); border:none; border-radius:4px; padding:8px; line-height:1.6; font-size:12.5px; color:var(--ink); outline:none; user-select:text; }
.ed-dsum { color:var(--faint); font-size:11px; margin:2px 0 4px; } .ed-dsum.on { color:var(--ink); }
.ed-drow { display:flex; gap:6px; align-items:baseline; padding:3px 0; font-size:11.5px; color:var(--dim); }
.ed-drow.del span:last-child { text-decoration:line-through; color:var(--faint); }
.ed-pick { position:fixed; z-index:40; width:320px; max-height:70vh; overflow:auto; background:var(--panel); border-radius:8px; box-shadow:0 12px 32px rgba(0,0,0,.55); padding:8px; }
.ed-pick .rh { display:flex; align-items:center; gap:6px; margin-bottom:6px; } .ed-pick .rh span { color:var(--faint); font-size:10.5px; } .ed-pick .rh .rv-ib { margin-left:auto; }
.ed-group { color:var(--dim); font-size:11px; font-weight:600; margin:4px 0; }
.ed-swap { display:grid; grid-template-columns:repeat(5, 1fr); gap:5px; margin-bottom:6px; }
.ed-swap button { border:none; outline:1px solid var(--line2); border-radius:4px; padding:0; background:#000 center/cover; aspect-ratio:9/14; cursor:pointer; position:relative; overflow:hidden; }
.ed-swap button:hover { outline-color:var(--accent); } .ed-swap button.on { outline:2px solid var(--accent); }
.ed-swap button span { position:absolute; left:0; right:0; bottom:0; background:rgba(9,12,18,.8); font-size:9px; padding:1px 3px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; text-align:left; color:var(--ink); }
.ed-swap button i { position:absolute; left:2px; top:2px; font-style:normal; font-size:9px; color:var(--ok); background:rgba(9,12,18,.8); padding:0 3px; border-radius:3px; }
.rv-pop { position:absolute; right:8px; top:42px; width:330px; background:var(--panel); border-radius:10px; box-shadow:0 12px 32px rgba(0,0,0,.55); z-index:35; padding:12px; }
.rv-pop .row { display:flex; gap:6px; align-items:flex-start; padding:3px 0; } .rv-pop .row small { display:block; color:var(--faint); font-size:10.5px; }
.rv-pop .prog { height:4px; background:var(--line2); border-radius:2px; margin:8px 0 4px; overflow:hidden; } .rv-pop .prog i { display:block; height:100%; background:var(--accent); }
/* timeline v2 (canvas) */
.tlcv { position:relative; min-width:0; height:100%; overflow:hidden; user-select:none; }
.tlcv canvas { display:block; touch-action:none; }
.tlph { position:absolute; top:0; bottom:0; left:-1px; width:2px; background:#fff; pointer-events:none; z-index:2; will-change:transform; box-shadow:0 0 0 1px rgba(0,0,0,.35); }
.tlph i { position:absolute; top:0; left:-5px; border:6px solid transparent; border-top-color:#fff; }
.tltip { position:absolute; top:1px; left:0; display:none; background:#0B0F15; color:var(--ink); font-size:11px; font-weight:700; padding:3px 7px; border-radius:4px; pointer-events:none; z-index:3; white-space:nowrap; box-shadow:0 2px 8px rgba(0,0,0,.5); }
.tlsb { position:absolute; left:0; right:0; bottom:0; height:6px; z-index:2; }
.tlsb div { position:absolute; top:1px; height:4px; border-radius:2px; background:rgba(255,255,255,.18); cursor:grab; }
.tlsb div:hover { background:rgba(255,255,255,.32); }
.tlkeys { margin-right:6px; white-space:nowrap; }
.tlout { display:inline-flex; align-items:center; gap:4px; margin-right:8px; padding:2px 8px; border-radius:6px; font-size:11.5px; color:var(--warn); border:1px solid rgba(252,172,52,.4); white-space:nowrap; cursor:help; }
@media (max-width: 1400px) { .tlkeys { display:none; } }
.tile .im canvas.scrub { position:absolute; inset:0; width:100%; height:100%; opacity:0; }
/* resizable panels */
.split { position:absolute; z-index:6; }
.split.v { width:6px; cursor:col-resize; } .split.h { height:6px; cursor:row-resize; }
.split::after { content:""; position:absolute; background:transparent; border-radius:2px; transition:background .12s; }
.split.v::after { left:2px; width:2px; top:30%; bottom:30%; } .split.h::after { top:2px; height:2px; left:35%; right:35%; }
.split:hover::after, .split.on::after { background:var(--accent); }
.split.v:hover::after, .split.v.on::after { top:0; bottom:0; } .split.h:hover::after, .split.h.on::after { left:0; right:0; }
.tlph i { pointer-events:auto; cursor:ew-resize; }
.tlph i::after { content:""; position:absolute; left:-9px; top:-6px; width:18px; height:20px; }
/* track rows scroll under a fixed ruler (Timeline st.sy): heads follow by transform, a thin vertical bar when they overflow */
.heads { position:relative; }
.heads > .ruler { position:relative; z-index:1; background:var(--panel); }
.hrows { will-change:transform; }
.tlvsb { position:absolute; right:0; bottom:6px; width:7px; z-index:2; }
.tlvsb div { position:absolute; left:1px; width:5px; border-radius:3px; background:rgba(255,255,255,.18); cursor:grab; }
.tlvsb div:hover { background:rgba(255,255,255,.32); }
/* face mode note over the Prévia (ReviewEditor) */
.facebar { position:absolute; left:8px; right:8px; bottom:8px; z-index:21; display:flex; align-items:center; gap:8px; padding:5px 6px 5px 10px; border-radius:6px; background:rgba(9,12,18,.86); color:var(--ink); font-size:11.5px; pointer-events:auto; }
.facebar span { flex:1; min-width:0; line-height:1.3; }
.rv-pop .okrow { align-items:center; color:var(--dim); } .rv-pop .okrow > div { flex:1; }
/* @css-timeline */
.tbg { position:absolute; inset:0; pointer-events:auto; }
.tbox.vid:not(.sel):hover { border-color:transparent; }
.tbox .th.rot { left:50%; margin-left:-7px; bottom:-36px; border-radius:50%; cursor:grab; }
.tbox .th.rot.in { bottom:14px; }
.tbox .th.rot:active { cursor:grabbing; }
.tedit { position:absolute; z-index:5; margin:0; padding:2px 6px; border:0; outline:2px solid var(--accentInk); background:rgba(14,14,14,.85); resize:none; overflow:hidden; white-space:pre; cursor:text; pointer-events:auto; }
.tedit::selection { background:rgba(95,208,199,.4); color:inherit; }
.tehint { position:absolute; z-index:5; white-space:nowrap; font-size:10.5px; line-height:1.4; color:#fff; background:rgba(14,14,14,.85); padding:2px 7px; border-radius:3px; pointer-events:none; }
/* the two preview toggles: on = teal glyph on a tinted square, off = a dim glyph and nothing else */
.player .phead .rv-ib { color:var(--faint); }
.player .phead .rv-ib:hover { color:var(--ink); }
.player .phead .rv-ib.on { background:var(--accentBg); color:var(--accentInk); }
/* @css-player */
.lib-root { flex:1; display:flex; flex-direction:column; min-height:0; min-width:0; }
.lib-root.dropping { outline:2px dashed var(--accent); outline-offset:-3px; background:var(--accentBg); }
.swatch-pick { width:26px; height:26px; padding:0; border:1px solid var(--line2); border-radius:4px; background:none; cursor:pointer; }
.reel-sum { padding:14px 14px 10px; display:flex; flex-direction:column; gap:10px; }
.reel-sum h4 { margin:0; font-size:12.5px; }
.reel-sum dl { display:grid; grid-template-columns:auto 1fr; gap:6px 14px; margin:0; }
.reel-sum dt { color:var(--faint); } .reel-sum dd { margin:0; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.reel-links { display:flex; gap:14px; }
.reel-links button { border:none; background:none; padding:0; color:var(--accentInk); cursor:pointer; font:inherit; text-decoration:underline; text-underline-offset:3px; }
/* the reset button appears after the first edit: its row is always as tall, so the panel does not jump */
.grp > h4 { min-height:24px; }
.rv-btn.main { background:var(--accentBg); color:var(--accentInk); } .rv-btn.main:hover { background:rgba(44,156,148,.28); }
.capa-wrap { display:flex; gap:18px; padding:14px 12px; max-width:560px; margin:0 auto; }
.capa-act { display:grid; grid-template-columns:1fr 1fr; gap:6px; }
.capa-act .rv-btn { height:auto; min-height:32px; padding:6px 8px; white-space:normal; text-align:center; justify-content:center; line-height:1.25; }
.capa-wrap .seg { width:100%; } .capa-wrap .seg button { flex:1; }
/* an off switch reads as off: a visible track and a lighter knob */
.switch { background:#2A3140; } .switch::after { background:#9AA3B2; }
/* @css-panels */
.ctxm { position:fixed; z-index:95; min-width:210px; max-height:calc(100dvh - 12px); overflow-y:auto; padding:4px; background:var(--panel); border-radius:8px; box-shadow:0 12px 40px rgba(0,0,0,.55); outline:none; font-size:12px; }
.ctxm .mi { height:28px; display:flex; align-items:center; gap:8px; padding:0 8px; border-radius:4px; cursor:pointer; white-space:nowrap; }
.ctxm .mi .material-symbols-outlined { color:var(--dim); }
.ctxm .mi.act { background:var(--hover); }
.ctxm .mi.bad, .ctxm .mi.bad .material-symbols-outlined { color:var(--bad); }
.ctxm .mi.off { opacity:.4; cursor:default; }
.ctxm .mi .h { margin-left:auto; padding-left:20px; color:var(--faint); font-size:11px; }
.ctxm .ms { height:1px; background:var(--line2); margin:4px 2px; }
.shk { position:fixed; z-index:85; width:340px; max-height:min(560px, calc(100dvh - 70px)); display:flex; flex-direction:column; background:var(--panel); border-radius:10px; padding:12px 6px 6px 14px; box-shadow:0 12px 40px rgba(0,0,0,.55); }
.shk h4 { margin:0 0 6px; font-size:13.5px; }
.shk-sc { overflow-y:auto; padding-right:8px; }
.shk h5 { margin:10px 0 3px; font-size:11px; font-weight:700; color:var(--dim); text-transform:none; }
.shk .r { display:flex; align-items:center; justify-content:space-between; gap:12px; min-height:24px; color:var(--dim); }
.shk kbd { font:600 11px/1 'Montserrat','Segoe UI',system-ui,sans-serif; color:var(--ink); background:var(--raised); border-radius:4px; padding:4px 6px; white-space:nowrap; }
.homebtn { display:flex; align-items:center; gap:2px; height:30px; padding:0 10px 0 6px; border:none; border-radius:6px; background:var(--orange); color:#fff; cursor:pointer; transition:transform .15s ease, background .15s ease, box-shadow .15s ease; }
.homebtn .hb-arrow { display:flex; transition:transform .15s ease; }
.homebtn:hover { background:#F07A22; transform:translateY(-1px); box-shadow:0 3px 8px rgba(228,108,20,.35); } .homebtn:hover .hb-arrow { transform:translateX(-3px); }
.homebtn:active { transform:translateY(0) scale(.94); box-shadow:none; }
.homebtn:focus-visible { outline:2px solid var(--tealL); outline-offset:2px; }
@media (prefers-reduced-motion: reduce) { .homebtn, .homebtn .hb-arrow { transition:none; } .homebtn:hover, .homebtn:active { transform:none; } .homebtn:hover .hb-arrow { transform:none; } }
/* @css-menu */
/* advanced capa editor (CapaEditor.tsx) */
.cpe { display:grid; grid-template-columns:1fr var(--insw, minmax(380px, 460px)); gap:6px; min-height:0; }
.cpe-view, .cpe-side { background:var(--panel); border-radius:8px; min-height:0; min-width:0; display:flex; flex-direction:column; overflow:hidden; }
.cpe-bar { min-height:34px; display:flex; align-items:center; flex-wrap:wrap; gap:4px; padding:3px 8px; border-bottom:1px solid var(--line); flex-shrink:0; }
.cpe-bar b { margin-right:8px; white-space:nowrap; }
.cpe-stage { flex:1; min-height:0; display:flex; align-items:center; justify-content:center; padding:8px; }
.cpe-cv { position:relative; height:100%; aspect-ratio:9/16; max-width:100%; background:#000; border-radius:4px; overflow:hidden; user-select:none; }
.cpe-cv img, .cpe-cv canvas { position:absolute; inset:0; width:100%; height:100%; display:block; }
.cpe-safe { position:absolute; border:1px dashed rgba(255,255,255,.28); pointer-events:none; }
.cpe-guide { position:absolute; left:50%; top:0; bottom:0; width:1px; background:var(--orange); pointer-events:none; }
.cpe-sel { position:absolute; border:1.5px solid var(--accentInk); box-shadow:0 0 0 1px rgba(0,0,0,.5); pointer-events:none; }
.cpe-hit { position:absolute; inset:0; cursor:default; touch-action:none; } .cpe-hit.pan { cursor:grab; }
.cpe-wait { position:absolute; inset:0; display:flex; align-items:center; justify-content:center; background:rgba(0,0,0,.35); pointer-events:none; }
.cpe-foot { padding:4px 10px 8px; text-align:center; flex-shrink:0; }
.cpe-bar .saved.unsaved { color:var(--amber); } .udot { width:7px; height:7px; border-radius:50%; background:var(--orange); display:inline-block; }
.cpe-ask { display:flex; align-items:center; gap:6px; padding:6px 10px; border-bottom:1px solid var(--line); background:var(--accentBg); flex-shrink:0; }
.cpe-edge { position:absolute; left:0; right:0; height:0; border-top:2px dashed var(--orange); pointer-events:none; }
.cpe-edge i { position:absolute; left:50%; top:-8px; width:34px; height:14px; margin-left:-17px; border-radius:4px; background:var(--orange); }
.itabs2 { display:flex; align-items:flex-end; border-bottom:1px solid var(--line); flex-shrink:0; padding:4px 4px 0; }
.itabs2 button:not(.rv-btn) { border:none; background:none; cursor:pointer; color:var(--dim); font-weight:600; padding:8px 10px; box-shadow:inset 0 -2px 0 transparent; }
.itabs2 button:not(.rv-btn):hover { color:var(--ink); } .itabs2 button.on { color:var(--accentInk); box-shadow:inset 0 -2px 0 var(--accent); }
.cpe-ctl { padding:12px; } .cpe-ctl .pr { grid-template-columns:96px 1fr; }
.cpe-ctl .ta { min-height:60px; } .cpe-ctl select.field { height:28px; }
.cpe-acts { display:grid; grid-template-columns:1fr 1fr; gap:6px; margin-top:6px; }
.cpe-acts .rv-btn { height:auto; min-height:30px; padding:6px 8px; white-space:normal; justify-content:center; text-align:center; }
.cpe-acts .rv-btn.wide { grid-column:1 / -1; background:var(--accentBg); color:var(--accentInk); }
@keyframes rvsk { 0% { opacity:.5 } 50% { opacity:1 } 100% { opacity:.5 } }
.rv-sk { background:var(--raised); animation:rvsk 1.3s ease-in-out infinite; border-radius:4px; }
.rv-skcol { flex:1; display:flex; flex-direction:column; gap:10px; padding:12px; }
@media (prefers-reduced-motion: reduce) { .rv-sk, .spin, .nt.fresh, .lpop, .dlg { animation:none; } }
`;
