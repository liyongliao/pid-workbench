import unittest

import support
from valve_locations import locations


class ValveLocationsTests(unittest.TestCase):
    def test_bodies_loose_geometry_and_confirmed_label_owners(self):
        items = [dict(handle='A', entity='INSERT', block='apsv1-c'),
                 dict(handle='B', entity='CIRCLE'), dict(handle='C', entity='TEXT'),
                 dict(handle='D', entity='INSERT', block='RDISK-C')]
        labels = [dict(handle='1', role='spec', text='2"', association='源管段端点与图面位置'),
                  dict(handle='2', role='spec', text='4"'), dict(handle='3', role='state', text='LO')]
        index = dict(objects={
            'A': dict(kind='阀门', title='安全阀', tag='PSV-01', labels=labels),
            'B': dict(kind='阀门', title='球阀'), 'C': dict(kind='原图标注', title='3"'),
            'D': dict(kind='保护元件', title='爆破片')}, owners={'1':'A','2':'B','3':'A'},
            candidates={'C':[dict(handle='B')]})
        rows = locations(dict(platform='PRP', items=items), index)
        self.assertEqual([r['handle'] for r in rows], ['A','B','D'])
        self.assertEqual(rows[0]['specs'], [dict(handle='1',text='2"',basis='源管段端点与图面位置')])
        self.assertEqual(rows[0]['block'], 'apsv1-c')
        self.assertEqual(rows[1], dict(handle='B', title='球阀'))
        self.assertEqual(locations(dict(platform='CEPD', items=items), index), [])

    def test_fittings_have_independent_owner_rows_and_no_valve_spec_projection(self):
        data = dict(platform='PRP', items=[dict(handle='1', entity='INSERT', block='SPEB1-C'),
                                          dict(handle='2', entity='TEXT'),
                                          dict(handle='3', entity='INSERT', block='AGAV-C')])
        index = dict(owners={'2':'1'}, objects={
            '1': dict(kind='管件', title='眼镜盲板', labels=[dict(handle='2', role='spec', text='4"')]),
            '2': dict(kind='原图标注',title='4"'), '3': dict(kind='阀门', title='闸阀'),
            'missing': dict(kind='管件',title='法兰')})
        self.assertEqual(locations(data, index, ('管件',)), [dict(handle='1',title='眼镜盲板',block='SPEB1-C')])
        self.assertEqual([r['handle'] for r in locations(data,index)], ['3'])
        self.assertEqual(locations(dict(data,platform='CEPD'),index,('管件',)), [])
