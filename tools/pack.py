"""Build the zip the editor installs from: dist\\Kit IDE.zip (one "Kit IDE" folder inside).

  py tools\\pack.py [--out dist\\Kit IDE.zip]

Leaves out: .git, work\\ (except LEIA.txt), clips\\node_modules and clips\\out (setup.ps1 runs npm ci), caches,
dist\\, and anything with "epidemic" in its path (borrowed sounds stay on Phill's laptop only).
"""
import sys as _s
_s.stdout.reconfigure(encoding="utf-8", errors="replace")
import argparse, zipfile
from pathlib import Path

KIT = Path(__file__).resolve().parent.parent
SKIP_DIRS = {".git", "node_modules", "__pycache__", "dist", "out"}


def keep(rel: Path) -> bool:
    parts = rel.parts
    if any(p in SKIP_DIRS for p in parts[:-1]) or "epidemic" in str(rel).lower():
        return False
    if parts[0] == "work":
        return rel.name == "LEIA.txt"
    return not rel.name.endswith(".pyc")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(KIT / "dist" / "Kit IDE.zip"))
    a = ap.parse_args()
    out = Path(a.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    must = ["Kit IDE.pyw", "INSTALAR.md", "kit.json", "VERSION", "app/studio.js", "clips/package-lock.json",
            ".claude/skills/ide-sermon-edit/SKILL.md", "tools/auto.py", "tools/thumb.py", "assets/fonts/Anton-Regular.ttf"]
    missing = [m for m in must if not (KIT / m).exists()]
    if missing:
        sys.exit("faltando: " + ", ".join(missing))
    n = size = 0
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        for f in sorted(KIT.rglob("*")):
            rel = f.relative_to(KIT)
            if f.is_file() and keep(rel):
                z.write(f, Path("Kit IDE") / rel)
                n += 1
                size += f.stat().st_size
    print(f"{out}  {n} arquivos  {size / 1e6:.0f} MB -> {out.stat().st_size / 1e6:.0f} MB zip")


if __name__ == "__main__":
    import sys
    main()
