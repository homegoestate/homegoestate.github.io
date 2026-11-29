"""Index residential sale doors using source A and the municipal coordinate CSV.

Requires Node.js and pyproj. Pass --map, --plates and --raw repeatedly for
the original A download directories. To replay an earlier cohort against a
newer community review, pass its --cohort-manifest (shards are content
addressed in --map/market-ledger). --audit optionally writes every disposition.
"""
import argparse
import csv
import hashlib
import json
import math
import os
import re
import runpy
import subprocess
from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import date
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.parse import quote

from pyproj import Transformer
from map_door_review import CIVIC, DISTRICTS, normalized, options, parse_tail


HERE = Path(__file__).resolve().parent
LEDGER = runpy.run_path(str(HERE / 'build-map-market-ledger.py'))
CHINESE = '零一二三四五六七八九'
PLATE_COLUMNS = ('街路段', '地區', '巷', '弄', '號')
UNIT_NUMBER = re.compile(r'([樓層]之)([零〇一二兩三四五六七八九十]+)$')
BASEMENT = re.compile(r'(.+號(?:之\d+)?)地下([零〇一二兩三四五六七八九十\d]+)[樓層](?:之(\d+))?$')
FLOOR_SUFFIX = r'(?:地下)?[零〇一二兩三四五六七八九十百\d]+[樓層Ff](?:之[零〇一二兩三四五六七八九十\d]+)?'
BUILDING_LEVELS = re.compile(r'(.+號(?:之\d+)?)[,、 ]*(?:' + FLOOR_SUFFIX + r')(?:[,、及至~\s]+' + FLOOR_SUFFIX + r')*$')
RESIDENTIAL = ('公寓', '華廈', '住宅大樓', '套房', '透天厝', '農舍')
DATASET = 'https://data.tainan.gov.tw/DataSet/Detail/3b5a799b-2ba8-4ac2-84ec-336c8e329962'
BASE_CRS = 3826
OUTPUT_CRS = 4326


def integer(s):
    s = s.replace('兩', '二').replace('〇', '零')
    if s.isdecimal():
        return int(s)
    if s in CHINESE and len(s) == 1:
        return CHINESE.index(s)
    parts = s.split('十')
    if len(parts) == 2 and all(not p or len(p) == 1 and p in CHINESE for p in parts):
        return 10 * (CHINESE.index(parts[0]) if parts[0] else 1) + (CHINESE.index(parts[1]) if parts[1] else 0)
    return None


def sha(content):
    return hashlib.sha256(content).hexdigest()


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode()


def checked(path, expected):
    content = path.read_bytes()
    if sha(content) != expected:
        raise ValueError(f'Source hash changed: {path}')
    return content


def write_asset(path, content, immutable=True):
    if immutable and path.exists():
        if path.read_bytes() != content:
            raise ValueError(f'Content-addressed asset has different bytes: {path}')
        return
    with NamedTemporaryFile(dir=path.parent, delete=False) as stream:
        temp = Path(stream.name)
        stream.write(content)
    try:
        os.replace(temp, path)
    finally:
        temp.unlink(missing_ok=True)


def normalized_spelling(s):
    # The final unit suffix may be written in Chinese. Keep civic subnumbers,
    # street names, missing floors and any other trailing text unchanged.
    def decimal_unit(match):
        number = integer(match[2])
        return match[0] if number is None else match[1] + str(number)
    text = normalized(s).replace('臺', '台')
    base, sep, suffix = text.partition('號')
    return UNIT_NUMBER.sub(decimal_unit, base + sep + re.sub(r'\s+', '', suffix))


def basement(text):
    match = BASEMENT.fullmatch(text)
    if match:
        level = integer(match[2])
        if level and 1 <= level <= 20:
            suffix = f'地下{level}樓' + ('之' + str(int(match[3])) if match[3] else '')
            return match[1], -level, suffix
    return None


def address_options(s, district):
    # Each optional village spelling is later confirmed against the city CSV.
    text = normalized_spelling(s)
    lower = basement(text)
    if lower:
        base, level, suffix = lower
        return [(door, door + suffix, level, village) for door, full, _, village in options(base, district, integer)
                if door == full]
    return options(text, district, integer)


def road_name(door, district):
    body = door.removeprefix(district)
    match = re.match(r'(.+?(?:路|街|大道))(?:\d+段)?', body)
    return match[0] if match else None


