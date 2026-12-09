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
    const link = externalLink(url, label || address);
    link.dataset.googlePlace = 'address';
    if (!label) {
      const app = document.createElement('small');
      app.textContent = 'Google 地圖 ↗';
      link.append(app);
    }
    link.setAttribute('aria-label', '在 Google 地圖查看' + query);
    return link;
  }

  function externalLink(url, label) {
    const link = document.createElement('a');
    link.href = url.href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = label;
    return link;
  }

  // The city registry (112南工使字第03316號) names the first door. The Anping
  // household office and community.yungching.com.tw/building/56920/price
  // identify the two Jianping 7th St doors. The photo shows the community courtyard.
  const shizheng = {
    name:'市政大道', source:'housefun',
    url:'https://buy.housefun.com.tw/Building/building_lightbox_photo.aspx?bid=56920&mid=444860&cid=',
    label:'看市政大道社區外觀 ↗', aria:'查看市政大道社區外牆與中庭的實拍照片',
    hint:'照片較小可橫放手機看。好房網外牆與中庭照於 2026 年 1 月上傳。拍攝日未載，入口請對照門牌。'
  };
  const galleries = new Map([
    '臺南市安平區健康二街333號',
    '臺南市安平區建平七街550號',
    '臺南市安平區建平七街560號'
  ].map(address => [address, shizheng]));
  // building-photos.js lists Sinyi community pages whose own door address,
  // or a sale listed on that page, matches the door exactly.
  for (const entry of window.BuildingPhotos?.entries || []) {
    if (galleries.has(entry.address)) continue;
    const sameDoor = entry.match === 'address';
    galleries.set(entry.address, {
      ...entry,
      label:'看' + entry.name + '外觀照 ↗',
      aria:'在信義房屋社區頁查看' + entry.name + '的外觀照片',
      hint:sameDoor
        ? '信義房屋社區頁的第一張是社區照片，頁首門牌與此門牌相同。拍攝日未載。'
        : '信義房屋把此門牌的成交歸在這個社區，頁首可能只列路名或另一個門牌。第一張是社區照片，拍攝日未載。'
    });
  }
  function gallery(address, district) {
    return galleries.get(fullAddress(address, district)) || null;
  }
  function photoLink(address, district) {
    const query = fullAddress(address, district);
    if (!query) return null;
    const verified = galleries.get(query);
    const url = verified ? new URL(verified.url) : new URL('https://www.google.com/search');
    if (!verified) url.search = new URLSearchParams({udm:'2',q:query + ' 建築外觀'});
    const link = externalLink(url, verified ? verified.label : '用門牌找外觀照片 ↗');
    link.dataset.buildingPhotos = verified ? 'community' : 'search';
    if (verified) link.dataset.photoSource = verified.source;
    link.setAttribute('aria-label', verified ? verified.aria : '用完整門牌在 Google 圖片搜尋' + query + '的建築外觀');
    return link;
  }

  function streetLink(lat, lng) {
    if (!Number.isFinite(lat) || !Number.isFinite(lng) ||
        lat < 22 || lat > 24 || lng < 119 || lng > 121) return null;
    const url = new URL('https://www.google.com/maps/@');
    url.search = new URLSearchParams({api:'1', map_action:'pano', viewpoint:[lat,lng].join(',')});
    const link = externalLink(url, '查附近街景 ↗');
    link.dataset.googlePlace = 'street';
    return link;
  }

  function doorContext(item) {
    const box = document.createElement('div');
    box.className = 'building-place';
    const facts = document.createElement('span');
    const type = (item.type || '').split(/[（(]/)[0];
    facts.textContent = [type, item.height > 0 ? '地上 ' + item.height + ' 樓' : ''].filter(Boolean).join(' · ');
    if (facts.textContent) box.append(facts);
    const photos = photoLink(item.door, item.district);
    if (photos) box.append(photos);
    const verified = gallery(item.door, item.district);
    const street = !verified && item.plateRow > 0 && streetLink(item.lat, item.lng);
    if (street) box.append(street);
    const hint = document.createElement('small');
    hint.textContent = verified ? verified.hint : '照片搜尋結果請對照門牌與周邊街道。';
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
      const photos = photoLink(options[0], district);
      container.replaceChildren(link, photos);
      const street = photos.dataset.buildingPhotos !== 'community' && /^\d+年官方門牌資料精確匹配/.test(community.positionQuality) &&
        community.primaryExactAddresses?.length === 1 && streetLink(community.lat, community.lon);
      if (street) container.append(street);
    } else if (options.length > 1) {
      const label = document.createElement('label');
      label.textContent = '選門牌看位置與外觀';
      const select = document.createElement('select');
      for (const address of options) select.add(new Option(address, address));
      label.append(select);
      const chosen = document.createElement('span');
      const show = () => chosen.replaceChildren(mapLink(select.value, district, select.value + ' · Google 地圖 ↗'), photoLink(select.value, district));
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

  window.BuildingPlace = Object.freeze({mapLink, photoLink, gallery, doorContext, communityAddress});
})();
