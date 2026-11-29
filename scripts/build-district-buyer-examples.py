"""Rebuild the 37 district examples from published comparisons and original MOI CSVs.

    python scripts/build-district-buyer-examples.py --raw SEASON_DIR --raw CURRENT_DIR
    python scripts/build-district-buyer-examples.py --raw SEASON_DIR --raw CURRENT_DIR --check

Each district's denominators cover all its identifiable door records. Floor examples
are selected only from existing adjacent pairs. Ranking never inspects sale prices.
"""
import argparse
import csv
import json
import re
import runpy
from collections import Counter, defaultdict
from datetime import date
from decimal import Decimal
from pathlib import Path
from urllib.parse import urlencode


RULES = runpy.run_path(str(Path(__file__).with_name('build-buyer-comparisons.py')))
LEDGER_DATE = runpy.run_path(str(Path(__file__).with_name('build-map-market-ledger.py')))['row_date']
MAP = RULES['MAP']
require, load = RULES['require'], RULES['load']
iso, floor = RULES['iso'], RULES['floor']
DISTRICTS = RULES['DISTRICTS']
OTHER_USE = '其他用途及型態，未歸入住宅門牌'


def source_link(sources, index, record):
    source = sources[index]
    return dict(label=source['label'], url=source['url'], record=record)


def source_ref(sale):
    return sale['source']['index'], sale['source']['record']


def unit_wan(price):
    # Official integer NT$/m² to 萬元/坪. Keep unrounded differences for very small gaps.
    return round(price / 3025, 8)


def sale_summary(sale, sources):
    summary = {field:sale[field] for field in ('serial','floor','unitSuffix','date','grossTwd',
               'parkingTwd','netTwd','unitTwdPerM2','parkingCount','netM2','layout')}
    summary.update(unitWan=unit_wan(sale['unitTwdPerM2']), source=source_link(sources,*source_ref(sale)))
    return summary


def example_url(district, door, pair=None):
    fields = dict(view='doors', district=district, door=door)
    if pair:
        fields.update(a=pair['first']['serial'], b=pair['second']['serial'])
    return '?' + urlencode(fields)


def weak_conditions(pair, building, towers_unknown):
    a,b = pair['first'],pair['second']
    area_gap = abs(a['netM2'] - b['netM2']) / min(a['netM2'], b['netM2'])
    tests = [
        (building['origin'] == 'ledger', '僅有文字門牌，缺少點位或名冊交叉核對'),
        (towers_unknown, '名冊有多棟或棟數未載，實體棟號待核'),
        (not a['unitSuffix'], '未載戶尾，無法確認上下樓是否垂直對應'),
        (a['floor'] == 1, '涉及一樓，使用條件可能不同'),
        (pair['daysApart'] > 90, '成交相隔超過 90 天'),
        (area_gap > .01 + 1e-9, '扣車後面積差超過 1%'),
    ]
    return [reason for failed,reason in tests if failed]


def pair_rank(candidate):
    key, building, pair, reasons = candidate
    a,b = pair['first'],pair['second']
    days = pair['daysApart']
    # Prefer independent contract dates within a month, similar areas, recent
    # dates and a resolvable address. Same-day deals can be related transactions.
    area_gap = abs(a['netM2'] - b['netM2']) / min(a['netM2'], b['netM2'])
    recency = max(date.fromisoformat(a['date']), date.fromisoformat(b['date'])).toordinal()
    return (len(reasons), not bool(a['unitSuffix']), building['origin']=='ledger',
            not 0 < days <= 30, days > 90, area_gap > .001, -recency, days,
            area_gap, key, a['serial'], b['serial'])


def pair_summary(district, candidate, sources):
    key,building,pair,weakness = candidate
    a,b = pair['first'],pair['second']
    return dict(doorId=key, address=building['door'], url=example_url(district,key,pair),
                first=sale_summary(a,sources), second=sale_summary(b,sources),
                daysApart=pair['daysApart'], deltaUnitWan=unit_wan(b['unitTwdPerM2']-a['unitTwdPerM2']),
                criteria=pair['criteria'], limits=pair['limits'], weakReasons=weakness)


