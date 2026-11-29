"""Replay reviewed MOI sales at other doors of single-building registered permits."""
from collections import defaultdict
import hashlib
import json
from pathlib import Path
import re

import map_door_review as doors
from map_parcel_review import DISTRICTS


def cases():
    return json.loads(Path(__file__).with_name('permit-site-cases.json').read_bytes())


def street(door):
    match = doors.CIVIC.fullmatch(door)
    return match[1] if match and not match[3] else None


def check_permits(folder, cases_by_id, communities, used_permits):
    """Require the full numbered site, no competing permit or related construction phase."""
    sites = defaultdict(set)
    originals = defaultdict(set)
    incomplete = defaultdict(set)
    source_rows = {}
    for path in sorted(folder.glob('*.csv')):
        for line, row in doors.csv_rows(path):
            key = doors.permit_key(row['執照號碼'])
            if not key:
                continue
            loc = doors.normalized(row['建築地點'])
            d = next((name for name in DISTRICTS if name in loc[:8]), '')
            lots = doors.permit_lots({'permitLocation': loc}, d) if d else set()
            if d and not lots:
                incomplete[d, row['發照日期'], row['地上層數']].add(key)
            for pair in lots:
                sites[d, *pair].add(key)
            original = doors.normalized(row['原領執照字號'])
            if original:
                originals[re.sub(r'-\d+(?=號?$)', '', original)].add(key)
            if key in used_permits:
                source_rows[path.name, line] = row
    shared = set().union(*(v for v in originals.values() if len(v) > 1))
    for cid, case in cases_by_id.items():
        c = communities[cid]
        h = c['householdEvidence']
        file, line = case['permitSourceRow'].rsplit('/',1)[1].split(':')
        row = source_rows[file, int(line)]
        key = doors.permit_key(case['permitNumber'])
        d = c['district']
        lots = doors.permit_lots(h,d)
        if (not lots or key in shared or not row['原領執照字號'].strip()
                or h['sourceRow'] != case['permitSourceRow'] or row['執照號碼'] != case['permitNumber']
                or row['發照日期'] != h['permitDate'] or int(row['地上層數']) != c['floors']
                or row['建築地點'] != h['permitLocation'] or h['floor'] != c['floors']
                or c['buildingCount'] != 1 or c['registrySourceId'] != case['registryId']
                or c.get('recordStatus') != 'official-registry' or used_permits[key] != {cid}
                or any(sites[d, *pair] != {key} for pair in lots)
                or incomplete[d, h['permitDate'], str(h['floor'])] - {key}):
            raise ValueError('Unverified or competing site for ' + cid)


def sale_options(row, community, integer):
    district = community['district']
    height = doors.FLOOR.fullmatch(doors.normalized(row['總樓層數']))
    floor = doors.FLOOR.fullmatch(doors.normalized(row['移轉層次']))
    count = re.fullmatch(r'土地(\d+)建物1車位\d+', row['交易筆棟數'])
    if (not count or row['交易標的'] not in doors.TARGETS or row['鄉鎮市區'] != district
            or not height or height[2] or integer(height[1]) != community['floors'] or not floor or floor[2]
            or not row['建物型態'].startswith(('華廈','住宅大樓','公寓','套房'))
            or row['建築完成年月'] != community['householdEvidence']['permitDate'].replace('/','')):
        return 0, []
    level = integer(floor[1])
    options = doors.options(row['土地區段位置或建物區門牌'],district,integer)
    return int(count[1]), [o for o in options if o[2] and o[2] == level and level <= community['floors']]


