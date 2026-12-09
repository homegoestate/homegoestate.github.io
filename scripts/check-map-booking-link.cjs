// With Playwright and its WebKit/Chromium installed:
// node scripts/check-map-booking-link.cjs [--public] [--webkit|--chromium]
// PLAYWRIGHT_MODULE, PLAYWRIGHT_BROWSERS_PATH, CHROME_PATH and EVIDENCE_DIR are optional.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const {chromium, webkit, devices} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const root = path.resolve(__dirname, '..');
const directory = path.join(root, 'tainan-map', 'buyer-comparisons');
const read = file => JSON.parse(fs.readFileSync(path.join(directory, file), 'utf8'));
const district = '安平區';
const area = read(read('manifest.json').districts[district].file);
const sampleId = 'door-b3a7b10c75452ee6';
const communityId = 'community-2889';
const repeatId = 'cmp-c45d675653b4265d';
const noPairId = 'cmp-8148fee453e85628';
const historyId = 'raw-d1643540758b0756';
const bookingUrl = 'https://homegoestate.github.io/line-member-booking/';
const isPublic = process.argv.includes('--public');
const evidence = process.env.EVIDENCE_DIR;
const receiver = '<!doctype html><meta charset="utf-8"><pre id="received"></pre><script>' +
  'document.querySelector("pre").textContent = new URLSearchParams(location.hash.slice(1)).get("map")' +
  '</script>';

function localServer() {
  const types = {'.html':'text/html; charset=utf-8', '.js':'text/javascript', '.css':'text/css', '.svg':'image/svg+xml', '.json':'application/json'};
  return http.createServer((request, response) => {
    const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname).replace(/\/$/, '/index.html');
    const file = path.resolve(root, '.' + pathname);
    if (!file.startsWith(root + path.sep) || !fs.statSync(file, {throwIfNoEntry:false})?.isFile()) {
      response.writeHead(404).end();
      return;
    }
    response.setHeader('content-type', types[path.extname(file)] || 'application/octet-stream');
    fs.createReadStream(file).on('error', () => response.destroy()).pipe(response);
  });
}

function mapLink(base, query) {
  const url = new URL(base);
  url.search = new URLSearchParams(query).toString();
  return url.href;
}

// Same order as orderPairs() in tainan-map/buyer-comparison-ui.js: adjacent floors first.
function pairsFor(id) {
  const building = area.buildings[id];
  const pairs = building.detailFile ? read(building.detailFile)[id].pairs : [];
  const rank = p => p.type === 'adjacent' ? ((p.status || building.status) === 'comparable' ? 0 : 1) : 2;
  return pairs.map((p, i) => [p, i]).sort((x, y) => rank(x[0]) - rank(y[0]) || x[1] - y[1]).map(x => x[0]);
}

function expected(id, pair) {
  const building = area.buildings[id];
  const contract = {v:1, district, doorId:id, address:building.door, kind:pair?.type || 'door'};
  if (pair) {
    function sale(row) {
      const floor = row.floor < 0 ? '地下 ' + -row.floor : String(row.floor);
      return {id:row.serial, date:row.date, label:floor + ' 樓' + (row.unitSuffix || '')};
    }
    contract.a = sale(pair.first);
    contract.b = sale(pair.second);
  }
  return contract;
}

function normalizedLabels(contract) {
  const result = {...contract};
  for (const key of ['a', 'b']) {
    if (contract[key]) result[key] = {...contract[key], label:contract[key].label.replace(/\s+/g, '')};
  }
  return result;
}

