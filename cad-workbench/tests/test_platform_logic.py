import tempfile
import unittest
from pathlib import Path
from support import BASE
import platform_logic as logic


class PlatformMatrices(unittest.TestCase):
    def matrix(self, platform, system):
        rows = [
            ['输入', 'I001', '', 'PT-001', '输入'],
            ['输出', '', 'O001', 'V-001', '输出'],
            ['关系', 'I001', 'O001', '', '执行动作'],
        ]
        return logic.csv_bytes([[platform,system,'样本','A',*row,'','','','页1','●' if i==2 else '','']
                                for i,row in enumerate(rows)])

    def test_round_trip_isolation_and_version_check(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            for p,s in [('A','ESD'), ('B','ESD'), ('A','F&G')]:
                logic.publish(root,p,s,self.matrix(p,s),'')
            doc=logic.document(root,root,['A'])
            self.assertEqual(len(doc['causes']),2)
            self.assertEqual(len({r['id'] for r in doc['effects']}),2)
            self.assertEqual({r['platform'] for r in doc['causes']},{'A'})
            original=logic.table_path(root,'A','ESD').read_bytes()
            for invalid in (original.replace(b'I001,O001',b'I999,O001'), self.matrix('B','ESD')):
                with self.assertRaises(ValueError):
                    logic.publish(root,'A','ESD',invalid,logic.revision(logic.table_path(root,'A','ESD')))
            with self.assertRaises(ValueError):
                logic.publish(root,'A','ESD',original,'')
            self.assertEqual(logic.table_path(root,'A','ESD').read_bytes(),original)

    def test_template_is_not_a_publishable_matrix(self):
        with self.assertRaisesRegex(ValueError,'第 2 行'):
            logic.read_csv(logic.template('P','ESD'),'P','ESD')

    def test_excel_matrix_validates_cells_and_archives_only_on_publish(self):
        from io import BytesIO
        from openpyxl import load_workbook
        import logic_workbook

        template = logic_workbook.download('A','ESD',self.matrix('A','ESD'))
        book = load_workbook(BytesIO(template))
        sheet = book[logic_workbook.MATRIX]
        self.assertEqual((sheet['B11'].value,sheet['H5'].value,sheet['H11'].value),('PT-001','V-001','●'))
        self.assertEqual(sheet.freeze_panes,'H11')
        def encoded():
            raw = BytesIO()
            book.save(raw)
            return raw.getvalue()
        sheet['H11'] = '未知符号'
        with self.assertRaisesRegex(ValueError,'因果矩阵!H11'):
            logic_workbook.upload(encoded(),'A','ESD')
        sheet['H11'] = '●'
        xlsx = encoded()
        with self.assertRaisesRegex(ValueError,'文件属于 A / ESD'):
            logic_workbook.upload(xlsx,'A','F&G')
        name,raw = logic_workbook.upload(xlsx,'A','ESD')
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            archive = root/'site/logic-sources/A'/name
            path = logic.table_path(root,'A','ESD')
            opts = dict(workbook=(name,xlsx))
            self.assertEqual(logic.publish(root,'A','ESD',raw,'',validate=True,**opts)['actions'],1)
            self.assertFalse(path.exists())
            self.assertFalse(archive.exists())
            logic.publish(root,'A','ESD',raw,'',**opts)
            self.assertEqual(archive.read_bytes(),xlsx)
            doc = logic.read_csv(path.read_bytes(),'A','ESD')
            self.assertEqual((doc['causes'][0]['source'],doc['actions'][0]['cell']),(name,'因果矩阵!H11'))
        book.close()