def screen(summary, groups, builder, primary, land_sources, permits_folder, plates_file, claimed, permit_ids, selected=None):
    selected = cases() if selected is None else selected
    catalog = {c['id']: c for c in summary['communities']}
    used = {doors.permit_key(case['permitNumber']): permit_ids[doors.permit_key(case['permitNumber'])]
            for case in selected.values()}
    check_permits(permits_folder, selected, catalog, used)
    wanted = {}
    for cid, case in selected.items():
        anchor = case['permitAnchor']
        if anchor['door'] not in catalog[cid]['primaryExactAddresses']:
            raise ValueError('Named register anchor moved: ' + cid)
        matches = [t for group in groups for t in group.get(cid,[]) if t['transactionId'] == anchor['transactionId']]
        if len(matches) != 1 or any(t.get('doorMatch') for t in matches):
            raise ValueError('Expected distinct, previously registered anchor for ' + cid)
        for tid in [anchor['transactionId'], *case['reviewedSales']]:
            if tid in wanted:
                raise ValueError('Repeated reviewed transaction ' + tid)
            wanted[tid] = cid
    integer = builder['chinese_integer']
    land_paths = {p.name:(token,path) for token,p,path in land_sources}
    prepared = {}
    for filename, source in doors.canonical_sources(builder['source_manifest']()):
        if filename not in land_paths:
            continue
        path = primary(filename)
        if hashlib.sha256(path.read_bytes()).hexdigest() != source['sha256']:
            raise ValueError('A source drift: ' + filename)
        token, land = land_paths[filename]
        rows = {}
        for n, raw in doors.csv_rows(path):
            tid = raw.get('編號')
            if tid not in wanted:
                continue
            c = catalog[wanted[tid]]
            r = builder['normalized_row'](raw)
            count,opts = sale_options(r,c,integer)
            if not count or not opts:
                raise ValueError('Sale and permit details disagree: '+tid)
            rows[tid] = (n,r,count,opts)
        if not rows:
            continue
        # A later archive can supersede a current snapshot. The outer builder
        # checks the official archive and records its actual attachment digest.
        known = summary['meta']['parcelSaleSources'].get(token)
        if known and hashlib.sha256(land.read_bytes()).hexdigest() != known['sha256']:
            raise ValueError('Land source drift: ' + token)
        attachments = defaultdict(list)
        for n, r in doors.csv_rows(land):
            if r['編號'] in rows:
                attachments[r['編號']].append((r['土地位置'], r['地號'], n))
        for tid,(n,r,count,opts) in rows.items():
            cid = wanted[tid]
            c = catalog[cid]
            lots = doors.permit_lots(c['householdEvidence'], c['district'])
            data = attachments[tid]
            if len(data) != count or len(lots) != count or {(s,k) for s,k,_ in data} != lots or tid in prepared:
                raise ValueError('Sale land attachments are not exactly this permit site: ' + tid)
            prepared[tid] = (cid, filename, n, token, opts, data, builder['digest'](r))
    if prepared.keys() != wanted.keys():
        raise ValueError('Missing permits or official sales for the reviewed batch')
    plates,_ = doors.plate_lookup(plates_file, {o[0] for p in prepared.values() for o in p[4]},integer)
    result = {}
    for tid, (cid, filename, line, token, opts, land, fingerprint) in prepared.items():
        case = selected[cid]
        anchor = case['permitAnchor']
        resolved = [(door,unit,plates[unit][0][0]) for door,unit,_,village in opts
                    if len(plates[unit]) == 1 and (not village or plates[unit][0][1] == village)]
        if len(resolved) != 1:
            raise ValueError('Unresolved municipal plate: ' + tid)
        door,unit,plate = resolved[0]
        if claimed.get(door,set()) - {cid} or street(door) != street(anchor['door']) or not street(door):
            raise ValueError('Conflicting or different registered street: ' + tid)
        numbers = [n for _,_,n in land]
        if tid == anchor['transactionId']:
            actual = dict(transactionId=tid,sourceFile=filename,sourceRow=line,door=door,fullAddress=unit,
                          officialPlateRow114=plate,landRows=numbers)
            if actual != anchor:
                raise ValueError('Official registered anchor no longer agrees: ' + tid)
            continue
        if door == anchor['door']:
            raise ValueError('Expected a different door on the reviewed site: ' + tid)
        proof = dict(rule='single-building-door',method='complete-permit-site',door=door,fullAddress=unit,
                     officialPlateRow114=plate,registryId=case['registryId'],permitNumber=case['permitNumber'],
                     permitSourceRow=case['permitSourceRow'],permitAnchor=anchor,sourceFile=filename,sourceRow=line,
                     landSource=token,landRows=numbers,parcels=[s+':'+k for s,k,_ in land])
        result[tid] = (cid,proof,fingerprint)
    return result
