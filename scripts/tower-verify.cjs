// From the website root: node scripts/tower-verify.cjs [path/to/picks.json]
// All doors, not a sample. This verifier never imports the generator.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {webcrypto, createHash} = require('node:crypto');
const {fileURLToPath, pathToFileURL} = require('node:url');
const root = path.resolve(__dirname, '../tainan-map');
const output = path.join(root, 'tower/data');
const doorDir = path.join(root, 'door-buildings');
const json = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const directory = json(path.join(doorDir, 'manifest.json'));
const picks = json(process.argv[2] || path.resolve(__dirname, 'tower-input/picks.json'));
const demoIds = new Set(picks.map(p => p.id));
const search = json(path.join(output, 'search.json'));
const searchById = new Map(search.map(d => [d.id, d]));
const totals = {asOf: directory.asOf, activeDistricts: 0, activeDoors: 0, highRise: 0,
  rows: 0, officialPriceRows: 0, unreconciled: 0, pricedRows: 0, pricedDoors: 0,
  missingDate: 0, basementRows: 0, pairs: 0, repeatPairs: 0, demosWithoutPrices: 0};

// Use the real website loaders, including gzip decoding and digest checks. URLs are local files only.
const original = {};
let facts;
const document = {
  currentScript: {}, addEventListener() {},
  // buyer-history.js writes its field names and values in dt/dd pairs.
  createElement(tag) {
    return {tag, dataset: {}, setAttribute() {}, append(label, value) {
      if (label?.tag === 'dt' && value?.tag === 'dd') facts.set(label.textContent, value.textContent);
    }};
  }
};
const sandbox = vm.createContext({window: original, document, URL, crypto: webcrypto,
  Blob, Response, TextDecoder, DecompressionStream, AbortController, setTimeout, clearTimeout,
  async fetch(url) {
    const file = fileURLToPath(url);
    assert.ok(file.startsWith(root + path.sep), file);
    return new Response(fs.readFileSync(file));
  }});
