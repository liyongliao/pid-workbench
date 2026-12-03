"""Exercise the real CAD converters against disposable libraries and generated DWGs."""
from concurrent.futures import ThreadPoolExecutor
import contextlib
import hashlib
import json
import os
from pathlib import Path
import tempfile
import time
import unittest
import urllib.parse

from support import Service
from test_managed import Services


@unittest.skipUnless(os.environ.get('PID_TEST_DWG')=='1','requires a DWG converter and font')
class ParallelDrawingUploads(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import ezdxf
        from cad_runtime import convert
        with tempfile.TemporaryDirectory() as tmp:
            folder=Path(tmp)
            for number in range(3):
                doc=ezdxf.new('R2018')
                model=doc.modelspace()
                if number<2:
                    model.add_circle((10,10),2+number)
                    model.add_line((0,0),(50,30))
                    model.add_text('CEPD-PR-'+str(9102-number),dxfattribs={'insert':(2,15),'height':2})
                doc.saveas(folder/(str(number)+'.dxf'))
            convert(folder,folder,'DWG','*.dxf')
            cls.drawings=[(folder/(str(i)+'.dwg')).read_bytes() for i in range(3)]

    def run_batch(self, service, restart_worker=False):
        s=service(converter=True)
        try:
            cookie=s.setup()
            headers={'X-Management-Token':s.state(cookie)['token']}
            batch='concurrent-import'
            def submit(i,request_id=None,batch_id=batch,body=None,skip_existing=False):
                query=dict(filename='同名图纸.dwg',team='工艺',platform='CEPD',code=f'CEPD-PR-{9101+i}',
                           title=f'并发回归 {i}',batchId=batch_id,requestId=request_id or 'item-'+str(i))
                if skip_existing:query['ifPresent']='skip'
                status,data,_=s.request('/api/admin/upload?'+urllib.parse.urlencode(query),'POST',
                                        self.drawings[i] if body is None else body,cookie,headers,raw=True)
                return status,data
            with ThreadPoolExecutor(max_workers=4) as pool:
                first,duplicate,*others=list(pool.map(submit,[0,0,1,2]))
            self.assertEqual((first[0],first[1]['id']),(duplicate[0],duplicate[1]['id']))
            submitted=[first,*others]
            self.assertEqual([status for status,_ in submitted],[202]*3,submitted)
            ids=[job['id'] for _,job in submitted]
            replay,job=submit(0)
            self.assertEqual((replay,job['id']),(202,ids[0]))
            self.assertEqual(submit(0,batch_id='different-batch')[0],400)
            self.assertEqual(submit(0,body=self.drawings[1])[0],400)
            skipped=submit(0,batch_id='different-batch',skip_existing=True)
            self.assertEqual(skipped[0],200)
            self.assertIn(skipped[1],({'duplicate':'processing'},{'duplicate':'present'}))
            self.assertEqual(submit(0,body=self.drawings[1],skip_existing=True)[0],400)
            peak=0
            restarted=False
            deadline=time.monotonic()+100
            while time.monotonic()<deadline:
                status,data,_=s.request('/api/admin/uploads?batchId='+batch,cookie=cookie)
                self.assertEqual(status,200,data)
                jobs=data['jobs']
                stages=[j['status'] for j in jobs]
                self.assertEqual({j['id'] for j in jobs},set(ids))
                peak=max(peak,stages.count('processing'))
                if restart_worker and not restarted and stages.count('processing')>=2:
                    s.worker.kill();s.worker.wait(timeout=10)
                    s.process.kill();s.process.wait(timeout=10)
                    s.worker=s.start('worker.py')
                    s.process=s.start('production.py')
                    for _ in range(100):
                        try:
                            if s.request('/api/health')[0]==200:break
                        except OSError:pass
                        time.sleep(.05)
                    status,data,response_headers=s.request('/api/auth/login','POST',dict(role='admin',login='组长',password=s.admin_password))
                    self.assertEqual(status,200,data)
                    cookie=response_headers['Set-Cookie'].split(';')[0]
                    headers['X-Management-Token']=s.state(cookie)['token']
                    with ThreadPoolExecutor(max_workers=2) as pool:
                        replays=list(pool.map(submit,[0,0]))
                    self.assertEqual([(status,j['id']) for status,j in replays],[(202,ids[0])]*2)
                    restarted=True
                if all(state in ('complete','failed') for state in stages):break
                time.sleep(.09)
            self.assertGreaterEqual(peak,2)
            if restart_worker:self.assertTrue(restarted)
            by_id={j['id']:j for j in jobs}
            self.assertEqual([by_id[i]['status'] for i in ids],['complete','complete','failed'],by_id)
            self.assertEqual(len(s.request('/api/catalog',cookie=cookie)[1]),2)
            self.assertEqual(submit(0,batch_id='different-batch',skip_existing=True),(200,{'duplicate':'present'}))
            self.assertEqual(s.request('/api/admin/uploads?batchId=different-batch',cookie=cookie)[1]['jobs'],[])
            for i,uid in enumerate(ids[:2]):
                self.assertEqual(s.request('/download/'+uid+'/original',cookie=cookie)[1],self.drawings[i])
            self.assertEqual(s.request('/api/admin/job?id='+ids[2],cookie=cookie)[1]['status'],'failed')
            retry,replacement=submit(2,request_id='retry')
            self.assertEqual(retry,202,replacement)
            self.assertNotEqual(replacement['id'],ids[2])
            if restart_worker:
                with contextlib.closing(s.vault.connect()) as db:
                    releases=list(db.execute("SELECT id,parent FROM releases WHERE kind='upload' ORDER BY rowid"))
                    self.assertEqual(len(releases),2)
                    self.assertEqual(releases[0]['parent'],'baseline')
                    self.assertEqual(releases[1]['parent'],releases[0]['id'])
                first=s.vault.view(releases[0]['id'])
                self.assertEqual(len(json.loads((first/'data/manifest.json').read_bytes())),1)
                self.assertEqual(json.loads((s.root/'data/manifest.json').read_bytes()),[])
        finally:
            s.close()

    def test_managed_recovers_parallel_conversions_and_publishes_each_once(self):
        self.run_batch(Services,restart_worker=True)

    def test_local_parallel_conversion_with_partial_failure(self):
        self.run_batch(Service)


class IncrementalReferences(unittest.TestCase):
    def test_appending_resolves_existing_missing_codes_and_new_specialty_codes(self):
        from unittest.mock import patch
        from scripts import references
        from workspace import initialize

        with tempfile.TemporaryDirectory() as tmp:
            base=initialize(Path(tmp)/'library')
            records=[];catalog=[]
            def add(uid,code,team,printed):
                row=dict(id=uid,code=code,platform='CEPD',team=team,source=uid+'.dwg')
                records.append(row);catalog.append(dict(row,references=[]))
                path=base/'output'/uid/'drawing.json'
                path.parent.mkdir()
                texts=[dict(handle=str(i),xy=[10,50+i],text=t,zh=t) for i,t in enumerate(printed)]
                path.write_text(json.dumps(dict(platform='CEPD',texts=texts,extents=[0,0,100,100],references=[])))
            with patch.object(references,'BASE',base):
                add('first','CEPD-PR-1','工艺',['CEPD-PR-2','MTR-44'])
                references.rebuild(records,catalog,append=True)
                self.assertEqual(catalog[0]['references'][0]['targets'],[])
                add('pipe','CEPD-PR-2','工艺',[])
                with patch.object(references,'source_inputs',wraps=references.source_inputs) as extract:
                    changed=references.rebuild(records,catalog,append=True)
                self.assertEqual(extract.call_count,1)
                self.assertIn('first',changed)
                self.assertEqual(catalog[0]['references'][0]['targets'],['pipe'])
                add('motor','MTR-44','电气',[])
                references.rebuild(records,catalog,append=True)
                self.assertEqual(catalog[0]['references'][1]['targets'],['motor'])
                reference_files=[base/'data'/name for name in ('manifest.json','catalog.json','link-evidence.json','reference-audit.json')]
                reference_files.extend((base/'output').glob('*/drawing.json'))
                before=[f.read_bytes() for f in reference_files]
                references.rebuild()
                self.assertEqual([f.read_bytes() for f in reference_files],before)


class InterruptedPublication(unittest.TestCase):
    def test_background_claim_waits_for_an_existing_writer_and_runs_once(self):
        from unittest.mock import patch
        from vault import initialize_empty
        import threading

        with tempfile.TemporaryDirectory() as tmp:
            vault=initialize_empty(Path(tmp));connect=vault.connect
            def quick():
                db=connect();db.execute('PRAGMA busy_timeout=20');return db
            started=threading.Event()
            def change():
                started.set()
                with vault.transaction() as db:
                    db.execute("INSERT INTO audit(event,stamp,record) VALUES('test','now','one')")
            with contextlib.closing(connect()) as writer,patch.object(vault,'connect',quick),ThreadPoolExecutor(1) as pool:
                vault.wait_for_writer=True
                writer.execute('BEGIN IMMEDIATE')
                try:
                    future=pool.submit(change)
                    self.assertTrue(started.wait(2))
                    with self.assertRaises(TimeoutError):future.result(timeout=.12)
                finally:writer.rollback()
                future.result(timeout=3)
                self.assertEqual(writer.execute("SELECT count(*) FROM audit WHERE record='one'").fetchone()[0],1)

    def test_verified_upload_can_move_or_cross_a_filesystem_without_changing_archived_bytes(self):
        import errno
        import os
        from unittest.mock import patch
        from vault import archive,sha
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            for index,move in enumerate((True,False)):
                data=b'AC1032'+bytes([index])*320
                source=root/'incoming.dwg';source.write_bytes(data)
                digest=sha(source);replace=os.replace
                def transfer(a,b):
                    if Path(a)==source and not move:raise OSError(errno.EXDEV,'separate volumes')
                    return replace(a,b)
                with patch('vault.os.replace',side_effect=transfer):
                    target=archive(root,source,digest,received=True)
                self.assertEqual(target.read_bytes(),data)
                self.assertEqual(source.exists(),not move)
                self.assertFalse(target.stat().st_mode&0o222)
                # A repeated upload verifies the already archived original.
                again=root/'repeat.dwg';again.write_bytes(data)
                self.assertEqual(archive(root,again,digest,received=True),target)
                target.chmod(0o600);target.write_bytes(b'bad')
                with self.assertRaisesRegex(ValueError,'资料盘原件校验失败'):
                    archive(root,again,digest,received=True)
                if source.exists():source.chmod(0o600);source.unlink()

    def test_legacy_empty_batch_and_missing_batch_replay_the_same_request(self):
        from vault import initialize_empty
        with tempfile.TemporaryDirectory() as tmp:
            vault=initialize_empty(Path(tmp))
            base=dict(actor='test',team='工艺',sha256='a'*64,requestId='request',batchId='',id='uoriginal')
            self.assertEqual(vault.receive_upload(base),base)
            replay=dict(base,id='unew')
            del replay['batchId']
            self.assertEqual(vault.receive_upload(replay)['id'],'uoriginal')

    def test_duplicate_receipts_follow_current_revision_and_team(self):
        from vault import initialize_empty

        with tempfile.TemporaryDirectory() as tmp:
            vault=initialize_empty(Path(tmp))
            def upload(uid,team='工艺'):
                return dict(id=uid,actor='test',team=team,sha256='a'*64)
            original=upload('ufirst')
            self.assertEqual(vault.receive_upload(original),original)
            self.assertEqual(vault.receive_upload(upload('usame'),skip_existing=True),{'duplicate':'processing'})
            other=upload('uother','电气')
            self.assertEqual(vault.receive_upload(other,skip_existing=True),other)
            # The older import completed, but the current published revision does not contain it.
            with vault.transaction() as db:
                db.execute("UPDATE jobs SET status='complete' WHERE id=?",('ufirst',))
            restored=upload('urestored')
            self.assertEqual(vault.receive_upload(restored,skip_existing=True),restored)

    def test_restarts_after_generation_rename_before_sqlite_commit(self):
        from unittest.mock import patch
        from vault import initialize_empty
        from drawing_uploads import prepared
        from management import read_json,write_json
        from worker import execute

        with tempfile.TemporaryDirectory() as tmp:
            vault=initialize_empty(Path(tmp))
            uid='u0123456789ab'
            source=prepared(vault.root,uid)
            job=dict(id=uid,actor='test',team='工艺',code='CEPD-PR-1',title='测试',platform='CEPD',
                     filename='a.dwg',sha256='a'*64,status='queued',message='',source='a.dwg',archived=True)
            for part in ('output','data/source-dxf/uploads','data/roundtrip-check'):
                (source/part/uid).mkdir(parents=True)
            doc=dict(platform='CEPD',extents=[0,0,10,20],texts=[],references=[])
            write_json(source/'output'/uid/'drawing.json',doc)
            for name in ('original.svg','chinese.svg'):(source/'output'/uid/name).write_text('<svg/>')
            artifacts=source/'uploads'/uid;artifacts.mkdir(parents=True)
            write_json(artifacts/'result.json',dict(manifest=job,catalog=dict(job,references=[])))
            write_json(artifacts/'verification.json',dict(success=True))
            (artifacts/'import.log').touch()
            vault.receive_upload(job)
            with contextlib.closing(vault.connect()) as db:
                row=db.execute('SELECT * FROM jobs WHERE id=?',(uid,)).fetchone()
            with patch.object(vault,'commit',side_effect=SystemExit),self.assertRaises(SystemExit):
                execute(vault,row)
            self.assertTrue(vault.view(uid).exists())
            self.assertEqual(vault.head(),'baseline')
            self.assertEqual(read_json(vault.view('baseline')/'data/manifest.json'),[])
            execute(vault,row)
            self.assertEqual(vault.head(),uid)
            with contextlib.closing(vault.connect()) as db:
                self.assertEqual(db.execute('SELECT count(*) FROM releases').fetchone()[0],1)
                self.assertEqual(db.execute('SELECT status FROM jobs WHERE id=?',(uid,)).fetchone()[0],'complete')
            self.assertEqual([r['id'] for r in read_json(vault.view(uid)/'data/manifest.json')],[uid])


class GeometryOnReferenceChange(unittest.TestCase):
    def test_preserves_centerlines_and_rechecks_new_reference_handles(self):
        from types import SimpleNamespace
        from drawing_uploads import carry_geometry_cache
        from management import write_json
        from sheet_objects import VERSION
        from drawing_marks import CACHE_DIR
        from vault import sha

        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);old=root/'previous';stage=root/'stage'
            relative=Path('output/d1/drawing.json')
            old_refs=[dict(handle='A',targets=[])]
            write_json(old/relative,dict(platform='PRP',references=old_refs))
            old_hash=sha(old/relative)
            write_json(old/'data/validators.json',{'d1/drawing.json':old_hash})
            folders=['cad-centerlines-v1',f'cad-objects-v{VERSION}',CACHE_DIR]
            for folder in folders:write_json(root/'cache'/folder/(old_hash+'.json'),[folder])
            for handle,expected in [('A',folders),('B',folders[:1])]:
                write_json(stage/relative,dict(platform='PRP',references=[dict(handle=handle,targets=['other'])]))
                carry_geometry_cache(SimpleNamespace(root=root),old,stage,{'d1'},'other')
                new_hash=sha(stage/relative)
                for folder in folders:
                    cached=root/'cache'/folder/(new_hash+'.json')
                    self.assertEqual(cached.exists(),folder in expected)
                    if cached.exists():self.assertEqual(json.loads(cached.read_bytes()),[folder])
