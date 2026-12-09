"""Keep the kit up to date from GitHub (repo in kit.json "update_repo", e.g. "owner/ide-sermon-kit").

  py update.py --check    compares VERSION with GitHub's, writes work/update.json
  py update.py --apply    downloads the newest kit and copies it over this folder

Never touched by an update (the editor's own data): work\\, kit.json (new keys are added, his values kept), log.md,
lessons.md, and anything not in the GitHub copy.
"""
import sys as _s
if _s.stdout:
    _s.stdout.reconfigure(errors="replace")
import io, json, shutil, sys, urllib.request, zipfile
from pathlib import Path

KIT = Path(__file__).resolve().parent
KEEP = {"work", "log.md", "lessons.md", ".git"}
UA = {"User-Agent": "kit-ide-updater"}


def cfg():
    return json.loads((KIT / "kit.json").read_text(encoding="utf-8"))


def local_version():
    p = KIT / "VERSION"
    return p.read_text(encoding="utf-8").strip() if p.exists() else "0"


def vkey(v):
    """2026.12.10.1 > 2026.12.9.3: compare the numbers, not the text."""
    return tuple(int(x) if x.isdigit() else 0 for x in str(v).strip().split("."))


def fetch(url, timeout=8):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=timeout) as r:
        return r.read()


def check():
    repo, branch = cfg().get("update_repo"), cfg().get("update_branch", "main")
    info = {"current": local_version(), "latest": None, "available": False}
    if repo:
        try:
            latest = fetch(f"https://raw.githubusercontent.com/{repo}/{branch}/VERSION").decode().strip()
            info.update(latest=latest, available=vkey(latest) > vkey(info["current"]))
        except Exception as e:
            info["error"] = str(e)[:200]
    (KIT / "work").mkdir(exist_ok=True)
    (KIT / "work/update.json").write_text(json.dumps(info), encoding="utf-8")
    return info


def apply():
    info = check()
    if not info["available"]:
        print("já está na versão mais nova", info["current"])
        return
    repo, branch = cfg()["update_repo"], cfg().get("update_branch", "main")
    z = zipfile.ZipFile(io.BytesIO(fetch(f"https://codeload.github.com/{repo}/zip/refs/heads/{branch}", 120)))
    root = z.namelist()[0].split("/")[0]
    old_cfg = cfg()
    lock = KIT / "clips/package-lock.json"
    old_lock = lock.read_bytes() if lock.exists() else b""
    for name in z.namelist():
        rel = name[len(root) + 1:]
        if not rel or name.endswith("/") or rel.split("/")[0] in KEEP:
            continue
        dest = KIT / rel
        if rel == "kit.json":
            new = json.loads(z.read(name).decode("utf-8"))
            merged = {**new, **{k: v for k, v in old_cfg.items() if not k.startswith("update_")}}
            dest.write_text(json.dumps(merged, ensure_ascii=False, indent=2), encoding="utf-8")
            continue
        dest.parent.mkdir(parents=True, exist_ok=True)
        with z.open(name) as src, open(dest, "wb") as out:
            shutil.copyfileobj(src, out)
    (KIT / "work/update.json").write_text(json.dumps({"current": info["latest"], "available": False}), encoding="utf-8")
    print("atualizado para", info["latest"])
    if lock.exists() and lock.read_bytes() != old_lock and shutil.which("npm"):
        # the clip engine's packages changed: reinstall in the background (clips fall back to ffmpeg meanwhile)
        import subprocess
        log = open(KIT / "work/npm.log", "w", encoding="utf-8")
        subprocess.Popen("npm ci --no-audit --no-fund && npx --yes remotion browser ensure", shell=True,
                         cwd=str(KIT / "clips"), stdout=log, stderr=subprocess.STDOUT,
                         creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        print("pacotes dos cortes: reinstalando (work/npm.log)")


if __name__ == "__main__":
    apply() if "--apply" in sys.argv else print(check())
