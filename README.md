# claude-code-fork-tab

Makes `/fork` in Claude Code open the forked conversation in a **new terminal tab**, so you keep the original and the fork side by side.

There are two versions. Pick the one that matches how you start Claude, or install both.

| You start Claude with | Version |
| --- | --- |
| `claude` | [direct](#option-1-direct-claude) |
| a launcher that runs it in a container | [container](#option-2-claude-in-a-container) |

## Usage

- `/fork`: fork into a new tab
- `/fork <prompt>`: fork into a new tab and send the prompt there
- `/fork --bg [prompt]`: Claude Code's built-in background fork

The fork keeps your permission mode. If a tab cannot be opened, or the conversation is still empty, the built-in fork runs instead.

## Requirements

A recent Claude Code (tested on 2.1.358) on Linux, with [Warp](https://www.warp.dev) or Ptyxis (Ubuntu's default terminal). Direct: other terminals keep the built-in `/fork`. The container version also needs systemd and python3, and treats any terminal other than Warp and VS Code as Ptyxis.

## Option 1: direct Claude

In a Claude Code session:

```
/plugin install fork-tab --marketplace khaledbenhouria/claude-code-fork-tab
```

Answer `y` to add the marketplace, then choose the user scope. Or from a shell:

```
claude plugin install fork-tab --marketplace khaledbenhouria/claude-code-fork-tab
```

From a clone of this repo, `./install.sh direct` does the same.

Update it, then start a new session:

```
claude plugin marketplace update claude-code-fork-tab
claude plugin update fork-tab@claude-code-fork-tab
```

Remove it with `claude plugin uninstall fork-tab@claude-code-fork-tab`.

## Option 2: Claude in a container

For setups where a launcher command starts Claude Code in a container. It needs:

- your home folder mounted in the container, writable
- a `settings.json` on your machine that the container uses as `~/.claude/settings.json`
- the container's `~/.claude/projects` kept between sessions, so a fork can be resumed
- a launcher that passes its arguments on to `claude`, and starts it in the folder you run it from

On your own machine, not inside the container, with your own values:

```
git clone https://github.com/khaledbenhouria/claude-code-fork-tab.git
cd claude-code-fork-tab
./install.sh container \
  --launcher my-launcher \
  --settings ~/.config/my-launcher/settings.json \
  --home-mount /mnt/home
```

`--home-mount` is where the container sees your home folder. Then start a new session. To update, `git pull` and run the same command again.

**How it works.** Claude in a container cannot open a tab on your machine. The mod writes a request to `~/.claude-fork-tab/queue`; a systemd user unit on your machine (`claude-fork-tab.path`) sees it and runs `open-tab.py`, which opens the tab with `<launcher> --resume <id> --fork-session`. The helper checks every field and only ever starts your launcher.

**What it installs**

- `~/.claude-fork-tab/`: the mod, the helper and your values
- `~/.config/systemd/user/claude-fork-tab.path` and `.service`
- `CLAUDE_CODE_PLUGIN_DIRS` and `CLAUDE_FORK_TAB_HOME` in the settings file you named (a backup is saved beside it)

**Remove it**

```
systemctl --user disable --now claude-fork-tab.path
rm ~/.config/systemd/user/claude-fork-tab.*
systemctl --user daemon-reload
rm -r ~/.claude-fork-tab
```

Then take those two variables out of the settings file.

## If no tab opens

Claude shows a message with the reason and forks in the background instead.

- **No message, just the built-in fork:** the mod is not loaded (start a new session), the conversation is empty, or your terminal is not supported.
- **Container, "no answer from claude-fork-tab.path":** the unit is not running. Check `systemctl --user status claude-fork-tab.path` and `journalctl --user -u claude-fork-tab.service`.
- **Container, "launcher not found":** it moved since the install. Run the installer again.

## Development

```
claude plugin test direct
claude plugin test container/mod
```

Raise `version` in `plugin.json` with each release, or installed copies do not update.
