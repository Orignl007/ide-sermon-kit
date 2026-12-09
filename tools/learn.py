"""Learn from the editor's fine-tunes (engine v3), the VidEditor way: what the engine planned vs what was approved.

  py tools\\learn.py record work\\clips\\<slug>     (the app calls this when "Renderizar" is pressed in Ajustar)
  py tools\\learn.py summary                        (pt-BR: what was learned; Claude reads this)
  py tools\\learn.py reset                          (forget everything learned on this PC)

edit.auto.json = the plan as the engine made it; edit.json = what the editor approved. The differences become
signals (work/learn/signals.jsonl, one line per approved clip). prefs.json is rebuilt from them and merged over
style/clips.json "v3" by clipplan, so the next clips start closer to the editor's taste. A preference only kicks in
after it shows up in MIN_CLIPS clips, so one odd edit never changes the house style (word fixes too:
a misheard name corrected twice is fixed from then on). Stays on this PC (work/ is never shipped).
"""
import sys as _s; _s.stdout.reconfigure(errors="replace")
import json, statistics, sys, time
from pathlib import Path

KIT = Path(__file__).resolve().parent.parent
LD = KIT / "work/learn"
MIN_CLIPS = 2


def rj(p, d=None):
    try:
        return json.loads(Path(p).read_text(encoding="utf-8"))
    except Exception:
        return d


def tight(sh):
    return [s for s in sh if s.get("scale", 1) > 1.05]


def diff(a, b):
    """a = engine plan, b = approved. Returns a dict of signals (only what changed or is a measurable taste)."""
    s = {}
    ma, mb = a.get("music"), b.get("music")
    if bool(ma) != bool(mb):
        s["music_on"] = bool(mb)
    if ma and mb and abs(ma["gain_db"] - mb["gain_db"]) >= 1:
        s["music_gain_db"] = mb["gain_db"]
    if mb and mb.get("pick"):
        s["music_pick"] = Path(mb["pick"]).name
    for snd in {x["sound"] for x in a.get("sfx", []) + b.get("sfx", [])}:
        ga = [x["gain_db"] for x in a.get("sfx", []) if x["sound"] == snd]
        gb = [x["gain_db"] for x in b.get("sfx", []) if x["sound"] == snd]
        if gb and ga and abs(statistics.median(ga) - statistics.median(gb)) >= 1:
            s[f"sfx_{snd}_db"] = statistics.median(gb)
        if len(ga) != len(gb):
            s[f"sfx_{snd}_count_delta"] = len(gb) - len(ga)
    fa = [f for f in a.get("fx", []) if f["kind"] == "flash"]
    fb = [f for f in b.get("fx", []) if f["kind"] == "flash"]
    if len(fa) != len(fb):
        s["flashes"] = len(fb)
    bwa = sum(f["kind"] == "bw" for f in a.get("fx", [])); bwb = sum(f["kind"] == "bw" for f in b.get("fx", []))
    if bwa != bwb:
        s["bw_delta"] = bwb - bwa
    if len(a.get("shots", [])) != len(b.get("shots", [])):
        s["shots_per_10s"] = round(len(b["shots"]) / max(1, b["duration"]) * 10, 2)
    tb = tight(b.get("shots", []))
    if tb and [x["scale"] for x in tight(a.get("shots", []))] != [x["scale"] for x in tb]:
        s["tight_scale"] = round(statistics.median(x["scale"] for x in tb), 2)
    ca, cb = a.get("cards", []), b.get("cards", [])
    if cb and [c["style"] for c in ca] != [c["style"] for c in cb]:
        s["card_style"] = cb[0]["style"]
    if cb and ca and abs(statistics.median(c["e"] - c["s"] for c in cb) - statistics.median(c["e"] - c["s"] for c in ca)) > 0.2:
        s["card_seconds"] = round(statistics.median(c["e"] - c["s"] for c in cb), 2)
    # speech trims: how much the editor opened/closed segment edges (seconds, + = kept more)
    sa, sb = a.get("segments", []), b.get("segments", [])
    if len(sa) == len(sb):
        lead = [x["src_in"] - y["src_in"] for x, y in zip(sa, sb)]
        tail = [y["src_out"] - x["src_out"] for x, y in zip(sa, sb)]
        if any(abs(v) > 0.02 for v in lead):
            s["lead_delta"] = round(statistics.median(v for v in lead if abs(v) > 0.02), 3)
        if any(abs(v) > 0.02 for v in tail):
            s["tail_delta"] = round(statistics.median(v for v in tail if abs(v) > 0.02), 3)
    elif len(sb) < len(sa):
        s["segments_removed"] = len(sa) - len(sb)
    # words: transcription fixes and emphasis changes (matched by position in time)
    # words matched one-to-one: by position when the count is the same, else by start time (both rounded to 10 ms)
    A, B = a.get("words", []), b.get("words", [])
    if len(A) == len(B):
        pairs = list(zip(A, B))
    else:
        ia = {round(w["s"], 2): w for w in A}
        pairs = [(ia[round(w["s"], 2)], w) for w in B if round(w["s"], 2) in ia]
    fixes, hot_add, hot_rm = {}, [], []
    for o, w in pairs:
        if o["w"].strip(".,!?").lower() != w["w"].strip(".,!?").lower():
            fixes[o["w"].strip(".,!?").lower()] = w["w"].strip(".,!?")
        if w["role"] == "hot" and o["role"] != "hot":
            hot_add.append(w["w"])
        if o["role"] == "hot" and w["role"] != "hot":
            hot_rm.append(w["w"])
    if fixes:
        s["word_fixes"] = fixes
    if hot_add or hot_rm:
        s["hot"] = {"add": hot_add, "remove": hot_rm}
    return s


