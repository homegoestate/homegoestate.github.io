(() => {
  'use strict';
  const script = new URL(document.currentScript.src);
  const base = new URL('door-buildings/', script);
  const $ = id => document.getElementById(id);
  const number = n => n.toLocaleString('zh-TW');
  const norm = value => value.normalize('NFKC').replace(/\s/g,'').replace(/臺/g,'台')
    .replace(/^台南[縣市]/,'').replace(/([一二三四五六七八九])段/g, (_,n) => '〇一二三四五六七八九'.indexOf(n)+'段');
  const svgNS = 'http://www.w3.org/2000/svg';
  function el(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }
  function button(label, action) {
    const node = el('button',label);
    node.type = 'button';
    node.onclick = action;
    return node;
  }
  async function fetchData(url, digest) {
    const response = await fetch(url,{credentials:'omit',cache:digest ? 'default' : 'no-cache'});
    if (!response.ok) throw new Error('Door data HTTP '+response.status);
    if (!digest) return response.json();
    const bytes = await response.arrayBuffer();
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),
      n=>n.toString(16).padStart(2,'0')).join('');
    if (hash !== digest) throw new Error('Door data digest mismatch');
    return JSON.parse(new TextDecoder().decode(bytes));
  }
  function mount(map) {
    let active = false, generation = 0, selection = 0;
    let directory, loadingDirectory, records = [], focusOnLoad, lastFocus, currentGroup, highlightedDoor;
    let index, inventoryLoading=false, listed=[], page=0;
    let previousSearch = '', searchOrigin = null, dialogOrigin = null;
    const pane = $('doorBrowser'), toggle = $('doorMapToggle'), select = $('doorDistrict'), query = $('doorQuery');
    const filter=$('doorBuyerFilter'), buyers=window.BuyerComparisons;
    const status = $('doorMapStatus'), retry = $('doorRetry'), matches = $('doorMatches');
    const pins = $('pins');
    const dialog = el('dialog',undefined,'door-dialog');
    dialog.setAttribute('aria-labelledby','doorTitle');
    const head = el('header'), title = el('h2');
    title.id = 'doorTitle';
    const close = button('回地圖 ×',()=>dialog.close());
    close.setAttribute('aria-label','關閉門牌成交視窗');
    head.append(title,close);
    const content = el('div',undefined,'door-content');
    dialog.append(head,content);
    document.body.append(dialog);
    for (const name of [...map.names].sort((a,b)=>a.localeCompare(b,'zh-TW'))) select.add(new Option(name,name));
    const cached = new Map();
    function loadDirectory() {
      if (!loadingDirectory) {
        const url = new URL('manifest.json',base);
        url.search = script.search;
        loadingDirectory = fetchData(url).then(data=>{
          if (!data.districts || !data.plateSource?.url) throw new Error('Invalid door manifest');
          directory = data;
          return data;
        }).catch(error=>{loadingDirectory=null;throw error;});
      }
      return loadingDirectory;
    }
    async function districtData(name) {
      const manifest = await loadDirectory(), entry = manifest.districts[name];
      if (!entry) return [];
      if (cached.has(entry.file)) return cached.get(entry.file);
      const list = await fetchData(new URL(entry.file,base),entry.sha256);
      if (!Array.isArray(list) || list.length !== entry.count) throw new Error('Wrong door count');
      for (const item of list) {
        if (item.district !== name || !Number.isFinite(item.lng) || !Number.isFinite(item.lat)) throw new Error('Invalid door location');
        item.xy = map.project([item.lng,item.lat]);
        item.search = norm(item.door);
      }
      list.sort((a,b)=>b.adjacentPairs-a.adjacentPairs || b.count-a.count || a.id.localeCompare(b.id));
      if (cached.size >= 3) cached.delete(cached.keys().next().value);
      cached.set(entry.file,list);
      return list;
    }
    function setActive(on) {
      active = on;
      document.body.classList.toggle('door-mode',on);
      toggle.setAttribute('aria-pressed',String(on));
      toggle.textContent = on ? '← 返回社區地圖' : '依行政區找門牌';
      pane.hidden = !on;
      retry.hidden = true;
    }
    function clearEntryURL() {
      const url = new URL(location.href);
      if (url.searchParams.get('view') !== 'doors') return;
      for (const key of ['view','district','door','a','b']) url.searchParams.delete(key);
      const state = {...history.state};
      delete state.doorLookup;
      history.replaceState(state,'',url);
    }
    function leave(repaint=true) {
      generation++; selection++;
      searchOrigin = null; dialogOrigin = null; previousSearch = '';
      focusOnLoad = null; currentGroup = null; records = [];listed=[];index=null;highlightedDoor=null;
      if (dialog.open) dialog.close();
      setActive(false);
      clearEntryURL();
      if (repaint) map.repaint();
    }
    function failure(message,again) {
      status.textContent = message;
      retry.hidden = false;
      retry.onclick = again;
    }
    async function enter(name, id, options={}) {
      const epoch = ++generation;
      const saved = options.resumeLookup ? history.state?.doorLookup : null;
      const restore = saved?.name === name && saved?.id === id && typeof saved?.text === 'string';
      previousSearch = restore ? saved.text : map.getSearch();
      searchOrigin = (options.fromSearch || restore) && id ? {name,id,text:previousSearch} : null;
      dialogOrigin = null;
      map.prepare();setActive(true);
      filter.value=options.filter || 'all';
      status.textContent = '正在載入門牌地圖…';
      query.value = '';matches.replaceChildren();records = [];focusOnLoad = null;
      try {
        const manifest = await loadDirectory();
        if (!active || epoch !== generation) return;
        if (name && !map.names.includes(name)) {
          status.textContent = '這個連結的行政區無法辨識，請另選行政區。';
          select.selectedIndex = -1;
          return;
        }
        const first = name || map.getDistrict() || Object.keys(manifest.districts)
          .filter(key=>map.names.includes(key)).sort((a,b)=>manifest.districts[b].count-manifest.districts[a].count)[0];
        if (!first) throw new Error('No door district');
        focusOnLoad = id ? {id,locate:options.locate} : {sample:true};
        if (first === map.getDistrict()) districtChanged(first); else map.choose(first);
      } catch {
        if (active && epoch===generation) failure('門牌目錄讀取失敗。',()=>enter(name,id,options));
      }
    }
    async function districtChanged(name) {
      if (!active) return;
      if (!name || document.body.dataset.guide !== 'price') {leave(false);return;}
      const epoch = ++generation, focus = focusOnLoad;
      focusOnLoad = null;
      if (!focus) {searchOrigin = null; dialogOrigin = null; clearEntryURL();}
      records = [];listed=[];index=null;page=0;currentGroup = null;inventoryLoading=true;
      highlightedDoor=focus?.locate ? focus.id : null;
      select.value = name;
      // enter() already cleared the previous search before revealing the input.
      // Keep anything the buyer typed while waiting for the door directory.
      if (!focus) query.value = '';
      matches.replaceChildren();retry.hidden=true;
      status.textContent = '正在載入'+name+'門牌…';
      try {
        const inventory=buyers.getDistrict(name).catch(()=>null);
        const list = await districtData(name);
        if (!active || epoch !== generation) return;
        records = list;listed=list;
        showMatches();map.repaint();
        if (focus?.id?.startsWith('door-')) {
          const item = list.find(b=>b.id===focus.id);
          if (item && focus.locate) {
            map.focusPoint(item.xy,.8);
            $('mapSvg').scrollIntoView({block:'center'});
          } else if (item) showBuilding(item);
        } else if (focus?.sample && list.length) {
          map.focusPoint(list[0].xy,2.2);
        }
        const loaded=await inventory;
        if (!active || epoch!==generation) return;
        inventoryLoading=false;
        if (!loaded) {
          showMatches();map.repaint();
          failure('成交比較目錄讀取失敗。可重試或點地圖上的門牌。',()=>{focusOnLoad=focus;districtChanged(name);});
          return;
        }
        index=loaded;
        const pinsById=new Map(list.map(item=>[item.id,item]));
        listed=Object.entries(index.buildings).map(([id,b])=>pinsById.get(id) ||
          {id,door:b.door,district:name,count:b.rows,height:b.height,completed:b.completed,type:b.buildingType,search:norm(b.door)});
        for (const item of list) if (!index.buildings[item.id]) listed.push(item);
        listed.sort((a,b)=>(index.buildings[b.id]?.pairCount || 0)-(index.buildings[a.id]?.pairCount || 0) || b.count-a.count || a.id.localeCompare(b.id));
        showMatches();map.repaint();
        if (focus?.id) {
          const item=listed.find(b=>b.id===focus.id);
          if (!item) status.textContent='這個門牌未收錄於本區目前的資料。請另查路名或號碼。';
          else if (focus.locate) status.textContent='已定位'+item.door+'，點金色外框的圖釘查看逐筆成交。';
          else if (!focus.id.startsWith('door-')) showLedgerBuilding(item);
        }
      } catch {
        if (active && epoch === generation) failure(name+'門牌資料讀取失敗。',()=>{focusOnLoad=focus;districtChanged(name);});
      }
    }
    function matchesFilter(id) {
      if (filter.value==='all') return true;
      const building=index?.buildings[id];
      if (!building) return false;
      if (filter.value==='history') return building.historyCount>=2;
      if (filter.value==='historyOnly') return building.historyCount>=2 && !building.pairCount;
      return building.status===filter.value;
    }
    function showMatches() {
      const term = norm(query.value);
      matches.replaceChildren();
      if (!term && filter.value==='all') {
        status.textContent = select.value+'有 '+number(records.length)+' 個門牌圖釘。'+(index ? '可搜尋 '+number(listed.length)+' 筆門牌建物，含無圖釘的門牌。' : '正在讀取成交比較目錄…');
        return;
      }
      if (filter.value!=='all' && !index) {
        status.textContent=inventoryLoading ? '正在讀取本區的成交比較目錄…' : '成交比較目錄尚未載入。';return;
      }
      const found = listed.filter(b=>b.search.includes(term) && matchesFilter(b.id));
      const pages=Math.ceil(found.length/15);
      page=Math.min(page,Math.max(pages-1,0));
      status.textContent = found.length ? '找到 '+number(found.length)+' 筆門牌建物。'+(pages>1?'目前顯示第 '+(page*15+1)+' 至 '+Math.min(page*15+15,found.length)+' 筆。':'') : '本區目前沒有符合這組條件的門牌。';
      for (const item of found.slice(page*15,page*15+15)) matches.append(buildingButton(item));
      if (pages>1) {
        const change=offset=>{page+=offset;showMatches();matches.scrollTop=0;matches.querySelector('button')?.focus({preventScroll:true});};
        const nav=el('nav',undefined,'door-pages'), prev=button('上一頁',()=>change(-1)),next=button('下一頁',()=>change(1));
        prev.disabled=page===0;next.disabled=page+1>=pages;nav.append(prev,el('span',(page+1)+' / '+pages),next);matches.append(nav);
      }
    }
    function caption() {
      if (!active || !map.getDistrict()) return;
      $('mapTitle').textContent = map.getDistrict()+'門牌樓層地圖';
      $('mapHint').textContent = '點圖釘查成交；沒有圖釘的門牌可用清單查';
      $('mapStatus').textContent = '';
      $('legendText').textContent = '數字為附近門牌數';
    }
    function buildingButton(item) {
      const node = button('',()=>item.xy ? showBuilding(item) : showLedgerBuilding(item));
      node.dataset.doorResult = item.id;
      const building=index?.buildings[item.id], identity=[item.height ? '地上 '+item.height+' 樓' : '',item.completed ? '完工 '+item.completed : '',item.type].filter(Boolean).join(' · ');
      const summary=el('span',undefined,'door-option');
      summary.append(el('strong',item.door),el('small',identity));
      const evidence=[building ? buyers.statusLabel(building.status) : '',building?.historyCount>=2 && !building.pairCount ? '可看歷次' : '',number(item.count)+' 筆成交',item.xy ? '' : '無獨立圖釘'].filter(Boolean).join(' · ');
      node.append(summary,el('small',evidence));
      return node;
    }
    function renderPins(container, px) {
      const groups = new Map(), cell = 56*px;
      // Use the SVG's actual screen bounds, including any space outside the viewBox from aspect-ratio fitting.
      const svg = $('mapSvg'), matrix = svg.getScreenCTM(), rect = svg.getBoundingClientRect();
      if (!matrix || !px || !rect.width || !rect.height) {container.replaceChildren();return;}
      const left = (rect.left-matrix.e)*px-cell, top = (rect.top-matrix.f)*px-cell;
      const right = (rect.right-matrix.e)*px+cell, bottom = (rect.bottom-matrix.f)*px+cell;
      for (const item of records) {
        if (!matchesFilter(item.id)) continue;
        const [x,y] = item.xy;
        if (x<left || x>right || y<top || y>bottom) continue;
        const key = Math.floor((x-left)/cell)+'/'+Math.floor((y-top)/cell);
        if (!groups.has(key)) groups.set(key,{items:[],x:0,y:0});
        const group=groups.get(key);group.items.push(item);group.x+=x;group.y+=y;
      }
      // A cell centroid can fall on its edge. Combine neighboring tap targets that overlap.
      const clusters=[];
      for (const group of groups.values()) {
        for (let i=0;i<clusters.length;) {
          const other=clusters[i];
          if (Math.abs(group.x/group.items.length-other.x/other.items.length)<45*px &&
              Math.abs(group.y/group.items.length-other.y/other.items.length)<58*px) {
            group.items.push(...other.items);group.x+=other.x;group.y+=other.y;
            clusters.splice(i,1);i=0;
          } else i++;
        }
        clusters.push(group);
      }
      const batch = document.createDocumentFragment();
      for (const group of clusters) {
        const n=group.items.length, item=group.items[0];
        const node = document.createElementNS(svgNS,'g'), shape = document.createElementNS(svgNS,'g');
        node.setAttribute('class','door-pin');
        if (highlightedDoor && group.items.some(b=>b.id===highlightedDoor)) node.classList.add('door-pin-highlight');
        node.setAttribute('transform','translate('+group.x/n+' '+group.y/n+')');
        node.setAttribute('tabindex','0');node.setAttribute('role','button');
        const label = n===1 ? item.door+'，查看樓層成交' : '附近 '+n+' 個門牌，展開清單';
        node.setAttribute('aria-label',label);node.dataset.doorCount=n;
        if (n===1) node.dataset.doorId=item.id;
        const tip=document.createElementNS(svgNS,'title');tip.textContent=label;
        shape.setAttribute('class','pin-scale');shape.setAttribute('transform','scale('+px+')');
        shape.innerHTML = n===1
          ? '<path class="door-icon" d="M0 0C-3 -5 -14 -14 -14 -24a14 14 0 1 1 28 0C14 -14 3 -5 0 0Z"/><path d="M-6 -19v-12H6v12ZM-3 -27h2m2 0h2m-6 4h2m2 0h2" fill="none" stroke="#fff8e5" stroke-width="1.7"/>'
          : '<circle class="door-cluster" r="18"/><text text-anchor="middle" dy=".35em">'+n+'</text>';
        const target=document.createElementNS(svgNS,'rect');target.setAttribute('x','-22');target.setAttribute('y',n===1?'-40':'-22');target.setAttribute('width','44');target.setAttribute('height','44');target.setAttribute('fill','transparent');
        shape.append(target);node.append(tip,shape);batch.append(node);
        const run = ()=>{if(n===1) showBuilding(item);else showGroup(group.items);};
        node.onclick = e=>{e.stopPropagation();if(!map.isDragging())run();};
        node.onkeydown = e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();run();}};
      }
      container.replaceChildren(batch);
      container.dataset.representedCount = String(clusters.reduce((sum,g)=>sum+g.items.length,0));
      container.dataset.clusterCount = String(clusters.filter(g=>g.items.length>1).length);
    }
    function openPanel(label, id) {
      selection++;
      dialog.onclick = null;
      dialogOrigin = searchOrigin?.id === id && id ? searchOrigin : null;
      close.textContent = dialogOrigin ? '回搜尋 ×' : '回地圖 ×';
      close.setAttribute('aria-label', dialogOrigin ? '關閉門牌成交並回到搜尋結果' : '關閉門牌成交視窗');
      if (!dialog.open) {
        lastFocus = document.activeElement;
        dialog.showModal();
      }
      title.textContent = label;content.replaceChildren();content.scrollTop=0;close.focus({preventScroll:true});
      return selection;
    }
    function showGroup(group, page=0) {
      currentGroup = {group,page};
      openPanel('附近 '+number(group.length)+' 個門牌');
      const list = el('div',undefined,'door-list');
      for (const item of group.slice(page*15,page*15+15)) list.append(buildingButton(item));
      content.append(list);
      if (group.length>15) {
        const pages=el('nav',undefined,'door-pages'), prev=button('上一頁',()=>showGroup(group,page-1)),next=button('下一頁',()=>showGroup(group,page+1));
        prev.disabled = page===0;next.disabled = (page+1)*15>=group.length;
        pages.append(prev,el('span',(page+1)+' / '+Math.ceil(group.length/15)),next);content.append(pages);
      }
    }
    function shareLink(item) {
      const url = new URL(location.pathname,location.origin);
      url.searchParams.set('view','doors');url.searchParams.set('district',item.district);url.searchParams.set('door',item.id);
      return url.href;
    }
    function shareActions(item, comparison) {
      const share = el('a','此門牌固定連結');share.href=shareLink(item);
      const actions = el('div',undefined,'door-actions');
      const copy = button('複製連結',async()=>{
        try {await navigator.clipboard.writeText(share.href);copy.textContent='已複製連結';}
        catch {share.focus();copy.textContent='可長按固定連結複製';}
      });
      comparison.addEventListener('buyer-pair-selected',event=>{
        const url=new URL(shareLink(item));
        url.searchParams.set('a',event.detail.a);url.searchParams.set('b',event.detail.b);
        share.href=url.href;share.textContent='此成交組固定連結';copy.textContent='複製連結';
      });
      actions.append(share,copy);
      const districtExamples=new URL(location.pathname,location.origin);
      districtExamples.search=new URLSearchParams({view:'examples',district:item.district});
      const back=el('a','看'+item.district+'的樓層成交實例');back.href=districtExamples.href;
      const from=document.referrer ? new URL(document.referrer) : null;
      if (from?.origin===location.origin && from.pathname===location.pathname &&
          from.searchParams.get('view')==='examples' && from.searchParams.get('district')===item.district) {
        back.onclick=event=>{
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || history.length<2) return;
          event.preventDefault();history.back();
        };
      }
      actions.append(back);
      if (currentGroup) actions.append(button('回附近門牌',()=>showGroup(currentGroup.group,currentGroup.page)));
      return actions;
    }
    function mountComparison(item) {
      const slot=el('div',undefined,'buyer-comparison-slot');
      content.append(slot);buyers.mountBuilding(slot,item.district,item.id,item.door);
      return slot;
    }
    function openDoorPanel(item) {
      const epoch = openPanel(item.door,item.id);
      title.replaceChildren(window.BuildingPlace.mapLink(item.door,item.district));
      content.append(window.BuildingPlace.doorContext(item));
      // A mobile webview may reopen the map document when the user returns from Maps or the official file.
      dialog.onclick = event => {
        const link = event.target.closest('a[target="_blank"]');
        if (!link) return;
        const url = new URL(shareLink(item));
        const card = content.querySelector('.buyer-comparison');
        if (card?.dataset.pairA && card.dataset.pairB) {
          url.searchParams.set('a',card.dataset.pairA);
          url.searchParams.set('b',card.dataset.pairB);
        }
        history.replaceState({...history.state,doorLookup:dialogOrigin},'',url);
      };
      return epoch;
    }
    function showLedgerBuilding(item) {
      openDoorPanel(item);
      const comparison=mountComparison(item);
      const building=index.buildings[item.id];
      const positionNote=building.origin==='community' ? '可對照具名社區內的門牌，沒有這一棟的獨立圖釘。' : '成交地址可辨識，尚無可對照的門牌點位。';
      const identity=[building.buildingType,building.completed ? '完工 '+building.completed : '',building.height ? '地上 '+building.height+' 樓' : ''].filter(Boolean);
      content.append(el('p',[...identity,positionNote].join(' · '),'door-note'));
      const actions=shareActions(item,comparison);
      const lookup=new URL(location.pathname,location.origin);
      lookup.searchParams.set('view','market');lookup.searchParams.set('district',item.district);
      lookup.searchParams.set('q',item.door.replace(item.district,''));
      const ledger=el('a','搜尋這個地址的原始成交');ledger.href=lookup;actions.append(ledger);
      for (const id of building.communityIds || []) {
        const url=new URL(location.pathname,location.origin);url.searchParams.set('community',id);
        const anchor=el('a','查看對應社區');anchor.href=url;actions.append(anchor);
      }
      content.append(actions);
    }
    async function showBuilding(item) {
      const epoch = openDoorPanel(item);
      map.focusPoint(item.xy,highlightedDoor===item.id ? .8 : 2.2);
      const comparison=mountComparison(item);
      const info = el('p',item.type+' · 完工 '+item.completed+' · 地上 '+item.height+' 樓。下表依期間計算每層的中位單價，可展開核對各筆成交。');
      const source = el('a','臺南市 114 年門牌點位 · 原檔第 '+number(item.plateRow)+' 列 ↗');
      source.href = directory.plateSource.url;source.target='_blank';source.rel='noopener';
      const stats=el('details',undefined,'buyer-floor-stats');
      stats.append(el('summary','各樓層成交明細與中位單價'));
      const table = el('section','正在核對本門牌的成交明細…','address-floors door-table');
      stats.append(info,table);content.append(stats,shareActions(item,comparison),source,el('p','門牌點位由戶政人工標註，供位置參考。不同門牌可能屬同一棟或同一社區。樓層成交依門牌、完工日、建物型態與總樓層核對。','door-note'));
      try {
        const {manifest,items} = await window.MapMarketLedger.saleRowsForDistrict(item.district,directory.marketManifestSha256);
        if (selection !== epoch || !dialog.open) return;
        const refs=new Set(item.refs.map(pair=>pair.join('/'))), entries=[];
        for (const {row} of items) {
          const key=row[8]+'/'+row[9];
          if (!refs.delete(key)) continue;
          const id=window.AddressFloors.identify(row,item.district);
          if (!id || row[12] || id.height!==item.height || id.completed!==item.completed ||
              manifest.labels.types[row[2]]!==item.type) throw new Error('Inconsistent building identity');
          const door=id.door.slice(item.district.length), expected=item.door.slice(item.district.length);
          const prefix=door.slice(0,door.length-expected.length);
          if (!door.endsWith(expected) || !/^(?:.{1,9}[里村])?(?:[〇零一二三四五六七八九十百0-9]+鄰)?$/u.test(prefix))
            throw new Error('Inconsistent door address');
          entries.push({row,level:id.level});
        }
        if (refs.size || entries.length!==item.count || entries.length!==item.refs.length) throw new Error('Missing door rows');
        table.replaceChildren();
        window.AddressFloors.renderTable(table,item,entries,manifest,true);
      } catch {
        if (selection === epoch && dialog.open) table.replaceChildren(el('p','無法完整讀回這個門牌的成交來源。'),button('重新載入成交',()=>showBuilding(item)));
      }
    }
    toggle.onclick = ()=>{if(active)leave();else enter();};
    const backToLookup = $('backToLookup');
    if (backToLookup) backToLookup.onclick = () => {
      const text = previousSearch, origin = searchOrigin;
      leave();
      map.showLookup(text,origin);
    };
    $('doorComparableBrowse').onclick=()=>enter(map.getDistrict() || '安平區',null,{filter:'comparable'});
    $('doorPairLocate').onclick=()=>enter('安平區','door-b3a7b10c75452ee6',{locate:true});
    select.onchange = ()=>map.choose(select.value);
    query.oninput = ()=>{page=0;showMatches();};
    filter.onchange=()=>{page=0;showMatches();map.repaint();};
    query.onkeydown = e=>{if(e.key==='Enter'){e.preventDefault();query.blur();showMatches();}};
    dialog.onclose = ()=>{
      if (dialog.open) return;
      selection++;currentGroup=null;clearEntryURL();
      if (!active) return;
      if (dialogOrigin && dialogOrigin === searchOrigin) {
        const origin = dialogOrigin;
        leave();
        map.showLookup(origin.text,origin);
        return;
      }
      if (document.activeElement!==document.body && !dialog.contains(document.activeElement)) return;
      const previous = lastFocus?.isConnected ? lastFocus : null;
      (previous || pins.querySelector('.door-pin') || toggle).focus({preventScroll:true});
    };
    return {enter,leave,districtChanged,caption,renderPins,get active(){return active;}};
  }
  window.DoorMap={mount};
})();
