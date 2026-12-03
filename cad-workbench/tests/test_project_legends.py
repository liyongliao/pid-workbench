import json
import os
import unittest

from support import Service
from test_managed import Services


class ProjectLegends(unittest.TestCase):
    def test_specification_counts_follow_current_text_and_recheck_the_original_example(self):
        from pathlib import Path
        from tempfile import TemporaryDirectory
        from project_legends import current_specifications
        with TemporaryDirectory() as tmp:
            catalog=Path(tmp)/'catalog.json'
            sample=dict(drawing='first',code='PRP-PR-1',handle='B',label='3/4"BS2CSI')
            catalog.write_text(json.dumps({'platforms':{'PRP':{'compact':{'BS2CSI':{'typeExample':sample}}}}}))
            sheets=[dict(id='first',platform='PRP',code='PRP-PR-1'),dict(id='other',platform='CEPD',code='CEPD-PR-1')]
            words={'3/4"bs2csi':[('A','3/4"BS2CSI','TEXT'),('B','3/4"BS2CSI','MTEXT')],
                   '2"qq7zcx':[('C','2"QQ7ZCX','TEXT')], '8"-NG-2501-A5AZ':[('X','8"-NG-2501-A5AZ','TEXT')]}
            def counts():return current_specifications(sheets,lambda id:words,catalog)
            self.assertEqual(counts(),{'BS2CSI':{'count':2,'sizes':{'3/4"':2},'hasExample':True},
                                       'QQ7ZCX':{'count':1,'sizes':{'2"':1}}})
            words['3/4"bs2csi'].pop()
            del words['2"qq7zcx']
            self.assertEqual(counts(),{'BS2CSI':{'count':1,'sizes':{'3/4"':1}}})

    def test_same_size_replacement_with_preserved_mtime_refreshes_legend_and_valve_types(self):
        from sheet_objects import project_types
        service = Service()
        self.addCleanup(service.close)
        cookie = service.setup()
        directory = service.root / 'legends'
        directory.mkdir(exist_ok=True)
        catalog = directory / 'catalog.json'
        def contents(kind):
            row = dict(types=[kind], typeExample=dict(drawing='sample', handle='F'))
            return json.dumps({'platforms': {'PRP': {'compact': {'A': row}}}}, ensure_ascii=False)
        def revision():
            status, body, _ = service.request('/api/library-version', cookie=cookie)
            self.assertEqual(status, 200)
            return body['capabilities']['legendRevision']
        catalog.write_text(contents('球阀'), encoding='utf-8')
        first_revision = revision()
        first_etag = service.request('/project-legends/catalog.json', cookie=cookie)[2]['ETag']
        self.assertEqual(project_types(service.root, 'PRP')[0], {'A': '球阀'})
        stamp = catalog.stat()
        replacement = directory / 'replacement.json'
        replacement.write_text(contents('闸阀'), encoding='utf-8')
        os.utime(replacement, ns=(stamp.st_atime_ns, stamp.st_mtime_ns))
        replacement.replace(catalog)
        self.assertNotEqual(first_revision, revision())
        status, body, _ = service.request('/project-legends/catalog.json', cookie=cookie,
                                          headers={'If-None-Match': first_etag})
        self.assertEqual((status, body), (200, json.loads(contents('闸阀'))))
        self.assertEqual(project_types(service.root, 'PRP')[0], {'A': '闸阀'})

    def test_original_page_ranges_and_revision_on_both_services(self):
        data = b'%PDF-1.7\n' + bytes(range(256)) * 30
        for service_type in (Service, Services):
            with self.subTest(service=service_type.__name__):
                service = service_type()
                self.addCleanup(service.close)
                root = service.vault.root if isinstance(service, Services) else service.root
                directory = root / 'legends'
                directory.mkdir(exist_ok=True)
                file = directory / 'prp.pdf'
                file.write_bytes(data)
                cookie = service.setup()
                def get(**headers):
                    return service.request('/project-legends/prp.pdf', cookie=cookie, headers=headers)
                status, body, headers = get(Range='bytes=0-4095', **{'Accept-Encoding': 'gzip'})
                self.assertEqual((status, body), (206, data[:4096]))
                self.assertEqual(headers['Content-Range'], f'bytes 0-4095/{len(data)}')
                self.assertIsNone(headers.get('Content-Encoding'))
                etag = headers['ETag']
                self.assertEqual(get(Range='bytes=-20', **{'If-Range': etag})[:2], (206, data[-20:]))
                self.assertEqual(get(Range='bytes=200-')[:2], (206, data[200:]))
                self.assertEqual(get(Range=f'bytes={len(data)}-')[0], 416)
                self.assertEqual(get(**{'If-None-Match': 'W/' + etag})[0], 304)
                file.write_bytes(data + b'%%EOF')
                self.assertEqual(get(Range='bytes=0-2', **{'If-Range': etag})[:2], (200, data + b'%%EOF'))
                self.assertEqual(get(Range='bytes=0-1,5-6')[0], 200)
