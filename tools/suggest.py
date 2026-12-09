"""AI suggestions (cuts in the sermon + 5 clips + title/description) -> work/suggest.json

  py tools\\suggest.py run     ask Claude (the `claude` command, editor's subscription) using the rules in
                               .claude/skills/ide-sermon-edit/references/suggest.md and work/culto.sheet.txt
  py tools\\suggest.py check   validate work/suggest.json (after Claude in the chat wrote it): clamps times to the
                               sermon, snaps to segment edges, drops overlaps, sorts. Prints a summary.

Without the `claude` command, `run` exits with code 3 and the app tells the editor to ask Claude in the chat.
"""
import sys as _s; _s.stdout.reconfigure(encoding="utf-8", errors="replace")
import json, re, shutil, subprocess, sys
from pathlib import Path

KIT = Path(__file__).resolve().parent.parent
WORK = KIT / "work"
RULES = KIT / ".claude/skills/ide-sermon-edit/references/suggest.md"
KINDS = {"aviso", "igreja", "fora", "piada", "pausa", "marcado", "manual"}


def segs():
    return json.loads((WORK / "culto.json").read_text(encoding="utf-8"))


def snap(t, edges):
    return min(edges, key=lambda e: abs(e - t)) if edges else t


def check(data):
    ss = segs()
    starts = [s["start"] for s in ss]
    ends = [s["end"] for s in ss]
    sm = data.get("sermon") or {}
    s0 = float(sm.get("from", ss[0]["start"]))
    s1 = float(sm.get("to", ss[-1]["end"]))
    data["sermon"] = {"from": round(s0, 2), "to": round(s1, 2)}
    cuts = []
    for c in data.get("cuts", []):
        a, b = max(s0, float(c["from"])), min(s1, float(c["to"]))
        a, b = snap(a, starts), snap(b, starts + [s1])
        if b - a < 2:
            continue
        kind = c.get("kind") if c.get("kind") in KINDS else "fora"
        cuts.append({"from": round(a, 2), "to": round(b, 2), "kind": kind, "why": str(c.get("why", ""))[:200],
                     "on": bool(c.get("on", kind in {"aviso", "igreja", "pausa", "marcado", "manual"}))})
    cuts.sort(key=lambda c: c["from"])
    merged = []
    for c in cuts:
        if merged and c["from"] < merged[-1]["to"]:
            merged[-1]["to"] = max(merged[-1]["to"], c["to"])
            continue
        merged.append(c)
    clips = []
    for c in sorted(data.get("clips", []), key=lambda c: -float(c.get("score", 5))):
        a, b = snap(float(c["from"]), starts), snap(float(c["to"]), ends)
        if b - a < 15 or b - a > 120 or a < s0 - 1 or b > s1 + 1:
            continue
        if any(a < x["to"] and b > x["from"] for x in clips):
            continue
        if any(a < x["to"] and b > x["from"] and x["on"] for x in merged):
            continue
        clips.append({"from": round(a, 2), "to": round(b, 2), "title": str(c.get("title", ""))[:60],
                      "why": str(c.get("why", ""))[:200], "score": int(c.get("score", 5)),
                      "on": bool(c.get("on", True)),
                      "enfase": [str(w)[:30] for w in (c.get("enfase") or [])][:3],
                      "cartoes": [{"from": round(float(k["from"]), 2), "to": round(float(k["to"]), 2),
                                   "text": str(k.get("text", ""))[:40]}
                                  for k in (c.get("cartoes") or []) if a <= float(k.get("from", -1)) < b][:2],
                      "radio": [{"from": round(float(k["from"]), 2), "to": round(float(k["to"]), 2)}
                                for k in (c.get("radio") or []) if a <= float(k.get("from", -1)) < float(k.get("to", -1)) <= b][:1],
                      "flash": [{"from": round(float(k["from"]), 2)} for k in (c.get("flash") or [])
                                if a < float(k.get("from", -1)) < b][:3],
                      "legenda": str(c.get("legenda", ""))[:600]})
    data["cuts"] = merged
    data["clips"] = clips[:8]
    hk = data.get("hook")  # the 8-25 s opening before the intro (16:9); dropped if it can't be used
    if hk:
        a, b = float(hk.get("from", 0)), float(hk.get("to", 0))
        b = min(b, a + 25)
        ok = b - a >= 6 and s0 - 1 <= a and b <= s1 + 1 and not any(a < x["to"] and b > x["from"] and x["on"] for x in merged)
        data["hook"] = {"from": round(a, 2), "to": round(b, 2), "why": str(hk.get("why", ""))[:200],
                        "enfase": [str(w)[:30] for w in (hk.get("enfase") or [])][:2],
                        "cartoes": [{"from": round(float(k["from"]), 2), "to": round(float(k["to"]), 2),
                                     "text": str(k.get("text", ""))[:40]}
                                    for k in (hk.get("cartoes") or []) if a <= float(k.get("from", -1)) < b][:1]} if ok else None
        if not ok:
            print("  gancho ignorado (fora da pregação, dentro de um corte ou curto demais)")
        else:
            print(f"  gancho {b - a:.0f}s")
    meta = data.get("meta") or {}
    for k in ("tema", "pregador", "texto_base", "titulo", "descricao"):
        meta.setdefault(k, "")
    meta.setdefault("tags", [])
    data["meta"] = meta
    return data