async function inspectLink(card, id, pair, failedLoad = false) {
  const link = card.locator('a[data-buyer-booking]');
  await link.waitFor();
  assert.equal(await link.count(), 1);
  assert.equal(await link.getAttribute('referrerpolicy'), 'no-referrer');
  const href = new URL(await link.getAttribute('href'));
  const fragment = new URLSearchParams(href.hash.slice(1));
  const contract = JSON.parse(fragment.get('map'));
  assert.deepEqual([...fragment.keys()], ['map']);
  href.hash = '';
  assert.equal(href.href, bookingUrl);
  assert.deepEqual(normalizedLabels(contract), normalizedLabels(expected(id, pair)));
  if (pair) {
    const dates = await card.locator('table time').evaluateAll(nodes => nodes.map(n => n.dateTime));
    assert.deepEqual(dates, [contract.a.date, contract.b.date]);
    const columns = await card.locator('table thead th').allTextContents();
    const floorLabels = [contract.a, contract.b].map(s => s.label.replace(/\s+/g, ''));
    if (pair.type === 'repeat') {
      assert.deepEqual(columns.slice(1, 3), ['前一次', '後一次']);
      assert.equal(floorLabels[0], floorLabels[1]);
      assert((await card.locator('.buyer-conclusion').innerText()).replace(/\s+/g, '').includes(floorLabels[0]));
    } else {
      assert.deepEqual(columns.slice(1, 3).map(s => s.replace(/\s+/g, '')), floorLabels);
    }
  } else if (!failedLoad) {
    await card.locator('.buyer-no-pair').waitFor();
    assert.equal(await card.locator('.buyer-values').count(), 0);
  }
  return contract;
}

async function follow(page, card, wanted, layout, name) {
  const link = card.locator('a[data-buyer-booking]');
  await link.scrollIntoViewIfNeeded();
  const bounds = await link.boundingBox();
  assert(bounds && bounds.x >= -1 && bounds.x + bounds.width <= layout.width + 1, 'Booking link overflows at ' + layout.width);
  assert(await card.evaluate(node => node.scrollWidth <= node.clientWidth + 1), 'Comparison card overflows');
  const style = await link.evaluate(node => {
    const {color, backgroundColor} = getComputedStyle(node);
    return {color, backgroundColor};
  });
  assert.equal(style.color, 'rgb(255, 255, 255)');
  assert(bounds.height >= 44, 'Booking target is shorter than 44 px');
  if (evidence) await page.screenshot({path:path.join(evidence, layout.name + '-' + name + '.png')});
  await page.waitForLoadState('networkidle');
  const opensTab = (await link.getAttribute('target')) === '_blank';
  const traffic = [];
  const record = request => traffic.push(request);
  page.context().on('request', record);
  let destination;
  try {
    [destination] = await Promise.all([
      opensTab ? page.waitForEvent('popup') : Promise.resolve(page),
      link.click()
    ]);
    const received = destination.locator('#received');
    await received.waitFor();
    assert.equal(new URL(destination.url()).origin + new URL(destination.url()).pathname, bookingUrl);
    assert.deepEqual(JSON.parse(await received.textContent()), wanted);
    const destinations = traffic.map(request => request.url().split('#')[0]);
    assert.deepEqual(destinations, [bookingUrl], 'Click initiated an additional request');
    assert.equal(await traffic[0].headerValue('referer'), null);
  } finally {
    page.context().off('request', record);
    if (destination) {
      if (opensTab) await destination.close();
      else {
        await page.goBack({waitUntil:'domcontentloaded'});
        await page.locator('body:not(.catalog-loading) #catalogLoadStatus[hidden]').waitFor({state:'attached'});
        await page.waitForLoadState('networkidle');
      }
    }
  }
  return {name, width:bounds.width, height:bounds.height, ...style};
}

