import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {run} from './tower-browser.mjs';
import {interpret} from '../tainan-map/tower/intent.js';
const read=path=>readFileSync(path,'utf8').trim().split(/\r?\n/).filter(l=>l.includes('｜')).map(l=>l.trim().split('｜'));
const given=read(process.argv[2]||'C:/Users/user/homego-ai-router/ask/qa-tower.answer.txt'),extra=read(new URL('tower-language.txt',import.meta.url));
assert.equal(given.length,40);assert.equal(extra.length,60);
assert.equal(new Set([...given,...extra].map(a=>a[1])).size,100);
for(const [q,n] of Object.entries({'八百萬':800,'預算八百五':850,'八百左右':800,'800w':800,'1,250萬':1250,'預算一千二':1200,'八百零五萬':805,'一千兩百五十萬':1250})){
  assert.equal(interpret(q).amount,n);
}
await run(async({base,browser})=>{
  const p=await browser.newPage({reducedMotion:'reduce'});
  let requests=0;
  p.on('request',()=>requests++);
  await p.goto(base+'/tainan-map/tower/?door=door-b3a7b10c75452ee6');
  await p.waitForSelector('#question');await p.waitForLoadState('networkidle');
  const start=requests;
  for(const list of [given,extra]){
    const replies=await p.evaluate(qs=>qs.map(q=>{
      document.querySelector('#question').value=q;
      document.querySelector('#inquiry').requestSubmit();
      const box=document.querySelector('#answer');
      return [box.dataset.intent,box.innerText,document.querySelector('#basis').innerText,!document.querySelector('#advisor').hidden];
    }),list.map(q=>q[1]));
    const failed=[],wrongNone=[];
    replies.forEach(([kind,text,proof,advisor],i)=>{
      const match=list[i][0]===kind&&!!text&&!/NaN|undefined/.test(text)&&(kind==='none'?text.startsWith('這裡沒有這項資料')&&advisor&&!proof:proof.includes('筆成交')&&!advisor);
      if(!match){failed.push(i+1);if(list[i][0]==='none')wrongNone.push(i+1)}
    });
    console.log({total:list.length,matched:list.length-failed.length,failed,none:list.filter(x=>x[0]==='none').length,wrongNone});
    assert(list.length-failed.length>=(list===given?38:54));assert.equal(wrongNone.length,0);
  }
  await p.waitForTimeout(150);assert.equal(requests,start);console.log('External/HTTP questions: 0');await p.close();
});
