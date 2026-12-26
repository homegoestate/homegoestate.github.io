import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {run,tower} from './tower-browser.mjs';
const read=f=>JSON.parse(readFileSync(resolve(tower,f)));
const named=read('published.json')[0],demo=read('examples.json')[1];
const list=read('communities/search.json'),item=list.find(c=>c[0]===Number(named.id.slice(1)));
const pictures=process.argv.includes('--pictures');
await run(async({base,browser})=>{
  const url=base+'/tainan-map/tower/',errors=[];
  const p=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,reducedMotion:'reduce'});
  p.setDefaultTimeout(6000);
  p.on('pageerror',e=>errors.push(e.message));
  p.on('console',e=>{if(e.type()==='error')errors.push(e.text())});
  p.on('response',r=>{if(r.status()>=400)errors.push(r.status())});
  const $=s=>p.locator(s),ready=async path=>{await p.goto(url+path);await $('body[data-ready="3d"]').waitFor()};
  async function shot(name){
    await p.waitForTimeout(100);
    if(pictures)await p.screenshot({path:resolve(tower,'test-'+name+'.png')});
    const pic=await $('#scene').screenshot();
    return p.evaluate(async src=>{
      const img=new Image();img.src=src;await img.decode();
      const c=document.createElement('canvas');c.width=img.width;c.height=img.height;
      const ctx=c.getContext('2d');ctx.drawImage(img,0,0);
      const rgba=ctx.getImageData(0,0,c.width,c.height).data;
      let sum=0;
      for(let i=0;i<rgba.length;i+=4)sum+=rgba[i]*.2126+rgba[i+1]*.7152+rgba[i+2]*.0722;
      return +(sum*4/rgba.length).toFixed(2);
    },'data:image/png;base64,'+pic.toString('base64'));
  }
  await ready('?door='+demo.id);
  assert.equal(await $('#sunclock').innerText(),'14:00');
  assert.equal(await $('#stage .map-credit').count(),1);
  const day=await shot('day'),slider=await $('#hour').boundingBox(),y=slider.y+slider.height/2;
  await p.mouse.move(slider.x+slider.width*.68,y);await p.mouse.down();
  await p.mouse.move(slider.x+slider.width*.2,y,{steps:8});await p.mouse.up();
  const morning=await shot('morning'),earlier=await $('#sunclock').innerText();
  await p.mouse.move(slider.x+slider.width*.2,y);await p.mouse.down();
  await p.mouse.move(slider.x+slider.width-1,y,{steps:12});await p.mouse.up();
  const night=await shot('night');
  assert(earlier<'12:00'&&Math.abs(day-morning)>2&&night<day*.7);
  assert((await $('#position').textContent()).includes('地平線下'));
  async function link(){
    await $('#share').click();const target=new URL(await $('#url').inputValue());
    assert.equal(target.searchParams.get('floor'),await $('#floor').inputValue());
    await $('#close').click();return target;
  }
  assert.equal((await link()).pathname,new URL(demo.slug+'/',url).pathname);
  for(const q of [item[6],item[1],named.door]){
    await p.goto(url);await $('body[data-ready="list"]').waitFor();
    await $('#query').fill(q);
    await $('#results a[href*="/'+named.slug+'/"]').first().click();
    await $('body[data-ready="3d"]').waitFor();
    assert.equal(await $('h1').innerText(),named.name);
    assert.equal(await $('#communityDoor').inputValue(),named.door);
    assert.equal(await $('.names a').count(),0);
  }
  const address=await $('#communityDoor').inputValue();
  await shot('named');
  await $('#save').click();
  const target=await link();assert.equal(target.searchParams.get('address'),address);
  assert.equal(target.pathname,new URL(named.slug+'/',url).pathname);
  await ready('?community='+item[0]);assert.equal((await link()).pathname,target.pathname);
  assert.equal(await $('#summaryCount').innerText(),'1');
  const multi=list.find(a=>a[5].length>=10);
  await ready('?community='+multi[0]);
  const addresses=await $('#communityDoor option').evaluateAll(options=>options.map(o=>o.value));
  assert.deepEqual(addresses,multi[5]);
  const next=addresses[1];
  await Promise.all([p.waitForURL(u=>u.searchParams.get('address')===next),$('#communityDoor').selectOption(next)]);
  await $('body[data-ready="3d"]').waitFor();
  assert.equal(await $('#communityDoor').inputValue(),next);
  await $('#save').click();assert.equal(await $('#summaryCount').innerText(),'2');
  const share=await link();assert.equal(share.searchParams.get('address'),next);
  await p.goto(share.href);await $('body[data-ready="3d"]').waitFor();
  assert.equal(await $('#communityDoor').inputValue(),next);
  assert.equal(await $('#floor').inputValue(),share.searchParams.get('floor'));
  await p.addInitScript(()=>{window.DecompressionStream=undefined;const get=HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext=function(type,...a){return type==='webgl2'?null:get.call(this,type,...a)}});
  await p.goto(share.href);await $('body[data-ready="2d"]').waitFor();
  assert.equal(await $('#communityDoor').inputValue(),next);assert(await $('#flat button').count()>0);
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({day,morning,earlier,night,searches:3,shares:4,bookmarks:2,options:addresses.length,flat:true,errors}));
  await p.close();
});
