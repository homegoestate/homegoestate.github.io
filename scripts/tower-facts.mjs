import {readFileSync,readdirSync} from 'node:fs';
import assert from 'node:assert/strict';
import {unpack} from '../tainan-map/tower/codec.js';
import {answer,prompts,booking} from '../tainan-map/tower/facts.js';
import {blocks,exposure,seasons} from '../tainan-map/tower/sun.js';
globalThis.window=globalThis;
await import('../tainan-map/environment-sun.js');
const base=new URL('../tainan-map/tower/',import.meta.url);
const read=path=>JSON.parse(readFileSync(new URL(path,base)));
const today='2026-12-26';
let tested=0,repeat=0,examples=0,checks=0,maxDifference=0,links=0;
for(const file of readdirSync(new URL('data/',base)).filter(f=>f!=='search.json')){
  const data=read('data/'+file);
  for(const b of data.id?[data]:Object.values(data)){
    unpack(b);
    const around=data.id?read('around/'+file):null;
    if(around){
      examples++;
      const days=seasons(b,today);
      assert.deepEqual(days,[today,'2026-06-21','2026-12-22']);
      for(const day of days){
        const lit=exposure(b,blocks(around),day),clear=exposure(b,[],day)(1);
        const original=MapSun.exposure(b.lat,b.lng,day,270,0);
        const diff=Math.abs(Number(clear.hours)*60-original.directMinutes);
        assert(diff<=8);maxDifference=Math.max(diff,maxDifference);
        for(let i=2;i<=b.height;i++)assert(+lit(i-1).hours<=+lit(i).hours);
        checks++;
      }
    }
    for(const q of prompts){
      const result=answer(b,q,'日照另測',around,today);
      assert(!result.unknown&&result.evidence&&!/NaN|undefined|Infinity/.test(result.text+result.evidence),b.id);
      if(q===prompts[7]&&b.pairs.some(p=>p.type==='repeat')){
        assert(result.text.includes('後一次總價'));repeat++;
      }
      tested++;
    }
    for(const pair of b.pairs){
      const url=new URL(booking(b,pair));
      const ctx=JSON.parse(new URLSearchParams(url.hash.slice(1)).get('map'));
      assert.equal(ctx.doorId,b.id);assert.equal(ctx.kind,pair.type);
      assert.equal(ctx.a.id,pair.first.serial);assert.equal(ctx.b.id,pair.second.serial);
      links++;
    }
  }
}
console.log({tested,repeat,examples,checks,maxDifferenceMinutes:maxDifference,links});
