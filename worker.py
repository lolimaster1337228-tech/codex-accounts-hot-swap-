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
import time
from transition import transition
from vault import atomic_write


def capture_tree(parent):
    script = 'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId | ConvertTo-Json -Compress'
    result = subprocess.run(['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', script],
                            capture_output=True, text=True, check=True, creationflags=subprocess.CREATE_NO_WINDOW)
    rows = json.loads(result.stdout)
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
    return family - excluded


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
        transition(request)
        stage = 'launch'
        for attempt in range(3):
            child = subprocess.Popen([request['executable'], *request.get('args', [])],
                         cwd=str(Path(request['executable']).parent), close_fds=True,
                         stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                         creationflags=subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP)
            if Path(request['executable']).name.lower() != 'chatgpt.exe':
                break
            time.sleep(5)
            if child.poll() is None:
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
    except Exception:
        # Deliberately omit exception details and credentials from all output.
        sys.exit(1)
