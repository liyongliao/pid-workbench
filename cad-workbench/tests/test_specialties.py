import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import support
from disciplines import apply
from search_index import SearchIndex
from management import Manager
from workspace import initialize
import references

class SpecialtyTests(unittest.TestCase):
    def test_search_prefers_the_printed_stage_when_a_short_code_is_shared(self):
        base=dict(title='入口过滤器',platform='PRP',team='工艺',entityCount=1,equipment=[],search='DD-DWG-PRP-PR-2501')
        md=dict(base,id='m',code='MD(DD)-DWG-PRP-PR-2501',source='source/MD(DD)-DWG-PRP-PR-2501 REV10.dwg')
        dd=dict(base,id='d',code='PRP-PR-2501',source=r'旧版MD(DD)-DWG-PRP-PR-1010\DD-DWG-PRP-PR-2501 REV10.dwg')
        search=SearchIndex([md,dd])
        for term,expected in [('DD-DWG-PRP-PR-2501','d'),('MD(DD)-DWG-PRP-PR-2501','m')]:
            rows=search.search(term,'PRP','')['drawings']
            self.assertEqual(rows[0]['id'],expected)
            self.assertGreater(rows[0]['score'],rows[1]['score'])
        rows=search.search('PRP-PR-2501','PRP','')['drawings']
        self.assertEqual(rows[0]['score'],rows[1]['score'])

    def test_equipment_pages_include_every_result_after_the_search_preview(self):
        tags=[dict(handle=str(i),tag=f'V-{i:03}',name='隔离阀') for i in range(131)]
        a=dict(id='a',code='A-10',title='阀组',platform='A',team='仪表',entityCount=131,equipment=tags)
        b=dict(a,id='b',team='机械',platform='B',equipment=tags[:2])
        index=SearchIndex([a,b])
        result=index.search('隔离阀','A','')
        self.assertEqual((len(result['equipment']),result['equipmentTotal']),(100,131))
        full=index.equipment_page('隔离阀','A','',0,75)['equipment']+index.equipment_page('隔离阀','A','',75,75)['equipment']
        self.assertEqual(result['equipment'],full[:100])
        self.assertEqual([row['handle'] for row in full],[row['handle'] for row in tags])
        self.assertEqual(index.equipment_page('','','机械',0,75)['total'],2)
        self.assertEqual(index.inventory('','')[1],[dict(platform='A',drawings=1,equipment=131),dict(platform='B',drawings=1,equipment=2)])

    def test_duplicate_codes_and_tags_require_choice(self):
        with tempfile.TemporaryDirectory() as tmp:
            base=initialize(Path(tmp)/"library")
            records=[];catalog=[]
            for drawing,code,team in (("d1","EL-77","电气"),("d2","EL-77","动力"),("d3","M-45","机械")):
                record=dict(id=drawing,code=code,team=team,platform="A",source=f"{drawing}.dwg")
                records.append(record)
                data=dict(record,extents=[0,0,100,100],items=[],texts=[dict(handle="F",text="EL-77",zh="EL-77",xy=[5,50])])
                out=base/"output"/drawing;out.mkdir();(out/"drawing.json").write_text(json.dumps(data))
                catalog.append(dict(record,title=team+"示例",references=[],entityCount=1,equipment=[dict(tag="EQ-5",name="设备",handle="F")]))
            for name,rows in (("manifest",records),("catalog",catalog)):
                (base/"data"/(name+".json")).write_text(json.dumps(rows))
            with patch.object(references,"BASE",base):references.rebuild()
            manager=Manager(base)
            ref=manager.catmap["d3"]["references"][0]
            self.assertEqual(set(ref["targets"]),{"d1","d2"});self.assertIsNone(ref["preferredTarget"])
            self.assertEqual(manager.search_index.search("EQ-5","A","电气")["equipment"][0]["drawingId"],"d1")

    def test_unverified_specialty_uses_only_configured_fields(self):
        with tempfile.TemporaryDirectory() as tmp,patch.dict(os.environ,PID_VAULT=tmp):
            item={"tag":"PROCESS-1","entity":"INSERT","block":"Terminal","name":"","handle":"A","xy":[0,0],"attributes":[dict(key="TERM",value="X1",label="TERM")]}
            drawing={"items":[item]}
            apply({"team":"电气"},drawing);self.assertEqual(drawing["equipment"],[])
            (Path(tmp)/"profiles.json").write_text(json.dumps({"电气":{"tagFields":["TERM"],"attributeLabels":{"TERM":"端子号"}}}))
            apply({"team":"电气"},drawing)
            self.assertEqual(drawing["equipment"][0]["tag"],"X1")
            self.assertEqual(item["attributes"][0]["label"],"端子号")
