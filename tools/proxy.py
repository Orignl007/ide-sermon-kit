"""Small preview copy of the sermon for the app's player (360p, fast to seek). Browsers can't play OBS .mkv files.

  py tools\\proxy.py <video> <from s> <to s> [--out work\\proxy.mp4]

Writes the proxy and <out>.json {"offset": from}: player time + offset = source time.
"""
import sys as _s; _s.stdout.reconfigure(errors="replace")
import argparse, json, subprocess
from pathlib import Path

ap = argparse.ArgumentParser()
ap.add_argument("video")
ap.add_argument("start", type=float)
ap.add_argument("end", type=float)
ap.add_argument("--out", default="work/proxy.mp4")
ap.add_argument("--track", type=int, default=0)
a = ap.parse_args()
Path(a.out).parent.mkdir(parents=True, exist_ok=True)
subprocess.run(["ffmpeg", "-v", "error", "-stats", "-y", "-ss", f"{a.start:.3f}", "-to", f"{a.end:.3f}", "-i", a.video,
                "-map", "0:v:0", "-map", f"0:a:{a.track}", "-vf", "scale=-2:360,fps=30", "-c:v", "libx264",
                "-preset", "veryfast", "-crf", "30", "-g", "30", "-c:a", "aac", "-b:a", "96k", "-ac", "2",
                "-movflags", "+faststart", a.out], check=True)
Path(a.out).with_suffix(".json").write_text(json.dumps({"offset": a.start, "source": a.video}), encoding="utf-8")
print("proxy pronto:", a.out)
