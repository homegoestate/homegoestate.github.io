// The atlas already owns the original sale data and its inclusion rules.
// Never infer a door from a community address, an alias or another row.
export function displayName(name){
  const full=name.trim().replace(/^%+|%+$/g,'').trim();
  return full.replace(/(?:管理委員會|管理委員|公寓大廈|管委會|管理組織|管理負責人)+$/u,'').trim()||full;
}
export const typeLabel={residential:'住宅',shop:'店面',unknown:'其他或用途待核'};
export function groupCommunity(meta,transactions){
  const {district,asOf}=meta;
  const model=globalThis.FloorSales.groupRows(transactions,meta,{asOf,period:{start:'2012-08-01',end:asOf}});
  const grouped=new Map(),unplaced=[],records=[];
  for(const [sourceIndex,rec] of model.records.entries()){
    const r=rec.row;
    const placed=globalThis.FloorGaps.locatable(rec,district);
    const ref=(r.sourceRow||'').split(/[\\/]/).pop().match(/^([^:]+\.csv):(\d+)$/);
    const unit=placed&&rec.comparable?r.unitWan:null;
    const sale={sourceIndex,date:r.date,level:rec.floor.number??null,rawFloor:r.floor,
      eligible:r.eligible,unit,rawUnit:null,priceWan:r.priceWan,gross:r.priceWan==null?null:Math.round(r.priceWan*10000),
      address:r.unitIdentity||r.address,serial:r.transactionId,source:ref?.[1],record:Number(ref?.[2])||null,
      parking:globalThis.FloorSales.parkingLabel(r),type:r.propertyUse,completed:r.buildingCompletionDate,precision:r.completionPrecision,
      reason:[placed?'':'門牌、棟別或樓層無法確認',rec.comparable?'':r.exclusionReason||rec.price.label].filter(Boolean).join('。')};
    if(!placed){unplaced.push(sale);continue}
    records.push({sale,address:rec.address.label});
  }
  records.sort((a,b)=>String(b.sale.date).localeCompare(String(a.sale.date)));
  for(const {sale,address} of records){
    if(!grouped.has(address))grouped.set(address,[]);
    grouped.get(address).push(sale);
  }
  for(const address of globalThis.FloorSales.doorOptions(meta))if(address&&!grouped.has(address))grouped.set(address,[]);
  const doors=Array.from(grouped,([address,rows])=>({address,rows}));
  return {doors,unplaced};
}
export function selectGroup(meta,model,sources,address,type){
  const door=model.doors.find(d=>d.address===address)||model.doors[0];
  if(!door)throw Error('missing group');
  const types=Object.keys(typeLabel).filter(k=>door.rows.some(r=>r.type===k));
  const use=types.includes(type)?type:types[0]||'residential';
  const rows=door.rows.filter(r=>r.type===use);
  const years=[...new Set(door.rows.map(r=>r.completed?.slice(0,4)).filter(Boolean))].sort();
  const year=years.length===1?years[0]:'';
  const observed=Math.max(0,...door.rows.map(r=>r.level));
  const uncertain=Number(meta.buildingCount)!==1||observed>meta.floors;
  const height=uncertain&&observed?observed:meta.floors;
  const category=types.length>1?' · '+typeLabel[use]:'';
  return {id:'c'+meta.code,community:meta,model,address:door.address,name:displayName(meta.name),
    use,types,door:door.address+category,rows,height,uncertain,observed,completed:year,
    lat:meta.lat,lng:meta.lon,asOf:meta.asOf,district:meta.district,pairs:[],sources};
}
export async function loadCommunity(code,address,type){
  if(!/^\d{1,7}$/.test(code))throw Error('door');
  const json=async path=>{
    const res=await fetch(new URL(path,import.meta.url),{credentials:'omit'});
    if(!res.ok)throw Error('door');
    return res.json();
  };
  const [meta,manifest,sources]=await Promise.all([json('communities/'+code+'.json'),json('../data-manifest.json'),json('communities/sources.json'),
    import('../floor-sales.js'),import('../floor-gaps.js')]);
  const entry=manifest.districts[meta.district];
  if(meta.asOf!==manifest.asOf||meta.code!==Number(code)||!entry)throw Error('data version');
  const gzip=typeof DecompressionStream!=='undefined';
  const data=await fetch(new URL('../'+(gzip?entry.gzip:entry.json),import.meta.url),{credentials:'omit'});
  if(!data.ok)throw Error('district data');
  const buf=await data.arrayBuffer();
  if(crypto.subtle){
    const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',buf)),v=>v.toString(16).padStart(2,'0')).join('');
    if(digest!==(gzip?entry.gzipSha256:entry.sha256))throw Error('district digest');
  }
  const response=new Response(buf);
  const db=await (gzip?new Response(response.body.pipeThrough(new DecompressionStream('gzip'))):response).json();
  const rows=db[meta.id];
  if(!Array.isArray(rows)||rows.length!==meta.count)throw Error('district mismatch');
  return selectGroup(meta,groupCommunity(meta,rows),sources,address,type);
}
