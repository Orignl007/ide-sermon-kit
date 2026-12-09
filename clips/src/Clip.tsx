import React, {useMemo} from "react";
import {AbsoluteFill, Audio, OffthreadVideo, Sequence, interpolate, Easing, staticFile, useCurrentFrame, useVideoConfig,
  continueRender, delayRender} from "remotion";
import type {Edit, TextStyle, Word, Card} from "./types";

const src = (f?: string) => (!f ? "" : /^(https?:|blob:|data:|\/)/.test(f) ? f : staticFile(f));
const db = (d: number) => Math.pow(10, d / 20);
const clamp = {extrapolateLeft: "clamp", extrapolateRight: "clamp"} as const;

// ---------- fonts (bundled TTFs, loaded once) ----------
const loaded = new Set<string>();
const useFonts = (fonts: Edit["look"]["fonts"]) => {
  const [handle] = React.useState(() => (fonts?.length ? delayRender("fonts") : null));
  React.useEffect(() => {
    if (!handle) return;
    Promise.all((fonts || []).map(async (f) => {
      const key = `${f.family}|${f.file}`;
      if (loaded.has(key)) return;
      const ff = new FontFace(f.family, `url(${src(f.file)})`, {weight: String(f.weight ?? "100 900"), style: f.style ?? "normal"});
      await ff.load(); (document.fonts as unknown as Set<FontFace>).add(ff); loaded.add(key);
    })).catch((e) => console.error("font", e)).finally(() => continueRender(handle));
  }, [handle, fonts]);
};

const css = (t: TextStyle): React.CSSProperties => ({
  fontFamily: `'${t.font}', sans-serif`, fontWeight: t.weight, fontSize: t.size, color: t.color,
  fontStyle: t.italic ? "italic" : "normal", letterSpacing: t.spacing ?? 0, textShadow: t.shadow,
  WebkitTextStroke: t.stroke, lineHeight: 1.0,
});
const inBW = (e: Edit, t: number) => e.fx.some((f) => f.kind === "bw" && t >= f.s && t < f.e);

// ---------- camera: hard-cut shots (wide static / tight face-tracked), grade, B&W ----------
const Camera: React.FC<{e: Edit}> = ({e}) => {
  const frame = useCurrentFrame();
  const {fps, width: W, height: H} = useVideoConfig();
  const t = frame / fps;
  const L = e.look;
  const {w, h, face_y} = e.source;
  const camX = (tt: number) => {
    const c = e.camera;
    if (!c.length) return 0.5;
    const i = c.findIndex((k) => k.t > tt);
    if (i === 0) return c[0].x;
    if (i < 0) return c[c.length - 1].x;
    return interpolate(tt, [c[i - 1].t, c[i].t], [c[i - 1].x, c[i].x]);
  };
  const statics = useMemo(() => (e.shots || []).map((s) => {
    const xs = e.camera.filter((k) => k.t >= s.s && k.t <= s.e).map((k) => k.x).sort((a, b) => a - b);
    return xs.length ? xs[Math.floor(xs.length / 2)] : camX(s.s);
  }), [e.shots, e.camera]);
  const si = Math.max(0, (e.shots || []).findIndex((s) => t >= s.s && t < s.e));
  const shot = e.shots?.[si] || {s: 0, e: e.duration, scale: 1, track: false};
  const x = shot.track ? camX(t) : statics[si] ?? 0.5;
  const sc = (H / h) * L.base_zoom * shot.scale;
  const vw = w * sc, vh = h * sc;
  const fy = shot.scale > 1.05 ? L.face_y.tight : L.face_y.wide;
  const left = Math.min(0, Math.max(W - vw, W / 2 - x * vw));
  const top = Math.min(0, Math.max(H - vh, fy * H - face_y * vh));
  const filter = `${L.grade}${inBW(e, t) ? " grayscale(1) contrast(1.15)" : ""}`;
  return (
    <AbsoluteFill style={{overflow: "hidden", background: "#000"}}>
      <div style={{position: "absolute", left, top, width: vw, height: vh, filter}}>
        {e.segments.map((g, k) => {
          const from = Math.round(g.at * fps);
          const len = Math.max(1, Math.round((g.at + (g.src_out - g.src_in)) * fps) - from);
          return (
            <Sequence key={k} from={from} durationInFrames={len} layout="none">
              <OffthreadVideo src={src(e.source.file)} startFrom={Math.round(g.src_in * fps)} muted
                style={{width: vw, height: vh, position: "absolute", inset: 0}} />
            </Sequence>
          );
        })}
      </div>
      {L.vignette > 0 && <AbsoluteFill style={{background:
        `radial-gradient(ellipse 80% 62% at 50% 46%, rgba(0,0,0,0) 38%, rgba(0,0,0,${L.vignette}) 100%), linear-gradient(rgba(0,0,0,${L.vignette * 0.8}) 0%, rgba(0,0,0,0) 26%)`}} />}
    </AbsoluteFill>
  );
};

