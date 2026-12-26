import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import '../tainan-map/floor-sales.js';
import '../tainan-map/floor-gaps.js';
import {groupCommunity,selectGroup} from '../tainan-map/tower/community.js';
import {escape as e,unit,date,money,gap,floor} from '../tainan-map/tower/facts.js';
const root=fileURLToPath(new URL('../tainan-map/tower/',import.meta.url));
const read=p=>JSON.parse(readFileSync(resolve(root,p),'utf8'));
const write=(p,str)=>writeFileSync(resolve(root,p),str+'\n');
const picks=read(process.argv[2]||'../../scripts/tower-input/picks.json');
const prefix='https://homegoestate.github.io/tainan-map/tower/';
const examples=picks.map(({id})=>{
  const b=read('data/'+id+'.json');
  return {id,slug:'t'+id.slice(5,13),door:b.door,height:b.height,completed:b.completed,count:b.rows.length,
    colored:new Set(b.rows.filter(r=>r.unit&&r.level>0).map(r=>r.level)).size};
});
write('examples.json',JSON.stringify(examples));
const map=read('../data-manifest.json'),index=read('communities/search.json'),sources=read('communities/sources.json');
const selection=read('../../scripts/tower-input/list.json');
const allowed=new Set([...selection.published,...selection.spare]);
allowed.delete('c3156'); // Keep this registry record searchable, outside the static collection.
const candidates=[];
for(const [district,items] of Object.entries(Object.groupBy(index,d=>d[2]))){
  const db=read('../'+map.districts[district].json);
  for(const [code,name,,,count,doors] of items){
    if(!allowed.has('c'+code))continue;
    // Use one unambiguous single-building address per page, residential only.
    if(doors.length!==1||count<10||!name||/待補|未命名|^第?\d+期?$/.test(name))continue;
    const meta=read('communities/'+code+'.json');
    if(meta.buildingCount!=1||meta.tier==='nearby')continue;
    const b=selectGroup(meta,groupCommunity(meta,db[meta.id]),sources,null,'residential');
    const valid=b.rows.filter(r=>r.unit&&r.level>0);
    if(b.use!=='residential'||b.uncertain||b.rows.length<10||!b.completed||valid.length<5||
      !valid.some(r=>r.level<=b.height/2)||!valid.some(r=>r.level>b.height/2))continue;
    candidates.push(b);
  }
}
const names=new Set(),picked=[];
for(const b of candidates.sort((a,b)=>b.rows.length-a.rows.length||a.community.code-b.community.code)){
  if(names.has(b.name)||[...b.name+b.district].length>16)continue;
  names.add(b.name);picked.push(b);if(picked.length===76)break;
}
assert.equal(picked.length,76);
const named=picked.map(b=>({id:b.id,slug:b.id,name:b.name,district:b.district,door:b.address,height:b.height,count:b.rows.length,completed:b.completed}));
const replacements=named.filter(item=>selection.spare.includes(item.id));
assert(!named.some(item=>item.id==='c3156'));
console.log({replacement:replacements.map(r=>r.id),residential:replacements.map(r=>r.count)});
write('published.json',JSON.stringify(named));
const all=[...examples,...named];
assert.equal(new Set(all.map(x=>x.slug)).size,100);
write('urls.json',JSON.stringify([prefix,...all.map(d=>prefix+d.slug+'/')],null,2));
function links(list,kind){
  const groups=Object.groupBy(list,d=>d.district||d.door.split('區')[0]+'區');
  return Object.keys(groups).sort((a,b)=>a.localeCompare(b,'zh-Hant')).map(district=>`<section class="locality"><h3>${e(district)}</h3><div class="${kind==='named'?'names':'tiles'}">
    ${groups[district].map(d=>kind==='named'?`<a href="${d.slug}/"><strong>${e(d.name)}</strong><span>${e(d.door)} · ${d.count} 筆住宅成交</span></a>`:
    `<a class="tile" href="${d.slug}/"><div><strong>${e(d.door.slice(district.length))}</strong><span>${d.height} 層 · ${d.count} 筆成交</span><small>${d.colored?d.colored+' 層有單價可參考':'沒有可參考的單價'}</small></div><div class="crop"><img alt="" loading="lazy" src="thumb/${d.slug}.jpg"></div></a>`).join('\n')}</div></section>`).join('\n');
}
const directory=`<div id="directoryLinks"><nav class="actions"><a class="btn" href="#named">社區 · 76</a><a class="btn" href="#addresses">門牌 · 24</a></nav>
  <section id="named"><h2>依行政區看社區成交</h2><p>以下社區都有可核對的住宅單價。多門牌社區可用上方搜尋，選定門牌再看樓層。</p>${links(named,'named')}</section>
  <section id="addresses"><h2>有周邊街景的門牌</h2><p>圖資涵蓋門牌周圍約 650 公尺，外觀為示意，周邊高度多為推估。<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap contributors</a></p>${links(examples,'door')}</section></div>`;