def find_claude():
    for name in ("claude", "claude.exe", "claude.cmd"):
        p = shutil.which(name)
        if p:
            return p
    for p in (Path.home() / ".local/bin/claude.exe", Path.home() / "AppData/Roaming/npm/claude.cmd"):
        if p.exists():
            return str(p)
    return None


def run():
    exe = find_claude()
    if not exe:
        print("O comando `claude` não está instalado: peça ao Claude no chat \"sugere os cortes\".")
        sys.exit(3)
    sheet = (WORK / "culto.sheet.txt").read_text(encoding="utf-8")
    kit = (KIT / "kit.json").read_text(encoding="utf-8")
    marks = (WORK / "marks.json").read_text(encoding="utf-8") if (WORK / "marks.json").exists() else "{}"
    prompt = (RULES.read_text(encoding="utf-8") + "\n\n# kit.json\n" + kit + "\n\n# Marcações do Midas (marks.json)\n"
              + marks[:4000] + "\n\n# Folha da pregação\n" + sheet +
              "\n\nResponda SOMENTE com o JSON de suggest.json, sem texto antes ou depois.")
    print("Pedindo sugestões ao Claude (1-3 min)...", flush=True)
    r = subprocess.run([exe, "-p", "--output-format", "text"], input=prompt, capture_output=True, text=True,
                       encoding="utf-8", errors="replace", cwd=str(KIT), timeout=900)
    if r.returncode:
        sys.exit("claude falhou: " + (r.stderr or r.stdout)[-800:])
    m = re.search(r"\{.*\}", r.stdout, re.S)
    if not m:
        sys.exit("resposta sem JSON: " + r.stdout[:500])
    data = json.loads(m.group(0))
    old = json.loads((WORK / "suggest.json").read_text(encoding="utf-8")) if (WORK / "suggest.json").exists() else {}
    keep = [c for c in old.get("cuts", []) if c.get("kind") in ("marcado", "manual")]
    data["cuts"] = keep + [c for c in data.get("cuts", []) if c.get("kind") not in ("marcado", "manual")]
    data = check(data)
    (WORK / "suggest.json").write_text(json.dumps(data, indent=1, ensure_ascii=False), encoding="utf-8")
    summary(data)


def summary(d):
    cut = sum(c["to"] - c["from"] for c in d["cuts"] if c["on"])
    print(f"{len(d['cuts'])} corte(s) sugerido(s) ({cut / 60:.1f} min marcados), {len(d['clips'])} clipe(s)")
    for c in d["clips"]:
        print(f"  clipe {c['score']}/10  {c['to'] - c['from']:.0f}s  {c['title']}")


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "check"
    if cmd == "run":
        run()
    else:
        p = WORK / "suggest.json"
        d = check(json.loads(p.read_text(encoding="utf-8")))
        p.write_text(json.dumps(d, indent=1, ensure_ascii=False), encoding="utf-8")
        summary(d)
