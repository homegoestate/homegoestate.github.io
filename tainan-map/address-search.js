(() => {
  'use strict';
  const script = new URL(document.currentScript.src);
  const base = new URL('buyer-comparisons/address-search/', script);
  const manifestURL = new URL('manifest.json', base);
  manifestURL.search = script.search;
  const cache = new Map();
  let manifestRequest;

  function manifest() {
    if (!manifestRequest) manifestRequest = (async () => {
      const response = await fetch(manifestURL, {credentials:'omit', cache:'no-cache'});
      if (!response.ok) throw new Error('Address directory unavailable');
      const index = await response.json();
      const buyer = await window.BuyerComparisons.getManifest();
      const districts = Object.entries(buyer.districts);
      if (index.schema !== 1 || index.shards?.length !== 64 || index.count !== buyer.totals.buildings ||
          Object.keys(index.sources).length !== districts.length ||
          !districts.every(([name, d]) => d.sha256 === index.sources[name])) {
        throw new Error('Address directory and buyer inventory differ');
      }
      return index;
    })().catch(error => {manifestRequest = null; throw error;});
    return manifestRequest;
  }

  async function shard(number) {
    const index = await manifest(), entry = index.shards[Number(number.slice(-6)) % 64];
    if (!cache.has(entry.file)) {
      const pending = (async () => {
        const response = await fetch(new URL(entry.file, base), {credentials:'omit'});
        if (!response.ok) throw new Error('Address search unavailable');
        const bytes = await response.arrayBuffer();
        const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
          b => b.toString(16).padStart(2, '0')).join('');
        if (hash !== entry.sha256) throw new Error('Address index hash mismatch');
        return JSON.parse(new TextDecoder().decode(bytes));
      })();
      if (cache.size >= 4) cache.delete(cache.keys().next().value);
      cache.set(entry.file, pending);
      pending.catch(() => {if (cache.get(entry.file) === pending) cache.delete(entry.file);});
    }
    return cache.get(entry.file);
  }

  function node(tag, text) {
    const element = document.createElement(tag);
    if (text) element.textContent = text;
    return element;
  }

  function mount({districts, normalize, openDoor}) {
    const norm = text => normalize(text).replace(/^台南[市縣]/, '').replace(/號-(\d+)$/, '-$1號');

    function render(host, input, {submit = false, origin = null} = {}) {
      const value = normalize(input).replace(/^台南[市縣]/, '');
      const district = districts.find(name => value.startsWith(name)) || '';
      const local = value.slice(district.length);
      // A floor or apartment tail can identify a sale. Home search opens the base door.
      let term = norm(local.replace(/(號(?:-\d+)?)(?:(?:地下)?[\d一二三四五六七八九十]+[樓層]|b?\d+f).*$/i, '$1'));
      if (submit && /\d$/.test(term) && !term.includes('號')) term += '號';
      const number = term.match(/(\d+)號$/)?.[1];
      if (!term || (!number && !district && !/[路街巷弄段]|大道/.test(term))) return;
      host.className = 'first-door-hits';
      const title = node('strong', '門牌成交');
      title.setAttribute('role','status');
      const body = node('div');
      host.append(title, body);
      const alive = () => host.isConnected && !host.closest('[hidden]') &&
        document.getElementById('search').value.trim() === input &&
        document.body.dataset.guide === 'price';

      let lookupVersion = 0;
      function districtChoice() {
        const label = node('label', '依行政區找這段地址 ');
        const select = node('select');
        const placeholder = new Option('選擇行政區', '', true, true);
        placeholder.disabled = true;
        select.add(placeholder);
        for (const name of districts) select.add(new Option(name, name));
        if (origin) select.value = origin.name;
        select.onchange = () => {if (select.value) lookup(select.value);};
        label.append(select);
        host.insertBefore(label, body);
      }
      function show(items, scope) {
        const selected = origin ? items.findIndex(item=>item.id === origin.id) : -1;
        let page = selected < 0 ? 0 : Math.floor(selected/5);
        const paint = () => {
          body.replaceChildren();
          title.textContent = scope + '門牌 · ' + items.length.toLocaleString('zh-TW') + ' 個結果';
          if (!items.length) {
            body.append(node('p', scope + '收錄的門牌沒有符合結果。可在下方查路段買賣成交。'));
            return;
          }
          const start = page * 5, end = Math.min(start + 5, items.length);
          if (items.length > 1) body.append(node('p', items.length > 5 ? '顯示第 ' + (start + 1) + '–' + end + ' 個。' : '請核對行政區和門牌。'));
          for (const item of items.slice(start, end)) {
            const button = node('button');
            button.type = 'button';
            button.dataset.firstDoor = item.id;
            button.append(node('strong', item.address), node('small', item.id.startsWith('door-') ? '看門牌成交 →' : '看門牌成交 · 無獨立圖釘 →'));
            button.onclick = () => openDoor(item.district, item.id);
            const choice = node('div');
            choice.className = 'door-search-choice';
            choice.append(button, window.BuildingPlace.mapLink(item.address, item.district, 'Google 地圖 ↗'));
            body.append(choice);
          }
          if (items.length > 5) {
            const nav = node('div');
            for (const [step, label] of [[-1,'上一頁門牌'], [1,'下一頁門牌']]) {
              const button = node('button', label);
              button.type = 'button';
              button.disabled = step < 0 ? page === 0 : end === items.length;
              button.onclick = () => {page += step; paint(); body.querySelector('[data-first-door]')?.focus();};
              nav.append(button);
            }
            body.append(nav);
          }
        };
        paint();
        if (selected >= 0 && document.activeElement === host.parentElement) {
          const restore = [...body.querySelectorAll('[data-first-door]')].find(item => item.dataset.firstDoor === origin.id);
          restore?.focus({preventScroll:true});
          restore?.scrollIntoView({block:'nearest'});
        }
      }
      async function lookup(scopeDistrict) {
        const version = ++lookupVersion;
        title.textContent = '正在查' + (scopeDistrict || '全市') + '收錄的門牌…';
        body.replaceChildren();
        try {
          let groups;
          if (number) {
            groups = Object.entries(await shard(number));
          } else {
            const data = await window.BuyerComparisons.getDistrict(scopeDistrict);
            groups = [[scopeDistrict, Object.entries(data.buildings).map(([id,b]) => [b.door.slice(scopeDistrict.length),id])]];
          }
          if (!alive() || version !== lookupVersion) return;
          const matches = [];
          for (const [name, records] of groups) {
            if (scopeDistrict && scopeDistrict !== name) continue;
            for (const [localAddress,id] of records) {
              const normalized = norm(localAddress);
              if (number ? !normalized.endsWith(term) : !normalized.includes(term)) continue;
              if (/^\d+號$/.test(term) && /\d/.test(normalized.slice(0,-term.length).slice(-1))) continue;
              matches.push({district:name, id, address:name+localAddress, exact:normalized===term});
            }
          }
          matches.sort((a,b)=>Number(b.exact)-Number(a.exact) || a.address.localeCompare(b.address,'zh-TW',{numeric:true}) || a.id.localeCompare(b.id));
          show(matches, scopeDistrict || '全市');
        } catch {
          if (!alive() || version !== lookupVersion) return;
          const retry = node('button','重試門牌搜尋');
          retry.type = 'button'; retry.onclick = () => lookup(scopeDistrict);
          title.textContent = '門牌資料暫時讀取失敗。';
          body.replaceChildren(retry);
        }
      }
      if (number || district) lookup(district);
      else {
        body.append(node('p','輸入到「號」可查全市門牌，也可選區列出這段地址的成交門牌。'));
        districtChoice();
        if (origin && districts.includes(origin.name)) lookup(origin.name);
      }
    }
    return {render};
  }
  window.AddressSearch = {mount};
})();
