import io
import subprocess
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import support
from management import read_json, write_json
from model_imports import poll_queue, receive, recover_queue, status
from test_model_imports import assembly


class ModelQueueRecovery(unittest.TestCase):
    def test_crash_tickets_orphans_and_damaged_status_do_not_repeat_or_block_jobs(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            queue=root/'model-imports/queue'
            queue.mkdir(parents=True)
            names={name:format(i,'032x') for i,name in enumerate(
                ('done','failed','missing','damaged','waiting','active','published','recovered','aborted'),1)}
            def path(name):return queue.parent/names[name]/'status.json'
            def put(name,state,**extra):
                write_json(path(name),dict(id=names[name],status=state,name=name+'.rvm',**extra))
            put('done','complete',model='retained')
            put('failed','failed',message='retained')
            put('waiting','waiting',readerVersion=2)
            put('active','processing')
            put('published','processing')
            put('recovered','queued')
            put('aborted','queued')
            path('damaged').parent.mkdir();path('damaged').write_bytes(b'partial JSON')
            for name in names:
                if name!='recovered':(queue/names[name]).touch()
            (queue/'bad-ticket').touch()
            recover_queue(root)
            self.assertTrue((queue/names['recovered']).exists())
            calls=[]
            def execute(args,check):
                uid=args[-1];name=next(n for n,v in names.items() if v==uid);calls.append(name)
                if name!='aborted':put(name,'complete',model='published')
                # A dying child can have a nonzero exit after writing its terminal record.
                return SimpleNamespace(returncode=1 if name in ('aborted','published') else 0)
            with patch('model_imports.rvm_converter',return_value=None),patch('model_imports.subprocess.run',side_effect=execute):
                poll_queue(root)
                recover_queue(root)
                poll_queue(root)
                self.assertCountEqual(calls,['active','published','recovered','aborted'])
                self.assertEqual(read_json(path('aborted'))['status'],'failed')
                self.assertEqual(read_json(path('published'))['status'],'complete')
                self.assertEqual(read_json(path('done'))['model'],'retained')
                self.assertEqual(read_json(path('failed'))['message'],'retained')
                self.assertEqual(path('damaged').read_bytes(),b'partial JSON')
                self.assertEqual({t.name for t in queue.iterdir()},{names['waiting'],names['damaged']})
                put('damaged','queued')
                poll_queue(root)
                self.assertEqual(calls.count('damaged'),1)


    def test_real_glb_import_survives_stale_ticket_and_next_model_still_publishes(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);queue=root/'model-imports/queue'
            def add(normals):
                raw=assembly(with_normals=normals)
                return receive(root,io.BytesIO(raw),len(raw),'模型.glb')['id']
            first=add(False)
            poll_queue(root)
            complete=status(root,first)
            self.assertEqual(complete['status'],'complete')
            (queue/first).touch()
            (queue/('f'*32)).touch()
            second=add(True)
            recover_queue(root)
            with patch('model_imports.subprocess.run',wraps=subprocess.run) as convert:
                poll_queue(root)
                self.assertEqual([c.args[0][-1] for c in convert.call_args_list],[second])
            self.assertEqual(status(root,first),complete)
            self.assertEqual(status(root,second)['status'],'complete')
            self.assertNotEqual(status(root,second)['model'],complete['model'])
            self.assertFalse(list(queue.iterdir()))

    def test_replacement_worker_leaves_surviving_child_ownership_and_processes_other_tickets(self):
        from service_lock import acquire
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);queue=root/'model-imports/queue'
            def add(normals):
                raw=assembly(with_normals=normals)
                return receive(root,io.BytesIO(raw),len(raw),'管线.glb')['id']
            inflight=add(False)
            other=add(True)
            with acquire(queue/inflight):
                poll_queue(root)
                self.assertEqual(status(root,inflight)['status'],'queued')
                self.assertTrue((queue/inflight).is_file())
                self.assertEqual(status(root,other)['status'],'complete')
            poll_queue(root)
            self.assertEqual(status(root,inflight)['status'],'complete')
            self.assertFalse(list(queue.iterdir()))
