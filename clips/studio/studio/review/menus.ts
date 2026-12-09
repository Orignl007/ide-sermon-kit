/** The right-click menus (CapCut parity): menuFor(hit, ctx) -> the rows ContextMenu draws. Built only from existing
 *  EditOps and go() routes; nothing here has its own logic beyond picking what to offer and when to disable it. */
import { gapOp } from "./magnet";
import type { EditOp, PlayerManifest } from "../api";
import { clipTrack, type Clip } from "./clipboard";
import type { Sel } from "./controls";
import type { MenuEntry, MenuItem } from "./ContextMenu";
import { blockCommand, colRemoveOps, selMus, sfxOf, voSel } from "./Timeline";
import { dropLength, voParts, wmSeg } from "./tlcore";
import { defaultText, MIN_SHOT, type MenuHit } from "./util";

export type MenuCtx = {
  man: PlayerManifest; t: number; sel: Sel; multi: number[];
  /** null = editable; else why nothing can change now (a read-only version). */
  ro: string | null;
  clip: Clip;
  /** The sound mode a clip had before "Silenciar", keyed "<k>:<src>" (set_audio mute drops it). */
  prevAudio: Record<string, string>;
  go: (where: string) => void; edit: (ops: EditOp[]) => void; setSel: (s: Sel) => void;
  replace: (k: number) => void;
  faces: boolean; showFaces: boolean; safe: boolean; toggleFaces: () => void; toggleSafe: () => void; fullscreen: () => void;
};


