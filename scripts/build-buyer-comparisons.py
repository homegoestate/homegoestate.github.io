"""Build auditable buyer comparisons from the exact MOI A releases in market-ledger.

Run build-community-comparison-input.cjs first. Pass its JSON via --communities
and one or more --raw directories. With --check, validate every published byte
against a fresh reconstruction. No third-party libraries are required.
"""
import argparse
import csv
import gzip
import io
import hashlib
import json
import re
from collections import Counter, defaultdict
from datetime import date
from functools import lru_cache
from itertools import combinations
from pathlib import Path
from urllib.parse import urlencode

from map_door_review import DISTRICTS, normalized, options, parse_tail
from build_address_search import build as build_address_search


MAP = Path(__file__).resolve().parents[1] / 'tainan-map'
CIVIC_TYPES = ('公寓', '華廈', '住宅大樓', '套房')
RESIDENTIAL_TYPES = CIVIC_TYPES + ('透天厝', '農舍')
TARGETS = {'建物', '房地(土地+建物)', '房地(土地+建物)+車位'}
USES = {'住家', '住家用'}
FOCUS = 'door-b3a7b10c75452ee6'
PRIORITY = [
    ('RPPPMLNJOHJGFAD67DA', 'RPVSMLNJOHJGFAD58DA'),
    ('RPQNMLSJIIJGFAD57DA', 'RPUNMLOLRHJGFAD58DA'),
    ('RPROMLQJQHJGFAD28DA', 'RPPTMLNJOHJGFAD08DA'),
]
NUMERALS = '零一二三四五六七八九'
FLOOR = re.compile(r'([零〇一二兩三四五六七八九十百\d]+)[層樓]')
UNKNOWN_UNIT = '原門牌未載可核的戶別尾碼'
CONFLICT = '同門牌的完工、樓高、型態或社區歸屬相衝，棟別待核'
MASK = re.compile(r'[□■◇◆○●◎☐＊*×✕ＸxX?？�\uE000-\uF8FF]')
ROAD_NUMBER = re.compile(r'[零〇一二兩三四五六七八九十百\d]+(?=[路街巷弄段號])')


def require(value, message):
    if not value:
        raise ValueError(message)


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode()


def sha(data):
    return hashlib.sha256(data).hexdigest()


def load(path, expected=None):
    data = path.read_bytes()
    require(not expected or sha(data) == expected, f'Source hash mismatch: {path}')
    return json.loads(data)


@lru_cache(maxsize=1024)
def integer(text):
    text = text.replace('〇', '零').replace('兩', '二')
    if text.isdecimal():
        return int(text)
    if len(text) == 1 and text in NUMERALS:
        return NUMERALS.index(text)
    parts = text.split('十')
    if len(parts) == 2 and all(not p or len(p) == 1 and p in NUMERALS for p in parts):
        return (NUMERALS.index(parts[0]) if parts[0] else 1) * 10 + (NUMERALS.index(parts[1]) if parts[1] else 0)
    return None


@lru_cache(maxsize=30000)
def parsed(address, district):
    text = normalized(address).replace('臺', '台')
    if district not in DISTRICTS:
        return ()
    if MASK.search(text):
        return ()
    text = re.sub(r'^(?:台南[市縣])+', '', text)
    while text.startswith(district):
        text = text[len(district):]
        text = re.sub(r'^(?:台南[市縣])+', '', text)
    if text.startswith('區') or re.match(r'^.{1,4}區.*[里鄰路街]', text) or re.search(r'[A-Za-z]|[\d一二三四五六七八九十]+[樓層]之\d+號', text):
        return ()
    if not re.search(r'[\u3400-\u9fff]', re.sub(r'^\d+鄰','',text).split('號')[0].rstrip('0123456789之巷弄')):
        return ()
    if not re.fullmatch(r'[\u3400-\u9fff\d\s]+',text):
        return ()
    # Uppercase/lowercase tower or block designators, lists and masked ranges
    # require different evidence. Never strip them to manufacture one address.
    if re.search(r'[棟座~～至、,，;；/／及&()（）‐–—－?\uE000-\uF8FF]', text) or text.count('號') != 1:
        return ()
    base, _, tail = text.partition('號')
    text = base + '號' + re.sub(r'\s+', '', tail)
    if '-' in text:  # 1-30 etc. may be a disclosure range, including descending ranges.
        return ()
    text = re.sub(r'([樓層]之)([零〇一二兩三四五六七八九十]+)$',
                  lambda m: m[1] + str(integer(m[2])) if integer(m[2]) is not None else m[0], text)
    return tuple(options(text, district, integer))


