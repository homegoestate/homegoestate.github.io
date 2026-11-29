(() => {
  'use strict';
  const host = document.getElementById('buyerCoverage');
  if (!host) return;
  const script = new URL(document.currentScript.src);
  const base = new URL('buyer-comparisons/', script);
  const url = new URL('manifest.json', base);
  url.search = script.search;
  const number = n => new Intl.NumberFormat('zh-TW').format(n);
  const labels = {comparable:'可逐筆比較', reference:'僅供參考', unavailable:'無法配對'};
  const select = document.getElementById('doorDistrict');
  function element(tag, text) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function link(label, href) {
    const a = element('a', label);
    a.href = href;
    return a;
  }
  const panel = element('details');
  panel.className = 'buyer-inventory';
  panel.append(element('summary','這份比較涵蓋哪些門牌？下載本區盤點'));
  const body = element('div');
  panel.append(body);host.append(panel);
  async function render() {
    if (!panel.open) return;
    const district = select.value;
    try {
      body.textContent = '正在讀取全市盤點…';
      const manifest = await window.BuyerComparisons.getManifest();
      if (district !== select.value || !panel.open) return;
      const m=manifest, s=m.status, raw=m.rawUniverse, c=m.communitySummary, area=m.districts[district];
      body.replaceChildren(element('h4','全市 · 資料截至 '+m.asOf));
      body.append(element('p','依門牌文字、圖釘與社區名冊共盤點 '+number(m.totals.buildings)+' 個門牌。可逐筆比較 '+number(s.comparable)+' 個，僅供參考 '+number(s.reference)+' 個，無法配對 '+number(s.unavailable)+' 個。同一棟可能有多個門牌。'));
      body.append(element('p','買賣 A 檔共 '+number(raw.marketRows)+' 筆含建物交易。'+number(m.totals.rows)+' 筆納入門牌盤點，另 '+number(raw.unresolvedResidentialRows)+' 筆住宅類成交的門牌無法唯一辨識，'+number(raw.otherUseOrType)+' 筆未納入住宅範圍。'));
      body.append(element('p',number(m.totals.multiSaleHistoryDoors)+' 個門牌可查兩筆以上歷次成交，其中 '+number(m.totals.twoOrMoreWholeBuildingRows)+' 個門牌有兩筆以上透天、農舍或整棟移轉。各次移轉的土地、建物與車位範圍可從原列核對。'));
      body.append(element('p','具名社區現行名冊 '+number(c.visible)+' 筆，'+number(c.noDoor)+' 筆仍無法辨識單一門牌。另外 '+number(c.hidden)+' 筆原始名冊標為作廢或重複。列入社區明細的 '+number(c.totalRows)+' 筆交易中，'+number(c.locatedRows)+' 筆可核回單一門牌與原檔。'));
      if (area) {
        body.append(element('h4',district+' · '+number(area.count)+' 個門牌'));
        const counts=Object.entries(labels).map(([key,label])=>label+' '+number(area.status[key] || 0)+' 個');
        body.append(element('p',counts.join('，')+'。'));
        const download=link('下載'+district+'逐門牌清單（CSV）',new URL(area.csv,base).href);
        download.download='臺南市'+district+'逐門牌成交盤點.csv';
        download.dataset.buyerExport='';
        body.append(download);
      }
      const sources=element('p');
      sources.append(link('全市資料清冊與篩選規則（JSON）',url.href));
      if(m.unassignedFile) sources.append(' · ',link('全市未歸門牌的原列與原因（JSON）',new URL(m.unassignedFile,base).href));
      if(area?.auditFile) sources.append(' · ',link('本區逐筆來源列與排除代碼（JSON）',new URL(area.auditFile,base).href));
      body.append(sources);
    } catch {
      body.replaceChildren(element('p','盤點資料讀取失敗。'));
      const retry=element('button','重試');retry.type='button';retry.onclick=render;body.append(retry);
    }
  }
  panel.addEventListener('toggle',render);
  select.addEventListener('change',render);
  // Districts can also change through a map pin or shared URL.
  new MutationObserver(()=>{ if (panel.open && select.value!==body.dataset.district) {
    body.dataset.district=select.value; render();
  }}).observe(document.getElementById('doorMapStatus'),{childList:true,subtree:true,characterData:true});
})();
