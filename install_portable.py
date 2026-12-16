"""Install the pinned build on the current Windows PC and create a desktop shortcut."""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import prepare


def discover_source():
    roots = [Path(os.environ['ProgramFiles'])/'WindowsApps']
    candidates = []
    for root in roots:
        if root.is_dir():
            candidates.extend(root.glob('OpenAI.Codex_*_x64__2p2nqsd0c76g0/app'))
    for candidate in sorted(candidates, reverse=True):
        try:
            with (candidate/'resources/app.asar').open('rb') as f:
                tree, base, _ = prepare.header(f)
                entry = prepare.node(tree, prepare.CHUNK)
                f.seek(base + int(entry['offset']))
                if prepare.sha(f.read(entry['size'])) == prepare.EXPECTED:
                    return candidate
        except (OSError, KeyError, ValueError):
            continue
    raise RuntimeError('No supported Codex build found. Pass --source after adapting the pinned hooks.')


def install(source, destination, shortcut):
    if shortcut and shortcut.exists():
        raise FileExistsError(f'Desktop shortcut already exists: {shortcut}')
    prepare.prepare(destination, source)
    launcher = destination/'Launch-Shared-Profile.ps1'
    shutil.copy2(prepare.HERE/'Launch-Shared-Profile.ps1', launcher)
    if shortcut:
        ps = r'''
$ErrorActionPreference = 'Stop'
$link = $env:CAS_LINK
$target = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$launcher = $env:CAS_LAUNCHER
$icon = $env:CAS_ICON
$shell = New-Object -ComObject WScript.Shell
$item = $shell.CreateShortcut($link)
$item.TargetPath = $target
$item.Arguments = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + $launcher + '" -InstallDir "' + $env:CAS_INSTALL + '"'
$item.WorkingDirectory = $env:CAS_INSTALL
$item.IconLocation = $icon + ',0'
$item.Description = 'Codex account manager with local chats'
$item.Save()
'''
        env = os.environ.copy()
        env.update(CAS_LINK=str(shortcut), CAS_LAUNCHER=str(launcher),
                   CAS_ICON=str(destination/'app/ChatGPT.exe'), CAS_INSTALL=str(destination))
        subprocess.run(['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', ps], env=env, check=True)
    return {'installDir': str(destination), 'desktopShortcut': str(shortcut) if shortcut else None}


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--source', type=Path, help='Installed Codex app directory; auto detected for pinned build')
    parser.add_argument('--destination', type=Path, default=Path(os.environ['LOCALAPPDATA'])/'CodexAccountsPortable')
    parser.add_argument('--no-shortcut', action='store_true')
    args = parser.parse_args()
    source = args.source or discover_source()
    desktop_result = subprocess.run(['powershell.exe','-NoProfile','-NonInteractive','-Command','[Environment]::GetFolderPath("Desktop")'],capture_output=True,text=True,check=True)
    desktop = Path(desktop_result.stdout.strip())
    shortcut = None if args.no_shortcut else desktop/'Codex Accounts.lnk'
    print(json.dumps(install(source, args.destination, shortcut), ensure_ascii=False))