function load(file, expose = '') {
  const full = path.join(root, file);
  document.currentScript.src = pathToFileURL(full).href;
  const script = fs.readFileSync(full, 'utf8');
  // Only expose the private functions in this in-memory test instance. No website files are edited.
  const end = script.lastIndexOf('})();');
  assert.ok(end > 0, file);
  vm.runInContext(script.slice(0, end) + expose + '\n' + script.slice(end), sandbox, {filename: file});
}
function reviewSourceCounts(activeIds) {
  const active = new Set(Object.values(directory.districts).map(d => d.file));
  const legacy = [], all = [];
  for (const file of fs.readdirSync(doorDir)) {
    if (!/^\d+-[a-f0-9]+\.json$/.test(file)) continue;
    const records = json(path.join(doorDir, file));
    all.push(...records);
    if (!active.has(file)) legacy.push({file, district: records[0].district, count: records.length});
  }
  const distinct = new Set(all.map(d => d.id));
  const obsolete = [...distinct].filter(id => !activeIds.has(id));
  console.log('門牌目錄與舊檔核對', {allFilesDoors: all.length, allFilesHighRise: all.filter(d => d.height >= 8).length,
    distinctIds: distinct.size, redundantRows: all.length - distinct.size, obsoleteIds: obsolete, legacy});
  assert.equal(all.length - legacy.reduce((sum, e) => sum + e.count, 0), totals.activeDoors);
  assert.equal(distinct.size - obsolete.length, totals.activeDoors);
  assert.ok(obsolete.every(id => !searchById.has(id)));
}
const buildings = new Map(), used = new Set(), demoCounts = new Map();
function readOutput() {
  assert.equal(demoIds.size, 24);
  assert.equal(search.length, directory.summary.markers);
  assert.equal(searchById.size, search.length);
  let shards = 0, maxDemoBytes = 0;
  for (const name of fs.readdirSync(output)) {
    if (name === 'search.json') continue;
    const file = path.join(output, name), data = json(file);
    const standalone = demoIds.has(name.slice(0, -5));
    if (standalone) maxDemoBytes = Math.max(maxDemoBytes, fs.statSync(file).size);
    else {assert.match(name, /^[0-9a-f]{2}\.json$/); shards++;}
    for (const [key, d] of standalone ? [[data.id, data]] : Object.entries(data)) {
      require('../tainan-map/tower/codec.js').unpack(d);
      assert.equal(key, d.id);
      assert.equal(name, (demoIds.has(key) ? key : key.slice(5, 7)) + '.json');
      assert.ok(!buildings.has(key));
      buildings.set(key, d);
    }
  }
  assert.equal(buildings.size, search.length);
  assert.equal(shards, 256);
  for (const sample of picks) assert.equal(buildings.get(sample.id).door, sample.door);
  console.log('產出', {shards, demos: demoIds.size, maxDemoBytes, searchBytes: fs.statSync(path.join(output, 'search.json')).size});
}
function verifyTransaction(item, transaction, expected, ledger, manifest) {
  const {row, ref} = expected;
  const key = row[8] + '/' + row[9];
  assert.ok(!used.has(key), 'Duplicate ' + key);
  used.add(key);
  const match = original.AddressFloors.identify(row, item.district);
  assert.ok(match && !row[12] && row[16][1] === item.completed && match.height === item.height);
  assert.equal(ledger.labels.types[row[2]], item.type);
  assert.ok(match.door.endsWith(item.door.slice(item.district.length)));
  // Check the result of the original private unitVerified test, not the generator's math.
  facts = new Map();
  original.historySale({row, ref}, ledger, manifest);
  const unitText = facts.get('扣車單價') ?? facts.get('僅建物扣車單價');
  assert.ok(unitText && facts.get('車位'), key);
  const verified = unitText !== '無法核對';
  const rule = ledger.labels.floorPrice[row[16][2]];
  const rawUnit = row[5] > 0 ? row[5] * 3.305785124 / 10000 : null;
  const priced = rawUnit !== null && rule === '採計住宅單價';
  const eligible = priced && verified && !ref[8];
  const r = transaction;
  assert.equal(r.source, row[8], key);
  assert.equal(r.record, row[9], key);
  assert.equal(r.serial, ref[7], key);
  assert.equal(r.level, match.level, key);
  assert.equal(r.date, row[0], key);
  assert.equal(r.address, row[1].normalize('NFKC'), key);
  assert.equal(r.gross, row[4], key);
  assert.equal(r.rawUnit, rawUnit, key);
  assert.equal(r.unit, eligible ? rawUnit : null, key);
  assert.equal(r.reason === '', eligible, key);
  if (!priced) assert.equal(r.reason, rule, key);
  if (priced && !verified) assert.match(r.reason, /無法核對/);
  const label = facts.get('車位');
  if (label === '無車位') assert.equal(r.parking, label, key);
  else if (label.includes('備註另載車位')) assert.ok(r.parking.includes('備註另載車位'), key);
  else {
    if (Number.isInteger(ref[4])) assert.ok(r.parking.includes('申報 ' + ref[4] + ' 個'), key);
    if (ref[5]) assert.ok(r.parking.includes(ref[5]), key);
    if (label.includes('未完整分列')) assert.ok(r.parking.includes('未完整分列'), key);
    else assert.ok(r.parking.endsWith(label), key);
  }
  totals.rows++;
  if (priced) totals.officialPriceRows++;
  if (priced && !verified) totals.unreconciled++;
  if (eligible) totals.pricedRows++;
  if (!/^\d{4}-\d\d-\d\d$/.test(r.date)) totals.missingDate++;
  if (r.level < 0) totals.basementRows++;
}
async function verifyPairs(d, entry, index, files) {
  let published = [];
  if (entry.pairCount) {
    const file = entry.detailFile;
    if (!files.has(file)) files.set(file, await original.readShard(file, index.detailHashes[file], false));
    published = files.get(file)[d.id].pairs;
    assert.equal(published.length, entry.shownCount ?? entry.pairCount);
  }
  const sorted = original.orderPairs(published, entry.status);
  assert.equal(d.pairs.length, sorted.length);
  for (const [i, pair] of d.pairs.entries()) {
    const expected = sorted[i];
    assert.equal(pair.type, expected.type);
    assert.equal(pair.status, expected.status || entry.status);
    for (const side of ['first', 'second']) {
      const sale = expected[side];
      for (const prop of ['serial', 'date', 'floor', 'unitSuffix', 'grossTwd', 'unitTwdPerM2']) {
        assert.equal(pair[side][prop], sale[prop]);
      }
      const r = d.rows.find(row => row.source === sale.source.index && row.record === sale.source.record);
      assert.ok(r && r.serial === sale.serial && r.date === sale.date &&
        r.level === sale.floor && r.gross === sale.grossTwd && r.unit !== null, d.id);
    }
    totals.pairs++;
    if (pair.type === 'repeat') totals.repeatPairs++;
  }
}
async function verify() {
  readOutput();
  for (const f of ['floor-sales.js', 'address-floors.js', 'market-ledger.js', 'data-loader.js']) load(f);
  load('buyer-comparison-ui.js', 'window.orderPairs=orderPairs; window.readShard=readShard;');
  load('buyer-history.js', 'window.historySale=historySale;');
  await original.CATALOG_READY;
  const buyers = original.BuyerComparisons, manifest = await buyers.getManifest();
  assert.equal(original.PILOT_DATA.meta.asOf, directory.asOf);
  assert.equal(manifest.asOf, directory.asOf);
  assert.equal(manifest.marketManifestSha256, directory.marketManifestSha256);
  const activeIds = new Set();
  for (const [district, file] of Object.entries(directory.districts)) {
    const bytes = fs.readFileSync(path.join(doorDir, file.file));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), file.sha256);
    const list = JSON.parse(bytes);
    assert.equal(list.length, file.count);
    totals.activeDistricts++;
    const [audit, index, market] = await Promise.all([buyers.getDistrictAudit(district),
      buyers.getDistrict(district), original.MapMarketLedger.saleRowsForDistrict(district, directory.marketManifestSha256)]);
    const ledger = market.manifest, files = new Map();
    const sales = new Map(market.items.map(({row}) => [row[8] + '/' + row[9], row]));
    for (const item of list) {
      const {id, door, height, completed, count} = item;
      const d = buildings.get(id);
      assert.ok(d && !activeIds.has(id), id);
      activeIds.add(id);
      assert.deepEqual(searchById.get(id), {id, door, height, completed, count});
      for (const k of ['id', 'district', 'door', 'height', 'completed', 'lat', 'lng', 'plateRow']) {
        assert.equal(d[k], item[k], id);
      }
      assert.equal(d.asOf, directory.asOf);
      assert.equal(d.plateUrl, directory.plateSource.url);
      const selected = new Set(item.refs.map(ref => ref.join('/')));
      const expected = audit[id].filter(ref => selected.has(ref[0] + '/' + ref[1]))
        .map(ref => ({row: sales.get(ref[0] + '/' + ref[1]), ref}));
      const date = item => /^\d{4}-/.test(item.row[0]) ? item.row[0] : '';
      expected.sort((a, b) => date(b).localeCompare(date(a)) || b.ref[0] - a.ref[0] || b.ref[1] - a.ref[1]);
      assert.equal(expected.length, count, id);
      assert.equal(d.rows.length, count, id);
      const refs = {};
      for (const [i, r] of d.rows.entries()) {
        verifyTransaction(item, r, expected[i], ledger, manifest);
        const {label, url} = ledger.sources[r.source];
        refs[r.source] = {label, url};
      }
      assert.deepEqual(d.sources, refs);
      await verifyPairs(d, index.buildings[id], index, files);
      const priced = new Set(d.rows.filter(r => r.unit !== null).map(r => r.level));
      totals.activeDoors++;
      if (height >= 8) totals.highRise++;
      if (priced.size) totals.pricedDoors++;
      if (demoIds.has(id)) {
        demoCounts.set(id, priced.size);
        if (!priced.size) totals.demosWithoutPrices++;
      }
    }
  }
  assert.equal(totals.activeDoors, directory.summary.markers);
  assert.equal(totals.rows, directory.summary.rows);
  assert.equal(totals.officialPriceRows, directory.summary.priceRows);
  assert.equal(totals.pricedRows + totals.unreconciled, totals.officialPriceRows);
  assert.equal(demoCounts.size, demoIds.size);
  reviewSourceCounts(activeIds);
  console.log('示範門牌採計樓層數（picks 順序）', picks.map(p => demoCounts.get(p.id)));
  console.log('全量核對通過', {...totals, mismatches: 0});
}
verify().catch(error => {console.error(error); process.exitCode = 1;});