// ---------- captions: words land on their onset (3-frame fade + blur), one big serif word ----------
const Captions: React.FC<{e: Edit}> = ({e}) => {
  const frame = useCurrentFrame();
  const {fps, width: W, height: H} = useVideoConfig();
  const t = frame / fps;
  const C = e.look.captions;
  const groups = useMemo(() => {
    const m = new Map<number, Word[]>();
    for (const w of e.words) m.set(w.g, [...(m.get(w.g) || []), w]);
    return [...m.values()];
  }, [e.words]);
  if (e.cards.some((c) => t >= c.s && t < c.e)) return null;
  const gi = groups.findIndex((g, i) => {
    const nxt = groups[i + 1];
    const end = nxt && nxt[0].s - g[g.length - 1].e < 0.5 ? nxt[0].s : g[g.length - 1].e + 0.25;
    return t >= g[0].s - 0.02 && t < end;
  });
  if (gi < 0) return null;
  const g = groups[gi];
  const bw = inBW(e, t);
  return (
    <div style={{position: "absolute", left: (W * (1 - C.max_width)) / 2, width: W * C.max_width, top: g[0].slot * H,
      transform: "translateY(-50%)", display: "flex", flexWrap: "wrap", justifyContent: "center", alignItems: "baseline",
      columnGap: Math.round(C.body.size * 0.28), rowGap: 0}}>
      {g.filter((w) => t >= w.s - 0.02).map((w, i) => {
        const fit = Math.min(C.hot.size, (W * C.max_width) / (Math.max(4, w.w.length) * 0.5));  // long words shrink to fit
        const st = w.role === "hot" ? {...C.hot, size: fit, color: bw ? C.hot_bw_color : C.hot.color} : w.role === "small" ? C.small : C.body;
        const k = Math.min(1, Math.max(0, ((t - (w.s - 0.02)) * fps) / C.anim.frames));
        return (
          <span key={i} style={{...css(st), display: "inline-block", opacity: k, filter: `blur(${(1 - k) * C.anim.blur}px)`,
            margin: w.role === "hot" ? "0 -0.04em" : undefined}}>
            {st.case === "upper" ? w.w.toUpperCase() : w.w.replace(/[.,;:]$/, "")}
          </span>
        );
      })}
    </div>
  );
};

