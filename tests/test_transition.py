import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from test_vault import fixture
from vault import Vault, identity, protect
from transition import transition


class TransitionTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        root = Path(self.temp.name)
        self.request = {'action': 'switch', 'auth': str(root/'auth.json'),
                        'vault': str(root/'vault.bin'), 'recovery': str(root/'recovery.bin'), 'remember': True}
        self.auth = Path(self.request['auth'])
        self.auth.write_bytes(fixture('current', 'latest-refresh'))
        self.vault = Vault(self.request['vault'])
        self.target = self.vault.save(fixture('target'))
        self.request['id'] = self.target['id']

    def test_switch_snapshots_latest_and_restores_target(self):
        transition(self.request)
        self.assertEqual(identity(self.auth.read_bytes())['id'], self.target['id'])
        current = identity(fixture('current'))['id']
        self.assertEqual(json.loads(self.vault.restore(current))['tokens']['refresh_token'], 'latest-refresh')

    def test_missing_target_preserves_current(self):
        before = self.auth.read_bytes()
        self.request['id'] = 'missing'
        with self.assertRaises(ValueError):
            transition(self.request)
        self.assertEqual(self.auth.read_bytes(), before)

    def test_selecting_current_account_never_restores_stale_tokens(self):
        active = self.vault.save(fixture('current', 'stale-saved-refresh'))
        self.request['id'] = active['id']
        before = self.auth.read_bytes()
        result = transition(self.request)
        self.assertTrue(result['unchanged'])
        self.assertEqual(self.auth.read_bytes(), before)
        self.assertEqual(json.loads(self.vault.restore(active['id']))['tokens']['refresh_token'], 'latest-refresh')

    def test_unchecked_does_not_add_current_to_list(self):
        self.request['remember'] = False
        transition(self.request)
        self.assertEqual(len(self.vault.listing()['accounts']), 1)

    def test_add_and_recover_without_revoking_login(self):
        before = self.auth.read_bytes()
        self.request['action'] = 'add'
        transition(self.request)
        self.assertFalse(self.auth.exists())
        encrypted = Path(self.request['recovery']).read_bytes()
        self.assertEqual(protect(encrypted, decrypt=True), before)
        self.request['action'] = 'recover'
        transition(self.request)
        self.assertEqual(self.auth.read_bytes(), before)

    def test_failure_after_save_restores_current(self):
        before = self.auth.read_bytes()
        import transition as module
        original = module.atomic_write
        failed = False
        def fail_target(path, data):
            nonlocal failed
            if Path(path) == self.auth and not failed:
                failed = True
                raise OSError('synthetic disk failure')
            return original(path, data)
        with patch.object(module, 'atomic_write', fail_target):
            with self.assertRaises(OSError):
                transition(self.request)
        self.assertEqual(self.auth.read_bytes(), before)


if __name__ == '__main__':
    unittest.main()
