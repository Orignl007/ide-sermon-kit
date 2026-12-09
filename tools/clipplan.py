"""Plan one vertical clip (engine v3): writes work/clips/<slug>/ with src.mp4, voice.wav and edit.json.
The Remotion project in clips/ renders edit.json (tools/cliprender.py does both steps).

  py tools\\clipplan.py <source video> <from s> <to s> <slug> [--title ..] [--name ..] [--transcript work\\culto.json]
                        [--track 0] [--extra '{"enfase": [...], "cartoes": [...], "radio": [...], "pb": [...]}']

What it decides (every look number comes from style/clips.json "v3"):
  1. Cuts that never clip a word: Whisper's word edges are widened to where the voice really starts and fades
     (audio energy), then each pause is cut at its quietest 10 ms, keeping a short natural breath.
  2. Face tracking: the preacher's face path (YuNet) becomes camera keyframes; most of the clip holds one framing,
     a slow push-in only on the emphasis moments (no in-out zoom pumping).
  3. Voice: the kept speech as one wav, with "radio" (band-pass) on the chosen lines.
  4. Events for Remotion: words (with emphasis), cards, flashes, B&W, sound effects and the music bed.
"""
import sys as _s; _s.stdout.reconfigure(errors="replace")
import argparse, json, re, shutil, subprocess, sys, wave
from pathlib import Path
import numpy as np

KIT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(KIT / "tools"))
import clip as C  # words_in, face_track, smooth_path, norm, load_style

SR = 16000


def style():
    """style/clips.json + what this PC learned from the editor's fine-tunes (tools/learn.py)."""
    import learn
    st = C.load_style()
    v3, fixes = learn.merged_v3(st.get("v3", {}))
    v3["_word_fixes"] = fixes
    return st, v3


# ---------- audio ----------
def load_audio(src, a, b, track):
    raw = subprocess.check_output(["ffmpeg", "-v", "error", "-ss", f"{a:.3f}", "-to", f"{b:.3f}", "-i", src,
                                   "-map", f"0:a:{track}", "-ac", "1", "-ar", str(SR), "-f", "s16le", "-"])
    return np.frombuffer(raw, np.int16).astype(np.float32) / 32768.0


def rms_10ms(x):
    n = len(x) // 160
    return np.sqrt((x[:n * 160].reshape(n, 160) ** 2).mean(1) + 1e-12)


def snap_spans(words, env, a, b, v3):
    """words in source seconds; env = 10 ms RMS from time a. Returns keep spans [s, e] in source seconds."""
    floor = float(np.percentile(env, 10))
    speech = float(np.percentile(env, 70))
    thr = floor + (speech - floor) * v3.get("voice_threshold", 0.18)
    t2i = lambda t: int(np.clip((t - a) * 100, 0, len(env) - 1))
    i2t = lambda i: a + i / 100.0

    def true_end(t, limit):  # walk forward while the voice is still sounding
        i, j = t2i(t), t2i(limit)
        while i < j and env[i] > thr:
            i += 1
        return i2t(i)

    def true_start(t, limit):  # walk back while there is already voice
        i, j = t2i(t), t2i(limit)
        while i > j and env[i - 1] > thr:
            i -= 1
        return i2t(i)

    min_gap, breath_out, breath_in = v3.get("min_gap", 0.30), v3.get("tail", 0.12), v3.get("lead", 0.07)
    spans, cur_s = [], None
    for k, w in enumerate(words):
        nxt = words[k + 1] if k + 1 < len(words) else None
        ws = true_start(w["s"], max(a, w["s"] - 0.35)) if cur_s is None else None
        if cur_s is None:
            cur_s = max(a, ws - breath_in)
        we = true_end(w["e"], min(b, w["e"] + 0.45) if not nxt else min(nxt["s"], w["e"] + 0.45))
        if nxt is None:
            spans.append([cur_s, min(b, we + breath_out + 0.15)])
            break
        ns = true_start(nxt["s"], max(we, nxt["s"] - 0.35))
        if ns - we >= min_gap:  # a real pause: cut it at its quietest points, keep a short breath on each side
            lo_out, hi_out = we + 0.03, min(we + breath_out + 0.08, ns - 0.05)
            lo_in, hi_in = max(lo_out + 0.02, ns - breath_in - 0.06), ns - 0.02
            cut_out = we + breath_out if hi_out <= lo_out else i2t(t2i(lo_out) + int(np.argmin(env[t2i(lo_out):t2i(hi_out) + 1])))
            cut_in = ns - breath_in if hi_in <= lo_in else i2t(t2i(lo_in) + int(np.argmin(env[t2i(lo_in):t2i(hi_in) + 1])))
            spans.append([cur_s, max(cut_out, we + 0.04)])
            cur_s = min(cut_in, ns - 0.02)
    out = []
    for s, e in spans:
        if out and s - out[-1][1] < 0.05:
            out[-1][1] = e
        elif e - s >= 0.2:
            out.append([round(s, 3), round(e, 3)])
    return out


