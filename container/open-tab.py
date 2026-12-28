#!/usr/bin/python3
"""Host half of /fork for Claude Code in a container: opens each queued fork in a terminal tab.

Started by the claude-fork-tab.path user unit when queue/ holds a request. It
only ever runs the configured launcher on a saved conversation; every field is checked.
"""
import json, os, re, shlex, subprocess, sys, time
from pathlib import Path

HOME = Path.home()
BASE = Path(__file__).resolve().parent
QUEUE, RESULTS = BASE / "queue", BASE / "results"
CONFIG = json.loads((BASE / "config.json").read_text())  # written by install.sh
LAUNCHER, HOME_MOUNT = CONFIG["launcher"], CONFIG["home_mount"]
WARP = Path(os.environ.get("XDG_DATA_HOME") or HOME / ".local/share") / "warp-terminal/tab_configs"
PREFIX = "claude_container_fork_"
LINGER = 20  # seconds Warp gets to read its tab config before it is removed


def shell_word(text):
    """One bash word on one line; braces escaped since Warp fills in {{name}}."""
    for a, b in (("\\", "\\\\"), ("'", "\\'"), ("\r", ""), ("\n", "\\n"), ("\t", "\\t"), ("{", "\\x7b")):
        text = text.replace(a, b)
    return f"$'{text}'"


def run(argv):
    done = subprocess.run(argv, capture_output=True, text=True, timeout=10)
    if done.returncode:
        raise RuntimeError(done.stderr.strip() or f"{argv[0]} exited {done.returncode}")


def open_tab(req):
    if not os.access(LAUNCHER, os.X_OK):
        raise RuntimeError(f"launcher not found at {LAUNCHER}; run install.sh again")
    sid, mode, prompt = req["id"], req.get("mode"), req.get("prompt") or ""
    if not re.fullmatch(r"[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}", sid):
        raise ValueError("bad session id")
    if not isinstance(prompt, str) or "\0" in prompt:
        raise ValueError("bad prompt")
    # The container sees the home folder at HOME_MOUNT.
    root = req["root"]
    if ".." in root.split("/"):
        raise ValueError("bad folder")
    if root != HOME_MOUNT and not root.startswith(HOME_MOUNT + "/"):
        raise ValueError(f"{root} is not a folder on the host")
    root = str(HOME) + root[len(HOME_MOUNT):]
    if not os.path.isdir(root):
        raise ValueError(f"no folder {root}")

    args = [shlex.quote(LAUNCHER) if req["terminal"] == "Warp" else LAUNCHER, "--resume", sid, "--fork-session"]
    if mode:
        if not re.fullmatch(r"[A-Za-z]+", mode):
            raise ValueError("bad permission mode")
        args += ["--permission-mode", "manual" if mode == "default" else mode]

    if req["terminal"] == "Warp":
        if "{{" in root:
            raise ValueError("Warp cannot open a folder named with {{")
        command = " ".join(args) + (f" -- {shell_word(prompt)}" if prompt else "")
        name = f"{PREFIX}{sid[:8]}_{time.time_ns()}"
        WARP.mkdir(parents=True, exist_ok=True)
        (WARP / f"{name}.toml").write_text(
            'name = "Claude fork"\n\n[[panes]]\nid = "main"\ntype = "terminal"\n'
            f"directory = {json.dumps(root)}\ncommands = [{json.dumps(command)}]\n"
        )
        run(["xdg-open", f"warp://tab_config/{name}"])
    elif req["terminal"] == "Ptyxis":
        # Interactive, so that .bashrc sets what the launcher needs; the shell
        # afterwards keeps the tab open once Claude exits.
        run(["ptyxis", "--tab", "-d", root, "--", "bash", "-ic", '"$@"; exec bash', "claude-fork",
             *args, *(["--", prompt] if prompt else [])])
    else:
        raise ValueError("unknown terminal")


def handle(path):
    try:
        req = json.loads(path.read_text())
    except FileNotFoundError:
        return
    except ValueError:
        if time.time() - path.stat().st_mtime < 2:
            return  # still being written
        req = {}
    path.unlink(missing_ok=True)
    try:
        open_tab(req)
        answer = {"ok": True}
    except Exception as error:
        answer = {"ok": False, "error": f"{error}" or type(error).__name__}
        print(answer["error"], file=sys.stderr)
    tmp = RESULTS / f".{path.name}"
    tmp.write_text(json.dumps(answer))
    tmp.rename(RESULTS / path.name)


def main():
    RESULTS.mkdir(exist_ok=True)
    until = time.monotonic() + LINGER
    while time.monotonic() < until:
        for path in sorted(QUEUE.iterdir()):
            handle(path)
            until = time.monotonic() + LINGER
        time.sleep(0.2)
    now = time.time()
    for folder, pattern in ((WARP, f"{PREFIX}*.toml"), (RESULTS, "*")):
        for old in folder.glob(pattern):
            if now - old.stat().st_mtime > LINGER - 1:
                old.unlink(missing_ok=True)


main()
