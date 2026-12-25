---
title: "Claude Code: clean install and first run"
summary: "Install Claude Code on macOS, Linux or Windows, sign in, run a first session, and know how to check, update and remove it."
category: "Setup"
date: "2025-01-20"
tags: ["claude-code", "install", "sign-in", "permissions", "updates"]
verifiedAgainstCli: "2.1.358"
verifiedAt: "2026-12-24"
---

You need a paid Claude plan (Pro, Max, Ultra, Team or Enterprise) or a Claude Console account. The free claude.ai plan does not include Claude Code. Supported systems are in the [system requirements](https://code.claude.com/docs/en/setup#system-requirements).

## Install

The native installer is the recommended way, because it keeps itself up to date.

macOS, Linux and WSL:

```bash
curl -fsSL https://claude.ai/install.sh | bash
```

Windows PowerShell:

```powershell
irm https://claude.ai/install.ps1 | iex
```

The installer shows no progress while it downloads. On Windows, Git for Windows is optional: with it Claude Code can use Bash, without it Claude Code uses PowerShell.

You can also use a package manager. Pick one:

```bash
brew install --cask claude-code
winget install Anthropic.ClaudeCode
npm install -g @anthropic-ai/claude-code@latest
```

npm needs Node.js 18 or later and installs the same native binary. Do not run it with `sudo`: an install that needs `sudo` cannot update itself. There are also [signed apt, dnf and apk repositories](https://code.claude.com/docs/en/setup#install-with-linux-package-managers).

## Check the install

Open a new terminal window, then run:

```bash
claude --version
claude doctor
```

The first prints a version number followed by `(Claude Code)`. The second checks the install and your settings without starting a session.

If the shell cannot find `claude`, the install folder is not on your PATH. The native installer uses `~/.local/bin` on macOS and Linux, and `%USERPROFILE%\.local\bin` on Windows. See the [PATH fix for each system](https://code.claude.com/docs/en/troubleshoot-install#verify-your-path).

## Sign in

Start Claude Code in a project:

```bash
cd /path/to/your/project
claude
```

On first launch a browser window opens for you to log in. If it does not open, press `c` to copy the login address. If the browser shows a code, paste it into the terminal.

To sign in from the shell instead:

```bash
claude auth login            # Claude subscription
claude auth login --console  # Claude Console, billed by API usage
claude auth status --text    # show who is signed in
```

Inside a session, `/login` switches accounts and `/logout` signs you out.

## Your first session

In a new folder, Claude Code first asks whether you trust it. Files in a trusted folder can run commands on your computer, for example through hooks. In a repository you did not write, read the `.claude/` folders and `.mcp.json` files first.

Then ask a question, and after that a small change:

```text
what does this project do?
add a hello world function to the main file
```

Claude reads the files it needs, so you do not have to add them by hand. Good to know from the start:

- `/init` writes a first `CLAUDE.md` with build commands, tests and conventions.
- `/clear` starts a new conversation. `/resume` brings an earlier one back.
- `Esc` stops Claude in the middle of a turn, so you can redirect it.
- `/exit` leaves the session. `claude -c` continues the latest one in that folder.

## Permission prompts and modes

New terminal sessions start in **auto mode**: a classifier model checks actions before they run and blocks the ones it judges risky. If auto mode is not available to you, the session starts in **Manual mode**, which asks before most edits and shell commands.

Press `Shift+Tab` to switch modes. To approve edits and commands yourself, start in Manual mode:

```bash
claude --permission-mode manual
```

When Claude asks to run a shell command, "Yes, and don't ask again" saves an allow rule in `.claude/settings.local.json`. `/permissions` shows your rules and lets you remove them. The [permission modes page](https://code.claude.com/docs/en/permission-modes) explains each mode.

## Update

The native install updates in the background and uses the new version at the next start. `claude update` does it right away. Homebrew and WinGet do not update by default:

```bash
brew upgrade claude-code
winget upgrade Anthropic.ClaudeCode
npm install -g @anthropic-ai/claude-code@latest
```

## Uninstall

Native install on macOS, Linux and WSL:

```bash
rm -f ~/.local/bin/claude
rm -rf ~/.local/share/claude
```

Package managers, only the line that matches your install:

```bash
brew uninstall --cask claude-code
winget uninstall Anthropic.ClaudeCode
npm uninstall -g @anthropic-ai/claude-code
```

These leave `~/.claude` and `~/.claude.json` in place, with your settings, MCP servers and session history. The [uninstall section](https://code.claude.com/docs/en/setup#uninstall-claude-code) has the Windows commands and shows how to remove those too.

Next: [how to set up Claude Code well](/guides/claude-code-best-setup).
