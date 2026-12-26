// node scripts/tower-row.mjs [360|390|1280]  (default: all three)
import assert from 'node:assert/strict';
import {run} from './tower-browser.mjs';

const widths = [360, 390, 1280];
const requested = process.argv[2] ? [Number(process.argv[2])] : widths;
assert(requested.every(width => widths.includes(width)));

async function measure(page) {
  await page.locator('body:not(.catalog-loading) .lookup-example').waitFor();
  return page.locator('.lookup-example').evaluate(async row => {
    await document.fonts.ready;
    const box = row.getBoundingClientRect();
    const lines = new Set(), walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
    for (let node; (node = walker.nextNode());) {
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) if (rect.width) lines.add(rect.top);
    }
    const buttons = [...row.querySelectorAll('button, a')].map(el => {
      const {width, height, left, right, top, bottom} = el.getBoundingClientRect();
      return {width, height, left, right, top, bottom, font:parseFloat(getComputedStyle(el).fontSize)};
    });
    return {
      top:box.top, right:box.right, height:box.height, lines:lines.size, buttons,
      below:document.getElementById('priceTools').getBoundingClientRect().top,
      overflow:Math.max(0, row.scrollWidth - row.clientWidth, document.documentElement.scrollWidth - innerWidth)
    };
  });
}

await run(async ({browser, base}) => {
  for (const width of requested) {
    const mobile = width < 900, height = mobile ? 844 : 900, errors = [];
    const context = await browser.newContext({
      viewport:{width, height}, isMobile:mobile, hasTouch:mobile, serviceWorkers:'block'
    });
    context.setDefaultTimeout(8500);
    context.on('page', tab => {
      tab.on('pageerror', error => errors.push(error.message));
      tab.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
    });
    // Baseline and candidate load the very same map. Only stub the deferred
    // entry script on the first navigation, without changing index.html.
    let stubbed = 0;
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== base) {
        errors.push('外部請求 ' + url.origin);
        return route.abort();
      }
      if (url.pathname === '/tainan-map/tower/entry.js' && !stubbed) {
        stubbed++;
        return route.fulfill({status:200, contentType:'text/javascript', body:''});
      }
      return route.continue();
    });
    const page = await context.newPage();
    const act = locator => mobile ? locator.tap() : locator.click();
    const link = page.locator('.lookup-example').getByRole('link', {name:'3D 看一棟 →', exact:true});
    const map = base + '/tainan-map/';
    await page.goto(map);
    const before = await measure(page);
    assert.equal(stubbed, 1);
    assert.equal(before.buttons.length, 1);
    assert.equal(await link.count(), 0);
    await page.reload();
    const after = await measure(page);
    assert.equal(await page.locator('.lookup-example > span').innerText(), '手上沒有地址？');
    assert.equal(await link.getAttribute('href'), 'tower/');
    assert.equal(after.buttons.length, 2);
    const [example, directory] = after.buttons;
    assert.equal(after.top, before.top);
    assert.equal(after.height, before.height);
    assert.equal(after.below, before.below);
    assert.equal(before.lines, 1);
    assert.equal(after.lines, 1);
    assert.equal(before.overflow + after.overflow, 0);
    assert.equal(directory.right, after.right);
    assert(example.right < directory.left);
    for (const button of after.buttons) {
      assert(button.width >= 44 && button.height >= 44 && button.font >= 14);
      assert(button.top >= 0 && button.bottom <= height && button.left >= 0 && button.right <= width);
    }
    const [tab] = await Promise.all([page.waitForEvent('popup'), act(link)]);
    await tab.locator('body[data-ready="list"] #query').waitFor();
    assert.equal(tab.url(), map + 'tower/');
    assert(await tab.evaluate(() => !window.opener && !document.referrer && document.documentElement.scrollWidth <= innerWidth));
    await tab.close();
    await page.bringToFront();
    assert.equal(page.url(), map);
    await act(page.locator('#tryDoorSearch'));
    await page.locator('#searchResults [data-first-door]').first().waitFor();
    assert.equal(await page.locator('#search').inputValue(), '建平七街560號');
    assert(await link.isHidden());
    await act(page.locator('#clearSearch'));
    await link.waitFor();
    await context.close();
    assert.deepEqual(errors, []);
    console.log('PASS', {width, row:[before.height, after.height], delta:after.height - before.height,
      below:[before.below, after.below], shift:after.below - before.below, lines:[before.lines, after.lines],
      directory:[directory.width, directory.height], example:[example.width, example.height], font:directory.font,
      target:'tower/', overflow:after.overflow, errors:errors.length});
  }
});
