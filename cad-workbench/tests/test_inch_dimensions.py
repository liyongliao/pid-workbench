import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock

import support
from drawing_marks import printed_fields
from inch_dimensions import dimension,load_dimensions
from management import write_json
from project_legends import current_specifications
from search_index import SearchIndex


class InchDimensions(unittest.TestCase):
    def test_units_and_rational_values_preserve_order_and_exactness(self):
        for text in ('0.500 英寸','1/2″','½”',".5''",'０．５０＂','1-0/2 in.'):
            self.assertEqual(dimension(text),('1"' if text.startswith('1-') else '1/2"',''))
        self.assertEqual(dimension('1½"'),('1 1/2"',''))
        self.assertEqual(dimension('11/2"'),('5 1/2"',''))
        self.assertEqual(dimension('.3000"×2.25"'),('3/10"','X2 1/4"'))
        for raw in ('0.5','1/0"',"0.5'",'0.5′','DN15','0.5 kPaG','0.5"-IA-SS-01','5\' 6"'):
            self.assertIsNone(dimension(raw),raw)

    def test_search_and_specification_book_use_the_current_printed_handles(self):
        with TemporaryDirectory() as directory:
            root=Path(directory)
            docs=[dict(id=id,platform=p,code=p+'-PR-2501',title='半英寸',entityCount=10,
                      search='05 03 12 15 100',equipment=[]) for id,p in [('p','PRP'),('c','CEPD')]]
            original=['0.50"BS2CSI','½″BS2CSI',"0.5''BS2CSI",'1.5"-IA-SS-01','3/10"QQ7ZCX',
                      '1/3"QQ7ZCX','SIZE: 0.5"X1.5"','0.5 kPaG','1/0"','1/2"BS2CSIJ']
            for sheet in docs:
                items=[dict(entity='TEXT' if i%2 else 'MTEXT',handle=str(i),texts=[v]) for i,v in enumerate(original)]
                items.append(dict(entity='INSERT',handle='A',texts=['0.5"']))
                write_json(root/'output'/sheet['id']/'drawing.json',dict(items=items))
            loader=Mock(side_effect=lambda id:load_dimensions(root,{'id':id},root,id))
            warm=Mock(side_effect=AssertionError('unit-qualified queries read the printed index'))
            index=SearchIndex(docs,marks=warm,dimensions=loader)
            def hits(q,platform='PRP'):
                ans=index.search(q,platform,'',prepare_marks=warm)
                self.assertFalse(ans['equipment'])
                return [(r['id'],m['handle'],m['text']) for r in ans['drawings'] for m in r['marks']]
            self.assertEqual({h for _,h,_ in hits('.5 英寸')},{'0','1','2','6','9'})
            self.assertEqual(hits('.5英寸'),hits('½"'))
            self.assertEqual(hits('3/10"'),[('p','4',original[4])])
            self.assertEqual(hits('.30"QQ7ZCX'),[('p','4',original[4])])
            self.assertFalse(hits('.333333 英寸'))
            self.assertEqual(hits('1/2″BS2CSI'),[('p',str(i),original[i]) for i in range(3)])
            self.assertEqual(hits('SIZE: 1/2"×1 1/2"'),[('p','6',original[6])])
            self.assertFalse(hits('SIZE: 1.5"×0.5"'))
            self.assertEqual(hits('1.500″',''),[(s['id'],'3',original[3]) for s in docs])
            self.assertEqual(loader.call_count,2)
            warm.assert_not_called()
            book=root/'book.json';book.write_text('{}')
            specs=current_specifications(docs,lambda id:printed_fields(root,{'id':id},root,''),book)
            self.assertEqual(specs['BS2CSI']['sizes'],{'1/2"':3})
            self.assertEqual(specs['QQ7ZCX']['sizes'],{'3/10"':1,'1/3"':1})
            # A newly published digest gets its own cache. Existing source files need no rescan on restart.
            (root/'output/p/drawing.json').unlink()
            self.assertIn('1/2"',load_dimensions(root,docs[0],root,'p'))
            write_json(root/'output/p/drawing.json',{'items':[dict(entity='TEXT',handle='F',texts=['0.125"'])]})
            self.assertEqual(load_dimensions(root,docs[0],root,'p2'),{'1/8"':[('','0.125"','F','TEXT')]})
