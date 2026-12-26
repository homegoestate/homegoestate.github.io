// node scripts/tower-streets.mjs WIDTH START END
// 390 is the timed drag benchmark. 360 provides extra mobile layout coverage.
// Run each width in batches 0 8, 8 16, ... 64 72, 72 76. END is exclusive.
import {existsSync, readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {run, tower} from './tower-browser.mjs';

const [width, start, end] = process.argv.slice(2).map(Number);
const mobile = width === 390;
const began = performance.now(), rows = [], errors = [];
const types = ['車站','學校','醫院','市場','超市'];
const usage = 'node scripts/tower-streets.mjs 360|390|768|1280 START END (0 <= START < END <= 76, max 8)';
const elapsed = () => Math.round(performance.now() - began);

function readPlaces(id) {
  const file = resolve(tower, 'around', id + '.json');
  const raw = existsSync(file) ? readFileSync(file) : gunzipSync(readFileSync(file + '.gz'));
  const {places} = JSON.parse(raw);
  if (!Array.isArray(places) || places.some(p => !types.includes(p.type) || !p.name?.trim() ||
      !Number.isInteger(p.distance) || p.distance < 0 || p.distance > 650)) throw Error();
  return places;
}

// As in tower-matrix, count sky draws on the scene canvas, not animation ticks.
// The first draw following the sky is the city mesh (a bare ground has 6 vertices).
function instrument() {
  const draw = WebGL2RenderingContext.prototype.drawArrays;
  const probe = window.streetProbe = {paints:[], cityVertices:0, press:null};
  let afterSky = false;
  WebGL2RenderingContext.prototype.drawArrays = function(mode, first, count) {
    const result = draw.apply(this, arguments);
    if (this.canvas.id === 'scene' && mode === this.TRIANGLES) {
      if (afterSky && !probe.cityVertices) probe.cityVertices = count;
      afterSky = count === 3;
      if (afterSky) probe.paints.push(performance.now());
    }
    return result;
  };
  addEventListener('pointerdown', e => {
    if (e.isTrusted && e.pointerType === 'mouse' && e.target.id === 'scene')
      probe.press = performance.now();
  }, true);
}

function opening({id, name, door, width, dpr}) {
  const scene = document.getElementById('scene'), rect = scene.getBoundingClientRect();
  const credit = document.querySelector('#stage .map-credit');
  const stage = document.getElementById('stage').getBoundingClientRect();
  const label = credit?.getBoundingClientRect();
  const {cityVertices, paints} = window.streetProbe;
  const timing = [...performance.getEntriesByType('navigation'), ...performance.getEntriesByType('resource')];
  const around = timing.filter(item => {
    const url = new URL(item.name);
    return url.origin === location.origin && url.pathname.startsWith('/tainan-map/tower/around/' + id + '.');
  });
  const sum = items => items.reduce((n, item) => n + item.transferSize, 0);
  const ms = Math.round(performance.getEntriesByName('tower-visible')[0]?.startTime);
  return {
    ms, bytes:sum(timing), aroundBytes:sum(around), cityVertices,
    overflow:Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth,
    identity:document.body.dataset.id === id && document.querySelector('h1')?.textContent === name &&
      document.getElementById('communityDoor')?.value === door,
    sceneOK:document.body.dataset.ready === '3d' && innerWidth === width && devicePixelRatio === dpr &&
      rect.width > 0 && rect.height > 0 && scene.width === Math.round(rect.width * dpr) &&
      scene.height === Math.round(rect.height * dpr) && paints.length > 0 && ms > 0,
    osm:!!label && credit.checkVisibility({opacityProperty:true, visibilityProperty:true}) &&
      /OpenStreetMap contributors/.test(credit.innerText) && label.width > 0 && label.height > 0 &&
      label.x >= stage.x - 1 && label.right <= stage.right + 1 && label.y >= stage.y - 1 &&
      label.bottom <= stage.bottom + 1
  };
}

async function drag(page) {
  const box = await page.locator('#scene').boundingBox();
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  const t = performance.now();
  let moves = 0;
  try {
    while (performance.now() - t < 2600) {
      await page.mouse.move(x + Math.sin((performance.now() - t) / 240) * 130, y);
      moves++;
    }
  } finally { await page.mouse.up(); }
  const metrics = await page.evaluate(() => {
    const {press, paints} = window.streetProbe;
    const last = paints.at(-1);
    const frames = paints.filter(t => t >= press && t >= last - 2200);
    if (!press || frames.length < 2 || document.body.dataset.ready !== '3d') throw Error();
    const elapsed = last - frames[0], rate = (frames.length - 1) * 1000 / elapsed;
    return {elapsedMs:Math.round(elapsed), frames:frames.length, fps:+rate.toFixed(2),
      dragOK:elapsed > 1800 && Number.isFinite(rate) && rate >= 40};
  });
  return {moves, ...metrics};
}

function checkNear({places, types}) {
  const pane = document.getElementById('near');
  const shown = el => el?.checkVisibility({opacityProperty:true, visibilityProperty:true});
  const clean = s => s.replace(/\s+/g, '');
  const headings = [...pane.querySelectorAll('h3')];
  const nearOK = shown(pane) && document.querySelector('[data-show="near"]').ariaPressed === 'true' &&
    headings.length === types.length && pane.querySelectorAll('[data-place]').length === places.length &&
    types.every(type => {
      const h = headings.find(el => el.innerText.trim() === type);
      if (!shown(h)) return false;
      const cells = [];
      for (let el = h.nextElementSibling; el && el.tagName !== 'H3'; el = el.nextElementSibling)
        cells.push(el);
      const group = places.filter(p => p.type === type);
      if (!group.length) return cells.length === 1 && shown(cells[0]) && /未收錄|沒有收錄/.test(cells[0].innerText);
      return cells.length === group.length && group.every(p => {
        const btn = cells.find(el => el.dataset.place === String(places.indexOf(p)));
        return shown(btn) && btn.matches('button:enabled') && shown(btn.querySelector('b')) &&
          clean(btn.innerText) === clean(p.name + '直線' + p.distance + '公尺');
      });
    });
  const overflow = Math.max(document.documentElement.scrollWidth - innerWidth, document.body.scrollWidth - innerWidth,
    pane.scrollWidth - pane.clientWidth);
  return {nearOK, overflow};
}

function checkAnswer(station) {
  const el = document.getElementById('answer'), text = el.innerText.replace(/\s+/g, '');
  const stationOK = el.dataset.intent === 'station' && el.checkVisibility({opacityProperty:true, visibilityProperty:true}) &&
    (station ? text.includes(station.name.replace(/\s+/g, '')) &&
      Number(text.match(/直線(?:距離)?約?(\d+)公尺/)?.[1]) === station.distance :
      /車站/.test(text) && /未收錄|沒有收錄|未列入/.test(text) && !/直線(?:距離)?約?\d+公尺/.test(text));
  const overflow = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth;
  return {stationOK, overflow};
}

async function test({browser, base}, batch) {
  const dpr = width <= 390 ? 2 : 1;
  for (const {id, slug, name, door} of batch) {
    const fail = message => errors.push({id, message});
    if (elapsed() > 42000) { fail('time budget reached, run a smaller range'); break; }
    const row = {id}, before = elapsed();
    rows.push(row);
    let page, phase = 'start browser page';
    try {
      // A new context also resets storage and the memory cache between communities.
      page = await browser.newPage({viewport:{width, height:width === 1280 ? 900 : 844}, deviceScaleFactor:dpr,
        isMobile:width < 1000, hasTouch:width < 1000, serviceWorkers:'block'});
      page.setDefaultTimeout(5000);
      page.on('pageerror', () => fail('uncaught page error'));
      page.on('console', m => { if (m.type() === 'error') fail('console error'); });
      page.on('response', r => { if (r.status() >= 400) fail('HTTP ' + r.status()); });
      page.on('requestfailed', () => fail('failed request'));
      await page.route('**/*', route => {
        if (new URL(route.request().url()).origin === base) return route.continue();
        fail('external request');
        return route.abort();
      });
      const client = await page.context().newCDPSession(page);
      await client.send('Network.setCacheDisabled', {cacheDisabled:true});
      await page.addInitScript(instrument);
      phase = 'load static page';
      await page.goto(base + '/tainan-map/tower/' + slug + '/', {timeout:7500});
      await page.waitForFunction(() => !!document.body.dataset.ready);
      await page.waitForLoadState('networkidle');
      phase = 'measure first scene';
      Object.assign(row, await page.evaluate(opening, {id, name, door, width, dpr}));
      if (!row.identity) fail('wrong community or default door');
      if (!row.sceneOK) fail('missing 3D frame or unexpected resolution');
      if (!row.osm) fail('missing visible OSM credit on stage');
      if (row.bytes < 30000 || !row.aroundBytes || row.cityVertices <= 6) fail('missing transfer or street mesh');
      if (mobile) {
        if (row.bytes > 1600000) fail('transfer over 1600000 bytes');
        phase = 'drag scene';
        Object.assign(row, await drag(page));
        if (!row.dragOK) fail('short drag sample or below 40 FPS');
      }
      phase = 'read local around data';
      const places = readPlaces(id);
      row.places = places.length;
      const station = places.filter(p => p.type === '車站').sort((a,b) => a.distance - b.distance)[0];
      row.stationM = station?.distance ?? null;
      phase = 'check nearby facilities';
      await page.locator('[data-show="near"]').click();
      const near = await page.evaluate(checkNear, {places, types});
      row.nearOK = near.nearOK;
      if (!near.nearOK) fail('facility group, name, distance or missing-data label mismatch');
      phase = 'ask about station';
      await page.locator('#question').fill('離車站多遠？');
      await page.locator('#inquiry button').click();
      const answer = await page.evaluate(checkAnswer, station ?? null);
      row.stationOK = answer.stationOK;
      if (!answer.stationOK) fail('station answer mismatch');
      row.overflow = Math.max(row.overflow, near.overflow, answer.overflow);
      if (row.overflow !== 0) fail('horizontal overflow');
    } catch {
      // Do not print page text, URLs, local paths or browser exception payloads.
      fail(phase);
    } finally {
      await page?.close();
      row.durationMs = elapsed() - before;
    }
  }
}

let phase = usage;
try {
  if (process.argv.length !== 5 || ![360,390,768,1280].includes(width) || !Number.isInteger(start) ||
      !Number.isInteger(end) || start < 0 || end > 76 || end <= start || end - start > 8) throw Error();
  phase = 'invalid published community list';
  const published = JSON.parse(readFileSync(resolve(tower, 'published.json')));
  if (published.length !== 76 || new Set(published.map(p => p.id)).size !== 76 ||
      published.some(p => !/^c\d+$/.test(p.id) || p.slug !== p.id || p.id === 'c3156')) throw Error();
  phase = 'browser or local server failed';
  await run(env => test(env, published.slice(start, end)));
} catch { errors.push({message:phase}); }
const ok = !errors.length && rows.length === end - start;
console.log(JSON.stringify({ok, width, start, end, durationMs:elapsed(), rows, errors}));
if (!ok) process.exitCode = 1;
