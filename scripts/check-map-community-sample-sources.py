"""Cross-check every community transaction against its hash-pinned official CSV.

python scripts/check-map-community-sample-sources.py --raw <CSV directory> [--raw <second directory>] [--report <JSON>]
The catalog lists the original file names, dates, download URLs and SHA-256 hashes.
"""
import argparse
import csv
import hashlib
import io
import json
import math
from collections import Counter, defaultdict
from pathlib import Path
import re
import unicodedata


def load(path):
    return json.loads(path.read_bytes())


# Independent QA expectations drawn from disclosed notes. Controls are specific
# official records so that unrelated qualification failures are not overridden.
controls = {
    ('102S2', 7042): ('親屬間買賣', False),
    ('104S2', 5384): ('二親等間關係之交易', False),
    ('103S3', 231): ('二親等買賣', False),
    ('107S3', 4597): ('二親等買賣', False),
    ('109S1', 787): ('二等親間之交昜', False),
    ('106S4', 6458): ('姑侄關係買賣', False),
    ('104S4', 2083): ('兒子移轉母親', False),
    ('103S3', 3572): ('姊弟間關係之交易', False),
    ('108S4', 600): ('價格折讓', False),
    ('112S3', 1347): ('地上權無所有權', False),
    ('105S3', 2226): ('賣方急於變現', False),
    ('101S4', 1023): ('', False),  # The official target, not the note, says 建物.
    ('107S1', 3274): ('單獨車位交易', False),
    ('113S2', 5857): ('車位價格無法拆分', False),
    ('113S3', 2342): ('車位價格:180萬元', False),
    ('102S2', 5326): ('眷村改建配售', False),
    ('108S2',6148): ('車位3個',False),
    ('113S3',4144): ('法定空地停車位一位',False),
    ('113S4',5146): ('法定空地車位一個',False),
    ('102S2',3495): ('其中一筆為車位使用',False),
    ('112S4',2083): ('分管停車位編號',False),
    ('112S2',2846): ('協議分配車位一位',False),
    ('106S2',1871): ('法定停車空間平面車位',False),
    ('106S2',1730): ('法定停車空間平面車位',False),
    ('108S2', 2167): ('有電梯', True),
    ('104S2', 5402): ('權利人有兩位', True),
    ('105S1', 4995): ('權利人共2人', True),
    ('107S2', 847): ('車位總價中無法拆分個別車位價格', True),
    ('113S2', 5186): ('土地售價：256萬5000元；建物售價：598萬5000元', True),
}
controls = {(f'moi-season-{q}.csv', n): expected for (q, n), expected in controls.items()}
controls.update({
    ('moi-season-114S4.csv',246):('180萬元',False),
    ('moi-season-115S2.csv',1721):('120萬元',False),
    ('moi-season-115S3.csv',342):('車位價格',False),
})
# These controls migrate from the current/ten-day exports to a new row in
# the quarterly file. Check the unchanged official serial and the note.
serial_controls = {
    'RPUNMLPJIILGFHD58DA': ('車位價格', False),
    'RPUNMLMJJILGFHD38DA': ('車位價格:120萬元', False),
}
negative_meanings = {
    # These transactions may have other legitimate reasons for price review.
    # Their notes do not establish any of the following claims.
    ('102S2',6175): ('是否漏水',r'漏水.{0,8}折讓'),
    ('105S1',4995): ('權利人共2人',r'親屬|特殊關係'),
    ('107S2',847): ('個別車位價格',r'車位價.{0,8}(缺|無法拆分)'),
    ('108S2',6652): ('實品屋',r'親屬|特殊關係'),
    ('109S3',1626): ('含裝潢費',r'親屬|特殊關係|漏水'),
    ('110S3',1901): ('附贈家電',r'親屬|特殊關係|申報贈與'),
    ('110S4',3388): ('承租停車位',r'基地租用|基地權利不同'),
    ('113S4',3256): ('使用權車位',r'基地租用|基地權利不同'),
    ('114S4',6290): ('變更第三人直系親屬',r'特殊關係|特殊交易註記：親友'),
}
negative_meanings={(f'moi-season-{q}.csv',n):v for (q,n),v in negative_meanings.items()}


def notes_assert_car_price(note):
    normalized = unicodedata.normalize('NFKC',note)
    for sentence in re.split(r'[。；;]',normalized):
        if re.search(r'如(?:果)?|假[使設]|倘|若|並非|並無|不含|未含|不包括|沒有|無車位|未購', sentence):
            continue
        prices=re.findall(r'車位價格\s*:\s*([\d,.]+)\s*萬',sentence)
        if any(float(price.replace(',',''))>0 for price in prices):
            return True
    return False