def city_villages(path, expected):
    require(sha(path.read_bytes()) == expected, 'Municipal door CSV differs from reviewed map release')
    villages = defaultdict(set)
    with path.open(encoding='utf-8-sig', newline='') as stream:
        for row in csv.DictReader(stream):
            code = row['地址-行政區域代碼']
            if row['縣市別代碼'] != '67000' or not re.fullmatch(r'670(?:0[1-9]|[12]\d|3[0-7])00',code):
                continue
            district = DISTRICTS[int(code[3:5])-1]
            # Door-level spelling only. No centroid or coordinates are inferred.
            civic = normalized(''.join(row[k] for k in ('街路段','地區','巷','弄','號'))).replace('臺','台')
            base = re.match(r'^([^號]+號(?:之\d+)?)(?:$|[零〇一二兩三四五六七八九十百\d]+[樓層])',civic)
            if base:
                p = parse_tail(base[1],district,integer)
                if p:
                    villages[p[0]].add(normalized(row['村里']).replace('臺','台'))
    return villages


@lru_cache(maxsize=250000)
def numeral_key(door):
    def decimal(match):
        n = integer(match[0])
        return str(n) if n is not None else match[0]
    return ROAD_NUMBER.sub(decimal,door)


def verified_spellings(villages):
    by_number = defaultdict(set)
    for door in villages:
        by_number[numeral_key(door)].add(door)
    return by_number


def lookup_door(choices, villages, verified, anchors):
    # Only merge a village/neighborhood spelling into a civic address when the
    # official civic number and the stated village agree without ambiguity.
    def canonical(door):
        key = numeral_key(door)
        municipal = verified.get(key,())
        if len(municipal) == 1:
            official = next(iter(municipal))
            anchored = anchors.get(key,())
            return next(iter(anchored)) if len(anchored)==1 else official
        return door
    if len(choices)>1:
        hits = set()
        for door,_,_,village in choices[1:]:
            forms = verified.get(numeral_key(door),())
            if len(forms)!=1:
                continue
            civic = next(iter(forms))
            if len(villages[civic])==1 and (not village or village in villages[civic]):
                hits.add(canonical(door))
        if len(hits)==1:
            return hits.pop()
    return canonical(choices[0][0])


def floor(raw):
    m = FLOOR.fullmatch(normalized(raw))
    return integer(m[1]) if m else None


def iso(raw):
    if re.fullmatch(r'\d{6,7}', raw):
        try:
            result = date(int(raw[:-4]) + 1911, int(raw[-4:-2]), int(raw[-2:]))
            return result.isoformat() if result.year >= 1900 else ''
        except ValueError:
            pass
    return ''


def number(raw):
    try:
        return float(raw)
    except (TypeError, ValueError):
        return None


def id_for(prefix, name):
    return prefix + '-' + sha(name.encode())[:16]


def unresolved_address_reason(address, district):
    text = normalized(address)
    if district not in DISTRICTS:
        return '來源行政區未載或不在臺南市'
    if not text or '號' not in text:
        return '缺少完整門牌號碼'
    if text.count('號')>1 or re.search(r'[、,，;；/／及&]',text):
        return '原地址列多個門牌或移轉範圍'
    if re.search(r'[-~～至‐–—－]',text):
        return '號碼範圍、連字符或副號尚待核對'
    if re.search(r'[棟座]',text):
        return '原地址帶棟座識別碼，尚無可核實的完整門牌對照'
    if MASK.search(text):
        return '原地址文字含遮蔽、缺字或異常字元'
    return '行政區、街名或門牌／樓層寫法無法唯一解析'


def parking_evidence(row):
    match = re.fullmatch(r'土地\d+建物\d+車位(\d+)', normalized(row['交易筆棟數']))
    count = int(match[1]) if match else None
    kind = row['車位類別'].strip()
    price, gross = number(row['車位總價元']), number(row['總價元'])
    car_area = number(row.get('車位移轉總面積平方公尺', row.get('車位移轉總面積(平方公尺)')))
    area = number(row['建物移轉總面積平方公尺'])
    if count == 0 and not row['交易標的'].endswith('+車位') and kind in ('','無','無車位') and not price and not car_area:
        return count,kind,'none'
    if not count or not row['交易標的'].endswith('+車位') or kind in ('','無','無車位'):
        return count,kind,'unknown'
    price_known = bool(gross and price and 0 < price < gross)
    area_known = bool(area and car_area and 0 < car_area < area)
    if price_known and area_known:
        return count,kind,'separate'
    return count,kind,'priceOnly' if price_known else 'areaOnly' if area_known else 'unknown'


