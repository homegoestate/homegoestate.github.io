(() => {
  'use strict';

  // The desktop sidebar is as narrow as a 360px phone. Keep the example
  // address and its full tap area, using just one arrow at the end of the row.
  const examples = document.querySelector('.lookup-example');
  if (examples && !examples.querySelector('a[href="tower/"]')) {
    const arrow = examples.querySelector('#tryDoorSearch span[aria-hidden="true"]');
    if (arrow) arrow.hidden = true;
    const directory = document.createElement('a');
    directory.href = 'tower/';
    directory.target = '_blank';
    directory.rel = 'noopener noreferrer';
    directory.title = '在新分頁開啟 3D 社區與門牌查詢';
    directory.textContent = '3D 看一棟 →';
    directory.style.cssText = 'margin-inline-start:auto;display:inline-flex;align-items:center;min-height:44px;white-space:nowrap;color:#205c44;font-size:14px;font-weight:700;text-decoration:underline;text-underline-offset:3px';
    examples.append(directory);
  }

  // Use the current panel's own permalink. The address bar can still point to
  // the last search, and one visible address can refer to more than one door.
  function addEntry(content) {
    if (!content.querySelector('.buyer-floor-stats') || content.querySelector('[data-tower-entry]')) return;
    const share = content.querySelector('.door-actions a[href]');
    if (!share) return;
    const door = new URL(share.href).searchParams.get('door');
    if (!/^door-[0-9a-f]{16}$/.test(door)) return;
    content.prepend(makeLink(door, 'tower/?door=' + door));
  }

  function makeLink(id, href) {
    const link = document.createElement('a');
    link.dataset.towerEntry = id;
    link.href = href;
    // door-map.js preserves the current search and pair for new-tab links.
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.title = '在新分頁開啟，點樓層看成交價';
    link.style.cssText = 'display:flex;align-items:center;justify-content:center;gap:9px;min-height:48px;margin:0 0 8px;padding:9px 14px;border-radius:9px;background:#23553d;color:#fff;font-size:16px;font-weight:700;text-decoration:none';
    link.innerHTML = '<svg aria-hidden="true" width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="#f1d399" stroke-width="1.65" stroke-linejoin="round"><path d="m12 2 9 4.5v11L12 22l-9-4.5v-11Z M3 6.5l9 4.5 9-4.5 M3 12l9 4.5 9-4.5 M12 11v11"/></svg>看這棟 3D';
    return link;
  }

  // Community IDs from the two catalogues can have identical numeric suffixes.
  // Only the complete ID on the current panel can identify a generated tower.
  const detail = document.getElementById('detail');
  const dialog = document.getElementById('dialogBody');
  let indexRequest;
  function communityIndex() {
    return indexRequest ??= fetch('tower/communities/entry.json', {credentials:'omit', cache:'no-cache'})
      .then(response => response.ok ? response.json() : null)
      .catch(() => null)
      .then(index => {
        if (!index) indexRequest = null;  // allow another attempt on the next panel
        return index;
      });
  }

  function setAddress(link, number, select) {
    const params = new URLSearchParams({community:number});
    if (select?.value) params.set('address', select.value);
    link.href = 'tower/?' + params;
  }

  async function addCommunity() {
    const existing = detail.querySelector('[data-tower-entry]');
    if (detail.hidden) {
      existing?.remove();
      return;
    }
    const card = detail.querySelector('#detailFloorCard');
    const id = card?.dataset.community;
    if (existing || !id) return;
    const number = (await communityIndex())?.[id];
    if (!Number.isSafeInteger(number) || number <= 0 || !card.isConnected || detail.hidden) return;
    if (detail.querySelector('[data-tower-entry]')) return;
    const link = makeLink(id, 'tower/?community=' + number);
    link.style.clear = 'both';
    detail.querySelector('.address').after(link);
    // The original site loads the district ledger asynchronously.
    const update = () => setAddress(link, number, card.querySelector('[data-fl-door]'));
    new MutationObserver(update).observe(card, {childList:true});
    card.addEventListener('change', update);
    update();
  }

  async function addStudio() {
    const select = dialog.querySelector('#buildingStudio #studioDoor');
    const card = detail.querySelector('#detailFloorCard');
    const id = card?.dataset.community;
    if (!select || !id || detail.hidden) return;
    const number = (await communityIndex())?.[id];
    if (!Number.isSafeInteger(number) || number <= 0 || !card.isConnected || !select.isConnected ||
        !dialog.closest('dialog').open || dialog.querySelector('[data-tower-entry]')) return;
    const link = makeLink(id, 'tower/?community=' + number);
    link.style.marginTop = '10px';
    select.closest('label').after(link);
    const update = () => setAddress(link, number, select);
    select.addEventListener('change', update);
    // Returning from the price-gap tab can also change the selected address.
    dialog.querySelector('[data-studio-view="floors"]').addEventListener('click', update);
    update();
  }

  if (detail && dialog) {
    new MutationObserver(addCommunity).observe(detail, {childList:true, attributeFilter:['hidden']});
    new MutationObserver(addStudio).observe(dialog, {childList:true});
    dialog.closest('dialog').addEventListener('close', event => {
      if (!event.target.open) dialog.querySelector('[data-tower-entry]')?.remove();
    });
    addCommunity();
    addStudio();
  }

  // The map mounts once, after its catalogue is available. Only watch the
  // direct children replaced when the user picks a door or returns to a list.
  function attach() {
    const content = document.querySelector('.door-dialog .door-content');
    if (!content) return;
    waiting.disconnect();
    new MutationObserver(() => addEntry(content)).observe(content, {childList:true});
    addEntry(content);
  }
  const waiting = new MutationObserver(attach);
  waiting.observe(document.body, {childList:true});
  attach();
})();
