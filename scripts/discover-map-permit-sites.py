"""Discover unlinked A sales on previously reviewed named permit sites.

With the current batch and map:
  python discover-map-permit-sites.py --batch INPUT --map MAP --permits PERMIT_CSVS
    --doors MUNICIPAL_PLATES --land SEASON_LAND --land ARCHIVE_LAND --output candidates.json

Pass --raw DIR (repeatable) for primary A CSVs stored outside the batch.
The default reviews the most recent A file. Repeat --source FILE.csv for specific
quarters/archives. Results are evidence for human review. The catalog, the A
ledger and permit-site-cases.json are never modified by this command. If a new
use permit or different case is introduced, verify its register row, distinct
registered sale anchor and competing permits before adding it to the case list.
"""
import argparse
from collections import defaultdict
import hashlib
import json
from pathlib import Path
import runpy

import map_door_review as doors
import map_permit_site_review as review


def read(path):
    return json.loads(path.read_bytes())


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def discover(args):
    m = read(args.map/'data-manifest.json')
    ledger = read(args.ledger_manifest or args.map/'market-ledger/manifest.json')
    catalog_path = args.map/m['summary']['json']
    if digest(catalog_path) != m['summary']['sha256']:
        raise ValueError('Catalog hash mismatch')
    summary = read(catalog_path)
    groups = []
    for info in m['districts'].values():
        path = args.map/info['json']
        if digest(path) != info['sha256']:
            raise ValueError('Community transaction shard hash mismatch')
        groups.append(read(path))
    communities = {c['id']:c for c in summary['communities']}
    owned = {r['transactionId'] for group in groups for rows in group.values() for r in rows}
    builder = runpy.run_path(str(args.batch/'build_catalog.py'))
    sources = {s['file']:s for s in ledger['sources']}
    builder['source_manifest'] = lambda:sources
    source_names = set(args.source or [ledger['sources'][-1]['file']])
    if not source_names <= sources.keys():
        raise ValueError('The selected file is not in the current official A manifest')
    raw_dirs = [*(args.raw or []), args.batch/'raw',builder['INPUT_SALES_ROOT']]
    def primary(name):
        files = [folder/name for folder in raw_dirs if (folder/name).is_file()]
        if not files or any(digest(file) != sources[name]['sha256'] for file in files):
            raise ValueError('Missing official primary A CSV or digest mismatch: '+name)
        return files[0]
    if digest(args.doors) != summary['meta']['unitDoorplateSource']['sha256']:
        raise ValueError('Municipal doorplate hash mismatch')
    for item in summary['meta']['householdDataset']['sourceFiles']:
        if digest(args.permits/Path(item['file']).name) != item['sha256']:
            raise ValueError('Municipal permit file drift')
    integer = builder['chinese_integer']
    claimed,_,_,permit_ids = doors.source_index(summary['communities'],groups,integer)
    selected = review.cases()
    lookup = defaultdict(list)
    published_ids = {tid for case in selected.values() for tid in case['reviewedSales']}
    for cid,case in selected.items():
        c = communities[cid]
        h = c['householdEvidence']
        lookup[c['district'],h['permitDate'].replace('/','')].append(cid)
        case['reviewedSales'] = []
    # Source receipts include the registration anchor batches and the current
    # candidate. Older seasons without official land attachments are unreviewable.
    land_sources = []
    by_name = {}
    needed_files = source_names | {case['permitAnchor']['sourceFile'] for case in selected.values()}
    for name in sorted(needed_files):
        token = name.removeprefix('moi-season-').removesuffix('.csv')
        receipt = summary['meta']['parcelSaleSources'].get(token)
        if not receipt:
            continue
        filename = token+('-land' if token.startswith('moi-') else '')+'.csv'
        candidates = [folder/filename for folder in args.land if (folder/filename).is_file()]
        if not candidates:
            continue
        if any(digest(path) != receipt['sha256'] for path in candidates):
            raise ValueError('Official land attachment hash mismatch: '+filename)
        source = (token,primary(name),candidates[0])
        land_sources.append(source)
        by_name[name] = source
    skipped = sorted(source_names-by_name.keys())
    potentials = []
    for name in sorted(source_names-set(skipped)):
        _,path,land = by_name[name]
        if digest(path) != sources[name]['sha256']:
            raise ValueError('Official A digest mismatch: '+name)
        open_sales = defaultdict(list)
        for line,raw in doors.csv_rows(path):
            tid = raw.get('編號')
            if tid in owned or not tid:
                continue
            row = builder['normalized_row'](raw)
            for cid in lookup[row['鄉鎮市區'],row['建築完成年月']]:
                c = communities[cid]
                count,opts = review.sale_options(row,c,integer)
                if count and opts:
                    open_sales[tid].append((cid,count,opts))
        lots = defaultdict(list)
        for _,row in doors.csv_rows(land):
            if row['編號'] in open_sales:
                lots[row['編號']].append((row['土地位置'],row['地號']))
        for tid,choices in open_sales.items():
            for cid,count,opts in choices:
                c = communities[cid]
                site = doors.permit_lots(c['householdEvidence'],c['district'])
                if len(site) == count == len(lots[tid]) and set(lots[tid]) == site:
                    potentials.append((tid,cid,opts))
    plates,_ = doors.plate_lookup(args.doors,{o[0] for _,_,opts in potentials for o in opts},integer) if potentials else ({},{})
    matches = defaultdict(set)
    for tid,cid,opts in potentials:
        anchor = selected[cid]['permitAnchor']
        valid = [door for door,unit,_,v in opts if len(plates[unit]) == 1 and (not v or plates[unit][0][1] == v)]
        if len(valid) != 1:
            continue
        door = valid[0]
        if (not claimed.get(door,set())-{cid} and door != anchor['door'] and review.street(door)
                and review.street(door) == review.street(anchor['door'])):
            matches[tid].add(cid)
    for tid,cids in matches.items():
        if len(cids) == 1:
            selected[next(iter(cids))]['reviewedSales'].append(tid)
    # Independently re-read all dates, heights, original permits, anchor and
    # transaction lots, full unit plates and authority from the same raw files.
    checked = review.screen(summary,groups,builder,primary,land_sources,args.permits,args.doors,
                            claimed,permit_ids,selected)
    records = [dict(transactionId=tid,communityId=cid,communityName=communities[cid]['name'],
                    inReviewedCaseFile=tid in published_ids,evidence=proof) for tid,(cid,proof,_) in sorted(checked.items())]
    return dict(status='待逐筆覆核',batch=ledger['latestBatch'],requestedSources=sorted(source_names),
                missingLandSources=skipped,reviewedPermitCount=len(selected),candidates=records)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__,formatter_class=argparse.RawDescriptionHelpFormatter)
    for name in ('map','batch','doors','permits','output'):
        parser.add_argument('--'+name,required=True,type=Path)
    parser.add_argument('--land',type=Path,action='append',required=True)
    parser.add_argument('--source',action='append')
    parser.add_argument('--raw',type=Path,action='append',help='Directory of primary A CSVs (repeatable)')
    parser.add_argument('--ledger-manifest',type=Path,help='Override the A manifest to replay a dated prior snapshot')
    args = parser.parse_args()
    report = discover(args)
    args.output.write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf8')
    print('Candidate sales:',len(report['candidates']),'missing land sources:',report['missingLandSources'])
