"""Double-click (or the desktop shortcut) to open the Kit IDE app: updates from GitHub first, then opens the browser.
Runs without a console window (pythonw). Errors go to work\\app.log."""
import runpy, subprocess, sys
from pathlib import Path

KIT = Path(__file__).resolve().parent
(KIT / "work").mkdir(exist_ok=True)
log = open(KIT / "work/app.log", "a", encoding="utf-8", buffering=1)
sys.stdout = sys.stderr = log
py = Path(sys.executable)
console_py = py.with_name("python.exe") if py.name.lower() == "pythonw.exe" else py
try:
    r = subprocess.run([str(console_py), str(KIT / "update.py"), "--apply"], capture_output=True, text=True,
                       encoding="utf-8", errors="replace", timeout=180,
                       creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    print("update:", r.stdout.strip(), r.stderr.strip()[-300:])
except Exception as e:  # offline: open what we have
    print("update skipped:", e)
sys.argv = [str(KIT / "app/server.py")]
runpy.run_path(str(KIT / "app/server.py"), run_name="__main__")
