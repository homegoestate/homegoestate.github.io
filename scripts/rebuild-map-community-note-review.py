"""Replay community price eligibility from published identities and original MOI CSVs.

Run with --raw DIR (repeat for different local source archives). A saved
--baseline data-manifest.json lets --check reproduce the same public bytes
from the previous release. The full catalog builder uses the same note rules.
"""
import argparse
import csv
import gzip
import hashlib
import json
import math
import statistics
from collections import Counter,defaultdict
from pathlib import Path

from map_transaction_notes import apply_note, check_stored_relationship, PRICE_NOTE, VERSION


def read(path):
    return json.loads(path.read_bytes())


def sha(data):
    return hashlib.sha256(data).hexdigest()


def encode(obj):
    return json.dumps(obj,ensure_ascii=False,separators=(',',':'),allow_nan=False).encode()


def check(valid, message):
    if not valid:
        raise ValueError(message)


def unpack(site,entry):
    raw = (site/entry['json']).read_bytes()
    zipped = (site/entry['gzip']).read_bytes()
    check(sha(raw)==entry['sha256'] and sha(zipped)==entry['gzipSha256'] and gzip.decompress(zipped)==raw,
          'Corrupt baseline asset: '+entry['json'])
    return json.loads(raw)


def pack(site,stem,obj,verify):
    raw = encode(obj)
    name = 'data/'+stem+'-'+sha(raw)[:12]+'.json'
    zipped = gzip.compress(raw,compresslevel=9,mtime=0)
    for asset,content in ((name,raw),(name+'.gz',zipped)):
        path = site/asset
        if path.exists():
            prior=path.read_bytes()
            if asset.endswith('.gz'):
                check(gzip.decompress(prior)==raw,'Immutable gzip differs: '+asset)
                zipped=prior
            else:
                check(prior==content,'Immutable JSON differs: '+asset)
        else:
            check(not verify,'Missing rebuilt asset: '+asset)
            path.write_bytes(content)
    return dict(json=name,gzip=name+'.gz',sha256=sha(raw),gzipSha256=sha(zipped),bytes=len(raw),gzipBytes=len(zipped))


def joined_hash(catalog,groups):
    for c in catalog['communities']:
        c['transactions']=groups[c['district']][c['id']]
    digest=sha(b'window.PILOT_DATA = '+encode(catalog)+b';\n')
    for c in catalog['communities']: del c['transactions']
    return digest


def check_sources(groups,sources,paths):
    wanted=defaultdict(dict)
    for district,group in groups.items():
        for cid,rows in group.items():
            for tx in rows:
                file,line=tx['sourceRow'].rsplit('/',1)[-1].split(':')
                check(int(line) not in wanted[file],'Two communities claim one source row')
                wanted[file][int(line)]=(district,cid,tx)
    counts,notes,changes=Counter(),Counter(),[]
    applies=Counter()
    for name,refs in wanted.items():
        path=next((p/name for p in paths if (p/name).is_file()),None)
        check(path and sha(path.read_bytes())==sources[name]['sha256'],'Missing or changed official CSV '+name)
        checked=0
        with path.open(encoding='utf-8-sig',newline='') as stream:
            for line,row in enumerate(csv.DictReader(stream),2):
                if line not in refs: continue
                checked+=1
                district,cid,t=refs[line]
                note=(row.get('特殊交易備註','')+' '+row.get('備註','')).strip()
                check(t['transactionId']==row['編號'] and district==row['鄉鎮市區'] and t['notes']==note
                      and (t['priceWan'] or 0)==float(row['總價元'] or 0)/10000,'Mismatch '+name+':'+str(line))
                t['saleTarget']=row['交易標的']
                t['saleParts']=row['交易筆棟數']
                check(t['saleTarget'] in ('房地(土地+建物)','房地(土地+建物)+車位','建物','車位','土地'),'Unrecognized target: '+t['saleTarget'])
                old,unit=t['eligible'],t['unitWan']
                if old:
                    area=float(row['建物移轉總面積平方公尺'])
                    parking=float(row.get('車位移轉總面積平方公尺',row.get('車位移轉總面積(平方公尺)')) or 0)
                    gross=float(row['總價元'])
                    car_price=float(row['車位總價元'] or 0)
                    check(math.isclose(unit,(gross-car_price)/(area-parking)*3.305785/10000,rel_tol=1e-12),
                          'Stored unit price differs from original '+name+':'+str(line))
                check_stored_relationship(t)
                reasons=apply_note(t)
                counts['sourceRows']+=1
                if reasons:
                    counts['reasonsPresent']+=1
                    applies.update(reasons)
                if old and not t['eligible']:
                    counts['removed']+=1
                    notes.update(reasons)
                    changes.append(dict(district=district,communityId=cid,serial=t['transactionId'],source=name,
                                        record=line,date=t['date'],address=t['address'],target=t['saleTarget'],
                                        note=note,grossTwd=int(row['總價元']),previousUnit=unit,reasons=reasons))
        check(checked==len(refs),'Original rows missing in '+name)
    return dict(counts=dict(counts),sourceFiles=len(wanted),allReasonsWithOverlap=dict(applies),
                excludedReasonsWithOverlap=dict(notes),changes=changes)