async function run(browser, base, layout) {
  const context = await browser.newContext({
    ...layout.device, viewport:{width:layout.width, height:layout.height}, locale:'zh-TW',
    reducedMotion:'reduce', serviceWorkers:'block'
  });
  const errors = [], blocked = [], requests = [];
  await context.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (!['GET','HEAD'].includes(request.method()) || ['ping','beacon'].includes(request.resourceType())) {
      blocked.push([request.method(), url.origin, url.pathname]);
      return route.abort();
    }
    if (url.origin + url.pathname === bookingUrl) {
      assert.equal(request.isNavigationRequest(), true);
      requests.push(request.method());
      return route.fulfill({status:200, contentType:'text/html; charset=utf-8', body:receiver});
    }
    return route.continue();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  let phase = 'initial map';
  page.on('pageerror', error => errors.push({phase, url:page.url(), message:error.message, stack:error.stack}));
  const dialog = page.locator('dialog.door-dialog[open]');
  const card = dialog.locator('.buyer-comparison');
  const samplePairs = pairsFor(sampleId);
  const results = [], buttons = [];
  try {
    await page.goto(base, {waitUntil:'domcontentloaded'});
    await page.locator('#priceTools > summary').click();
    await page.locator('#doorPairLocate').click();
    const pin = page.locator('#pins .door-pin-highlight');
    await pin.waitFor();
    await page.waitForFunction(() => document.getElementById('mapSvg').viewBox.baseVal.width < 1);
    await pin.click();
    if (await dialog.locator('.door-list').count()) {
      const result = dialog.locator('[data-door-result="' + sampleId + '"]');
      while (!(await result.count())) await dialog.getByRole('button', {name:'下一頁'}).click();
      await result.click();
    }
    const picker = card.locator('[data-buyer-pair-select]');
    await picker.waitFor();
    assert.equal(await picker.locator('option').count(), samplePairs.length);
    for (const [n, pair] of samplePairs.entries()) {
      await picker.selectOption(String(n));
      results.push(await inspectLink(card, sampleId, pair));
    }
    const parking = samplePairs.findIndex(p => p.first.serial === 'RPQNMLSJIIJGFAD57DA' && p.second.serial === 'RPUNMLOLRHJGFAD58DA');
    assert(parking >= 0);
    await picker.selectOption(String(parking));
    phase = 'adjacent navigation and return';
    buttons.push(await follow(page, card, await inspectLink(card, sampleId, samplePairs[parking]), layout, 'parking'));

    phase = 'unit navigation and return';
    await page.goto(mapLink(base, {view:'doors',district,door:sampleId}), {waitUntil:'domcontentloaded'});
    const unit = samplePairs.findIndex(p => p.type === 'unit');
    assert(unit >= 0);
    await picker.selectOption(String(unit));
    buttons.push(await follow(page, card, await inspectLink(card, sampleId, samplePairs[unit]), layout, 'unit'));
    await dialog.getByRole('button', {name:'關閉門牌成交視窗'}).click();
    await dialog.waitFor({state:'hidden'});
    await page.waitForLoadState('networkidle');

    phase = 'named community';
    await page.goto(mapLink(base, {community:communityId, comparisonDoor:repeatId}), {waitUntil:'domcontentloaded'});
    const named = page.locator('#detail [aria-label="社區門牌逐筆比較"]');
    const select = named.locator('[data-community-buyer-door]');
    const communityCard = named.locator('.buyer-comparison');
    const repeat = pairsFor(repeatId)[0];
    assert.equal(repeat.type, 'repeat');
    results.push(await inspectLink(communityCard, repeatId, repeat));
    await select.selectOption(noPairId);
    const unavailable = await inspectLink(communityCard, noPairId);
    results.push(unavailable);
    buttons.push(await follow(page, communityCard, unavailable, layout, 'named-no-pair'));
    await select.selectOption(repeatId);
    const again = await inspectLink(communityCard, repeatId, repeat);
    buttons.push(await follow(page, communityCard, again, layout, 'repeat'));

    phase = 'raw history';
    await page.goto(base, {waitUntil:'domcontentloaded'});
    // Hold the first door index until the buyer has entered the address, as
    // happens on a slower mobile connection. Release before reading results.
    let releaseIndex;
    const waitingForInput = new Promise(resolve => { releaseIndex = resolve; });
    const doorIndex = '**/door-buildings/manifest.json*';
    await page.route(doorIndex, async route => {
      await waitingForInput;
      await route.continue();
    });
    await page.locator('#priceTools > summary').click();
    await page.locator('#doorComparableBrowse').click();
    const typed = area.buildings[historyId].door.slice(district.length);
    try {
      await page.locator('#doorBuyerFilter').selectOption('historyOnly');
      await page.locator('#doorQuery').fill(typed);
    } finally { releaseIndex(); }
    await page.locator('#doorMatches [data-door-result="' + historyId + '"]').click();
    assert.equal(await page.locator('#doorQuery').inputValue(), typed);
    await page.unroute(doorIndex);
    const history = card.locator('.buyer-history');
    await history.locator('summary').first().click();
    await history.locator('.buyer-history-sale').first().waitFor();
    assert.equal(await history.locator('.buyer-history-sale').count(), Math.min(5, area.buildings[historyId].historyCount));
    const raw = await inspectLink(card, historyId);
    results.push(raw);
    buttons.push(await follow(page, card, raw, layout, 'raw-history'));

    // A failed detail shard can still start a door-only consultation. Retrying
    // must replace it with the currently displayed pair after the data returns.
    phase = 'simulated 503 and retry';
    const detailFile = '**/buyer-comparisons/' + area.buildings[sampleId].detailFile;
    await page.route(detailFile, route => route.fulfill({status:503, body:'unavailable'}));
    await page.goto(mapLink(base, {view:'doors', district, door:sampleId}), {waitUntil:'domcontentloaded'});
    const retry = dialog.locator('.buyer-retry');
    await retry.waitFor();
    const errorPanel = retry.locator('..');
    results.push(await inspectLink(errorPanel, sampleId, undefined, true));
    await page.unroute(detailFile);
    await retry.click();
    results.push(await inspectLink(card, sampleId, samplePairs[0]));

    assert.deepEqual(errors, []);
    assert.deepEqual(blocked, [], 'Unexpected non-read request');
    assert.deepEqual(requests, Array(5).fill('GET'));
    return {profile:layout.name, browserVersion:browser.version(), contextsChecked:results, buttons, interceptedBookingNavigations:requests.length};
  } catch (e) {
    console.error('Failed at', layout.name, page.url());
    if (evidence) await page.screenshot({path:path.join(evidence, layout.name + '-failure.png')}).catch(() => {});
    throw e;
  } finally {
    await context.close();
  }
}

