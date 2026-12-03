import os
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

import ezdxf
from drawing_marks import cache_path, load_marks
from job_history import JobHistory
from management import LibraryChanged, Manager, read_json, write_json
from sheet_objects import VERSION, index_drawing, load_index, project_types


class ConcurrentCADReads(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base=Path(tmp.name)
        self.record=dict(id='p',platform='PRP',dxf='source.dxf')
        self.data=dict(id='p',platform='PRP',items=[])
        ezdxf.new().saveas(self.base/'source.dxf')
        write_json(self.base/'output/p/drawing.json',self.data)

    def test_parallel_drawing_and_label_build_one_object_and_one_mark_index(self):
        entered=threading.Event()
        resume=threading.Event()
        def paused(*args):
            entered.set()
            self.assertTrue(resume.wait(5))
            return index_drawing(*args)
        def drawing():
            return load_index(self.data,self.base,self.record,self.base,'digest')
        def marks():
            return load_marks(self.base,self.record,self.base,'digest')
        import drawing_marks
        with patch('sheet_objects.index_drawing',side_effect=paused) as make_objects, \
             patch('drawing_marks.drawing_marks',wraps=drawing_marks.drawing_marks) as make_marks, \
             ThreadPoolExecutor(4) as pool:
            first=pool.submit(marks)
            self.assertTrue(entered.wait(5))
            second=pool.submit(drawing)
            third=pool.submit(marks)
            resume.set()
            self.assertEqual(first.result(),third.result())
            self.assertEqual(second.result()['version'],VERSION)
        self.assertEqual(make_objects.call_count,1)
        self.assertEqual(make_marks.call_count,1)

    def test_inflight_old_legend_does_not_publish_over_new_legend(self):
        def install(kind):
            record=dict(types=[kind],typeExample=dict(drawing='p',handle='F'))
            write_json(self.base/'legends/catalog.json',{'platforms':{'PRP':{'compact':{'BE8':record}}}})
            return project_types(self.base,'PRP')
        old=install('球阀')
        entered=threading.Event()
        resume=threading.Event()
        def paused(data,document,types):
            if types==old[0]:
                entered.set()
                self.assertTrue(resume.wait(5))
            return index_drawing(data,document,types)
        with patch('sheet_objects.index_drawing',side_effect=paused),ThreadPoolExecutor(2) as pool:
            first=pool.submit(load_marks,self.base,self.record,self.base,'d',old)
            self.assertTrue(entered.wait(5))
            new=install('闸阀')
            self.assertNotEqual(old,new)
            second=pool.submit(load_marks,self.base,self.record,self.base,'d',new)
            resume.set()
            first.result()
            second.result()
        current=cache_path(self.base,'d').read_bytes()
        load_marks(self.base,self.record,self.base,'d',old)
        self.assertEqual(cache_path(self.base,'d').read_bytes(),current)
        self.assertEqual(read_json(self.base/'cache'/f'cad-objects-v{VERSION}'/'d.json')['legendKey'],new[1])

    def test_local_reload_retries_uncached_old_drawings_and_uses_only_its_library(self):
        write_json(self.base/'data/manifest.json',[self.record])
        row=dict(id='p',platform='PRP',entityCount=0,code='PRP-1',title='图',equipment=[])
        write_json(self.base/'data/catalog.json',[row])
        with patch.dict(os.environ,{'PID_DATA_ROOT':str(self.base),'PID_VAULT':str(self.base/'other')}):
            manager=Manager(recovery=False)
            old=manager.catalog_view()
            manager.reload()
            with self.assertRaises(LibraryChanged):old.search_index.marks('p')
            self.assertEqual(manager.catalog_view().search_index.marks('p'),[])
            self.assertEqual(manager.asset_root,self.base.resolve())
        self.assertTrue(cache_path(self.base,manager.drawing_digest('p')).exists())
        self.assertFalse((self.base/'other/cache').exists())

    def test_open_readers_observe_recognition_upgrade_on_same_drawings(self):
        manager=Manager(self.base,recovery=False)
        original=manager.library_version
        manager.reload()
        self.assertEqual(manager.library_version,original)
        with patch('drawing_marks.CACHE_DIR','upgraded-recognition'):
            manager.reload()
            self.assertNotEqual(manager.library_version,original)

    def test_queue_poll_only_reads_rows_from_requested_batch_after_discovery(self):
        folder=self.base/'jobs'
        for number in range(30):
            write_json(folder/(str(number)+'.json'),dict(id=str(number),createdAt=str(number).zfill(2),
                       batchId='new' if number>=28 else 'old',status='queued'))
        history=JobHistory(folder)
        self.assertEqual(len(history.rows(limit=2)),2)
        path=folder/'29.json';job=read_json(path);job['status']='complete';write_json(path,job)
        with patch('job_history.read_json',wraps=read_json) as reads:
            selected=history.rows(ascending=True,batchId='new')
        self.assertEqual([(r['id'],r['status']) for r in selected],[('28','queued'),('29','complete')])
        self.assertEqual(reads.call_count,2)
        self.assertEqual(JobHistory(folder).rows(ascending=True,batchId='new'),selected)