def make_building(name, district, origin, key=None):
    return dict(door=name, district=district, origin=origin, key=key or id_for('cmp' if origin == 'community' else 'raw', name),
                communityIds=set(), exclusions=Counter(), records=[], signatures=[set(), set(), set()],
                rows=0, conflict=False, spellingConflict=False, towerUnknown=False, citedRows=0, wholeRows=0, audit=[])


def load_locations(public, input_data):
    door_manifest = load(public / 'door-buildings/manifest.json')
    buildings, refs, community_keys, community_notes = {}, {}, defaultdict(dict), defaultdict(dict)
    for district, info in door_manifest['districts'].items():
        for item in load(public / 'door-buildings' / info['file'], info['sha256']):
            b = make_building(item['door'], district, 'door', item['id'])
            require(item['door'] not in buildings, 'Duplicate mapped civic door')
            buildings[item['door']] = b
            for i, signature in enumerate((item['completed'], item['height'], item['type'])):
                b['signatures'][i].add(signature)
            for ref in item['refs']:
                require(tuple(ref) not in refs, 'Duplicate mapped source row')
                refs[tuple(ref)] = b
    for cid, c in sorted(input_data['communities'].items()):
        keys = []
        for item in c['doors']:
            name = item['door']
            b = buildings.setdefault(name, make_building(name, c['district'], 'community'))
            b['communityIds'].add(cid)
            b['conflict'] |= bool(item.get('conflict'))
            b['towerUnknown'] |= c.get('registryBuildingCount') != 1
            keys.append(b['key'])
            for ref in item['refs']:
                previous = refs.setdefault(tuple(ref), b)
                require(previous is b, f'Community row belongs to two doors: {ref}')
        community_keys[c['district']][cid] = sorted(set(keys))
        community_notes[c['district']][cid] = {k:v for k,v in c.items() if k not in ('doors','district')}
    return door_manifest, buildings, refs, community_keys, community_notes


def row_sale(row, ref, b, choices, as_of, verified):
    if row['主要用途'].strip() not in USES:
        return '用途未明載為純住家', None
    if not row['建物型態'].startswith(CIVIC_TYPES):
        return '透天、農舍或非分層住宅型態，未作分戶配對', None
    parts = normalized(row['交易筆棟數'])
    count = re.fullmatch(r'土地\d+建物1車位(\d+)', parts)
    if not count or row['交易標的'] == '建物':
        return '非單一建物與土地一併移轉', None
    if not int(parts.split('建物')[0][2:]):
        return '交易土地筆數為零', None
    if row['備註'].strip():
        return '原檔有交易備註，須逐案查核', None
    when, completed = iso(row['交易年月日']), iso(row['建築完成年月'])
    if not when or not completed or not (completed <= when <= as_of):
        return '完工日或成交日不明、或成交早於完工', None
    fl, height = floor(row['移轉層次']), floor(row['總樓層數'])
    if not fl or not height or not 1 <= fl <= height <= 100:
        return '移轉樓層或樓高無法核實為單一地上樓層', None
    target = b['door']
    address_matches = {(target+full[len(door):], level) for door, full, level, _ in choices
                       if door == target or (numeral_key(door)==numeral_key(target) and len(verified.get(numeral_key(door),()))==1)}
    if len(address_matches) != 1:
        return '原檔門牌、棟別或戶別無法唯一解析', None
    full, addr_floor = address_matches.pop()
    if addr_floor and addr_floor != fl:
        return '地址樓層與移轉樓層不合', None
    suffix = re.search(r'樓之(\d+)$', full.removeprefix(b['door']))
    unit = '之' + suffix[1] if suffix else ''
    gross, area = number(row['總價元']), number(row['建物移轉總面積平方公尺'])
    price = number(row['單價元平方公尺'])
    if not (gross and gross > 0 and area and area > 0 and price and price > 0):
        return '總價、面積或官方單價缺漏', None
    car_n, car_type = int(count[1]), row['車位類別'].strip()
    car_area = number(row.get('車位移轉總面積平方公尺', row.get('車位移轉總面積(平方公尺)')))
    car_price = number(row['車位總價元'])
    if car_n:
        if not (row['交易標的'].endswith('+車位') and car_type not in ('','無','無車位') and
                car_price and 0 < car_price < gross and car_area and 0 < car_area < area):
            return '車位價、面積、數量或種類無法完整拆算', None
    elif (row['交易標的'].endswith('+車位') or car_type not in ('', '無', '無車位') or car_price or car_area):
        return '無車位的標的與車位欄位不一致', None
    car_area, car_price = car_area or 0, car_price or 0
    net, net_area = gross - car_price, round(area-car_area, 6)
    if abs(net/net_area - price) > 0.50001:
        return '扣車後金額除以面積與官方單價不合', None
    layout_fields = [row['建物現況格局-' + k] for k in ('房','廳','衛')]
    if not all(x.isdigit() for x in layout_fields) or not any(int(x) for x in layout_fields) or row['建物現況格局-隔間'] not in ('有','無'):
        return '房廳衛或隔間登載不完整', None
    return '', dict(floor=fl,date=when,address=row['土地位置建物門牌'],unitSuffix=unit,
                    serial=row['編號'],grossTwd=int(gross),unitTwdPerM2=int(price),unitWan=round(price/.3025/10000,2),
                    areaM2=round(area,6),areaPing=round(area*.3025,2),
                    layout=''.join(v+k for v,k in zip(layout_fields, ('房','廳','衛'))),
                    partition=row['建物現況格局-隔間'],mainUse=row['主要用途'],buildingType=row['建物型態'],
                    target=row['交易標的'],parts=parts,parkingCount=car_n,parkingType=car_type,parkingTwd=int(car_price),
                    parkingM2=round(car_area,6),netTwd=int(net),netM2=net_area,note=row['備註'],source=dict(index=ref[0],record=ref[1]))


