(() => {
  'use strict';

  function fullAddress(value, district) {
    const text = String(value || '').trim().normalize('NFKC').replace(/^台南市/, '臺南市');
    if (!text) return '';
    if (/^[臺台]南[市縣]/.test(text)) return text;
    return '臺南市' + (district && !text.startsWith(district) ? district : '') + text;
  }

  function mapLink(address, district, label) {
    const query = fullAddress(address, district);
    if (!query) return null;
    const url = new URL('https://www.google.com/maps/search/');
    url.search = new URLSearchParams({api:'1', query});
    const link = externalLink(url, label || address, 'address');
    if (!label) {
      const app = document.createElement('small');
      app.textContent = 'Google 地圖 ↗';
      link.append(app);
    }
    link.setAttribute('aria-label', '在 Google 地圖查看' + query);
    return link;
  }

  function externalLink(url, label, purpose) {
    const link = document.createElement('a');
    link.href = url.href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.dataset.googlePlace = purpose;
    link.textContent = label;
    return link;
  }

  function streetLink(lat, lng) {
    if (!Number.isFinite(lat) || !Number.isFinite(lng) ||
        lat < 22 || lat > 24 || lng < 119 || lng > 121) return null;
    const url = new URL('https://www.google.com/maps/@');
    url.search = new URLSearchParams({api:'1', map_action:'pano', viewpoint:[lat,lng].join(',')});
    return externalLink(url, '看附近街景 ↗', 'street');
  }

  function doorContext(item) {
    const box = document.createElement('div');
    box.className = 'building-place';
    const facts = document.createElement('span');
    const type = (item.type || '').split(/[（(]/)[0];
    facts.textContent = [type, item.height > 0 ? '地上 ' + item.height + ' 樓' : ''].filter(Boolean).join(' · ');
    if (facts.textContent) box.append(facts);
    const street = item.plateRow > 0 && streetLink(item.lat, item.lng);
    if (street) box.append(street);
    const hint = document.createElement('small');
    hint.textContent = street ? '看外觀時，轉動街景對照入口門牌。' : '點上方門牌開 Google 地圖，有街景縮圖時可看外觀。';
    box.append(hint);
    return box;
  }

  function communityAddress(container, community) {
    const raw = String(community.address || '').trim();
    const options = [...new Set(community.primaryExactAddresses || [])];
    if (!raw && !options.length) return;
    const {district} = community;
    if (!options.length) {
      const single = raw.normalize('NFKC').match(/^([^、,;~至□�號]+?\d+(?:[之-]\d+)?號(?:之\d+)?)(?:(?:地下)?[\d零〇一二兩三四五六七八九十百]+(?:樓|層|F)(?:[之-]\d+)?)?等?$/i);
      if (single) options.push(single[1]);
    }
    if (options.length === 1) {
      const link = mapLink(options[0], district, options[0] + ' · Google 地圖 ↗');
      container.replaceChildren(link);
      const street = /^\d+年官方門牌資料精確匹配/.test(community.positionQuality) &&
        community.primaryExactAddresses?.length === 1 && streetLink(community.lat, community.lon);
      if (street) container.append(street);
    } else if (options.length > 1) {
      const label = document.createElement('label');
      label.textContent = '選門牌看位置與外觀';
      const select = document.createElement('select');
      for (const address of options) select.add(new Option(address, address));
      label.append(select);
      const chosen = document.createElement('span');
      const show = () => chosen.replaceChildren(mapLink(select.value, district, select.value + ' · Google 地圖 ↗'));
      select.onchange = show;
      container.replaceChildren(label, chosen);
      show();
    } else {
      const link = mapLink(community.name, district, '用社區名稱查 Google 地圖 ↗');
      if (link) container.append(document.createTextNode(' '), link);
    }
    if (raw && options.length && !options.includes(raw)) {
      const source = document.createElement('details');
      const summary = document.createElement('summary');
      summary.textContent = '名冊原載門牌';
      source.append(summary, document.createTextNode(raw));
      container.append(source);
    }
    container.classList.add('community-place');
  }

  window.BuildingPlace = Object.freeze({mapLink, doorContext, communityAddress});
})();
