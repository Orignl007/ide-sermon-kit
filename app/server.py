"""Kit IDE app: the whole weekly workflow in the browser (http://127.0.0.1:8777).

  py app\\server.py [--no-browser]

Local only (binds 127.0.0.1). State lives in work\\ (session.json, suggest.json, jobs\\). Heavy steps run the same
tools\\*.py scripts Claude uses, in a background thread, one job at a time; the page polls /api/state.
"""
import sys as _s
if _s.stdout:
    _s.stdout.reconfigure(errors="replace")
import json, mimetypes, os, re, subprocess, sys, threading, time, webbrowser
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from pathlib import Path
from urllib.parse import urlparse, parse_qs

KIT = Path(__file__).resolve().parent.parent
APP = KIT / "app"
WORK = KIT / "work"
JOBS = WORK / "jobs"
PORT = int(os.environ.get("KIT_PORT", 8777))
PY = sys.executable
if Path(PY).name.lower() == "pythonw.exe" and Path(PY).with_name("python.exe").exists():
    PY = str(Path(PY).with_name("python.exe"))  # tools print progress; pythonw has no stdout
sys.path.insert(0, str(KIT / "tools"))

import clipv3
V3 = clipv3.ready()  # engine v3 (Remotion) when Node + clips/node_modules are installed, else the ffmpeg clip.py

JOB = {"name": None, "status": "idle", "started": 0, "ended": 0, "error": ""}
LOCK = threading.Lock()


def rj(p, default=None):
    try:
        return json.loads(Path(p).read_text(encoding="utf-8"))
    except Exception:
        return default