def classify_pair(a, b, origin, tower_unknown):
    if ((a['layout'],a['partition'],a['parkingType'],a['parkingCount'],a['target']) !=
        (b['layout'],b['partition'],b['parkingType'],b['parkingCount'],b['target'])):
        return None
    # Compare the dwelling after removing parking from both price and area.
    error = abs(a['netM2']-b['netM2']) / min(a['netM2'], b['netM2'])
    if error > .05 + 1e-9:
        return None
    days = abs((date.fromisoformat(a['date']) - date.fromisoformat(b['date'])).days)
    gap = abs(a['floor']-b['floor'])
    suffix = bool(a['unitSuffix']) and a['unitSuffix'] == b['unitSuffix']
    anchored = origin != 'ledger' and not tower_unknown
    if not gap and suffix and days > 0 and error <= .001+1e-9:
        typ = 'repeat'
        status = 'comparable' if anchored else 'reference'
    elif gap == 1 and days <= 365 and (suffix or not a['unitSuffix'] and not b['unitSuffix']):
        typ = 'adjacent'
        status = 'comparable' if anchored and suffix and days <= 90 and error <= .01+1e-9 and min(a['floor'],b['floor']) > 1 else 'reference'
    elif not gap and a['unitSuffix'] and b['unitSuffix'] and not suffix and days <= 90:
        typ, status = 'unit', 'reference'
    else:
        return None
    if ((typ == 'adjacent' and a['floor'] > b['floor']) or
        (typ != 'adjacent' and (a['date'],a['serial']) > (b['date'],b['serial']))):
        a, b = b, a
    return typ, status, a, b, days, error


def render_pair(p, origin, tower_unknown):
    typ,status,a,b,days,error = p
    labels = dict(adjacent='相鄰樓層',repeat='同門牌同戶歷次',unit='同層不同戶單價')
    identity = f'兩筆戶別尾碼均為「{a["unitSuffix"]}」。' if a['unitSuffix'] == b['unitSuffix'] and a['unitSuffix'] else (
               '兩筆地址均未列戶別尾碼，不能確認垂直對應。' if typ == 'adjacent' else '同樓層，戶別尾碼不同。')
    criteria = [identity, f'成交相隔 {days} 天，格局與隔間登載相同。扣車後面積差 {abs(a["netM2"]-b["netM2"]):.2f} 平方公尺。',
                '車位數、類別與交易標的相同，原始總價、面積已與扣車後官方單價交叉核對。' if a['parkingCount'] else
                '兩筆均登載無車位，土地及單一住宅一併移轉，原始總價與面積已核對官方單價。']
    limits = ['朝向、景觀、屋況與議價條件無法由公開欄位確認。']
    if days == 0:
        limits.append('兩筆同日成交、編號各異；公開欄位無法確認買方是否相同、是否合併議價。')
    if typ == 'adjacent':
        limits.append('價差僅反映這兩筆。' + (f'兩筆相隔 {days} 天，時點也會影響差額。' if days else '') + '不能推為每高一層的固定加價。')
    elif typ == 'repeat':
        limits.append('同一完整門牌、樓層及戶尾的歷次登記。期間行情、屋況與車位個別編號可能不同。')
    else:
        limits.append('同層不同戶只作單價參考，不反映樓層效應。')
    if origin == 'ledger':
        limits.append('兩筆原檔門牌文字一致，尚無地圖點位或名冊門牌交叉定位。')
    if tower_unknown:
        limits.append('社區名冊登載多棟或未載棟數。兩筆完整門牌一致，欠缺可獨立確認實體棟號的資料。')
    if min(a['floor'], b['floor']) == 1:
        limits.append('涉及一樓，一樓使用條件可能和樓上不同。')
    if typ == 'adjacent' and days > 90:
        limits.append('兩筆相隔超過 90 天，僅列時間較遠的參考。')
    return dict(type=typ,quality=status,status=status,label=labels[typ],first=a,second=b,daysApart=days,criteria=criteria,limits=limits)


