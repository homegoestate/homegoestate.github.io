// Fast, read-only consistency check. Operates without a server or browser.
import '../tainan-map/floor-sales.js';
import '../tainan-map/floor-gaps.js';
import {groupCommunity,selectGroup} from '../tainan-map/tower/community.js';
import {checkInventory} from './tower-outputs.mjs';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync,statSync} from 'node:fs';
import {createHash} from 'node:crypto';
const started=performance.now(),root=new URL('../tainan-map/',import.meta.url);
const path=p=>new URL(p,root),files=p=>readdirSync(path(p)),buffers=new Map();
function raw(p){
  if(!p.startsWith('tower/'))return readFileSync(path(p));
  if(!buffers.has(p))buffers.set(p,readFileSync(path(p)));
  return buffers.get(p);
}
const read=(p,hash)=>{
  const buf=raw(p);
  if(hash)assert.equal(createHash('sha256').update(buf).digest('hex'),hash,p+' digest');
  return JSON.parse(buf);
};
const output=p=>read('tower/'+p+'.json');
function checkDate(a,b){assert.equal(a,b,'3D / map date mismatch')}
function checkCount(a,b){assert.equal(a,b,'3D / map row count mismatch')}
function verify(){
  const doors=read('door-buildings/manifest.json'),map=read('data-manifest.json',doors.catalogManifestSha256);
  const asOf=map.asOf,stats=output('communities/stats'),entry=output('communities/entry');
  checkDate(doors.asOf,asOf);checkDate(stats.asOf,asOf);
  checkDate(read('market-ledger/manifest.json',doors.marketManifestSha256).latestBatch,asOf);
  checkDate(read('buyer-comparisons/manifest.json').asOf,asOf);
  checkCount(stats.catalog,map.catalogCount);checkCount(stats.total,map.transactionCount);
  checkCount(stats.active+stats.hidden+stats.height+stats.location+stats.noSales+stats.unlocated,stats.catalog);
  const mapIds=new Map(),published=new Map(output('published').map(d=>[Number(d.id.slice(1)),d]));let count=0;
  for(const [district,info] of Object.entries(map.districts)){
    const records=read(info.json,info.sha256);
    assert.equal(createHash('sha256').update(raw(info.gzip)).digest('hex'),info.gzipSha256,'district gzip');
    for(const [id,rows] of Object.entries(records)){
      assert(!mapIds.has(id)&&Array.isArray(rows));
      const item=published.get(entry[id]);
      if(item){
        const c=output('communities/'+entry[id]);
        const b=selectGroup(c,groupCommunity(c,rows),{},item.door,'residential');
        checkCount(item.count,b.rows.length);assert.equal(item.name,b.name);assert.equal(item.door,b.address);
      }
      mapIds.set(id,[district,rows.length]);count+=rows.length;
    }
  }
  checkCount(mapIds.size,map.catalogCount);checkCount(count,map.transactionCount);
  const codes=new Map();
  let activeRows=0;
  for(const [code,,district,height,n] of output('communities/search')){
    assert(Number.isSafeInteger(code)&&!codes.has(code));
    const c=output('communities/'+code);
    assert.equal(c.code,code);assert.equal(entry[c.id],code);assert.equal(c.district,district);
    assert.equal(c.floors,height);checkDate(c.asOf,asOf);
    assert.equal(mapIds.get(c.id)?.[0],district);checkCount(c.count,mapIds.get(c.id)?.[1]);checkCount(n,c.count);
    activeRows+=n;codes.set(code,c);
  }
  checkCount(activeRows,stats.assigned+stats.unplaced);checkCount(count-activeRows,stats.excluded);
  checkCount(codes.size,stats.active);checkCount(Object.keys(entry).length,stats.active);
  checkCount(files('tower/communities').filter(n=>/^\d+\.json$/.test(n)).length,stats.active);
  const known=new Map(),index=output('data/search'),search=new Map(index.map(b=>[b.id,b]));
  checkCount(index.length,search.size);
  for(const d of Object.values(doors.districts)){
    const source=read('door-buildings/'+d.file,d.sha256);
    checkCount(source.length,d.count);let rows=0;
    for(const b of source){
      checkCount(b.refs.length,b.count);checkCount(search.get(b.id)?.count,b.count);
      known.set(b.id,b.count);rows+=b.count;
    }
    checkCount(rows,d.rows);
  }
  checkCount(search.size,doors.summary.markers);checkCount(known.size,doors.summary.markers);
  const seen=new Set(),demo=new Map();
  let doorRows=0;
  for(const file of files('tower/data')){
    if(file==='search.json')continue;
    const data=read('tower/data/'+file);
    if(data.id)demo.set(data.id,data.rows.length);
    for(const b of data.id?[data]:Object.values(data)){
      assert(!seen.has(b.id));seen.add(b.id);
      assert.equal(file,(data.id?b.id:b.id.slice(5,7))+'.json');
      checkDate(b.asOf,asOf);checkCount(b.rows.length,known.get(b.id));doorRows+=b.rows.length;
    }
  }
  checkCount(seen.size,known.size);checkCount(doorRows,doors.summary.rows);
  const picks=read('../scripts/tower-input/picks.json'),examples=output('examples'),pages=examples.concat(output('published'));
  assert.deepEqual(new Set(picks.map(d=>d.id)),new Set(demo.keys()));
  assert.deepEqual(examples.map(d=>d.id),picks.map(d=>d.id));checkCount(demo.size,24);
  const urls=output('urls');checkCount(pages.length,100);checkCount(new Set(urls).size,101);
  for(const item of pages){
    const name=item.slug;assert(/^(?:t[\da-f]{8}|c\d+)$/.test(name));
    if(item.name){assert(statSync(path('../scripts/tower-input/'+name+'.json.gz')).size>0);assert(codes.has(+item.id.slice(1)));assert(item.count<=codes.get(+item.id.slice(1)).count)}
    else checkCount(item.count,demo.get(item.id));
    const html=raw('tower/'+name+'/index.html').toString();
    assert(html.includes('資料截至 '+asOf.replaceAll('-','/'))&&html.includes('收錄 '+item.count+' 筆成交'),name+' stale page');
    assert(urls.includes(urls[0]+name+'/'));assert(statSync(path('tower/og/'+name+'.jpg')).size>10000);
  }
  checkCount(checkInventory(raw),codes.size+3*published.size);
  return {asOf,catalog:mapIds.size,communityRows:count,active:codes.size,activeRows,doors:seen.size,doorRows,pages:pages.length};
}
try{
  const result=verify();
  console.log(JSON.stringify({...result,elapsedMs:Math.round(performance.now()-started)}));
}catch(error){
  console.error('tower-check FAILED — '+(error.code||'check')+' '+error.message.split('\n')[0]);
  process.exitCode=1;
}