# Independently reviewed affirmative clauses from the source CSVs, including
# the stock disclosure and the observed typo 交昜. An unrecognized sentence
# does not establish an eligibility expectation in this audit.
CHECKBOX = re.compile(r'親友、員工(?:、共有人)?或其他特殊關係間之交易')
REVIEWED_RELATION = re.compile(
    r'(?:' + CHECKBOX.pattern + r'|親友、?特殊關係間之交易|'
    r'[123一二三](?:親等|等親)(?:間關係之|間親屬之|間實際|間特殊|間的|間之|間)?(?:交易|移轉|買賣|交昜)|'
    r'(?:直系)?親屬間?(?:買賣(?:移轉)?|轉讓)|親友(?:關係)?(?:間之|間)?(?:買賣|交易)|'
    r'(?:兄弟|姊妹|姊弟)(?:間關係之|間)(?:買賣|交易)|姑[侄姪]關係買賣|'
    r'兒子移轉母親|母女關係[’\']有申報贈與稅|'
    r'(?:共有人|員工|關係人)間(?:之)?(?:買賣|交易))'
)
ASSERTION_PREFIX = re.compile(r'^(?:但|惟|另有|另|經查|實際|確定|確實|本案|本件|本買賣案件|原因:|係屬|屬|係|為)+')
RETRACTION = re.compile(r'誤勾|錯勾|勾選錯誤|誤植|'
                        r'(?:不涉及|未涉及|非屬|不具|無|非)(?:任何)?'
                        r'(?:親屬|親友|特殊關係|關係人|共有人|員工|[一二三四\d]+(?:親等|等親))|'
                        r'(?:親等|等親)以外|(?:是否|尚待|無法)確認')

# Some MOI notes concatenate the affirmative checkbox after the price, parking
# description or other free text without punctuation. These endings were read
# in the original rows. Do not split arbitrary prose or hypothetical checkboxes.
CHECKBOX_PREFIX_END = re.compile(
    r'(?:^1\.|\d+(?:萬?元(?:整|正|!)?|萬|%|號|日|人)|車位編號:\d+|'
    r'買賣|間之交易|視同贈與|已申報贈與稅|共有人取得|各項費用|與賣方無關|權狀|'
    r'無法拆分|買方負擔|買方繳納|賣清|增值稅|土地價款|萬元價金|車位未計價|'
    r'一車使用|之家(?:所有|土地)?|租賃使用|土地承租權|市場攤位|公共設施|'
    r'有地下室|有電梯|(?:朋友|姊妹|姊弟|母女|母子)關係|表外甥|固定車位|'
    r'定期抽籤|承受所有貸款|分管同意書約定|總價合併|協力廠商|為租客|協議未果)$'
)
CHECKBOX_CAVEAT = re.compile(r'誤|錯|更正|否認|假設|如果|倘|若|是否|待查|待核|疑似|範例|選項|'
                             r'不涉及|未涉及|不(?:是|屬|具)|無親屬|非親屬')
REVIEWED_COMPOSITE_CLAUSES = {
    '本案於113年2月6日親屬間轉讓', '親友間買賣陽台外推', '親友間買賣二等親',
    '親友間買賣:與大姑關係', '二等親買賣案件', '二親等間買賣其中柒拾萬元正國稅局申報無償免除債務',
    '此買賣為二親等買賣當中買賣價金105萬為未支付價金向國稅區申報贈與',
}


def reviewed_assertion(clause):
    if clause in REVIEWED_COMPOSITE_CLAUSES:
        return clause
    affirmative = ASSERTION_PREFIX.sub('', clause)
    if REVIEWED_RELATION.fullmatch(affirmative):
        return affirmative
    checkbox = CHECKBOX.search(clause)
    if checkbox:
        prefix, suffix = clause[:checkbox.start()], clause[checkbox.end():]
        if ((not prefix or CHECKBOX_PREFIX_END.search(prefix)) and not CHECKBOX_CAVEAT.search(prefix)
                and (not suffix or REVIEWED_RELATION.fullmatch(suffix))):
            return checkbox[0]
    return ''


def reviewed_party(clause):
    if '親友、員工' in clause:
        return '原檔關係類勾選'
    for party in ('共有人', '員工', '關係人'):
        if party in clause:
            return party
    return '親屬' if re.search(r'親|兄弟|姊[妹弟]|姑[侄姪]|母[女親]', clause) else ''