def unpaired_reason(rows):
    if len({s['floor'] for s in rows}) > 1 and all(abs(a['floor']-b['floor']) > 1 for a,b in combinations(rows,2)):
        return '已核成交均相隔超過一層，也沒有同樓層歷次可比。'
    joined = []
    for a,b in combinations(rows,2):
        if abs(a['floor']-b['floor']) <= 1:
            joined.append((a,b))
    rules = [
        (lambda a,b: a['layout']==b['layout'] and a['partition']==b['partition'], '同層或相鄰樓層的房廳衛、隔間條件不同。'),
        (lambda a,b: (a['parkingType'],a['parkingCount'],a['target'])==(b['parkingType'],b['parkingCount'],b['target']),
         '格局相近，但車位種類、數量或交易標的不一致。'),
        (lambda a,b: abs(a['netM2']-b['netM2'])/min(a['netM2'],b['netM2'])<=.05+1e-9, '格局與車位一致，但扣車後面積差超過 5%。'),
    ]
    for test, reason in rules:
        joined = [(a,b) for a,b in joined if test(a,b)]
        if not joined:
            return reason
    return '格局、車位與面積可核，但戶別或成交時距不符合相鄰樓層、同戶歷次或同層不同戶條件。'


def finish(b):
    records = b['records']
    eligible = len(records)
    conflicts = b['conflict'] or b['spellingConflict'] or len(b['communityIds']) > 1 or any(len(values) > 1 for values in b['signatures'])
    candidates = []
    if eligible > 1 and not conflicts:
        grouped = defaultdict(list)
        for sale in records:
            grouped[(sale['layout'],sale['partition'],sale['parkingType'],sale['parkingCount'],sale['target'])].append(sale)
        for rows in grouped.values():
            for a,c in combinations(rows,2):
                p = classify_pair(a,c,b['origin'],b['towerUnknown'])
                if p:
                    candidates.append(p)
    def rank(p):
        pair_id = (p[2]['serial'],p[3]['serial'])
        priority = PRIORITY.index(pair_id) if pair_id in PRIORITY else len(PRIORITY)
        return (priority,p[1]!='comparable',('adjacent','repeat','unit').index(p[0]),p[4],p[5],max(p[2]['date'],p[3]['date']),pair_id)
    candidates.sort(key=rank)
    if candidates:
        status = 'comparable' if any(p[1] == 'comparable' for p in candidates) else 'reference'
        reason = '有符合門牌、戶別、格局、車位與面積條件的逐筆成交。' if status == 'comparable' else '有條件較弱的逐筆參考，請查看每組限制。'
    elif conflicts:
        status, reason = 'unavailable', ('國字／阿拉伯數字門牌出現多種拼法，無法由市府資料唯一核對，暫停配對。' if b['spellingConflict'] else CONFLICT)
    elif eligible == 1:
        status, reason = 'unavailable','僅一筆成交通過住宅、樓層及車位核對。'
    elif eligible > 1:
        status, reason = 'unavailable',unpaired_reason(records)
    elif b['rows']:
        status, reason = 'unavailable',b['exclusions'].most_common(1)[0][0]
    else:
        status, reason = 'unavailable','可辨識門牌，尚無可歸屬的買賣 A 檔成交。'
    info = dict(door=b['door'],origin=b['origin'],communityIds=sorted(b['communityIds']),status=status,reason=reason,
                rows=b['rows'],historyCount=b['rows'],eligible=eligible,exclusions=dict(sorted(b['exclusions'].items())),
                pairCount=len(candidates),shownCount=len(candidates))
    for key, values in zip(('completed','height','buildingType'),b['signatures']):
        info[key] = next(iter(values)) if len(values)==1 else None
    require(info['eligible'] + sum(info['exclusions'].values()) == b['rows'], 'Door row balance')
    return info, [render_pair(p, b['origin'],b['towerUnknown']) for p in candidates]


