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

Marks toggle: Início opens a part to keep, Fim closes it. Two pairs = two parts, the gap between them is cut.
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
            kind = "start" if m[2].strip().lower().startswith(START_WORDS) else "end"
            tc = secs(m[3]) if ":" in m[3] else None
            marks.append({"when": when, "kind": kind, "tc": tc, "line": raw.strip()})
    marks.sort(key=lambda k: k["when"])
    out = {"day": day, "recordings": []}
    for r in recs:
        end = r["start"] + dt.timedelta(seconds=r["duration"] or 0)
        mine = []
        for k in marks:
            if r["start"] <= k["when"] <= end:
                wall = (k["when"] - r["start"]).total_seconds()
                t = k["tc"] if k["tc"] is not None else wall
                mine.append({"t": round(t, 1), "kind": k["kind"], "line": k["line"],
                             "from": "timecode" if k["tc"] is not None else "clock"})
        # pair the toggles
        parts, open_t, notes = [], None, []
        for k in mine:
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
        out["recordings"].append({
            "path": r["path"], "started": r["start"].strftime("%Y-%m-%d %H:%M:%S"), "size_gb": r["size_gb"],
            "duration": r["duration"], "marks": mine, "keep": keep, "notes": notes})
    used = {k["line"] for r in out["recordings"] for k in r["marks"]}
    out["marks_outside_recordings"] = [k["line"] for k in marks if k["line"] not in used]
    Path(a.out).parent.mkdir(parents=True, exist_ok=True)
    Path(a.out).write_text(json.dumps(out, indent=1, ensure_ascii=False), encoding="utf-8")
    print(f"Day {day}: {len(recs)} recording(s), {len(marks)} mark(s) -> {a.out}")
    for r in out["recordings"]:
        d = hms(r["duration"]) if r["duration"] else "?"
        print(f"\n{Path(r['path']).name}  started {r['started'][11:]}  length {d}  {r['size_gb']} GB")
        for k in r["marks"]:
            print(f"   mark {hms(k['t'])}  {k['kind']:5}  ({k['from']})")
        for p in r["keep"]:
            s = hms(p["from"]) if p["from"] is not None else "FIND START"
            e = hms(p["to"]) if p["to"] is not None else "FIND END"
            print(f"   keep {s} -> {e}")
        for n in r["notes"]:
            print("   note:", n)
        if not r["keep"]:
            print("   no usable marks: find the sermon's start and end in the transcript")
    for line in out["marks_outside_recordings"]:
        print("\nmark outside every recording (OBS was not recording, or the file is elsewhere):", line)


if __name__ == "__main__":
    main()
