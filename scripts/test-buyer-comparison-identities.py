"""Focused regression checks for door spelling, tower identity and parking evidence."""
import runpy
import unittest
from pathlib import Path


BUILDER = runpy.run_path(str(Path(__file__).with_name('build-buyer-comparisons.py')))


class IdentityTests(unittest.TestCase):
    def test_masked_addresses_are_never_grouped(self):
        parse = BUILDER['parsed']
        for mask in ('□','■','�','●','Ｘ','＊','?'):
            with self.subTest(mask=mask):
                self.assertFalse(parse('臺南市永康區'+mask+'行里正南五街289巷90號','永康區'))

    def test_number_spellings_require_a_unique_city_record(self):
        parse, key = BUILDER['parsed'], BUILDER['numeral_key']
        lookup = BUILDER['lookup_door']
        for a,b in (('府前2街70號','府前二街70號'),('北園街8巷12號','北園街八巷12號')):
            first, second = '北區'+a, '北區'+b
            self.assertEqual(key(first),key(second))
            choices = parse(first,'北區')
            self.assertEqual(lookup(choices,{}, {}, {}), first)
            self.assertEqual(lookup(choices,{second:{'甲里'}},{key(first):{second}},{}), second)
            self.assertEqual(lookup(choices,{first:{'乙里'},second:{'甲里'}},{key(first):{first,second}},{}),first)

    def test_distinct_tower_or_civic_subnumber_is_not_a_matching_unit_suffix(self):
        parse = BUILDER['parsed']
        self.assertFalse(parse('安平區建平七街560號A棟十五樓之十','安平區'))
        sub = parse('安平區建平七街560號之10十五樓','安平區')
        unit = parse('安平區建平七街560號十五樓之10','安平區')
        self.assertNotEqual(sub[0][0],unit[0][0])
        self.assertEqual(unit[0][1],'安平區建平七街560號15樓之10')

    def test_one_parking_field_does_not_imply_both_are_known(self):
        classify = BUILDER['parking_evidence']
        base = {'交易筆棟數':'土地1建物1車位1','車位類別':'坡道平面','交易標的':'房地(土地+建物)+車位',
                '總價元':'8000000','建物移轉總面積平方公尺':'100'}
        for price,area,mode in [('1000000','20','separate'),('1000000','0','priceOnly'),
                                ('0','20','areaOnly'),('0','0','unknown')]:
            row = dict(base, 車位總價元=price, 車位移轉總面積平方公尺=area)
            self.assertEqual(classify(row),(1,'坡道平面',mode))


if __name__ == '__main__':
    unittest.main()
