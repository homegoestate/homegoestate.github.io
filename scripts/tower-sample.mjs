// Deterministic shuffle without replacement. Run batches 1 through 5 separately.
import assert from 'node:assert/strict';
import {run,tower} from './tower-browser.mjs';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import '../tainan-map/floor-sales.js';
import '../tainan-map/address-floors.js';
const read=name=>JSON.parse(readFileSync(resolve(tower,'..',name)));
const doors=read('door-buildings/manifest.json'),ledger=read('market-ledger/manifest.json'),buyers=read('buyer-comparisons/manifest.json');
const list=Object.values(doors.districts).flatMap(entry=>read('door-buildings/'+entry.file));
const batch=Number(process.argv[2]||1);
assert(Number.isInteger(batch)&&batch>=1&&batch<=5);
let seed=Number(process.argv[3]||20261226);
console.log({batch,seed});
for(let i=list.length-1;i>0;i--){
  seed=seed*16807%2147483647;
  const j=Math.floor(seed/2147483647*(i+1));
  [list[i],list[j]]=[list[j],list[i]];
}
const sample=list.slice((batch-1)*40,batch*40);
const expected=new Map(),fmt=new Intl.NumberFormat('zh-TW',{maximumFractionDigits:4});
for(const district of new Set(sample.map(d=>d.district))){
  const subset=sample.filter(d=>d.district===district);
  const keys=new Set(subset.flatMap(d=>d.refs.map(r=>r.join('/'))));
  const refs=read('buyer-comparisons/'+buyers.districts[district].auditFile);
  const index=new Map();
  for(const part of ledger.districts[district].parts){
    for(const row of read('market-ledger/'+part.file)){
      const key=row[8]+'/'+row[9];
      if(keys.has(key))index.set(key,row);
    }
  }
  for(const d of subset){
    const sales=new Map();
    for(const [s,r] of d.refs){
      const key=s+'/'+r,row=index.get(key),audit=refs[d.id].find(a=>a[0]===s&&a[1]===r);
      const level=AddressFloors.identify(row,district).level;
      const per=AddressFloors.summarize([{level,row}],ledger).get(level).median;
      const net=audit[6]==='none'?row[4]:row[4]-row[13],area=audit[6]==='none'?row[6]:row[6]-row[14];
      const ok=per&&['separate','none'].includes(audit[6])&&!audit[8]&&!ledger.labels.flags[row[7]].includes('備註載車位、申報零車位')&&Math.abs(net/area-row[5])<=.50001;
      const raw=row[5]>0?(row[5]*3.305785124/10000).toFixed(2)+' 萬／坪':'原列單價未載';
      sales.set(key,{level,label:level>0?level+' 樓':'地下 '+(-level)+' 樓',
        date:row[0].startsWith('?')?'日期待核（'+row[0].slice(1)+'）':row[0].replaceAll('-','/'),
        address:row[1].normalize('NFKC'),unit:ok?per.toFixed(2)+' 萬／坪':'暫無單價可參考',raw:ok?null:raw,
        gross:row[4]>0?fmt.format(row[4]/10000)+' 萬':'總價未載',url:ledger.sources[s].url,source:ledger.sources[s].label+' · 原檔第 '+r+' 列 ↗'});
    }
    assert.equal(sales.size,d.count);expected.set(d.id,sales);
  }
}
await run(async({browser,base})=>{
  const page=await browser.newPage({viewport:{width:390,height:844},reducedMotion:'reduce'});
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  page.on('console',msg=>{if(msg.type()==='error')errors.push(msg.text())});
  let count=0,priced=0;
  for(const d of sample){
    await page.goto(base+'/tainan-map/tower/?door='+d.id);
    await page.waitForSelector('body[data-ready="3d"]',{timeout:6000});
    const sales=expected.get(d.id);
    const actual=await page.evaluate(()=>{
      const sel=document.getElementById('floor'),out=[];
      for(const option of sel.options){
        sel.value=option.value;
        sel.dispatchEvent(new Event('change'));
        for(const el of document.querySelectorAll('#sales .sale')){
          const text=s=>el.querySelector(s)?.textContent;
          const source=text('.source'),key=el.dataset.source+'/'+source.match(/原檔第 (\d+) 列/)[1];
          const excluded=text('.excluded');
          out.push([key,{level:Number(sel.value),label:text('div b'),date:text('time'),address:text('strong'),
            unit:text('.unit'),raw:excluded?(excluded.match(/原列單價 ([\d.]+ 萬／坪)/)?.[1]||'原列單價未載'):null,
            gross:text('.gross'),url:el.querySelector('a.source').href,source}]);
        }
      }
      return out;
    });
    for(const [key,fields] of actual){
      assert.deepEqual(fields,sales.get(key),d.id+' '+key);sales.delete(key);count++;if(fields.raw===null)priced++;
    }
    assert.equal(sales.size,0,d.id);
  }
  assert.equal(sample.length,40);assert.deepEqual(errors,[]);
  console.log({doors:sample.length,rows:count,priced,mismatches:0,errors:errors.length});await page.close();
});