@dataclass
class Sale:
    district: str
    source: int
    line: int
    address: str
    floor_raw: str
    when: str
    height_raw: str
    level: int
    height: int
    completed: str
    kind: str
    owned: bool
    rule: str
    price: float
    cohort_door: str
    serial: str = ''
    door: str = ''
    plate: int = 0
    disposition: str = ''

    @property
    def signature(self):
        return self.height, self.completed, self.kind


def cohort(args, baseline):
    args_list = ['node', str(HERE / 'door-ledger-cohort.cjs'), str(args.map), str(baseline)]
    with subprocess.Popen(args_list, stdout=subprocess.PIPE, encoding='utf8') as proc:
        sales = [Sale(*json.loads(line)) for line in proc.stdout]
        if proc.wait():
            raise ValueError('Could not reproduce address-floor cohort')
    return sales


def known_completion(value, latest):
    s = normalized(value)
    if re.fullmatch(r'\d{6,7}', s):
        roc, month, day = int(s[:-4]), int(s[-4:-2]), int(s[-2:])
    elif re.fullmatch(r'\d{5}', s):
        roc, month, day = int(s[:3]), int(s[3:]), 0
    elif re.fullmatch(r'\d{2,3}', s):
        roc, month, day = int(s), 0, 0
    else:
        return None
    year = roc + 1911
    if roc <= 0 or year > latest.year:
        return None
    try:
        if month == 0 and day == 0:
            return str(year)
        if day == 0:
            instant = date(year, month, 1)
            return instant.isoformat()[:7] if instant <= latest else None
        instant = date(year, month, day)
        return instant.isoformat() if instant <= latest else None
    except ValueError:
        return None


def raw_door_candidates(address, district):
    text = normalized_spelling(address)
    candidates = address_options(text, district)
    if not candidates and text.count('號') == 1:
        # A comma may introduce a floor or a list of floors. Strip that
        # suffix only when every token is a floor of this exact civic number.
        m = BUILDING_LEVELS.fullmatch(text)
        if m:
            candidates = address_options(m[1], district)
    return candidates


def conflicting_source(row, signatures, villages, latest):
    if (row['交易標的'] not in LEDGER['TARGETS'] or
        not re.fullmatch(r'土地\d+建物1車位\d+', row['交易筆棟數'])):
        return None
    candidates = raw_door_candidates(row['土地位置建物門牌'], row['鄉鎮市區'])
    doors = {d for d, _, _, village in candidates if d in signatures and
             (not village or village in villages.get(d, set()))}
    if len(doors) != 1:
        return None
    door = next(iter(doors))
    if len(signatures[door]) != 1:
        return None
    height, completed, kind = next(iter(signatures[door]))
    raw_height = re.fullmatch(r'([零〇一二兩三四五六七八九十百\d]+)[層樓]', normalized(row['總樓層數']))
    h = integer(raw_height[1]) if raw_height else None
    completion = known_completion(row['建築完成年月'], latest)
    source_kind = row['建物型態'].strip()
    changed = []
    if h and 1 <= h <= 100 and h != height:
        changed.append('總層數')
    if completion and not completed.startswith(completion):
        changed.append('完工日或年月')
    if source_kind.startswith(RESIDENTIAL) and source_kind != kind:
        changed.append('住宅型態')
    return (door, '、'.join(changed)) if changed else None


def check_raw(sales, sources, folders, latest, signatures, villages):
    needed = defaultdict(dict)
    for s in sales:
        if s.line in needed[s.source]:
            raise ValueError('Repeated A file/row')
        needed[s.source][s.line] = s
    ids = set()
    conflicts = defaultdict(list)
    for i, source in enumerate(sources):
        path = LEDGER['paths_for'](source['file'], folders)
        checked(path, source['sha256'])
        with path.open(encoding='utf-8-sig', newline='') as stream:
            records = csv.DictReader(stream)
            if next(records)['交易年月日'].lower() != 'transaction year month and day':
                raise ValueError(f'Unexpected A header in {path}')
            for n, row in enumerate(records, 3):
                veto = conflicting_source(row, signatures, villages, latest)
                if veto:
                    door, fields = veto
                    conflicts[door].append((source['file'], n, row['編號'], fields, row['總樓層數'],
                                            row['建築完成年月'], row['建物型態'], row['土地位置建物門牌']))
                s = needed[i].pop(n, None)
                if s is None:
                    continue
                s.serial = row['編號']
                contract = LEDGER['row_date'](row['交易年月日'], latest)
                evidence = LEDGER['building_evidence'](row, contract, latest)
                if (not s.serial or s.serial in ids or row['交易標的'] not in LEDGER['TARGETS']
                    or (s.district, s.address, s.floor_raw, s.kind, s.price, s.when) !=
                    (row['鄉鎮市區'], row['土地位置建物門牌'], row['移轉層次'], row['建物型態'],
                     LEDGER['number'](row['單價元平方公尺']), contract)
                    or evidence != (s.height_raw, s.completed, s.rule)):
                    raise ValueError(f'Market ledger differs from original A {path.name}:{n}')
                ids.add(s.serial)
            if n - 2 != source['rows'] or needed[i]:
                raise ValueError(f'Missing source rows in {path}')
    return conflicts


