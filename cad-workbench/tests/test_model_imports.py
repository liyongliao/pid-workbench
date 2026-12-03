import gzip
import io
import json
from pathlib import Path
import struct
import tempfile
import unittest
from unittest.mock import patch
import sys

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from model_imports import convert, receive, status


def assembly(with_normals=False):
    data = struct.pack('<9f', 0,0,0, 1,0,0, 0,1,0)
    doc = dict(asset={'version':'2.0'},scene=0,scenes=[{'nodes':[0]}],
               nodes=[dict(name='模块',translation=[2,0,0],children=[1,2]),
                      dict(name='构件 A',mesh=0),dict(name='构件 B',mesh=0,translation=[0,5,0])],
               meshes=[{'primitives':[{'attributes':{'POSITION':0}}]}],
               accessors=[dict(bufferView=0,componentType=5126,count=3,type='VEC3')],
               bufferViews=[dict(buffer=0,byteLength=len(data))],buffers=[dict(byteLength=len(data))])
    if with_normals:
        doc['nodes'][0]['scale']=[2,1,1]
        doc['bufferViews'].append(dict(buffer=0,byteOffset=len(data),byteLength=36))
        doc['accessors'].append(dict(bufferView=1,componentType=5126,count=3,type='VEC3'))
        doc['meshes'][0]['primitives'][0]['attributes']['NORMAL']=1
        data+=struct.pack('<9f',*([2**-.5,2**-.5,0]*3))
        doc['buffers'][0]['byteLength']=len(data)
    header=json.dumps(doc).encode()
    header+=b' '*(-len(header)%4)
    return (struct.pack('<4sIIII',b'glTF',2,28+len(data)+len(header),len(header),0x4e4f534a)
            +header+struct.pack('<I4s',len(data),b'BIN\0')+data)


