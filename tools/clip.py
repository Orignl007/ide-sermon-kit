"""Render one vertical 9:16 clip from the sermon.

  py tools\\clip.py <source video> <from s> <to s> <out.mp4> --title "Hook text" [--name "Pr. Fulano"]
                    [--transcript work\\culto.json] [--track 0] [--test]

What it does (every look choice comes from style/clips.json):
  1. Jump cuts: keeps only the speech (word timestamps), drops silences > min_gap and filler sounds ("ãh", "hum").
  2. Reframe: follows the preacher's face (YuNet) with a smooth pan; every 2nd cut punches in a little so the jump
     cut doesn't look like a glitch. No face found -> the whole 16:9 frame over a blurred copy (fit_blur).
  3. Text (style v2, from Phill's "Cortes pregação" references): words appear one by one on their onset, lowercase,
     connectors small, 2-3 emphasis words big in the accent colour (--extra enfase), 1-2 full-screen punch cards
     (--extra cartoes) while the voice keeps going. Optional hook title, name tag.
  4. No outro by default (end_card.show=false: ends on the last word); audio levelled for phones (-14 LUFS).
--test renders only the first 15 s (quick look check).
"""
import sys as _s; _s.stdout.reconfigure(errors="replace")
import argparse, json, os, re, subprocess, sys, tempfile
from pathlib import Path
import numpy as np

KIT = Path(__file__).resolve().parent.parent


def load_style():
    return json.loads((KIT / "style/clips.json").read_text(encoding="utf-8"))


def norm(w):
    return re.sub(r"[^\wà-ü]", "", w.lower())


# ---------- 1. what to keep ----------
def words_in(transcript, a, b):
    out = []
    for s in json.loads(Path(transcript).read_text(encoding="utf-8")):
        if s["end"] < a or s["start"] > b:
            continue
        ws = s.get("words") or []
        if not ws:  # no word timings: spread the text over the segment
            toks = s["text"].split()
            d = (s["end"] - s["start"]) / max(1, len(toks))
            ws = [{"w": t, "s": s["start"] + i * d, "e": s["start"] + (i + 1) * d} for i, t in enumerate(toks)]
        for w in ws:
            if w["s"] >= a - 0.05 and w["e"] <= b + 0.3:
                out.append({"w": w["w"].strip(), "s": max(a, w["s"]), "e": min(b, w["e"])})
    return [w for w in out if w["w"]]


def keep_spans(words, style, a, b):
    jc = style["jump_cuts"]
    fillers = {norm(f) for f in style.get("fillers", [])}
    spoken = [w for w in words if norm(w["w"]) not in fillers]
    spans = []
    for w in spoken:
        s, e = max(a, w["s"] - jc["pad"]), min(b, w["e"] + jc["pad"])
        if spans and s - spans[-1][1] < jc["min_gap"]:
            spans[-1][1] = max(spans[-1][1], e)
        else:
            spans.append([s, e])
    # merge spans that now touch, drop slivers
    out = []
    for s, e in spans:
        if out and s <= out[-1][1] + 0.02:
            out[-1][1] = max(out[-1][1], e)
        elif e - s >= 0.25:
            out.append([s, e])
    return out, spoken


# ---------- 2. where the face is ----------
def face_track(src, a, b, fps):
    os.environ.setdefault("OPENCV_LOG_LEVEL", "ERROR")
    import cv2
    w, h = 640, 360
    det = cv2.FaceDetectorYN.create(str(KIT / "assets/models/face_detection_yunet_2023mar.onnx"), "", (w, h), 0.7)
    p = subprocess.Popen(["ffmpeg", "-v", "error", "-ss", f"{a:.3f}", "-to", f"{b:.3f}", "-i", src, "-vf",
                          f"fps={fps},scale={w}:{h}", "-f", "rawvideo", "-pix_fmt", "bgr24", "-"],
                         stdout=subprocess.PIPE)
    xs, ys, i = [], [], 0
    while True:
        buf = p.stdout.read(w * h * 3)
        if len(buf) < w * h * 3:
            break
        _, f = det.detect(np.frombuffer(buf, np.uint8).reshape(h, w, 3))
        if f is not None and len(f):
            big = max(f, key=lambda r: r[2] * r[3])
            xs.append((i / fps, (big[0] + big[2] / 2) / w))
            ys.append((big[1] + big[3] * 0.45) / h)
        i += 1
    p.wait()
    return xs, (float(np.median(ys)) if ys else 0.4), (len(xs) / i if i else 0)


