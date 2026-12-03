import gzip
import hashlib
import json
import unittest

from support import Service


class CatalogTransportTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        def prepare(root):
            folder = root / 'data'
            folder.mkdir()
            equipment = [dict(tag=f'P-{i}', handle=f'{i:X}', name='Pump on test drawing') for i in range(65)]
            sheet = dict(id='sample', code='TEST-001', title='Pump', platform='TEST', entityCount=65,
                         equipment=equipment)
            (folder / 'catalog.json').write_text(json.dumps([sheet]), encoding='utf-8')
            (folder / 'manifest.json').write_text(json.dumps([{'id': 'sample'}]), encoding='utf-8')

        cls.service = Service(prepare=prepare)
        cls.addClassCleanup(cls.service.close)
        cls.service.setup()
        cls.cookie = cls.service.login('viewer')

    def get(self, path, encoding):
        return self.service.request(path, cookie=self.cookie, headers={'Accept-Encoding': encoding})

    def test_no_store_catalog_queries_negotiate_without_a_validator(self):
        for path in ('/api/search?q=Pump&platform=TEST', '/api/equipment?platform=TEST'):
            with self.subTest(path=path):
                status, body, headers = self.get(path, 'identity')
                self.assertEqual(status, 200)
                self.assertEqual(len(body['equipment']), 65)
                self.assertGreater(int(headers['Content-Length']), 1024)
                self.assertEqual(headers['Cache-Control'], 'no-store')
                self.assertIsNone(headers['ETag'])
                self.assertEqual(headers['Vary'], 'Accept-Encoding')
                for encoding in ('GZip', 'x-gzip', '*', 'br;q=1, gzip;q=0.7, identity;q=0.3', '*;q=0, GZIP;Q=1'):
                    status, compressed, result = self.get(path, encoding)
                    self.assertEqual((status, result['Content-Encoding']), (200, 'gzip'), encoding)
                    self.assertEqual(json.loads(gzip.decompress(compressed)), body)
                    self.assertEqual(result['Content-Length'], str(len(compressed)))
                    self.assertEqual((result['Cache-Control'], result['Vary']), ('no-store', 'Accept-Encoding'))
                for encoding in ('', 'br', '*;q=1, gzip;q=0', 'gzip;Q = 0', 'gzip;q=invalid',
                                 'gzip;q=0.3, identity;q=0.7'):
                    status, identity, result = self.get(path, encoding)
                    self.assertEqual((status, identity, result['Content-Encoding']), (200, body, None), encoding)
                status, empty, result = self.get(path, 'br, *;q=0')
                self.assertEqual((status, empty, result['Cache-Control']), (406, b'', 'no-store'))

    def test_small_responses_permissions_and_private_validators(self):
        path = '/api/equipment?platform=unconfigured'
        status, body, headers = self.get(path, 'gzip')
        self.assertEqual((status, body, headers['Content-Encoding']), (200, {'equipment': [], 'total': 0}, None))
        status, packed, _ = self.get(path, 'identity;q=0, gzip')
        self.assertEqual((status, json.loads(gzip.decompress(packed))), (200, body))
        self.assertEqual(self.service.request(path, headers={'Accept-Encoding': '*;q=0'})[0], 401)
        path = '/api/catalog'
        status, packed, headers = self.get(path, 'gzip')
        self.assertEqual((status, headers['Content-Encoding']), (200, 'gzip'))
        self.assertEqual(len(json.loads(gzip.decompress(packed))), 1)
        self.assertEqual(headers['Vary'], 'Cookie, Accept-Encoding')
        request = {'Accept-Encoding': 'identity', 'If-None-Match': headers['ETag']}
        status, body, headers = self.service.request(path, cookie=self.cookie, headers=request)
        self.assertEqual((status, body, headers['Vary']), (304, b'', 'Cookie, Accept-Encoding'))

    def test_managed_precompressed_model_stream_is_transmitted_verbatim(self):
        from test_managed import Services
        managed = Services()
        self.addCleanup(managed.close)
        cookie = managed.setup()
        folder = managed.vault.root / 'models' / 'sample' / 'editor'
        folder.mkdir(parents=True)
        raw = bytes(range(256)) * 30
        key = hashlib.sha256(raw).hexdigest()
        packed = gzip.compress(raw, mtime=0)
        (folder / (key + '.gz')).write_bytes(packed)
        (folder / 'index.json').write_text(json.dumps({'digest': 'test'}), encoding='utf-8')
        path = '/api/nwd/asset?model=sample&id=' + key
        for offer, expected, encoding in [('gzip', packed, 'gzip'), ('gzip;q=0', raw, None)]:
            status, body, headers = managed.request(path, cookie=cookie, headers={'Accept-Encoding': offer})
            self.assertEqual((status, body, headers['Content-Encoding']), (200, expected, encoding))

    def test_versioned_drawing_representations_follow_the_requested_source_revision(self):
        from test_managed import Services
        managed = Services()
        self.addCleanup(managed.close)
        cookie = managed.setup()
        variants = []
        for generation in ('first', 'second'):
            raw = ('<svg>' + generation * 600 + '</svg>').encode()
            digest = hashlib.sha256(raw).hexdigest()
            folder = managed.vault.view(generation) / 'output' / 'sheet'
            folder.mkdir(parents=True)
            (folder / 'original.svg').write_bytes(raw)
            with managed.vault.transaction() as db:
                db.execute('INSERT INTO assets VALUES(?,?,?,?)', ('sheet', 'original.svg', digest, generation))
            variants.append(('/output/sheet/original.svg?asset=' + digest, raw))
        for url, raw in [*variants, variants[0]]:
            status, packed, headers = managed.request(url, cookie=cookie, headers={'Accept-Encoding': 'gzip'})
            self.assertEqual((status, gzip.decompress(packed)), (200, raw))
            self.assertEqual(headers['Vary'], 'Cookie, Accept-Encoding')
            status, body, _ = managed.request(url, cookie=cookie, headers={'If-None-Match': headers['ETag']})
            self.assertEqual((status, body), (304, b''))
            self.assertEqual(managed.request(url, cookie=cookie, headers={'Accept-Encoding': 'identity'})[:2], (200, raw))
            self.assertEqual(managed.request(url, cookie=cookie, headers={'Accept-Encoding': '*;q=0'})[0], 406)
            self.assertEqual(managed.request(url, headers={'If-None-Match': headers['ETag']})[0], 401)