def district_csv(district, part):
    origins = {'door':'門牌圖釘','community':'具名社區門牌','ledger':'僅有成交門牌文字'}
    labels = {'comparable':'可逐筆比較','reference':'僅供參考','unavailable':'無法配對'}
    stream = io.StringIO(newline='')
    writer = csv.writer(stream,quoting=csv.QUOTE_ALL,lineterminator='\n')
    writer.writerow(('行政區','門牌','資料來源','比較分類','收錄成交筆數','通過單筆核對','可展開組數','判讀依據',
                     '排除筆數與原因','關聯社區名稱','公開固定連結'))
    for key,b in part['buildings'].items():
        names = '、'.join(part['communityNotes'][cid]['name'] for cid in b['communityIds'])
        excluded = '、'.join(f'{reason} {count} 筆' for reason,count in b['exclusions'].items())
        query = urlencode({'view':'doors','district':district,'door':key})
        url = 'https://homegoestate.github.io/tainan-map/?' + query
        values = [district,b['door'],origins[b['origin']],labels[b['status']],b['rows'],b['eligible'],
                  b['shownCount'],b['reason'],excluded,names,url]
        writer.writerow("'" + value if isinstance(value,str) and re.match(r'^\s*[=+@-]',value) else value
                        for value in values)
    return stream.getvalue().encode('utf-8-sig')