export function menuFor(hit: MenuHit, c: MenuCtx): MenuItem[] {
  const { man, t } = c;
  const body = man.body ?? man.duration;
  /** Rows that change the edit: greyed out, with the reason, in a read-only version. */
  const ed = (e: MenuEntry): MenuEntry => (c.ro && !e.disabled ? { ...e, disabled: true, why: c.ro } : e);
  const orderRow = (id: string, label: string, icon: string, dir: "up" | "down" | "top" | "bottom"): MenuItem =>
    ed({ label, icon, run: () => c.edit([{ op: "set_layer_order", id, dir }]) });
  /** The lock and the eye of ONE block (set_block): "Travar bloco" and "Ocultar bloco" ("Silenciar" for a music block). */
  const flagRows = (key: string, b: { locked?: boolean; hidden?: boolean } | undefined, audio = false): MenuItem[] => [
    "sep",
    ed({ label: b?.locked ? "Destravar bloco" : "Travar bloco", icon: b?.locked ? "lock_open" : "lock", run: () => c.edit([{ op: "set_block", key, locked: !b?.locked }]) }),
    ed({ label: audio ? (b?.hidden ? "Ativar o som do bloco" : "Silenciar bloco") : b?.hidden ? "Mostrar bloco" : "Ocultar bloco", icon: audio ? (b?.hidden ? "volume_up" : "volume_off") : b?.hidden ? "visibility" : "visibility_off",
      run: () => c.edit([{ op: "set_block", key, hidden: !b?.hidden }]) }),
  ];
  const copyRows = (n = 0): MenuEntry[] => [
    { label: n ? `Copiar ${n} cenas` : "Copiar", icon: "content_copy", hint: "Ctrl+C", run: () => c.go("copy") },
  ];

  switch (hit.on) {
    case "clip": {
      const s = man.shots[hit.k];
      if (!s) return [];
      const n = c.multi.length > 1 && c.multi.includes(hit.k) ? c.multi.length : 0;
      const last = man.shots.length < 2;
      if (n) return [...copyRows(n), ed({ label: `Excluir ${n} cenas`, icon: "delete", hint: "Del", danger: true, disabled: n >= man.shots.length, why: "O vídeo precisa de pelo menos uma cena.", run: () => c.go("delete") })];
      const photo = s.kind === "photo";
      const inside = t >= s.t0 + MIN_SHOT && t <= s.t1 - MIN_SHOT;
      const mute = !photo && typeof s.audio === "string" ? (s.bite ? s.voice === "mute" : s.audio === "mute") : null; // a soundbite: its voice
      const key = `${hit.k}:${s.src}`;
      const back = (c.prevAudio[key] || (man.sources[s.src]?.has_audio ? "under_vo" : "")) as "under_vo" | "ambient" | "";
      return [
        ed({ label: "Dividir no cursor", icon: "vertical_split", hint: "Ctrl+B", disabled: !inside, why: "Coloque o cursor dentro desta cena, a pelo menos 1 s das bordas.", run: () => c.go("split") }),
        ...copyRows(),
        ed({ label: "Recortar", icon: "content_cut", hint: "Ctrl+X", disabled: last, why: "O vídeo precisa de pelo menos uma cena.", run: () => c.go("cut") }),
        ed({ label: "Duplicar", icon: "difference", hint: "Ctrl+D", run: () => c.go("duplicate") }),
        ed({ label: "Separar B-rolls em camada", icon: "layers_clear", disabled: !man.shots.some((x) => x.broll), why: "Esta versão não tem B-rolls cortados na faixa principal.", run: () => c.edit([{ op: "separate_broll" }]) }),
        ed({ label: "Mover para a sobreposição", icon: "layers", disabled: last, why: "O vídeo precisa de pelo menos uma cena na faixa principal.", run: () => c.edit([gapOp({ op: "shot_to_overlay" as const, k: hit.k })]) }),
        "sep",
        ed({ label: "Trocar mídia…", icon: "swap_horiz", run: () => c.replace(hit.k) }),
        { label: "Trecho da fonte…", icon: "content_cut", hint: "T", disabled: photo, why: "Foto não tem trecho.", run: () => c.go("trim") },
        { label: "Recortar / enquadrar", icon: "crop", run: () => c.go("video:recorte") },
        { label: "Velocidade", icon: "speed", disabled: photo, why: "Foto não tem velocidade.", run: () => c.go("speed") },
        { label: "Som do clipe", icon: "volume_up", disabled: photo, why: "Foto não tem som.", run: () => c.go("audio") },
        ...(photo ? [] : [s.detached
          ? ed({ label: "Restaurar áudio", icon: "link", run: () => c.edit([{ op: "attach_audio", k: hit.k }]) })
          : ed({ label: "Separar áudio", icon: "link_off", disabled: !man.sources[s.src]?.has_audio || (s.bite ? s.voice === "mute" : s.audio === "mute"), why: !man.sources[s.src]?.has_audio ? "Este vídeo não tem som." : "Este clipe está sem som. Ligue o som dele antes de separar.",
            run: () => c.edit([{ op: "detach_audio", k: hit.k }]) })]),
        // captions of what is said in this clip (Phill 2026-11-25); a soundbite has its own: they are made again
        ...(photo ? [] : [s.bite
          ? ed({ label: "Gerar legendas de novo", icon: "closed_caption", run: () => c.edit([{ op: "reset_captions", id: s.bite! }]) })
          : ed({ label: "Gerar legendas da fala", icon: "closed_caption", disabled: !man.sources[s.src]?.has_audio, why: "Este vídeo não tem som.", run: () => c.edit([{ op: "clip_captions", k: hit.k }]) })]),
        { label: "Cor / filtro", icon: "tune", run: () => c.go("cor") },
        { label: "Ocultar rostos", icon: "face_retouching_off", run: () => c.go("faces") },
        ...(mute === null ? [] : ["sep" as const, mute
          ? ed({ label: "Ligar o som", icon: "volume_up", disabled: !back, why: "Este vídeo não tem som.", run: () => back && c.edit([{ op: "set_audio", k: hit.k, mode: back }]) })
          : ed({ label: "Silenciar o som do clipe", icon: "volume_off", run: () => { c.prevAudio[key] = s.audio; c.edit([{ op: "set_audio", k: hit.k, mode: "mute" }]); } })]),
        // the destructive rows together, last: Delete closes the gap (CapCut); the old way keeps the cuts
        "sep",
        ed({ label: "Excluir", icon: "delete", hint: "Del", danger: true, disabled: last, why: "O vídeo precisa de pelo menos uma cena.", run: () => c.go("delete") }),
        ed({ label: "Excluir e deixar a vizinha ocupar o espaço", icon: "delete_sweep", danger: true, disabled: last, why: "O vídeo precisa de pelo menos uma cena.", run: () => { c.edit([{ op: "delete", k: hit.k }]); c.setSel(null); } }),
      ];
    }
    case "ov": { // a clip of the overlay track: everything here changes only this clip, never the main track
      const o = man.overlays?.find((x) => x.id === hit.id);
      if (!o) return [];
      const inside = t > o.t0 + 0.3 - 1e-6 && t < o.t1 - 0.3 + 1e-6;
      return [
        ed({ label: "Dividir no cursor", icon: "vertical_split", hint: "Ctrl+B", disabled: !inside, why: "Coloque o cursor dentro deste clipe, a pelo menos 0,3 s das bordas.", run: () => c.go("split") }),
        ed({ label: "Duplicar", icon: "difference", hint: "Ctrl+D", run: () => c.go("duplicate") }),
        "sep",
        ed({ label: "Trocar mídia…", icon: "swap_horiz", run: () => c.go("ov:replace") }),
        { label: "Trecho da fonte…", icon: "content_cut", hint: "T", disabled: o.kind === "photo", why: "Foto não tem trecho.", run: () => c.go("trim") },
        { label: "Escala, posição e recorte", icon: "crop", run: () => c.go("overlay") },
        { label: "Som do clipe", icon: "volume_up", disabled: o.kind === "photo", why: "Foto não tem som.", run: () => c.go("audio") },
        ...(o.kind === "photo" ? [] : [o.detached
          ? ed({ label: "Restaurar áudio", icon: "link", run: () => c.edit([{ op: "attach_audio", overlay: o.id }]) })
          : ed({ label: "Separar áudio", icon: "link_off", disabled: !man.sources[o.src]?.has_audio || o.audio === "mute", why: !man.sources[o.src]?.has_audio ? "Este vídeo não tem som." : "Este clipe está sem som. Ligue o som dele antes de separar.",
            run: () => c.edit([{ op: "detach_audio", overlay: o.id }]) })]),
        ...(o.kind === "photo" ? [] : [ed({ label: "Gerar legendas da fala", icon: "closed_caption", disabled: !man.sources[o.src]?.has_audio, why: "Este vídeo não tem som.", run: () => c.edit([{ op: "clip_captions", overlay: o.id }]) })]),
        { label: "Ocultar rostos", icon: "face_retouching_off", run: () => c.go("faces") },
        ed({ label: "Mover para a faixa principal", icon: "vertical_align_bottom", run: () => c.edit([{ op: "overlay_to_main", id: o.id }]) }),
        ...flagRows(`ov:${o.id}`, o),
        "sep",
        ed({ label: "Agrupar com os selecionados", icon: "workspaces", hint: "Ctrl+G", run: () => c.go("group") }),
        ed({ label: "Desagrupar", icon: "layers_clear", hint: "Ctrl+Shift+G", disabled: !man.groups?.some((g) => g.members.includes(`ov:${o.id}`)), why: "Este clipe não está em um grupo.", run: () => c.go("ungroup") }),
        "sep",
        ed({ label: "Excluir", icon: "delete", hint: "Del", danger: true, run: () => c.go("delete") }),
      ];
    }
    case "fx": { // an effect / filter block of the Efeitos track
      const f = man.fx?.find((x) => x.id === hit.id);
      if (!f) return [];
      const inside = t > f.t0 + 0.3 - 1e-6 && t < f.t1 - 0.3 + 1e-6;
      return [
        ed({ label: "Dividir no cursor", icon: "vertical_split", hint: "Ctrl+B", disabled: !inside, why: "Coloque o cursor dentro deste efeito, a pelo menos 0,3 s das bordas.", run: () => c.go("split") }),
        ed({ label: "Duplicar", icon: "difference", hint: "Ctrl+D", run: () => c.go("duplicate") }),
        "sep",
        { label: "Intensidade e ajustes", icon: "tune", run: () => c.go("efeito") },
        { label: "Trocar por outro efeito", icon: "swap_horiz", run: () => c.go("lib:efeitos") },
        ...flagRows(`fx:${f.id}`, f),
        "sep",
        ed({ label: "Excluir", icon: "delete", hint: "Del", danger: true, run: () => c.go("delete") }),
      ];
    }
    case "trans":
      return [
        { label: "Duração…", icon: "timer", run: () => c.go("trans:dur") },
        ed({ label: "Remover transição", icon: "delete", hint: "Del", danger: true, run: () => c.edit([{ op: "set_transition", k: hit.k, type: null }]) }),
      ];
    case "layer": {
      const { id } = hit;
      return [
        ...(hit.kind === "text" ? [{ label: "Editar texto", icon: "edit", run: () => c.go("text:edit") }] : []),
        ...copyRows(),
        ed({ label: "Recortar", icon: "content_cut", hint: "Ctrl+X", run: () => c.go("cut") }),
        ed({ label: "Duplicar", icon: "difference", hint: "Ctrl+D", run: () => c.go("duplicate") }),
        ed({ label: "Excluir", icon: "delete", hint: "Del", danger: true, run: () => c.go("delete") }), // the multi-selection too
        "sep",
        orderRow(id, "Trazer para a frente", "flip_to_front", "top"), orderRow(id, "Avançar", "arrow_upward", "up"),
        orderRow(id, "Recuar", "arrow_downward", "down"), orderRow(id, "Enviar para trás", "flip_to_back", "bottom"),
        ...flagRows(`lay:${id}`, man.layers?.find((x) => x.id === id)),
        "sep",
        { label: "Animação", icon: "animation", run: () => c.go("anim") },
      ];
    }
    case "gfx": {
      const item = man.look?.items?.find((x) => x.id === (wmSeg(hit.id) != null ? "watermark" : hit.id));
      const b = man.look?.boxes?.[wmSeg(hit.id) != null ? "watermark" : hit.id]; // a slide in time alone is not a position / size change (B2)
      const custom = !!b && (b.dx !== 0 || b.dy !== 0 || b.scale !== 1);
      const timed = !!b && (!!b.dt || !!b.dl || !!b.spans); // moved or trimmed on the timeline by hand
      const wi = wmSeg(hit.id); // a piece of the logo
      const moves = wi != null || man.look?.graphics.some((x) => x.id === hit.id && x.kind !== "transition");
      const gid = wi != null ? "watermark" : hit.id;
      const gsel: Sel = { kind: "gfx", id: hit.id };
      const gsplit = blockCommand(man, gsel, "split", t);
      return [
        ed({ label: "Dividir no cursor", icon: "vertical_split", hint: "Ctrl+B", disabled: typeof gsplit === "string" || !gsplit, why: typeof gsplit === "string" ? gsplit : "",
          run: () => { if (Array.isArray(gsplit)) c.edit(gsplit); } }),
        ...(wi != null ? [ed({ label: "Excluir este pedaço", icon: "delete", hint: "Del", danger: true, run: () => { const r = blockCommand(man, gsel, "delete", t); if (Array.isArray(r)) { c.edit(r); c.setSel(null); } } }), "sep" as const] : []),
        ...(item ? [ed({ label: item.on ? "Ocultar" : "Mostrar", icon: item.on ? "visibility_off" : "visibility", run: () => c.edit([{ op: "set_graphic", id: gid, on: !item.on }]) })] : []),
        ed({ label: "Posição e tamanho automáticos", icon: "auto_fix_high", disabled: !custom, why: "Já está na posição e no tamanho automáticos.", run: () => c.edit([{ op: "set_graphic_box", id: gid, reset: true }]) }),
        ...(moves ? [ed({ label: "Tempo e duração automáticos", icon: "history", disabled: !timed, why: "Já está no tempo e na duração automáticos. Arraste o bloco ou puxe uma borda dele para mudar.",
          run: () => c.edit([{ op: "set_graphic_box", id: gid, dt: 0, dl: 0 }]) })] : []),
      ];
    }
    case "cap": {
      const hidden = !!man.tracks?.text?.hidden;
      const own = !!man.captions.chunks.find((x) => x.key === hit.key)?.hand;
      return [
        // moved or trimmed by hand, a caption keeps its own time; this puts it back with its narration
        ed({ label: "Voltar ao tempo da narração", icon: "history", disabled: !own, why: "Esta legenda já segue a narração. Arraste-a ou puxe uma borda para dar a ela um tempo próprio.",
          run: () => c.edit([{ op: "set_caption_time", key: hit.key, reset: true }]) }),
        "sep",
        { label: "Estilo das legendas", icon: "format_color_text", run: () => c.go("texto") },
        { label: "Editar no Roteiro", icon: "subject", run: () => c.go("lib:roteiro") },
        "sep",
        ed({ label: hidden ? "Mostrar legendas" : "Ocultar legendas", icon: hidden ? "visibility" : "visibility_off", run: () => c.edit([{ op: "set_track", track: "text", hidden: !hidden }]) }),
        "sep",
        // Tiago 2026-12-06: a leftover caption could not be removed; this one goes, its speech keeps playing (undo brings it back)
        ed({ label: "Apagar legenda", icon: "delete", hint: "Del", danger: true, run: () => c.go("delete") }),
      ];
    }
    case "col":
      return [
        { label: "Editar cor", icon: "tune", run: () => c.go("cor") },
        ed({ label: "Remover", icon: "delete", hint: "Del", danger: true, run: () => c.edit(colRemoveOps(man, hit.k)) }),
      ];
    case "vo": { // a narration block: split / trim / move on the timeline; the words come from the Roteiro
      const v = man.vo.find((x) => x.id === hit.id);
      const part = hit.part ?? 0;
      const sel = voSel(hit.id, part);
      const split = v ? blockCommand(man, sel, "split", t) : null;
      const n = v ? voParts(v).length : 1;
      return [
        ed({ label: "Dividir no cursor", icon: "vertical_split", hint: "Ctrl+B", disabled: typeof split === "string" || !split, why: typeof split === "string" ? split : "",
          run: () => Array.isArray(split) && c.edit(split) }),
        ed({ label: "Voltar ao lugar original", icon: "history", disabled: !v?.parts?.length, why: "Esta fala já está no lugar original, inteira.", run: () => c.edit([{ op: "reset_vo", id: hit.id }]) }),
        // its captions follow its audio again (after moving the line, or captions moved / retyped by hand)
        ed({ label: "Gerar legendas de novo", icon: "closed_caption", disabled: !man.captions.chunks.concat(man.captions.cut || []).some((x) => (x.key || "").startsWith(`${hit.id}:`) && (x.hand || x.orig != null || x.lane != null)),
          why: "As legendas desta fala já seguem o áudio dela.", run: () => c.edit([{ op: "reset_captions", id: hit.id }]) }),
        "sep",
        { label: "Gerar esta fala de novo", icon: "record_voice_over", run: () => c.go("voz") }, // the Voz tab asks first: it costs ElevenLabs characters
        { label: "Trecho da fonte…", icon: "content_cut", hint: "T", run: () => c.go("trim") },
        { label: "Volume e fades", icon: "volume_up", run: () => c.go("audio") },
        { label: "Editar no Roteiro", icon: "subject", run: () => c.go("lib:roteiro") },
        "sep",
        // a trecho of a split line, or the whole line: it leaves the timeline (voice and captions) and stays in the Roteiro
        ed({ label: (hit.n ?? 0) > 1 ? `Tirar as ${hit.n} falas do vídeo` : n > 1 ? "Excluir este trecho" : "Tirar esta fala do vídeo", icon: "delete", hint: "Del", danger: true, run: () => c.go("delete") }),
      ];
    }
    case "mus": { // a music block, or one of the look's entrance sounds ("Efeitos sonoros": hit.sfx = its graphic's id)
      const sfx = hit.sfx;
      if (sfx) {
        const x = sfxOf(man, sfx);
        const own = !!x && (!!x.hand || !!x.cut || !!x.db);
        return [
          { label: "Volume", icon: "volume_up", run: () => c.go("audio") },
          ed({ label: "Voltar a acompanhar o gráfico", icon: "history", disabled: !own, why: "Este efeito sonoro já acompanha o gráfico dele.", run: () => c.edit([{ op: "reset_sfx", id: sfx }]) }),
          "sep",
          ed({ label: "Excluir", icon: "delete", hint: "Del", danger: true, run: () => { c.edit([{ op: "delete_sfx", id: sfx }]); c.setSel(null); } }),
        ];
      }
      const k = hit.k ?? (c.sel?.kind === "mus" ? selMus(c.sel) : 0);
      const kf = man.music[k]?.kf?.length ?? 0;
      const sel: Sel = { kind: "mus", k };
      const split = blockCommand(man, sel, "split", t);
      const many = man.music.length > 1;
      return [
        ed({ label: "Dividir no cursor", icon: "vertical_split", hint: "Ctrl+B", disabled: typeof split === "string" || !split, why: typeof split === "string" ? split : "",
          run: () => Array.isArray(split) && c.edit(split) }),
        ed({ label: "Duplicar", icon: "difference", hint: "Ctrl+D", run: () => c.edit([{ op: "dup_music", k }]) }),
        "sep",
        ...(man.music[k]?.link ? [ed({ label: "Restaurar áudio no clipe", icon: "link", run: () => { c.edit([{ op: "attach_audio", music: k }]); c.setSel(null); } })] : []),
        ...(man.music[k]?.kind === "clip" ? [] : [{ label: "Trocar música", icon: "library_music", run: () => c.go("lib:audio") }]),
        { label: "Trecho da fonte…", icon: "content_cut", hint: "T", run: () => c.go("trim") },
        { label: "Volume e fades", icon: "volume_up", run: () => c.go("audio") },
        ...(kf ? [ed({ label: "Limpar os pontos de volume", icon: "show_chart", run: () => c.edit([{ op: "set_music_kf", k, kf: [] }]) })] : []),
        ...flagRows(`mus:${k}`, man.music[k], true),
        "sep",
        ...(many ? [ed({ label: "Excluir este bloco", icon: "delete", hint: "Del", danger: true, run: () => { c.edit([{ op: "delete_music", k }]); c.setSel(null); } })] : []),
        ed({ label: many ? "Remover toda a música" : "Remover música", icon: many ? "delete_sweep" : "delete", hint: many ? undefined : "Del", danger: true, run: () => { c.edit([{ op: "set_music", asset: null }]); c.setSel(null); } }),
      ];
    }
    case "empty": {
      const ct = clipTrack(c.clip);
      const fits = ct === hit.track || (ct === "layers" && (hit.track === "text" || hit.track === "elements")) || (hit.track === "ruler" && !!c.clip);
      const d = defaultText(man);
      const noRoom = hit.t >= body - 0.3; // the text goes where the click was, not at the playhead
      return [
        ed({ label: "Colar", icon: "content_paste", hint: "Ctrl+V", disabled: !fits, why: c.clip ? "O que foi copiado não cabe nesta faixa." : "A área de transferência está vazia.", run: () => c.go("paste") }),
        ed({ label: "Adicionar texto aqui", icon: "title", disabled: !d || noRoom, why: !d ? "Nenhuma fonte disponível." : "Não há espaço depois do cursor.",
          run: () => d && c.edit([{ op: "add_text", ...d, t0: hit.t, t1: Math.min(body, hit.t + 3) }]) }),
        ed({ label: "Dividir no cursor", icon: "vertical_split", hint: "Ctrl+B", run: () => c.go("split") }),
        // narration lines taken off the timeline come back from here (the narration track's empty space)
        ...(hit.track === "narration" && man.vo.some((v) => v.off) ? [ed({ label: man.vo.filter((v) => v.off).length > 1 ? `Trazer de volta as ${man.vo.filter((v) => v.off).length} falas fora do vídeo` : "Trazer de volta a fala fora do vídeo",
          icon: "restore", run: () => c.edit(man.vo.filter((v) => v.off).map((v) => ({ op: "reset_vo", id: v.id }) as EditOp)) })] : []),
        // the video track's menu: the AI's cutaways go to their own layer (an old version is not changed until this is clicked)
        ...(hit.track === "video" || hit.track === "overlay" ? [ed({ label: "Separar B-rolls em camada", icon: "layers_clear", disabled: !man.shots.some((x) => x.broll),
          why: "Esta versão não tem B-rolls cortados na faixa principal.", run: () => c.edit([{ op: "separate_broll" }]) })] : []),
        // entrance sounds removed by hand come back from here (the music track's empty space)
        ...(hit.track === "music" && man.audio?.sfx_off?.length ? [ed({ label: "Trazer de volta os efeitos sonoros removidos", icon: "restore",
          run: () => c.edit((man.audio?.sfx_off || []).map((id) => ({ op: "reset_sfx", id }) as EditOp)) })] : []),
      ];
    }
    case "media": {
      const under = man.shots.findIndex((s) => t >= s.t0 && t < s.t1);
      const at = under >= 0 ? under + 1 : man.shots.length;
      const k = c.sel?.kind === "vid" ? c.sel.k : -1;
      return [
        ed({ label: "Adicionar no cursor", icon: "add", run: () => { c.edit([{ op: "insert_shot", at, src: hit.src, d: dropLength(man, hit.src), ripple: true }]); c.setSel({ kind: "vid", k: at }); } }),
        ...(k >= 0 ? [ed({ label: "Trocar a cena selecionada por esta", icon: "swap_horiz", disabled: man.shots[k]?.src === hit.src, why: "Esta cena já usa esta mídia.", run: () => c.edit([{ op: "swap", k, src: hit.src }]) })] : []),
      ];
    }
    case "stage":
      return [
        { label: "Tela cheia", icon: "fullscreen", run: c.fullscreen },
        { label: "Zona segura do Instagram", icon: c.safe ? "check_box" : "check_box_outline_blank", run: c.toggleSafe },
        { label: "Mostrar rostos", icon: c.showFaces ? "check_box" : "check_box_outline_blank", disabled: !c.faces, why: "A detecção de rostos não está disponível para este vídeo.", run: c.toggleFaces },
      ];
  }
}
