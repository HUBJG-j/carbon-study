"""CML desktop shortcut: start the local service once; open the browser only on user launch."""

import json
import subprocess
import sys
import time
from pathlib import Path
from urllib.request import Request, build_opener, ProxyHandler
import webbrowser

ROOT = Path(__file__).resolve().parents[1]
RUN = ROOT / ".runtime"
CFG = json.loads((RUN / "config.json").read_text(encoding="utf-8-sig"))
URL = "http://127.0.0.1:" + str(int(CFG["port"]))
opener = build_opener(ProxyHandler({}))


def status():
    try:
        with opener.open(URL + "/api/health", timeout=1) as reply:
            data = json.load(reply)
            return bool(data.get("ok")) and data.get("service") == "carbon-model-lab"
    except (OSError, ValueError):
        return False


def main():
    if "--stop" in sys.argv or "--restart" in sys.argv:
        if status():
            key = (RUN / "shutdown.key").read_text().strip()
            request = Request(
                URL + "/api/local-stop",
                data=b"{}",
                headers={"Content-Type": "application/json", "X-CML": "1", "X-CML-Stop": key},
            )
            with opener.open(request, timeout=10) as r:
                if not json.load(r).get("ok"):
                    raise RuntimeError("The application declined to stop")
            for _ in range(60):
                if not status():
                    break
                time.sleep(0.25)
            if status():
                raise RuntimeError("A backup or teaching session is still active")
        if "--stop" in sys.argv:
            return
    if not status():
        if not Path(CFG["home"]).anchor or not Path(Path(CFG["home"]).anchor).is_dir():
            raise RuntimeError("Library drive is not connected. No substitute location is allowed.")
        if not (ROOT / "dist" / "index.html").exists():
            raise RuntimeError("Build the UI before starting.")
        with (RUN / "service.out.log").open("ab") as out, (RUN / "service.err.log").open("ab") as err:
            p = subprocess.Popen(
                [
                    CFG["node"],
                    "--disable-warning=ExperimentalWarning",
                    str(ROOT / "server" / "index.ts"),
                ],
                cwd=ROOT,
                stdout=out,
                stderr=err,
                stdin=subprocess.DEVNULL,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
        for _ in range(65):
            if status():
                break
            if p.poll() is not None:
                break
            time.sleep(0.3)
        if not status():
            raise RuntimeError("Service failed to start. Check the service log.")
    if "--open" in sys.argv:
        webbrowser.open(URL, new=2)
    if sys.stdout:
        print("CML ready:", URL)


if __name__ == "__main__":
    try:
        main()
    except Exception as err:
        with (RUN / "desktop.log").open("a", encoding="utf8") as f:
            f.write(time.strftime("%Y-%m-%d %H:%M:%S ") + str(err) + "\n")
        if sys.stderr:
            print(err, file=sys.stderr)
        sys.exit(1)