def verify_original_sale(sale, row):
    expected = dict(serial=row['編號'], address=row['土地位置建物門牌'], date=iso(row['交易年月日']),
                    floor=floor(row['移轉層次']), layout=''.join(row['建物現況格局-'+k]+k for k in ('房','廳','衛')),
                    partition=row['建物現況格局-隔間'], mainUse=row['主要用途'], buildingType=row['建物型態'],
                    parts=row['交易筆棟數'], target=row['交易標的'], note=row['備註'], parkingType=row['車位類別'].strip())
    require(all(sale[k]==v for k,v in expected.items()), f'Sale fields differ: {sale["serial"]}')
    choices = RULES['parsed'](row['土地位置建物門牌'],row['鄉鎮市區'])
    suffixes = set()
    for door,full,address_floor,_ in choices:
        if address_floor is None or address_floor==sale['floor']:
            suffix = re.search(r'樓之(\d+)$',full[len(door):])
            suffixes.add('之'+suffix[1] if suffix else '')
    require(sale['unitSuffix'] in suffixes, f'Floor/unit tail differs: {sale["serial"]}')
    parts = re.fullmatch(r'土地(\d+)建物1車位(\d+)',row['交易筆棟數'])
    car_count,kind,mode = RULES['parking_evidence'](row)
    require(parts and int(parts[1])>0 and car_count==sale['parkingCount'] and kind==sale['parkingType']
            and mode in ('none','separate') and row['交易標的'] in ('房地(土地+建物)','房地(土地+建物)+車位')
            and row['建物型態'].startswith(RULES['CIVIC_TYPES']) and row['主要用途'].strip() in RULES['USES']
            and not row['備註'].strip() and 1<=sale['floor']<=floor(row['總樓層數'])<=100
            and bool(iso(row['建築完成年月'])) and iso(row['建築完成年月'])<=sale['date'],
            f'Original fails single-sale criteria: {sale["serial"]}')
    cols = dict(areaM2='建物移轉總面積平方公尺', grossTwd='總價元', parkingTwd='車位總價元',
                parkingM2='車位移轉總面積平方公尺', unitTwdPerM2='單價元平方公尺')
    values = {}
    for key,col in cols.items():
        raw = row.get(col, row.get(col.replace('平方公尺','(平方公尺)')))
        require(raw is not None, f'Missing CSV column: {col}')
        values[key] = Decimal(raw or '0')
        precision = Decimal('.000001') if key in ('areaM2','parkingM2') else Decimal('1')
        require(Decimal(str(sale[key]))==values[key].quantize(precision), f'{key} differs: {sale["serial"]}')
    net = values['grossTwd'] - values['parkingTwd']
    net_area = values['areaM2'] - values['parkingM2']
    require(net > 0 and net_area > 0 and net==sale['netTwd'] and net_area.quantize(Decimal('.000001'))==Decimal(str(sale['netM2'])),
            f'Deduction differs: {sale["serial"]}')
    require(abs(net/net_area-values['unitTwdPerM2'])<=Decimal('.50001'), f'Unit price differs: {sale["serial"]}')


