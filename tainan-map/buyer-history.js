(() => {
  'use strict';
  const rowsByDistrict=new WeakMap(), pageSize=5;
  const number=new Intl.NumberFormat('zh-TW',{maximumFractionDigits:4});
  const amount=value=>Number.isFinite(value) && value>0 ? number.format(value/10000)+' 萬元' : '未載';
  const measure=value=>Number.isFinite(value) && value>0 ? number.format(value)+' ㎡' : '未載';
  function el(tag,text,className) {
    const node=document.createElement(tag);
    if (text!==undefined) node.textContent=text;
    if (className) node.className=className;
    return node;
  }
  function button(label,action) {
    const node=el('button',label);node.type='button';node.onclick=action;
    return node;
  }
  function locateRows(items) {
    if (!rowsByDistrict.has(items)) {
      const result=new Map();
      for (const {row} of items) result.set(row[8]+'/'+row[9],row);
      rowsByDistrict.set(items,result);
    }
    return rowsByDistrict.get(items);
  }
  function historySale({row,ref},ledger,manifest) {
    const [sourceId,record,reason,parts,parkingCount,parkingType,mode,serial,note]=ref;
    const block=el('article',undefined,'buyer-history-sale');
    const date=/^\d{4}-\d{2}-\d{2}$/.test(row[0]) ? row[0].replaceAll('-','/') : '日期待核（'+String(row[0] || '').replace(/^\?/,'')+'）';
    block.append(el('h4',date+' · '+(row[3] || '移轉層次未載')),el('p',(row[1] || '').normalize('NFKC')));
    const main=el('dl'), add=(dl,label,value)=>dl.append(el('dt',label),el('dd',value));
    const original=ledger.sources[sourceId], source=el('a','內政部 '+original.label+'原檔第 '+number.format(record)+' 列 ↗');
    source.href=original.url;source.target='_blank';source.rel='noopener';
    add(main,'成交總價',amount(row[4]));
    add(main,'交易標的',[row[15],parts].filter(Boolean).join(' · ') || '未載');
    const priceConflict=ledger.labels.flags[row[7]].includes('備註載車位、申報零車位');
    const priceKnown=mode==='separate' || mode==='priceOnly', areaKnown=mode==='separate' || mode==='areaOnly';
    let parking='未完整分列，無法拆算';
    if (priceConflict) parking='車位欄為零，備註另載車位，扣車面積與房地單價待核。';
    else if (mode==='none') parking='無車位';
    else if (priceKnown) parking=amount(row[13])+(areaKnown?' · '+measure(row[14]):' · 面積未分列');
    else if (areaKnown) parking='價款未分列 · '+measure(row[14]);
    add(main,'車位',parking);
    const net=priceConflict ? null : mode==='none' ? row[4] : priceKnown ? row[4]-row[13] : null;
    add(main,'扣車總價',net>0 ? amount(net) : '無法拆算');
    block.append(main,source);
    if (new URL(original.url).pathname==='/Download') {
      const historic=el('a','按公告日查內政部歷史資料 ↗');
      historic.href='https://plvr.land.moi.gov.tw/DownloadOpenData';historic.target='_blank';historic.rel='noopener';
      block.append(el('p','當期檔會更新。請核對 '+original.label+' 與交易編號 '+serial+'。'),historic);
    }
    const details=el('details',undefined,'buyer-history-proof'), facts=el('dl');
    details.append(el('summary','看這筆的面積、備註與篩選結果'),facts);
    add(facts,'建物型態',ledger.labels.types[row[2]] || '未載');
    add(facts,'移轉面積',measure(row[6]));
    if (mode!=='none') add(facts,'車位登載',[Number.isInteger(parkingCount)?parkingCount+' 個':'數量未載',parkingType || '類別未載'].join(' · '));
    const netArea=priceConflict ? null : mode==='none' ? row[6] : areaKnown ? row[6]-row[14] : null;
    add(facts,'扣車面積',netArea>0 ? measure(netArea) : '無法拆算');
    const unitVerified=net>0 && netArea>0 && row[5]>0 && Math.abs(net/netArea-row[5])<=.50001;
    add(facts,row[15]==='建物' ? '僅建物扣車單價' : '扣車單價',unitVerified ? (row[5]/.3025/10000).toFixed(2)+' 萬／坪' : '無法核對');
    add(facts,'原始備註',note || '原檔空白');
    add(facts,'交易編號',serial || '未載');
    add(facts,'能否配對',reason===0 ? '通過單筆條件，仍需另一筆符合配對規則。' : manifest.auditReasons[reason]);
    block.append(details);
    return block;
  }
  function panel(district,key,count) {
    const block=el('details',undefined,'buyer-history'), body=el('div'), status=el('p',undefined,'buyer-scope');
    block.append(el('summary',count===1 ? '查看這一筆原始成交' : '查看同門牌歷次成交（'+number.format(count)+' 筆）'),body);
    let request, rows, page=0;
    function paint(ledger,manifest) {
      const start=page*pageSize, end=Math.min(start+pageSize,rows.length);
      status.textContent='按成交日由新到舊，第 '+(start+1)+' 至 '+end+' 筆，共 '+number.format(rows.length)+' 筆。';
      body.replaceChildren(status);
      if (rows.length>1) body.append(el('p','同門牌可能包含不同戶、移轉範圍或交易條件。請逐筆核對交易標的與原始備註。','buyer-scope'));
      for (const item of rows.slice(start,end)) body.append(historySale(item,ledger,manifest));
      if (rows.length>pageSize) {
        const change=offset=>{page+=offset;paint(ledger,manifest);status.tabIndex=-1;status.focus();};
        const nav=el('nav',undefined,'buyer-history-pages'), prev=button('上一頁',()=>change(-1)), next=button('下一頁',()=>change(1));
        prev.disabled=page===0;next.disabled=end>=rows.length;
        nav.setAttribute('aria-label','歷次成交分頁');nav.append(prev,el('span',(page+1)+' / '+Math.ceil(rows.length/pageSize)),next);
        body.append(nav);
      }
    }
    async function load() {
      status.textContent='正在核對這個門牌的原始成交列…';body.replaceChildren(status);
      try {
        const manifest=await window.BuyerComparisons.getManifest();
        const [audit,records]=await Promise.all([window.BuyerComparisons.getDistrictAudit(district),window.MapMarketLedger.saleRowsForDistrict(district,manifest.marketManifestSha256)]);
        const refs=audit[key];
        if (!Array.isArray(refs) || refs.length!==count) throw new Error('Missing door history');
        const lookup=locateRows(records.items);
        rows=refs.map(ref=>{
          const row=lookup.get(ref[0]+'/'+ref[1]);
          if (!row || !records.manifest.sources[ref[0]] || ref.length<9 || !(ref[2] in manifest.auditReasons)) throw new Error('Missing original history record');
          return {row,ref};
        }).sort((a,b)=>{
          const da=/^\d{4}-/.test(a.row[0]) ? a.row[0] : '', db=/^\d{4}-/.test(b.row[0]) ? b.row[0] : '';
          return db.localeCompare(da) || b.ref[0]-a.ref[0] || b.ref[1]-a.ref[1];
        });
        paint(records.manifest,manifest);
      } catch {
        rows=undefined;
        body.replaceChildren(el('p','本門牌的原始成交列未能完整讀取。'),button('重新核對歷次成交',()=>{request=load();}));
      }
    }
    block.ontoggle=()=>{if (block.open && !request) request=load();};
    return block;
  }
  window.BuyerHistory={panel};
})();