def smooth_path(xs, dur, smooth, step=0.5):
    """x center (0-1) every `step` s from 0 to dur, gaps held, moving-average smoothed."""
    ts = np.arange(0, dur + step, step)
    if not xs:
        return ts, np.full(len(ts), 0.5)
    t0, x0 = np.array([p[0] for p in xs]), np.array([p[1] for p in xs])
    raw = np.interp(ts, t0, x0)
    k = max(1, int(smooth / step))
    pad = np.pad(raw, k, mode="edge")
    sm = np.convolve(pad, np.ones(2 * k + 1) / (2 * k + 1), mode="same")[k:-k]
    return ts, sm


def x_expr(ts, xs_px, t0, t1):
    """ffmpeg expression for x(t) over one cut [t0, t1] (t = seconds since the clip's start in the source):
    a flat sum of clipped ramps, at most 30 (longer expressions hit ffmpeg's parser limit)."""
    n = int(min(30, max(1, np.ceil((t1 - t0) / 0.5))))
    ks = np.linspace(t0, t1, n + 1)
    vs = np.interp(ks, ts, xs_px)
    parts = [f"{vs[0]:.1f}"]
    for i in range(n):
        dt, dx = ks[i + 1] - ks[i], vs[i + 1] - vs[i]
        if abs(dx) >= 0.5:
            parts.append(f"{dx / dt:+.2f}*clip(t-{ks[i]:.2f},0,{dt:.3f})")
    return "".join(parts)


# ---------- 3. captions ----------
def ass_color(hexc):
    """#RRGGBB or #RRGGBBAA (AA = opacity) -> ASS &HAABBGGRR (AA = transparency)."""
    h = hexc.lstrip("#")
    r, g, b = h[0:2], h[2:4], h[4:6]
    t = 255 - int(h[6:8], 16) if len(h) == 8 else 0
    return f"&H{t:02X}{b}{g}{r}".upper()


def ts(t):
    t = max(0.0, t)
    return f"{int(t // 3600)}:{int(t % 3600 // 60):02d}:{t % 60:05.2f}"


def esc(t):
    return t.replace("\\", "").replace("{", "(").replace("}", ")").replace("\n", "\\N")


KEEP_CAPS = {"deus", "jesus", "cristo", "senhor", "espírito", "santo", "pai", "bíblia"}


def caps(text, case):
    if case == "upper":
        return text.upper()
    if case == "lower":
        return text if norm(text) in KEEP_CAPS else text.lower()
    return text


STOP = {"a", "o", "as", "os", "e", "de", "do", "da", "dos", "das", "em", "no", "na", "nos", "nas", "um", "uma",
        "uns", "umas", "que", "se", "pra", "para", "por", "pelo", "pela", "com", "ao", "aos", "à", "às", "mas", "ou",
        "lhe", "me", "te", "nos", "é", "foi", "isso", "esse", "essa", "este", "esta", "tá", "né"}


