"""Local account vault. Secrets stay in this process and are encrypted with Windows DPAPI."""
import base64
from datetime import datetime
import ctypes
from ctypes import wintypes
import hashlib
import json
import os
from pathlib import Path
import sys
import uuid
import urllib.request
import urllib.error
import time
from contextlib import contextmanager
from concurrent.futures import ThreadPoolExecutor, as_completed

@contextmanager
def vault_lock(path):
    import msvcrt
    lock = Path(str(path) + '.lock')
    lock.parent.mkdir(parents=True, exist_ok=True)
    with lock.open('a+b') as stream:
        if stream.tell() == 0:
            stream.write(b'0'); stream.flush()
        deadline = time.monotonic() + 30
        while True:
            try:
                stream.seek(0)
                msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
                break
            except OSError:
                if time.monotonic() >= deadline:
                    raise TimeoutError('Vault lock timeout')
                time.sleep(.05)
        try:
            yield
        finally:
            stream.seek(0)
            msvcrt.locking(stream.fileno(), msvcrt.LK_UNLCK, 1)


def protect(data, decrypt=False):
    if os.name != 'nt':
        raise RuntimeError('This vault requires Windows DPAPI')
    class Blob(ctypes.Structure):
        _fields_ = [('size', wintypes.DWORD), ('data', ctypes.POINTER(ctypes.c_ubyte))]
    crypt = ctypes.WinDLL('crypt32', use_last_error=True)
    kernel = ctypes.WinDLL('kernel32', use_last_error=True)
    kernel.LocalFree.argtypes = [ctypes.c_void_p]
    kernel.LocalFree.restype = ctypes.c_void_p
    buffer = (ctypes.c_ubyte * len(data)).from_buffer_copy(data)
    source = Blob(len(data), buffer)
    target = Blob()
    if decrypt:
        fn = crypt.CryptUnprotectData
        fn.argtypes = [ctypes.POINTER(Blob), ctypes.c_void_p, ctypes.c_void_p,
                       ctypes.c_void_p, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(Blob)]
        ok = fn(ctypes.byref(source), None, None, None, None, 1, ctypes.byref(target))
    else:
        fn = crypt.CryptProtectData
        fn.argtypes = [ctypes.POINTER(Blob), wintypes.LPCWSTR, ctypes.c_void_p,
                       ctypes.c_void_p, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(Blob)]
        ok = fn(ctypes.byref(source), 'Codex account manager', None, None, None, 1, ctypes.byref(target))
    if not ok:
        raise RuntimeError('Windows could not unlock the account vault')
    try:
        return ctypes.string_at(target.data, target.size)
    finally:
        kernel.LocalFree(target.data)


def atomic_write(path, data):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_name(path.name + '.' + uuid.uuid4().hex + '.tmp')
    try:
        with temp.open('xb') as f:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        os.replace(temp, path)
    finally:
        temp.unlink(missing_ok=True)


def identity(raw):
    data = json.loads(raw)
    tokens = data.get('tokens') or {}
    if not all(isinstance(tokens.get(k), str) and tokens[k] for k in ('id_token', 'access_token', 'refresh_token')):
        raise ValueError('Supported ChatGPT login not found')
    # Claims are display/identity hints, never authorization decisions.
    segment = tokens['id_token'].split('.')[1]
    claims = json.loads(base64.urlsafe_b64decode(segment + '=' * (-len(segment) % 4)))
    subject = claims.get('sub')
    email = claims.get('email')
    account = tokens.get('account_id')
    if not isinstance(subject, str) or not subject or not isinstance(email, str) or not email:
        raise ValueError('Login identity is missing')
    key = hashlib.sha256(json.dumps([subject, account], separators=(',', ':')).encode()).hexdigest()
    auth_claim = claims.get('https://api.openai.com/auth')
    plan = auth_claim.get('chatgpt_plan_type') if isinstance(auth_claim, dict) else None
    active_until = auth_claim.get('chatgpt_subscription_active_until') if isinstance(auth_claim, dict) else None
    expires_at = None
    if isinstance(active_until, str):
        try:
            end = datetime.fromisoformat(active_until.replace('Z', '+00:00'))
            if end.tzinfo is not None:
                expires_at = end.timestamp()
        except (ValueError, OverflowError, OSError):
            pass
    return {'id': key, 'email': email, 'accountId': account,
            'planType': plan if isinstance(plan, str) else None,
            'subscriptionEndsAt': expires_at}


