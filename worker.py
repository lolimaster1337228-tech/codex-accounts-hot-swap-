"""Wait for the captured app process tree, apply one handoff, relaunch.

No logout, network requests, process termination, or credentials in logs.
"""
import ctypes
from ctypes import wintypes
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
from transition import transition
from vault import atomic_write, vault_lock


def powershell_output(script, env=None):
    # A detached Windows process can lose captured stdout despite exit code 0.
    # PowerShell writes directly to a temporary file instead of its console pipe.
    with tempfile.TemporaryDirectory() as directory:
        output = Path(directory)/'output.json'
        command = f"{script} | Out-File -LiteralPath $env:CA_WORKER_OUTPUT -Encoding utf8"
        result = subprocess.run(['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', command],
                                env=(os.environ | (env or {}) | {'CA_WORKER_OUTPUT': str(output)}),
                                stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                stderr=subprocess.DEVNULL, timeout=15,
                                creationflags=subprocess.CREATE_NO_WINDOW)
        if result.returncode:
            raise RuntimeError('PowerShell process query failed')
        return output.read_text(encoding='utf-8-sig') if output.exists() else ''


def capture_tree(parent):
    script = 'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,ExecutablePath | ConvertTo-Json -Compress'
    rows = json.loads(powershell_output(script))
    parent_row = next((row for row in rows if int(row['ProcessId']) == parent), None)
    app_root = str(Path(parent_row['ExecutablePath']).parent).lower() if parent_row and parent_row.get('ExecutablePath') else None
    family = {parent}
    excluded = {os.getpid()}
    for _ in range(len(rows)):
        before = (len(family), len(excluded))
        for row in rows:
            pid, ppid = int(row['ProcessId']), int(row['ParentProcessId'])
            if ppid in excluded:
                excluded.add(pid)
            if ppid in family and pid not in excluded:
                family.add(pid)
        if before == (len(family), len(excluded)):
            break
    # Shell commands can outlive the UI. Wait only for app-owned processes,
    # including the app-server, which may still update credentials.
    return {int(row['ProcessId']) for row in rows if int(row['ProcessId']) in family-excluded and
            (int(row['ProcessId']) == parent or app_root and str(row.get('ExecutablePath') or '').lower().startswith(app_root + os.sep))}


def app_window_running(executable):
    return bool(powershell_output(
        'Get-Process | Where-Object { $_.Path -eq $env:CA_LAUNCH_EXE -and $_.MainWindowHandle -ne 0 } | Select-Object -ExpandProperty Id',
        {'CA_LAUNCH_EXE': executable}).strip())


def process_handles(pids):
    kernel = ctypes.WinDLL('kernel32', use_last_error=True)
    kernel.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    kernel.OpenProcess.restype = wintypes.HANDLE
    kernel.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
    kernel.WaitForSingleObject.restype = wintypes.DWORD
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    handles = []
    try:
        for pid in pids:
            handle = kernel.OpenProcess(0x00100000, False, pid)  # SYNCHRONIZE only
            if handle:
                handles.append(handle)
            elif ctypes.get_last_error() not in (0, 87):  # already gone / invalid PID
                raise RuntimeError('Cannot verify process exit')
        yield kernel, handles
    finally:
        for handle in handles:
            kernel.CloseHandle(handle)


def run(request_path):
    request_path = Path(request_path)
    request = json.loads(request_path.read_text(encoding='utf8'))
    root = request_path.parent
    handles_context = process_handles(capture_tree(int(request['parentPid'])))
    stage = 'wait-exit'
    try:
        kernel, handles = next(handles_context)
        atomic_write(root/'ready', b'ready')
        deadline = time.monotonic() + 60
        while any(kernel.WaitForSingleObject(handle, 0) != 0 for handle in handles):
            if time.monotonic() > deadline:
                raise RuntimeError('Codex is still running; no credentials changed')
            time.sleep(.2)
        stage = 'handoff'
        with vault_lock(request['vault']):
            transition(request)
        stage = 'launch'
        for attempt in range(3):
            child = subprocess.Popen([request['executable'], *request.get('args', [])],
                         cwd=str(Path(request['executable']).parent), close_fds=True,
                         stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                         creationflags=subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP)
            if Path(request['executable']).name.lower() != 'chatgpt.exe':
                break
            opened = False
            for _ in range(10):
                time.sleep(1)
                if app_window_running(request['executable']):
                    opened = True
                    break
            if opened:
                break
            if attempt == 2:
                raise RuntimeError('App did not stay running')
            time.sleep(2)
        atomic_write(root/'result.json', json.dumps({'ok': True, 'automatic': request.get('automatic', False)}).encode())
    except Exception:
        atomic_write(root/'result.json', json.dumps({'ok': False,
            'stage': stage, 'automatic': request.get('automatic', False),
            'message': 'Переключение не завершено. Закройте Codex и используйте восстановление.'}, ensure_ascii=False).encode())
        raise
    finally:
        handles_context.close()
        request_path.unlink(missing_ok=True)


if __name__ == '__main__':
    try:
        run(sys.argv[1])
    except Exception as exc:
        # A failure before the ready marker must also be visible to the caller.
        # Keep paths, account details and exception text out of diagnostics.
        try:
            root = Path(sys.argv[1]).parent
            if not (root/'result.json').exists():
                atomic_write(root/'result.json', json.dumps({
                    'ok': False, 'stage': 'preflight', 'errorKind': type(exc).__name__
                }).encode())
        except Exception:
            pass
        sys.exit(1)
