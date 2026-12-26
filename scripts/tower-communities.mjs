import {readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {runInNewContext} from 'node:vm';
import assert from 'node:assert/strict';
import '../tainan-map/floor-sales.js';
import '../tainan-map/floor-gaps.js';
import {groupCommunity,displayName} from '../tainan-map/tower/community.js';
const root=new URL('../tainan-map/',import.meta.url),dir=new URL('tower/communities/',root);
mkdirSync(dir,{recursive:true});
function save(name,obj){
  const file=new URL(name+'.json',dir),text=JSON.stringify(obj)+'\n';
  if(!existsSync(file)||readFileSync(file,'utf8')!==text)writeFileSync(file,text);
}
function read(path,sha){
  const bytes=readFileSync(new URL(path,root));
  if(sha)assert.equal(createHash('sha256').update(bytes).digest('hex'),sha);
  return JSON.parse(bytes);
}
const m=read('data-manifest.json'),catalog=read(m.summary.json,m.summary.sha256),asOf=m.asOf;
assert.equal(asOf,catalog.meta.asOf);
const window={};
runInNewContext(readFileSync(new URL('estimated-positions.js',root),'utf8'),{window});
const hiddenSource=readFileSync(new URL('app.js',root),'utf8').match(/const HIDDEN_DUPLICATES\s*=\s*new Set\(\[([^\]]*)\]\)/);
assert(hiddenSource,'Check the atlas duplicate filter');
const hidden=new Set([...hiddenSource[1].matchAll(/['"](community-(?:registry-)?\d+)['"]/g)].map(m=>m[1]));
assert.equal(hidden.size,hiddenSource[1].split(',').filter(s=>s.trim()).length);
assert.equal(catalog.meta.periods.all.start,'2012-08-01');
assert.equal(catalog.meta.periods.all.end,asOf);
const entry={},sources={},list=[],stats={catalog:m.catalogCount,total:0,hidden:0,height:0,location:0,noSales:0,unlocated:0,active:0,assigned:0,unplaced:0,excluded:0,estimated:0};
for(const s of catalog.meta.sources)if(s.file&&s.usedForStatistics!==false&&s.url.startsWith('https://plvr.land.moi.gov.tw/'))
  sources[s.file]={label:s.file.replace('moi-season-','').replace('.csv',''),url:s.url};
const codes=new Set();
for(const [district,communities] of Object.entries(Object.groupBy(catalog.communities,c=>c.district))){
  const file=m.districts[district],db=file?read(file.json,file.sha256):{};
  for(const c of communities){
    const rows=db[c.id]||[];
    stats.total+=rows.length;
    // The summary counts only dated, in-period records. Retain every original row here.
    const code=Number(c.sourceId)+(c.id.startsWith('community-registry-')?1000000:0);
    assert(Number.isInteger(code)&&!codes.has(code));codes.add(code);
    let {lon,lat}=c;
    const est=window.ESTIMATED_POSITIONS[c.id];
    let tier='';
    if(est&&!(lon>119&&lat>21)){lon=est.lon;lat=est.lat;tier=est.tier}
    const meta={code,id:c.id,name:c.name,district,asOf,floors:Number(c.floors),buildingCount:c.buildingCount,lon:+lon,lat:+lat,tier,count:rows.length};
    for(const field of ['primaryExactAddresses','exactAddresses','verifiedDoorAddresses','parcelMatchedAddresses','registrySourceId']){
      if(c[field]?.length||typeof c[field]==='number')meta[field]=c[field];
    }
    const {doors,unplaced}=groupCommunity(meta,rows);
    const assigned=doors.flatMap(d=>d.rows);
    assert.equal(assigned.length+unplaced.length,rows.length);
    const reason=hidden.has(c.id)?'hidden':!(Number.isInteger(meta.floors)&&meta.floors>0&&meta.floors<=150)?'height':
      !(lon>119&&lon<122&&lat>21&&lat<26)?'location':!rows.length?'noSales':!assigned.length?'unlocated':'';
    if(reason){stats[reason]++;stats.excluded+=rows.length;continue}
    stats.active++;stats.assigned+=assigned.length;stats.unplaced+=unplaced.length;
    if(tier)stats.estimated++;
    for(const r of [...assigned,...unplaced])assert(sources[r.source]&&r.record,'missing source '+r.source);
    entry[c.id]=code;
    save(code,meta);
    list.push([code,displayName(c.name),district,meta.floors,rows.length,doors.map(d=>d.address),c.name]);
  }
}
assert.equal(stats.total,m.transactionCount);
assert.equal(stats.catalog,stats.active+stats.hidden+stats.height+stats.location+stats.noSales+stats.unlocated);
save('entry',entry);save('sources',sources);save('search',list);save('stats',{asOf,...stats});
console.log(stats);
