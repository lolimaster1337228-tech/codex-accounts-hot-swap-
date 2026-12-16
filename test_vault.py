import base64
import json
from pathlib import Path
import tempfile
import unittest
from vault import Vault, identity, atomic_write, protect, execute


def fixture(subject='user-a', refresh='refresh-a'):
    claims = base64.urlsafe_b64encode(json.dumps({'sub': subject, 'email': subject + '@example.test'}).encode()).decode().rstrip('=')
    return json.dumps({'tokens': {'id_token': 'header.' + claims + '.signature',
                                 'access_token': 'test-access', 'refresh_token': refresh,
                                 'account_id': 'workspace-a'}}).encode()


class VaultTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.file = Path(self.temp.name) / 'vault.bin'
        self.vault = Vault(self.file)

    def test_windows_encryption_roundtrip(self):
        plain = b'fixture, never a real credential'
        encrypted = protect(plain)
        self.assertNotIn(plain, encrypted)
        self.assertEqual(protect(encrypted, decrypt=True), plain)

    def test_refresh_replaces_same_account_and_list_redacts(self):
        info = self.vault.save(fixture())
        self.vault.save(fixture(refresh='new-test-refresh'))
        listed = self.vault.listing(info['id'])
        self.assertEqual(len(listed['accounts']), 1)
        self.assertTrue(listed['accounts'][0]['active'])
        self.assertNotIn('refresh', json.dumps(listed))
        self.assertEqual(json.loads(self.vault.restore(info['id']))['tokens']['refresh_token'], 'new-test-refresh')
        self.assertNotIn(b'new-test-refresh', self.file.read_bytes())

    def test_delete_one_keeps_other(self):
        a = self.vault.save(fixture())
        b = self.vault.save(fixture('user-b'))
        self.vault.remove(a['id'])
        with self.assertRaises(ValueError):
            self.vault.restore(a['id'])
        self.assertEqual(identity(self.vault.restore(b['id']))['id'], b['id'])

    def test_corruption_does_not_replace_existing_vault(self):
        self.vault.save(fixture())
        original = self.file.read_bytes()
        with self.assertRaises((ValueError, KeyError)):
            self.vault.save(b'{"tokens":{}}')
        self.assertEqual(original, self.file.read_bytes())

    def test_atomic_write_leaves_no_temporary_files(self):
        atomic_write(self.file, b'first')
        atomic_write(self.file, b'second')
        self.assertEqual(self.file.read_bytes(), b'second')
        self.assertEqual(list(self.file.parent.iterdir()), [self.file])

    def test_usage_survives_token_refresh_and_is_removed_with_account(self):
        info = self.vault.save(fixture())
        value = self.vault.load()
        usage = {'fetchedAt': 1800000000000, 'primary': {'usedPercent': 97, 'resetsAt': 1800000100}}
        value['usage'] = {info['id']: usage}
        self.vault.commit(value)
        self.vault.save(fixture(refresh='new-refresh'))
        self.assertEqual(self.vault.listing()['accounts'][0]['usage'], usage)
        self.vault.remove(info['id'])
        self.assertNotIn(info['id'], self.vault.load()['usage'])

    def test_usage_cannot_be_saved_under_another_login(self):
        auth = self.file.parent/'auth.json'
        auth.write_bytes(fixture())
        request = {'action': 'usage', 'vault': str(self.file), 'auth': str(auth),
                   'id': identity(fixture('another'))['id'], 'usage': {'fetchedAt': 1}}
        with self.assertRaises(ValueError):
            execute(request)
        self.assertFalse(self.file.exists())


if __name__ == '__main__':
    unittest.main()