def build(args):
    public, output = args.map, args.output or args.map/'buyer-comparisons'
    ledger_path = public/'market-ledger/manifest.json'
    market = load(ledger_path)
    community = load(args.communities)
    dm, buildings, linked, communities, community_notes = load_locations(public, community)
    require(sha(ledger_path.read_bytes()) == dm['marketManifestSha256'], 'Market and door manifests differ')
    villages = city_villages(args.plates, dm['plateSource']['sha256'])
    verified = verified_spellings(villages)
    anchors = defaultdict(set)
    for name in buildings:
        anchors[numeral_key(name)].add(name)
    raw_buckets, global_reasons, seen, found = Counter(), Counter(), set(), set()
    unmatched = defaultdict(list)
    reason_codes = {'通過單筆核對':0}
    ambiguous_doors = set()
    for i, s in enumerate(market['sources']):
        path = next((d / s['file'] for d in args.raw if (d/s['file']).is_file()), None)
        require(path and sha(path.read_bytes()) == s['sha256'], f'Missing or changed original: {s["file"]}')
        included = 0
        with path.open(encoding='utf-8-sig',newline='') as stream:
            rows = csv.DictReader(stream)
            require(next(rows)['交易年月日'].lower() == 'transaction year month and day', 'Unexpected header')
            for n,row in enumerate(rows,3):
                if row['交易標的'] not in TARGETS:
                    continue
                ref = i,n
                included += 1
                require(row['編號'] and row['編號'] not in seen, f'Duplicate sale: {ref}')
                seen.add(row['編號'])
                district = row['鄉鎮市區']
                b = linked.get(ref)
                is_res = row['主要用途'].strip() in USES or row['建物型態'].startswith(RESIDENTIAL_TYPES)
                if not b and not is_res:
                    raw_buckets['otherUseOrType'] += 1
                    unmatched['其他用途及型態，未歸入住宅門牌'].append(ref)
                    continue
                choices = parsed(row['土地位置建物門牌'],district)
                tower = re.search(r'^(.+?號(?:之\d+)?)[、,\s]*(?:第?[A-Za-z0-9一二三四五六七八九十]+[棟座])',normalized(row['土地位置建物門牌']))
                if tower:
                    tower_options = parsed(tower[1],district)
                    if tower_options:
                        ambiguous_doors.add(lookup_door(tower_options,villages,verified,anchors))
                if b is not None:
                    require(b['district'] == district, f'District conflict: {ref}')
                    found.add(ref)
                    b['citedRows'] += 1
                    raw_buckets['sourceLinkedRows'] += 1
                    supplemental = False
                else:
                    if not choices:
                        raw_buckets['unresolvedResidentialRows'] += 1
                        label = unresolved_address_reason(row['土地位置建物門牌'],district)
                        global_reasons[label] += 1
                        unmatched[label].append(ref)
                        continue
                    name = lookup_door(choices,villages,verified,anchors)
                    b = buildings.get(name)
                    if b is None:
                        b = buildings[name] = make_building(name, district, 'ledger')
                    supplemental = b['origin'] != 'ledger'
                    raw_buckets['supplementalAddressOnlyRows' if supplemental else 'ledgerOnlyRows'] += 1
                b['rows'] += 1
                kind = row['建物型態'].strip()
                if kind.startswith(('透天厝','農舍')) or row['移轉層次'].strip() in ('全部','全棟','整棟'):
                    b['wholeRows'] += 1
                if kind.startswith(RESIDENTIAL_TYPES) and re.fullmatch(r'土地\d+建物1車位\d+',row['交易筆棟數']):
                    sig = (iso(row['建築完成年月']), floor(row['總樓層數']), kind)
                    for j,value in enumerate(sig):
                        if value:
                            b['signatures'][j].add(value)
                if supplemental:
                    reason, record = '同門牌文字另有 A 檔，尚未核入此地圖門牌或社區', None
                else:
                    reason, record = row_sale(row,ref,b,choices,market['latestBatch'],verified)
                if reason:
                    b['exclusions'][reason] += 1
                else:
                    b['records'].append(record)
                reason_id = reason_codes.setdefault(reason,len(reason_codes)) if reason else 0
                b['audit'].append([i,n,reason_id,row['交易筆棟數'],*parking_evidence(row),row['編號'],row['備註']])
            require(n-2 == s['rows'] and included == s['included'], f'Source total mismatch: {path}')
    require(found == set(linked), 'Some linked community or door sales were not found in MOI A')
    require(len(seen) == market['count'] == sum(raw_buckets.values()), 'Market reconciliation failed')
    output.mkdir(parents=True,exist_ok=True)
    checked_paths = set()
    def emit_bytes(data, prefix=None, suffix='.json'):
        digest = sha(data)
        filename = prefix + '-' + digest[:12] + suffix if prefix else 'manifest.json'
        path = output/filename
        if args.check:
            require(path.is_file() and path.read_bytes()==data, f'Published output differs: {path}')
        else:
            path.write_bytes(data)
        checked_paths.add(filename)
        return filename,digest
    def emit(value, prefix=None):
        return emit_bytes(encode(value),prefix)
    def compressed_copy(name):
        data = (output/name).read_bytes()
        path = output/(name+'.gz')
        if args.check:
            require(gzip.decompress(path.read_bytes()) == data, f'Gzip does not match JSON: {path}')
        else:
            path.write_bytes(gzip.compress(data,compresslevel=7,mtime=0))
        payload = path.read_bytes()
        return path.name,len(payload),sha(payload)
    totals, by_origin, by_quality, types, reasons = Counter(),defaultdict(Counter),Counter(),Counter(),Counter()
    districts, all_keys = {}, set()
    for name in ambiguous_doors.intersection(buildings):
        buildings[name]['conflict'] = True
    collisions = defaultdict(list)
    for name,b in buildings.items():
        require(not MASK.search(name), f'Masked address in existing map/registry requires review: {name}')
        collisions[numeral_key(name)].append(b)
    ambiguous_spellings = []
    for key, cluster in collisions.items():
        if len(cluster)>1:
            ambiguous_spellings.append(sorted(v['door'] for v in cluster))
            for b in cluster:
                b['spellingConflict'] = True
    for district in sorted(set(b['district'] for b in buildings.values()) | set(communities)):
        idx = len(districts)+1
        summaries, details, detail_hashes = {}, {}, {}
        district_counts, audit = Counter(), {}
        def flush():
            if details:
                name,digest = emit(details, f'p{idx:02d}-{len(detail_hashes)+1:03d}')
                for key in details:
                    summaries[key]['detailFile'] = name
                detail_hashes[name] = digest
                details.clear()
        detail_size = 0
        for b in sorted((b for b in buildings.values() if b['district'] == district),key=lambda b:b['door']):
            key = b['key']
            require(key not in all_keys, 'Duplicate civic identifier')
            all_keys.add(key)
            info, pairs = finish(b)
            if key == FOCUS:
                require([tuple(p[k]['serial'] for k in ('first','second')) for p in pairs[:3]] == PRIORITY,
                        'The three reviewed pairs changed; review raw releases before publishing')
            summaries[key] = info
            audit[key] = b['audit']
            totals.update(buildings=1, rows=b['rows'], eligible=info['eligible'], pairs=len(pairs))
            totals.update(historyDoors=int(b['rows']>0), multiSaleHistoryDoors=int(b['rows']>1),
                          multiSaleWithWholeBuilding=int(b['rows']>1 and b['wholeRows']>0),
                          twoOrMoreWholeBuildingRows=int(b['wholeRows']>1))
            by_origin[b['origin']].update(buildings=1,rows=b['rows'],pairs=len(pairs))
            by_origin[b['origin']][info['status']] += 1
            by_quality[info['status']] += 1
            district_counts[info['status']] += 1
            reasons.update(b['exclusions'])
            if pairs:
                for p in pairs:
                    types[(p['type'],p['status'])] += 1
                detail = dict(pairs=pairs)
                size = len(encode(detail))
                if details and detail_size+size > 220000:
                    flush()
                    detail_size = 0
                details[key] = detail
                detail_size += size
        flush()
        part = dict(buildings=summaries,communities=communities.get(district,{}),communityNotes=community_notes.get(district,{}),detailHashes=detail_hashes)
        name, digest = emit(part, f'd{idx:02d}')
        audit_name, audit_hash = emit(audit, f'a{idx:02d}')
        gzname,gzbytes,gzhash = compressed_copy(name)
        agz,abytes,ahash = compressed_copy(audit_name)
        csv_name,csv_hash = emit_bytes(district_csv(district,part),f'c{idx:02d}', '.csv')
        districts[district] = dict(file=name,sha256=digest,count=len(summaries),status=dict(district_counts),
                                   auditFile=audit_name,auditSha256=audit_hash,auditGzip=agz,auditGzipBytes=abytes,
                                   auditGzipSha256=ahash,gzip=gzname,gzipBytes=gzbytes,gzipSha256=gzhash,
                                   csv=csv_name,csvSha256=csv_hash)
    require(FOCUS in all_keys and totals['rows']==sum(raw_buckets[k] for k in ('sourceLinkedRows','supplementalAddressOnlyRows','ledgerOnlyRows')), 'Door inventory reconciliation failed')
    unmatched_file,unmatched_sha = emit(unmatched,'unassigned')
    manifest = dict(schema=1,asOf=market['latestBatch'],marketManifestSha256=dm['marketManifestSha256'],
                    sourceHome=market['sourceHome'],sources=market['sources'],districts=districts,totals=dict(totals),
                    status=dict(by_quality),byOrigin=dict(by_origin),pairTypes={f'{t}/{s}':n for (t,s),n in sorted(types.items())},
                    rawUniverse=dict(marketRows=len(seen),**raw_buckets),unresolvedReasons=dict(global_reasons),
                    unassignedFile=unmatched_file,unassignedSha256=unmatched_sha,
                    exclusions=dict(reasons.most_common()),communitySummary=community.get('summary',{}),
                    hiddenCommunities=community.get('hiddenCommunities',{}),communityReasonLabels=community.get('reasonLabels',{}),
                    auditReasons=list(reason_codes),auditFields=['sourceIndex','csvRecord','reasonIndex','parts','parkingCount',
                                                               'parkingType','parkingMode','serial','note'],
                    municipalDoorSource=dm['plateSource']['dataset'],municipalDoorSha256=dm['plateSource']['sha256'],
                    ambiguousAddressSpellings=sorted(ambiguous_spellings),
                    existingMapLocationReview=dict(reconciliation=dm['reconciliation'],reasons=dm['reasons']),
                    rules=['按行政區與完整門牌分組。獨立門牌與具名社區採既有核實列；其餘同名文字未經相同定位審核時不混入。',
                           '同一門牌有多種完工日、樓高、住宅型態或社區歸屬時，暫停配對。不同門牌即使同社區亦不合併；社區棟數大於一或缺漏且無獨立棟號依據時，只列門牌參考。',
                           '採土地與單一住宅、明載住家用途、有效地上樓層、完工後成交、無備註、車位價格及面積可核算且與官方單價相符。',
                           '相鄰樓層須同格局、隔間、車位數與類別，最多相隔365天、扣車面積差不超過5%。強配對另須已定位或歸戶、同明載戶尾、非一樓、90天內、面積差不超過1%。',
                           '同戶歷次需同完整戶尾及樓層、日期不同、扣車面積差不超過0.1%；同層不同戶需不同明載戶尾且90天內，僅供單價參考。',
                           '每一組達條件的成交均收錄。優先列示建平三組、證據較充分及相鄰樓層，再依時距、面積差及成交日期排序。'])
    emit(manifest)
    build_address_search(output, args.check)
    if args.check:
        require({p.name for p in output.iterdir() if p.suffix in ('.json','.csv')} == checked_paths,
                'Unexpected stale comparison assets')
    print(json.dumps({k:manifest[k] for k in ('totals','status','rawUniverse','byOrigin','pairTypes')},ensure_ascii=False))


if __name__ == '__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--map',type=Path,default=MAP)
    parser.add_argument('--raw',type=Path,action='append',required=True)
    parser.add_argument('--communities',type=Path,required=True)
    parser.add_argument('--plates',type=Path,required=True,help='Verified 114 municipal door-coordinate CSV for village spelling')
    parser.add_argument('--output',type=Path)
    parser.add_argument('--check',action='store_true')
    build(parser.parse_args())