def existing(public, catalog_manifest):
    info = catalog_manifest['summary']
    catalog = json.loads(checked(public / info['json'], info['sha256']))
    claimed = set()
    locations = defaultdict(list)
    estimated = json.loads((public / 'estimated-positions.js').read_text(encoding='utf8')
                           .split('window.ESTIMATED_POSITIONS=', 1)[1].strip().removesuffix(';'))
    for c in catalog['communities'] + catalog['legacyCommunities']:
        district = c['district']
        for name in ('exactAddresses', 'parcelMatchedAddresses', 'primaryExactAddresses'):
            for address in c.get(name, []):
                claimed.update(option[0] for option in address_options(address, district))
        for r in [c, c.get('apiAlias') or {}, *c.get('registrationAliases', []),
                  *c.get('officialAddressAliases', [])]:
            addr = r.get('address') or ''
            claimed.update(option[0] for option in address_options(addr.removesuffix('等'), district))
        lat, lng = c.get('lat'), c.get('lon')
        match = estimated.get(c['id']) or {}
        if match.get('tier') == 'exact':
            claimed.update(option[0] for option in address_options(match['matched'], district))
            if not lat or not lng:
                lat, lng = match.get('lat'), match.get('lon')
        if lat and lng:
            h = c.get('householdEvidence') or {}
            date_parts = h.get('permitDate', '').split('/')
            permit_date = None
            if len(date_parts) == 3 and date_parts[0].isdigit():
                permit_date = '-'.join([str(int(date_parts[0]) + 1911), *date_parts[1:]])
            roads = {road_name(o[0], district) for addr in [c['address'].removesuffix('等'), *c.get('exactAddresses', [])]
                     for o in address_options(addr, district)}
            roads.discard(None)
            locations[district].append((round(lng, 7), round(lat, 7), permit_date, h.get('floor'), roads))
    for district, info in catalog_manifest['districts'].items():
        for rows in json.loads(checked(public / info['json'], info['sha256'])).values():
            for sale in rows:
                for door, *_ in address_options(sale['address'], district):
                    claimed.add(door)
                for label in ('parcelMatch', 'doorMatch'):
                    if sale.get(label, {}).get('door'):
                        claimed.add(sale[label]['door'].replace('臺', '台'))
    return claimed, locations, catalog['meta']['unitDoorplateSource']


def city_plates(path, keys, source):
    checked(path, source['sha256'])
    units, points, neighborhoods = defaultdict(list), defaultdict(set), defaultdict(set)
    with path.open(encoding='utf-8-sig', newline='') as stream:
        for line, row in enumerate(csv.DictReader(stream), 2):
            code = row['地址-行政區域代碼']
            if row['縣市別代碼'] != '67000' or not re.fullmatch(r'670(?:0[1-9]|[12]\d|3[0-7])00', code):
                continue
            d = DISTRICTS[int(code[3:5]) - 1]
            text = normalized_spelling(''.join(row[c] for c in PLATE_COLUMNS))
            parsed = parse_tail(text, d, integer)
            lower = basement(text)
            if lower:
                base = parse_tail(lower[0], d, integer)
                if base and base[0] == base[1]:
                    parsed = (base[0], base[0] + lower[2], lower[1])
            coord_door = parsed
            if not coord_door:
                # Even an unrecognized unit suffix can conflict with a proposed
                # base coordinate. Such a row can block a door, never prove one.
                base = CIVIC.fullmatch(text)
                if base:
                    coord_door = parse_tail(base[1] + base[2], d, integer)
            if not coord_door or coord_door[0] not in keys:
                continue
            door = coord_door[0]
            try:
                coord = float(row['橫座標[E 坐標]']), float(row['縱座標[N 坐標]'])
                if not all(math.isfinite(p) for p in coord):
                    coord = None
            except ValueError:
                coord = None
            village = normalized(row['村里']).replace('臺', '台')
            if parsed:
                units[parsed[1]].append((line, village))
            points[door].add(coord)
            neighborhoods[door].add(village)
    return units, points, neighborhoods


