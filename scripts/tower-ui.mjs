import assert from 'node:assert/strict';
import {run,tower} from './tower-browser.mjs';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
const width=Number(process.argv[2]||390);
const demos=JSON.parse(readFileSync(resolve(tower,'examples.json')));
const errors=[],offsite=[];
await run(async({browser,base})=>{
  const root=base+'/tainan-map/tower/';
  const page=await browser.newPage({viewport:{width,height:844},isMobile:width<851,hasTouch:true,reducedMotion:'reduce'});
  page.setDefaultTimeout(6000);
  page.on('console',msg=>{if(msg.type()==='error')errors.push(msg.text())});
  page.on('pageerror',e=>errors.push(e.message));
  let requests=0;
  await page.route('**/*',route=>{
    const url=route.request().url();
    if(!url.startsWith(base+'/')){offsite.push(url.split('?')[0]);return route.abort()}
    requests++;return route.continue();
  });
  // Avoid handing a test share or clipboard value to any outside app.
  await page.addInitScript(()=>{
    Object.defineProperty(navigator,'share',{value:async payload=>{window.received=payload}});
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.copied=text}}});
  });
  const $=s=>page.locator(s),click=s=>$(s).first().click(),text=s=>$(s).first().innerText();
  let checks=0,maxOverflow=0;
  async function layout(){
    const bad=await page.evaluate(()=>{
      const visible=el=>el.getClientRects().length>0;
      const min=[...document.querySelectorAll('a,button,input,select')].filter(visible)
        .filter(el=>el.getBoundingClientRect().height<43.95||el.getBoundingClientRect().width<43.95)
        .map(el=>[el.id||el.className||el.textContent.slice(0,20),el.getBoundingClientRect().width,el.getBoundingClientRect().height]);
      const small=[...document.querySelectorAll('body *')].filter(el=>visible(el)&&parseFloat(getComputedStyle(el).fontSize)<14&&el.innerText);
      return {overflow:document.documentElement.scrollWidth-innerWidth,min,small:small.map(el=>el.className)};
    });
    checks++;maxOverflow=Math.max(maxOverflow,bad.overflow);
    assert.deepEqual(bad,{overflow:0,min:[],small:[]},JSON.stringify(bad));
  }
  async function go(path='',mode='3d'){
    await page.goto(root+path);await $('body[data-ready="'+mode+'"]').waitFor();await layout();
  }
  await go('','list');assert.equal(await $('.tile').count(),24);
  await $('#query').fill('臺南市安平區建平七街５６０號');
  await $('#results a').first().waitFor();assert((await text('#results')).includes('560號'));
  await click('#results a');await $('body[data-ready="3d"]').waitFor();await layout();
  assert.equal(await text('#orbit'),'自動環繞');
  const before=await $('#floor').inputValue();
  await $('#scene').focus();await page.keyboard.press('ArrowUp');
  assert.equal(+(await $('#floor').inputValue()),+before+1);
  await page.keyboard.press('ArrowLeft');await page.keyboard.press('+');await page.keyboard.press('Home');
  await page.waitForTimeout(80);
  const box=await $('#scene').boundingBox();
  await page.touchscreen.tap(box.x+box.width/2,box.y+box.height/2);
  const picked=+(await $('#floor').inputValue());
  assert(picked>6&&picked<17,'touch pick '+picked);
  assert.equal(new URL(page.url()).searchParams.get('floor'),String(picked));
  await click('#look');await page.waitForFunction(()=>document.querySelector('#hint').textContent.includes('向外看'));
  const heading=await text('#heading');
  await click('#right');await page.waitForFunction(h=>document.querySelector('#heading').textContent!==h,heading);
  await click('#home');
  await click('[data-show=sun]');await click('[data-day="1"]');await layout();
  const summer=await text('#when');await click('[data-day="2"]');const winter=await text('#when');assert.notEqual(summer,winter);
  await $('#hour').press('End');assert((await text('#position')).includes('地平線下'));
  await $('#hour').press('Home');assert((await text('#dawn')).includes((await text('#when')).slice(-5)));
  await click('[data-show=near]');await layout();assert((await text('#near')).includes('直線'));
  await click('[data-place]');await $('#pin').waitFor();assert((await text('#pin')).includes('直線'));
  await click('#home');await click('[data-show=sales]');
  await $('#floor').selectOption('14');await click('#save');await click('#share');
  await click('#native');await click('#copy');
  assert(await page.evaluate(()=>window.received.url===window.copied&&new URL(window.copied).searchParams.get('floor')==='14'));
  await click('#make');await $('#preview').waitFor();
  const dimensions=await $('#preview').evaluate(async img=>{await img.decode();return [img.naturalWidth,img.naturalHeight]});
  assert.deepEqual(dimensions,[1080,1350]);await layout();
  await page.keyboard.press('Escape');
  await page.waitForLoadState('networkidle');
  const start=requests;
  for(const button of await $('#suggest button').all()){
    await button.click();assert((await text('#basis')).includes('筆成交'));
  }
  await $('#question').fill('預算 800 萬');await $('#question').press('Enter');assert((await text('#answer')).includes('800'));
  await $('#question').fill('未知問題 <script>');await $('#question').press('Enter');assert((await text('#answer')).startsWith('我不確定你想問哪一項'));
  assert(!await $('#advisor').isVisible());assert([2,3].includes(await $('#suggest button').count()));
  await click('#suggest button');assert((await text('#basis')).includes('筆成交'));
  await $('#question').fill('貸款可以幾成');await $('#question').press('Enter');assert(await $('#advisor').isVisible());
  assert.equal(requests,start,'questions must not trigger fetches');
  await go(demos[2].slug+'/?floor=6');await click('#save');await click('#suggest button:nth-child(6)');assert((await text('#answer')).includes('直線'));
  await go('?door='+demos[3].id);await click('#save');
  assert.equal(await $('#saved article').count(),3);await layout();
  await click('#up');await click('#save');assert((await text('#notice')).includes('三筆'));await click('[data-remove]');assert.equal(await $('#saved article').count(),2);
  await go('?door=door-a1ec54a394d4bfbb&floor=-2');assert.equal(await $('#floor').inputValue(),'-2');assert(await $('#look').isDisabled());
  assert((await text('.caption')).includes('這一帶的周邊圖資還沒加入'));
  await page.addInitScript(()=>{
    const native=HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext=function(type,...args){return type.startsWith('webgl')?null:native.call(this,type,...args)};
  });
  await go('?door='+demos[0].id,'2d');await click('#flat [data-level="14"]');assert.equal(await $('#floor').inputValue(),'14');
  assert(await $('.sale').count()>0);await layout();
  await go('?door=invalid','error');
  console.log({width,checks,maxOverflow,picked,summer,winter,dimensions,questions:8,offsite,errors});
  assert.deepEqual(offsite,[]);assert.deepEqual(errors,[]);await page.close();
});