def reprice(s,rows):
    subset=[t for t in rows if t['date'] and s['startDate']<=t['date']<=s['endDate']]
    check(len(subset)==s['count'],'Sample denominator changed')
    v=[t['unitWan'] for t in subset if t['eligible']]
    enough=len(v)>=5
    for field,fn in [('Mean',statistics.mean),('Median',statistics.median),('Min',min),('Max',max)]:
        value=fn(v) if v else None
        s['sample'+field]=value
        s[field.lower()]=value if enough else None
    s.update(sampleStatus='sufficient' if enough else 'limited' if v else 'none',
             status='available' if enough else 'insufficient_samples',eligibleCount=len(v))


def recount(catalog,groups):
    communities=catalog['communities']
    agg=defaultdict(Counter)
    changes=[]
    for c in communities:
        rows=groups[c['district']][c['id']]
        for cat,periods in c['statsByCategory'].items():
            filtered=[r for r in rows if (r['propertyUse']=='residential' if cat=='all' else r['category']==cat)]
            for period,s in periods.items():
                old=s['eligibleCount']
                reprice(s,filtered)
                if old!=s['eligibleCount']:
                    changes.append((c['id'],cat,period,old,s['eligibleCount']))
                n=s['eligibleCount']
                agg[cat,period].update(matchedRows=s['count'],eligibleRows=n,communitiesWithSamples=int(n>0),communitiesWithFive=int(n>=5))
        for period,s in c['statsByPeriod'].items():
            fresh=c['statsByCategory'].get('all',{}).get(period)
            if fresh: s.update(fresh)
            else: check(s['count']==s['eligibleCount']==0,'Missing nonempty residential category')
        c['stats']=c['statsByPeriod']['all']
        c['missingPriceReason']='' if c['stats']['mean'] is not None else ('期間內有效樣本不足5筆' if c['stats']['eligibleCount']
                                    else '期間內無符合均價條件的住宅成交' if c['stats']['count'] else '期間內無可精確歸戶住宅成交')
    coverage=catalog['meta']['coverage']
    for cat,periods in coverage['categories'].items():
        for p,values in periods.items():
            for k in values: values[k]=agg[cat,p][k]
    for p in coverage['priceByPeriod']:
        coverage['priceByPeriod'][p]=agg['all',p]['communitiesWithFive']
        coverage['priceReferenceByPeriod'][p]=agg['all',p]['communitiesWithSamples']
    def summarize(record,cs):
        record['withPrice36m']=sum(c['statsByPeriod']['36m']['eligibleCount']>=5 for c in cs)
        record['withDefaultPrice']=sum(c['stats']['eligibleCount']>=5 for c in cs)
    summarize(coverage,communities)
    coverage['withoutPrice36m']=len(communities)-coverage['withPrice36m']
    for d in coverage['byDistrict']:
        summarize(d,[c for c in communities if (c['district'] or '行政區待核')==d['district']])
    if PRICE_NOTE not in catalog['meta']['priceRule']: catalog['meta']['priceRule']+=PRICE_NOTE
    return changes


def build(a):
    active=a.map/'data-manifest.json'
    before=active.read_bytes()
    baseline=read(a.baseline or active)
    catalog=unpack(a.map,baseline['summary'])
    groups={name:unpack(a.map,e) for name,e in baseline['districts'].items()}
    check(joined_hash(catalog,groups)==baseline['sourceDataSha256'],'Baseline joined catalog digest differs')
    check(not any(c['transactions'] for c in catalog['legacyCommunities']),'Legacy transactions require original-source review')
    sources={s['file']:s for s in catalog['meta']['sources'] if s.get('file')}
    report=check_sources(groups,sources,a.raw)
    report['changedContexts']=recount(catalog,groups)
    check(report['counts']['sourceRows']==baseline['transactionCount'],'Transaction denominator changed')
    manifest=dict(baseline)
    suffix='-'+VERSION
    if not manifest['version'].endswith(suffix): manifest['version']+=suffix
    manifest['sourceDataSha256']=joined_hash(catalog,groups)
    manifest['summary']=pack(a.map,'catalog',catalog,a.check)
    for i,(d,records) in enumerate(sorted(groups.items()),1):
        manifest['districts'][d]=pack(a.map,f'transactions-{i:02d}',records,a.check)
    out=json.dumps(manifest,ensure_ascii=False,indent=2).encode()
    check(active.read_bytes()==before,'Live manifest changed while rebuilding')
    if a.check:
        check(active.read_bytes().replace(b'\r\n',b'\n')==out,'Published manifest differs from reconstruction')
    else:
        pending=active.with_suffix('.note-review.tmp')
        pending.write_bytes(out)
        pending.replace(active)
    if a.report: a.report.write_bytes(json.dumps(report,ensure_ascii=False,indent=2).encode())
    print(json.dumps(dict(version=manifest['version'],files=report['sourceFiles'],**report['counts'],
                          changedContexts=len(report['changedContexts']),catalog=manifest['summary']['sha256'])))


if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--map',type=Path,default=Path(__file__).resolve().parents[1]/'tainan-map')
    p.add_argument('--raw',type=Path,action='append',required=True)
    p.add_argument('--baseline',type=Path)
    p.add_argument('--report',type=Path)
    p.add_argument('--check',action='store_true')
    build(p.parse_args())
