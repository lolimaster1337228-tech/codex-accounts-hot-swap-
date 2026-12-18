# Codex Accounts Hot Swap

[English](README.md) · [Русский](README.ru.md)

Source code for a multiple personal account manager for Codex Desktop on Windows. The installer creates a separate app copy and a desktop shortcut. The copy uses the regular local Codex profile (`CODEX_HOME` or `%USERPROFILE%\.codex`), so existing chats and projects remain available. The original installation is untouched.

## Features

- An account icon in the sidebar opens the saved sign-ins. The current sign-in is saved automatically before switching or adding another account.
- Removing a saved sign-in requires confirmation. Secrets are stored with Windows DPAPI for the current Windows user, outside this repository.
- Opening the list shows saved accounts immediately, then fetches current limits for every account using separate read-only requests without switching the active sign-in. Inactive requests run in parallel. If a request fails, its last saved snapshot remains; after a known reset time, the remaining balance is estimated at `≈ 100%` until a successful server response. Accounts are sorted by available balance.
- Switching completes after the app exits and restarts. Reliable switching between distinct personal accounts within the same process has not been confirmed for this build.
- The manager interface follows the app's Russian or English locale.

## Interface

These illustrations use fictional `example.test` addresses. No Codex authentication or profile data was used to make them.

The account icon:

![Account icon](docs/images/en/account-icon.png)

Find it near the bottom of the sidebar, above the usage icon and avatar:

![Account icon location](docs/images/en/where-is-icon.png)

Clicking it opens the centered account manager:

![Account manager window with fictional addresses](docs/images/en/accounts-window.png)

Reset labels show time remaining. When the 5-hour balance reaches 100%, the label switches to the weekly reset if its time is known.

## Compatibility and limitations

The patch is pinned to Codex Desktop internal version `26.1120.50957`. `prepare.py` checks SHA-256 hashes of two app modules and the hook location. For another build, an agent must inspect and adapt the hooks and verify behavior; merely replacing hashes is insufficient. Windows, an installed Codex Desktop app, Python 3, and Node.js for tests are required. Launching with local chats also requires an existing regular Codex profile.

Saved sessions can expire or be revoked, requiring a normal sign-in. Profile data may differ by account. The prepared copy does not update automatically with the Store app. Updating the ASAR integrity hash in the *copied* EXE invalidates that copy's original digital signature.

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

```powershell
python -m unittest -v test_vault.py test_transition.py test_worker.py
node --test test-main.cjs test-limits.cjs test-account-order.cjs
```

Tests use fictional credentials. After installation, open the shortcut and check existing projects and chats, account list, limits, and switching between your own sign-ins. The owner must be present for the first real sign-in and switch check.

## Source and data

`install_portable.py` finds the app and creates the shortcut. `prepare.py` copies the app, validates hooks, and inserts the authored JS and helpers. `main.cjs`, `preload.cjs`, `panel.js`, `limits.cjs`, and `account-order.cjs` implement the interface and IPC. `vault.py`, `transition.py`, and `worker.py` handle encrypted storage and post-exit transitions. `AGENTS.md` guides adaptation to another machine or app version.

This repository contains no Codex EXE or ASAR, extracted vendor code, tokens, local databases, chats, or profile files. `.gitignore` excludes generated and sensitive files. Do not commit them.