class Vault:
    def __init__(self, path, codec=protect):
        self.path = Path(path)
        self.codec = codec

    def load(self):
        if not self.path.exists():
            return {'version': 1, 'accounts': [], 'remember': True}
        raw = self.path.read_bytes()
        if len(raw) > 8 * 1024 * 1024:
            raise ValueError('Account vault is too large')
        result = json.loads(self.codec(raw, decrypt=True))
        if result.get('version') != 1 or not isinstance(result.get('accounts'), list):
            raise ValueError('Unsupported account vault')
        return result

    def commit(self, value):
        atomic_write(self.path, self.codec(json.dumps(value).encode()))

    def listing(self, current=None):
        value = self.load()
        accounts = []
        for row in value['accounts']:
            plan = row.get('planType')
            ends_at = row.get('subscriptionEndsAt')
            if 'subscriptionEndsAt' not in row:
                try:
                    info = identity(json.dumps(row['auth']).encode())
                    plan = plan or info['planType']
                    ends_at = info['subscriptionEndsAt']
                except (KeyError, ValueError, TypeError, IndexError):
                    plan = None
            accounts.append({k: row[k] for k in ('id', 'email', 'accountId')} |
                            {'active': row['id'] == current, 'planType': plan,
                             'subscriptionEndsAt': ends_at,
                             'usage': value.get('usage', {}).get(row['id'])})
        return {'accounts': accounts, 'remember': value['remember']}

    def save(self, raw):
        info = identity(raw)
        value = self.load()
        row = info | {'auth': json.loads(raw)}
        value['accounts'] = [r for r in value['accounts'] if r['id'] != info['id']] + [row]
        self.commit(value)
        return info

    def remove(self, key):
        value = self.load()
        value['accounts'] = [r for r in value['accounts'] if r['id'] != key]
        value.get('usage', {}).pop(key, None)
        value['suppressed'] = list(set(value.get('suppressed', [])) | {key})
        self.commit(value)

    def restore(self, key):
        row = next((r for r in self.load()['accounts'] if r['id'] == key), None)
        if row is None:
            raise ValueError('Account is no longer saved')
        raw = json.dumps(row['auth']).encode()
        if identity(raw)['id'] != key:
            raise ValueError('Saved login identity mismatch')
        return raw

    def refresh_usage(self, fetch=None, active_id=None):
        fetch = fetch or fetch_usage
        value = self.load()
        pending = {}
        def query(row):
            try:
                if identity(json.dumps(row['auth']).encode())['id'] != row['id']:
                    return None
                payload = fetch(row['auth']['tokens']['access_token'], row['accountId'])
                if payload.get('account_id') != row['accountId']:
                    return None
                limits = payload.get('rate_limit') or {}
                def window(item):
                    if not isinstance(item, dict) or not isinstance(item.get('used_percent'), (int, float)):
                        return None
                    return {'usedPercent': item['used_percent'], 'resetsAt': item.get('reset_at'),
                            'windowDurationMins': item.get('limit_window_seconds', 0) // 60 or None}
                primary, secondary = window(limits.get('primary_window')), window(limits.get('secondary_window'))
                if not primary and not secondary:
                    return None
                return row['id'], {
                    'fetchedAt': int(time.time() * 1000), 'primary': primary, 'secondary': secondary,
                    'ordinaryUsageAllowed': limits.get('allowed') if isinstance(limits.get('allowed'), bool) else None}
            except (KeyError, ValueError, TypeError, OSError, urllib.error.URLError):
                return None
        rows = [row for row in value['accounts'] if row['id'] != active_id]
        with ThreadPoolExecutor(max_workers=min(4, len(rows) or 1)) as pool:
            for future in as_completed([pool.submit(query, row) for row in rows]):
                result = future.result()
                if result:
                    key, usage = result
                    pending[key] = usage
        if not pending:
            return {'updated': 0}
        # Network I/O can outlive a removal or an edit in the panel.
        latest = self.load()
        present = {row['id'] for row in latest['accounts']}
        snapshots = latest.setdefault('usage', {})
        applied = 0
        for key, snapshot in pending.items():
            if key in present and snapshots.get(key) == value.get('usage', {}).get(key):
                snapshots[key] = snapshot
                applied += 1
        if applied:
            self.commit(latest)
        return {'updated': applied}


def fetch_usage(token, account_id):
    if not isinstance(account_id, str) or not account_id or '\r' in account_id or '\n' in account_id:
        raise ValueError('Invalid account ID')
    request = urllib.request.Request('https://chatgpt.com/backend-api/wham/usage', headers={
        'Authorization': 'Bearer ' + token, 'ChatGPT-Account-Id': account_id,
        'Accept': 'application/json'})
    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, *args, **kwargs):
            raise ValueError('Unexpected usage redirect')
    with urllib.request.build_opener(NoRedirect).open(request, timeout=12) as response:
        if response.status != 200 or int(response.headers.get('Content-Length', '0')) > 1024 * 1024:
            raise ValueError('Unexpected usage response')
        body = response.read(1024 * 1024 + 1)
        if len(body) > 1024 * 1024:
            raise ValueError('Usage response too large')
        return json.loads(body)


