(() => {
  'use strict';
  const script = new URL(document.currentScript.src);
  const base = new URL('buyer-comparisons/', script);
  const manifestUrl = new URL('manifest.json', base);
  manifestUrl.search = script.search;
  const districtCache = new Map(), detailCache = new Map(), auditCache = new Map(), mounts = new WeakMap();
  const sqmPerPing = 3.305785124;
  const labels = {comparable:'可逐筆比較', reference:'僅供參考', unavailable:'無法配對'};
  const format = new Intl.NumberFormat('zh-TW', {maximumFractionDigits:2});
  const money = new Intl.NumberFormat('zh-TW', {maximumFractionDigits:4});
  let manifestRequest;

  function el(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }
  async function readShard(file, digest, compressed) {
    if (!/^[a-f0-9]{64}$/.test(digest)) throw new Error('Missing comparison digest');
    const response = await fetch(new URL(file, base), {credentials:'omit'});
    if (!response.ok) throw new Error('Comparison data HTTP '+response.status);
    const bytes = await response.arrayBuffer();
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)), n=>n.toString(16).padStart(2,'0')).join('');
    if (hash !== digest) throw new Error('Comparison file changed');
    if (!compressed) return JSON.parse(new TextDecoder().decode(bytes));
    const stream = new Response(bytes).body.pipeThrough(new DecompressionStream('gzip'));
    return new Response(stream).json();
  }
  function getManifest() {
    if (!manifestRequest) {
      manifestRequest = fetch(manifestUrl,{cache:'no-cache',credentials:'omit'}).then(async response=>{
        if (!response.ok) throw new Error('Comparison manifest HTTP '+response.status);
        const manifest = await response.json();
        if (!manifest.districts || !Array.isArray(manifest.sources)) throw new Error('Missing comparison sources');
        return manifest;
      }).catch(error=>{manifestRequest=undefined;throw error;});
    }
    return manifestRequest;
  }
  function cachedFile(cache, file, digest, limit, compressed=false) {
    if (!cache.has(file)) {
      const request = readShard(file,digest,compressed).catch(error=>{
        if (cache.get(file) === request) cache.delete(file);
        throw error;
      });
      if (cache.size >= limit) cache.delete(cache.keys().next().value);
      cache.set(file,request);
    }
    return cache.get(file);
  }
  async function getDistrict(district) {
    const entry = (await getManifest()).districts[district];
    if (!entry) return {buildings:{},communities:{}};
    if (entry.gzip && typeof DecompressionStream!=='undefined') return cachedFile(districtCache,entry.gzip,entry.gzipSha256,3,true);
    return cachedFile(districtCache,entry.file,entry.sha256,3);
  }
  async function getDistrictAudit(district) {
    const entry=(await getManifest()).districts[district];
    if (entry.auditGzip && typeof DecompressionStream!=='undefined') return cachedFile(auditCache,entry.auditGzip,entry.auditGzipSha256,2,true);
    return cachedFile(auditCache,entry.auditFile,entry.auditSha256,2);
  }
  const statusLabel = value => labels[value] || '待核對';
  const numeric = value => typeof value === 'number' && Number.isFinite(value);
  const wan = value => numeric(value) ? value/10000 : null;
  const unit = sale => sale.unitTwdPerM2>0 ? sale.unitTwdPerM2*sqmPerPing/10000 : null;
  const unitDifference = (first,second) => first.unitTwdPerM2>0 && second.unitTwdPerM2>0
    ? (second.unitTwdPerM2-first.unitTwdPerM2)*sqmPerPing/10000 : null;
  const date = value => value.replaceAll('-','/');
  const floor = sale => (sale.floor<0 ? '地下 '+(-sale.floor)+' 樓' : sale.floor+' 樓')+(sale.unitSuffix || '');
  const delta = (a,b) => numeric(a) && numeric(b) ? b-a : null;
  function difference(value, fixed=false) {
    if (!numeric(value)) return '無法比較';
    const rounded = Number(value.toFixed(2));
    if (!fixed) return (value>0 ? '+' : value<0 ? '−' : '')+money.format(Math.abs(value));
    return (rounded>0 ? '+' : rounded<0 ? '−' : '')+Math.abs(rounded).toFixed(2);
  }
  function unitGap(value) {
    if (!numeric(value)) return '無法比較';
    if (value!==0 && Math.abs(value)<.01) return (value>0 ? '+' : '−')+format.format(Math.abs(value)*10000)+' 元／坪';
    return difference(value,true);
  }
  function officialLink(source,record,text) {
    if (!source?.url || !record) throw new Error('Missing official reference');
    const link = el('a',text);
    const url=new URL(source.url);
    link.href=url.href;link.target='_blank';link.rel='noopener';
    link.title=(url.pathname==='/DownloadHistory'?'解壓後開啟 ':'開啟 ')+'d_lvr_land_a.csv，第 '+record+' 列';
    return link;
  }
  function batchFile(source,record) {
    const path=new URL(source.url).pathname;
    const label=path==='/DownloadSeason' ? '下載這季的官方 CSV'
      : path==='/DownloadHistory' ? '下載這期官方壓縮檔' : '下載目前公告的 CSV（會換期）';
    const link=officialLink(source,record,label+' ↗');
    link.dataset.buyerOfficialFile='';
    link.setAttribute('aria-label',label+'，'+source.label+'，第 '+record+' 列');
    return link;
  }
  function currentBatchNote(refs) {
    const current=refs.filter(ref=>new URL(ref.source.url).pathname==='/Download');
    if (!current.length) return null;
    const labels=current.map(ref=>ref.source.label+'、交易編號 '+(ref.serial || '未載'));
    const note=el('p','當期下載網址會換期。請按 '+labels.join(' 或 ')+' 核對。','buyer-caution');
    const historic=el('a','按公告日查內政部歷史資料 ↗');
    historic.href='https://plvr.land.moi.gov.tw/DownloadOpenData';historic.target='_blank';historic.rel='noopener';
    note.append(' ',historic);
    return note;
  }
  const grossLabel = sale => sale.parkingCount ? '含車總價' : '成交總價';
  const totalPrice = value => numeric(value) ? money.format(wan(value))+' 萬元' : '無法拆算';
  const size = value => numeric(value) ? format.format(value)+' ㎡（'+(value/sqmPerPing).toFixed(2)+' 坪）' : '未載';
  function originalRecord(sale,sources) {
    const source=sources[sale.source.index];
    const block=el('section',undefined,'buyer-record'), list=el('dl');
    block.dataset.buyerOriginalRecord=sale.serial;
    block.append(el('h4',floor(sale)+' · '+date(sale.date)),el('p',sale.address.normalize('NFKC'),'buyer-scope'),list);
    const add=(label,value)=>list.append(el('dt',label),el('dd',value));
    add(grossLabel(sale),totalPrice(sale.grossTwd));
    add('車位',sale.parkingCount
      ? [sale.parkingType,sale.parkingCount+' 個',totalPrice(sale.parkingTwd)].join(' · ') : '無車位');
    if (sale.parkingCount) add('扣車總價',totalPrice(sale.netTwd));
    add('內政部原列',source.label+' · 第 '+format.format(sale.source.record)+' 列');
    add('交易編號',sale.serial);
    block.append(batchFile(source,sale.source.record));
    return block;
  }
  function saleFacts(sale) {
    const block = el('section',undefined,'buyer-record'), list = el('dl');
    const add = (label,value) => list.append(el('dt',label),el('dd',value));
    block.append(el('h5',floor(sale)+' · '+date(sale.date)),list);
    add('格局／用途',[sale.layout,sale.mainUse].filter(Boolean).join(' · ') || '未載');
    add('建物型態',sale.buildingType || '未載');
    add('交易標的',[sale.target,sale.parts].filter(Boolean).join(' · ') || '未載');
    add('移轉面積',size(sale.areaM2));
    if (sale.parkingCount) add('車位面積',size(sale.parkingM2));
    add('扣車後面積',size(sale.netM2));
    add('官方單價',sale.unitTwdPerM2>0 ? format.format(sale.unitTwdPerM2)+' 元／㎡' : '未載');
    add('原始備註',sale.note || '原檔空白');
    return block;
  }
  function notes(heading, entries) {
    const group = el('div'), list = el('ul');
    group.append(el('h4',heading),list);
    for (const text of entries) list.append(el('li',text));
    return group;
  }
  function saleTable(pair,sources) {
    const {first,second} = pair;
    const table = el('table',undefined,'buyer-values'), head = table.createTHead().insertRow(), body = table.createTBody();
    table.createCaption().textContent='總價、車位價以萬元計，單價為萬元／坪。列號連到內政部整批原檔。';
    const headers=pair.type==='repeat' ? ['前一次','後一次'] : [floor(first),floor(second)];
    for (const title of ['成交',...headers,'差額']) {
      const cell = el('th',title);cell.scope='col';head.append(cell);
    }
    function row(label,values) {
      const tr=body.insertRow(), name=el('th',label);name.scope='row';tr.append(name);
      for (const value of values) {
        const cell=tr.insertCell();
        if (value instanceof Node) cell.append(value);
        else cell.textContent=value;
      }
    }
    function metric(label,a,b,fixed=false,gap=delta(a,b)) {
      const fmt = value => numeric(value) ? (fixed ? value.toFixed(2) : money.format(value)) : '無法拆算';
      row(label,[fmt(a),fmt(b),fixed ? unitGap(gap) : difference(gap)]);
    }
    function dateAndSource(sale) {
      const source=sources[sale.source.index], title='第 '+format.format(sale.source.record)+' 列 ↗';
      const link=officialLink(source,sale.source.record,title), record=el('small',title);
      link.setAttribute('aria-label',date(sale.date)+' 成交，'+floor(sale)+'，下載內政部'+source.label+'成交原檔，第 '+sale.source.record+' 列');
      const time=el('time');time.dateTime=sale.date;
      const [year,month,day]=sale.date.split('-');
      time.append(el('span',year+'/'),el('span',month+'/'+day));
      link.className='buyer-date-source';link.replaceChildren(time,record);
      return link;
    }
    row('成交日與原檔',[dateAndSource(first),dateAndSource(second),pair.daysApart ? '隔 '+format.format(pair.daysApart)+' 天' : '同日']);
    metric('扣車單價',unit(first),unit(second),true,unitDifference(first,second));
    metric(first.parkingCount || second.parkingCount ? '含車總價' : '成交總價',wan(first.grossTwd),wan(second.grossTwd));
    metric('車位價',wan(first.parkingTwd),wan(second.parkingTwd));
    metric('扣車總價',wan(first.netTwd),wan(second.netTwd));
    return table;
  }
  function pairScope(pair,building) {
    const time=pair.daysApart ? '兩筆相隔 '+format.format(pair.daysApart)+' 天。'
      : '同日的兩筆是否一起議價，原檔未載。';
    if (pair.type==='unit') return time+'這組只供參考同樓層不同戶的單價。';
    if ((pair.status || building.status)==='reference') {
      let why;
      if (pair.type==='adjacent' && !pair.first.unitSuffix) why='門牌沒寫戶別，無法確認上下兩戶是否對齊。';
      else if (building.origin==='ledger') why='成交門牌文字相同，實際位置仍待核對。';
      else if (pair.limits?.some(line=>line.includes('棟號'))) why='這兩筆是否屬於同一棟，仍待核對。';
      else if (pair.first.floor===1 || pair.second.floor===1) why='一樓的使用條件可能和樓上不同。';
      else if (pair.daysApart>90) why='不同時點的行情也會影響價差。';
      else why='兩戶扣掉車位後的面積相差 '+format.format(Math.abs(pair.first.netM2-pair.second.netM2))+' 平方公尺。';
      return '這組僅供參考。'+time+why;
    }
    return time+(pair.type==='repeat' ? '同一戶的屋況和行情都可能隨時間改變。' : '這個價差只適用這兩筆成交。');
  }
  function pairVerdict(pair,building) {
    const {first,second}=pair, repeat=pair.type==='repeat', withParking=first.parkingCount>0;
    const a=repeat ? '前一次' : floor(first), b=repeat ? '後一次' : floor(second);
    const firstFloor=floor(first), secondFloor=floor(second), gap=unitDifference(first,second);
    const grossGap=delta(first.grossTwd,second.grossTwd), parkingGap=delta(first.parkingTwd,second.parkingTwd), netGap=delta(first.netTwd,second.netTwd);
    const box=el('div'), lead=el('div',undefined,'buyer-conclusion');
    box.dataset.buyerPairVerdict='';
    const perPing=value=>value.toFixed(2)+' 萬元';
    const change=value=>value===0 ? '相同' : (value<0 ? '少 ' : '多 ')+totalPrice(Math.abs(value));
    let detail;
    if (!pair.daysApart && grossGap===0 && netGap===0 && gap===0) {
      lead.append(el('span',firstFloor+' 和 '+secondFloor+' 同日成交'),el('strong',grossLabel(first)+'各 '+totalPrice(first.grossTwd)));
      detail=(withParking ? '車位各 '+totalPrice(first.parkingTwd)+'，扣掉後各 '+totalPrice(first.netTwd) : '兩筆都沒有車位')+
        '，每坪都約 '+perPing(unit(first))+'。';
    } else {
      const sameUnit=(pair.status || building.status)==='reference' ? ' 門牌與戶別相同' : ' 同一戶';
      const comparison=repeat ? firstFloor+sameUnit+'，後一次比前一次'
        : secondFloor+' 比'+(pair.type==='unit' ? '同層的 ' : ' ')+firstFloor;
      let perPingResult='每坪價差待核對';
      if (numeric(gap)) {
        const absolute=Math.abs(gap);
        const displayed=absolute<1 ? format.format(Math.round(absolute*10000))+' 元' : perPing(absolute);
        perPingResult=gap===0 ? '每坪都約 '+perPing(unit(first)) : '每坪約'+(gap>0 ? '多 ' : '少 ')+displayed;
      }
      lead.append(el('span',comparison+'，'+(withParking?'扣掉車位後':'兩筆都無車位')),el('strong',perPingResult));
      if (withParking && parkingGap!==0) {
        detail=b+'的車位價'+change(parkingGap)+'，含車總價'+change(grossGap)+'，扣車後總價'+(grossGap*netGap<0?'反而':'')+change(netGap)+'。';
      } else {
        const parking=withParking?'兩筆車位各 '+totalPrice(first.parkingTwd)+'。扣車後，':'';
        detail=parking+(netGap===0 ? '兩筆總價都是 '+totalPrice(first.netTwd)
          : a+'總價 '+totalPrice(first.netTwd)+'，'+b+'總價 '+totalPrice(second.netTwd))+'。';
      }
    }
    box.append(lead,el('p',detail,'buyer-explain'),el('p',pairScope(pair,building),'buyer-scope'));
    return box;
  }
  function pairEvidence(pair,sources) {
    const {first,second}=pair, details=el('details',undefined,'buyer-evidence');
    details.dataset.buyerOriginals='';
    const summary=el('summary','看這兩筆原始成交');
    details.append(summary,originalRecord(first,sources),originalRecord(second,sources));
    details.append(el('p','在整批檔案中，開啟台南買賣檔 d_lvr_land_a.csv，可用「編號」欄找到上面這兩筆。','buyer-scope'));
    if (pair.criteria?.length) details.append(notes('選用條件',pair.criteria));
    if (pair.limits?.length) details.append(notes('判讀限制',[...new Set(pair.limits)]));
    details.append(el('h4','原檔的坪數與交易條件'),saleFacts(first),saleFacts(second));
    const close=el('button','收起原始成交，回到比較','buyer-retry');
    close.type='button';close.onclick=()=>{details.open=false;summary.focus();};
    details.append(close);
    return details;
  }
  function inventory(building) {
    const details = el('details',undefined,'buyer-inventory');
    details.append(el('summary','本門牌的成交篩選紀錄'));
    const counts = '收錄 '+format.format(building.rows)+' 筆，符合逐筆篩選 '+format.format(building.eligible)+' 筆。';
    details.append(el('p',counts));
    const omitted = Object.entries(building.exclusions || {});
    if (omitted.length) details.append(notes('排除原因',omitted.map(([reason,n])=>reason+' · '+format.format(n)+' 筆')));
    return details;
  }
  function anxinCityLink() {
    const link = el('a', '算算買這間每月剩多少？→ 進入不動產安心城', 'anxin-funnel anxin-funnel--card');
    link.href = 'https://homegoestate.github.io/anxin-city/?start=first-home';
    link.dataset.anxinFunnel = 'comparison';
    return link;
  }
  function selfLink(district,key,pair){
    const link=el('a','用這兩筆免費比較我的出價 →','buyer-booking');
    link.href='/check/?'+new URLSearchParams({role:'buy',from:'map',district,door:key,a:pair.first.serial,b:pair.second.serial});
    link.dataset.selfCheck='';link.referrerPolicy='no-referrer';link.style.marginBottom='8px';return link;
  }
  function bookingLink(district, doorId, address, pair) {
    const context = {v:1, district, doorId, address, kind:pair?.type || 'door'};
    if (pair) {
      const sale = row => ({id:row.serial, date:row.date, label:floor(row)});
      context.a = sale(pair.first);
      context.b = sale(pair.second);
    }
    const destination = new URL('https://homegoestate.github.io/line-member-booking/');
    destination.hash = new URLSearchParams({map:JSON.stringify(context)}).toString();
    const link = el('a',pair ? '帶這兩筆成交預約付費諮詢' : '帶此門牌預約付費諮詢','buyer-booking');
    link.href = destination.href;
    link.referrerPolicy = 'no-referrer';
    link.dataset.buyerBooking = '';
    return link;
  }
  // Staff open a door to see how much the floor above or below sold for, so
  // adjacent-floor pairs lead (comparable before reference-only); the rest keep
  // the published order. scripts/check-map-booking-link.cjs mirrors this order.
  function orderPairs(pairs,buildingStatus) {
    const rank=p=>p.type==='adjacent' ? ((p.status || buildingStatus)==='comparable' ? 0 : 1) : 2;
    return pairs.map((p,i)=>[p,i]).sort((x,y)=>rank(x[0])-rank(y[0]) || x[1]-y[1]).map(x=>x[0]);
  }
  const pairKind={adjacent:'上下樓',repeat:'同一戶',unit:'同層不同戶'};
  function renderBuilding(container,building,publishedPairs,sources,district,key) {
    const pairs=orderPairs(publishedPairs,building.status);
    const card=el('section',undefined,'buyer-comparison');
    card.dataset.buyerStatus=building.status;card.setAttribute('aria-label','門牌成交逐筆比較');
    const heading=el('div',undefined,'buyer-heading');
    heading.append(el('h3',pairs.length ? '這兩筆成交差多少？' : '這個門牌能比較樓層價差嗎？'));
    card.append(heading);
    const entry=new URLSearchParams(location.search);
    const targetsBuilding=params=>(params.get('view')==='doors' && params.get('district')===district && params.get('door')===key) ||
      (params.has('community') && params.get('comparisonDoor')===key);
    const requested=targetsBuilding(entry) && (entry.has('a') || entry.has('b'));
    const start=requested ? pairs.findIndex(p=>p.first.serial===entry.get('a') && p.second.serial===entry.get('b')) : 0;
    const missingPair=requested && start<0 ? el('p','找不到連結指定的兩筆交易。'+(pairs.length?'可重新選擇本門牌現有的成交組。':'本門牌目前沒有可選成交組。'),'buyer-caution') : null;
    if (missingPair) card.append(missingPair);
    if (pairs.length && !pairs.some(p=>p.type==='adjacent')) {
      const only=pairs.every(p=>p.type==='repeat') ? '同一戶前後兩次的成交' : '同一戶歷次或同層不同戶的成交';
      const note=el('p','這個門牌目前沒有條件接近的上下樓成交可比，下面先列'+only+'。','buyer-caution');
      note.dataset.buyerNoAdjacent='';card.append(note);
    }
    if (pairs.length) {
      const group=el('div'), verdict=el('div'), body=el('div');
      group.append(verdict);
      const showPair=(pair, fromPicker=false)=>{
        if (fromPicker) missingPair?.remove();
        group.className='buyer-pair-body';group.dataset.pairType=pair.type;group.dataset.pairStatus=pair.status || building.status;
        verdict.replaceChildren(pairVerdict(pair,building));
        const kind=el('p',pair.label+' · '+statusLabel(pair.status || building.status),'buyer-kind');
        if (window.BuyerLegend) kind.append(window.BuyerLegend.trigger('pairs','這組怎麼判定？'));
        body.replaceChildren(pairEvidence(pair,sources),saleTable(pair,sources),kind,selfLink(district,key,pair),bookingLink(district,key,building.door,pair));
        const notice=currentBatchNote([pair.first,pair.second].map(s=>({source:sources[s.source.index],serial:s.serial})));
        if (notice) body.prepend(notice);
        card.dataset.pairA=pair.first.serial;card.dataset.pairB=pair.second.serial;
        container.dispatchEvent(new CustomEvent('buyer-pair-selected',{detail:{a:pair.first.serial,b:pair.second.serial}}));
        if (fromPicker) {
          const url=new URL(location.href);
          if (targetsBuilding(url.searchParams)) {
            url.searchParams.set('a',pair.first.serial);url.searchParams.set('b',pair.second.serial);
            history.replaceState(history.state,'',url);
          }
        }
      };
      if (pairs.length>1 || start<0) {
        const label=el('label','選擇成交組','buyer-pair-picker'), select=el('select');
        select.setAttribute('aria-label','選擇成交組');select.dataset.buyerPairSelect='';
        if (start<0) {
          const prompt=new Option('選擇目前收錄的成交組','');
          prompt.disabled=true;select.add(prompt);
        }
        pairs.forEach((p,i)=>{
          const type = p.type==='repeat' ? floor(p.first)+'歷次成交' : floor(p.first)+'、'+floor(p.second);
          const title='第 '+(i+1)+' 組 · '+(pairKind[p.type] ? pairKind[p.type]+' · ' : '')+type+(p.type==='repeat' ? ' · '+p.first.date.slice(0,4)+'–'+p.second.date.slice(0,4) : '');
          select.add(new Option(title,String(i)));
        });
        select.value=start<0 ? '' : String(start);
        select.onchange=()=>showPair(pairs[Number(select.value)],true);
        label.append(select);group.append(label);
      }
      if (start>=0) showPair(pairs[start]);
      else body.append(bookingLink(district,key,building.door));
      group.append(body);card.append(group);
    } else {
      const count=building.historyCount || 0;
      const text=count===0 ? '目前沒有可核對的成交，還無法算樓層價差。'
        : count===1 ? '目前只收錄 1 筆成交，還無法算樓層價差。'
        : '收錄了 '+format.format(count)+' 筆成交，目前仍找不到條件足夠接近的兩筆可算樓層價差。';
      const reason=el('p',text,'buyer-no-pair');reason.dataset.buyerPairVerdict='';
      card.append(reason);
      if (count && building.reason) card.append(el('p',building.reason,'buyer-scope'));
    }
    if (building.historyCount) card.append(window.BuyerHistory.panel(district,key,building.historyCount));
    if (!pairs.length) card.append(bookingLink(district,key,building.door));
    const status=el('p','整個門牌的判定 · ','buyer-kind');
    status.append(el('span',statusLabel(building.status),'buyer-status'));
    if (window.BuyerLegend) status.append(window.BuyerLegend.trigger('pairs','門牌標籤怎麼判定？'));
    card.append(status);
    if (building.status==='comparable') {
      const strong=pairs.filter(p=>p.status==='comparable');
      const adjacent=strong.filter(p=>p.type==='adjacent').length,repeat=strong.filter(p=>p.type==='repeat').length;
      const scope=el('p','可逐筆比較的成交有相鄰樓層 '+format.format(adjacent)+' 組、同戶歷次 '+format.format(repeat)+' 組。','buyer-scope');
      scope.dataset.buyerStrongTypes='';card.append(scope);
    }
    if (pairs.length) {
      const coverage=building.pairCount>pairs.length ? '符合 '+format.format(building.pairCount)+' 組，這裡列出 '+pairs.length+' 組。' : '';
      if (coverage || building.reason) card.append(el('p',coverage+(building.reason || ''),'buyer-scope'));
    }
    card.append(inventory(building));
    container.replaceChildren(card, anxinCityLink());
  }
  async function mountBuilding(container,district,key,door) {
    const marker={};mounts.set(container,marker);
    container.replaceChildren(el('p','正在核對本門牌可比較的成交…','buyer-scope'));
    try {
      const [index,manifest]=await Promise.all([getDistrict(district),getManifest()]);
      const building=index.buildings[key];
      if (!building) throw new Error('Comparison building missing');
      let pairs=[];
      if (building.pairCount) {
        const file=building.detailFile;
        const details=await cachedFile(detailCache,file,index.detailHashes[file],6);
        pairs=details[key]?.pairs;
        if (!Array.isArray(pairs) || pairs.length!==(building.shownCount ?? building.pairCount)) throw new Error('Comparison evidence incomplete');
      }
      if (mounts.get(container)===marker) renderBuilding(container,building,pairs,manifest.sources,district,key);
    } catch {
      if (mounts.get(container)!==marker) return;
      const retry=el('button','重新讀取逐筆比較','buyer-retry');retry.type='button';
      retry.onclick=()=>mountBuilding(container,district,key,door);
      container.replaceChildren(el('p','本門牌的比較資料讀取失敗。'),retry);
      if (door) container.append(bookingLink(district,key,door));
    }
  }
  window.BuyerComparisons={getManifest,getDistrict,getDistrictAudit,mountBuilding,statusLabel,batchFile,currentBatchNote};
})();