def write_voice(src, a, end, track, job, v3):
    """The source audio of the whole range, twice: clean (voice_full.wav) and band-passed 'radio' (voice_radio.wav).
    Remotion plays the kept segments out of these, so cut and radio edits show live in the editor."""
    rf = v3.get("radio_fx", {})
    base = ["ffmpeg", "-v", "error", "-y", "-ss", f"{a:.3f}", "-to", f"{end:.3f}", "-i", src, "-map", f"0:a:{track}",
            "-ac", "2", "-ar", "48000", "-c:a", "pcm_s16le"]
    subprocess.run(base + [str(job / "voice_full.wav")], check=True)
    subprocess.run(base[:-4] + ["-af", f"highpass=f={rf.get('hp', 450)}:p=2,lowpass=f={rf.get('lp', 2800)}:p=2,"
                                f"acompressor=threshold=-20dB:ratio=4,volume={rf.get('gain_db', 4)}dB",
                                "-ac", "2", "-ar", "48000", "-c:a", "pcm_s16le", str(job / "voice_radio.wav")], check=True)


def build_voice(job, edit):
    """voice.wav = the kept segments of voice_full.wav (8 ms fades), with voice_radio.wav swapped in on the radio
    ranges (clip seconds). Runs in about a second, so the editor rebuilds it after every cut/radio change."""
    job = Path(job)
    seg, n = edit["segments"], len(edit["segments"])
    fa = []
    for k, name in ((0, "c"), (1, "r")):
        fa.append(f"[{k}:a]asplit={n}" + "".join(f"[{name}{i}]" for i in range(n)) if n > 1 else f"[{k}:a]anull[{name}0]")
        for i, g in enumerate(seg):
            d = g["src_out"] - g["src_in"]
            f = min(0.008, d / 4)
            fa.append(f"[{name}{i}]atrim=start={g['src_in']:.3f}:end={g['src_out']:.3f},asetpts=PTS-STARTPTS,"
                      f"afade=t=in:d={f:.3f},afade=t=out:st={d - f:.3f}:d={f:.3f}[{name}{name}{i}]")
        fa.append("".join(f"[{name}{name}{i}]" for i in range(n)) + f"concat=n={n}:v=0:a=1[{name}all]")
    r = "+".join(f"between(t,{x['s']:.3f},{x['e']:.3f})" for x in edit.get("radio") or []) or "0"
    fa.append(f"[call]volume='1-min(1,{r})':eval=frame[cv]")
    fa.append(f"[rall]volume='min(1,{r})':eval=frame[rv]")
    fa.append("[cv][rv]amix=inputs=2:normalize=0[out]")
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(job / "voice_full.wav"), "-i", str(job / "voice_radio.wav"),
                    "-filter_complex", ";".join(fa), "-map", "[out]", "-c:a", "pcm_s16le", str(job / "voice.wav")], check=True)
    return job / "voice.wav"


def deep(base, over):
    """over merged into base (dicts recursively), base untouched."""
    out = dict(base)
    for k, v in (over or {}).items():
        out[k] = deep(out[k], v) if isinstance(v, dict) and isinstance(out.get(k), dict) else v
    return out


def hook_v3(v3):
    """The opening hook of the full sermon: 16:9, louder music, no B&W / radio (style/clips.json v3.hook)."""
    return deep(v3, {k: v for k, v in (v3.get("hook") or {}).items() if not k.startswith("_")})


