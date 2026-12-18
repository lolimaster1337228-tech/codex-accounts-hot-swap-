"""Prepare a version-pinned isolated app copy. Never modifies the Store installation."""
import copy
import hashlib
import json
import os
from pathlib import Path
import shutil
import struct
import sys

SOURCE = None
HERE = Path(__file__).resolve().parent
CHUNK = '.vite/build/early-bootstrap-134-97e327d8de95d3cf.js'
EXPECTED = '54bf97460f0b2c79f30e4a1ae57fedb0d20937c775f535fe2828f4e9af18a51b'
PRELOAD = '.vite/build/preload.js'
EXPECTED_PRELOAD = '21fff623bb766b7313c94ed0e7b3db13d2c138c404f7ae4fbfc34cbd8996027d'
FILES = ['main.cjs', 'preload.cjs', 'panel.js', 'limits.cjs', 'account-order.cjs', 'auto-swap.cjs', 'task-state.cjs']
HELPERS = ['vault.py', 'worker.py', 'transition.py']


def sha(data):
    return hashlib.sha256(data).hexdigest()


def header(f):
    four, total, payload, length = struct.unpack('<4I', f.read(16))
    if four != 4 or total != payload + 4 or length > payload - 4:
        raise ValueError('Unsupported archive header')
    raw = f.read(length)
    return json.loads(raw), 8 + total, sha(raw)


def entries(tree, prefix=''):
    for name, value in tree['files'].items():
        if 'files' in value:
            yield from entries(value, prefix + name + '/')
        else:
            yield prefix + name, value


def node(tree, name):
    for part in name.split('/'):
        tree = tree['files'][part]
    return tree


def insert(tree, name, data):
    parts = name.split('/')
    for part in parts[:-1]:
        tree = tree['files'].setdefault(part, {'files': {}})
    block = 4 * 1024 * 1024
    tree['files'][parts[-1]] = {'size': len(data), 'offset': '0', 'integrity': {
        'algorithm': 'SHA256', 'hash': sha(data), 'blockSize': block,
        'blocks': [sha(data[i:i+block]) for i in range(0, len(data), block)]}}


def patch_asar(source, destination, update_existing=False):
    with source.open('rb') as f:
        tree, base, old_hash = header(f)
        originals = copy.deepcopy(dict(entries(tree)))
        def read(name):
            entry = originals[name]
            f.seek(base + int(entry['offset']))
            return f.read(entry['size'])
        if update_existing:
            if '.vite/build/account-manager-v2/main.cjs' not in originals:
                raise ValueError('Account manager is not installed in this archive')
            old_preload = read(PRELOAD)
            marker = b"\n'use strict';\n(() => {\n  const {contextBridge,ipcRenderer}=require('electron');"
            if old_preload.count(marker) != 1:
                raise ValueError('Existing account-manager preload hook is not unique')
            replacements = {PRELOAD: old_preload[:old_preload.index(marker)] + b'\n' + (HERE/'preload.cjs').read_bytes()}
        else:
            chunk, preload = read(CHUNK), read(PRELOAD)
            if sha(chunk) != EXPECTED or sha(preload) != EXPECTED_PRELOAD:
                raise ValueError('Unknown app build; no patch applied')
            anchor = b'let E=this.createAppServerConnection("local");'
            if chunk.count(anchor) != 1:
                raise ValueError('Startup hook is not unique')
            replacement = anchor + ('require("./account-manager-v2/main.cjs").install({getConnection:()=>E,python:' + json.dumps(sys.executable) + '});').encode()
            replacements = {CHUNK: chunk.replace(anchor, replacement),
                            PRELOAD: preload + b'\n' + (HERE/'preload.cjs').read_bytes()}
        for name in FILES:
            replacements['.vite/build/account-manager-v2/' + name] = (HERE/name).read_bytes()
        # A stale V8 cache must never execute instead of the modified source.
        for name in ((PRELOAD + '.owl-cjs-cache',) if update_existing else (CHUNK + '.owl-cjs-cache', PRELOAD + '.owl-cjs-cache')):
            parent = tree
            parts = name.split('/')
            for part in parts[:-1]:
                parent = parent['files'][part]
            parent['files'].pop(parts[-1], None)
        for name, data in replacements.items():
            insert(tree, name, data)
        offset = 0
        for name, entry in entries(tree):
            if entry.get('unpacked') or 'link' in entry:
                continue
            entry['offset'] = str(offset)
            offset += entry['size']
        raw = json.dumps(tree, ensure_ascii=False, separators=(',', ':')).encode()
        padding = b'\0' * (-(4 + len(raw)) % 4)
        packed_header = struct.pack('<4I', 4, 8 + len(raw) + len(padding), 4 + len(raw) + len(padding), len(raw)) + raw + padding
        with destination.open('xb') as out:
            out.write(packed_header)
            for name, entry in entries(tree):
                if entry.get('unpacked') or 'link' in entry:
                    continue
                if name in replacements:
                    out.write(replacements[name])
                else:
                    old = originals[name]
                    f.seek(base + int(old['offset']))
                    left = old['size']
                    while left:
                        data = f.read(min(left, 1024*1024))
                        if not data:
                            raise ValueError('Truncated source archive')
                        out.write(data)
                        left -= len(data)
    # Verify all packed members against their integrity metadata, not just edits.
    with destination.open('rb') as f:
        verify, base, new_hash = header(f)
        for name, entry in entries(verify):
            if entry.get('unpacked') or 'link' in entry:
                continue
            f.seek(base + int(entry['offset']))
            h = hashlib.sha256()
            left = entry['size']
            while left:
                data = f.read(min(left, 1024*1024))
                if not data:
                    raise ValueError('Invalid member bounds')
                h.update(data)
                left -= len(data)
            expected = entry.get('integrity', {}).get('hash')
            if expected and h.hexdigest() != expected:
                raise ValueError('Member integrity mismatch: ' + name)
    return old_hash, new_hash


