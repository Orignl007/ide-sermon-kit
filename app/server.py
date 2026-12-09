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
PORT = 8777
PY = sys.executable
if Path(PY).name.lower() == "pythonw.exe" and Path(PY).with_name("python.exe").exists():
    PY = str(Path(PY).with_name("python.exe"))  # tools print progress; pythonw has no stdout
sys.path.insert(0, str(KIT / "tools"))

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
                    return
            JOB.update(status="done", ended=time.time(), step="")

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
    src, a, b, tr = sess["source"], float(sess["from"]), float(sess["to"]), str(sess.get("track", 0))
    pa, pb = max(0, a - 120), b + 120
    return run_job("prepare", [
        ("Cópia leve para o player", [PY, "tools/proxy.py", src, str(pa), str(pb), "--track", tr]),
        ("Transcrição", [PY, "tools/transcribe.py", src, "work/culto", "--from", str(a), "--to", str(b),
                         "--track", tr]),
        ("Análise de som e imagem", [PY, "tools/signals.py", src, "work/culto", "--track", tr]),
    ])


def render_sermon():
    sess, sug = rj(WORK / "session.json", {}), rj(WORK / "suggest.json", {})
    sm = sug.get("sermon") or {"from": sess["from"], "to": sess["to"]}
    meta = sug.get("meta", {})
    title = meta.get("titulo") or "Pregação"
    out = out_dir() / f"{sess.get('date', '')} {safe_name(title)}.mp4".strip()
    plan = {"source": sess["source"], "start": sm["from"], "end": sm["to"], "audio_track": int(sess.get("track", 0)),
            "cuts": [[c["from"], c["to"]] for c in sug.get("cuts", []) if c.get("on")],
            "transcript": "work/culto.json", "out": str(out)}
    wj(WORK / "plan.json", plan)
    sess["sermon_out"] = str(out)
    wj(WORK / "session.json", sess)
    return run_job("sermon", [("Renderizando a pregação", [PY, "tools/render.py", "work/plan.json"])])


def render_clips(only=None):
    sess, sug = rj(WORK / "session.json", {}), rj(WORK / "suggest.json", {})
    name = (sug.get("meta") or {}).get("pregador", "")
    folder = out_dir() / f"{sess.get('date', '')} Cortes"
    steps, outs = [], {}
    for i, c in enumerate(sug.get("clips", [])):
        if not c.get("on") or (only is not None and i != only):
            continue
        out = folder / f"{i + 1:02d} {safe_name(c.get('title') or 'corte')}.mp4"
        outs[str(i)] = str(out)
        steps.append((f"Corte {i + 1}: {c.get('title', '')}",
                      [PY, "tools/clip.py", sess["source"], str(c["from"]), str(c["to"]), str(out),
                       "--title", c.get("title", ""), "--name", name, "--track", str(sess.get("track", 0)),
                       "--extra", json.dumps({"enfase": c.get("enfase", []), "cartoes": c.get("cartoes", [])},
                                             ensure_ascii=False)]))
    if not steps:
        return False
    sess.setdefault("clip_out", {}).update(outs)
    wj(WORK / "session.json", sess)
    return run_job("clips", steps)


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
            "workdir": str(WORK), "kit": kit()}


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

    def media(self, path):
        p = Path(path).resolve()
        allowed = [WORK.resolve(), out_dir().resolve()]
        if not any(str(p).lower().startswith(str(x).lower()) for x in allowed) or not p.is_file():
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
        f = APP / ("index.html" if u.path in ("/", "") else u.path.lstrip("/"))
        if f.resolve().parent == APP.resolve() and f.is_file():
            return self.send(200, f.read_bytes(), mimetypes.guess_type(f.name)[0] or "text/plain")
        if u.path == "/logo.png":
            return self.send(200, (KIT / "assets/logo-ide.png").read_bytes(), "image/png")
        self.send(404, {"error": "not found"})

    def do_POST(self):
        u = urlparse(self.path)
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