def has_reviewed_relationship(note):
    # Only a complete affirmative clause counts. A correction can follow the
    # checkbox text; after a retraction require a separate affirmative clause.
    confirmed = set()
    last_party = ''
    for clause in re.split(r'[。;,\n]', note):
        if RETRACTION.search(clause):
            confirmed.discard(reviewed_party(clause) or last_party)
            confirmed.discard('原檔關係類勾選')
        affirmative = reviewed_assertion(clause)
        if affirmative:
            last_party = reviewed_party(affirmative)
            confirmed.add(last_party)
    return bool(confirmed)


def independent_exclusions(note):
    normalized = re.sub(r'\s+', '', unicodedata.normalize('NFKC', note))
    categories = []
    if has_reviewed_relationship(normalized):
        categories.append('親屬或關係交易')
    if re.search(r'急售|急於變現', normalized):
        categories.append('急售或變現')
    if re.search(r'滲漏水.*價格折讓', normalized):
        categories.append('漏水折讓')
    if re.search(r'地上權房屋|地上權無所有權|僅移轉租賃權|(?:土地|基地|地號)[^。；;]{0,32}(?:承租|租賃使用)|承租(?:之二筆|仁愛之家之?)土地', normalized):
        categories.append('基地權利或租用')
    if '單獨車位交易' in normalized:
        categories.append('單獨車位交易')
    if '車位價格無法拆分' in normalized or '車位價格不可拆分' in normalized:
        categories.append('車位整筆價格無法拆分')
    if '眷村改建配售' in normalized or '受民情風俗因素影響' in normalized:
        categories.append('配售或明載特殊交易條件')
    return categories


def check_relationship_controls():
    label = '親屬或關係交易'
    for note in (
        '本案不涉及親屬間買賣。', '原申報項目誤勾親屬間買賣，實際無親屬關係。',
        '非二親等以內關係人間交易。', '二親等以外買賣', '若為親屬間買賣，應據實登錄。',
        '親屬間買賣；該項誤勾，實際無親屬關係。', '是否親屬間買賣仍待確認。',
        '親屬間買賣。更正：經查本案不涉及親屬間買賣。',
        '原權利人114.5.9變更第三人直系親屬預售屋、或土地及建物分件登記案件；',
        '範例：建物價格270萬元親友、員工、共有人或其他特殊關係間之交易；',
    ):
        assert label not in independent_exclusions(note), note
    for note in (
        '二等親間實際買賣，有支付價款', '本買賣案件係屬三親等間特殊交易，其交易價格可能異於市場正常交易價格。',
        '親友、員工、共有人或其他特殊關係間之交易；', '親屬間買賣誤勾，實際為共有人間交易。',
        '非關係人間交易；另有二親等間買賣。', '共有人間交易，非親屬間買賣。',
        '共有人間交易；原申報誤勾親屬間買賣，實際無親屬關係。',
        '有電梯親友、員工或其他特殊關係間之交易。', '二等親買賣案件',
    ):
        assert label in independent_exclusions(note), note
    assert independent_exclusions('本案不涉及親屬間買賣，賣方急於變現。') == ['急售或變現']


