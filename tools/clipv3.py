"""One vertical clip with engine v3 (plan + Remotion render). Same arguments as tools/clip.py plus --slug.

  py tools\\clipv3.py <source> <from s> <to s> <out.mp4> --slug corte-01 [--title ..] [--name ..] [--track 0]
                      [--transcript work\\culto.json] [--extra '{"enfase": [...], "cartoes": [...], "radio": [...]}']

The plan stays in work\\clips\\<slug>\\ so the "Ajustar" step can fine-tune it and render again.
"""
import sys as _s; _s.stdout.reconfigure(errors="replace")
import argparse, json, shutil, sys
from pathlib import Path

KIT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(KIT / "tools"))


def ready():
    """v3 needs Node + the Remotion packages (setup installs them); otherwise the kit uses clip.py."""
    return bool(shutil.which("npx") or shutil.which("npx.cmd")) and (KIT / "clips/node_modules/remotion").exists()


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("source"); ap.add_argument("start", type=float); ap.add_argument("end", type=float); ap.add_argument("out")
    ap.add_argument("--slug", required=True); ap.add_argument("--title", default=""); ap.add_argument("--name", default="")
    ap.add_argument("--track", type=int, default=0); ap.add_argument("--transcript"); ap.add_argument("--extra")
    ap.add_argument("--variant", default="")
    x = ap.parse_args()
    import clipplan, cliprender
    job, _ = clipplan.plan(x.source, x.start, x.end, x.slug, x.title, x.name, x.transcript, x.track,
                           json.loads(x.extra) if x.extra else None, variant=x.variant)
    (job / "out.txt").write_text(x.out, encoding="utf-8")
    cliprender.render(job, x.out)
