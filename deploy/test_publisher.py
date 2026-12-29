"""Exercise the host release logic in a sandbox with no network or service calls."""
from pathlib import Path
import gzip
import io
import json
import sqlite3
import tarfile
import tempfile
import types
import unittest
from unittest.mock import patch

release = types.ModuleType('publisher')
source = Path(__file__).with_name('publish')
exec(compile(source.read_bytes(), str(source), 'exec'), release.__dict__)


class PublisherTests(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        root = Path(work.name)
        self.root = root
        self.a = root / 'releases' / ('a'*40)
        self.b = root / 'releases' / ('b'*40)
        self.a.mkdir(parents=True)
        self.b.mkdir()
        (root / 'current').symlink_to(self.a)
        obj = patch.multiple(release, ROOT=root, CURRENT=root/'current', PREVIOUS=root/'previous',
                             RELEASES=root/'releases', DB=root/'rooms.sqlite')
        obj.start()
        self.addCleanup(obj.stop)

    def test_health_failure_restores_previous_release(self):
        with patch.object(release,'control') as service, patch.object(release,'healthy',side_effect=[False,True]):
            with self.assertRaisesRegex(release.Stop,'health check failed'):
                release.switch(self.b,'example.com')
            self.assertEqual([c.args[0] for c in service.call_args_list],['stop','start','stop','start'])
            self.assertEqual(release.CURRENT.resolve(),self.a)

    def test_switch_is_atomic_and_idempotent(self):
        with patch.object(release,'control') as service, patch.object(release,'healthy',return_value=True):
            release.switch(self.b,'example.com')
            release.switch(self.b,'example.com')
            self.assertEqual([c.args[0] for c in service.call_args_list],['stop','start'])
            self.assertEqual(release.CURRENT.resolve(),self.b)
            self.assertEqual(release.PREVIOUS.resolve(),self.a)

    def test_table_in_play_postpones_publish(self):
        db=sqlite3.connect(release.DB)
        db.execute('CREATE TABLE rooms (expires INTEGER, body TEXT)')
        db.execute('INSERT INTO rooms VALUES(?, ?)', (9000000000000, json.dumps({'phase':'playing'})))
        db.commit()
        db.close()
        with patch.object(release,'control') as service:
            with self.assertRaisesRegex(release.Stop,'active game'):
                release.switch(self.b,'example.com')
            service.assert_not_called()

    def test_wrong_head_wrong_event_and_old_attempt_do_not_ship(self):
        sha='b'*40
        ref={'object':{'sha':sha}}
        run={'path':'.github/workflows/checks.yml','head_sha':sha,'head_branch':'main',
             'head_repository':{'full_name':release.REPO},'event':'push','run_attempt':2}
        job={'name':'test','head_sha':sha,'conclusion':'success','run_attempt':1}
        for messages,why in [
            ([{'object':{'sha':'a'*40}}],'stale revision'),
            ([ref,{**run,'event':'pull_request'}],'unexpected workflow'),
            ([ref,run]+[{'jobs':[job]}]*4,'required CI'),
        ]:
            with patch.object(release,'fetch',side_effect=[json.dumps(d) for d in messages]),\
                 patch.object(release.time,'sleep'),self.assertRaisesRegex(release.Stop,why):
                release.verify_run(sha,'12')

    def test_only_runtime_files_are_selected(self):
        files = {f.relative_to(source.parent.parent).as_posix() for d in ('server','web')
                 for f in (source.parent.parent/d).glob('*') if f.is_file()}
        self.assertEqual(release.FILES,files|{'package.json','package-lock.json','LICENSE'})
        tar = io.BytesIO()
        with tarfile.open(fileobj=tar,mode='w') as bundle:
            for name in ('server/referee.mjs','bridge/stdio.mjs','tools/soak.mjs'):
                member=tarfile.TarInfo('app/'+name)
                member.size=2
                bundle.addfile(member,io.BytesIO(b'ok'))
        written=release.copy_assets(gzip.compress(tar.getvalue()),'app/',release.FILES.__contains__,self.root)
        self.assertEqual(written,{'server/referee.mjs'})


if __name__ == '__main__':
    unittest.main()
