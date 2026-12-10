"""Autopilot: "edita o vídeo de domingo" with the HD plugged in -> everything ready to review in the app.

  py tools\\auto.py start [--folder <recordings folder>] [--date 2026-12-06]
        finds the newest service on any plugged-in drive (or --folder), its Midas marks, prepares it (player copy,
        transcription, sound/face analysis) and asks for the suggestions. Exit 0 = suggestions done, go on with
        `finish`. Exit 10 = no `claude` command: Claude in the chat writes work\\suggest.json (references/suggest.md),
        then runs `finish`.
  py tools\\auto.py finish
        checks the suggestions, renders the 5 clips, the full sermon and the thumbnails (4 photos x 3 designs). Ends with stage "revisar":
        the editor reviews in the app (tab Revisar) and clicks "Postar no YouTube".
  py tools\\auto.py wait-post [--hours 48]
        blocks until the editor clicks "Postar" in the app (work\\post.json state "pedido"), prints that request and
        exits 0 (exit 2 = gave up). Claude runs it in the background after `finish`, then uploads.
  py tools\\auto.py post --state postando --progress "Pregação 40%" [--link sermon=https://youtu.be/..] [--link 0=..]
        upload progress shown in the app (state postando / postado / erro + --error "text")
  py tools\\auto.py status          one line: where the autopilot is
  py tools\\auto.py find            only show which recording it would pick

Progress for the app: work\\auto.json. Log: work\\jobs\\auto.log. Never writes to the recording's drive.
"""
import sys as _s
if _s.stdout:
    _s.stdout.reconfigure(encoding="utf-8", errors="replace")
import argparse, ctypes, datetime as dt, json, os, re, subprocess, sys, time
from pathlib import Path

KIT = Path(__file__).resolve().parent.parent
WORK = KIT / "work"
STATE = WORK / "auto.json"
LOG = WORK / "jobs" / "auto.log"
sys.path.insert(0, str(KIT / "app"))
sys.path.insert(0, str(KIT / "tools"))
import server as S  # the app's own step builders, so the app and the autopilot do exactly the same thing

REC = re.compile(r"^(\d{4}-\d{2}-\d{2}) (\d{2})-(\d{2})-(\d{2})\.(mkv|mp4|mov)$", re.I)
SKIP_DIRS = {"windows", "program files", "program files (x86)", "programdata", "$recycle.bin", "system volume information",
             "appdata", "node_modules", ".git", "recovery", "msocache"}


# ---------------- state ----------------
def load():
    return S.rj(STATE, {}) or {}


def save(**kw):
    st = load()
    st.update(kw, updated=time.time())
    S.wj(STATE, st)
    return st


def step(label, status, **kw):
    st = load()
    steps = st.get("steps", [])
    cur = next((x for x in steps if x["label"] == label), None)
    if not cur:
        cur = {"label": label}
        steps.append(cur)
    cur.update(status=status, **kw)
    if status == "running":
        cur["t0"] = time.time()
    if status in ("done", "error"):
        cur["t1"] = time.time()
    save(steps=steps)


