"""Render the finished sermon video from a plan.

  py tools\\render.py work\\plan.json            full render (~0.5-1x the sermon's length on a normal PC)
  py tools\\render.py work\\plan.json --test     ~1 min check: intro join + 20 s ... last 20 s + outro join

plan.json:
  {"source": "E:/Gravacoes AD IDE/2026-12-06 19-41-17.mkv",
   "start": 2472.0, "end": 5103.5,            # sermon start/end in source seconds
   "cuts": [[3600.0, 3655.2]],                # parts to remove inside (gaps between Midas pairs, approved doubts)
   "audio_track": 0,                          # optional, OBS can record several tracks
   "transcript": "work/culto.json",           # optional: also writes subtitles (.srt) for the final video
   "out": "C:/Users/<you>/Videos/Sermoes IDE/2026-12-06 Titulo.mp4"}
Intro and outro come from kit.json (assets/intro.mp4 by default). "hook": an optional 8-25 s 16:9 opening
(tools/clipv3.py --variant hook) played before the intro, hard cut into it.

Joins: intro -> sermon is a J-cut (the sermon's sound fades in under the last 2 s of the intro while the picture
cross-fades over the last 1 s); sermon -> outro mirrors it (L-cut). Inner cuts are plain cuts with 15 ms fades.
The sermon's audio is levelled to YouTube loudness (-16 LUFS). Output 1920x1080, 30 fps, H.264 CRF 23, AAC 192k.
Audio and video are rendered in separate passes and then joined: one pass can drop audio on long files.
"""
import sys as _s; _s.stdout.reconfigure(errors="replace")
import json, subprocess, sys
from pathlib import Path

KIT = Path(__file__).resolve().parent.parent
FPS, XV, XA, MICRO = 30, 1.0, 2.0, 0.015
PRE = XA - XV


def probe_dur(p):
    return float(subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "format=duration",
                                          "-of", "csv=p=0", str(p)]).decode().strip())


def keeps_from(plan, test=False):
    s, e = float(plan["start"]), float(plan["end"])
    if test:
        return [(s, s + 20), (e - 20, e)]
    ks, cur = [], s
    for a, b in sorted((float(a), float(b)) for a, b in plan.get("cuts", [])):
        if b <= cur or a >= e:
            continue
        if a > cur:
            ks.append((cur, a))
        cur = max(cur, b)
    if cur < e:
        ks.append((cur, e))
    return ks


def kit_asset(key):
    cfg = json.loads((KIT / "kit.json").read_text(encoding="utf-8"))
    p = Path(cfg[key])
    return str(p if p.is_absolute() else KIT / p)


