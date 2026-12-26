// Offline, from the website root: node scripts/tower-data.cjs [path/to/picks.json]
// No requests to the public site. Only the active door directory determines membership.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {packRows} = require('../tainan-map/tower/codec.js');
const map = path.resolve(__dirname, '../tainan-map');
const out = path.join(map, 'tower/data');
const picks = process.argv[2] || path.resolve(__dirname, 'tower-input/picks.json');
const examples = new Set(JSON.parse(fs.readFileSync(picks, 'utf8')).map(p => p.id));
assert.equal(examples.size, 24);

require('../tainan-map/floor-sales.js');
require('../tainan-map/address-floors.js');
const {identify, summarize} = globalThis.AddressFloors;
const formatter = new Intl.NumberFormat('zh-TW', {maximumFractionDigits: 4});
function read(folder, file, digest) {
  const bytes = fs.readFileSync(path.join(map, folder, file));
  if (digest) assert.equal(createHash('sha256').update(bytes).digest('hex'), digest, file);
  return JSON.parse(bytes);
}
const doors = read('door-buildings', 'manifest.json');
const ledger = read('market-ledger', 'manifest.json', doors.marketManifestSha256);
const buyer = read('buyer-comparisons', 'manifest.json');
const catalog = read('', 'data-manifest.json', doors.catalogManifestSha256);
assert.equal(ledger.latestBatch, doors.asOf);
assert.equal(catalog.asOf, doors.asOf);
assert.equal(buyer.asOf, doors.asOf);
assert.equal(buyer.marketManifestSha256, doors.marketManifestSha256);
assert.equal(buyer.municipalDoorSha256, doors.plateSource.sha256);
assert.equal(ledger.market, 'sale');
assert.equal(doors.plateSource.year, 114);
assert.ok(doors.plateSource.url.startsWith('https://data.tainan.gov.tw/'));

// buyer-history.js uses separately reported price AND area to confirm the published
// per-m² price. A calculated substitute is never supplied for a missing price.
function parkingInfo(row, ref) {
  const [, , , , count, type, mode] = ref;
  const conflict = ledger.labels.flags[row[7]].includes('備註載車位、申報零車位');
  const priced = mode === 'separate' || mode === 'priceOnly';
  const measured = mode === 'separate' || mode === 'areaOnly';
  const net = conflict ? null : mode === 'none' ? row[4] : priced ? row[4] - row[13] : null;
  const area = conflict ? null : mode === 'none' ? row[6] : measured ? row[6] - row[14] : null;
  const verified = net > 0 && area > 0 && row[5] > 0 && Math.abs(net / area - row[5]) <= .50001;
  let parking;
  if (conflict) parking = '申報零車位，備註另載車位，待核對';
  else if (mode === 'none') parking = '無車位';
  else {
    const fields = [type, Number.isInteger(count) ? '申報 ' + count + ' 個' : '數量未載'];
    if (priced || measured) {
      fields.push(priced ? formatter.format(row[13] / 10000) + ' 萬元' : '價款未分列');
      fields.push(measured ? formatter.format(row[14]) + ' ㎡' : '面積未分列');
    } else fields.push('車位價與面積未完整分列');
    parking = fields.filter(Boolean).join(' · ');
  }
  return {parking, verified};
}

function transaction(item, row, ref, sources) {
  // Same building checks as showBuilding() in door-map.js.
  const match = identify(row, item.district);
  assert.ok(match && !row[12] && match.height === item.height && match.completed === item.completed);
  assert.equal(ledger.labels.types[row[2]], item.type);
  const local = match.door.slice(item.district.length);
  const expected = item.door.slice(item.district.length);
  assert.ok(local.endsWith(expected) &&
    /^(?:.{1,9}[里村])?(?:[〇零一二三四五六七八九十百0-9]+鄰)?$/u.test(local.slice(0, -expected.length)));
  const [source, record] = ref;
  const {label, url} = ledger.sources[source];
  assert.ok(url.startsWith('https://plvr.land.moi.gov.tw/'));
  sources[source] = {label, url};
  const level = match.level;
  const {parking, verified} = parkingInfo(row, ref);
  const rawUnit = row[5] > 0 ? row[5] * 3.305785124 / 10000 : null;
  // A singleton uses the site's own admission rule and conversion without aggregating sales.
  const quoted = summarize([{row, level}], ledger).get(level).median;
  const unit = verified && !ref[8] && quoted > 0 ? quoted : null;
  const rule = ledger.labels.floorPrice[row[16][2]];
  assert.ok(rule);
  const reason = unit !== null ? '' : rule !== '採計住宅單價' ? rule :
    ref[8] ? '原檔有備註' : '扣車後的金額、面積與原列單價無法核對';
  return {date: row[0], level, address: row[1].normalize('NFKC'), unit, rawUnit,
    gross: row[4], parking, reason, source, record, serial: ref[7]};
}

