// node scripts/tower-map.mjs [390|768|1280]  (one width per run)
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {run} from './tower-browser.mjs';

const width = Number(process.argv[2] || 390);
assert([390, 768, 1280].includes(width));
const id = 'door-b3a7b10c75452ee6', district = '安平區', query = '建平七街560號';
const read = name => JSON.parse(readFileSync(new URL('../tainan-map/' + name, import.meta.url)));
const buyers = read('buyer-comparisons/manifest.json').districts[district];
const building = read('buyer-comparisons/' + buyers.file).buildings[id];
const pairs = read('buyer-comparisons/' + building.detailFile)[id].pairs;
const pins = read('door-buildings/manifest.json').districts[district];
const sample = read('door-buildings/' + pins.file).find(door => door.id === id);
const sale = row => ({id:row.serial, date:row.date, label:row.floor + ' 樓' + (row.unitSuffix || '')});

async function checkLinks(panel, pair) {
  const link = panel.locator('[data-buyer-booking]');
  const booking = new URL(await link.getAttribute('href'));
  assert.equal(booking.origin + booking.pathname + booking.search, 'https://homegoestate.github.io/line-member-booking/');
  assert.equal(await link.getAttribute('referrerpolicy'), 'no-referrer');
  const expected = {v:1, district, doorId:id, address:building.door, kind:pair?.type || 'door'};
  if (pair) Object.assign(expected, {a:sale(pair.first), b:sale(pair.second)});
  assert.deepEqual(JSON.parse(new URLSearchParams(booking.hash.slice(1)).get('map')), expected);
  const city = panel.locator('[data-anxin-funnel="comparison"]');
  assert.equal(await city.getAttribute('href'), 'https://homegoestate.github.io/anxin-city/?start=first-home');
}

async function checkPair(panel) {
  const card = panel.locator('.buyer-comparison');
  const a = await card.getAttribute('data-pair-a'), b = await card.getAttribute('data-pair-b');
  const pair = pairs.find(p => p.first.serial === a && p.second.serial === b);
  assert(pair, '原站成交組應能對回門牌檔');
  await checkLinks(panel, pair);
  const share = new URL(await panel.locator('.door-actions > a').first().getAttribute('href'));
  assert.deepEqual(Object.fromEntries(share.searchParams), {view:'doors', district, door:id, a, b});
  return share.href;
}

await run(async ({browser, base}) => {
  const errors = [], mobile = width < 1000;
  const context = await browser.newContext({
    viewport:{width, height:mobile ? 844 : 900}, isMobile:mobile, hasTouch:mobile, serviceWorkers:'block'
  });
  context.setDefaultTimeout(9000);
  context.on('page', tab => {
    tab.on('pageerror', err => errors.push(err.message));
    tab.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
  });
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === base) return route.continue();
    errors.push('外部請求 ' + url.origin);
    return route.abort();
  });
  const page = await context.newPage();
  const act = locator => mobile ? locator.tap() : locator.click();
  const panel = page.locator('.door-dialog[open]');
  const entry = panel.getByRole('link', {name:'看這棟 3D', exact:true});
  const lookup = page.locator('#search');
  await page.goto(base + '/tainan-map/');
  await page.locator('body:not(.catalog-loading)').waitFor();
  await lookup.fill(query);
  const result = page.locator('[data-first-door="' + id + '"]');
  await result.waitFor();
  await page.evaluate(() => {
    window.mapTestClicks = 0;
    document.addEventListener('click', () => ++window.mapTestClicks, true);
  });
  await act(result);
  await entry.waitFor();
  assert.equal(await entry.getAttribute('href'), 'tower/?door=' + id);
  const bounds = await entry.boundingBox();
  assert(bounds.width >= 44 && bounds.height >= 44 && bounds.y >= 0 && bounds.y + bounds.height <= page.viewportSize().height);
  assert(await entry.evaluate(a => parseFloat(getComputedStyle(a).fontSize) >= 14 &&
    document.documentElement.scrollWidth <= innerWidth && a.parentElement.scrollWidth <= a.parentElement.clientWidth));
  await page.keyboard.press('Tab');
  assert(await entry.evaluate(a => a === document.activeElement), '從關閉按鈕按 Tab 即可到 3D');
  const original = await checkPair(panel);
  const [tower] = await Promise.all([context.waitForEvent('page'), mobile ? act(entry) : page.keyboard.press('Enter')]);
  await tower.waitForURL(url => url.origin === base && url.pathname === '/tainan-map/tower/' && url.searchParams.get('door') === id);
  const scene = tower.locator('body[data-ready="3d"] canvas#scene');
  await scene.waitFor();
  assert(await scene.evaluate(c => c.width > 0 && c.height > 0));
  const clicks = await page.evaluate(() => window.mapTestClicks);
  assert.equal(clicks, 2);
  // The same destination rules apply on the tower for an unpaired floor and a paired one.
  await tower.locator('#floor').selectOption('4');
  await checkLinks(tower);
  await tower.locator('#floor').selectOption('14');
  await checkLinks(tower, pairs.find(pair => pair.first.floor === 14));
  assert.equal(await tower.locator('[data-buyer-booking]').getAttribute('href'),
    await panel.locator('[data-buyer-booking]').getAttribute('href'));
  const back = new URL(await tower.locator('#map').getAttribute('href'));
  assert.equal(back.origin + back.pathname, base + '/tainan-map/');
  assert.deepEqual(Object.fromEntries(back.searchParams), {view:'doors', district, door:id});
  await act(tower.locator('#map'));
  await tower.locator('[data-tower-entry="' + id + '"]').waitFor();
  await tower.close();
  await page.bringToFront();
  assert.equal(await checkPair(panel), original);
  assert.equal(page.url(), original);

  // Select another comparison, verify the updated booking payload and reopen its permalink.
  await panel.locator('[data-buyer-pair-select]').selectOption('1');
  const second = await checkPair(panel);
  assert.notEqual(second, original);
  assert.equal(page.url(), second);
  await page.reload();
  await entry.waitFor();
  assert.equal(await checkPair(panel), second);
  await act(panel.locator('.buyer-floor-stats > summary'));
  const caption = panel.locator('.address-floor-caption');
  await caption.waitFor();
  assert((await caption.textContent()).includes('· ' + sample.count + ' 筆'));
  await act(panel.locator('header button'));
  await result.waitFor();
  assert.equal(await lookup.inputValue(), query);

  // A record without an independent pin must not inherit the previous tower link.
  await lookup.fill('安平區建平七街12之1號');
  await act(page.locator('[data-first-door="raw-206e9c77f0faff78"]'));
  await panel.locator('[data-buyer-booking]').waitFor();
  assert.equal(await panel.locator('[data-tower-entry]').count(), 0);
  await act(panel.locator('header button'));
  await act(page.locator('#clearSearch'));
  const names = [];
  for (let i = 0; i < 2; i++) {
    const row = page.locator('#communityList .community-row').nth(i);
    names.push(await row.locator('.row-heading strong').innerText());
    await act(row);
    await act(page.locator('#addCompare'));
    await act(page.locator('#closeDetail'));
  }
  await act(page.locator('#compareButton'));
  const headings = page.locator('#infoDialog[open] .compare-table thead th');
  await headings.first().waitFor();
  assert.equal(await headings.count(), 3);
  for (const [i, name] of names.entries()) assert((await headings.nth(i + 1).textContent()).includes(name));
  await act(page.locator('#closeDialog'));
  assert.deepEqual(errors, []);
  console.log('PASS', {width, clicks, entryHeight:bounds.height, pairs:2, communityColumns:names.length, errors});
  await context.close();
});
