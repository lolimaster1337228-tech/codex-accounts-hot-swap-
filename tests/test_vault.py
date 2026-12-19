import base64
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from vault import Vault, identity, atomic_write, protect, execute


def fixture(subject='user-a', refresh='refresh-a'):
    claims = base64.urlsafe_b64encode(json.dumps({'sub': subject, 'email': subject + '@example.test'}).encode()).decode().rstrip('=')
    return json.dumps({'tokens': {'id_token': 'header.' + claims + '.signature',
                                 'access_token': 'test-access', 'refresh_token': refresh,
                                 'account_id': 'workspace-a'}}).encode()


class VaultTests(unittest.TestCase):
    def test_encrypted_json_export_and_import(self):
        source = self.file.parent / 'account.json'
        original = fixture()
        info = Vault(self.file, codec=protect).save(original)
        exported = execute(dict(action='export_account', vault=str(self.file),
                                auth=str(self.file.parent/'missing-auth'), id=info['id'], path=str(source)))
        self.assertTrue(exported['ok'])
        self.assertNotIn(b'test-access', source.read_bytes())
        Vault(self.file).remove(info['id'])
        restored = execute(dict(action='import_account', vault=str(self.file),
                                auth=str(self.file.parent/'missing-auth'), path=str(source)))
        self.assertEqual(restored['id'], info['id'])
        self.assertEqual(Vault(self.file).restore(info['id']), original)

    def test_active_usage_reads_server_without_modifying_login(self):
        auth = self.file.parent/'auth.json'
        auth.write_bytes(fixture())
        request = dict(action='active_usage', auth=str(auth), vault=str(self.file))
        payload = {'account_id':'workspace-a','rate_limit':{'allowed':True,
                   'primary_window':{'used_percent':97,'limit_window_seconds':18000,'reset_at':1800000000}}}
        with patch('vault.fetch_usage', return_value=payload):
            result = execute(request)
        self.assertEqual(result['usage']['primary']['usedPercent'],97)
        self.assertEqual(auth.read_bytes(),fixture())
        self.assertFalse(self.file.exists())

    def test_active_usage_rejects_login_changed_during_request(self):
        auth = self.file.parent/'auth.json'
        auth.write_bytes(fixture())
        def changed(*args):
            auth.write_bytes(fixture('changed'))
            return {'account_id':'workspace-a'}
        with patch('vault.fetch_usage', side_effect=changed), self.assertRaises(ValueError):
            execute(dict(action='active_usage', auth=str(auth), vault=str(self.file)))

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

    def test_delayed_snapshot_cannot_roll_back_quota(self):
        info = self.vault.save(fixture())
        auth = self.file.parent/'auth.json'
        auth.write_bytes(fixture())
        req = dict(action='usage', vault=str(self.file), auth=str(auth), id=info['id'])
        for stamp in [20, 10]:
            execute(dict(req, usage={'fetchedAt': stamp}))
        self.assertEqual(self.vault.listing()['accounts'][0]['usage']['fetchedAt'], 20)

    def test_removal_during_refresh_is_preserved(self):
        info = self.vault.save(fixture())
        def delayed(*args):
            self.vault.remove(info['id'])
            return {'account_id': 'workspace-a', 'rate_limit': {
                'primary_window': {'used_percent': 17}}}
        self.assertEqual(self.vault.refresh_usage(delayed), {'updated': 0})
        self.assertEqual(self.vault.listing()['accounts'], [])

    def test_passive_usage_updates_only_matching_inactive_account(self):
        active = self.vault.save(fixture())
        inactive = self.vault.save(fixture('user-b'))
        calls = []
        def fetch(token, account_id):
            calls.append(account_id)
            return {'account_id': account_id, 'rate_limit': {'allowed': True,
                'primary_window': {'used_percent': 17, 'reset_at': 1800000000, 'limit_window_seconds': 18000},
                'secondary_window': {'used_percent': 33, 'reset_at': 1800100000, 'limit_window_seconds': 604800}}}
        self.assertEqual(self.vault.refresh_usage(fetch, active['id']), {'updated': 1})
        self.assertEqual(calls, ['workspace-a'])
        usage = self.vault.load()['usage']
        self.assertNotIn(active['id'], usage)
        self.assertEqual(usage[inactive['id']]['primary']['usedPercent'], 17)
        self.assertEqual(usage[inactive['id']]['secondary']['windowDurationMins'], 10080)
        self.assertEqual(usage[inactive['id']]['primary']['resetsAt'], 1800000000)
        self.assertTrue(usage[inactive['id']]['ordinaryUsageAllowed'])


if __name__ == '__main__':
    unittest.main()
