// node scripts/tower-entry.mjs [390|768|1280]  (one width per run)
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {run} from './tower-browser.mjs';

const width = Number(process.argv[2] || 390), mobile = width < 1000;
assert([390, 768, 1280].includes(width));
const read = name => JSON.parse(readFileSync(new URL('../tainan-map/' + name, import.meta.url)));
const catalogue = read(read('data-manifest.json').summary.json).communities;
const index = read('tower/communities/entry.json');
const multi = 'community-3689', sameSuffix = ['community-1353', 'community-registry-1353'];
const exclusions = ['community-2206', 'community-3529']; // Missing height or no locatable floor.
assert.deepEqual(sameSuffix.map(id => index[id]), [1353, 1001353]);
assert.equal(index[multi], 3689);
assert(exclusions.every(id => !Object.hasOwn(index, id)));

await run(async ({browser, base}) => {
  const errors = [], opened = new Set();
  let visits = 0, indexRequests = 0, releaseIndex;
  const pending = new Promise(resolve => { releaseIndex = resolve; });
  const indexURL = base + '/tainan-map/tower/communities/entry.json';
  const context = await browser.newContext({
    viewport:{width, height:mobile ? 844 : 900}, isMobile:mobile, hasTouch:mobile, serviceWorkers:'block'
  });
  context.setDefaultTimeout(8500);
  context.on('page', tab => {
    tab.on('pageerror', err => errors.push(err.message));
    tab.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
  });
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.href === indexURL) {
      indexRequests++;
      await pending;
    }
    if (url.origin === base) return route.continue();
    errors.push('外部請求 ' + url.origin);
    return route.abort();
  });
  const page = await context.newPage();
  const act = locator => mobile ? locator.tap() : locator.click();
  const detail = page.locator('#detail:not([hidden])');
  const entry = root => root.getByRole('link', {name:'看這棟 3D', exact:true});
  const main = entry(detail);
  const dialog = page.locator('#infoDialog[open] #buildingStudio');
  const studio = entry(dialog);
  const select = detail.locator('[data-fl-door]');
  const search = page.locator('#search');

  async function checkLink(link, id, address = '') {
    await link.waitFor();
    const url = new URL(await link.getAttribute('href'), page.url());
    assert.equal(url.origin + url.pathname, base + '/tainan-map/tower/');
    assert.deepEqual(Object.fromEntries(url.searchParams), {community:String(index[id]), ...(address ? {address} : {})});
    assert.equal(await link.getAttribute('data-tower-entry'), id);
    assert.equal(await link.getAttribute('target'), '_blank');
    assert.equal(await link.getAttribute('rel'), 'noopener noreferrer');
    const box = await link.boundingBox();
    assert(box.height >= 44 && box.width >= 44 && box.x >= 0 && box.x + box.width <= width);
    assert(await link.evaluate(a => parseFloat(getComputedStyle(a).fontSize) >= 14 &&
      document.documentElement.scrollWidth <= innerWidth && a.parentElement.scrollWidth <= a.parentElement.clientWidth));
    return {url:url.href, box};
  }
  async function visit(link, expected, address) {
    const before = page.url();
    const [tab] = await Promise.all([context.waitForEvent('page'), act(link)]);
    await tab.waitForURL(expected);
    await tab.locator('body[data-ready="3d"] canvas#scene').waitFor();
    assert.equal(await tab.locator('#communityDoor').inputValue(), address);
    assert(await tab.evaluate(() => !window.opener && !document.referrer && document.documentElement.scrollWidth <= innerWidth));
    await tab.close();
    await page.bringToFront();
    assert.equal(page.url(), before);
    opened.add(address);
    visits++;
  }
  async function choose(id) {
    const name = catalogue.find(row => row.id === id).name;
    await search.fill(name);
    const button = page.locator('[data-quick-community="' + id + '"]');
    await button.waitFor();
    await act(button);
    await detail.locator('#detailFloorCard[data-community="' + id + '"]').waitFor();
    assert.equal(await detail.locator('h2').first().textContent(), name);
  }
  async function close() {
    await act(detail.locator('#closeDetail'));
    await detail.waitFor({state:'hidden'});
    await page.locator('#detail [data-tower-entry]').waitFor({state:'detached'});
    assert(await search.isEditable());
  }

  // Pick a different community before the first index request completes.
  // Both a stale panel and the old address-bar ID must be ignored.
  await Promise.all([page.waitForRequest(indexURL),
    page.goto(base + '/tainan-map/?community=' + sameSuffix[1], {waitUntil:'domcontentloaded'})]);
  await page.locator('body:not(.catalog-loading)').waitFor();
  assert.equal(await main.count(), 0);
  await close();
  await page.evaluate(() => {
    window.entryClicks = 0;
    document.addEventListener('click', () => ++window.entryClicks, true);
  });
  await choose(multi);
  await select.waitFor();
  releaseIndex();
  const address = await select.inputValue();
  assert(address);
  const first = await checkLink(main, multi, address);
  assert(first.box.y >= 0 && first.box.y + first.box.height <= page.viewportSize().height);
  await visit(main, first.url, address);
  const clicks = await page.evaluate(() => window.entryClicks);
  assert.equal(clicks, 2);
  assert.equal(await select.inputValue(), address);
  await select.selectOption({index:1});
  const other = await select.inputValue();
  assert(other && other !== address);
  const changed = await checkLink(main, multi, other);
  await visit(main, changed.url, other);

  // A re-render must preserve the selected door and produce just one entry.
  await act(detail.locator('#addCompare'));
  await select.waitFor();
  assert.equal(await select.inputValue(), other);
  await checkLink(main, multi, other);
  await act(detail.locator('#exploreBuilding'));
  const studioDoor = dialog.locator('#studioDoor');
  await studioDoor.waitFor();
  const original = await studioDoor.inputValue();
  await checkLink(studio, multi, original);
  await studioDoor.selectOption({index:1});
  const chosen = await studioDoor.inputValue();
  assert(chosen && chosen !== original);
  const second = await checkLink(studio, multi, chosen);
  await visit(studio, second.url, chosen);
  assert.equal(await studioDoor.inputValue(), chosen);
  await act(dialog.locator('[data-studio-view="gaps"]'));
  await dialog.locator('[data-gap-door]').selectOption(original);
  await act(dialog.locator('[data-studio-view="floors"]'));
  assert.equal(await studioDoor.inputValue(), original);
  await checkLink(studio, multi, original);
  await act(page.locator('#closeDialog'));
  await checkLink(main, multi, other);
  await close();

  for (const id of [...sameSuffix, ...exclusions]) {
    await choose(id);
    if (index[id]) await checkLink(main, id);
    else {
      await detail.locator('#detailFloorCard [data-fl-ledger]').waitFor({state:'attached'});
      assert.equal(await detail.locator('[data-tower-entry]').count(), 0);
      await act(detail.locator('#exploreBuilding'));
      await dialog.locator('#studioDoor').waitFor();
      assert.equal(await dialog.locator('[data-tower-entry]').count(), 0);
      await act(page.locator('#closeDialog'));
    }
    await close();
  }
  assert.equal(indexRequests, 1);
  assert.equal(opened.size, 2);
  assert.deepEqual(errors, []);
  await context.close();
  console.log('PASS', {width, clicks, visits, addresses:opened.size, entryHeight:first.box.height, sameSuffix:2, excluded:2, indexRequests, errors});
});
