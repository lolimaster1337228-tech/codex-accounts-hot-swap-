"""Real Windows process-wait smoke test, with fake credentials and a harmless launcher."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import unittest
from test_vault import fixture
from vault import Vault, identity, vault_lock


class WorkerTests(unittest.TestCase):
    def test_vault_lock_serializes_other_process(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp)/'vault'
            marker = Path(temp)/'marker'
            code = 'from vault import vault_lock;from pathlib import Path;import sys\nwith vault_lock(sys.argv[1]): Path(sys.argv[2]).write_text("ok")'
            with vault_lock(path):
                child = subprocess.Popen([sys.executable, '-c', code, str(path), str(marker)])
                time.sleep(.3)
                self.assertFalse(marker.exists())
                self.assertIsNone(child.poll())
            self.assertEqual(child.wait(timeout=5),0)
            self.assertTrue(marker.exists())

    def test_waits_for_exit_and_captures_final_refresh(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            auth = root/'auth.json'
            auth.write_bytes(fixture('current', 'before-exit'))
            vault = Vault(root/'accounts.dpapi')
            target = vault.save(fixture('target'))
            marker = root/'relaunched'
            parent = subprocess.Popen([sys.executable, '-c', 'import time;time.sleep(5)'])
            request = {'action': 'switch', 'auth': str(auth), 'vault': str(vault.path),
                       'recovery': str(root/'recovery.dpapi'), 'id': target['id'], 'remember': True,
                       'parentPid': parent.pid, 'executable': sys.executable,
                       'args': ['-c', 'from pathlib import Path;Path(' + repr(str(marker)) + ').write_text("ok")']}
            request_file = root/'request.json'
            request_file.write_text(json.dumps(request), encoding='utf8')
            worker = subprocess.Popen([sys.executable, str(Path(__file__).with_name('worker.py')), str(request_file)])
            try:
                deadline = time.monotonic() + 8
                while not (root/'ready').exists() and worker.poll() is None and time.monotonic() < deadline:
                    time.sleep(.05)
                self.assertTrue((root/'ready').exists(), 'worker did not verify process handles')
                self.assertIsNone(parent.poll(), 'synthetic app already exited before assertion')
                self.assertEqual(identity(auth.read_bytes())['id'], identity(fixture('current'))['id'])
                auth.write_bytes(fixture('current', 'final-refresh-at-exit'))
                parent.wait(timeout=8)
                self.assertEqual(worker.wait(timeout=8), 0)
                self.assertEqual(identity(auth.read_bytes())['id'], target['id'])
                current = identity(fixture('current'))['id']
                self.assertEqual(json.loads(vault.restore(current))['tokens']['refresh_token'], 'final-refresh-at-exit')
                deadline = time.monotonic() + 3
                while not marker.exists() and time.monotonic() < deadline:
                    time.sleep(.05)
                self.assertTrue(marker.exists(), 'harmless relaunch did not run')
            finally:
                parent.wait(timeout=8)
                worker.wait(timeout=8)


if __name__ == '__main__':
    unittest.main()