def run_steps(steps):
    """[(label, argv)] one after another, like the app's jobs. Returns the failing label or None."""
    LOG.parent.mkdir(parents=True, exist_ok=True)
    for label, argv in steps:
        step(label, "running")
        with open(LOG, "a", encoding="utf-8") as log:
            log.write(f"\n== {label}  ({dt.datetime.now():%H:%M:%S})\n")
            log.flush()
            env = dict(os.environ, PYTHONIOENCODING="utf-8")
            rc = subprocess.call(argv, cwd=str(KIT), stdout=log, stderr=subprocess.STDOUT, env=env,
                                 creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        if rc:
            step(label, "error", rc=rc)
            return label
        step(label, "done")
    return None


def fail(msg, code=1):
    save(stage="erro", error=msg)
    print("ERRO:", msg)
    sys.exit(code)


# ---------------- finding the recording ----------------
def drives():
    """Every drive letter except the system one, plugged-in HDs first (USB disks often report as 'fixed')."""
    out = []
    if os.name == "nt":
        mask = ctypes.windll.kernel32.GetLogicalDrives()
        sysd = os.environ.get("SystemDrive", "C:").upper()
        for i in range(26):
            if mask >> i & 1:
                d = f"{chr(65 + i)}:"
                if d.upper() == sysd:
                    continue
                kind = ctypes.windll.kernel32.GetDriveTypeW(d + "\\")
                if kind in (2, 3):  # removable, fixed
                    out.append((0 if kind == 2 else 1, d + "\\"))
    return [d for _, d in sorted(out)]


def candidates(extra=None):
    """Folders to look in: --folder, kit.json recording_folders, every other drive, the usual OBS folders."""
    k = S.kit()
    roots = [Path(extra)] if extra else []
    roots += [Path(os.path.expandvars(x)) for x in k.get("recording_folders", [])]
    if not extra:
        roots += [Path(d) for d in drives()]
        home = Path.home()
        roots += [home / "Videos", home / "OneDrive" / "VIDEO RECORDINGS OBS", home / "Desktop"]
    return [r for r in roots if r.exists()]


def walk(root, depth=4, budget=None):
    """Yield (folder, recordings[]) for folders holding OBS recordings, shallow and fast."""
    budget = budget if budget is not None else [4000]
    stack = [(root, 0)]
    while stack and budget[0] > 0:
        d, lv = stack.pop()
        budget[0] -= 1
        try:
            ents = list(os.scandir(d))
        except OSError:
            continue
        recs = [e.name for e in ents if e.is_file() and REC.match(e.name)]
        if recs:
            yield Path(d), recs
        if lv < depth:
            for e in ents:
                if e.is_dir() and e.name.lower() not in SKIP_DIRS and not e.name.startswith("."):
                    stack.append((e.path, lv + 1))


def find(folder=None, date=None):
    """-> (folder, day). The day: --date, else the newest Sunday with a recording, else the newest day."""
    best = {}
    for root in candidates(folder):
        for d, recs in walk(root):
            for n in recs:
                day = REC.match(n).group(1)
                size = (d / n).stat().st_size
                if size < 50e6:
                    continue
                cur = best.get(day)
                if not cur or size > cur[1]:
                    best[day] = (d, size)
    if not best:
        return None, None
    days = sorted(best)
    if date:
        return (best[date][0], date) if date in best else (None, None)
    today = dt.date.today().isoformat()
    days = [x for x in days if x <= today] or days
    sundays = [x for x in days if dt.date.fromisoformat(x).weekday() == 6]
    pick = days[-1]  # the newest service, unless a Sunday of that same week exists (the main service)
    if sundays and (dt.date.fromisoformat(days[-1]) - dt.date.fromisoformat(sundays[-1])).days <= 6:
        pick = sundays[-1]
    return best[pick][0], pick


def session_from_marks(m):
    """Pick the recording and the sermon range like the app's step 1 ("Usar esta gravação")."""
    recs = m.get("recordings", [])
    with_keep = [r for r in recs if r.get("keep")]
    r = with_keep[0] if with_keep else max(recs, key=lambda x: x.get("duration", 0))
    keep = r.get("keep") or [{"from": None, "to": None}]
    a = keep[0].get("from")
    b = keep[-1].get("to")
    dur = r.get("duration", 0)
    marked = a is not None and b is not None
    a = 0.0 if a is None else float(a)
    b = float(dur) if b is None else float(b)
    gaps = []
    for i in range(1, len(keep)):
        if keep[i - 1].get("to") is not None and keep[i].get("from") is not None:
            gaps.append([keep[i - 1]["to"], keep[i]["from"]])
    for c in r.get("midas_cuts") or []:
        if c["from"] >= a and c["to"] <= b:
            gaps.append([c["from"], c["to"]])
    clips = [[c["from"], c["to"]] for c in r.get("midas_clips") or [] if c["from"] >= a and c["to"] <= b]
    return {"source": r["path"], "from": a, "to": b, "date": m.get("day"), "track": 0, "midas_gaps": gaps,
            "midas_clips": clips, "clip_out": {}, "sermon_out": None, "auto": True, "marked": marked}


# ---------------- commands ----------------
def cmd_find(a):
    if a.folder and Path(a.folder).is_file():  # a video file: its folder, its day
        m = REC.match(Path(a.folder).name)
        a.folder, a.date = str(Path(a.folder).parent), a.date or (m.group(1) if m else None)
    folder, day = find(a.folder, a.date)
    print(f"{day}  {folder}" if folder else "nenhuma gravação encontrada")


def cmd_start(a):
    S.wj(STATE, {"stage": "procurando", "started": time.time(), "steps": [], "error": ""})
    LOG.parent.mkdir(parents=True, exist_ok=True)
    LOG.write_text("", encoding="utf-8")
    step("Achar a gravação", "running")
    video = None
    if a.folder and Path(a.folder).is_file():  # he gave the video itself: its folder, its day
        video = Path(a.folder)
        m = REC.match(video.name)
        a.folder, a.date = str(video.parent), a.date or (m.group(1) if m else None)
    folder, day = find(a.folder, a.date)
    if not folder:
        fail("Não achei nenhuma gravação do culto. O HD está conectado? (procurei em todos os discos e nas pastas do OBS)")
    r = S.scan(str(folder), day)
    if r.get("error"):
        fail("Não consegui ler as gravações: " + r["error"])
    if video:  # keep only the recording he pointed at
        r["marks"]["recordings"] = [x for x in r["marks"].get("recordings", [])
                                    if Path(x["path"]).name == video.name] or r["marks"].get("recordings", [])
    sess = session_from_marks(r["marks"])
    old = S.rj(WORK / "session.json", {})
    if old.get("source") == sess["source"] and (WORK / "culto.json").exists() and not a.fresh:
        sess.update({k: old[k] for k in ("from", "to", "midas_gaps", "midas_clips") if k in old})
    S.wj(WORK / "session.json", {**sess, "folder": str(folder)})
    step("Achar a gravação", "done", note=f"{Path(sess['source']).name} ({day})")
    save(stage="preparando", recording=sess["source"], day=day, marked=sess["marked"])
    print(f"gravação: {sess['source']}  pregação {sess['from']:.0f}s–{sess['to']:.0f}s  marcas do Midas: {'sim' if sess['marked'] else 'não'}")
    # skip what is already done for this recording (a restart after a crash or a closed laptop)
    same = old.get("source") == sess["source"] and not a.fresh
    steps = [s for s in S.prepare_steps(sess)
             if not (same and {"Cópia leve para o player": "proxy.mp4", "Transcrição": "culto.json",
                               "Análise de som e imagem": "culto.signals.json"}.get(s[0]) and
                     (WORK / {"Cópia leve para o player": "proxy.mp4", "Transcrição": "culto.json",
                              "Análise de som e imagem": "culto.signals.json"}[s[0]]).exists())]
    bad = run_steps(steps)
    if bad:
        fail(f"{bad} falhou. Detalhes em work\\jobs\\auto.log")
    save(stage="sugestoes")
    if same and (WORK / "suggest.json").exists() and S.rj(WORK / "suggest.json", {}).get("auto_for") == sess["source"]:
        print("sugestões já prontas")
        return
    step("Sugestões do Claude", "running")
    rc = subprocess.call([S.PY, "tools/suggest.py", "run"], cwd=str(KIT))
    if rc == 3:
        step("Sugestões do Claude", "waiting")
        save(stage="sugestoes", waiting="claude")
        print("PRECISA_DO_CLAUDE: escreva work\\suggest.json (references/suggest.md) e rode `py -3.12 tools\\auto.py finish`")
        sys.exit(10)
    if rc:
        fail("As sugestões falharam. Peça ao Claude: \"sugere os cortes\".")
    step("Sugestões do Claude", "done")


def cmd_finish(a):
    sess = S.rj(WORK / "session.json", {})
    if not (WORK / "suggest.json").exists():
        fail("Falta work\\suggest.json (as sugestões).")
    rc = subprocess.call([S.PY, "tools/suggest.py", "check"], cwd=str(KIT))
    if rc:
        fail("suggest.json com problema (suggest.py check).")
    sug = S.rj(WORK / "suggest.json", {})
    sug["auto_for"] = sess.get("source")
    sug.setdefault("restored", [])
    S.wj(WORK / "suggest.json", sug)
    step("Sugestões do Claude", "done")
    save(stage="renderizando", waiting=None)
    steps = S.clip_steps() + S.sermon_steps() + [("Miniaturas", [S.PY, "tools/thumb.py", "--n", "4"])]
    if not (KIT / "tools/thumb.py").exists():
        steps = steps[:-1]
    bad = run_steps(steps)
    if bad and bad != "Miniaturas":
        fail(f"{bad} falhou. Detalhes em work\\jobs\\auto.log")
    S.wj(WORK / "post.json", {"state": "novo"})
    save(stage="revisar", ready=time.time())
    print("PRONTO: o editor revisa no app (aba Revisar) e clica em Postar.")


def cmd_wait_post(a):
    end = time.time() + a.hours * 3600
    while time.time() < end:
        p = S.rj(WORK / "post.json", {}) or {}
        if p.get("state") == "pedido":
            print(json.dumps(p, ensure_ascii=False, indent=1))
            return
        time.sleep(5)
    print("ninguém clicou em Postar")
    sys.exit(2)


def cmd_post(a):
    """Upload progress for the app's Revisar screen: --state postando|postado|erro, --progress text, --link sermon=URL / 0=URL."""
    p = S.rj(WORK / "post.json", {}) or {}
    if a.state:
        p["state"] = {"erro": "novo"}.get(a.state, a.state)  # an error gives the button back
    if a.progress is not None:
        p["progress"] = a.progress
    p["error"] = a.error or ""
    links = p.setdefault("links", {})
    for kv in a.link or []:
        k, _, url = kv.partition("=")
        links[k.strip()] = url.strip()
    S.wj(WORK / "post.json", p)
    if a.state in ("postando", "postado"):
        save(stage=a.state)
    print(p.get("state"), p.get("progress", ""), json.dumps(links, ensure_ascii=False))


def cmd_status(a):
    st = load()
    cur = next((x["label"] for x in st.get("steps", []) if x.get("status") in ("running", "waiting")), "")
    print(st.get("stage", "parado"), cur, st.get("error", ""))


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    for n in ("start", "find"):
        p = sub.add_parser(n)
        p.add_argument("--folder")
        p.add_argument("--date")
        p.add_argument("--fresh", action="store_true", help="redo everything even if this recording was prepared")
    sub.add_parser("finish")
    w = sub.add_parser("wait-post")
    w.add_argument("--hours", type=float, default=48)
    sub.add_parser("status")
    q = sub.add_parser("post")
    q.add_argument("--state", choices=["postando", "postado", "erro"])
    q.add_argument("--progress")
    q.add_argument("--error")
    q.add_argument("--link", action="append")
    a = ap.parse_args()
    {"start": cmd_start, "find": cmd_find, "finish": cmd_finish, "wait-post": cmd_wait_post, "status": cmd_status,
     "post": cmd_post}[a.cmd](a)