def record(job):
    job = Path(job)
    a, b = rj(job / "edit.auto.json"), rj(job / "edit.json")
    if not a or not b:
        return {}
    sig = diff(a, b)
    LD.mkdir(parents=True, exist_ok=True)
    rows = [r for r in (json.loads(l) for l in (LD / "signals.jsonl").read_text(encoding="utf-8").splitlines() if l.strip())
            if r["clip"] != job.name] if (LD / "signals.jsonl").exists() else []
    rows.append({"clip": job.name, "title": b.get("title", ""), "at": time.strftime("%Y-%m-%d %H:%M"), "signals": sig})
    (LD / "signals.jsonl").write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows), encoding="utf-8")
    rebuild(rows)
    return sig


def rebuild(rows=None):
    if rows is None:
        p = LD / "signals.jsonl"
        rows = [json.loads(l) for l in p.read_text(encoding="utf-8").splitlines() if l.strip()] if p.exists() else []
    seen = lambda k: [r["signals"][k] for r in rows if k in r["signals"]]
    v3, notes = {}, []

    def put(path, val, why):
        d = v3
        for k in path[:-1]:
            d = d.setdefault(k, {})
        d[path[-1]] = val
        notes.append(why)
    if len(seen("music_gain_db")) >= MIN_CLIPS:
        g = statistics.median(seen("music_gain_db")); put(["music", "gain_db"], g, f"música em {g:.0f} dB")
    on = seen("music_on")
    if len(on) >= MIN_CLIPS and on.count(False) > on.count(True):
        put(["music", "on"], False, "sem música por padrão")
    for snd, key in (("whoosh", "whoosh_db"), ("flash", "flash_db"), ("riser", "swell_db"), ("boom", "boom_db")):
        v = seen(f"sfx_{snd}_db")
        if len(v) >= MIN_CLIPS:
            put(["sfx", key], statistics.median(v), f"som '{snd}' em {statistics.median(v):.0f} dB")
    fl = seen("flashes")
    if len(fl) >= MIN_CLIPS:
        n = int(round(statistics.median(fl))); put(["fx", "auto_flash"], max(0, min(4, n)), f"{n} flash(es) por corte")
    ts = seen("tight_scale")
    if len(ts) >= MIN_CLIPS:
        put(["camera", "tight"], statistics.median(ts), f"plano fechado {statistics.median(ts):.2f}×")
    sp = seen("shots_per_10s")
    if len(sp) >= MIN_CLIPS:
        m = statistics.median(sp); put(["camera", "max_shot"], round(max(2.0, min(8.0, 10 / max(m, 0.5) * 1.3)), 2),
                                       f"{m:.1f} cortes a cada 10 s")
    cs = seen("card_style")
    if len(cs) >= MIN_CLIPS:
        put(["cards", "default"], max(set(cs), key=cs.count), f"cartão '{max(set(cs), key=cs.count)}'")
    cd = seen("card_seconds")
    if len(cd) >= MIN_CLIPS:
        put(["cards", "min_seconds"], statistics.median(cd), f"cartão dura {statistics.median(cd):.1f} s")
    for k, key in (("lead_delta", "lead"), ("tail_delta", "tail")):
        v = seen(k)
        if len(v) >= MIN_CLIPS:
            base = {"lead": 0.07, "tail": 0.12}[key]
            put([key], round(max(0.02, min(0.4, base + statistics.median(v))), 3),
                f"respiro {'antes' if key == 'lead' else 'depois'} da fala {base + statistics.median(v):.2f} s")
    counts = {}
    for f in seen("word_fixes"):
        for k, v in f.items():
            counts[(k, v)] = counts.get((k, v), 0) + 1
    fixes = {k: v for (k, v), n in counts.items() if n >= MIN_CLIPS}  # a fix repeated in 2 clips (e.g. a misheard name)
    prefs = {"v3": v3, "word_fixes": fixes, "notes": notes, "clips": len(rows), "updated": time.strftime("%Y-%m-%d %H:%M")}
    LD.mkdir(parents=True, exist_ok=True)
    (LD / "prefs.json").write_text(json.dumps(prefs, ensure_ascii=False, indent=1), encoding="utf-8")
    return prefs


def merged_v3(v3):
    """style v3 with the learned preferences on top (used by clipplan)."""
    p = rj(LD / "prefs.json", {}) or {}

    def deep(a, b):
        out = dict(a)
        for k, v in b.items():
            out[k] = deep(out.get(k, {}), v) if isinstance(v, dict) and isinstance(out.get(k), dict) else v
        return out
    return deep(v3, p.get("v3", {})), p.get("word_fixes", {})


def summary():
    p = rj(LD / "prefs.json", {}) or {}
    rows = [json.loads(l) for l in (LD / "signals.jsonl").read_text(encoding="utf-8").splitlines() if l.strip()] \
        if (LD / "signals.jsonl").exists() else []
    out = [f"Cortes ajustados e aprovados: {len(rows)}"]
    out += ["Aprendido (vale nos próximos cortes): " + ("; ".join(p.get("notes", [])) or "nada ainda (precisa aparecer em 2 cortes)")]
    if p.get("word_fixes"):
        out.append("Correções de palavras: " + ", ".join(f"{k} → {v}" for k, v in p["word_fixes"].items()))
    for r in rows[-8:]:
        out.append(f"- {r['at']} {r['title'] or r['clip']}: {json.dumps(r['signals'], ensure_ascii=False)}")
    return "\n".join(out)


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "summary"
    if cmd == "record":
        print(json.dumps(record(sys.argv[2]), ensure_ascii=False))
    elif cmd == "reset":
        for f in ("signals.jsonl", "prefs.json"):
            (LD / f).unlink(missing_ok=True)
        print("ok")
    else:
        print(summary())