def execute(request):
    vault = Vault(request['vault'])
    auth = Path(request['auth'])
    action = request['action']
    if action == 'export_account':
        row = next((item for item in vault.load()['accounts'] if item['id'] == request['id']), None)
        if row is None:
            raise ValueError('Saved account missing')
        raw = json.dumps(row['auth']).encode()
        if identity(raw)['id'] != row['id']:
            raise ValueError('Saved account identity mismatch')
        envelope = {'format': 'codex-accounts-dpapi-v1',
                    'payload': base64.b64encode(protect(raw)).decode()}
        destination = Path(request['path'])
        if destination.exists():
            raise FileExistsError('Export destination exists')
        atomic_write(destination, json.dumps(envelope).encode())
        return {'ok': True}
    if action == 'import_account':
        source = Path(request['path'])
        if source.stat().st_size > 1024 * 1024:
            raise ValueError('Import file too large')
        envelope = json.loads(source.read_text(encoding='utf8'))
        if envelope.get('format') != 'codex-accounts-dpapi-v1':
            raise ValueError('Unsupported import format')
        raw = protect(base64.b64decode(envelope['payload'], validate=True), decrypt=True)
        info = identity(raw)
        vault.save(raw)
        return {'ok': True, 'id': info['id']}
    if action == 'list':
        current = None
        if auth.exists():
            try:
                raw = auth.read_bytes()
                current = identity(raw)['id']
                value = vault.load()
                if value['remember'] and current not in value.get('suppressed', []):
                    vault.save(raw)
            except (ValueError, KeyError, IndexError, TypeError):
                pass
        return vault.listing(current) | {'canRecover': Path(request['recovery']).is_file()}
    if action == 'current':
        return {'current': identity(auth.read_bytes()) if auth.exists() else None}
    if action == 'active_usage':
        raw = auth.read_bytes()
        info = identity(raw)
        data = json.loads(raw)
        payload = fetch_usage(data['tokens']['access_token'], info['accountId'])
        if payload.get('account_id') != info['accountId'] or auth.read_bytes() != raw:
            raise ValueError('Active login changed')
        rate = payload.get('rate_limit') or {}
        def window(item):
            if not isinstance(item, dict) or not isinstance(item.get('used_percent'), (int, float)):
                return None
            return {'usedPercent': item['used_percent'], 'resetsAt': item.get('reset_at'),
                    'windowDurationMins': item.get('limit_window_seconds', 0) // 60 or None}
        usage = {'fetchedAt': int(time.time()*1000), 'primary': window(rate.get('primary_window')),
                 'secondary': window(rate.get('secondary_window')), 'ordinaryUsageAllowed': rate.get('allowed')}
        if not usage['primary'] and not usage['secondary']:
            raise ValueError('No quota windows')
        return {'current': info, 'usage': usage}
    if action == 'refresh_usage':
        active_id = None
        if auth.exists():
            try:
                active_id = identity(auth.read_bytes())['id']
            except (ValueError, KeyError, IndexError, TypeError):
                pass
        return vault.refresh_usage(active_id=active_id)
    if action == 'usage':
        current = identity(auth.read_bytes()) if auth.exists() else None
        if current is None or current['id'] != request['id']:
            raise ValueError('Usage snapshot belongs to a different login')
        value = vault.load()
        previous = value.setdefault('usage', {}).get(current['id'], {})
        if previous.get('fetchedAt', 0) >= request['usage']['fetchedAt']:
            return {'ok': False}
        value['usage'][current['id']] = request['usage']
        vault.commit(value)
        return {'ok': True}
    if action == 'remove':
        # Confirmation happens in the trusted main process, not in this worker.
        vault.remove(request['id'])
        if auth.exists():
            try:
                if identity(auth.read_bytes())['id'] == request['id']:
                    value = vault.load()
                    value['remember'] = False
                    vault.commit(value)
            except (ValueError, KeyError, IndexError, TypeError):
                pass
        return {'ok': True}
    if action == 'remember':
        value = vault.load()
        value['remember'] = bool(request['remember'])
        if value['remember'] and auth.exists():
            try:
                key = identity(auth.read_bytes())['id']
                value['suppressed'] = [item for item in value.get('suppressed', []) if item != key]
            except (ValueError, KeyError, IndexError, TypeError):
                pass
        vault.commit(value)
        return {'ok': True}
    raise ValueError('Unsupported vault operation')


if __name__ == '__main__':
    try:
        request = json.load(sys.stdin)
        if request['action'] in ('active_usage', 'current'):
            result = execute(request)
        else:
            with vault_lock(request['vault']):
                result = execute(request)
        print(json.dumps(result, ensure_ascii=False))
    except Exception:
        # No raw exception text: parser errors and paths may include private data.
        print(json.dumps({'error': 'Не удалось прочитать защищённое хранилище аккаунтов.'}))
        sys.exit(1)
