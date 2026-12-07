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
    const text = compressed ? await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text()
      : new TextDecoder().decode(bytes);
    return JSON.parse(text);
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
  function unitGap(value, appendUnit) {
    if (!numeric(value)) return '無法比較';
    if (value!==0 && Math.abs(value)<.01) return (value>0 ? '+' : '−')+format.format(Math.abs(value)*10000)+' 元／坪';
    return difference(value,true)+(appendUnit ? ' 萬／坪' : '');
  }
  function officialLink(sale, sources) {
    const source = sources[sale.source.index];
    if (!source?.url || !sale.source.record) throw new Error('Missing official reference');
    const link = el('a','第 '+format.format(sale.source.record)+' 列 ↗');
    const url=new URL(source.url);
    link.href=url.href;link.target='_blank';link.rel='noopener';
    link.title=(url.pathname==='/DownloadHistory'?'解壓縮後開啟 ':'開啟 ')+'d_lvr_land_a.csv，第 '+sale.source.record+' 列';
    link.setAttribute('aria-label',date(sale.date)+' 成交，'+floor(sale)+'，下載內政部'+source.label+'成交原檔，第 '+sale.source.record+' 列');
    return link;
  }
  function rollingSource(sale,sources) {
    const source=sources[sale.source.index];
    return /^moi-current-\d{8}\.csv$/.test(source.file) && new URL(source.url).pathname==='/Download';
  }
  function currentBatchNote(sales,sources) {
    const notice=el('div',undefined,'buyer-caution');
    for (const sale of sales) {
      const source=sources[sale.source.index];
      notice.append(el('p',floor(sale)+' · '+source.label+' · 交易編號 '+sale.serial+'。'));
    }
    const historic=el('a','按公告日查內政部歷史資料 ↗');
    historic.href='https://plvr.land.moi.gov.tw/DownloadOpenData';historic.target='_blank';historic.rel='noopener';
    notice.append(el('p','這筆資料的當期下載網址會隨公告更換。若檔案已換期，請按上述公告日期找到批次，開啟 d_lvr_land_a.csv 並核對交易編號。'),historic);
    return notice;
  }
  function saleFacts(sale, sources) {
    const block = el('section',undefined,'buyer-record'), list = el('dl');
    const add = (label,value) => list.append(el('dt',label),el('dd',value));
    const size = value => numeric(value) ? format.format(value)+' ㎡（'+(value/sqmPerPing).toFixed(2)+' 坪）' : '未載';
    block.append(el('h5',sale.address.normalize('NFKC')),list);
    add('成交日期',date(sale.date));
    add('格局／用途',[sale.layout,sale.mainUse].filter(Boolean).join(' · ') || '未載');
    add('建物型態',sale.buildingType || '未載');
    add('交易標的',[sale.target,sale.parts].filter(Boolean).join(' · ') || '未載');
    add('移轉面積',size(sale.areaM2));
    add('車位',sale.parkingCount===0 ? '無車位' : [numeric(sale.parkingCount) ? sale.parkingCount+' 個' : '數量未載',sale.parkingType || '類型未載',
      sale.parkingTwd>0 ? money.format(wan(sale.parkingTwd))+' 萬元' : '價款未分列',sale.parkingM2>0 ? size(sale.parkingM2) : '面積未分列'].join(' · '));
    add('扣車後面積',size(sale.netM2));
    add('扣車後總價',numeric(sale.netTwd) ? money.format(wan(sale.netTwd))+' 萬元' : '無法拆算');
    add('官方單價',sale.unitTwdPerM2>0 ? format.format(sale.unitTwdPerM2)+' 元／㎡' : '未載');
    add('原始備註',sale.note || '原檔空白');
    add('交易編號',sale.serial || '未載');
    const source = el('p','內政部 '+sources[sale.source.index].label+' · ');
    const ref=officialLink(sale,sources);
    source.append(ref,el('small','（'+ref.title+'）'));block.append(source);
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
    table.createCaption().textContent='總價與車位價用萬元，單價用萬元／坪。點日期下的列號可下載內政部原檔。';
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
      row(label,[fmt(a),fmt(b),fixed ? unitGap(gap,false) : difference(gap)]);
    }
    function dateAndSource(sale) {
      const link=officialLink(sale,sources), record=el('small',link.textContent);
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
  function pairBody(pair, building, sources) {
    const {first,second} = pair;
    const box = el('div',undefined,'buyer-pair-body');
    box.dataset.pairType=pair.type;box.dataset.pairStatus=pair.status || building.status;
    const gap = unitDifference(first,second), lead=el('div',undefined,'buyer-conclusion');
    const firstFloor=floor(first), secondFloor=floor(second);
    const comparison=pair.type==='repeat' ? firstFloor+' 後一次比前一次' : secondFloor+' 比 '+firstFloor;
    lead.append(el('span',comparison+'，扣車單價相差'),
      el('strong',numeric(gap) ? unitGap(gap,true) : '單價無法比較'));
    const explanations={adjacent:'差額用高樓減低樓，只說明這兩筆成交。',repeat:'差額用後一次減前一次，期間的行情與屋況也可能改變。',unit:'兩戶在同一樓層。差額用第二戶減第一戶，只供同層單價參考。'};
    const scope = el('p',explanations[pair.type],'buyer-scope');
    const cautions = [...new Set(pair.limits || [])];
    const details = el('details',undefined,'buyer-evidence');
    details.append(el('summary','為什麼選這兩筆？核對坪數、車位與原始備註'));
    if (pair.criteria?.length) details.append(notes('選用條件',pair.criteria));
    if (cautions.length) details.append(notes('判讀限制',cautions));
    details.append(saleFacts(first,sources),saleFacts(second,sources));
    const kind=el('p',pair.label+' · '+statusLabel(pair.status || building.status),'buyer-kind');
    if (window.BuyerLegend) kind.append(window.BuyerLegend.trigger('pairs','這組怎麼判定？'));
    box.append(kind,lead,scope);
    const grossGap=delta(first.grossTwd,second.grossTwd), netGap=delta(first.netTwd,second.netTwd);
    if (grossGap*netGap<0) {
      const parkingGap=delta(first.parkingTwd,second.parkingTwd);
      const amount=v=>(v<0?'少 ':'多 ')+money.format(Math.abs(wan(v)))+' 萬';
      const which=pair.type==='repeat' ? '後一次成交' : floor(second);
      box.append(el('p',which+'的車位價'+amount(parkingGap)+'，含車總價'+amount(grossGap)+'，扣車後房地反而'+amount(netGap)+'。','buyer-explain'));
    }
    box.append(saleTable(pair,sources));
    const current=[first,second].filter(sale=>rollingSource(sale,sources));
    if (current.length) box.append(currentBatchNote(current,sources));
    if ((pair.status || building.status)==='reference' || pair.daysApart===0) {
      const warning=(pair.daysApart===0 ? cautions.find(text=>/同日|同天|同一天/.test(text)) : null) || cautions[0] || building.reason;
      if (warning) box.append(el('p','判讀限制：'+warning,'buyer-caution'));
    }
    box.append(details);
    return box;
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
  function renderBuilding(container,building,pairs,sources,district,key) {
    const card=el('section',undefined,'buyer-comparison');
    card.dataset.buyerStatus=building.status;card.setAttribute('aria-label','門牌成交逐筆比較');
    const heading=el('div',undefined,'buyer-heading');
    heading.append(el('h3','這個門牌的成交怎麼比？'),el('span',statusLabel(building.status),'buyer-status'));
    card.append(heading);
    if (building.status==='comparable') {
      const strong=pairs.filter(p=>p.status==='comparable');
      const adjacent=strong.filter(p=>p.type==='adjacent').length,repeat=strong.filter(p=>p.type==='repeat').length;
      const scope=el('p','達到可逐筆比較的成交組：相鄰樓層 '+format.format(adjacent)+' 組、同戶歷次 '+format.format(repeat)+' 組。','buyer-scope');
      scope.dataset.buyerStrongTypes='';card.append(scope);
    }
    if (window.BuyerLegend) card.append(window.BuyerLegend.trigger('pairs','門牌標籤怎麼判定？'));
    const entry=new URLSearchParams(location.search);
    const targetsDoor=entry.get('view')==='doors' && entry.get('district')===district && entry.get('door')===key;
    const targetsCommunity=entry.has('community') && entry.get('comparisonDoor')===key;
    const requested=(targetsDoor || targetsCommunity) && (entry.has('a') || entry.has('b'));
    const start=requested ? pairs.findIndex(p=>p.first.serial===entry.get('a') && p.second.serial===entry.get('b')) : 0;
    const missingPair=requested && start<0 ? el('p','找不到連結指定的兩筆交易。'+(pairs.length?'可重新選擇本門牌現有的成交組。':'本門牌目前沒有可選成交組。'),'buyer-caution') : null;
    if (missingPair) card.append(missingPair);
    if (pairs.length) {
      const body=el('div');
      const showPair=(pair, fromPicker=false)=>{
        if (fromPicker) missingPair?.remove();
        body.replaceChildren(pairBody(pair,building,sources),bookingLink(district,key,building.door,pair));
        card.dataset.pairA=pair.first.serial;card.dataset.pairB=pair.second.serial;
        container.dispatchEvent(new CustomEvent('buyer-pair-selected',{detail:{a:pair.first.serial,b:pair.second.serial}}));
        if (fromPicker && (targetsDoor || targetsCommunity)) {
          const url=new URL(location.href);
          url.searchParams.set('a',pair.first.serial);url.searchParams.set('b',pair.second.serial);
          history.replaceState(history.state,'',url);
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
          const title='第 '+(i+1)+' 組 · '+type+(p.type==='repeat' ? ' · '+p.first.date.slice(0,4)+'–'+p.second.date.slice(0,4) : '');
          select.add(new Option(title,String(i)));
        });
        select.value=start<0 ? '' : String(start);
        select.onchange=()=>showPair(pairs[Number(select.value)],true);
        label.append(select);card.append(label);
      }
      if (start>=0) showPair(pairs[start]);
      else body.append(bookingLink(district,key,building.door));
      card.append(body);
    } else {
      card.append(el('p',building.reason || '尚無符合條件的兩筆成交。','buyer-no-pair'));
    }
    if (pairs.length) {
      const coverage=building.pairCount>pairs.length ? '符合 '+format.format(building.pairCount)+' 組，這裡列出 '+pairs.length+' 組。' : '';
      if (coverage || building.reason) card.append(el('p',coverage+(building.reason || ''),'buyer-scope'));
    }
    if (building.historyCount) card.append(window.BuyerHistory.panel(district,key,building.historyCount));
    card.append(inventory(building));
    if (!pairs.length) card.append(bookingLink(district,key,building.door));
    container.replaceChildren(card);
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
  window.BuyerComparisons={getManifest,getDistrict,getDistrictAudit,mountBuilding,statusLabel};
})();
