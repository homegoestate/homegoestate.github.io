import {run,tower} from './tower-browser.mjs';
import {readFileSync,statSync} from 'node:fs';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
const demos=JSON.parse(readFileSync(resolve(tower,'examples.json')));
const mode=process.argv[2]||'open';
const errors=[];
await run(async({browser,base})=>{
  const page=await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:2,isMobile:true,hasTouch:true});
  page.on('pageerror',err=>errors.push(err.message));
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text())});
  const client=await page.context().newCDPSession(page);
  await client.send('Network.setCacheDisabled',{cacheDisabled:true});
  await page.addInitScript(()=>{
    const draw=WebGL2RenderingContext.prototype.drawArrays;
    window.paints=[];
    WebGL2RenderingContext.prototype.drawArrays=function(...args){
      if(args[2]===3)window.paints.push(performance.now());
      return draw.apply(this,args);
    };
  });
  async function open(d){
    await page.goto(base+'/tainan-map/tower/?door='+d.id,{timeout:7500});
    await page.waitForFunction(()=>document.body.dataset.ready==='3d',null,{timeout:6000});
    return page.evaluate(()=>{
      const all=[...performance.getEntriesByType('navigation'),...performance.getEntriesByType('resource')];
      const bytes=all.reduce((s,e)=>s+e.transferSize,0);
      const ms=Math.round(performance.getEntriesByName('tower-visible')[0].startTime);
      if(!paints.length||bytes<30000)throw Error('invalid metrics');
      return {bytes,ms};
    });
  }
  if(mode==='open'){
    let worst=0,slowest=0;
    for(const d of demos.slice(Number(process.argv[3]||0),Number(process.argv[4]||24))){
      const {bytes,ms}=await open(d);
      console.log(d.door,bytes,ms);worst=Math.max(worst,bytes);slowest=Math.max(slowest,ms);
    }
    await page.goto(base+'/tainan-map/tower/');
    await page.waitForLoadState('networkidle');
    const landingBytes=await page.evaluate(()=>[...performance.getEntriesByType('navigation'),...performance.getEntriesByType('resource')].reduce((s,e)=>s+e.transferSize,0));
    console.log({maxBytes:worst,maxVisibleMs:slowest,landingBytes});assert(worst<=1500000&&landingBytes<=1500000&&slowest<4000);
  }else if(mode==='touch'){
    await open(demos[0]);
    await page.waitForTimeout(120);
    assert.equal(await page.locator('#orbit').innerText(),'暫停環繞');
    const box=await page.locator('#scene').boundingBox(),x=box.x+box.width/2,y=box.y+box.height/2;
    const marker=async()=>Math.abs(parseFloat(await page.locator('#tag').evaluate(el=>el.style.top))-50);
    const start=await marker();
    const touch=(type,delta)=>client.send('Input.dispatchTouchEvent',{type,touchPoints:delta?[{x:x-delta,y,id:1},{x:x+delta,y,id:2}]:[]});
    await touch('touchStart',45);
    for(let i=47;i<=63;i+=2)await touch('touchMove',i);
    await touch('touchEnd',0);await page.waitForTimeout(150);
    const end=await marker();
    assert(end>start*1.12);assert.equal(await page.locator('#orbit').innerText(),'自動環繞');
    const count=await page.evaluate(()=>paints.length);
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate(()=>paints.length),count);
    console.log({start,end,autoStopped:true});
  }else if(mode==='drag'){
    const bySize=d=>statSync(resolve(tower,'around',d.id+'.json')).size;
    const largest=[...demos].sort((a,b)=>bySize(b)-bySize(a))[0];
    const cases=process.argv[3]===undefined?[demos[0],largest]:demos.slice(+process.argv[3],Number(process.argv[4]||24));
    for(const d of cases){
      await open(d);
      const box=await page.locator('#scene').boundingBox();
      const x=box.x+box.width/2,y=box.y+box.height/2;
      await page.mouse.move(x,y);await page.mouse.down();
      const t=performance.now();let moves=0;
      while(performance.now()-t<2600){
        await page.mouse.move(x+Math.sin((performance.now()-t)/240)*130,y);moves++;
      }
      await page.mouse.up();
      const metrics=await page.evaluate(()=>{
        const last=paints.at(-1),frames=paints.filter(t=>t>=last-2200);
        const elapsed=last-frames[0];
        return {elapsed:Math.round(elapsed),frames:frames.length,fps:+((frames.length-1)*1000/elapsed).toFixed(2)};
      });
      console.log(d.door,{moves,...metrics});assert(metrics.elapsed>1800&&metrics.fps>=30);
    }
  }else if(mode==='memory'){
    const data=[];
    for(const d of demos.slice(0,10)){
      await open(d);await page.locator('#orbit').click();
      await client.send('HeapProfiler.collectGarbage');
      const heap=await client.send('Runtime.getHeapUsage'),dom=await client.send('Memory.getDOMCounters');
      data.push({MB:+((heap.usedSize+heap.backingStorageSize)/1e6).toFixed(3),documents:dom.documents,nodes:dom.nodes,listeners:dom.jsEventListeners});
    }
    console.table(data);
    assert(data.some((r,i)=>i&&data[i-1].MB>r.MB));assert(data[9].MB<data[0].MB+5&&data[9].documents<=data[0].documents+1);
  }else throw Error('open | drag | memory | touch');
  console.log({errors});assert.deepEqual(errors,[]);await page.close();
});