def build_ass(style, out_words, main_dur, total, title, name, path, emph=(), cards=()):
    """Captions + optional hook title, name tag, punch cards and end-card text as one .ass file.
    captions.mode "build" (style v2): words appear one by one on their onset (blur-in), lowercase, connector words
    small, up to accent_max emphasis words big in the accent colour. Cards: full-screen colour + big text, voice on."""
    W, H = style["size"]
    c, hk, nt, ec = style["captions"], style["hook"], style["name_tag"], style["end_card"]
    cd = style.get("cards", {})
    styles = [
        ("Cap", c["font"], c["size"], ass_color(c["color"]), ass_color(c["outline_color"]), c["outline"], c["shadow"], 1, 8),
        ("Hook", hk["font"], hk["size"], ass_color(hk["color"]), ass_color(hk["box"]), 18, 0, 3, 8),
        ("Name", nt["font"], nt["size"], ass_color(nt["color"]), "&H00000000", 3, 0, 1, 8),
        ("End", ec["font"], ec["size"], ass_color(ec["color"]), "&H00000000", 0, 0, 1, 8),
        ("Card", cd.get("font", c["font"]), cd.get("size", 120), ass_color(cd.get("color", "#FFFFFF")), "&H00000000", 0, 0, 1, 5),
    ]
    lines = ["[Script Info]", "ScriptType: v4.00+", f"PlayResX: {W}", f"PlayResY: {H}", "WrapStyle: 0",
             "ScaledBorderAndShadow: yes", "", "[V4+ Styles]",
             "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, "
             "Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, "
             "MarginL, MarginR, MarginV, Encoding"]
    for n, f, s, col, oc, ol, sh, bs, al in styles:
        back = oc if bs == 3 else "&H80000000"
        sp = c.get("spacing", 0) if n in ("Cap", "Card") else 0
        lines.append(f"Style: {n},{f},{s},{col},{col},{oc},{back},0,0,0,0,100,100,{sp},0,{bs},{ol},{sh},{al},80,80,0,1")
    lines += ["", "[Events]", "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text"]
    ev = lambda st, en, sty, y, txt, layer=0: lines.append(
        f"Dialogue: {layer},{ts(st)},{ts(en)},{sty},,0,0,0,,{{\\pos({W // 2},{int(y * H)})\\an8}}{txt}")
    cards = [k for k in cards if k["e"] - k["s"] >= 0.3]

    def outside_cards(st, en):  # caption time left over once the cards are cut out
        parts = [(st, en)]
        for k in cards:
            nxt = []
            for a, b in parts:
                if b <= k["s"] or a >= k["e"]:
                    nxt.append((a, b))
                    continue
                if a < k["s"]:
                    nxt.append((a, k["s"]))
                if b > k["e"]:
                    nxt.append((k["e"], b))
            parts = nxt
        return [(a, b) for a, b in parts if b - a > 0.03]

    # which words get the accent: the first accent_max hits of the emphasis list
    want, left = {norm(x) for w in emph for x in w.split()}, c.get("accent_max", 3)
    for w in out_words:
        w["hot"] = False
        if left and want and norm(w["w"]) in want:
            w["hot"], left = True, left - 1
    # word groups
    groups, cur = [], []
    for w in out_words:
        txt = caps(w["w"], c["case"])
        if cur and (len(cur) >= c["max_words"] or len(" ".join(x["t"] for x in cur) + " " + txt) > c["max_chars"]
                    or w["s"] - cur[-1]["e"] > 0.6 or w["hot"]):
            groups.append(cur)
            cur = []
        cur.append({"t": txt, "s": w["s"], "e": w["e"], "hot": w["hot"], "k": norm(w["w"])})
        if re.search(r"[.!?]$", w["w"]) or w["hot"]:
            groups.append(cur)
            cur = []
    if cur:
        groups.append(cur)
    act, acc = ass_color(c["active"]), ass_color(c.get("accent", c["active"]))
    build = c.get("mode") == "build"

    def tag(x):
        t = esc(x["t"].rstrip(".,;:") if build else x["t"])
        if build and x["hot"]:
            return f"{{\\fn{c.get('emph_font', c['font'])}\\fs{c.get('emph_size', c['size'])}\\c{acc}}}{t}{{\\r}}"
        if build and x["k"] in STOP:
            return f"{{\\fn{c.get('small_font', c['font'])}\\fs{c.get('small_size', c['size'])}}}{t}{{\\r}}"
        return t

    blur_ms = int(c.get("in_ms", 120))
    for gi, g in enumerate(groups):
        g_end = groups[gi + 1][0]["s"] if gi + 1 < len(groups) and groups[gi + 1][0]["s"] - g[-1]["e"] < 0.4 else g[-1]["e"] + 0.15
        g_end = min(g_end, main_dur)
        for wi, w in enumerate(g):
            st = w["s"] if wi else g[0]["s"]
            en = g[wi + 1]["s"] if wi + 1 < len(g) else g_end
            if en <= st:
                continue
            if build:
                shown = [tag(x) for x in g[:wi]]
                shown.append(f"{{\\alpha&HFF&\\blur6\\t(0,{blur_ms},\\alpha&H00&\\blur0)}}" + tag(w))
                txt = " ".join(shown)
            else:
                txt = " ".join((f"{{\\c{act}}}{esc(x['t'])}{{\\r}}" if xi == wi else esc(x["t"])) for xi, x in enumerate(g))
            for a, b in outside_cards(st, en):
                ev(a, b, "Cap", c["y"], txt)
    for k in cards:
        bg = ass_color(cd.get("bg", "#000000"))
        lines.append(f"Dialogue: 3,{ts(k['s'])},{ts(k['e'])},Card,,0,0,0,,{{\\an7\\pos(0,0)\\p1\\bord0\\shad0\\c{bg}}}"
                     f"m 0 0 l {W} 0 {W} {H} 0 {H}{{\\p0}}")
        words = [{"t": x, "k": norm(x), "hot": norm(x) in want} for x in k["text"].split()]
        body = " ".join((f"{{\\c{acc}}}{esc(x['t'])}{{\\r}}" if x["hot"] else esc(x["t"])) for x in words)
        lines.append(f"Dialogue: 4,{ts(k['s'])},{ts(k['e'])},Card,,0,0,0,,{{\\pos({W // 2},{H // 2})\\an5\\fad(60,0)}}{body}")
    if title and hk.get("show", True):
        t = title if hk["case"] == "none" else caps(title, hk["case"])
        ev(0, min(hk["seconds"], main_dur), "Hook", hk["y"], "{\\fad(150,200)}" + esc(t), 1)
    if name and nt.get("show"):
        ev(nt["from"], min(nt["from"] + nt["seconds"], main_dur), "Name", nt["y"], "{\\fad(200,200)}" + esc(name), 1)
    if ec.get("show", True):
        ev(main_dur, total, "End", ec["y"], "{\\fad(300,0)}" + esc(ec["text"]), 2)
    Path(path).write_text("\n".join(lines) + "\n", encoding="utf-8-sig")


