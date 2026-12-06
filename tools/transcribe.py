"""Transcribe a recording (or one stretch of it) in Portuguese with faster-whisper.

  py tools\\transcribe.py <video> <out base, e.g. work\\culto> [--from 2400] [--to 5600] [--model small]

Writes <out>.json (segments + word timestamps, in SOURCE seconds) and <out>.txt ("[0:41:12] text" per line).
Runs on an NVIDIA GPU when one works, otherwise on the CPU (int8). On a CPU the "small" model takes roughly
10-20 min per hour of audio; "medium" is better but ~3x slower. Only the --from/--to stretch is transcribed.
"""
import sys as _s; _s.stdout.reconfigure(errors="replace")
import argparse, json, subprocess, sys, tempfile
from pathlib import Path


def hms(t):
    t = int(t)
    return f"{t // 3600}:{t % 3600 // 60:02d}:{t % 60:02d}"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("video")
    ap.add_argument("out")
    ap.add_argument("--from", dest="t0", type=float, default=0.0)
    ap.add_argument("--to", dest="t1", type=float)
    ap.add_argument("--model", default=None, help="small (CPU default) | medium | large-v3-turbo (GPU default)")
    ap.add_argument("--track", type=int, default=0, help="audio track (OBS can record several)")
    a = ap.parse_args()
    from faster_whisper import WhisperModel

    # cut the stretch to a 16 kHz mono wav first: fast to decode, and times start at t0
    wav = Path(tempfile.gettempdir()) / "ide_sermon_audio.wav"
    cmd = ["ffmpeg", "-v", "error", "-y", "-ss", str(a.t0)] + (["-to", str(a.t1)] if a.t1 else []) + \
          ["-i", a.video, "-map", f"0:a:{a.track}", "-ac", "1", "-ar", "16000", str(wav)]
    subprocess.run(cmd, check=True)

    model = None
    try:
        model = WhisperModel(a.model or "large-v3-turbo", device="cuda", compute_type="float16")
        device = "GPU"
    except Exception:
        model = WhisperModel(a.model or "small", device="cpu", compute_type="int8")
        device = "CPU"
    print(f"Transcribing on {device}...", flush=True)
    segs, _ = model.transcribe(str(wav), language="pt", word_timestamps=True, vad_filter=True)
    out, lines = [], []
    for s in segs:
        st, en = s.start + a.t0, s.end + a.t0
        words = [{"w": w.word, "s": round(w.start + a.t0, 2), "e": round(w.end + a.t0, 2)} for w in (s.words or [])]
        out.append({"start": round(st, 2), "end": round(en, 2), "text": s.text.strip(), "words": words})
        lines.append(f"[{hms(st)}] {s.text.strip()}")
        print(lines[-1], flush=True)
    Path(a.out).parent.mkdir(parents=True, exist_ok=True)
    Path(a.out + ".json").write_text(json.dumps(out, ensure_ascii=False, indent=0), encoding="utf-8")
    Path(a.out + ".txt").write_text("\n".join(lines), encoding="utf-8")
    wav.unlink(missing_ok=True)
    print(f"done: {len(out)} segments -> {a.out}.txt")


if __name__ == "__main__":
    sys.exit(main())
