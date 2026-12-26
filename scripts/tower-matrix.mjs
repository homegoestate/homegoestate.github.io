// node scripts/tower-matrix.mjs WIDTH START END
// Zero-based, END exclusive. For each of 390, 768, 1280 run these ranges:
// 0 8 / 8 16 / 16 24 / 24 32 / 32 40 / 40 44. One JSON line per invocation.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {run, tower} from './tower-browser.mjs';

const [width, start, end] = process.argv.slice(2).map(Number);
const began = performance.now();
const rows = [], errors = [];
const read = path => JSON.parse(readFileSync(resolve(tower, path)));

function samples() {
  const demos = read('examples.json').map(({id, height, count}) => ({id, group:'door', height, count}));
  const manifest = read('../data-manifest.json');
  const ids = read('communities/entry.json');
  const buildings = new Map(read('../' + manifest.summary.json).communities.map(c => [ids[c.id], c.buildingCount]));
  const candidates = read('communities/search.json').map(([id, name, , height, count, doors]) =>
    ({id, name, height, count, doors:doors.length, buildings:buildings.get(id)}));
  const chosen = new Map();
  function take(group, number, matches, compare) {
    const batch = candidates.filter(c => !chosen.has(c.id) && matches(c))
      .sort((a, b) => compare(a, b) || a.id - b.id).slice(0, number);
    if (batch.length !== number) throw Error('insufficient samples for ' + group);
    for (const c of batch) chosen.set(c.id, {...c, group});
  }
  take('tall', 5, () => true, (a,b) => b.height - a.height || b.count - a.count);
  take('multiple', 5, c => c.buildings > 1 && c.doors > 1, (a,b) => b.doors - a.doors || b.count - a.count);
  take('single-sale', 5, c => c.count === 1, () => 0);
  take('busy', 4, () => true, (a,b) => b.count - a.count);
  take('long-name', 1, () => true, (a,b) => b.name.length - a.name.length);
  if (demos.length !== 24 || new Set(demos.map(d => d.id)).size !== 24 || chosen.size !== 20) throw Error('sample count');
  return [...demos, ...chosen.values()];
}

// Like tower-speed.mjs, count one submitted sky triangle per WebGL scene draw.
// Only count frames after an actual mouse press on the canvas, excluding auto-orbit.
function instrument() {
  const draw = WebGL2RenderingContext.prototype.drawArrays;
  const paints = window.matrixPaints = [];
  WebGL2RenderingContext.prototype.drawArrays = function(...args) {
    if (this.canvas.id === 'scene' && args[2] === 3) paints.push(performance.now());
    return draw.apply(this, args);
  };
  addEventListener('pointerdown', e => {
    if (e.isTrusted && e.pointerType === 'mouse' && e.target.id === 'scene') window.matrixPress = performance.now();
  }, true);
}

function measure() {
  if (document.body.dataset.ready !== '3d') throw Error('3D unavailable');
  const scene = document.getElementById('scene'), hour = document.getElementById('hour');
  const canvas = scene.getBoundingClientRect(), slider = hour?.getBoundingClientRect();
  const resources = [...performance.getEntriesByType('navigation'), ...performance.getEntriesByType('resource')];
  const bytes = resources.reduce((total, item) => total + item.transferSize, 0);
  const ms = Math.round(performance.getEntriesByName('tower-visible')[0]?.startTime);
  if (!window.matrixPaints.length || !scene.width || !scene.height || !canvas.width || !canvas.height ||
      !Number.isFinite(ms) || bytes < 30000) throw Error('invalid draw or network metrics');
  const overflow = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth;
  const hourVisible = !!slider && hour.type === 'range' && !hour.disabled &&
    slider.height >= 44 && slider.width >= 44 && slider.top >= canvas.bottom - 1 && slider.bottom <= innerHeight &&
    slider.left >= 0 && slider.right <= innerWidth && scrollY === 0 &&
    document.elementFromPoint(slider.x + slider.width/2, slider.y + slider.height/2) === hour;
  return {ms, bytes, overflow, hourVisible, hourBottom:slider?.height ? Math.ceil(slider.bottom) : null,
    name:document.querySelector('h1').textContent, options:document.querySelector('#communityDoor')?.options.length};
}

