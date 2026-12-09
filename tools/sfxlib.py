"""The sound library the Ajustar editor browses (sound effects + music), with previews and favourites.

  py tools\\sfxlib.py            (rebuild work\\sfxlib.json and print the counts)

Where sounds come from, in this order (the editor shows them in this order too):
  1. "Seus sons": the editor's own sounds. On Phill's laptop that is Documents\\SFX\\1 - From Phill (his packs and the
     sounds ripped from reels he sent); in the kit it is assets\\sfx\\ (the pack that ships with the kit).
  2. "Encontrados": free libraries Claude found (laptop: Documents\\SFX\\2 - Found by Claude).
  3. "Só neste PC": anything else in work\\local.json "asset_dirs" (Phill's Epidemic downloads; never shipped).
Roots are set in work\\local.json "sfx_roots": [{"path": ..., "group": "Seus sons"|"Encontrados"|..., "kind": "sfx"|"music"}].
Favourites live in work\\sfx_favs.json (this PC). Tags and lengths come from VidEditor's manifest when the same file is
there (laptop), else from the folder names and ffprobe.
"""
import sys as _s; _s.stdout.reconfigure(errors="replace")
import hashlib, json, re, subprocess, sys
from pathlib import Path

KIT = Path(__file__).resolve().parent.parent
OUT = KIT / "work/sfxlib.json"
FAVS = KIT / "work/sfx_favs.json"
EXT = {".wav", ".mp3", ".ogg", ".m4a", ".aac", ".flac"}
VIDEDITOR = Path.home() / "Documents/Projects/AQTS Vid Editor/video-assets/sfx/manifest.sfx.json"


def rj(p, d=None):
    try:
        return json.loads(Path(p).read_text(encoding="utf-8"))
    except Exception:
        return d


def roots():
    loc = rj(KIT / "work/local.json", {}) or {}
    r = list(loc.get("sfx_roots") or [])
    r.append({"path": str(KIT / "assets/sfx"), "group": "Seus sons", "kind": "sfx"})
    r.append({"path": str(KIT / "assets/music"), "group": "Seus sons", "kind": "music"})
    for d in loc.get("asset_dirs", []):
        if "epidemic" in d.lower():
            r.append({"path": str(Path(d) / "sfx"), "group": "Só neste PC (Epidemic)", "kind": "sfx"})
            r.append({"path": str(Path(d) / "music"), "group": "Só neste PC (Epidemic)", "kind": "music"})
    return r


def dur(p):
    try:
        return round(float(subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "format=duration",
                                                    "-of", "csv=p=0", str(p)], timeout=20).strip()), 2)
    except Exception:
        return None


def nice(stem):
    s = stem.split("__ES")[0]
    s = re.sub(r"^(mixkit|kenney|echoforge|pires|multiply)[-_a-z]*__(\d+__)?", "", s, flags=re.I)
    s = re.sub(r"[_-]+", " ", s).strip()
    return s[:1].upper() + s[1:] if s else stem


def build(log=print):
    man = {}
    for m in rj(VIDEDITOR, []) or []:
        man[Path(m.get("path", "")).name.lower()] = m
    old = {x["id"]: x for x in (rj(OUT, {}) or {}).get("items", [])}
    items, seen = [], set()
    for r in roots():
        base = Path(r["path"])
        if not base.exists():
            continue
        for f in sorted(base.rglob("*")):
            if f.suffix.lower() not in EXT or not f.is_file():
                continue
            key = (f.name.lower(), f.stat().st_size)
            if key in seen:
                continue
            seen.add(key)
            iid = hashlib.md5(str(f).lower().encode()).hexdigest()[:12]
            m = man.get(f.name.lower(), {})
            rel = f.relative_to(base)
            pack = rel.parts[0] if len(rel.parts) > 1 else base.name
            tags = sorted({t.lower() for t in (m.get("tags") or [])} | {p.lower() for p in rel.parts[:-1]})
            d = old.get(iid, {}).get("duration_s") or m.get("duration_s") or dur(f)
            items.append({"id": iid, "kind": r.get("kind", "sfx"), "name": nice(f.stem), "group": r["group"], "pack": pack,
                          "tags": tags, "use": m.get("use", ""), "duration_s": d, "path": str(f)})
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps({"items": items}, ensure_ascii=False), encoding="utf-8")
    counts = {}
    for x in items:
        counts[f"{x['group']} / {x['kind']}"] = counts.get(f"{x['group']} / {x['kind']}", 0) + 1
    log(json.dumps(counts, ensure_ascii=False, indent=1))
    return items


def items():
    lib = rj(OUT)
    its = lib["items"] if lib else build(log=lambda *_: None)
    favs = set(rj(FAVS, []) or [])
    return [dict(x, fav=x["id"] in favs) for x in its]


def path_of(iid):
    for x in (rj(OUT, {}) or {}).get("items", []):
        if x["id"] == iid:
            return x["path"]
    return None


def fav(iid, on):
    favs = set(rj(FAVS, []) or [])
    (favs.add if on else favs.discard)(iid)
    FAVS.write_text(json.dumps(sorted(favs)), encoding="utf-8")
    return on


if __name__ == "__main__":
    build()