def collect_district(name, directory, part, audit, history, paired_sales, sources):
    buildings = part['buildings']
    require(buildings.keys()==audit.keys(), f'History inventory differs: {name}')
    counts = dict(doors=len(buildings), rows=0, eligible=0, strong=0, weak=0, strongDoors=0,
                  weakDoors=0, otherPairs=0, repeatPairs=0, unitPairs=0, unavailableDoors=0,
                  marketRows=0, unassignedRows=0, otherUseRows=0)
    by_status = {'strong':[], 'weak':[]}
    insufficient = []
    reason_counts, weak_counts = Counter(), Counter()
    for key,building in buildings.items():
        refs = audit[key]
        require(len(refs)==building['rows'] and sum(r[2]==0 for r in refs)==building['eligible'],
                f'Sale count differs: {key}')
        counts['rows'] += len(refs)
        counts['eligible'] += building['eligible']
        for src,record,reason,parts,car_count,car_type,mode,serial,note in refs:
            require(record not in history[src], f'Duplicate source: {src}/{record}')
            history[src][record] = (name,key,reason,parts,car_count,car_type,mode,serial,note)
        if building['status']=='unavailable':
            counts['unavailableDoors'] += 1
            require(not building['shownCount'] and not building.get('detailFile'), f'Unexpected pairs: {key}')
            if refs:
                reason_counts[building['reason']] += 1
                insufficient.append((key,building,refs))

    paired_doors = {k for k,b in buildings.items() if b['shownCount']}
    seen_doors = set()
    for file,digest in part['detailHashes'].items():
        for key,detail in load(directory / file,digest).items():
            building = buildings[key]
            require(key not in seen_doors and building['detailFile']==file, f'Duplicate detail: {key}')
            seen_doors.add(key)
            pairs = detail['pairs']
            require(len(pairs)==building['shownCount']==building['pairCount'], f'Pair count differs: {key}')
            towers_unknown = any(part['communityNotes'][cid].get('registryBuildingCount')!=1 for cid in building['communityIds'])
            seen_status,seen_pairs = set(),set()
            for pair in pairs:
                a,b = pair['first'],pair['second']
                identity = a['serial'],b['serial']
                require(len(set(identity))==2 and identity not in seen_pairs, f'Duplicate pair: {key}, {identity}')
                seen_pairs.add(identity)
                classification = RULES['classify_pair'](a,b,building['origin'],towers_unknown)
                require(classification and classification[0]==pair['type'] and classification[1]==pair['quality']==pair['status']
                        and classification[2]==a and classification[3]==b and classification[4]==pair['daysApart'],
                        f'Pair classification differs: {key}, {identity}')
                for sale in (a,b):
                    src,record = source_ref(sale)
                    link = history[src].get(record)
                    require(link and link[:3]==(name,key,0) and link[7]==sale['serial'],
                            f'Pair source not admitted: {key}, {identity}')
                    require(paired_sales.setdefault((src,record),sale)==sale, f'Conflicting source: {src}/{record}')
                if pair['type']!='adjacent':
                    counts[pair['type']+'Pairs'] += 1
                    counts['otherPairs'] += 1
                    continue
                status = 'strong' if pair['quality']=='comparable' else 'weak'
                reasons = weak_conditions(pair,building,towers_unknown)
                require(bool(reasons)==(status=='weak') and b['floor']==a['floor']+1, f'Floor evidence differs: {key}')
                weak_counts.update(reasons)
                seen_status.add(status)
                counts[status] += 1
                by_status[status].append((key,building,pair,reasons))
            for status in seen_status:
                counts[status+'Doors'] += 1
    require(seen_doors==paired_doors, f'Missing details: {name}')
    result = dict(district=name, counts=counts, period={'from':None,'to':None,'pendingRows':0},
                  strong=None, weak=None, insufficient=None, absent={})
    for status in ('strong','weak'):
        if by_status[status]:
            key = result['strong']['doorId'] if status=='weak' and result['strong'] else None
            choices = [x for x in by_status[status] if x[0]!=key] or by_status[status]
            winner = min(choices,key=pair_rank)
            result[status] = pair_summary(name,winner,sources)

    reason,door_count = reason_counts.most_common(1)[0] if reason_counts else ('',0)
    if insufficient:
        # Use a common, locally evidenced reason. Prefer multiple original
        # transactions to demonstrate why their existence alone isn't sufficient.
        choices = [x for x in insufficient if x[1]['reason']==reason]
        key,building,refs = min(choices,key=lambda x:(not 1<len(x[2])<=5,
                                                      x[1]['origin']=='ledger', len(x[2]), x[0]))
        result['insufficient'] = dict(doorId=key,address=building['door'],url=example_url(name,key),
                                      rows=len(refs),eligible=building['eligible'],reason=reason)
    result['commonInsufficient'] = dict(reason=reason, doors=door_count) if door_count else None
    shortage = f'本區 {counts["doors"]:,} 個盤點門牌、{counts["eligible"]:,} 筆通過單筆核對。'
    if door_count:
        shortage += f'其中 {door_count:,} 個有成交的門牌列為「{reason}」。'
    if counts['weak'] and not counts['strong']:
        limitation,n = weak_counts.most_common(1)[0]
        shortage = f'本區有 {counts["weak"]:,} 組較弱相鄰成交，其中 {n:,} 組{limitation}。'
    elif counts['strong'] and not counts['weak']:
        shortage = f'本區現有的 {counts["strong"]:,} 組相鄰成交都達到較強條件。'
    for status in ('strong','weak'):
        label = '較強' if status=='strong' else '較弱'
        result['absent'][status] = '' if result[status] else f'本區{label}相鄰成交 0 組。'+shortage
    result['absent']['insufficient'] = '' if result['insufficient'] else '本區沒有可用原列說明的不足門牌。'
    return result