function summary(b){
  const n=gap(b).eligible.length;
  return `${b.community?b.address+'，只列這個門牌的住宅成交。':''}地上 ${b.height} 層，${b.completed.slice(0,4)} 年完工。收錄 ${b.rows.length} 筆成交，其中 ${n} 筆有每坪單價（不含車位）可參考。`;
}
function content(b){
  const g=gap(b),label=b.name||b.door;
  const latest=Array.from({length:b.height},(_,i)=>{
    const n=b.height-i,all=b.rows.filter(r=>r.level===n),r=all.find(x=>x.unit);
    return `<tr><th scope="row">${n} 樓</th><td>${all.length}</td><td>${r?date(r.date):'—'}</td><td>${r?r.unit.toFixed(2):all.length?'不列入比較':'沒有紀錄'}</td></tr>`;
  });
  const priced=b.rows.find(r=>r.unit);
  const snap=priced?`最近一筆有單價可參考的成交在 ${floor(priced.level)}，${date(priced.date)} 每坪 ${priced.unit.toFixed(2)} 萬元。`:
    `這個門牌的成交都無法用來比較單價，最近一筆的原因為「${e(b.rows[0].reason)}」。`;
  return `<section id="proof">
    <h2>${e(label)}的實價登錄</h2>
    <p>${e(summary(b))}</p>
    <p>${snap}</p><h3>高低樓層比較</h3><p>${g.text}</p>
    <h3>最近五筆成交</h3><p>這是過去成交紀錄，不代表現在的開價。原檔連到內政部整批資料，當期檔案會換期，請依公告日查詢歷史資料。</p>
    <ol>${b.rows.slice(0,5).map(r=>`<li>${date(r.date)} · ${floor(r.level)} · 總價 ${money(r.gross)} · ${r.unit?'不含車位 '+unit(r.unit):e(r.reason)+'，這筆不列入單價比較'} <a href="${e(b.sources[r.source].url)}" target="_blank" rel="noopener noreferrer">${e(b.sources[r.source].label)} 第 ${r.record} 列 ↗</a></li>`).join('\n')}</ol>
    <h3>各層最近單價</h3><p>每坪萬元，不含車位。只列能核對的單價，筆數含不列入單價比較的成交。</p>
    <table><thead><tr><th>樓層</th><th>筆數</th><th>成交日</th><th>萬元／坪</th></tr></thead><tbody>${latest.join('')}</tbody></table>
    <p>資料截至 ${date(b.asOf)}。來源為<a href="https://plvr.land.moi.gov.tw/DownloadOpenData" target="_blank" rel="noopener noreferrer">內政部實價登錄買賣資料</a>與${b.community?`<a href="../../?community=${b.community.id}">臺南市社區名冊 · ${e(b.community.name)}</a>`:`<a href="${e(b.plateUrl)}" target="_blank" rel="noopener noreferrer">臺南市 114 年門牌點位第 ${b.plateRow} 列 ↗</a>`}。</p>
  </section>`;
}
function page(item,b){
  const path=item?'../':'./';
  let name=b?(b.name?b.name+'｜'+b.district:b.door+'｜')+'實價登錄、各樓層成交價':'台南 3D 看一棟｜社區與門牌實價登錄';
  if([...name].length>26)name=(b.name?b.name+'｜'+b.district:b.door+'｜')+'樓層成交價';
  assert([...name].length<=26,name);
  const description=b?`${b.name?b.name+'，':''}${b.door} 地上 ${b.height} 層，${b.completed.slice(0,4)} 年完工。查 ${b.rows.length} 筆成交、最近五筆總價、各層單價與原檔。${gap(b).text}`:'依門牌或社區查看台南建物實價登錄，點選樓層核對總價、車位及原檔，並比較日照與周邊設施。';
  const url=prefix+(item?item.slug+'/':'');
  const image=prefix+(item?'og/'+item.slug+'.jpg':'directory.jpg');
  const alt=item?(b.name||b.door)+'的 3D 樓層與街區示意圖':'台南房產地圖與行政區';
  const schema={'@context':'https://schema.org','@type':item?'WebPage':'CollectionPage',url,inLanguage:'zh-Hant-TW',
    name:item?(b.name||b.door)+'的實價登錄':'台南 3D 看一棟'};
  if(item){
    schema.description=summary(b);
    schema.about={'@type':'Place',name:b.name||b.door,address:b.address||b.door};
    schema.citation='https://plvr.land.moi.gov.tw/DownloadOpenData';
  }else{
    const links=[...directory.matchAll(/href="((?:c\d+|t[a-f0-9]{8})\/)"/g)];
    assert.equal(links.length,100);
    schema.mainEntity={'@type':'ItemList',itemListElement:links.map(([,path],i)=>({
      '@type':'ListItem',position:i+1,url:prefix+path
    }))};
  }
  const jsonLd=JSON.stringify(schema).replaceAll('<','\\u003c').replaceAll('>','\\u003e').replaceAll('&','\\u0026');
  return `<!doctype html>
<html lang="zh-Hant-TW"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#10282d"><meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'">
<title>${e(name)}</title>
<meta name="description" content="${e(description)}">
<link rel="canonical" href="${url}"><link rel="icon" href="${path}../../favicon.ico">
<meta property="og:type" content="website"><meta property="og:locale" content="zh_TW">
<meta property="og:title" content="${e(name)}"><meta property="og:description" content="${e(description)}">
<meta property="og:url" content="${url}"><meta property="og:image" content="${image}">
<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="${e(alt)}">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${e(name)}">
<meta name="twitter:description" content="${e(description)}">
<meta name="twitter:image" content="${image}"><meta name="twitter:image:alt" content="${e(alt)}">
<meta name="twitter:url" content="${url}">
<script type="application/ld+json">${jsonLd}</script>
<link rel="stylesheet" href="${path}tower.css">
<script defer src="${path}../environment-sun.js"></script>
<script type="module" src="${path}app.js"></script></head>
<body data-id="${item?.id||''}" data-use="${b?.use||''}" data-address="${e(b?.address||'')}">
<header class="top"><nav><a class="brand" href="${path}../"><b>HG</b><span>宏國地政｜易丞地政<small>台南房產地圖</small></span></a>
<a id="map" href="${path}../">回地圖</a><a class="directory" href="${path}">找社區或門牌</a></nav></header>
<main><div id="app"><h1>${e(name)}</h1><p role="status">正在整理門牌與樓層…</p></div>
${b?content(b):directory}
<noscript>開啟 JavaScript 可操作樓層。<a href="${path}../">回台南房產地圖</a></noscript>
<footer>宏國地政｜易丞地政　台南房產地圖</footer></main>
</body></html>`;
}
write('index.html',page());
for(const item of all){
  const b=picked.find(b=>b.id===item.id)||read('data/'+item.id+'.json');
  mkdirSync(resolve(root,item.slug),{recursive:true});
  write(item.slug+'/index.html',page(item,b));
}
console.log({pages:all.length,eligibleCandidates:candidates.length,named:named.length,minNamedCount:Math.min(...named.map(d=>d.count))});
