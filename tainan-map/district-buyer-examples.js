(() => {
  'use strict';
  const openButton = document.getElementById('openDistrictBuyerExamples');
  if (!openButton) return;
  const dataURL = new URL('buyer-examples.json', document.currentScript.src);
  dataURL.search = new URL(document.currentScript.src).search;
  const count = new Intl.NumberFormat('zh-TW');
  const price = new Intl.NumberFormat('zh-TW',{minimumFractionDigits:2,maximumFractionDigits:2});
  const hrefFor = district => {
    const url = new URL(location.pathname, location.origin);
    url.searchParams.set('view','examples');
    if (district) url.searchParams.set('district',district);
    return url.href;
  };
  function el(tag, text, className) {
    const element = document.createElement(tag);
    if (text !== undefined) element.textContent = text;
    if (className) element.className = className;
    return element;
  }
  function link(label, url) {
    const element = el('a',label);
    element.href = url;
    return element;
  }
  function sourceLink(source) {
    const element = link('內政部 '+source.label+' · 第 '+count.format(source.record)+' 列 ↗',source.url);
    element.target='_blank';element.rel='noopener';element.dataset.exampleSource='';
    element.title=(new URL(source.url).pathname.endsWith('/DownloadHistory')?'解壓縮後開啟 ':'開啟 ')+'d_lvr_land_a.csv，按原檔順序查看第 '+source.record+' 列';
    return element;
  }
  function proofLink(label, address) {
    const anchor=link(label,address);
    anchor.className='example-open-door';
    anchor.dataset.exampleOpenDoor='';
    return anchor;
  }
  function direction(delta) {
    if (delta===0) return '高低樓扣車單價相同';
    const magnitude=Math.abs(delta);
    const change=magnitude<.01 ? count.format(Math.round(magnitude*10000))+' 元' : price.format(magnitude)+' 萬';
    return '高一層每坪'+(delta>0?'多約 ':'少約 ')+change;
  }
  function saleLine(sale) {
    const li=el('li'), heading=el('div',undefined,'example-sale-line');
    const time=el('time',sale.date.replaceAll('-','/'));time.dateTime=sale.date;
    const floor=sale.floor<0?'地下 '+(-sale.floor)+' 樓':sale.floor+' 樓';
    heading.append(el('strong',floor+(sale.unitSuffix || '')),time,el('span',price.format(sale.unitWan)+' 萬／坪'));
    li.append(heading,sourceLink(sale.source));
    return li;
  }
  function pairCard(tier, pair, absent) {
    const card=el('section',undefined,'example-tier');
    card.dataset.exampleTier=tier;
    const kind=tier==='strong'?'可逐筆比較':'僅供參考';
    card.append(el('h3',kind));
    if (!pair) {
      card.append(el('p',absent,'example-absent'));
      return card;
    }
    card.append(el('h4',pair.address),el('p',direction(pair.deltaUnitWan),'example-gap'));
    const dates=pair.daysApart===0?'兩筆在同一天成交。':'兩筆相隔 '+count.format(pair.daysApart)+' 天。';
    card.append(el('p',dates+'以下為扣車後每坪單價。'));
    const list=el('ul',undefined,'example-sales');
    list.append(saleLine(pair.first),saleLine(pair.second));
    card.append(list);
    const weakReasons=tier==='weak' ? pair.weakReasons : [];
    const caution=weakReasons[0] || pair.limits[0];
    if (caution) card.append(el('p',caution,'example-limit'));
    const criteria=el('details',undefined,'example-criteria'), notes=el('ul');
    criteria.append(el('summary','為什麼選這兩筆？'));
    for (const text of [...new Set([...weakReasons,...pair.criteria,...pair.limits])]) notes.append(el('li',text));
    notes.append(el('li','原始列號按內政部臺南市買賣主檔 d_lvr_land_a.csv 的順序。若下載的是壓縮檔，請先解壓縮再開啟這個檔案。'));
    criteria.append(notes);
    card.append(criteria,proofLink('到門牌核對這兩筆成交 →',pair.url));
    return card;
  }
  function insufficientCard(example, absent) {
    const card=el('section',undefined,'example-tier');
    card.dataset.exampleTier='insufficient';card.append(el('h3','無法配對'));
    if (!example) {
      card.append(el('p',absent,'example-absent'));
      return card;
    }
    card.append(el('h4',example.address),el('p',example.reason),
      el('p','此門牌收錄 '+count.format(example.rows)+' 筆，通過逐筆篩選 '+count.format(example.eligible)+' 筆。'));
    card.append(el('p','抽看其中一筆 · '+(example.date || '日期未載')+' · 移轉層次 '+(example.scope || '未登載')),sourceLink(example.source),
      proofLink('查此門牌的成交紀錄 →',example.url));
    return card;
  }
  const dialog=el('dialog');dialog.id='districtBuyerExamples';
  dialog.setAttribute('aria-labelledby','districtBuyerExamplesTitle');
  const header=el('header'), title=el('h2','各區樓層成交實例'), close=el('button','回地圖 ×');
  title.id='districtBuyerExamplesTitle';
  close.type='button';close.setAttribute('aria-label','關閉各區樓層成交實例');
  header.append(title,close);
  const viewport=el('div',undefined,'examples-scroll');
  dialog.append(header,viewport);document.body.append(dialog);
  openButton.setAttribute('aria-controls',dialog.id);
  let request;
  function getData() {
    if (!request) request=fetch(dataURL,{cache:'no-cache',credentials:'omit'}).then(async response=>{
      if (!response.ok) throw Error('Examples HTTP '+response.status);
      const data=await response.json();
      if (data.schema!==1 || !Array.isArray(data.districts) || new Set(data.districts.map(d=>d.district)).size!==37) throw Error('District inventory incomplete');
      return data;
    }).catch(error=>{request=null;throw error;});
    return request;
  }
  function directory(data, onSelect) {
    const details=el('details',undefined,'examples-directory'), table=el('table');
    details.append(el('summary','37 區樓層配對一覽'));
    table.createCaption().textContent='依行政區列出門牌總數、可逐筆比較及僅供參考的相鄰樓層組數';
    const head=table.createTHead().insertRow();
    for (const label of ['行政區','門牌數','可比組','參考組']) {
      const cell=el('th',label);cell.scope='col';head.append(cell);
    }
    const body=table.createTBody();
    for (const district of data.districts) {
      const row=body.insertRow(), cell=el('th'), anchor=link(district.district,hrefFor(district.district));
      anchor.dataset.exampleDistrict=district.district;
      anchor.onclick=event=>{
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();onSelect(district.district,true);
      };
      cell.scope='row';cell.append(anchor);row.append(cell);
      for (const n of [district.counts.doors,district.counts.strong,district.counts.weak]) row.insertCell().textContent=count.format(n);
    }
    details.append(table);return details;
  }
  function districtSummary(d, data) {
    const section=el('section',undefined,'example-selected');
    section.setAttribute('aria-label',d.district+'樓層成交案例');
    const counts=d.counts, period=d.period;
    section.append(el('h3',d.district+'的成交證據'),el('p','本區 '+count.format(counts.doors)+' 個門牌，找到 '+
      count.format(counts.strong)+' 組可逐筆比較、'+count.format(counts.weak)+' 組僅供參考的相鄰樓層成交。'));
    const rules=el('button','怎麼判定可比、參考或無法配對？','example-rules');
    rules.type='button';rules.dataset.buyerLegend='pairs';rules.setAttribute('aria-haspopup','dialog');
    const more=el('details',undefined,'example-counts');
    more.append(el('summary','核對本區筆數、門牌與期間'),
      el('p','官方建物買賣共 '+count.format(counts.marketRows)+' 筆。可歸入這批門牌 '+count.format(counts.rows)+' 筆，其中 '+
        count.format(counts.eligible)+' 筆通過逐筆篩選。另外，未歸入上述門牌的有住宅 '+count.format(counts.unassignedRows)+' 筆、其他用途 '+count.format(counts.otherUseRows)+' 筆。'),
      el('p','可逐筆比較的相鄰樓層見於 '+count.format(counts.strongDoors)+' 個門牌，較弱參考見於 '+count.format(counts.weakDoors)+
        ' 個門牌，同一門牌可能同時有兩種。另有同戶歷次 '+count.format(counts.repeatPairs)+' 組、同層不同戶 '+count.format(counts.unitPairs)+' 組。任何類型都無配對的門牌有 '+count.format(counts.unavailableDoors)+' 個。'),
      el('p',(period.from && period.to ? '本區已歸戶且日期可核的成交從 '+period.from+' 到 '+period.to+'。' : '本區沒有可核對的已歸戶成交日期。')+
        (period.pendingRows ? '另有 '+count.format(period.pendingRows)+' 筆日期待核。' : '')),
      el('p','資料快照 '+data.asOf+'。'+data.coverage),
      el('p','點案例的列號可下載官方原檔。若為壓縮檔，開啟其中的 d_lvr_land_a.csv，保留原始排序並核對列號。'));
    const official=link('內政部實價登錄資料下載頁 ↗',data.sourceHome);
    official.target='_blank';official.rel='noopener';more.append(official);
    section.append(rules,more);
    return section;
  }
  async function open(requested) {
    if (!dialog.open) {
      dialog.showModal();close.focus({preventScroll:true});
    }
    viewport.replaceChildren(el('p','正在讀取各區成交實例…'));
    try {
      const data=await getData();
      if (!dialog.open) return;
      const districts=new Map(data.districts.map(d=>[d.district,d]));
      const pick=el('select');pick.id='buyerExampleDistrict';
      // 返回時由網址決定行政區，避免瀏覽器還原表單時蓋掉已選的值。
      pick.autocomplete='off';
      const label=el('label','想看哪個行政區？');label.htmlFor=pick.id;
      pick.add(new Option('請選行政區',''));
      for (const name of districts.keys()) pick.add(new Option(name,name));
      const intro=el('p','同一門牌，高一層實際差多少？選一區看當地成交，每個差額只適用列出的兩筆。','examples-intro');
      const content=el('div'), list=directory(data,select);
      const share=link('本區固定連結','');share.className='example-share';
      const toolbar=el('div',undefined,'examples-picker');toolbar.append(label,pick,share);
      const region=el('p');region.className='example-announcement';region.setAttribute('role','status');
      viewport.replaceChildren(intro,toolbar,region,content,list);
      function select(name, keyboardFocus=false) {
        const d=districts.get(name);
        pick.value=d?.district || '';
        const url=hrefFor(pick.value);history.replaceState(history.state,'',url);
        share.href=url;share.hidden=!d;
        content.replaceChildren();
        region.textContent=!d && name ? '找不到連結指定的行政區，請從 37 區名單選擇。' : '';
        if (d) content.append(districtSummary(d,data),pairCard('strong',d.strong,d.absent.strong),
          pairCard('weak',d.weak,d.absent.weak),insufficientCard(d.insufficient,d.absent.insufficient));
        list.open=!d;viewport.scrollTop=0;
        if (keyboardFocus) pick.focus({preventScroll:true});
      }
      pick.onchange=()=>select(pick.value);
      select(requested || '');
    } catch {
      if (!dialog.open) return;
      const retry=el('button','重新讀取');retry.type='button';retry.onclick=()=>open(requested);
      viewport.replaceChildren(el('p','各區案例暫時讀取失敗。'),retry);
    }
  }
  function closeExamples() {
    if (history.state?.districtExamplePanel) {
      history.back();
      return;
    }
    const url=new URL(location.href);
    url.searchParams.delete('view');
    location.replace(url);
  }
  close.onclick=closeExamples;
  dialog.addEventListener('cancel',event=>{event.preventDefault();closeExamples();});
  dialog.addEventListener('close',()=>openButton.focus({preventScroll:true}));
  window.addEventListener('popstate',()=>{
    const entry=new URLSearchParams(location.search);
    if (entry.get('view')==='examples') open(entry.get('district'));
    else if (dialog.open) dialog.close();
  });
  openButton.onclick=()=>{
    const name=document.getElementById('districtSelect')?.value;
    history.pushState({...history.state,districtExamplePanel:true},'',hrefFor(name));
    open(name);
  };
  const initial=new URLSearchParams(location.search);
  if (initial.get('view')==='examples') open(initial.get('district'));
})();
