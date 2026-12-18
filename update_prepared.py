"""Install a staged account-manager archive after the prepared app is closed."""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import time
import prepare


def update(install_dir, staged, backup_dir):
    install_dir, staged, backup_dir = map(lambda path: Path(path).resolve(), (install_dir, staged, backup_dir))
    manifest_path = install_dir / 'manifest.json'
    archive = install_dir / 'app/resources/app.asar'
    exe = install_dir / 'app/ChatGPT.exe'
    helpers = install_dir / 'app/resources/account-manager-v2'
    if not all(path.is_file() for path in (manifest_path, archive, exe, staged)):
        raise ValueError('Prepared installation or staged archive is missing')
    if backup_dir.exists():
        raise ValueError('Backup destination must be new')
    manifest = json.loads(manifest_path.read_text(encoding='utf8'))
    with archive.open('rb') as stream:
        _, _, old_hash = prepare.header(stream)
    with staged.open('rb') as stream:
        _, _, new_hash = prepare.header(stream)
    if old_hash != manifest['patchedHeaderSha256']:
        raise ValueError('Installed archive differs from manifest')
    binary = exe.read_bytes()
    if binary.count(old_hash.encode()) != 1:
        raise ValueError('Executable integrity declaration differs')
    process_paths = subprocess.run(['powershell.exe', '-NoProfile', '-NonInteractive', '-Command',
        "Get-CimInstance Win32_Process -Filter \"Name='ChatGPT.exe'\" | Select-Object -ExpandProperty ExecutablePath | ConvertTo-Json -Compress"],
        capture_output=True, text=True, check=True).stdout.strip()
    running = json.loads(process_paths) if process_paths else []
    if running is None:
        running = []
    if isinstance(running, str):
        running = [running]
    if any(path and Path(path).resolve() == exe for path in running):
        raise RuntimeError('Close the prepared Codex copy before updating')
    backup_dir.mkdir(parents=True)
    shutil.copy2(archive, backup_dir / 'app.asar')
    shutil.copy2(exe, backup_dir / 'ChatGPT.exe')
    shutil.copy2(manifest_path, backup_dir / 'manifest.json')
    shutil.copytree(helpers, backup_dir / 'helpers')
    archive_next = archive.with_name('app.asar.next')
    exe_next = exe.with_name('ChatGPT.exe.next')
    try:
        shutil.copy2(staged, archive_next)
        exe_next.write_bytes(binary.replace(old_hash.encode(), new_hash.encode()))
        for name in prepare.HELPERS:
            shutil.copy2(prepare.HERE / name, helpers / name)
        os.replace(archive_next, archive)
        os.replace(exe_next, exe)
        manifest['patchedHeaderSha256'] = new_hash
        manifest['status'] = 'passive saved-account quota refresh installed; runtime check pending'
        manifest['rollbackDirectory'] = str(backup_dir)
        manifest_path.write_text(json.dumps(manifest, indent=2), encoding='utf8')
    except Exception:
        shutil.copy2(backup_dir / 'app.asar', archive)
        shutil.copy2(backup_dir / 'ChatGPT.exe', exe)
        shutil.copy2(backup_dir / 'manifest.json', manifest_path)
        for name in prepare.HELPERS:
            shutil.copy2(backup_dir / 'helpers' / name, helpers / name)
        raise
    finally:
        archive_next.unlink(missing_ok=True)
        exe_next.unlink(missing_ok=True)
    return {'installed': str(install_dir), 'backup': str(backup_dir)}


def launch_prepared(install_dir):
    install_dir = Path(install_dir).resolve()
    exe = install_dir / 'app' / 'ChatGPT.exe'
    home = Path(os.environ.get('CODEX_HOME') or Path.home() / '.codex')
    if not exe.is_file() or not (home / 'state_5.sqlite').is_file():
        raise FileNotFoundError('Prepared app or shared Codex profile is missing')
    env = os.environ.copy()
    env['CODEX_HOME'] = str(home)
    child = subprocess.Popen([str(exe)], cwd=str(exe.parent), env=env,
                             stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                             stderr=subprocess.DEVNULL,
                             creationflags=subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP)
    for _ in range(20):
        probe = subprocess.run(['powershell.exe', '-NoProfile', '-NonInteractive', '-Command',
            "Get-CimInstance Win32_Process -Filter \"Name='ChatGPT.exe'\" | Where-Object { $_.ExecutablePath -eq $env:CA_EXE -and $_.CommandLine -notlike '*--type=*' } | Select-Object -ExpandProperty ProcessId | ConvertTo-Json -Compress"],
            env=env | {'CA_EXE': str(exe)}, capture_output=True, text=True, check=True)
        if probe.stdout.strip():
            return json.loads(probe.stdout.strip())
        time.sleep(1)
    raise RuntimeError(f'Codex did not open after update (launcher exit code: {child.poll()})')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--install-dir', type=Path, required=True)
    parser.add_argument('--staged', type=Path, required=True)
    parser.add_argument('--backup-dir', type=Path, required=True)
    parser.add_argument('--wait', action='store_true', help='Wait until the prepared app is closed, then update')
    parser.add_argument('--task-name', help='Scheduled task to remove after a successful update')
    parser.add_argument('--launch', action='store_true', help='Launch the updated prepared app')
    args = parser.parse_args()
    if args.wait:
        print('Ожидание полного закрытия Codex…', flush=True)
        while True:
            try:
                result = update(args.install_dir, args.staged, args.backup_dir)
                if args.launch:
                    print('Патч установлен. Запускаем обновлённый Codex…', flush=True)
                    pid = launch_prepared(args.install_dir)
                    print(f'Codex запущен (PID {pid}).', flush=True)
                print('Обновление завершено.', flush=True)
                print(json.dumps(result), flush=True)
                if args.task_name:
                    subprocess.run(['powershell.exe', '-NoProfile', '-NonInteractive', '-Command',
                        'Unregister-ScheduledTask -TaskName $env:CA_UPDATE_TASK -Confirm:$false'],
                        env=os.environ | {'CA_UPDATE_TASK': args.task_name}, check=False,
                        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                break
            except RuntimeError as error:
                if 'Close the prepared Codex copy' not in str(error):
                    raise
                time.sleep(3)
    else:
        result = update(args.install_dir, args.staged, args.backup_dir)
        if args.launch:
            launch_prepared(args.install_dir)
        print(json.dumps(result))