class ImportTests(unittest.TestCase):
    def test_g_presentation_normals_use_inverse_transpose_in_preview_and_detail(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            raw=assembly(with_normals=True)
            job=receive(root,io.BytesIO(raw),len(raw),'DF1-1-WHPG-20250527.glb')['id']
            convert(root,job)
            editor=root/'models'/status(root,job)['model']/'editor'
            index=json.loads((editor/'index.json').read_bytes())
            self.assertEqual(index['name'],'G 平台')
            self.assertEqual(index['sourceFile'],'DF1-1-WHPG-20250527.glb')
            keys={key for tile in index['tiles'] for key in tile['pages']}|{index['overview']}
            self.assertEqual(set(index['normalPages']),keys)
            for key in keys:
                directions=gzip.decompress((editor/(index['normalPages'][key]+'.gz')).read_bytes())
                self.assertEqual(directions,bytes([57,114,0])*6)

    def test_instances_world_transforms_and_retry(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            raw=assembly()
            job=receive(root,io.BytesIO(raw),len(raw),'新模型.glb')['id']
            convert(root,job)
            result=status(root,job)
            self.assertEqual(result['status'],'complete')
            model=root/'models'/result['model']
            index=json.loads((model/'editor/index.json').read_bytes())
            tree=json.loads(gzip.decompress((model/'editor'/(index['tree']+'.gz')).read_bytes()))
            self.assertEqual(tree[1][:3],[0,3,'模块'])
            self.assertEqual(tree[2][4],[2,0,0,3,1,0])
            self.assertEqual(tree[3][4],[2,5,0,3,6,0])
            self.assertEqual((model/'original/新模型.glb').read_bytes(),raw)
            convert(root,job)
            self.assertEqual(len(list((root/'models').iterdir())),1)

    def test_rvm_uses_reader_and_publishes_local_asset_with_source_evidence(self):
        from model_assets import search, export_glb
        import subprocess
        payload=bytearray(assembly())
        header_len=struct.unpack_from('<I',payload,12)[0]
        doc=json.loads(payload[20:20+header_len])
        doc['nodes'][0]['name']='/2"-FW-12345-A0C'
        doc['nodes'][1]['name']='VALVE 1 of BRANCH /2"-FW-12345-A0C/B1'
        header=json.dumps(doc).encode()
        header+=b' '*(-len(header)%4)
        geometry=(struct.pack('<4sIIII',b'glTF',2,len(payload)-header_len+len(header),len(header),0x4e4f534a)
                  +header+payload[20+header_len:])
        def run_reader(command, **options):
            output=Path(next(arg.split('=',1)[1] for arg in command if arg.startswith('--output-gltf=')))
            output.write_bytes(geometry)
            return subprocess.CompletedProcess(command,0)
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            with self.assertRaisesRegex(ValueError,'RVM'):
                receive(root,io.BytesIO(b'nwd!'),4,'broken.rvm')
            raw='HEAD'.encode('utf-32-be')
            job=receive(root,io.BytesIO(raw),len(raw),'plant.RVM')['id']
            with patch('model_imports.rvm_converter',return_value=None):
                convert(root,job)
            self.assertEqual(status(root,job)['status'],'waiting')
            with patch('model_imports.rvm_converter',return_value='rvmparser'),patch('model_imports.subprocess.run',side_effect=run_reader):
                convert(root,job)
            done=status(root,job)
            self.assertEqual(done['assetCounts'],{'管线':1,'阀门':1})
            dest=root/'models'/done['model']
            editor=dest/'editor'
            index=json.loads((editor/'index.json').read_bytes())
            valve=search(editor,index,{'kind':['阀门']})['rows'][0]
            self.assertEqual(valve['parameters']['管线公称尺寸（源管线号）'],'2″')
            self.assertEqual(valve['units'],'m')
            self.assertNotIn('公称通径（源名称）',valve['parameters'])
            self.assertEqual(search(editor,index,{'node':['3']})['rows'][0]['kind'],'管线')
            self.assertEqual(search(editor,index,{'offset':['50']})['rows'],[])
            binary=export_glb(editor,index,valve['node'])
            n=struct.unpack_from('<I',binary,12)[0]
            gltf=json.loads(binary[20:20+n])
            metadata=gltf['nodes'][0]['extras']
            self.assertEqual(metadata['origin'],[2.5,.5,0.])
            self.assertEqual(metadata['digest'],done['digest'])
            self.assertEqual(gltf['accessors'][0]['min'],[-.5,-.5,0])
            self.assertEqual(gltf['accessors'][0]['max'],[.5,.5,0])
            self.assertEqual((dest/'original/plant.RVM').read_bytes(),raw)
            self.assertEqual(search(editor,{},{}),{'rows':[],'total':0,'more':False})

    def test_parallel_asset_index_and_download_share_the_derived_geometry(self):
        from concurrent.futures import ThreadPoolExecutor
        import model_assets
        raw=assembly()
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            job=receive(root,io.BytesIO(raw),len(raw),'assembly.glb')['id']
            convert(root,job)
            editor=root/'models'/status(root,job)['model']/'editor'
            index=json.loads((editor/'index.json').read_bytes())
            tree=json.loads(gzip.decompress((editor/(index['tree']+'.gz')).read_bytes()))
            tree[1][2]='/WHPG-P-1000'
            import hashlib
            names=json.dumps(tree).encode()
            index['tree']=hashlib.sha256(names).hexdigest()
            (editor/(index['tree']+'.gz')).write_bytes(gzip.compress(names))
            index['sourceFile']='assembly.nwd'
            with patch.object(model_assets,'build_index',wraps=model_assets.build_index) as build:
                with ThreadPoolExecutor(6) as pool:
                    counts=list(pool.map(lambda _:model_assets.asset_counts(editor,index),range(6)))
                self.assertEqual(build.call_count,1)
                self.assertEqual(counts,[{'动力设备':1}]*6)
            revision=(index['tree'],str(root),1)
            def download(_):
                with model_assets.open_glb(editor,index,1,revision) as f:
                    return f.read()
            with patch.object(model_assets,'write_glb',wraps=model_assets.write_glb) as build:
                with ThreadPoolExecutor(6) as pool:
                    files=list(pool.map(download,range(6)))
                self.assertEqual(build.call_count,1)
            self.assertTrue(all(f==files[0] for f in files))
            n=struct.unpack_from('<I',files[0],12)[0]
            doc=json.loads(files[0][20:20+n])
            self.assertEqual(doc['nodes'][0]['extras']['sourceUnits'],'model')
            with model_assets.open_glb(editor,index,1,revision,mapped=True) as f:
                mapped=f.read()
            size=struct.unpack_from('<I',mapped,12)[0]
            annotated=json.loads(mapped[20:20+size])
            self.assertEqual(annotated['nodes'][0]['extras']['tree'],index['tree'])
            self.assertNotIn('extras',doc['meshes'][0]['primitives'][0])
            self.assertEqual(mapped[28+size:],files[0][28+n:])
            for p in annotated['meshes'][0]['primitives']:
                count=annotated['accessors'][p['indices']]['count']
                runs=p['extras']['sourceRuns']
                self.assertEqual(runs[-2],count)
                self.assertTrue(all(1<=node<=tree[1][1] for node in runs[1::2]))

    def test_vendor_package_requires_matching_nozzles_in_equipment_zone(self):
        from model_assets import asset_counts, search
        from contextlib import closing
        import sqlite3
        names=[(-1,9,'Root'),(0,6,'/EQ_UPPERDECK_TEST'),(1,4,'/(WHPG-X-1000)'),
               (2,3,'/厂家设备'),(2,4,'/WHPG-X-1000/NOZZ'),(1,6,'/(WHPG-X-1001)'),
               (5,6,'/WHPG-X-9999/NOZZ'),(0,9,'/OTHER'),(7,9,'/(WHPG-X-2000)'),
               (8,9,'/WHPG-X-2000/NOZZ')]
        with tempfile.TemporaryDirectory() as tmp:
            editor=Path(tmp)/'editor'
            editor.mkdir()
            tree=[[*entry,0,[0,0,0,1,2,3]] for entry in names]
            (editor/'tree.gz').write_bytes(gzip.compress(json.dumps(tree).encode()))
            (editor/'members.gz').write_bytes(gzip.compress(struct.pack('<II',1,3)))
            index=dict(tree='tree',members='members',tiles=[{'pages':['page']}])
            self.assertEqual(asset_counts(editor,index),{'设备':1})
            db_path=editor.parent/'asset-index.sqlite'
            with closing(sqlite3.connect(db_path)) as db, db:
                stamp=db.execute('SELECT stamp FROM version').fetchone()
                db.execute('ALTER TABLE version RENAME TO old_revision')
                db.execute('CREATE TABLE version(stamp TEXT)')
                db.execute('INSERT INTO version VALUES(?)',stamp)
                db.execute('DROP TABLE old_revision')
                db.execute('DELETE FROM assets')
            self.assertEqual(asset_counts(editor,index),{'设备':1})
            with closing(sqlite3.connect(db_path)) as db:
                self.assertEqual(db.execute('SELECT stamp FROM version').fetchone(),stamp)
            self.assertEqual(search(editor,index,{'node':['3']})['rows'][0]['tag'],'WHPG-X-1000')
            self.assertEqual(search(editor,index,{'node':['6']})['rows'],[])
            self.assertEqual(search(editor,index,{'node':['9']})['rows'],[])

    def test_waiting_nwd_and_incomplete_upload(self):
        with tempfile.TemporaryDirectory() as tmp, patch('model_imports.converter',return_value=None):
            root=Path(tmp)
            data=b'#LcUStream-V1.1'
            job=receive(root,io.BytesIO(data),len(data),'新模型.nwd')['id']
            convert(root,job)
            self.assertEqual(status(root,job)['status'],'waiting')
            with self.assertRaises(ValueError):
                receive(root,io.BytesIO(data),len(data)+3,'断开.nwd')
            self.assertEqual(len(list((root/'model-imports/queue').iterdir())),1)