def check(root, raw_dirs):
    manifest = load(root/'data-manifest.json')
    catalog = load(root/manifest['summary']['json'])
    source_index = {s['file']: s for s in catalog['meta']['sources'] if s.get('file')}
    by_file = defaultdict(lambda: defaultdict(list))
    hashes, verified_controls, semantic_controls, counts, issues = {}, [], [], Counter(), []
    special_counts = Counter()
    for entry in manifest['districts'].values():
        for community, rows in load(root/entry['json']).items():
            for tx in rows:
                file, rec = tx['sourceRow'].replace('\\', '/').rsplit('/', 1)[-1].rsplit(':', 1)
                by_file[file][int(rec)].append((community, tx))
    for name, requested in sorted(by_file.items()):
        path = next((d/name for d in raw_dirs if (d/name).is_file()), None)
        if path is None:
            raise FileNotFoundError(f'{name} (see catalog.meta.sources for official URL and hash)')
        data = path.read_bytes()
        hashes[name] = hashlib.sha256(data).hexdigest()
        if hashes[name] != source_index[name]['sha256']:
            raise ValueError(f'Official source snapshot mismatch: {name}')
        found = set()
        for n, raw in enumerate(csv.DictReader(io.StringIO(data.decode('utf-8-sig'), newline='')), 2):
            if n not in requested:
                continue
            found.add(n)
            note = ((raw.get('特殊交易備註') or '').strip()+' '+(raw.get('備註') or '').strip()).strip()
            classes = independent_exclusions(note)
            target = unicodedata.normalize('NFKC',raw['交易標的']).replace(' ','')
            parts = re.fullmatch(r'土地(\d+)建物(\d+)車位(\d+)',raw['交易筆棟數'].strip())
            parking_area = raw.get('車位移轉總面積平方公尺',raw.get('車位移轉總面積(平方公尺)', ''))
            car_area = float(parking_area or 0)
            car_price = float(raw.get('車位總價元') or 0)
            if target not in ('房地(土地+建物)','房地(土地+建物)+車位'):
                classes.append('交易標的非房地合併移轉')
            if parts and int(parts[3]) > 0 and (car_area <= 0 or car_price <= 0):
                classes.append('車位價款或面積無法扣除')
            if parts and not int(parts[3]) and (car_area or car_price or notes_assert_car_price(note)):
                classes.append('無車位登錄與車位數值相衝')
            for community, tx in requested[n]:
                counts['linkedCommunityRows'] += 1
                ref = f'{name}:{n}'
                if raw['編號'].strip() != tx['transactionId'] or note != (tx['notes'] or ''):
                    issues.append((ref, community, '原始編號或備註不符'))
                if unicodedata.normalize('NFKC',tx.get('saleTarget') or '').replace(' ','')!=target:
                    issues.append((ref,community,'原始移轉標的不符'))
                if classes:
                    counts['independentlyFlaggedRows'] += 1
                    special_counts.update(classes)
                    if tx['eligible'] or tx.get('unitWan') is not None or not tx.get('exclusionReason'):
                        issues.append((ref, community, '應排除：'+'、'.join(classes)))
                if (name,n) in negative_meanings:
                    text,wrong_reason=negative_meanings[name,n]
                    if text not in note or re.search(wrong_reason,tx['exclusionReason']):
                        issues.append((ref,community,'誤讀備註語意'))
                    semantic_controls.append(dict(source=ref,note=note,eligible=tx['eligible'],reason=tx['exclusionReason']))
                expected = serial_controls.get(raw['編號'], controls.get((name, n)))
                if expected is not None:
                    text, eligible = expected
                    if text not in note or tx['eligible'] != eligible:
                        issues.append((ref, community, '正負對照不符'))
                    verified_controls.append(dict(source=ref, community=community, id=tx['transactionId'], note=note,
                                                  actual=tx['eligible'], expected=eligible, url=source_index[name]['url']))
                if tx['eligible']:
                    counts['pricedRows'] += 1
                    net_area = float(raw['建物移轉總面積平方公尺'])-car_area
                    net_price = float(raw['總價元'])-car_price
                    actual = tx.get('unitWan')
                    if not isinstance(actual,(float,int)) or net_area <= 0 or not math.isclose(
                            actual, net_price/net_area*3.305785/10000, abs_tol=1e-7, rel_tol=1e-10):
                        issues.append((ref, community, '扣車後每坪單價不符'))
        if found != requested.keys():
            raise ValueError(f'Missing source records in {name}: {requested.keys()-found}')
    if not serial_controls.keys() <= {r['id'] for r in verified_controls}:
        raise ValueError('Missing parking-price serial controls')
    if len({r['source'] for r in verified_controls}) != len(controls) + len(serial_controls) or len({r['source'] for r in semantic_controls})!=len(negative_meanings):
        raise ValueError('Missing positive/negative control records')
    return dict(catalogSha256=manifest['summary']['sha256'], asOf=manifest['asOf'], files=len(hashes),
                counts=counts, independentFlagCounts=special_counts, controls=verified_controls, semanticControls=semantic_controls,
                problems=len(issues), firstProblems=issues[:60])


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--raw', action='append', type=Path, required=True)
    parser.add_argument('--report',type=Path)
    args = parser.parse_args()
    check_relationship_controls()
    for note in ('車位價格：0萬','若另購車位價格：120萬','沒有購買車位，車位價格：120萬','不含車位價格：120萬'):
        assert not notes_assert_car_price(note), note
    assert notes_assert_car_price('總價含1個法定空地停車位，車位價格:120萬元。')
    report = check(Path(__file__).resolve().parents[1]/'tainan-map',args.raw)
    if args.report:
        args.report.write_text(json.dumps(report, ensure_ascii=False, indent=2),encoding='utf-8')
    print(json.dumps({k:v for k,v in report.items() if k not in ('controls','semanticControls','firstProblems')},ensure_ascii=False))
    if report['problems']:
        raise SystemExit(f"Found {report['problems']} differences. Use --report for references.")
