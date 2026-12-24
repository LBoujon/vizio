import subprocess
import sys
from pathlib import Path

app_dir = Path(__file__).resolve().parent
launcher = app_dir / "launcher.mjs"
result = subprocess.run(["node", str(launcher), *sys.argv[1:]], cwd=app_dir, check=False)
raise SystemExit(result.returncode)
