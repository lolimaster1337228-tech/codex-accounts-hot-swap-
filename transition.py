"""Transactional offline credential handoff, used only after Codex has exited."""
import json
from pathlib import Path
from vault import Vault, atomic_write, identity, protect


def transition(request, codec=protect):
    auth = Path(request['auth'])
    vault = Vault(request['vault'], codec)
    recovery = Path(request['recovery'])
    action = request['action']
    if action not in ('switch', 'add', 'recover'):
        raise ValueError('Unsupported transition')
    # Resolve and validate target BEFORE touching either current credentials or vault.
    target = vault.restore(request['id']) if action == 'switch' else None
    if action == 'recover':
        target = codec(recovery.read_bytes(), decrypt=True)
        identity(target)
    current = auth.read_bytes() if auth.exists() else None
    if current is not None:
        current_identity = identity(current)
        # A stale saved copy of the active account must never replace a newly
        # refreshed token. This also protects direct/repeated IPC requests.
        if action == 'switch' and current_identity['id'] == request['id']:
            if request.get('remember', True):
                vault.save(current)
            return {'ok': True, 'needsLogin': False, 'unchanged': True}
        # Always retain an encrypted emergency rollback until the next successful sign-in.
        atomic_write(recovery, codec(current))
        if request.get('remember', True):
            vault.save(current)
    try:
        if action == 'add':
            auth.unlink(missing_ok=True)
        else:
            atomic_write(auth, target)
    except Exception:
        if current is not None:
            atomic_write(auth, current)
        raise
    return {'ok': True, 'needsLogin': action == 'add'}