# ---------- plan ----------
def plan(src, a, b, slug, title="", name="", transcript=None, track=0, extra=None, log=print, variant=""):
    st, v3 = style()
    extra = extra or {}
    if variant == "hook":
        v3 = hook_v3(v3)
        st = dict(st, size=v3["size"])
        extra = {k: v for k, v in extra.items() if k not in ("radio", "pb")}
    transcript = transcript or str(KIT / "work/culto.json")
    job = KIT / "work/clips" / slug
    job.mkdir(parents=True, exist_ok=True)
    fillers = {C.norm(f) for f in st.get("fillers", [])}
    words = [w for w in C.words_in(transcript, a, b) if C.norm(w["w"]) not in fillers]
    fx_ = v3.get("_word_fixes") or {}  # transcription fixes the editor made before
    for w in words:
        k = w["w"].strip(".,!?").lower()
        if k in fx_:
            w["w"] = w["w"].lower().replace(k, fx_[k])
    if not words:
        sys.exit("nenhuma fala nesse trecho")
    env = rms_10ms(load_audio(src, a, b + 0.6, track))
    spans = snap_spans(words, env, a, b + 0.6, v3)
    seg, t = [], 0.0
    for s, e in spans:
        seg.append({"src_in": round(s - a, 3), "src_out": round(e - a, 3), "at": round(t, 3)})
        t += e - s
    dur = round(t, 3)

    def to_out(x):  # source seconds -> clip seconds
        for s, e, g in zip([p[0] for p in spans], [p[1] for p in spans], seg):
            if x <= e:
                return g["at"] + max(0.0, x - s)
        return dur
    outw = []
    for w in words:
        if any(s - 0.02 <= w["s"] <= e for s, e in spans):
            outw.append({"w": w["w"], "s": round(to_out(w["s"]), 3), "e": round(to_out(w["e"]), 3)})
    log(f"{len(spans)} parte(s) de fala, {dur:.1f}s de {b - a:.1f}s")

    # face path -> camera keyframes (source pixels normalised 0..1)
    pr = json.loads(subprocess.check_output(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
                                             "stream=width,height", "-of", "json", src]))["streams"][0]
    xs, face_y, cover = C.face_track(src, a, spans[-1][1], st["reframe"]["sample_fps"])
    ptimes, pxs = C.smooth_path(xs, spans[-1][1] - a, v3.get("track_smooth", 1.2))
    cam = []
    for g, (s, e) in zip(seg, spans):
        for tt in np.arange(s - a, e - a, 0.5).tolist() + [e - a - 0.01]:
            x = float(np.interp(tt, ptimes, pxs)) if len(ptimes) else 0.5
            cam.append({"t": round(g["at"] + tt - (s - a), 3), "x": round(x, 4)})
    # extract the source range (no audio, keyframe every 0.5 s so Remotion seeks fast)
    # reuse the cut only if it is the same recording and covers this range (the slugs repeat every week, and a longer
    # range on an old cut freezes the picture where the old cut ends)
    s_end = round(spans[-1][1] + 0.5, 3)
    meta_p = job / "src.json"
    try:
        have = json.loads(meta_p.read_text(encoding="utf-8"))
    except Exception:
        have = {}
    same = (job / "src.mp4").exists() and have.get("source") == str(src) and abs(have.get("from", -1) - a) < 0.01 \
        and have.get("to", 0) >= s_end - 0.01
    if not same or extra.get("_fresh"):
        meta_p.unlink(missing_ok=True)
        (job / "durs.json").unlink(missing_ok=True)  # cached lengths of the old files
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", f"{a:.3f}", "-to", f"{s_end:.3f}", "-i", src,
                        "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "16", "-g", "15", "-pix_fmt", "yuv420p",
                        str(job / "src.mp4")], check=True)
        meta_p.write_text(json.dumps({"source": str(src), "from": a, "to": s_end}), encoding="utf-8")
    import director  # decides cards / emphasis / fx / sfx / music from the words + extra (style rules)
    ex = dict(extra)  # extra times are SOURCE seconds (as in the sheet); the director works in clip seconds
    for k in ("cartoes", "radio", "pb", "flash"):
        ex[k] = [dict(r, **{"from": round(to_out(float(r["from"])), 3), "to": round(to_out(float(r.get("to", r["from"]))), 3)})
                 for r in (extra.get(k) or []) if "from" in r]
    ev = director.direct(outw, dur, ex, v3, segments=seg, title=title)
    if variant == "hook":  # land on a hit going into the intro
        ev["sfx"].append({"t": round(max(0.0, dur - 0.12), 3), "sound": "boom", "gain_db": v3.get("end_boom_db", -8)})
    write_voice(src, a, spans[-1][1] + 0.5, track, job, v3)
    edit = {"version": 3, "fps": st["fps"], "size": st["size"], "duration": dur, "title": title, "name": name,
            "source": {"file": "src.mp4", "w": pr["width"], "h": pr["height"], "face_y": round(float(face_y), 4),
                       "face_cover": round(float(cover), 3)},
            "segments": seg, "shots": ev["shots"], "camera": cam, "words": ev["words"], "cards": ev["cards"], "fx": ev["fx"],
            "radio": ev["radio"], "sfx": ev["sfx"], "music": ev["music"], "voice": "voice.wav", "style": v3.get("look_id", "ide"),
            "from": a, "to": b, "spans": spans, "extra": extra, "words_all": outw, "variant": variant}
    (job / "edit.json").write_text(json.dumps(edit, ensure_ascii=False, indent=1), encoding="utf-8")
    (job / "edit.auto.json").write_text(json.dumps(edit, ensure_ascii=False), encoding="utf-8")  # learn.py compares
    build_voice(job, edit)
    log(f"plano: {job / 'edit.json'}")
    return job, edit


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("source"); ap.add_argument("start", type=float); ap.add_argument("end", type=float); ap.add_argument("slug")
    ap.add_argument("--title", default=""); ap.add_argument("--name", default="")
    ap.add_argument("--transcript"); ap.add_argument("--track", type=int, default=0); ap.add_argument("--extra")
    ap.add_argument("--variant", default="")
    x = ap.parse_args()
    plan(x.source, x.start, x.end, x.slug, x.title, x.name, x.transcript, x.track, json.loads(x.extra) if x.extra else None,
         variant=x.variant)