def nearby_city_plates(path, cells):
    """Check candidates against every municipal base door, including non-sales."""
    coincident = set()
    with path.open(encoding='utf-8-sig', newline='') as stream:
        for row in csv.DictReader(stream):
            try:
                xy = float(row['橫座標[E 坐標]']), float(row['縱座標[N 坐標]'])
                cx, cy = math.floor(xy[0]), math.floor(xy[1])
            except (ValueError, OverflowError):
                continue
            neighbors = [(p, d) for dx in (-1, 0, 1) for dy in (-1, 0, 1)
                         for p, d in cells.get((cx + dx, cy + dy), ()) if math.dist(xy, p) <= 1]
            if not neighbors:
                continue
            code = row['地址-行政區域代碼']
            if row['縣市別代碼'] != '67000' or not re.fullmatch(r'670(?:0[1-9]|[12]\d|3[0-7])00', code):
                continue
            text = normalized_spelling(''.join(row[c] for c in PLATE_COLUMNS))
            civic = CIVIC.fullmatch(text)
            if not civic:
                continue
            official_base = parse_tail(civic[1] + civic[2], DISTRICTS[int(code[3:5]) - 1], integer)
            if official_base:
                for _, door in neighbors:
                    if door != official_base[0]:
                        coincident.add(door)
    return coincident


def in_ring(x, y, ring):
    result = False
    for (x1, y1), (x2, y2) in zip(ring, ring[1:]):
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            result = not result
    return result


def in_district(x, y, geometry):
    rings = geometry['coordinates']
    polygons = rings if geometry['type'] == 'MultiPolygon' else [rings]
    return any(in_ring(x, y, outer) and not any(in_ring(x, y, hole) for hole in holes)
               for outer, *holes in polygons)


def neighboring_named(lng, lat, sale, locations):
    # A close point never establishes identity. Hold a coincident catalog
    # marker or a nearby site with independently matching permit date/height.
    road = road_name(sale.door, sale.district)
    for x, y, permit_date, height, roads in locations[sale.district]:
        matching_permit = (height, permit_date) == (sale.height, sale.completed)
        if matching_permit and road in roads:
            return True
        if abs(x - lng) > .0026 or abs(y - lat) > .0024:
            continue
        dist = math.hypot((x - lng) * 102300, (y - lat) * 110800)
        if dist <= 2 or matching_permit and dist <= 250:
            return True
    return False


