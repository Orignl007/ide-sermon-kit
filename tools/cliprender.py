"""Render a planned clip (engine v3) with Remotion, then level the audio for phones.

  py tools\\cliprender.py work\\clips\\<slug> <out.mp4> [--still 2.5]   (--still: one frame as a PNG, for checks)

props.json = edit.json + the look (style/clips.json "v3") + real files for every sound. Sounds are names
("whoosh", "hit", "music"); each name maps to file patterns in v3.sounds, searched in the asset folders in order:
work/local.json "asset_dirs" (this PC only: e.g. Phill's Epidemic folder), then the kit's assets/. The files a clip
uses are copied into its own folder, which is Remotion's public dir.
"""
import sys as _s; _s.stdout.reconfigure(errors="replace")
import argparse, hashlib, json, shutil, subprocess, sys, time
from pathlib import Path

KIT = Path(__file__).resolve().parent.parent
CLIPS = KIT / "clips"
sys.path.insert(0, str(KIT / "tools"))


def v3():
    return json.loads((KIT / "style/clips.json").read_text(encoding="utf-8")).get("v3", {})


def asset_dirs():
    out = []
    loc = KIT / "work/local.json"
    if loc.exists():
        out += [Path(p) for p in json.loads(loc.read_text(encoding="utf-8")).get("asset_dirs", [])]
    return out + [KIT / "assets"]


def resolve(name, salt, cfg):
    pats = cfg.get("sounds", {}).get(name) or [name]
    hits = []
    for d in asset_dirs():  # first folder, first pattern that has files (patterns are in order of preference)
        for p in pats:
            hits = sorted(x for x in d.glob(p) if x.is_file())
            if hits:
                break
        if hits:
            break
    if not hits:
        return None
    return hits[int(hashlib.md5(salt.encode()).hexdigest(), 16) % len(hits)]


def props(job, cfg):
    e = json.loads((job / "edit.json").read_text(encoding="utf-8"))
    if e.get("variant") == "hook":
        import clipplan
        cfg = clipplan.hook_v3(cfg)
    if not e.get("voice_live"):  # an older edit: one voice file built from the segments
        import clipplan
        clipplan.build_voice(job, e)
        e["voice"] = "voice.wav"
    pub = job / "assets"
    pub.mkdir(exist_ok=True)

    def place(p):
        if not p:
            return None
        dst = pub / (hashlib.md5(str(p).encode()).hexdigest()[:8] + p.suffix.lower())
        if not dst.exists():
            shutil.copy2(p, dst)
        return dst.relative_to(job).as_posix()
    for i, x in enumerate(e["sfx"]):
        x["file"] = x.get("file") or place(resolve(x["sound"], f"{job.name}{i}{x['sound']}", cfg))
    if e.get("music") and not e["music"].get("file"):
        pick = e["music"].get("pick")
        src = Path(pick) if pick and Path(pick).is_file() else resolve(e["music"]["sound"], job.name, cfg)
        e["music"]["file"] = place(src)
        e["music"]["src"] = src.name if src else None
    for x in e.get("blocks") or []:  # Ajustar: a sound picked from the library ("lib/<id>") is copied next to the clip
        if str(x.get("file", "")).startswith("lib/"):
            import sfxlib
            lp = sfxlib.path_of(x["file"][4:])
            x["file"] = place(Path(lp)) if lp else None
    if e.get("blocks"):
        e["blocks"] = [x for x in e["blocks"] if x.get("file")]
    look = json.loads(json.dumps(cfg["look"]))
    for f in look["fonts"]:
        f["file"] = place(KIT / f["file"])
    e["look"] = look
    (job / "props.json").write_text(json.dumps(e, ensure_ascii=False), encoding="utf-8")
    return e


def durations(job, files):
    """Seconds of each audio file (job-relative), cached in <job>/durs.json."""
    cache_p = job / "durs.json"
    try:
        cache = json.loads(cache_p.read_text(encoding="utf-8"))
    except Exception:
        cache = {}
    for f in files:
        if f and f not in cache and (job / f).is_file():
            try:
                cache[f] = round(float(subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "format=duration",
                                                                "-of", "csv=p=0", str(job / f)], timeout=20).strip()), 3)
            except Exception:
                pass
    cache_p.write_text(json.dumps(cache), encoding="utf-8")
    return cache


def concurrency():
    """Remotion tabs at once: half the CPU threads, but ~2.5 GB of RAM each (an 8 GB PC gets 3, not 6)."""
    import ctypes, os

    class MS(ctypes.Structure):
        _fields_ = [("l", ctypes.c_ulong), ("load", ctypes.c_ulong), ("total", ctypes.c_ulonglong)] +                    [(n, ctypes.c_ulonglong) for n in ("avail", "tp", "ap", "tv", "av", "ae")]
    try:
        m = MS(); m.l = ctypes.sizeof(MS)
        ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(m))
        ram = m.total / 2 ** 30
    except Exception:
        ram = 8
    return max(1, min((os.cpu_count() or 4) // 2, int(ram // 2.5)))


def npx():
    return shutil.which("npx.cmd") or shutil.which("npx") or "npx"


def render(job, out, still=None, log=print):
    job, cfg = Path(job).resolve(), v3()
    e = props(job, cfg)
    need = max((g["src_out"] for g in e.get("segments") or []), default=0)
    try:
        have = float(subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0",
                                              str(job / e["source"]["file"])], timeout=20).strip())
    except Exception:
        have = 0
    if have and have < need - 0.2:  # the picture would freeze where the source cut ends
        sys.exit(f"src.mp4 has {have:.1f}s but the plan needs {need:.1f}s: plan the clip again (clipplan.py)")
    t0 = time.time()
    base = [npx(), "remotion"]
    common = ["src/index.ts", "Clip", f"--props={job / 'props.json'}", f"--public-dir={job}", "--log=error"]
    if still is None:
        common.append(f"--concurrency={concurrency()}")
    if still is not None:
        cmd = base + ["still", *common[:2], str(out), f"--frame={int(still * e['fps'])}", *common[2:]]
        subprocess.run(cmd, cwd=str(CLIPS), check=True, shell=False)
        return out
    raw = job / "raw.mp4"
    cmd = base + ["render", *common[:2], str(raw), "--codec=h264", "--crf=18", "--audio-codec=aac", *common[2:]]
    subprocess.run(cmd, cwd=str(CLIPS), check=True)
    lufs, tp = cfg.get("audio", {}).get("lufs", -14), cfg.get("audio", {}).get("true_peak", -1.5)
    # two-pass loudness: measure, then apply exactly
    m = subprocess.run(["ffmpeg", "-hide_banner", "-i", str(raw), "-af", f"loudnorm=I={lufs}:TP={tp}:LRA=7:print_format=json",
                        "-f", "null", "-"], capture_output=True, text=True, encoding="utf-8", errors="replace").stderr
    js = json.loads(m[m.rindex("{"):m.rindex("}") + 1])
    ln = (f"loudnorm=I={lufs}:TP={tp}:LRA=7:measured_I={js['input_i']}:measured_TP={js['input_tp']}:"
          f"measured_LRA={js['input_lra']}:measured_thresh={js['input_thresh']}:offset={js['target_offset']}:linear=true")
    Path(out).parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(raw), "-c:v", "copy", "-af", ln + ",aresample=48000",
                    "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", str(out)], check=True)
    raw.unlink()
    log(f"pronto: {out} ({e['duration']:.0f}s, {time.time() - t0:.0f}s de render)")
    return out


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("job"); ap.add_argument("out"); ap.add_argument("--still", type=float)
    x = ap.parse_args()
    render(x.job, x.out, x.still)