def audit_csvs(districts, sources, raw_dirs, history, paired_sales, unassigned, as_of, reasons):
    examples = {d['insufficient']['doorId']:d['insufficient'] for d in districts.values() if d['insufficient']}
    best_refs, district_rows = {}, Counter()
    unique_serials = set()
    found_pairs = 0
    snapshot = date.fromisoformat(as_of)
    for index,source in enumerate(sources):
        path = next((p/source['file'] for p in raw_dirs if (p/source['file']).is_file()),None)
        require(path and RULES['sha'](path.read_bytes())==source['sha256'], f'Missing or changed original: {source["file"]}')
        assigned = 0
        included = 0
        with path.open(encoding='utf-8-sig',newline='') as stream:
            reader = csv.DictReader(stream)
            require(next(reader)['交易年月日'].lower()=='transaction year month and day', f'CSV header: {path}')
            for record,row in enumerate(reader,3):
                if row['交易標的'] not in RULES['TARGETS']:
                    continue
                included += 1
                serial,name = row['編號'],row['鄉鎮市區']
                require(serial and serial not in unique_serials, f'Duplicate sale: {path.name}/{record}')
                unique_serials.add(serial)
                district_rows[name] += 1
                d = districts.get(name)
                if d:
                    d['counts']['marketRows'] += 1
                key = (index,record)
                ref = history[index].get(record)
                if ref is None:
                    require(key in unassigned, f'Unaccounted source: {key}')
                    if d:
                        d['counts']['otherUseRows' if unassigned[key]==OTHER_USE else 'unassignedRows'] += 1
                    continue
                assigned += 1
                require(key not in unassigned and d and (name,row['交易筆棟數'],*RULES['parking_evidence'](row),serial,row['備註'])
                        ==(ref[0],*ref[3:]), f'History fields differ: {path.name}/{record}')
                when = LEDGER_DATE(row['交易年月日'],snapshot)
                if not when.startswith('?'):
                    p = d['period']
                    p['from'] = min(p['from'] or when,when)
                    p['to'] = max(p['to'] or when,when)
                else:
                    d['period']['pendingRows'] += 1
                    when = None
                if key in paired_sales:
                    verify_original_sale(paired_sales[key],row)
                    found_pairs += 1
                if ref[1] in examples:
                    ex = examples[ref[1]]
                    rank = (reasons[ref[2]]==ex['reason'], bool(when), not source['file'].startswith('moi-current-'),
                            when or '',record)
                    if ref[1] not in best_refs or rank>best_refs[ref[1]]:
                        best_refs[ref[1]] = rank
                        ex.update(source=source_link(sources,index,record),date=when,
                                  scope=row['移轉層次'].strip() or '移轉層次未載',serial=serial,
                                  rowReason=reasons[ref[2]])
            require(record-2==source['rows'] and included==source['included'] and assigned==len(history[index]),
                    f'Original row count differs: {path.name}')
    require(found_pairs==len(paired_sales) and best_refs.keys()==examples.keys(), 'Missing original examples')
    return len(unique_serials),district_rows