def run(args):
    ledger = args.map / 'market-ledger'
    baseline = args.cohort_manifest or ledger / 'manifest.json'
    cohort_bytes = baseline.read_bytes()
    market = json.loads(cohort_bytes)
    active_market_bytes = (ledger / 'manifest.json').read_bytes()
    catalog_bytes = (args.map / 'data-manifest.json').read_bytes()
    manifest = json.loads(catalog_bytes)
    if json.loads(active_market_bytes)['communityVersion'] != manifest['version']:
        raise ValueError('Current market ownership and catalog are from different reviews')
    bounds_file = args.map / 'district-boundaries.js'
    boundary = bounds_file.read_text(encoding='utf8').split('window.DISTRICT_GEOJSON=', 1)[1].strip().removesuffix(';')
    areas = {f['properties']['name']: f['geometry'] for f in json.loads(boundary)['features']}
    claimed, locations, plate_source = existing(args.map, manifest)
    sales = cohort(args, baseline)
    readings = [address_options(s.address, s.district) for s in sales]
    keys = {door for opts in readings for door, *_ in opts}
    units, points, villages = city_plates(args.plates, keys, plate_source)
    signatures = defaultdict(set)
    for sale, opts in zip(sales, readings):
        for door, *_ in opts:
            signatures[door].add(sale.signature)
        if sale.owned:
            sale.disposition = '本輪已獨立核入具名社區'
            continue
        if not opts:
            sale.disposition = '原門牌解析或樓層戶別待核'
            continue
        if any(door in claimed for door, *_ in opts):
            sale.disposition = '既有名冊或社區明細已有同門牌，歸屬待核'
            continue
        verified = [(door, line) for door, full, floor, village in opts
                    if len(units.get(full, [])) == 1 and (floor is None or floor == sale.level)
                    for line, city_village in units[full] if not village or village == city_village]
        if not verified:
            sale.disposition = '市府完整成交門牌或戶別未唯一吻合'
        elif len(verified) > 1:
            sale.disposition = '門牌解析有多個官方候選'
        else:
            sale.door, sale.plate = verified[0]

    groups = defaultdict(list)
    for s in sales:
        if not s.disposition:
            groups[s.door].append(s)
    conflicts = check_raw(sales, market['sources'], args.raw, date.fromisoformat(market['latestBatch']),
                          signatures, villages)
    geocode = Transformer.from_crs(BASE_CRS, OUTPUT_CRS, always_xy=True)
    inverse = Transformer.from_crs(OUTPUT_CRS, BASE_CRS, always_xy=True)
    positions = {}
    shared_points = defaultdict(set)
    rendered_points = defaultdict(set)
    cells = defaultdict(list)
    for door, coords in points.items():
        for coord in coords:
            if coord:
                shared_points[coord].add(door)
                x, y = geocode.transform(*coord)
                if math.isfinite(x) and math.isfinite(y):
                    rendered_points[(round(x, 7), round(y, 7))].add(door)
                cells[math.floor(coord[0]), math.floor(coord[1])].append((coord, door))
    coincident = nearby_city_plates(args.plates, cells)
    for door, subset in groups.items():
        sample = subset[0]
        fail = ''
        coords = points[door]
        if len(signatures[door]) != 1:
            fail = '同門牌完工日、總層數或建物型態相衝'
        elif door in conflicts:
            fail = '其餘單棟 A 原檔所載同門牌高度、完工日期或住宅型態相衝'
        elif len(coords) != 1 or None in coords or len(villages[door]) != 1:
            fail = '同門牌戶政點位或村里有衝突、坐標缺漏'
        else:
            xy = next(iter(coords))
            lng, lat = geocode.transform(*xy)
            if not all(math.isfinite(v) for v in (lng, lat)) or not in_district(lng, lat, areas[sample.district]):
                fail = '門牌坐標未落在來源行政區圖界'
            elif max(abs(a - b) for a, b in zip(inverse.transform(lng, lat), xy)) > .01:
                raise ValueError(f'TWD97 inverse mismatch: {door}')
            elif (door in coincident or len(shared_points[xy]) > 1
                  or len(rendered_points[(round(lng, 7), round(lat, 7))]) > 1):
                fail = '與其他市府門牌點位重疊或相距一公尺內'
            elif neighboring_named(lng, lat, sample, locations):
                fail = '與既有社區點位重疊，或同路、鄰近同日同層使照，待核'
            else:
                positions[door] = round(lat, 7), round(lng, 7)
        for sale in subset:
            sale.disposition = fail or '門牌核實上圖'

    by_district = defaultdict(list)
    stats = Counter()
    for door, (lat, lng) in sorted(positions.items()):
        rows = groups[door]
        sample = rows[0]
        floors = {s.level for s in rows}
        prices = {s.level for s in rows if s.rule == '採計住宅單價' and s.price and s.price > 0}
        pairs = sum(((-1 if level == 1 else level - 1) in prices) for level in prices)
        marker = dict(id='door-' + sha(door.encode())[:16], district=sample.district, door=door,
                      lat=lat, lng=lng, completed=sample.completed, height=sample.height, type=sample.kind,
                      count=len(rows), floors=len(floors), pricedFloors=len(prices), adjacentPairs=pairs,
                      plateRow=sample.plate, refs=[[s.source, s.line] for s in rows],
                      plateRows=[s.plate for s in rows])
        by_district[sample.district].append(marker)
        stats.update(markers=1, rows=len(rows), observedDoorFloors=len(floors), pricedDoorFloors=len(prices),
                     priceRows=sum(s.rule == '採計住宅單價' and bool(s.price and s.price > 0) for s in rows),
                     adjacentPairs=pairs, doorsWithPairs=int(pairs > 0), doorsWithMultipleFloors=int(len(floors) >= 2))
    ids = [m['id'] for ds in by_district.values() for m in ds]
    reasons = Counter(s.disposition for s in sales)
    if ('' in reasons or sum(reasons.values()) != len(sales) or len(set(ids)) != len(positions)
        or reasons['門牌核實上圖'] != stats['rows']):
        raise ValueError('Door dispositions do not reconcile')
    named = reasons['本輪已獨立核入具名社區']
    unresolved = len(sales) - named - stats['rows']
    reconciliation = dict(cohortRows=len(sales), namedCommunityRows=named, doorMapRows=stats['rows'],
                          unresolvedRows=unresolved)
    by_area = defaultdict(Counter)
    for s in sales:
        status = ('namedCommunityRows' if s.owned else 'doorMapRows'
                  if s.disposition == '門牌核實上圖' else 'unresolvedRows')
        by_area[s.district]['cohortRows'] += 1
        by_area[s.district][status] += 1
    if active_market_bytes != (ledger / 'manifest.json').read_bytes() or catalog_bytes != (args.map / 'data-manifest.json').read_bytes():
        raise ValueError('Current market or community manifest changed during this run')
    out = args.output or args.map / 'door-buildings'
    out.mkdir(parents=True, exist_ok=True)
    districts = {}
    for district in sorted(by_district):
        records = by_district[district]
        content = encode(records)
        digest = sha(content)
        filename = f'{DISTRICTS.index(district) + 1:02d}-{digest[:12]}.json'
        write_asset(out / filename, content)
        districts[district] = dict(file=filename, count=len(records), rows=sum(m['count'] for m in records), sha256=digest)
    cohort_digest = sha(cohort_bytes)
    snapshot = 'cohort-sale-manifest-' + cohort_digest[:12] + '.json'
    write_asset(out / snapshot, cohort_bytes)
    out_manifest = dict(schema=1, sourceClass='municipal-doorplate-114', asOf=market['latestBatch'],
                        cohortRows=len(sales), cohortDoors=len({s.cohort_door for s in sales}),
                        cohortIdentities=len({(s.cohort_door, s.signature) for s in sales}),
                        officialARows=market['count'], cohortUnlinkedARows=market['unlinkedRows'],
                        cohortManifestSha256=cohort_digest, cohortManifestFile=snapshot,
                        marketManifestSha256=sha(active_market_bytes), catalogManifestSha256=sha(catalog_bytes.replace(b'\r\n', b'\n')),
                        boundarySha256=sha(bounds_file.read_bytes()), plateSource={**plate_source, 'dataset': DATASET,
                        'downloadUrl':plate_source['url'].replace('/Resource/', '/File/DirectDownload/')
                                      + '?fileName=' + quote('114年臺南市門牌坐標資料'),
                        'crs':'TWD97 / TM2 zone 121 (EPSG:3826) → EPSG:4326','published':'2026-01-14','updated':'2026-07-16',
                        'note':'戶政機關依相對門牌位置人工點位，僅供定位參考。'},
                        marketSource=market['sourceHome'], summary=stats, reconciliation=reconciliation,
                        districtReconciliation={d:by_area[d] for d in sorted(by_area)},
                        reasons=dict(reasons.most_common()),
                        note='依內政部 A 檔逐筆核實單一建物、樓層、完工日、建物型態與市府完整門牌。每點代表可查成交的門牌；不同門牌可能屬同一建物或社區。未確認社區名稱。refs 記錄市場原檔索引與紀錄列，plateRows 依序對應市府 114 年門牌 CSV 列，首筆資料為第 2 列。', districts=districts)
    if args.audit:
        args.audit.parent.mkdir(parents=True, exist_ok=True)
        with args.audit.open('w', encoding='utf-8-sig', newline='') as f:
            writer = csv.writer(f)
            writer.writerow(['A來源檔', 'A原檔列', 'A編號', '行政區', '原地址', '核驗門牌', '市府114年CSV列', '分流'])
            for s in sales:
                writer.writerow([market['sources'][s.source]['file'], s.line, s.serial, s.district,
                                 s.address, s.door, s.plate or '', s.disposition])
        with args.audit.with_name(args.audit.stem + '-source-conflicts.csv').open('w', encoding='utf-8-sig', newline='') as f:
            writer = csv.writer(f)
            writer.writerow(['候選門牌', 'A來源檔', 'A原檔列', 'A編號', '相衝欄位', '總樓層', '完工年月日', '建物型態', '原地址'])
            for door, refs in sorted(conflicts.items()):
                writer.writerows([[door, *ref] for ref in refs])
    write_asset(out / 'manifest.json', encode(out_manifest), immutable=False)
    print(json.dumps(dict(cohort=len(sales), districts=len(districts), **stats, reasons=reasons), ensure_ascii=False))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--map', type=Path, required=True)
    parser.add_argument('--raw', action='append', type=Path, required=True)
    parser.add_argument('--plates', type=Path, required=True)
    parser.add_argument('--cohort-manifest', type=Path)
    parser.add_argument('--output', type=Path)
    parser.add_argument('--audit', type=Path)
    run(parser.parse_args())
