// Run the new, reserved 40 separately. Report wrong subjects and abstentions separately.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {homedir} from 'node:os';
import {join,resolve} from 'node:path';
import {run,tower} from './tower-browser.mjs';
import {interpret} from '../tainan-map/tower/intent.js';
const reserved=process.argv.includes('--unseen');
const local=name=>new URL(name,import.meta.url);
const files=[1,2,3].map(i=>join(homedir(),'homego-ai-router','ask','qa-tower'+(i>1?'-'+i:'')+'.answer.txt'));
files.push(local('tower-language.txt'));
if(reserved)files.push(local('tower-unseen.txt'));
const sets=files.map(path=>readFileSync(path,'utf8').split(/\r?\n/).filter(line=>line.includes('｜')).map(s=>s.trim().split('｜')));
assert.equal(new Set(sets.flat().map(t=>t[1])).size,reserved?220:180);
const digest=createHash('sha256');
for(const f of ['intent.js','facts.js','records.js'])digest.update(readFileSync(resolve(tower,f)));
const stats={classifier:digest.digest('hex'),results:[],errors:[],outgoing:0};
if(reserved)stats.unseen=createHash('sha256').update(readFileSync(files.at(-1))).digest('hex');
for(const [q,n] of Object.entries({'八百萬':800,'預算八百五':850,'八百左右':800,'800w':800,'1,250萬':1250,'預算一千二':1200,'八百零五萬':805,'一千兩百五十萬':1250,'预算九百五够买几楼':950,'budget 850W':850}))assert.equal(interpret(q).amount,n);
await run(async({base,browser})=>{
  const p=await browser.newPage({viewport:{width:390,height:844},reducedMotion:'reduce'});
  p.on('pageerror',()=>stats.errors.push('page'));
  p.on('console',m=>{if(m.type()==='error')stats.errors.push('console')});
  await p.goto(base+'/tainan-map/tower/?door=door-b3a7b10c75452ee6');
  await p.waitForSelector('#question');await p.waitForLoadState('networkidle');
  p.on('request',()=>stats.outgoing++);
  for(const i of reserved?[4]:[0,1,2,3]){
    const set=sets[i];assert.equal(set.length,i===3?60:40);
    const answers=await p.evaluate(qs=>qs.map(q=>{
      const $=id=>document.getElementById(id);
      $('question').value=q;$('inquiry').requestSubmit();
      const answer=$('answer'),kind=answer.dataset.intent,text=answer.innerText,advisor=!$('advisor').hidden;
      const evidence=$('basis').innerText,suggestions=$('suggest').childElementCount;
      const valid=!!text&&!/NaN|undefined/.test(text)&&(kind==='none'?
        text.startsWith('這裡沒有這項資料')&&advisor&&!!$('advisor').href&&!evidence:
        kind==='uncertain'?text.startsWith('我不確定你想問哪一項')&&!text.includes('沒有這項資料')&&!advisor&&!evidence&&[2,3].includes(suggestions):
        evidence.includes('筆成交')&&!advisor);
      return [kind,valid];
    }),set.map(t=>t[1]));
    const result={name:['one','two','three','extra','unseen'][i],total:set.length,correct:0,none:0,wrongTopic:0,wrongNone:0,unsure:0,falseNoData:0,failures:[]};
    answers.forEach(([k,valid],j)=>{
      const expected=set[j][0];assert(valid,'invalid UI feedback '+j);
      if(expected==='none')result.none++;
      if(k===expected){result.correct++;return}
      if(k==='uncertain')result.unsure++;
      else if(k==='none')result.falseNoData++;
      else {result.wrongTopic++;if(expected==='none')result.wrongNone++}
      result.failures.push([j+1,expected,k]);
    });
    stats.results.push(result);
    if(result.correct<[40,38,38,57,34][i]||result.wrongNone>(reserved?1:0)||(reserved&&result.wrongTopic>2))process.exitCode=1;
  }
  if(!reserved){
    for(const q of ['？','屋齡跟日照呢','車站距離和單價最低的樓層','日照和車站呢']){
      await p.fill('#question',q);await p.press('#question','Enter');
      assert.equal(await p.getAttribute('#answer','data-intent'),'uncertain');
      const options=p.locator('#answer + #suggest button');assert([2,3].includes(await options.count()));
      await options.first().click();assert((await p.innerText('#basis')).includes('筆成交'));
    }
    stats.clarifications=4;
  }
  await p.waitForTimeout(120);await p.close();
});
console.log(JSON.stringify(stats));
assert.equal(stats.outgoing,0);assert.deepEqual(stats.errors,[]);
