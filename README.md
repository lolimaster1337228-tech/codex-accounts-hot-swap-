<div align="center">

# Codex Accounts Hot Swap

**Multiple accounts. One local workspace.**

**English** · [Русский](README.ru.md)

![Interface](docs/images/en/accounts-window.png)

</div>

> **Adapted for app `26.1215.40051` · Windows MSIX `26.1215.4371.0`.**
> The internal version is reported by the app updater; MSIX is the installed Windows package version. These are different identifiers for the same installation. Newer builds require compatibility checks.

A personal account manager for Codex Desktop on Windows. The installer creates a separate app copy and desktop shortcut. Existing local chats and projects use the shared `CODEX_HOME` or `%USERPROFILE%\.codex` profile.

This tool is designed to optimize your workflow when you have multiple personal accounts: it keeps saved sign-ins, shows remaining limits, and selects the next account using your rules.

## Features

| Feature | Behavior |
|---|---|
| Accounts in your profile menu | Click your name → **Accounts**, above “Show Mini” |
| Instant list | Cached snapshots, active account always first |
| Limits and resets | Full refresh at startup and every 15 minutes. Active account every 5 seconds with automatic switching enabled, with backoff on errors. |
| Automatic switching | Remaining threshold, 5-hour or weekly ranking, optional tie breaker |
| Saved sign-ins | Automatic saving, Windows DPAPI encryption, confirmed removal |

The export button beside each saved account writes an encrypted JSON file. The Import button beside Add account restores it. Windows DPAPI ties the file to the same Windows user profile, so this format is for local backup and restore.
| Familiar workspace | Shared local chats and projects in a separate app copy |

## Interface

The account window above is rendered from the current manager code with fictional `example.test` accounts. It shows masked emails, the account count, and Plus, Pro, and Free plan labels. The settings preview is also rendered from manager code.

Automatic switching settings:

![Automatic switching](docs/images/en/auto-swap.png)

Priorities apply in order: **highest 5-hour balance → highest weekly balance on ties**, for example. Automatic switching is off by default. Automatic switching restarts the app even while tasks are running and can interrupt them. After a reset time passes, the balance is marked as estimated until a server response arrives.

## Let an agent install it

Give your agent the repository URL and this request:

```text
Clone this repository and read AGENTS.md and README.md.
Follow the AGENTS.md checklist from version detection through testing
and installation. Verify the isolated launch before using my regular
profile. Then verify the desktop shortcut, local chats, and Accounts menu.
I will complete sign-in myself. Report the installed version, tests,
what was verified in the app, and anything still pending.
```

## Compatibility

| Component | Requirement |
|---|---|
| Internal app version | `26.1215.40051` |
| Windows MSIX package | `26.1215.4371.0` |
| Environment | Windows, Python 3; Node.js for tests |

`prepare.py` checks module SHA-256 hashes and a unique hook location. Unknown builds are rejected. The prepared copy does not update with the Store app. Saved sessions can expire and require sign-in. Updating the ASAR integrity declaration in the copied EXE invalidates its original signature. The original installation is untouched.

The active account is read through the Codex app-server first. After a timeout, the manager temporarily uses the server usage endpoint with the current sign-in. Requests do not overlap, so a slow network can extend the actual interval beyond 5 seconds. Failures preserve the last snapshot, and automatic switching uses fresh server-confirmed data.

## Requirements

To run the manager:

- **Windows** with a compatible Codex Desktop installation — see the versions above.
- **Python 3**, available as `python` on `PATH`. Only standard libraries are used; no pip packages are required.
- **Windows PowerShell 5.1** — used for launching, shortcuts, and updates; normally included with Windows. PowerShell 7 does not replace it for these scripts.
- **An existing local Codex profile with a completed sign-in** — to launch with existing chats and projects.

For agent installation and verification, also provide:

- **Git** — to clone the repository; unnecessary if downloading a ZIP.
- **Node.js** — to run JavaScript tests. A separate Node.js installation is not needed to run the installed manager: its JavaScript runs inside Codex/Electron.

Check the tools with `python --version`, `powershell.exe -NoProfile -Command '$PSVersionTable.PSVersion'`, `git --version`, and `node --version`.

## Installation

Close Codex Desktop. Clone this repository and run from its directory:

```powershell
python install_portable.py
```

The installer finds the compatible Store build, creates `%LOCALAPPDATA%\CodexAccountsPortable`, and adds `Codex Accounts.lnk` to the desktop. The destination must be new and have room for the full app copy plus 1 GiB. If discovery fails or the system drive is full:

```powershell
python install_portable.py --source "<installed Codex app directory>" --destination "<new directory on a drive with enough space>"
```

`--source` points to a directory containing `ChatGPT.exe` and `resources\app.asar`; `--destination` can be on another drive. `--no-shortcut` skips shortcut creation. The shortcut launches `Launch-Shared-Profile.ps1` from the installed copy. `Launch-Codex-Accounts.cmd` in the source directory is suitable only for the default destination; otherwise pass `-InstallDir` to the PowerShell launcher.

The installer refuses unknown builds and existing destinations. After a failed install, remove only the newly created destination after verifying its path; the original app and regular profile are not modified.

For a prepared copy, stage an updated ASAR with `prepare.patch_asar(existing_asar, staged_asar, update_existing=True)`, then run `Schedule-Prepared-Update.ps1 -InstallDir <prepared folder> -StagedArchive <staged ASAR> -BackupDir <new backup folder> -AutoClose`. The runner shows its progress, closes the prepared Codex copy after five seconds, installs the update, and verifies that the updated app opens. Omit `-AutoClose` to close Codex yourself with Ctrl+Q. On failure, the console stays open until Enter.

## Verification

Automated checks live in `tests/`. The public launch and update commands remain at the repository root, and `scripts/` contains the internal update runner.

```powershell
python -m unittest discover -s tests -p 'test_*.py' -v
node --test "tests/test-*.cjs"
```

Tests use fictional credentials. After installation, open the shortcut and check existing projects and chats, account list, limits, and switching between your own sign-ins. The owner must be present for the first real sign-in and switch check.

## Source and data

`install_portable.py` finds the app and creates the shortcut. `prepare.py` copies the app, validates hooks, and inserts the authored JS and helpers. `main.cjs`, `preload.cjs`, `panel.js`, `limits.cjs`, and `account-order.cjs`, `auto-swap.cjs` implement the interface and IPC. `vault.py`, `transition.py`, and `worker.py` handle encrypted storage and post-exit transitions. `AGENTS.md` guides adaptation to another machine or app version.

This repository contains no Codex EXE or ASAR, extracted vendor code, tokens, local databases, chats, or profile files. `.gitignore` excludes generated and sensitive files. Do not commit them.
