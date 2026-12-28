#!/usr/bin/env bash
# Installs /fork-in-a-new-tab. Run on your own machine, not inside a container.
#   ./install.sh direct
#   ./install.sh container --launcher <command> --settings <file> --home-mount <path>
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
die() { echo "error: $*" >&2; exit 1; }
usage() {
  cat >&2 <<'TXT'
usage: install.sh direct
       install.sh container --launcher <command> --settings <file> --home-mount <path>

  --launcher    the command on your machine that starts Claude Code in the
                container and passes its arguments on to claude
  --settings    the file on your machine the container uses as ~/.claude/settings.json
  --home-mount  where the container sees your home folder
TXT
  exit 2
}

install_direct() {
  command -v claude >/dev/null || die "claude is not installed"
  claude plugin marketplace add "$here"
  claude plugin install fork-tab@claude-code-fork-tab
  echo "Done. Start a new claude session, or type /reload-plugins in an open one."
}

install_container() {
  local launcher="" settings="" mount=""
  while [ $# -gt 0 ]; do
    [ $# -ge 2 ] || usage
    case "$1" in
      --launcher) launcher="$2" ;;
      --settings) settings="$2" ;;
      --home-mount) mount="${2%/}" ;;
      *) usage ;;
    esac
    shift 2
  done
  [ -n "$launcher" ] && [ -n "$settings" ] && [ -n "$mount" ] || usage
  [[ "$mount" == /* ]] || die "--home-mount must be an absolute path"
  [ "$mount" = "$HOME" ] || [ ! -d "$mount" ] || die "$mount exists here; run this on your own machine, not inside the container"

  local base="$HOME/.claude-fork-tab" units="$HOME/.config/systemd/user" command
  command="$(type -P "$launcher")" || die "$launcher is not a command"
  command="$(cd "$(dirname "$command")" && pwd)/$(basename "$command")"
  command -v python3 >/dev/null || die "python3 is needed"
  command -v systemctl >/dev/null || die "systemd is needed (Linux only)"
  python3 - "$settings" <<'PY' || die "$settings is missing, or is not plain JSON with an \"env\" object; nothing was changed"
import json, sys
try:
    ok = isinstance(json.load(open(sys.argv[1])).get("env", {}), dict)
except (OSError, ValueError, AttributeError):
    ok = False
sys.exit(not ok)
PY

  mkdir -p "$base/queue" "$base/results" "$base/mod" "$units"
  cp -R "$here/container/mod/." "$base/mod/"
  install -m 755 "$here/container/open-tab.py" "$base/open-tab.py"
  install -m 644 "$here"/container/systemd/claude-fork-tab.* "$units/"

  # Settings are written in place, as the file may be mounted into the container.
  python3 - "$settings" "$mount" "$command" "$base/config.json" <<'PY'
import json, shutil, sys
path, mount, launcher, config = sys.argv[1:]
with open(config, "w") as f:
    json.dump({"launcher": launcher, "home_mount": mount}, f, indent=2)
with open(path) as f:
    settings = json.load(f)
env = settings.setdefault("env", {})
mod = f"{mount}/.claude-fork-tab/mod"
dirs = [d for d in env.get("CLAUDE_CODE_PLUGIN_DIRS", "").split(":") if d]
wanted = {"CLAUDE_CODE_PLUGIN_DIRS": ":".join(dirs if mod in dirs else dirs + [mod]), "CLAUDE_FORK_TAB_HOME": mount}
if any(env.get(k) != v for k, v in wanted.items()):
    shutil.copy2(path, path + ".bak-fork-tab")
    env.update(wanted)
    with open(path, "w") as f:
        f.write(json.dumps(settings, indent=2, ensure_ascii=False) + "\n")
PY

  systemctl --user daemon-reload
  systemctl --user enable --now claude-fork-tab.path
  echo "Done. Start a new session with $launcher."
}

mode="${1:-}"; [ $# -eq 0 ] || shift
case "$mode" in
  direct) install_direct ;;
  container) install_container "$@" ;;
  *) usage ;;
esac
