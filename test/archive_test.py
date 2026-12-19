"""Offline recovery test. No user keyring or AWS session."""
import os, subprocess as sp, tempfile, unittest, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

class Recovery(unittest.TestCase):
    def test_roundtrip(self):
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp)
            env = dict(PATH=os.environ['PATH'], HOME=tmp, GNUPGHOME=str(home/'reader'), AWS_EC2_METADATA_DISABLED='true')
            for name in ('writer','reader'):
                (home/name).mkdir(mode=0o700)
            def run(*args, fail=False, data=None):
                result = sp.run(args, input=data, capture_output=True, env=env, cwd=ROOT, timeout=45)
                self.assertEqual(result.returncode != 0, fail, result.stderr.decode()[-350:])
                return result.stdout
            try:
                run('gpg','--batch','--passphrase','','--quick-gen-key','Offline drill <drill@example.invalid>','rsa2048','encr','1d')
                fingerprint = next(row.split(':')[9] for row in run('gpg','--with-colons','--list-keys').decode().splitlines() if row.startswith('fpr:'))
                public = run('gpg','--export',fingerprint)
                env['GNUPGHOME']=str(home/'writer')
                run('gpg','--batch','--import',data=public)
                store = home/'input'
                env['PM_DATA_DIR']=str(store)
                cli = ['node_modules/.bin/tsx','src/cli/pm.ts','facts']
                run(*cli,'add','preferences','Synthetic recovery marker')
                expected = run(*cli,'list','--json')
                self.assertIn(b'Synthetic recovery marker',expected)
                (store/'raw').mkdir(exist_ok=True)
                (store/'raw/sample').write_bytes(b'offline test')
                (store/'private').write_text('not an archive source')
                tool = [sys.executable,'scripts/archive.py']
                archive = home/'archive.gpg'
                save = [*tool,'save',store,archive,fingerprint]
                run(*save)
                run(*save,fail=True)
                (store/'raw/link').symlink_to(store/'private')
                run(*tool,'save',store,home/'links.gpg',fingerprint,fail=True)
                restored = home/'restored'
                restore = [*tool,'restore',archive,restored]
                run(*restore,fail=True)
                self.assertFalse(restored.exists())
                env['GNUPGHOME']=str(home/'reader')
                bad=home/'bad.gpg'
                bad.write_bytes(archive.read_bytes()[:-18])
                run(*tool,'restore',bad,restored,fail=True)
                self.assertFalse(restored.exists())
                run(*restore)
                run(*restore,fail=True)
                self.assertEqual((restored/'raw/sample').read_bytes(),b'offline test')
                self.assertFalse((restored/'private').exists())
                env['PM_DATA_DIR']=str(restored)
                run(*cli,'rebuild')
                self.assertEqual(run(*cli,'list','--json'),expected)
            finally:
                for name in ('reader','writer'):
                    env['GNUPGHOME']=str(home/name)
                    sp.run(['gpgconf','--kill','gpg-agent'],env=env,capture_output=True)

if __name__ == '__main__': unittest.main()
