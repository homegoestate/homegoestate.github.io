import {run,tower} from './tower-browser.mjs';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
const demos=JSON.parse(readFileSync(resolve(tower,'examples.json')));
demos.push(...JSON.parse(readFileSync(resolve(tower,'published.json'))));
mkdirSync(resolve(tower,'og'),{recursive:true});
mkdirSync(resolve(tower,'thumb'),{recursive:true});
await run(async({base,browser})=>{
  const errors=[];
  const page=await browser.newPage({reducedMotion:'reduce',viewport:{width:1280,height:900}});
  page.on('pageerror',err=>errors.push(err.message));
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text())});
  if(!Number(process.argv[2]||0)){
    await page.goto(base+'/tainan-map/og-image.png');
    const encoded=await page.evaluate(async()=>{
      const img=document.querySelector('img');await img.decode();
      if(img.naturalWidth!==1200||img.naturalHeight!==630)throw Error('directory image');
      const canvas=document.createElement('canvas');canvas.width=1200;canvas.height=630;
      canvas.getContext('2d').drawImage(img,0,0);
      return canvas.toDataURL('image/jpeg',.88).split(',')[1];
    });
    const jpeg=Buffer.from(encoded,'base64');assert(jpeg.length<=200000);
    writeFileSync(resolve(tower,'directory.jpg'),jpeg);
    console.log({sourceBytes:readFileSync(resolve(tower,'../og-image.png')).length,directoryBytes:jpeg.length});
  }
  let max=0,count=0;
  for(const item of demos.slice(Number(process.argv[2]||0),Number(process.argv[3]||100))){
    const html=readFileSync(resolve(tower,item.slug,'index.html'),'utf8');
    const b=item.name?null:JSON.parse(readFileSync(resolve(tower,'data',item.id+'.json')));
    for(const text of [item.name||item.door,item.completed.slice(0,4)+' 年完工',item.count+' 筆成交','地上 '+item.height+' 層','高低樓層比較',...(b?[b.asOf.replaceAll('-','/'),...b.rows.slice(0,5).map(r=>'第 '+r.record+' 列')]:[])])assert(html.includes(text),text);
    assert.equal(html.match(/<li>/g).length,5);
    await page.goto(base+'/tainan-map/tower/'+item.slug+'/');
    await page.waitForSelector('body[data-ready="3d"]',{timeout:6500});
    const photo=await page.evaluate(async()=>{
      const $=id=>document.getElementById(id);
      $('share').click();
      const u=new URL($('url').value);
      if(u.pathname!==location.pathname||u.searchParams.get('floor')!==$('floor').value||
        ($('communityDoor')&&u.searchParams.get('address')!==$('communityDoor').value))throw Error('incorrect static link');
      $('close').click();
      if(document.documentElement.scrollWidth!==innerWidth)throw Error('overflow');
      if(!document.querySelector('#sales').textContent.includes('這是過去成交紀錄，不代表現在的開價。')||
        !$('inquiry').parentNode.textContent.includes('這是過去成交紀錄，不代表現在的開價。'))throw Error('history notice');
      if(!document.querySelector('#stage').textContent.includes('OpenStreetMap'))throw Error('missing area');
      document.dispatchEvent(new Event('tower-poster'));
      const img=new Image();
      img.src=document.querySelector('#scene').dataset.poster;
      await img.decode();
      if(img.width!==1200||img.height!==630)throw Error('size');
      let data=img.src;
      if(data.length>260000){
        const c=document.createElement('canvas');c.width=1200;c.height=630;c.getContext('2d').drawImage(img,0,0);data=c.toDataURL('image/jpeg',.76);
      }
      return data.split(',')[1];
    });
    if(!item.name){
    const thumb=Buffer.from((await page.locator('#scene').getAttribute('data-thumb')).split(',')[1],'base64');
    assert(thumb.length>1500&&thumb.length<50000);
    writeFileSync(resolve(tower,'thumb',item.slug+'.jpg'),thumb);
    }
    const bytes=Buffer.from(photo,'base64');
    assert(bytes.length>10000&&bytes.length<=(item.name?80000:200000),item.slug+' '+bytes.length);
    writeFileSync(resolve(tower,'og',item.slug+'.jpg'),bytes);
    max=Math.max(max,bytes.length);count++;
  }
  console.log({count,shareLinks:count,max,errors});assert.deepEqual(errors,[]);await page.close();
});
