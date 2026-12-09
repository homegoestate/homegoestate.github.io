// Run against a local static server or use --public. No form is submitted.
// Optional: MAP_URL, PLAYWRIGHT_MODULE, PLAYWRIGHT_BROWSERS_PATH, CHROME_PATH, EVIDENCE_DIR.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {chromium, webkit, devices} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const guide = require('../tainan-map/buyer-examples.json');
const publicRun = process.argv.includes('--public');
const base = publicRun ? 'https://homegoestate.github.io/tainan-map/' : process.env.MAP_URL || 'http://127.0.0.1:8000/tainan-map/';
const evidence = process.env.EVIDENCE_DIR;

async function fits(panel) {
  assert(await panel.evaluate(node => node.scrollWidth <= node.clientWidth + 1), 'Panel overflows');
}
async function visit(page, url) {
  await page.goto(url, {waitUntil:'domcontentloaded'});
  await page.locator('body:not(.catalog-loading)').waitFor();
}
async function checkHomeDoor(page) {
  const doorId = 'door-b3a7b10c75452ee6', query = '建平七街560號';
  const input = page.locator('#search'), matches = page.locator('#searchResults');
  await input.focus();
  await input.evaluate(field => {
    field.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
    field.value = '安平區建平';
    field.dispatchEvent(new InputEvent('input',{bubbles:true,isComposing:true}));
  });
  // Give the normal 160 ms search debounce time to run while the IME is open.
  await page.waitForTimeout(320);
  assert(await matches.isHidden(), 'An unconfirmed IME candidate ran a search');
  await input.evaluate((field,text) => {
    field.value = text;
    field.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:text}));
    field.dispatchEvent(new InputEvent('input',{bubbles:true}));
  }, query);
  await matches.locator('[data-first-door="'+doorId+'"]').waitFor();
  await page.getByRole('button', {name:'清除搜尋'}).click();
  await page.getByRole('button', {name:'試查'+query, exact:true}).click();
  const result = page.locator('#searchResults [data-first-door="'+doorId+'"]');
  assert.match(await result.innerText(), /安平區建平七街560號/);
  await result.click();
  const door = page.locator('.door-dialog[open]');
  const google = new URL(await door.locator('#doorTitle [data-google-place="address"]').getAttribute('href'));
  assert.equal(google.origin + google.pathname, 'https://www.google.com/maps/search/');
  assert.equal(google.searchParams.get('query'),'臺南市安平區建平七街560號');
  const gallery = new URL(await door.locator('[data-building-photos="community"]').getAttribute('href'));
  assert.equal(gallery.origin + gallery.pathname,'https://buy.housefun.com.tw/Building/building_lightbox_photo.aspx');
  assert.equal(gallery.searchParams.get('bid'),'56920');
  assert.equal(gallery.searchParams.get('mid'),'444860');
  assert.match(await door.locator('.building-place').innerText(),/上傳。拍攝日未載/);
  assert.equal(await door.locator('[data-google-place="street"]').count(),0);
  const receipts = door.locator('[data-buyer-originals]');
  await receipts.locator('summary').click();
  const records = receipts.locator('[data-buyer-original-record]');
  assert.equal(await records.count(),2);
  const card = door.locator('.buyer-comparison');
  assert.deepEqual(await records.evaluateAll(rows=>rows.map(r=>r.dataset.buyerOriginalRecord)),
    [await card.getAttribute('data-pair-a'),await card.getAttribute('data-pair-b')]);
  await receipts.locator('summary').click();
  const sources = door.locator('.buyer-values a.buyer-date-source');
  await sources.nth(1).waitFor();
  const rows = await sources.evaluateAll(links=>links.map(a=>({date:a.querySelector('time').dateTime, row:a.querySelector('small').textContent, url:a.href})));
  assert.equal(rows.length, 2);
  for (const sale of rows) {
    assert.match(sale.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.match(sale.row, /第 [\d,]+ 列/);
    assert.equal(new URL(sale.url).origin, 'https://plvr.land.moi.gov.tw');
  }
  await door.getByRole('button', {name:/回到搜尋結果/}).click();
  await result.locator(':scope:focus').waitFor();
  assert.equal(await page.locator('#search').inputValue(), query);
  await page.getByRole('button', {name:'清除搜尋'}).click();
  await visit(page,new URL('?view=doors&district=安平區&door=raw-d1643540758b0756',base).href);
  const photoSearch = new URL(await door.locator('[data-building-photos="search"]').getAttribute('href'));
  assert.equal(photoSearch.origin + photoSearch.pathname,'https://www.google.com/search');
  assert.equal(photoSearch.searchParams.get('q'),'臺南市安平區世平一街8巷20號 建築外觀');
  assert.equal(await door.locator('[data-google-place="street"]').count(),0);
  // A busy tower matched to its Sinyi community page by the page's own door address.
  await visit(page,new URL('?view=doors&district=安平區&door=cmp-05e08336761b4983',base).href);
  const sinyi = door.locator('.building-place [data-building-photos="community"][data-photo-source="sinyi"]');
  assert.equal(await sinyi.getAttribute('href'),'https://www.sinyi.com.tw/communitylist/communityinfo/0016075');
  assert.match(await sinyi.innerText(),/荷蘭首府外觀照/);
  assert.match(await door.locator('.building-place').innerText(),/頁首門牌與此門牌相同/);
  await fits(door);
  await visit(page,new URL('?community=community-registry-1037',base).href);
  assert.equal(await page.locator('#detail .address [data-building-photos="community"]').getAttribute('href'),gallery.href);
  await visit(page,base);
  return {query, doorId, rows};
}
async function run(page, profile) {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await visit(page,base);
  const homeDoor = await checkHomeDoor(page);
  await page.locator('#priceTools > summary').click();
  await page.locator('#buyerLegendGuide').click();
  const legend = page.locator('#buyerLegendDialog[open]');
  const chooser = legend.locator('select');
  const topics = await chooser.locator('option').evaluateAll(nodes => nodes.map(n => n.value));
  for (const topic of topics) {
    await chooser.selectOption(topic);
    const body = legend.locator('#buyerLegendBody[data-topic="' + topic + '"]');
    assert((await body.innerText()).length > 65, topic);
    assert(await body.locator('[data-legend-source]').count() > 0, topic + ' sources');
    await fits(body); await fits(legend);
  }
  await legend.locator('[data-legend-close]').click();
  await page.locator('#openDistrictBuyerExamples').click();
  const dialog = page.locator('#districtBuyerExamples[open]');
  const picker = dialog.locator('#buyerExampleDistrict');
  await picker.waitFor();
  const links = dialog.locator('[data-example-district]');
  assert.equal(await links.count(), 37);
  for (const district of guide.districts) {
    await picker.selectOption(district.district);
    assert.equal(new URL(page.url()).searchParams.get('district'), district.district);
    for (const tier of ['strong','weak','insufficient']) {
      const card = dialog.locator('[data-example-tier="' + tier + '"]');
      const ex = district[tier];
      await fits(card);
      const source = card.locator('[data-example-source]');
      if (!ex) {
        assert.equal(await source.count(), 0);
        assert((await card.innerText()).includes(district.absent[tier]));
        continue;
      }
      assert((await card.innerText()).includes(ex.address));
      const href = new URL(await card.locator('[data-example-open-door]').getAttribute('href'),base);
      for (const [k,v] of new URL(ex.url,base).searchParams) assert.equal(href.searchParams.get(k),v);
      const raw = tier === 'insufficient' ? [ex.source] : [ex.first.source,ex.second.source];
      assert.equal(await source.count(), raw.length);
      for (let i=0; i<raw.length; i++) {
        assert.equal(await source.nth(i).getAttribute('href'), raw[i].url);
        assert((await source.nth(i).innerText()).replaceAll(',','').includes(String(raw[i].record)));
      }
      if (tier !== 'insufficient') {
        assert.deepEqual(await card.locator('time').evaluateAll(nodes => nodes.map(n=>n.dateTime)),[ex.first.date,ex.second.date]);
      }
    }
  }
  await picker.selectOption('安平區');
  const district = guide.districts.find(d => d.district === '安平區');
  await dialog.locator('[data-buyer-legend="pairs"]').click();
  await legend.waitFor(); assert.equal(await chooser.inputValue(),'pairs');
  await legend.locator('[data-legend-close]').click();
  for (const tier of ['strong','weak','insufficient']) {
    const ex = district[tier];
    const item = dialog.locator('[data-example-tier="' + tier + '"]');
    if (tier === 'strong') {
      if (evidence) {
        await item.evaluate(node=>node.scrollIntoView({block:'start'}));
        await page.screenshot({path:path.join(evidence,profile + '-example.png')});
      }
      await item.locator('summary').click();
      assert((await item.innerText()).includes(ex.criteria[0]));
      if ((publicRun || process.argv.includes('--read-official')) && profile==='chromium-390') {
        const source = ex.first.source;
        const raw = require('../tainan-map/market-ledger/manifest.json').sources.find(s=>s.url===source.url);
        assert(raw, 'Official source missing from ledger');
        const [request] = await Promise.all([
          page.context().waitForEvent('request', req=>req.url()===source.url),
          item.locator('[data-example-source]').first().click()
        ]);
        assert.equal(request.method(),'GET');
        const response = await page.request.get(request.url(),{timeout:45000});
        assert(response.ok(),source.url);
        const bytes = await response.body();
        if (raw.member || source.url.includes('DownloadHistory')) {
          assert.equal(bytes.readUInt32LE(0),0x04034b50);
        } else {
          assert.equal(createHash('sha256').update(bytes).digest('hex'), raw.sha256);
          assert(bytes.toString('utf8').includes(ex.first.serial));
        }
        await response.dispose();
        for (const tab of page.context().pages()) if (tab!==page) await tab.close();
      }
    }
    await item.locator('[data-example-open-door]').click();
    const door = page.locator('.door-dialog[open]');
    const booking = door.locator('[data-buyer-booking]');
    await booking.waitFor();
    const ctx = JSON.parse(new URLSearchParams(new URL(await booking.getAttribute('href')).hash.slice(1)).get('map'));
    assert.equal(ctx.doorId,ex.doorId);
    if (tier === 'insufficient') assert.equal(ctx.kind,'door');
    else {
      assert.deepEqual([ctx.a.id,ctx.b.id],[ex.first.serial,ex.second.serial]);
      const records = door.locator('.buyer-evidence');
      await records.locator('summary').click();
      const contents = await records.innerText();
      assert(contents.includes(ex.first.serial) && contents.includes(ex.second.serial));
      assert.equal(await records.locator('.buyer-record a').first().getAttribute('href'), ex.first.source.url);
      await fits(door);
    }
    await page.goBack({waitUntil:'domcontentloaded'});
    await dialog.waitFor(); assert.equal(await picker.inputValue(),'安平區');
  }
  await dialog.getByRole('button',{name:'關閉各區樓層成交實例'}).click();
  await visit(page, new URL('?view=examples&district=龍崎區',base).href);
  await picker.waitFor(); assert.equal(await picker.inputValue(),'龍崎區');
  const longqi = guide.districts.find(d=>d.district==='龍崎區');
  assert.equal(await dialog.locator('[data-example-tier="strong"] [data-example-source]').count(),longqi.strong ? 2 : 0);
  await fits(dialog);
  await visit(page, new URL('?view=legend&topic=pairs',base).href);
  await legend.waitFor(); assert.equal(await chooser.inputValue(),'pairs');
  await legend.locator('[data-legend-close]').click();
  const manifest = require('../tainan-map/data-manifest.json');
  const catalog = require('../tainan-map/'+manifest.summary.json);
  const corrections = [
    ['community-3195','103S3.csv:231','二親等'],
    ['community-1554','107S3.csv:4597','二親等'],
    ['community-registry-1314','RPUNMLMJJILGFHD38DA','120萬元']
  ];
  for (const [id,source,note] of corrections) {
    const community = catalog.communities.find(c=>c.id===id);
    await visit(page,new URL('?community='+id,base).href);
    await page.locator('#detail .metric [data-buyer-legend]').click();
    const scope = await legend.locator('[data-legend-sample-context]').innerText();
    assert(scope.includes(community.name));
    assert(scope.includes(community.stats.eligibleCount+' 筆可計入均價'), scope);
    await legend.locator('[data-legend-transactions]').click();
    const record = page.locator('#infoDialog[open] tbody tr').filter({hasText:source});
    await record.waitFor();
    assert((await record.innerText()).includes('未納入'));
    assert((await record.innerText()).includes(note));
    const originalLink = record.locator('a[href^="https://plvr.land.moi.gov.tw/Download"]');
    assert(await originalLink.count() > 0, source);
  }
  assert.deepEqual(errors,[]);
  return {profile, homeDoor, districts:37, tiersChecked:111, topics, doorPaths:3, excludedOriginals:corrections.length, errors};
}

(async () => {
  if (evidence) fs.mkdirSync(evidence,{recursive:true});
  for (const [engine,width,device] of [[webkit,320,devices['iPhone SE']],[chromium,390,devices['Pixel 5']],[chromium,1280,{}]]) {
    const profile = engine.name()+'-'+width;
    if (process.env.PROFILE && process.env.PROFILE !== profile) continue;
    const browser = await engine.launch(engine === chromium ? {executablePath:process.env.CHROME_PATH} : {});
    try {
      const page = await browser.newPage({...device,viewport:{width,height:width===320?568:860}});
      page.setDefaultTimeout(15000);
      const summary = await run(page,profile);
      console.log(JSON.stringify(summary));
      if (evidence) fs.writeFileSync(path.join(evidence,profile+'.json'),JSON.stringify({...summary,url:base,at:new Date().toISOString()}));
    } finally { await browser.close(); }
  }
})().catch(error=>{console.error(error); process.exitCode=1;});
