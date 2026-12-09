"""Find the service recording(s) and Midas' sermon marks, and propose what to keep.

  py tools\\find_marks.py <folder with the recordings> [--date 2026-12-06] [--out work\\marks.json]

Midas (the church's streaming app) writes one text file per day into the OBS recording folder:
    marcadores-2026-12-06.txt
    20:22:29  Início do sermão  (GRAV 00:41:12)
    21:05:10  Fim do sermão  (GRAV 01:23:53)
Each line = wall-clock time, label (Início/Fim do sermão, or Sermon start/end in English), and the recording
timecode in brackets ("—" when OBS was not recording at that moment).
OBS names each recording after the moment it STARTED: "2026-12-06 19-41-17.mkv".
So a mark's position in a file = its timecode, or (mark time - file start time) when the timecode is "—".

Midas may also mark stretches inside the sermon (since 2026-12-06):
    11:42:56  Corte 1 — início  (GRAV 00:56:37)   ... Corte 1 — fim    -> a stretch to REMOVE (cut kind "marcado")
    12:13:08  Clipe 1 — início  (GRAV 01:26:50)   ... Clipe 1 — fim    -> a moment for a vertical clip
Pairs shorter than 5 s are test presses and ignored. An optional machine tag at the end of the label is read
first: [sermao:start] [corte:1:end] [clipe:2:start].

Sermon marks toggle: Início opens a part to keep, Fim closes it. Two pairs = two parts, the gap between them is cut.
A pair shorter than 60 s is treated as a test press and ignored. An Início with no Fim means "keep to the end
of the sermon" (find the end in the transcript); a Fim with no Início means "find the start in the transcript".
Prints a summary and writes JSON with every recording of that day, its marks and the proposed keep ranges.
"""
import sys as _s; _s.stdout.reconfigure(errors="replace")
import argparse, datetime as dt, json, re, subprocess, sys
from pathlib import Path

REC = re.compile(r"^(\d{4}-\d{2}-\d{2}) (\d{2})-(\d{2})-(\d{2})\.(mkv|mp4|mov)$", re.I)
LINE = re.compile(r"^(\d{2}:\d{2}:\d{2})\s+(.+?)\s+\((?:GRAV|REC)\s+([0-9:]{8}|—|-)\)\s*$")
START_WORDS = ("início", "inicio", "start")
MIN_PART = 60
MIN_SPAN = 5
TAG = re.compile(r"\[(sermao|corte|clipe):?(\d+)?:(start|end)\]\s*$", re.I)


def classify(label):
    """-> (role, n, edge, clean label). role: sermao | corte | clipe."""
    t = TAG.search(label)
    if t:
        return t[1].lower(), int(t[2] or 0), t[3].lower(), label[:t.start()].strip()
    low = label.strip().lower()
    role = "corte" if low.startswith("corte") else "clipe" if low.startswith(("clipe", "clip")) else "sermao"
    n = re.search(r"\d+", low)
    edge = "start" if any(w in low for w in START_WORDS) else "end"
    return role, int(n[0]) if n and role != "sermao" else 0, edge, label.strip()


def dur(p):
    try:
        return float(subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "format=duration",
                                              "-of", "csv=p=0", str(p)]).decode().strip())
    except Exception:
        return None


def secs(hms):
    h, m, s = (int(x) for x in hms.split(":"))
    return h * 3600 + m * 60 + s