def wj(p, data):
    Path(p).parent.mkdir(parents=True, exist_ok=True)
    tmp = Path(str(p) + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    os.replace(tmp, p)


def kit():
    return rj(KIT / "kit.json", {})


def out_dir():
    return Path(os.path.expandvars(kit().get("output_folder", "%USERPROFILE%\\Videos\\Sermoes IDE")))


def safe_name(s):
    s = re.sub(r'\s*[<>:"/\\|?*]+\s*', " - ", s)
    return re.sub(r"\s+", " ", s).strip(" -")[:90] or "pregacao"


def version():
    return (KIT / "VERSION").read_text(encoding="utf-8").strip() if (KIT / "VERSION").exists() else "dev"


# ---------------- jobs ----------------
def run_job(name, steps):
    """steps = [(label, argv)]; runs in a thread, log in work/jobs/<name>.log"""
    with LOCK:
        if JOB["status"] == "running":
            return False
        JOB.update(name=name, status="running", started=time.time(), ended=0, error="", step="")
    JOBS.mkdir(parents=True, exist_ok=True)
    logp = JOBS / f"{name}.log"

    def work():
        with open(logp, "w", encoding="utf-8") as log:
            for label, argv in steps:
                JOB["step"] = label
                log.write(f"\n== {label}\n")
                log.flush()
                env = dict(os.environ, PYTHONIOENCODING="utf-8")
                p = subprocess.Popen(argv, cwd=str(KIT), stdout=log, stderr=subprocess.STDOUT, env=env,
                                     creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
                rc = p.wait()
                if rc:
                    JOB.update(status="error", ended=time.time(),
                               error=f"{label} falhou" + (" (Claude não instalado)" if rc == 3 else ""))
                    log.write(f"\n!! saiu com código {rc}\n")
                    post = rj(WORK / "post.json", {}) or {}
                    if name == "sermon" and post.get("state") == "renderizando":
                        wj(WORK / "post.json", {**post, "state": "novo",
                                                "error": "A pregação não renderizou de novo. Clique em Postar outra vez ou peça ajuda ao Claude."})
                    return
            JOB.update(status="done", ended=time.time(), step="")
            if name == "sermon":
                post = rj(WORK / "post.json", {}) or {}
                if post.get("state") == "renderizando":
                    wj(WORK / "post.json", {**post, "state": "pedido", "asked": time.time()})

    threading.Thread(target=work, daemon=True).start()
    return True


def log_tail(name, n=40):
    p = JOBS / f"{name}.log"
    if not p.exists():
        return ""
    txt = p.read_text(encoding="utf-8", errors="replace").replace("\r", "\n")
    return "\n".join([l for l in txt.splitlines() if l.strip()][-n:])


# ---------------- actions ----------------
def scan(folder, date=None):
    argv = [PY, "tools/find_marks.py", folder, "--out", "work/marks.json"] + (["--date", date] if date else [])
    r = subprocess.run(argv, cwd=str(KIT), capture_output=True, text=True, encoding="utf-8", errors="replace",
                       creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    if r.returncode:
        return {"error": (r.stderr or r.stdout).strip()[-400:]}
    s = rj(WORK / "session.json", {})
    s["folder"] = folder
    wj(WORK / "session.json", s)
    return {"marks": rj(WORK / "marks.json"), "text": r.stdout}


def prepare(sess):
    return run_job("prepare", prepare_steps(sess))


def prepare_steps(sess):
    src, a, b, tr = sess["source"], float(sess["from"]), float(sess["to"]), str(sess.get("track", 0))
    pa, pb = max(0, a - 120), b + 120
    return [
        ("Cópia leve para o player", [PY, "tools/proxy.py", src, str(pa), str(pb), "--track", tr]),
        ("Transcrição", [PY, "tools/transcribe.py", src, "work/culto", "--from", str(pa), "--to", str(pb),
                         "--track", tr]),
        ("Análise de som e imagem", [PY, "tools/signals.py", src, "work/culto", "--track", tr]),
    ]


def render_sermon():
    return run_job("sermon", sermon_steps())


def sermon_steps():
    sess, sug = rj(WORK / "session.json", {}), rj(WORK / "suggest.json", {})
    sm = sug.get("sermon") or {"from": sess["from"], "to": sess["to"]}
    meta = sug.get("meta", {})
    title = meta.get("titulo") or "Pregação"
    out = out_dir() / f"{sess.get('date', '')} {safe_name(title)}.mp4".strip()
    plan = {"source": sess["source"], "start": sm["from"], "end": sm["to"], "audio_track": int(sess.get("track", 0)),
            "cuts": [[c["from"], c["to"]] for c in sug.get("cuts", []) if c.get("on")],
            "transcript": "work/culto.json", "out": str(out)}
    hook, use_hook = hook_step(sess, sug)
    if use_hook:  # also when hook.mp4 is already up to date and needs no new render
        plan["hook"] = str(WORK / "hook.mp4")
    wj(WORK / "plan.json", plan)
    sess["sermon_out"] = str(out)
    wj(WORK / "session.json", sess)
    return hook + [("Renderizando a pregação", [PY, "tools/render.py", "work/plan.json"])]


def hook_step(sess, sug):
    """The 8-25 s opening hook (16:9, before the intro): suggest.json "hook", else the first clip's start.
    Returns (steps, use): use is True whenever the video opens with a hook; steps is [] when hook.mp4 is current."""
    if not V3:
        return [], False
    cfg = (rj(KIT / "style/clips.json", {}).get("v3") or {}).get("hook") or {}
    hk = sug.get("hook")
    if not hk:  # no hook picked: the start of the best clip
        c = next((c for c in sug.get("clips", []) if c.get("on")), None)
        if not c:
            return [], False
        hk = {"from": c["from"], "to": min(c["to"], c["from"] + cfg.get("fallback_seconds", 15)), "enfase": c.get("enfase", [])}
    a = float(hk["from"])
    b = min(float(hk["to"]), a + cfg.get("max_seconds", 25))
    extra = {k: hk.get(k, []) for k in ("enfase", "cartoes", "flash")}
    sig = {"source": sess["source"], "from": a, "to": b, "extra": extra}
    if (WORK / "hook.mp4").exists() and rj(WORK / "hook.json", {}) == sig:
        return [], True
    (WORK / "hook.mp4").unlink(missing_ok=True)  # a failed render must not leave the old hook under the new range
    wj(WORK / "hook.json", sig)
    return [("Abertura (gancho)", [PY, "tools/clipv3.py", sess["source"], str(a), str(b), str(WORK / "hook.mp4"),
                                   "--slug", "gancho", "--variant", "hook", "--track", str(sess.get("track", 0)),
                                   "--extra", json.dumps(extra, ensure_ascii=False)])], True


def render_clips(only=None):
    steps = clip_steps(only)
    return run_job("clips", steps) if steps else False


def clip_steps(only=None):
    sess, sug = rj(WORK / "session.json", {}), rj(WORK / "suggest.json", {})
    name = (sug.get("meta") or {}).get("pregador", "")
    folder = out_dir() / f"{sess.get('date', '')} Cortes"
    steps, outs = [], {}
    for i, c in enumerate(sug.get("clips", [])):
        if not c.get("on") or (only is not None and i != only):
            continue
        out = folder / f"{i + 1:02d} {safe_name(c.get('title') or 'corte')}.mp4"
        outs[str(i)] = str(out)
        extra = {k: c.get(k, []) for k in ("enfase", "cartoes", "radio", "pb", "flash")}
        tool = ["tools/clipv3.py"] if V3 else ["tools/clip.py"]
        steps.append((f"Corte {i + 1}: {c.get('title', '')}",
                      [PY, *tool, sess["source"], str(c["from"]), str(c["to"]), str(out),
                       "--title", c.get("title", ""), "--name", name, "--track", str(sess.get("track", 0)),
                       "--extra", json.dumps(extra, ensure_ascii=False)] + (["--slug", f"corte-{i + 1:02d}"] if V3 else [])))
    if steps:
        sess.setdefault("clip_out", {}).update(outs)
        wj(WORK / "session.json", sess)
    return steps


# ---------------- Ajustar (engine v3 fine-tune) ----------------
CLIPDIR = WORK / "clips"


def clip_job(slug):
    p = (CLIPDIR / slug).resolve()
    if p.parent != CLIPDIR.resolve() or not (p / "edit.json").exists():
        raise ValueError("corte não encontrado")
    return p


def clip_list():
    out = []
    for d in sorted(CLIPDIR.glob("*/edit.json")) if CLIPDIR.exists() else []:
        e = rj(d, {})
        out.append({"slug": d.parent.name, "title": e.get("title", ""), "duration": e.get("duration", 0)})
    return out


def clip_music():
    import cliprender
    cfg, seen, out = cliprender.v3(), set(), []
    for d in cliprender.asset_dirs():
        for pat in cfg.get("sounds", {}).get("music", ["music/*.mp3"]):
            for f in sorted(d.glob(pat)):
                if f.is_file() and f.name not in seen:
                    seen.add(f.name)
                    out.append({"name": f.stem.split("__")[0].replace("-", " "), "path": str(f)})
    return out


def clip_props(slug):
    import cliprender
    return cliprender.props(clip_job(slug), cliprender.v3())


def clip_save(slug, e):
    job = clip_job(slug)
    e.pop("look", None)
    wj(job / "edit.json", e)
    return True


def studio_clip(slug):
    """Everything the Ajustar editor (VidEditor's Studio) needs for one clip: the props, each sound's length, the source's."""
    import cliprender
    job = clip_job(slug)
    pr = clip_props(slug)
    files = [x.get("file") for x in pr.get("sfx", [])] + [x.get("file") for x in pr.get("blocks") or []] +         [(pr.get("music") or {}).get("file"), "src.mp4"]
    durs = cliprender.durations(job, [f for f in files if f])
    return {"props": pr, "durs": durs, "src_dur": durs.get("src.mp4", 0)}


def audio_items(slug):
    """The sound library for the editor (tools/sfxlib.py): the editor's own sounds first, then the found ones."""
    import sfxlib
    out = []
    for x in sfxlib.items():
        kind = x["kind"]
        out.append({"id": f"{kind}/{x['id']}", "kind": kind, "title": x["name"], "author": x["pack"], "duration_s": x["duration_s"],
                    "mood": Path(x["path"]).parent.name.lower(), "energy": None, "tags": x["tags"], "use": x.get("use") or "", "license": None, "attribution": None,
                    "file": f"lib/{x['id']}", "fav": x["fav"], "group": x["group"]})
    return out


def clip_render(slug):
    job = clip_job(slug)
    out = (job / "out.txt").read_text(encoding="utf-8").strip() if (job / "out.txt").exists() else \
        str(out_dir() / "Cortes ajustados" / f"{safe_name(rj(job / 'edit.json', {}).get('title') or slug)}.mp4")
    import learn
    learn.record(job)  # approved: learn from what the editor changed (tools/learn.py)
    return run_job("ajustar", [(f"Renderizando {Path(out).stem}", [PY, "tools/cliprender.py", str(job), out])])


def state():
    sess = rj(WORK / "session.json", {})
    files = {k: (WORK / f).exists() for k, f in
             (("proxy", "proxy.mp4"), ("transcript", "culto.json"), ("signals", "culto.signals.json"),
              ("suggest", "suggest.json"))}
    clips = {k: {"path": v, "exists": Path(v).exists()} for k, v in (sess.get("clip_out") or {}).items()}
    so = sess.get("sermon_out")
    upd = rj(WORK / "update.json", {})
    return {"version": version(), "update": upd, "session": sess, "files": files, "job": dict(JOB),
            "log": log_tail(JOB["name"]) if JOB["name"] else "", "clips_out": clips,
            "sermon_out": {"path": so, "exists": bool(so and Path(so).exists())},
            "proxy": dict(rj(WORK / "proxy.json", {}), mtime=int((WORK / "proxy.mp4").stat().st_mtime)
                          if (WORK / "proxy.mp4").exists() else 0),
            "workdir": str(WORK), "kit": kit(),
            "auto": rj(WORK / "auto.json", {}) or {}, "post": rj(WORK / "post.json", {}) or {},
            "thumbs": rj(WORK / "thumbs/thumbs.json", {}) or {}, "dirty": sermon_dirty(),
            "local": {"clips_to": (rj(WORK / "local.json", {}) or {}).get("clips_to", "")}}


def on_cuts():
    sug = rj(WORK / "suggest.json", {}) or {}
    sm = sug.get("sermon") or {}
    return sorted([round(c["from"], 1), round(c["to"], 1)] for c in sug.get("cuts", []) if c.get("on")),         [round(sm.get("from", 0), 1), round(sm.get("to", 0), 1)]


def sermon_dirty():
    """The cuts changed (a Restore) since the sermon was rendered: it must render again before posting."""
    plan = rj(WORK / "plan.json", {}) or {}
    so = (rj(WORK / "session.json", {}) or {}).get("sermon_out")
    if not plan or not so or not Path(so).exists():
        return False
    cuts, sm = on_cuts()
    return cuts != sorted([round(a, 1), round(b, 1)] for a, b in plan.get("cuts", [])) or         sm != [round(plan.get("start", 0), 1), round(plan.get("end", 0), 1)]


def ask_post(b):
    """The editor clicked "Postar no YouTube": save the choices; Claude (waiting on tools/auto.py wait-post) uploads."""
    sug = rj(WORK / "suggest.json", {}) or {}
    if b.get("meta"):
        sug["meta"] = {**sug.get("meta", {}), **b["meta"]}
    cred = hook_credit()
    if cred and cred not in sug.get("meta", {}).get("descricao", ""):
        sug.setdefault("meta", {})["descricao"] = (sug["meta"].get("descricao", "").rstrip() + "\n\n" + cred).strip()
    wj(WORK / "suggest.json", sug)
    sess = rj(WORK / "session.json", {}) or {}
    have = sess.get("clip_out") or {}
    clips = [i for i in b.get("clips", []) if str(i) in have]
    send = [i for i in b.get("send", []) if str(i) in have]  # clips mailed to the music/finishing editor
    to = (b.get("clips_to") or "").strip()
    if to:  # remembered on this PC only (work/ is never in git)
        loc = rj(WORK / "local.json", {}) or {}
        if loc.get("clips_to") != to:
            wj(WORK / "local.json", {**loc, "clips_to": to})
    post = {"state": "pedido", "asked": time.time(), "thumb": b.get("thumb"), "clips": clips,
            "notes": (b.get("notes") or "").strip(), "sermon": sess.get("sermon_out"),
            "clip_files": {str(i): have[str(i)] for i in clips + send}, "send": send,
            "clips_to": to if send else "", "links": {}}
    if sermon_dirty():
        post["state"] = "renderizando"
        wj(WORK / "post.json", post)
        if not render_sermon():
            post["state"] = "pedido"  # a job is running: Claude renders before uploading
            post["rerender"] = True
    wj(WORK / "post.json", post)
    return post


def hook_credit():
    """CC-BY credit line for the music under the opening hook, if the sermon has one."""
    plan = rj(WORK / "plan.json", {}) or {}
    if not plan.get("hook"):
        return ""
    src = ((rj(WORK / "clips/gancho/props.json", {}) or {}).get("music") or {}).get("src")
    return (rj(KIT / "assets/music/hook/credits.json", {}) or {}).get(src or "", "")


def spawn(args):
    """The autopilot from the app (no Claude chat needed until the suggestions)."""
    subprocess.Popen([PY, "tools/auto.py", *args], cwd=str(KIT), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                     creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0) | getattr(subprocess, "DETACHED_PROCESS", 0))
    return True


def pick_folder():
    import tkinter as tk
    from tkinter import filedialog
    root = tk.Tk()
    root.withdraw()
    root.attributes("-topmost", True)
    p = filedialog.askdirectory(title="Pasta com as gravações do culto")
    root.destroy()
    return p


# ---------------- http ----------------
class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def send(self, code, body, ctype="application/json; charset=utf-8", extra=None):
        if isinstance(body, (dict, list)):
            body = json.dumps(body, ensure_ascii=False).encode()
        elif isinstance(body, str):
            body = body.encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def body(self):
        n = int(self.headers.get("Content-Length") or 0)
        return json.loads(self.rfile.read(n) or b"{}") if n else {}

    def media(self, path, allow_any=False):
        p = Path(path).resolve()
        allowed = [WORK.resolve(), out_dir().resolve()]
        if not (allow_any or any(str(p).lower().startswith(str(x).lower()) for x in allowed)) or not p.is_file():
            return self.send(404, {"error": "not found"})
        size = p.stat().st_size
        rng = self.headers.get("Range")
        start, end = 0, size - 1
        if rng:
            m = re.match(r"bytes=(\d*)-(\d*)", rng)
            if m:
                start = int(m[1]) if m[1] else max(0, size - int(m[2]))
                end = int(m[2]) if m[1] and m[2] else size - 1
        end = min(end, size - 1, start + 8 * 1024 * 1024 - 1)
        self.send_response(206 if rng else 200)
        self.send_header("Content-Type", mimetypes.guess_type(p.name)[0] or "application/octet-stream")
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(end - start + 1))
        if rng:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.end_headers()
        with open(p, "rb") as f:
            f.seek(start)
            left = end - start + 1
            try:
                while left > 0:
                    chunk = f.read(min(256 * 1024, left))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    left -= len(chunk)
            except (ConnectionAbortedError, ConnectionResetError, BrokenPipeError):
                pass

    def do_GET(self):
        u = urlparse(self.path)
        q = parse_qs(u.query)
        if u.path == "/api/state":
            return self.send(200, state())
        if u.path == "/api/suggest":
            return self.send(200, rj(WORK / "suggest.json", {}))
        if u.path == "/api/transcript":
            return self.send(200, [{"s": x["start"], "e": x["end"], "t": x["text"]}
                                   for x in rj(WORK / "culto.json", [])])
        if u.path == "/api/marks":
            return self.send(200, rj(WORK / "marks.json", {}))
        if u.path == "/media":
            return self.media(q.get("p", [""])[0])
        if u.path == "/clipfile":
            return self.media(str(WORK / "clips" / q.get("c", [""])[0] / q.get("f", [""])[0]))
        if u.path == "/libfile":
            import sfxlib
            lp = sfxlib.path_of(q.get("id", [""])[0])
            return self.media(lp, allow_any=True) if lp else self.send(404, {"error": "not found"})
        if u.path == "/api/studio/clip":
            try:
                return self.send(200, studio_clip(q.get("c", [""])[0]))
            except Exception as ex:
                return self.send(404, {"error": str(ex)})
        if u.path == "/api/audio":
            return self.send(200, {"items": audio_items(q.get("c", [""])[0])})
        if u.path == "/api/clips":
            return self.send(200, {"clips": clip_list(), "v3": V3})
        if u.path == "/api/learn":
            import learn
            return self.send(200, {"summary": learn.summary()})
        if u.path == "/api/clips/music":
            return self.send(200, {"music": clip_music()})
        if u.path == "/api/clip/props":
            try:
                return self.send(200, clip_props(q.get("c", [""])[0]))
            except Exception as ex:
                return self.send(404, {"error": str(ex)})
        f = APP / ("index.html" if u.path in ("/", "") else u.path.lstrip("/"))
        if f.resolve().parent == APP.resolve() and f.is_file():
            return self.send(200, f.read_bytes(), mimetypes.guess_type(f.name)[0] or "text/plain")
        if u.path == "/thumb":
            f = (WORK / "thumbs" / Path(q.get("f", [""])[0]).name)
            return self.send(200, f.read_bytes(), "image/jpeg") if f.is_file() else self.send(404, {"error": "not found"})
        if u.path == "/logo.png":
            return self.send(200, (KIT / "assets/logo-ide.png").read_bytes(), "image/png")
        self.send(404, {"error": "not found"})

    def do_POST(self):
        u = urlparse(self.path)
        q = parse_qs(u.query)
        b = self.body()
        if u.path == "/api/pick":
            return self.send(200, {"path": pick_folder()})
        if u.path == "/api/scan":
            return self.send(200, scan(b["folder"], b.get("date")))
        if u.path == "/api/session":
            s = rj(WORK / "session.json", {})
            s.update(b)
            wj(WORK / "session.json", s)
            return self.send(200, s)
        if u.path == "/api/prepare":
            s = rj(WORK / "session.json", {})
            return self.send(200, {"ok": prepare(s)})
        if u.path == "/api/suggest/run":
            return self.send(200, {"ok": run_job("suggest", [("Sugestões do Claude", [PY, "tools/suggest.py", "run"])])})
        if u.path == "/api/suggest":
            wj(WORK / "suggest.json", b)
            return self.send(200, {"ok": True})
        if u.path == "/api/render/sermon":
            return self.send(200, {"ok": render_sermon()})
        if u.path == "/api/render/clips":
            return self.send(200, {"ok": render_clips(b.get("only"))})
        if u.path == "/api/post":
            return self.send(200, {"ok": True, "post": ask_post(b)})
        if u.path == "/api/post/cancel":
            p = rj(WORK / "post.json", {}) or {}
            if p.get("state") in ("pedido", "renderizando"):
                wj(WORK / "post.json", {**p, "state": "novo"})
            return self.send(200, {"ok": True})
        if u.path == "/api/auto/start":
            return self.send(200, {"ok": spawn(["start"] + (["--folder", b["folder"]] if b.get("folder") else []))})
        if u.path == "/api/auto/finish":
            return self.send(200, {"ok": spawn(["finish"])})
        if u.path == "/api/clip/save":
            try:
                return self.send(200, {"ok": clip_save(q.get("c", [""])[0], b)})
            except Exception as ex:
                return self.send(200, {"ok": False, "error": str(ex)})
        if u.path == "/api/audio/fav":
            import sfxlib
            iid = str(b.get("id", ""))
            return self.send(200, {"ok": True, "id": iid, "fav": sfxlib.fav(iid.split("/")[-1], bool(b.get("on")))})
        if u.path == "/api/learn/set":
            return self.send(200, {"ok": True, "pref": None})
        if u.path == "/api/clip/render":
            try:
                return self.send(200, {"ok": clip_render(q.get("c", [""])[0])})
            except Exception as ex:
                return self.send(200, {"ok": False, "error": str(ex)})
        if u.path == "/api/open":
            p = Path(b.get("path", ""))
            target = p if p.is_dir() else p.parent
            if target.exists():
                os.startfile(str(target))
            return self.send(200, {"ok": target.exists()})
        if u.path == "/api/update":
            r = subprocess.run([PY, str(KIT / "update.py"), "--apply"], capture_output=True, text=True,
                               encoding="utf-8", errors="replace")
            ok = r.returncode == 0
            if ok and "atualizado" in r.stdout:
                threading.Timer(1.0, restart).start()
            return self.send(200, {"ok": ok, "out": r.stdout[-600:] + r.stderr[-300:]})
        self.send(404, {"error": "not found"})


def restart():
    subprocess.Popen([PY, str(APP / "server.py"), "--no-browser"], cwd=str(KIT),
                     creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    os._exit(0)


def main():
    WORK.mkdir(exist_ok=True)
    try:
        srv = ThreadingHTTPServer(("127.0.0.1", PORT), H)
    except OSError:  # already running: just open the page
        webbrowser.open(f"http://127.0.0.1:{PORT}/")
        return
    if "--no-browser" not in sys.argv:
        threading.Timer(0.6, lambda: webbrowser.open(f"http://127.0.0.1:{PORT}/")).start()
    print(f"Kit IDE em http://127.0.0.1:{PORT}/", flush=True)
    srv.serve_forever()


if __name__ == "__main__":
    if "--no-browser" in sys.argv:
        time.sleep(1.5)  # let the old server release the port after an update
    main()
