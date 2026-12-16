"""Local account vault. Secrets stay in this process and are encrypted with Windows DPAPI."""
import base64
import ctypes
from ctypes import wintypes
import hashlib
import json
import os
from pathlib import Path
import sys
import uuid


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
    return {'id': key, 'email': email, 'accountId': account}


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
        return {'accounts': [{k: row[k] for k in ('id', 'email', 'accountId')} |
                             {'active': row['id'] == current,
                              'usage': value.get('usage', {}).get(row['id'])} for row in value['accounts']],
                'remember': value['remember']}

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


def execute(request):
    vault = Vault(request['vault'])
    auth = Path(request['auth'])
    action = request['action']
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
    if action == 'usage':
        current = identity(auth.read_bytes()) if auth.exists() else None
        if current is None or current['id'] != request['id']:
            raise ValueError('Usage snapshot belongs to a different login')
        value = vault.load()
        value.setdefault('usage', {})[current['id']] = request['usage']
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
        result = execute(json.load(sys.stdin))
        print(json.dumps(result, ensure_ascii=False))
    except Exception:
        # No raw exception text: parser errors and paths may include private data.
        print(json.dumps({'error': 'Не удалось прочитать защищённое хранилище аккаунтов.'}))
        sys.exit(1)