# ---------- render ----------
def render(src, a, b, out, title="", name="", transcript=None, track=0, test=False, log=print, extra=None):
    extra = extra or {}
    st = load_style()
    W, H = st["size"]
    fps = st["fps"]
    jc, rf, ec, au = st["jump_cuts"], st["reframe"], st["end_card"], st["audio"]
    transcript = transcript or str(KIT / "work/culto.json")
    words = words_in(transcript, a, b)
    spans, spoken = keep_spans(words, st, a, b)
    if test:
        acc, cut = 0.0, []
        for s, e in spans:
            if acc >= 15:
                break
            e = min(e, s + 15 - acc)
            cut.append([s, e])
            acc += e - s
        spans = cut
    if not spans:
        sys.exit("nenhuma fala encontrada nesse trecho")
    pr = json.loads(subprocess.check_output(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
                                             "stream=width,height", "-of", "json", src]))["streams"][0]
    SW, SH = pr["width"], pr["height"]
    log(f"{len(spans)} parte(s) de fala, {sum(e - s for s, e in spans):.1f}s de {b - a:.1f}s")
    xs, face_y, cover = face_track(src, a, spans[-1][1], rf["sample_fps"])
    layout = rf["layout"] if cover >= 0.4 else rf["fallback"]
    log(f"rosto em {cover * 100:.0f}% do trecho -> {layout}")
    ptimes, pxs = smooth_path(xs, spans[-1][1] - a, rf["smooth"])

    # output timeline + words remapped
    outw, t_out, seg_map = [], 0.0, []
    for s, e in spans:
        seg_map.append((s, e, t_out))
        for w in spoken:
            if w["s"] >= s - 0.01 and w["e"] <= e + 0.01:
                outw.append({"w": w["w"], "s": w["s"] - s + t_out, "e": w["e"] - s + t_out})
        t_out += e - s
    main_dur = t_out
    end_card = ec.get("show", True)
    card = ec["seconds"] if end_card else 0.0
    total = main_dur + card - ec["fade"] if end_card else main_dur

    def to_out(t):  # source seconds -> seconds in the clip (jump cuts removed)
        for s, e, t0 in seg_map:
            if t <= e:
                return t0 + max(0.0, t - s)
        return main_dur
    cards = []
    for k in extra.get("cartoes") or []:
        try:
            cs, ce = to_out(float(k["from"])), to_out(float(k["to"]))
        except (KeyError, ValueError, TypeError):
            continue
        if k.get("text") and ce - cs >= 0.3:
            cards.append({"s": cs, "e": min(ce, cs + st.get("cards", {}).get("max_seconds", 3.0)), "text": k["text"]})

    fv, fa = [], []
    n = len(spans)
    fv.append(f"[0:v:0]split={n}" + "".join(f"[s{i}]" for i in range(n)) if n > 1 else "[0:v:0]null[s0]")
    fa.append(f"[0:a:{track}]asplit={n}" + "".join(f"[q{i}]" for i in range(n)) if n > 1 else f"[0:a:{track}]anull[q0]")
    for i, (s, e) in enumerate(spans):
        rs, re_ = s - a, e - a
        if layout == "crop":
            z = rf.get("zoom", 1.0) * (jc["punch_in"] if jc["punch_every"] and i % jc["punch_every"] == 1 else 1.0)
            ch = SH / z
            cw = ch * W / H
            xpx = np.clip(pxs * SW - cw / 2, 0, SW - cw)
            fy = face_y * SH
            y = float(np.clip(fy - st["reframe"]["face_y"] * ch, 0, SH - ch)) if z > 1 else 0.0
            crop = f"crop=w={cw:.0f}:h={ch:.0f}:x='{x_expr(ptimes, xpx, rs, re_)}':y={y:.0f}"
            fv.append(f"[s{i}]trim=start={rs:.3f}:end={re_:.3f},{crop},setpts=PTS-STARTPTS,"
                      f"scale={W}:{H}:flags=lanczos,setsar=1,fps={fps},format=yuv420p[v{i}]")
        else:
            fv.append(f"[s{i}]trim=start={rs:.3f}:end={re_:.3f},setpts=PTS-STARTPTS,fps={fps},format=yuv420p[v{i}]")
        d = re_ - rs
        fd = min(jc["fade"], d / 4)
        fa.append(f"[q{i}]atrim=start={rs:.3f}:end={re_:.3f},asetpts=PTS-STARTPTS,aresample=48000,"
                  f"afade=t=in:d={fd:.3f},afade=t=out:st={d - fd:.3f}:d={fd:.3f}[a{i}]")
    fv.append("".join(f"[v{i}]" for i in range(n)) + f"concat=n={n}:v=1:a=0[mv0]")
    if layout != "crop":
        fv.append(f"[mv0]split[bg0][fg0];[bg0]scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H},"
                  f"boxblur=30:2,eq=brightness=-0.12[bg1];[fg0]scale={W}:-2[fg1];[bg1][fg1]overlay=0:(H-h)/2,"
                  f"setsar=1,format=yuv420p,settb=1/{fps},setpts=N/{fps}/TB[mv]")
    else:
        fv.append("[mv0]settb=1/{0},setpts=N/{0}/TB[mv]".format(fps))
    grade = (st.get("look") or {}).get("filter")
    fv.append(f"[mv]{grade}[mvg]" if grade else "[mv]null[mvg]")
    fa.append("".join(f"[a{i}]" for i in range(n)) + f"concat=n={n}:v=0:a=1,"
              f"loudnorm=I={au['lufs']}:TP={au['true_peak']}:LRA=9,aresample=48000,"
              f"afade=t=out:st={max(0, main_dur - 0.25):.3f}:d=0.25,apad=whole_dur={total:.3f}[aout]")
    if end_card:
        bgc = ec["bg"].lstrip("#")
        logo_w = ec["logo_width"]
        fv.append(f"color=c=0x{bgc}:s={W}x{H}:r={fps}:d={card:.3f},format=yuv420p[cbg];"
                  f"[1:v]scale={logo_w}:-1,format=rgba[logo];[cbg][logo]overlay=(W-w)/2:H*0.42-h/2:shortest=1,"
                  f"format=yuv420p,setsar=1,settb=1/{fps},setpts=N/{fps}/TB[card]")
        fv.append(f"[mvg][card]xfade=transition=fade:duration={ec['fade']:.3f}:offset={main_dur - ec['fade']:.3f}[vx]")
    else:
        fv.append("[mvg]null[vx]")
    tmp = Path(tempfile.mkdtemp(prefix="ideclip_", dir=str(KIT / "work")))
    ass = tmp / "c.ass"
    build_ass(st, outw, main_dur, total, title, name, ass, extra.get("enfase") or [], cards)
    rel = ass.relative_to(KIT).as_posix()
    fv.append(f"[vx]ass=filename={rel}:fontsdir=assets/fonts[vout]")
    t_end = spans[-1][1] + 0.5
    logo = ["-loop", "1", "-i", str(KIT / ec["logo"])] if end_card else []
    cmd = ["ffmpeg", "-hide_banner", "-y", "-ss", f"{a:.3f}", "-to", f"{t_end:.3f}", "-i", src, *logo,
           "-filter_complex", ";".join(fv + fa), "-map", "[vout]", "-map", "[aout]",
           "-c:v", "libx264", "-preset", st["video"]["preset"], "-crf", str(st["video"]["crf"]), "-pix_fmt", "yuv420p",
           "-r", str(fps), "-c:a", "aac", "-b:a", "192k", "-t", f"{total:.3f}", "-movflags", "+faststart", str(out)]
    Path(out).parent.mkdir(parents=True, exist_ok=True)
    log(f"renderizando {total:.0f}s...")
    r = subprocess.run(cmd, cwd=str(KIT), capture_output=True, text=True, encoding="utf-8", errors="replace")
    if r.returncode:
        (tmp / "ffmpeg.txt").write_text(r.stderr, encoding="utf-8")
        (tmp / "graph.txt").write_text(";\n".join(fv + fa), encoding="utf-8")
        sys.exit("ffmpeg falhou: " + r.stderr[-1200:])
    for f in tmp.iterdir():
        f.unlink()
    tmp.rmdir()
    info = {"source": src, "from": a, "to": b, "spans": spans, "layout": layout, "duration": round(total, 2),
            "title": title, "words": len(outw), "cards": cards, "enfase": extra.get("enfase") or []}
    side = KIT / "work/clips" / (Path(out).stem + ".json")  # details for Claude, kept out of the editor's folder
    side.parent.mkdir(parents=True, exist_ok=True)
    side.write_text(json.dumps(info, ensure_ascii=False, indent=1), encoding="utf-8")
    log(f"pronto: {out} ({total:.0f}s)")
    return info


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("source")
    ap.add_argument("start", type=float)
    ap.add_argument("end", type=float)
    ap.add_argument("out")
    ap.add_argument("--title", default="")
    ap.add_argument("--name", default="")
    ap.add_argument("--transcript")
    ap.add_argument("--track", type=int, default=0)
    ap.add_argument("--test", action="store_true")
    ap.add_argument("--extra", help='JSON: {"enfase": ["palavra"], "cartoes": [{"from": s, "to": s, "text": "..."}]}')
    x = ap.parse_args()
    render(x.source, x.start, x.end, x.out, x.title, x.name, x.transcript, x.track, x.test,
           extra=json.loads(x.extra) if x.extra else None)