// ---------- full-screen cards: flat background, small grotesk lines + one big italic serif word ----------
const CardView: React.FC<{c: Card; e: Edit}> = ({c, e}) => {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const st = e.look.cards[c.style] || Object.values(e.look.cards)[0];
  const lines: {text: string; key: boolean}[] = [];
  let open = false; // *key words* (may span several words) -> big serif line
  for (const tok of c.text.split(/\s+/)) {
    const starts = tok.startsWith("*");
    const key: boolean = open || starts;
    open = key && !/\*[?!.,;:]*$/.test(tok.slice(starts ? 1 : 0));
    const word = tok.replace(/\*/g, "");
    const last = lines[lines.length - 1];
    if (last && last.key === key && (!key || !starts)) last.text += " " + word;
    else lines.push({text: word, key});
  }
  let ki = 0;
  return (
    <AbsoluteFill style={{background: st.bg, justifyContent: "center", alignItems: "center", padding: "0 80px"}}>
      <div style={{display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center", gap: 0}}>
        {lines.map((l, i) => {
          if (!l.key) return <div key={i} style={{...css(st.text), marginBottom: -10, zIndex: 2}}>{l.text}</div>;
          const longest = Math.max(...l.text.split(" ").map((x) => x.length), 4);
          const asz = Math.min(st.accent.size, 900 / (longest * 0.5));
          const k = Math.min(1, Math.max(0, (frame - 2 - ki++ * 6) / 8));
          const ease = Easing.out(Easing.cubic)(k);
          return (
            <div key={i} style={{...css(st.accent), fontSize: asz, opacity: ease, transform: `translateY(${(1 - ease) * 32}px) scale(${0.9 + 0.1 * ease})`}}>
              {st.accent.case === "upper" ? l.text.toUpperCase() : l.text}
            </div>
          );
        })}
      </div>
    </AbsoluteFill>
  );
};

// ---------- flash: 2 frames warm flare, 3 frames white, 2 frames tail (the cut hides under the white) ----------
const Flashes: React.FC<{e: Edit}> = ({e}) => {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  for (const f of e.fx) {
    if (f.kind !== "flash") continue;
    const i = frame - (Math.round(f.s * fps) - 2);
    if (i < 0 || i >= f.frames) continue;
    const curve = [0.35, 0.75, 1, 1, 1, 0.55, 0.2];
    const op = curve[Math.min(i, curve.length - 1)];
    const flare = i < 2 || i >= f.frames - 2;
    return <AbsoluteFill style={{opacity: op, background: flare
      ? "radial-gradient(ellipse 90% 70% at 70% 35%, #fffaf0 0%, #ffd9a0 35%, rgba(255,160,80,0.6) 70%, rgba(255,120,60,0.2) 100%)"
      : f.color}} />;
  }
  return null;
};

const NameTag: React.FC<{e: Edit}> = ({e}) => {
  const frame = useCurrentFrame();
  const {fps, height: H} = useVideoConfig();
  const n = e.look.name_tag;
  if (!e.name) return null;
  const t = frame / fps;
  const op = interpolate(t, [n.from, n.from + 0.3, n.from + n.seconds - 0.3, n.from + n.seconds], [0, 1, 1, 0], clamp);
  return op > 0 ? <div style={{position: "absolute", width: "100%", top: n.y * H, textAlign: "center", opacity: op, ...css(n)}}>{e.name}</div> : null;
};

// ---------- sound ----------
// voice_live: the voice plays from voice_full.wav per segment (voice_radio.wav inside the radio ranges), so a cut moved in
// Ajustar plays at once. blocks: every music / sound-effect block of the editor (trim, fades, volume points), else the
// older music + sfx fields.
const kfDb = (kf: [number, number][] | undefined, at: number) => {
  if (!kf || !kf.length) return 0;
  if (at <= kf[0][0]) return kf[0][1];
  for (let i = 1; i < kf.length; i++) if (at <= kf[i][0]) {
    const [a0, d0] = kf[i - 1], [a1, d1] = kf[i];
    return d0 + ((at - a0) / Math.max(1e-6, a1 - a0)) * (d1 - d0);
  }
  return kf[kf.length - 1][1];
};
const VoiceLive: React.FC<{e: Edit}> = ({e}) => {
  const {fps} = useVideoConfig();
  const v = e.voice_live!;
  const parts: {at: number; a: number; b: number; radio: boolean}[] = [];
  for (const sg of e.segments) {
    const cuts = new Set<number>([sg.src_in, sg.src_out]);
    for (const r of e.radio) { // radio ranges are clip seconds: back to source seconds of this segment
      for (const t of [r.s, r.e]) { const x = sg.src_in + (t - sg.at); if (x > sg.src_in && x < sg.src_out) cuts.add(x); }
    }
    const xs = [...cuts].sort((p, q) => p - q);
    for (let i = 0; i + 1 < xs.length; i++) {
      const at = sg.at + (xs[i] - sg.src_in), mid = at + (xs[i + 1] - xs[i]) / 2;
      parts.push({at, a: xs[i], b: xs[i + 1], radio: e.radio.some((r) => mid >= r.s && mid < r.e)});
    }
  }
  return <>{parts.map((p, i) => {
    const from = Math.round(p.at * fps), len = Math.max(1, Math.round((p.b - p.a) * fps));
    return <Sequence key={i} from={from} durationInFrames={len} layout="none">
      <Audio src={src(p.radio ? v.radio : v.full)} startFrom={Math.round(p.a * fps)} endAt={Math.round(p.a * fps) + len} volume={db(v.gain_db ?? 0)} />
    </Sequence>;
  })}</>;
};
const Blocks: React.FC<{e: Edit}> = ({e}) => {
  const {fps} = useVideoConfig();
  return <>{(e.blocks || []).filter((b) => b.file && !b.hidden && b.t1 > b.t0).map((b, i) => {
    const from = Math.max(0, Math.round(b.t0 * fps)), len = Math.max(1, Math.round((b.t1 - b.t0) * fps));
    return <Sequence key={i} from={from} durationInFrames={len} layout="none">
      <Audio src={src(b.file)} startFrom={Math.round((b.src_in || 0) * fps)} loop={b.kind === "music"}
        volume={(f) => {
          const t = f / fps, L = b.t1 - b.t0;
          const fi = b.fade_in || 0, fo = b.fade_out || 0;
          const fade = Math.min(fi > 0 ? Math.min(1, t / fi) : 1, fo > 0 ? Math.min(1, (L - t) / fo) : 1);
          const T = b.t0 + t;
          const duck = b.kind === "music" && e.cards.some((c) => T >= c.s && T < c.e) ? (b.duck_cards_db ?? 0) : 0;
          return db(b.gain_db + kfDb(b.kf, (b.src_in || 0) + t) + duck) * Math.max(0, fade);
        }} />
    </Sequence>;
  })}</>;
};
const Sound: React.FC<{e: Edit}> = ({e}) => {
  const {fps} = useVideoConfig();
  const D = e.duration;
  const m = e.music;
  return (
    <>
      {e.voice_live ? <VoiceLive e={e} /> : e.voice && <Audio src={src(e.voice)} />}
      {e.blocks ? <Blocks e={e} /> : <>
      {m && m.file && (
        <Audio src={src(m.file)} startFrom={Math.round(m.offset * fps)} loop
          volume={(f) => {
            const t = f / fps;
            const fade = interpolate(t, [0, m.fade_in, D - m.fade_out, D], [0, 1, 1, 0], clamp);
            const sw = interpolate(t, [m.swell_at, m.swell_at + 2], [0, m.swell_db], clamp);
            const duck = e.cards.some((c) => t >= c.s && t < c.e) ? (m.duck_cards_db ?? 0) : 0;
            return db(m.gain_db + sw + duck) * fade;
          }} />
      )}
      {e.sfx.filter((x) => x.file).map((x, i) => (
        <Sequence key={i} from={Math.max(0, Math.round(x.t * fps))} durationInFrames={Math.round(4.5 * fps)} layout="none">
          <Audio src={src(x.file)} volume={db(x.gain_db)} />
        </Sequence>
      ))}</>}
    </>
  );
};

export const Clip: React.FC<Edit> = (e) => {
  useFonts(e.look?.fonts || []);
  const {fps} = useVideoConfig();
  if (!e.look) return <AbsoluteFill style={{background: "#111"}} />;
  return (
    <AbsoluteFill style={{background: "#000"}}>
      <Camera e={e} />
      <Captions e={e} />
      <NameTag e={e} />
      {e.cards.map((c, i) => (
        <Sequence key={i} from={Math.round(c.s * fps)} durationInFrames={Math.max(1, Math.round((c.e - c.s) * fps))} layout="none">
          <CardView c={c} e={e} />
        </Sequence>
      ))}
      <Flashes e={e} />
      <Sound e={e} />
    </AbsoluteFill>
  );
};