function sale({serial, date, floor, unitSuffix, grossTwd, unitTwdPerM2}) {
  return {serial, date, floor, unitSuffix, grossTwd, unitTwdPerM2};
}
function comparisonPairs(index, cache, item) {
  const building = index.buildings[item.id];
  assert.equal(building.door, item.door);
  if (!building.pairCount) return [];
  const file = building.detailFile;
  assert.ok(index.detailHashes[file]);
  if (!cache.has(file)) cache.set(file, read('buyer-comparisons', file, index.detailHashes[file]));
  const pairs = cache.get(file)[item.id].pairs;
  assert.equal(pairs.length, building.shownCount ?? building.pairCount);
  // Same stable ordering as BuyerComparisons.orderPairs and check-map-booking-link.cjs.
  const rank = p => p.type === 'adjacent' ? (p.status === 'comparable' ? 0 : 1) : 2;
  return pairs.map(p => ({type: p.type, status: p.status || building.status,
    first: sale(p.first), second: sale(p.second)})).sort((a, b) => rank(a) - rank(b));
}
const dateKey = row => /^\d{4}-/.test(row.date) ? row.date : '';
const newest = (a, b) => dateKey(b).localeCompare(dateKey(a)) || b.source - a.source || b.record - a.record;
const search = [], shards = new Map(), standalone = new Map(), seen = new Set();
let total = 0, included = 0, totalPairs = 0;
for (const [district, descriptor] of Object.entries(doors.districts)) {
  const list = read('door-buildings', descriptor.file, descriptor.sha256);
  assert.equal(list.length, descriptor.count);
  const entry = buyer.districts[district];
  const index = read('buyer-comparisons', entry.file, entry.sha256);
  const audit = read('buyer-comparisons', entry.auditFile, entry.auditSha256);
  const cache = new Map(), inventory = new Map();
  for (const part of ledger.districts[district].parts) {
    const data = read('market-ledger', part.file, part.sha256);
    assert.equal(data.length, part.count);
    for (const row of data) inventory.set(row[8] + '/' + row[9], row);
  }
  assert.equal(inventory.size, ledger.districts[district].count);
  for (const item of list) {
    const {id, door, height, completed, lat, lng, plateRow, count} = item;
    assert.match(id, /^door-[\da-f]{16}$/);
    assert.ok(!seen.has(id) && item.district === district && Number.isFinite(lat) && Number.isFinite(lng));
    seen.add(id);
    assert.equal(item.refs.length, count);
    const refs = new Map(audit[id].map(ref => [ref[0] + '/' + ref[1], ref]));
    const sources = {};
    // The buyer history may contain additional unlinked records. Never fold them into the tower.
    const rows = item.refs.map(pair => {
      const key = pair.join('/');
      const ref = refs.get(key), row = inventory.get(key);
      assert.ok(row && ref?.length >= 9 && ref[2] in buyer.auditReasons, id + ' ' + key);
      refs.delete(key);
      return transaction(item, row, ref, sources);
    }).sort(newest);
    const pairs = comparisonPairs(index, cache, item);
    const building = {id, district, door, height, completed, lat, lng,
      asOf: doors.asOf, plateRow, plateUrl: doors.plateSource.url, rows, sources, pairs};
    search.push({id, door, height, completed, count});
    if (examples.has(id)) standalone.set(id, building);
    else {
      const shard = id.slice(5, 7);
      if (!shards.has(shard)) shards.set(shard, {});
      shards.get(shard)[id] = {...building, rows: packRows(rows)};
    }
    total += rows.length;
    included += rows.filter(r => r.unit !== null).length;
    totalPairs += pairs.length;
  }
}
assert.equal(search.length, doors.summary.markers);
assert.equal(total, doors.summary.rows);
assert.equal(standalone.size, examples.size);
fs.mkdirSync(out, {recursive: true});
function save(name, value) {
  fs.writeFileSync(path.join(out, name + '.json'), JSON.stringify(value) + '\n');
}
for (const [name, data] of [...standalone, ...shards]) save(name, data);
save('search', search);
console.log({asOf: doors.asOf, doors: search.length, transactions: total, priced: included,
  pairs: totalPairs, demos: standalone.size, shards: shards.size});