def prepare(destination, source):
    global SOURCE
    SOURCE = Path(source).resolve()
    destination = Path(destination).resolve()
    if not (SOURCE/'ChatGPT.exe').is_file() or not (SOURCE/'resources/app.asar').is_file():
        raise ValueError('Source is not a Codex app directory')
    if destination.exists() or destination == SOURCE or SOURCE in destination.parents:
        raise ValueError('Use a NEW isolated destination')
    # Validate both anchors before creating a potentially large app copy.
    with (SOURCE/'resources/app.asar').open('rb') as f:
        tree, base, _ = header(f)
        for name, expected in [(CHUNK, EXPECTED), (PRELOAD, EXPECTED_PRELOAD)]:
            entry = node(tree, name)
            f.seek(base + int(entry['offset']))
            if sha(f.read(entry['size'])) != expected:
                raise ValueError('Installed build has changed')
    needed = sum(p.stat().st_size for p in SOURCE.rglob('*') if p.is_file())
    destination.parent.mkdir(parents=True, exist_ok=True)
    if shutil.disk_usage(destination.parent).free < needed + 1024**3:
        raise ValueError('Insufficient disk space')
    destination.mkdir(parents=True)
    shutil.copytree(SOURCE, destination/'app')
    helper_root = destination/'app/resources/account-manager-v2'
    helper_root.mkdir()
    for name in HELPERS:
        shutil.copy2(HERE/name, helper_root/name)
    archive = destination/'app/resources/app.asar'
    patched = archive.with_suffix('.patched')
    old_hash, new_hash = patch_asar(archive, patched)
    exe = destination/'app/ChatGPT.exe'
    data = exe.read_bytes()
    if data.count(old_hash.encode()) != 1:
        raise ValueError('Expected integrity declaration was not found exactly once')
    exe.write_bytes(data.replace(old_hash.encode(), new_hash.encode()))
    os.replace(patched, archive)
    manifest = {'source': str(SOURCE), 'appVersion': '26.1215.22330',
                'msixVersion': '26.1215.2850.0',
                'sourceHeaderSha256': old_hash, 'patchedHeaderSha256': new_hash,
                'status': 'prepared; runtime validation required',
                'originalInstallationModified': False,
                'copiedExecutableSignatureValid': False}
    (destination/'manifest.json').write_text(json.dumps(manifest, indent=2), encoding='utf8')
    print(json.dumps(manifest))


if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument('--source', required=True, help='Installed Codex app directory containing ChatGPT.exe and resources/app.asar')
    parser.add_argument('--destination', required=True)
    args = parser.parse_args()
    prepare(args.destination, args.source)