async function main() {
  if (evidence) fs.mkdirSync(evidence, {recursive:true});
  const server = isPublic ? null : localServer();
  const base = isPublic ? 'https://homegoestate.github.io/tainan-map/' : await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve('http://127.0.0.1:' + server.address().port + '/tainan-map/'));
  });
  const runs = [];
  try {
    const profiles = [
      {engine:'webkit', width:320, height:568, device:devices['iPhone SE']},
      {engine:'webkit', width:390, height:844, device:devices['iPhone 13']},
      {engine:'chromium', width:1280, height:900, device:{}}
    ];
    for (const p of profiles) {
      if (process.argv.includes('--webkit') && p.engine !== 'webkit') continue;
      if (process.argv.includes('--chromium') && p.engine !== 'chromium') continue;
      p.name = (isPublic ? 'public-' : 'local-') + p.engine + '-' + p.width;
      const browser = p.engine === 'webkit' ? await webkit.launch() : await chromium.launch({executablePath:process.env.CHROME_PATH});
      try {
        const result = await run(browser, base, p);
        runs.push(result);
        console.log(p.name, 'passed;', result.contextsChecked.length, 'contexts;', result.interceptedBookingNavigations, 'intercepted clicks');
        if (evidence) fs.writeFileSync(path.join(evidence, p.name + '.json'), JSON.stringify({at:new Date().toISOString(), ...result}, null, 2));
      } finally {
        await browser.close();
      }
    }
    assert(runs.length > 0);
  } finally {
    if (server) server.close();
  }
}

main().catch(error => {console.error(error); process.exitCode = 1;});
