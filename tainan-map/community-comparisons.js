(() => {
  'use strict';
  const count = new Intl.NumberFormat('zh-TW');
  const rank = {comparable:0, reference:1, unavailable:2};
  const reasons = {
    missingDoor:'門牌或戶別未能唯一核對（含同筆多戶）',
    multipleBuildings:'同筆涉及多棟或建物筆數待核',
    missingSource:'本次建物買賣 A 檔未能核對到該列'
  };
  function node(tag, text, className) {
    const result = document.createElement(tag);
    if (text !== undefined) result.textContent = text;
    if (className) result.className = className;
    return result;
  }
  function scope(notes) {
    const details = node('details', undefined, 'buyer-inventory');
    details.append(node('summary', '社區門牌如何歸戶？'));
    details.append(node('p', '名冊已歸屬成交 ' + count.format(notes.totalRows) + ' 筆，其中 ' +
      count.format(notes.totalRows - notes.unresolvedRows) + ' 筆能對到單一門牌、單一建物與買賣 A 檔原列。各門牌另核對全市買賣資料，才篩選可比較成交。'));
    for (const [reason, n] of Object.entries(notes.reasons || {})) {
      details.append(node('p', (reasons[reason] || reason) + ' · ' + count.format(n) + ' 筆'));
    }
    return details;
  }
  async function mount(container, community, copyValue, preferredKey) {
    container.setAttribute('aria-label', '社區門牌逐筆比較');
    container.replaceChildren(node('p', '正在讀取社區內可辨識的門牌…'));
    try {
      const buyer = window.BuyerComparisons;
      const index = await buyer.getDistrict(community.district);
      if (!container.isConnected) return;
      const keys = index.communities[community.id], notes = index.communityNotes?.[community.id];
      if (!Array.isArray(keys) || !notes || keys.some(key => !index.buildings[key])) throw Error('社區盤點資料不完整');
      const head = node('h3', '按門牌比較成交');
      container.replaceChildren(head);
      if (!keys.length) {
        container.append(node('p', (notes.addressNote || '缺少可核實的完整單一門牌') + '。目前無法把這個社區的成交分到各門牌。'), scope(notes));
        return;
      }
      const sorted = [...keys].sort((a,b) => {
        const x = index.buildings[a], y = index.buildings[b];
        return rank[x.status] - rank[y.status] || x.door.localeCompare(y.door, 'zh-Hant', {numeric:true});
      });
      const entry = new URLSearchParams(location.search);
      const requested = preferredKey || (entry.get('community') === community.id && entry.get('comparisonDoor'));
      const picker = node('label', '本社區 ' + count.format(keys.length) + ' 個可辨門牌', 'buyer-pair-picker');
      const select = node('select');
      select.setAttribute('aria-label', '選擇社區內的門牌');
      select.dataset.communityBuyerDoor = '';
      for (const key of sorted) {
        const b = index.buildings[key];
        select.add(new Option(b.door.slice(community.district.length) + ' · ' + buyer.statusLabel(b.status), key));
      }
      if (requested && sorted.includes(requested)) select.value = requested;
      picker.append(select);
      const position = node('p', undefined, 'buyer-scope'), body = node('div'), actions = node('div', undefined, 'row-actions');
      const copy = node('button', '複製此門牌比較連結'), status = node('span', undefined, 'copy-status');
      copy.type = 'button';
      status.setAttribute('aria-live','polite');
      actions.append(copy, status);
      const place = node('p', undefined, 'community-door-place');
      container.append(picker, place, position, body, actions, scope(notes));
      if (requested && !sorted.includes(requested)) {
        picker.before(node('p', '此連結指定的門牌不在本社區盤點內，以下列出可選門牌。'));
      }
      function show() {
        const key = select.value, b = index.buildings[key];
        container.dataset.key = key;
        place.replaceChildren(window.BuildingPlace.mapLink(b.door,community.district,b.door+' · Google 地圖 ↗'),
          window.BuildingPlace.photoLink(b.door,community.district));
        const multi = Number(community.buildingCount) > 1;
        position.textContent = (multi ? '名冊列 ' + count.format(community.buildingCount) + ' 棟。此處依門牌核算，實際棟號須另核建號或使用執照。' : '') +
          (b.origin === 'door' ? '此門牌也可從門牌圖釘開啟。' : '此門牌從社區名冊開啟，地圖顯示社區參考位置。');
        if (b.communityIds?.length > 1) position.textContent += '有多個社區列出此門牌，棟別歸屬待核。';
        copy.textContent = '複製此門牌比較連結';
        status.textContent = '';
        copy.onclick = () => {
          const link = new URL(location.pathname, location.origin);
          link.searchParams.set('community', community.id);
          link.searchParams.set('comparisonDoor', key);
          const selected=body.querySelector('[data-pair-a][data-pair-b]');
          if (selected) {
            link.searchParams.set('a',selected.dataset.pairA);
            link.searchParams.set('b',selected.dataset.pairB);
          }
          copyValue(link.href, copy, '已複製這個社區與門牌的比較連結。', '連結');
        };
        buyer.mountBuilding(body, community.district, key, b.door);
      }
      select.onchange = ()=>{
        const url=new URL(location.href);
        if (url.searchParams.get('community')===community.id && !url.searchParams.has('view')) {
          url.searchParams.set('comparisonDoor',select.value);
          url.searchParams.delete('a');url.searchParams.delete('b');
          history.replaceState(history.state,'',url);
        }
        show();
      };
      show();
    } catch {
      if (!container.isConnected) return;
      const retry = node('button', '重新讀取社區門牌');
      retry.type = 'button';
      retry.onclick = () => mount(container, community, copyValue, preferredKey);
      container.replaceChildren(node('p', '社區門牌比較資料暫時無法讀取。'), retry);
    }
  }
  window.CommunityComparisons = Object.freeze({mount});
})();