def build(plan, test=False):
    keeps = keeps_from(plan, test)
    n = len(keeps)
    tr = int(plan.get("audio_track", 0))
    intro, outro = plan.get("intro") or kit_asset("intro"), plan.get("outro") or kit_asset("outro")
    args, fv, fa = ["ffmpeg", "-hide_banner", "-y"], [], []
    norm_v = f"fps={FPS},scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:-1:-1,setsar=1,format=yuv420p,settb=AVTB"
    norm_a = "aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo"
    pre_in = min(PRE, keeps[0][0])
    post = min(PRE, max(0.0, probe_dur(plan["source"]) - keeps[-1][1]))
    xv_in, xv_out = XA - pre_in, XA - post
    s0, e0 = keeps[0][0] - pre_in, keeps[-1][1] + post
    args += ["-ss", f"{s0:.3f}", "-to", f"{e0:.3f}", "-i", plan["source"]]
    fv.append(f"[0:v:0]split={n}" + "".join(f"[sv{i}]" for i in range(n)) if n > 1 else "[0:v:0]null[sv0]")
    fa.append(f"[0:a:{tr}]asplit={n}" + "".join(f"[sa{i}]" for i in range(n)) if n > 1 else f"[0:a:{tr}]anull[sa0]")
    vl, al = [], []
    for i, (a, b) in enumerate(keeps):
        ia = a - pre_in if i == 0 else a
        ib = b + post if i == n - 1 else b
        d = ib - ia
        fv.append(f"[sv{i}]trim=start={a - s0:.3f}:end={b - s0:.3f},setpts=PTS-STARTPTS,{norm_v}[v{i}]")
        fa.append(f"[sa{i}]atrim=start={ia - s0:.3f}:end={ib - s0:.3f},asetpts=PTS-STARTPTS[t{i}]")
        af = [norm_a]
        if i > 0:
            af.append(f"afade=t=in:d={MICRO}")
        if i < n - 1:
            af.append(f"afade=t=out:st={d - MICRO:.3f}:d={MICRO}")
        fa.append(f"[t{i}]{','.join(af)},asetpts=PTS-STARTPTS[a{i}]")
        vl.append(f"[v{i}]")
        al.append(f"[a{i}]")
    lv = sum(b - a for a, b in keeps)
    args += ["-i", intro, "-i", outro]
    di, do = probe_dur(intro), probe_dur(outro)
    fv.append(f"{''.join(vl)}concat=n={n}:v=1:a=0[mv]")
    fa.append(f"{''.join(al)}concat=n={n}:v=0:a=1,loudnorm=I=-16:TP=-1.5:LRA=11,{norm_a}[ma]")
    fv += [f"[1:v]{norm_v}[iv]", f"[2:v]{norm_v}[ov]"]
    fa += [f"[1:a]{norm_a}[ia]", f"[2:a]{norm_a}[oa]"]
    off1 = di - xv_in
    off2 = off1 + lv - xv_out
    fv.append(f"[iv][mv]xfade=transition=fade:duration={xv_in:.3f}:offset={off1:.3f}[vx1]")
    fv.append(f"[vx1][ov]xfade=transition=fade:duration={xv_out:.3f}:offset={off2:.3f}[vout]")
    fa.append(f"[ia][ma]acrossfade=d={XA}:c1=qsin:c2=qsin[ax1]")
    fa.append(f"[ax1][oa]acrossfade=d={XA}:c1=qsin:c2=qsin[aout]")
    dh = 0.0
    if plan.get("hook") and Path(plan["hook"]).exists():  # the opening hook, then a hard cut into the intro
        args += ["-i", plan["hook"]]
        dh = probe_dur(plan["hook"])
        fv[-1] = fv[-1].replace("[vout]", "[vmain]")
        fa[-1] = fa[-1].replace("[aout]", "[amain]")
        fv += [f"[3:v]{norm_v},trim=duration={dh:.3f}[hv]", f"[vmain]settb=AVTB,fps={FPS}[vm2]", "[hv][vm2]concat=n=2:v=1:a=0[vout]"]
        fa += [f"[3:a]{norm_a},volume=-2dB,atrim=duration={dh:.3f},afade=t=out:st={max(0, dh - 0.04):.3f}:d=0.04[ha]",
               "[ha][amain]concat=n=2:v=0:a=1[aout]"]
    out = plan["out"]
    if test:
        out = str(Path(out).with_name(Path(out).stem + "_TESTE.mp4"))
    va, aa = out + ".v.mp4", out + ".a.m4a"
    cmds = [
        args + ["-filter_complex", ";".join(fa), "-map", "[aout]", "-c:a", "aac", "-b:a", "192k", aa],
        args + ["-filter_complex", ";".join(fv), "-map", "[vout]", "-an", "-c:v", "libx264", "-preset", "medium",
                "-crf", "23", "-profile:v", "high", "-pix_fmt", "yuv420p", "-maxrate", "10M", "-bufsize", "20M",
                "-r", str(FPS), va],
        ["ffmpeg", "-hide_banner", "-y", "-i", va, "-i", aa, "-map", "0:v", "-map", "1:a", "-c", "copy",
         "-movflags", "+faststart", out],
    ]
    total = dh + di + lv + do - xv_in - xv_out
    return cmds, out, total, keeps, dh + off1 + xv_in


def srt(transcript, keeps, t_class, path):
    """Subtitles for the final video: each transcript segment shifted from source time to output time."""
    segs = json.loads(Path(transcript).read_text(encoding="utf-8"))
    ts = lambda t: f"{int(t // 3600):02d}:{int(t % 3600 // 60):02d}:{int(t % 60):02d},{int(t * 1000 % 1000):03d}"
    lines, k, base = [], 1, t_class
    for a, b in keeps:
        for s in segs:
            if s["end"] <= a or s["start"] >= b:
                continue
            st, en = base + max(s["start"], a) - a, base + min(s["end"], b) - a
            lines += [str(k), f"{ts(st)} --> {ts(en)}", s["text"], ""]
            k += 1
        base += b - a
    Path(path).write_text("\n".join(lines), encoding="utf-8")


if __name__ == "__main__":
    plan = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
    test = "--test" in sys.argv
    cmds, out, total, keeps, t_class = build(plan, test)
    print(f"{len(keeps)} part(s), expected length {total / 60:.1f} min -> {out}", flush=True)
    Path(out).parent.mkdir(parents=True, exist_ok=True)
    for c in cmds:
        r = subprocess.run(c, capture_output=True, text=True, encoding="utf-8", errors="replace")
        if r.returncode:
            sys.exit(r.stderr[-1500:])
    for f in (cmds[2][4], cmds[2][6]):
        Path(f).unlink(missing_ok=True)
    got = probe_dur(out)
    print(f"rendered {out}  {got / 60:.1f} min" + ("" if abs(got - total) < 3 else f"  WARNING: expected {total / 60:.1f} min"))
    if plan.get("transcript") and not test:
        srt(plan["transcript"], keeps, t_class, Path(out).with_suffix(".srt"))
        print("subtitles", Path(out).with_suffix(".srt"))
