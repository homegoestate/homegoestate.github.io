// Compare each HTML body with the underlying floor records before comparing pages.
import {readFileSync,readdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import '../tainan-map/floor-sales.js';
import '../tainan-map/floor-gaps.js';
import {groupCommunity,selectGroup} from '../tainan-map/tower/community.js';
import {date,unit,floor,money,gap,escape as e} from '../tainan-map/tower/facts.js';
const root=new URL('../tainan-map/tower/',import.meta.url);
const raw=f=>readFileSync(new URL(f,root)),read=f=>JSON.parse(raw(f)),html=f=>raw(f+'index.html').toString();
const home=html(''),list=[...read('examples.json'),...read('published.json')],urls=read('urls.json');
const prefix='https://homegoestate.github.io/tainan-map/tower/',manifest=read('../data-manifest.json');
assert.equal(list.length,100);
assert.deepEqual(urls,[prefix,...list.map(d=>prefix+d.slug+'/')]);
assert.equal(new Set(urls).size,101);
assert.equal(readdirSync(new URL('og/',root)).filter(n=>n.endsWith('.jpg')).length,100);
const titles=new Set(),descs=new Set(),images=new Set(),texts=new Map(),groups=new Map(),sources=read('communities/sources.json');
let maxChars=0,maxDoor=0,maxNamed=0,rows=0,records=0;
function size(jpg){
  assert.equal(jpg.readUInt16BE(0),0xffd8);
  for(let offset=2;offset<jpg.length-8;){
    assert.equal(jpg[offset],255);
    const code=jpg[offset+1];
    if(code===192||code===194)return [jpg.readUInt16BE(offset+7),jpg.readUInt16BE(offset+5)];
    if(code===218)break;
    offset+=2+jpg.readUInt16BE(offset+2);
  }
  throw Error('JPEG dimensions');
}
function building(item){
  if(!item.name)return read('data/'+item.id+'.json');
  const meta=read('communities/'+item.id.slice(1)+'.json'),district=meta.district;
  if(!groups.has(district))groups.set(district,read('../'+manifest.districts[district].json));
  return selectGroup(meta,groupCommunity(meta,groups.get(district)[meta.id]),sources,item.door,'residential');
}
for(const item of list){
  const b=building(item),id=item.slug,path=id+'/',page=html(path),url=prefix+path;
  const directory=item.name?home.split('id="addresses"')[0]:home.split('id="addresses"')[1];
  assert(directory.includes('href="'+path+'"'));
  assert(directory.split('href="'+path+'"')[0].split('<h3>').at(-1).startsWith(b.district+'</h3>'));
  const title=page.match(/<title>([^<]+)<\/title>/)[1],desc=page.match(/name="description" content="([^"]+)"/)[1];
  assert(title.includes(e(item.name||item.door))&&title.includes(b.district)&&desc.includes(e(item.door)));
  titles.add(title);descs.add(desc);maxChars=Math.max(maxChars,[...title.replace(/&\w+;/g,'x')].length);
  assert(page.includes('rel="canonical" href="'+url+'"')&&page.includes('property="og:url" content="'+url+'"'));
  assert(page.includes('property="og:image" content="'+prefix+'og/'+id+'.jpg"'));
  const pic=raw('og/'+id+'.jpg');
  assert.deepEqual(size(pic),[1200,630]);
  images.add(createHash('sha256').update(pic).digest('hex'));
  if(item.name)maxNamed=Math.max(maxNamed,pic.length);else maxDoor=Math.max(maxDoor,pic.length);
  const proof=page.match(/<section id="proof">([\s\S]*?)<\/section>/)[1];
  for(const text of [date(manifest.asOf),b.completed.slice(0,4)+' 年完工',b.rows.length+' 筆成交',gap(b).text,'內政部實價登錄買賣資料'])assert(proof.includes(text),id);
  const latest=[...proof.matchAll(/<li>(.*?)<\/li>/g)],floors=[...proof.matchAll(/<tr><th scope="row">(.*?)<\/tr>/g)];
  assert.equal(latest.length,5);assert.equal(floors.length,b.height);
  for(const [i,[,line]] of latest.entries()){
    const r=b.rows[i];
    for(const text of [date(r.date),floor(r.level),money(r.gross),r.unit?unit(r.unit):e(r.reason),e(b.sources[r.source].url),'第 '+r.record+' 列'])assert(line.includes(text),id+' sale '+i);
    records++;
  }
  for(const [i,[,line]] of floors.entries()){
    const n=b.height-i,sales=b.rows.filter(r=>r.level===n),r=sales.find(s=>s.unit);
    const fields=line.split(/<\/?t[hd]>/).filter(Boolean);
    assert.deepEqual(fields,[n+' 樓',String(sales.length),r?date(r.date):'—',r?r.unit.toFixed(2):sales.length?'不列入比較':'沒有紀錄'],id+' '+n);
    rows++;
  }
  const chars=Array.from(proof.replace(/<[^>]+>/g,'').replace(/[^\p{L}\p{N}]/gu,''));
  texts.set(id,new Set(chars.slice(3).map((_,i)=>chars.slice(i,i+4).join(''))));
}
assert.equal(titles.size,100);assert.equal(descs.size,100);assert.equal(images.size,100);
assert(maxChars<=26&&maxNamed<=80000&&maxDoor<=200000);
const scores=[];
for(const [a,x] of texts)for(const [b,y] of texts)if(a<b){
  let same=0;
  for(const key of x)if(y.has(key))same++;
  scores.push({a,b,jaccard:same/(x.size+y.size-same)});
}
assert.equal(scores.length,4950);
console.log(JSON.stringify({pages:list.length,links:urls.length,distinctTitles:titles.size,distinctDescriptions:descs.size,maxChars,
  images:images.size,maxNamed,maxDoor,records,rows,pairs:scores.length,top5:scores.sort((a,b)=>b.jaccard-a.jaccard).slice(0,5)}));