async function drag(page) {
  const box = await page.locator('#scene').boundingBox();
  const x = box.x + box.width/2, y = box.y + box.height/2;
  await page.mouse.move(x,y);
  await page.mouse.down();
  const t = performance.now();
  let moves = 0;
  try {
    while (performance.now() - t < 2600) {
      await page.mouse.move(x + Math.sin((performance.now()-t)/240)*130, y);
      moves++;
    }
  } finally { await page.mouse.up(); }
  const result = await page.evaluate(() => {
    const last = window.matrixPaints.at(-1);
    const frames = window.matrixPaints.filter(t => t >= window.matrixPress && t >= last - 2200);
    if (frames.length < 2 || document.body.dataset.ready !== '3d') throw Error('no drag frames');
    const elapsed = last - frames[0];
    return {elapsedMs:Math.round(elapsed), frames:frames.length, fps:+((frames.length-1)*1000/elapsed).toFixed(2)};
  });
  return {moves, ...result};
}

async function test({browser, base}, batch) {
  const mobile = width === 390;
  const page = await browser.newPage({viewport:{width, height:width === 1280 ? 900 : 844},
    deviceScaleFactor:mobile ? 2 : 1, isMobile:width < 1000, hasTouch:width < 1000, serviceWorkers:'block'});
  page.setDefaultTimeout(6000);
  let current;
  const fail = message => errors.push({id:current?.id, message});
  page.on('pageerror', e => fail(e.message));
  page.on('console', m => { if (m.type() === 'error') fail(m.text()); });
  page.on('response', r => { if (r.status() >= 400) fail('HTTP ' + r.status() + ' ' + new URL(r.url()).pathname); });
  page.on('requestfailed', r => fail(r.failure()?.errorText || 'request failed'));
  await page.route('**/*', route => {
    if (new URL(route.request().url()).origin === base) return route.continue();
    fail('external request');
    return route.abort();
  });
  const client = await page.context().newCDPSession(page);
  await client.send('Network.setCacheDisabled', {cacheDisabled:true});
  await page.addInitScript(instrument);
  for (const sample of batch) {
    current = sample;
    if (performance.now() - began > 41000) { fail('time budget reached, run a smaller range'); break; }
    const row = {...sample};
    rows.push(row);
    try {
      const isDoor = row.group === 'door';
      const query = (isDoor ? 'door=' : 'community=') + row.id;
      await page.goto(base + '/tainan-map/tower/?' + query, {timeout:7500});
      await page.waitForFunction(() => !!document.body.dataset.ready);
      const {name, options, ...stats} = await page.evaluate(measure);
      Object.assign(row, stats);
      if (!isDoor && (name !== row.name || options !== row.doors)) fail('community or address count mismatch');
      if (row.overflow !== 0) fail('horizontal overflow');
      if (mobile) {
        if (!row.hourVisible) fail('hour slider outside initial screen or inaccessible');
        if (row.ms >= 4000 || row.bytes > 1500000) fail('first frame or transfer limit');
        Object.assign(row, await drag(page));
        if (row.elapsedMs <= 1800 || !Number.isFinite(row.fps) || row.fps < 30) fail('drag performance');
      }
    } catch (e) { fail(e.message); }
  }
  await page.close();
}

try {
  if (![390,768,1280].includes(width) || !Number.isInteger(start) || !Number.isInteger(end) ||
      start < 0 || end > 44 || end <= start || end - start > 8)
    throw Error('usage: node scripts/tower-matrix.mjs 390|768|1280 START END (0 <= START < END <= 44, max 8)');
  const batch = samples().slice(start,end);
  await run(env => test(env, batch));
} catch (e) { errors.push({message:e.message}); }
const ok = !errors.length && rows.length === end - start;
console.log(JSON.stringify({ok, width, start, end, durationMs:Math.round(performance.now()-began), rows, errors}));
if (!ok) process.exitCode = 1;