def hms(t):
    t = int(round(t))
    return f"{t // 3600}:{t % 3600 // 60:02d}:{t % 60:02d}"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("folder")
    ap.add_argument("--date", help="YYYY-MM-DD (default: newest recording's day)")
    ap.add_argument("--out", default="work/marks.json")
    a = ap.parse_args()
    folder = Path(a.folder)
    recs = []
    for p in folder.rglob("*"):
        m = REC.match(p.name)
        if m and p.is_file():
            start = dt.datetime.strptime(f"{m[1]} {m[2]}:{m[3]}:{m[4]}", "%Y-%m-%d %H:%M:%S")
            recs.append({"path": str(p), "start": start, "size_gb": round(p.stat().st_size / 1e9, 2)})
    if not recs:
        sys.exit(f"No OBS recordings named like '2026-12-06 19-41-17.mkv' under {folder}")
    day = a.date or max(r["start"] for r in recs).strftime("%Y-%m-%d")
    recs = sorted((r for r in recs if r["start"].strftime("%Y-%m-%d") == day), key=lambda r: r["start"])
    for r in recs:
        r["duration"] = dur(r["path"])
    # marks: the day's file may sit next to the recordings or anywhere under the folder
    marks = []
    for mf in folder.rglob(f"marcadores-{day}.txt"):
        for raw in mf.read_text(encoding="utf-8", errors="replace").splitlines():
            m = LINE.match(raw.strip())
            if not m:
                continue
            when = dt.datetime.strptime(f"{day} {m[1]}", "%Y-%m-%d %H:%M:%S")
            role, n, kind, label = classify(m[2])
            tc = secs(m[3]) if ":" in m[3] else None
            marks.append({"when": when, "kind": kind, "role": role, "n": n, "label": label, "tc": tc,
                          "line": raw.strip()})
    marks.sort(key=lambda k: k["when"])
    out = {"day": day, "recordings": []}
    for r in recs:
        end = r["start"] + dt.timedelta(seconds=r["duration"] or 0)
        mine = []
        for k in marks:
            if r["start"] <= k["when"] <= end:
                wall = (k["when"] - r["start"]).total_seconds()
                t = k["tc"] if k["tc"] is not None else wall
                mine.append({"t": round(t, 1), "kind": k["kind"], "role": k["role"], "n": k["n"],
                             "label": k["label"], "line": k["line"],
                             "from": "timecode" if k["tc"] is not None else "clock"})
        # pair the toggles
        parts, open_t, notes = [], None, []
        spans = {"corte": {}, "clipe": {}}
        for k in mine:
            if k["role"] != "sermao":
                spans[k["role"]].setdefault(k["n"], {})[k["kind"]] = k["t"]
                continue
            if k["kind"] == "start":
                if open_t is not None:
                    notes.append(f"two starts in a row ({hms(open_t)} and {hms(k['t'])}): kept the first")
                    continue
                open_t = k["t"]
            else:
                parts.append([open_t, k["t"]])  # open_t may be None = find the start
                open_t = None
        if open_t is not None:
            parts.append([open_t, None])  # find the end
        keep = []
        for s, e in parts:
            if s is not None and e is not None and e - s < MIN_PART:
                notes.append(f"ignored a {e - s:.0f} s pair at {hms(s)} (test press)")
                continue
            keep.append({"from": s, "to": e})
        extra = {}
        for role, by_n in spans.items():
            name = "Corte" if role == "corte" else "Clipe"
            got = []
            for n, se in sorted(by_n.items()):
                s, e = se.get("start"), se.get("end")
                if s is None or e is None:
                    notes.append(f"{name} {n}: falta o {'início' if s is None else 'fim'}, ignorado")
                elif e - s < MIN_SPAN:
                    notes.append(f"{name} {n} tem só {e - s:.0f} s em {hms(s)}: ignorado (toque de teste?)")
                else:
                    got.append({"n": n, "from": s, "to": e})
            extra["midas_cuts" if role == "corte" else "midas_clips"] = got
        out["recordings"].append({
            "path": r["path"], "started": r["start"].strftime("%Y-%m-%d %H:%M:%S"), "size_gb": r["size_gb"],
            "duration": r["duration"], "marks": mine, "keep": keep, "notes": notes, **extra})
    used = {k["line"] for r in out["recordings"] for k in r["marks"]}
    out["marks_outside_recordings"] = [k["line"] for k in marks if k["line"] not in used]
    Path(a.out).parent.mkdir(parents=True, exist_ok=True)
    Path(a.out).write_text(json.dumps(out, indent=1, ensure_ascii=False), encoding="utf-8")
    print(f"Day {day}: {len(recs)} recording(s), {len(marks)} mark(s) -> {a.out}")
    for r in out["recordings"]:
        d = hms(r["duration"]) if r["duration"] else "?"
        print(f"\n{Path(r['path']).name}  started {r['started'][11:]}  length {d}  {r['size_gb']} GB")
        for k in r["marks"]:
            print(f"   mark {hms(k['t'])}  {k['role']:6} {k['kind']:5}  {k['label']}  ({k['from']})")
        for p in r["keep"]:
            s = hms(p["from"]) if p["from"] is not None else "FIND START"
            e = hms(p["to"]) if p["to"] is not None else "FIND END"
            print(f"   keep {s} -> {e}")
        for c in r["midas_cuts"]:
            print(f"   cut  {hms(c['from'])} -> {hms(c['to'])}  (Corte {c['n']})")
        for c in r["midas_clips"]:
            print(f"   clip {hms(c['from'])} -> {hms(c['to'])}  (Clipe {c['n']})")
        for n in r["notes"]:
            print("   note:", n)
        if not r["keep"]:
            print("   no usable marks: find the sermon's start and end in the transcript")
    for line in out["marks_outside_recordings"]:
        print("\nmark outside every recording (OBS was not recording, or the file is elsewhere):", line)


if __name__ == "__main__":
    main()