def build(site, raw_dirs):
    directory = site/'buyer-comparisons'
    manifest = load(directory/'manifest.json')
    market = load(site/'market-ledger/manifest.json',manifest['marketManifestSha256'])
    require(set(manifest['districts'])==set(DISTRICTS) and manifest['sources']==market['sources'],
            'Districts or sources differ')
    history, paired_sales, districts = defaultdict(dict),{},{}
    for name,meta in manifest['districts'].items():
        part = load(directory/meta['file'],meta['sha256'])
        audit = load(directory/meta['auditFile'],meta['auditSha256'])
        d = collect_district(name,directory,part,audit,history,paired_sales,manifest['sources'])
        require(d['counts']['doors']==meta['count'] and d['counts']['unavailableDoors']==meta['status'].get('unavailable',0),
                f'District denominator differs: {name}')
        districts[name] = d
    unassigned = {}
    for reason,refs in load(directory/manifest['unassignedFile'],manifest['unassignedSha256']).items():
        for row in refs:
            key = tuple(row)
            require(key not in unassigned, f'Duplicate unresolved row: {key}')
            unassigned[key] = reason
    total_rows,market_counts = audit_csvs(districts,manifest['sources'],raw_dirs,history,paired_sales,unassigned,
                                          manifest['asOf'],manifest['auditReasons'])
    for name,d in districts.items():
        c = d['counts']
        require(c['rows']+c['unassignedRows']+c['otherUseRows']==c['marketRows']==market['districts'][name]['count'],
                f'District original denominator differs: {name}')
    totals = {key:sum(d['counts'][key] for d in districts.values()) for key in next(iter(districts.values()))['counts']}
    require((totals['doors'],totals['rows'],totals['eligible']) == tuple(manifest['totals'][k] for k in ('buildings','rows','eligible')),
            'City door denominators differ')
    require(totals['strong']==manifest['pairTypes']['adjacent/comparable'] and totals['weak']==manifest['pairTypes']['adjacent/reference']
            and totals['strong']+totals['weak']+totals['otherPairs']==manifest['totals']['pairs'], 'City pair counts differ')
    unknown = sum(count for name,count in market_counts.items() if name not in districts)
    require(unknown==market['unknownDistrict'] and totals['marketRows']+unknown==total_rows==market['count']
            and totals['rows']+len(unassigned)==total_rows, 'City original denominator differs')
    return dict(schema=1,asOf=manifest['asOf'],coverage=market['coverage'],sourceHome=manifest['sourceHome'],
                sourceCount=len(manifest['sources']),totals=totals,marketRows=total_rows,unknownDistrictRows=unknown,
                pairedOriginalRows=len(paired_sales),districts=list(districts.values()))


if __name__=='__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--map',type=Path,default=MAP)
    parser.add_argument('--raw',type=Path,action='append',required=True)
    parser.add_argument('--check',action='store_true')
    args = parser.parse_args()
    output = args.map/'buyer-examples.json'
    data = build(args.map,args.raw)
    encoded = (json.dumps(data,ensure_ascii=False,separators=(',',':'),allow_nan=False)+'\n').encode()
    if args.check:
        require(output.read_bytes()==encoded,'buyer-examples.json differs from the original-data reconstruction')
    else:
        output.write_bytes(encoded)
    print(json.dumps(dict(districts=len(data['districts']),sourceFiles=data['sourceCount'],
                          pairedOriginalRows=data['pairedOriginalRows'],marketRows=data['marketRows'],
                          unknownDistrictRows=data['unknownDistrictRows'],totals=data['totals']),ensure_ascii=False))
