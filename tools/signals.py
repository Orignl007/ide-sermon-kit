"""Signals beyond the words: how the sermon SOUNDS and LOOKS, per transcript segment.

  py tools\\signals.py <video> <transcript base, e.g. work\\culto> [--track 0]

Reads <base>.json (from transcribe.py) and writes:
  <base>.signals.json   per segment: loudness vs the sermon's median (dB), pace (words/s), pause before, crowd
                        reaction after (loud non-speech: amém, applause, laughter), face on screen + where
  <base>.sheet.txt      one line per segment for Claude to read when choosing cuts and clips, e.g.
                        [0:41:12-0:41:19] +6dB rápido REAÇÃO rosto  "E Deus não desistiu de você!"
Takes ~1-2 min per hour of sermon. Faces use the YuNet model in assets/models (OpenCV).
"""
import sys as _s; _s.stdout.reconfigure(errors="replace")
import argparse, json, os, subprocess, sys
from pathlib import Path
import numpy as np

KIT = Path(__file__).resolve().parent.parent
SR, WIN = 8000, 0.25          # audio rate for analysis, window (s)
FACE_FPS = 0.5                # one frame every 2 s is enough to know who is on screen


def hms(t):
    t = int(t)
    return f"{t // 3600}:{t % 3600 // 60:02d}:{t % 60:02d}"


def loudness(video, t0, t1, track):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-ss", str(t0), "-to", str(t1), "-i", video, "-map", f"0:a:{track}",
                          "-ac", "1", "-ar", str(SR), "-f", "s16le", "-"], capture_output=True, check=True).stdout
    a = np.frombuffer(raw, np.int16).astype(np.float32) / 32768
    n = int(SR * WIN)
    a = a[: len(a) // n * n].reshape(-1, n)
    return 20 * np.log10(np.sqrt((a ** 2).mean(1)) + 1e-6)          # dB per window, index = (t - t0) / WIN


def faces(video, t0, t1):
    """[(t, n_faces, x_center 0-1, face height 0-1)] every 1/FACE_FPS s."""
    os.environ.setdefault("OPENCV_LOG_LEVEL", "ERROR")
    import cv2
    w, h = 640, 360
    det = cv2.FaceDetectorYN.create(str(KIT / "assets/models/face_detection_yunet_2023mar.onnx"), "", (w, h), 0.7)
    p = subprocess.Popen(["ffmpeg", "-v", "error", "-ss", str(t0), "-to", str(t1), "-i", video, "-vf",
                          f"fps={FACE_FPS},scale={w}:{h}", "-f", "rawvideo", "-pix_fmt", "bgr24", "-"],
                         stdout=subprocess.PIPE)
    out, i = [], 0
    while True:
        buf = p.stdout.read(w * h * 3)
        if len(buf) < w * h * 3:
            break
        _, f = det.detect(np.frombuffer(buf, np.uint8).reshape(h, w, 3))
        t = t0 + i / FACE_FPS
        if f is None or not len(f):
            out.append((t, 0, None, 0.0))
        else:
            big = max(f, key=lambda r: r[2] * r[3])
            out.append((t, len(f), float((big[0] + big[2] / 2) / w), float(big[3] / h)))
        i += 1
    p.wait()
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("video")
    ap.add_argument("base")
    ap.add_argument("--track", type=int, default=0)
    a = ap.parse_args()
    segs = json.loads(Path(a.base + ".json").read_text(encoding="utf-8"))
    if not segs:
        sys.exit("empty transcript")
    t0, t1 = max(0.0, segs[0]["start"] - 2), segs[-1]["end"] + 4
    print("loudness...", flush=True)
    db = loudness(a.video, t0, t1, a.track)
    idx = lambda t: min(len(db) - 1, max(0, int((t - t0) / WIN)))
    speech = np.zeros(len(db), bool)
    for s in segs:
        speech[idx(s["start"]):idx(s["end"]) + 1] = True
    med = float(np.median(db[speech])) if speech.any() else float(np.median(db))
    print("faces...", flush=True)
    fc = faces(a.video, t0, t1)

    out, lines = [], []
    for i, s in enumerate(segs):
        st, en = s["start"], s["end"]
        seg_db = db[idx(st):idx(en) + 1]
        lvl = float(np.percentile(seg_db, 90) - med) if len(seg_db) else 0.0
        nw = max(1, len(s.get("words") or s["text"].split()))
        pace = nw / max(0.5, en - st)
        prev_end = segs[i - 1]["end"] if i else st
        pause = max(0.0, st - prev_end)
        # reaction: loud NON-speech right after the segment (congregation: amém, glória, palmas, risos)
        nxt = segs[i + 1]["start"] if i + 1 < len(segs) else en + 4
        gap = db[idx(en) + 1: idx(min(nxt, en + 6))]
        react = float(np.percentile(gap, 90) - med) if len(gap) >= 4 else -99.0
        fs = [f for f in fc if st - 1 <= f[0] <= en + 1]
        face = sum(1 for f in fs if f[1]) / len(fs) if fs else 0.0
        xs = [f[2] for f in fs if f[2] is not None]
        rec = {"i": i, "start": st, "end": en, "level_db": round(lvl, 1), "pace": round(pace, 2),
               "pause_before": round(pause, 2), "reaction_db": round(react, 1), "face": round(face, 2),
               "face_x": round(float(np.median(xs)), 3) if xs else None}
        out.append(rec)
        tags = [f"{lvl:+.0f}dB"]
        if pace > 3.6:
            tags.append("rápido")
        elif pace < 1.6:
            tags.append("lento")
        if pause > 1.5:
            tags.append(f"pausa{pause:.0f}s")
        if react > -3:
            tags.append("REAÇÃO")
        tags.append("rosto" if face >= 0.5 else "sem-rosto")
        lines.append(f"[{hms(st)}-{hms(en)}] {' '.join(tags)}  \"{s['text']}\"")
    Path(a.base + ".signals.json").write_text(json.dumps({"median_db": med, "segments": out, "faces": fc},
                                                         ensure_ascii=False), encoding="utf-8")
    head = ("# Folha da pregação: tempo, volume vs a média (+dB = mais forte), ritmo, pausa antes, REAÇÃO = "
            "barulho da igreja logo depois (amém, palmas, risos), rosto = pregador na tela.\n")
    Path(a.base + ".sheet.txt").write_text(head + "\n".join(lines), encoding="utf-8")
    nreact = sum(1 for r in out if r["reaction_db"] > -3)
    print(f"done: {len(out)} segments, {nreact} with a reaction, faces in "
          f"{sum(1 for f in fc if f[1]) * 100 // max(1, len(fc))}% of frames -> {a.base}.sheet.txt")


if __name__ == "__main__":

    main()
