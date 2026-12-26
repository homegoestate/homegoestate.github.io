// Run from the site root with node scripts/tower-community-verify.mjs.
// Read-only. The reference uses the atlas's full catalog and scripts in a
// separate realm. The candidate gets its shipped metadata and original rows.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync, readdirSync} from 'node:fs';
import {createContext, runInContext} from 'node:vm';
import {gunzipSync} from 'node:zlib';
import '../tainan-map/floor-sales.js';
import '../tainan-map/floor-gaps.js';
import {groupCommunity, selectGroup} from '../tainan-map/tower/community.js';
import {colors, blank} from '../tainan-map/tower/model.js';

const base = new URL('../tainan-map/', import.meta.url);
const dir = new URL('tower/communities/', base);
const read = name => readFileSync(new URL(name, base));
const output = name => JSON.parse(readFileSync(new URL(name + '.json', dir)));
function decode(file) {
  const bytes = read(file.json), gz = read(file.gzip);
  for (const [name, buffer, hash] of [[file.json, bytes, file.sha256], [file.gzip, gz, file.gzipSha256]]) {
    assert.equal(createHash('sha256').update(buffer).digest('hex'), hash, name);
  }
  assert.ok(gunzipSync(gz).equals(bytes), file.gzip);
  return JSON.parse(bytes);
}
const manifest = JSON.parse(read('data-manifest.json'));
const catalog = decode(manifest.summary);
const {meta, communities} = catalog;
const bounds = meta.periods.all;
assert.equal(meta.asOf, manifest.asOf);
assert.equal(communities.length, manifest.catalogCount);
const byId = new Map(communities.map(c => [c.id, c]));
assert.equal(byId.size, communities.length);
const rawNames = new Map(communities.map(c => [c.id, c.name]));

// Stop the original code at the first rendering step, after its own hidden
// IDs, position fallback, location checks and StudioSales grouping have run.
const window = {PILOT_DATA:catalog};
const vm = createContext({window});
const source = name => read(name).toString('utf8');
const execute = (name, text = source(name)) => runInContext(text, vm, {filename:name});
for (const name of ['estimated-positions.js','floor-sales.js','floor-gaps.js']) execute(name);
const app = source('app.js');
const start = app.indexOf('const HIDDEN_DUPLICATES'), end = app.indexOf('function positionLabel');
assert.ok(start > 0 && end > start, 'Recheck app.js catalog setup');
execute('app.js', app.slice(start,end) + 'window.visible = new Set(communities); window.located = located;');
const studio = source('studio-sales.js'), beforeRendering = 'const doors = [...byDoor.keys()];';
assert.equal(studio.split(beforeRendering).length, 2, 'Recheck StudioSales.mount');
execute('studio-sales.js', studio.replace(beforeRendering, 'return {all:data.records, byDoor};'));

const entry = output('entry'), sources = output('sources'), search = output('search');
const searchByCode = new Map(search.map(row => [row[0],row]));
const official = new Map(meta.sources.map(s => [s.file,s.url]));
const codes = new Set();
const summary = {asOf:meta.asOf, catalog:0,total:0,hidden:0,height:0,location:0,noSales:0,
  unlocated:0,active:0,assigned:0,unplaced:0,excluded:0,estimated:0};
const excludedRows = {hidden:0,height:0,location:0,noSales:0,unlocated:0};
const checked = {rows:0,candidateRows:0,missingDate:0,outsidePeriod:0,doors:0,doorsWithSales:0,multiDoor:0,
  priced:0,neutral:0,unplacedEligible:0,aboveRegistry:0,basements:0,
  coloredFloors:0,neutralFloors:0};

function checkMetadata(c, code, count, doors) {
  assert.ok(Number.isSafeInteger(code) && code > 0 && !codes.has(code), c.id);
  codes.add(code);
  const item = output(code);
  for (const [key, expected] of Object.entries({id:c.id, name:rawNames.get(c.id), district:c.district,
    code, count, asOf:meta.asOf, floors:+c.floors, buildingCount:c.buildingCount,
    lon:+c.lon, lat:+c.lat, tier:c.positionEstimated || ''})) {
    assert.equal(item[key],expected,c.id+' '+key);
  }
  const row = searchByCode.get(code);
  assert.ok(row, c.id+' not searchable');
  const label = row[1];
  assert.ok(label && c.name.startsWith(label) &&
    /^(?:管理委員會|公寓大廈|管理委員|管委會|管理組織|管理負責人|\s)*$/u.test(c.name.slice(label.length)),c.id+' name');
  assert.doesNotMatch(label,/(?:管理委員會|公寓大廈|管理委員|管委會|管理組織|管理負責人)$/u,c.id+' untrimmed label');
  assert.deepEqual(row,[code,label,c.district,+c.floors,count,[...doors.keys()],item.name],c.id+' search');
  return item;
}

// Compare the actual door/use switch and color scale against StudioSales'
// date-sorted records, including older priced trades below newer exclusions.
function checkView(item, result, address, records) {
  checked.doors++;
  if (records.length) checked.doorsWithSales++;
  const uses = new Set(records.map(r => r.row.propertyUse));
  if (!uses.size) uses.add('residential');
  for (const type of uses) {
    const b = selectGroup(item,result,sources,address,type);
    const expected = records.filter(r => r.row.propertyUse === type);
    assert.equal(b.address,address,item.id);
    assert.equal(b.use,type,item.id);
    assert.deepEqual(b.rows.map(r => r.serial),Array.from(expected,r => r.row.transactionId),item.id+' switch');
    const latest = new Map();
    for (const r of expected) {
      const n = r.floor.number;
      assert.ok(n <= b.height, item.id+' hidden floor '+n);
      if (r.comparable && n > 0 && !latest.has(n)) latest.set(n,r.row.unitWan);
    }
    const scale = colors(b);
    assert.deepEqual(scale.latest,latest,item.id+' latest prices');
    for (let n=1; n<=b.height; n++) {
      assert.equal(scale.color(n) === blank,!latest.has(n),item.id+' color '+n);
      checked[latest.has(n)?'coloredFloors':'neutralFloors']++;
    }
  }
}

function verify(c, rows) {
  const id = c.id;
  summary.catalog++;
  summary.total += rows.length;
  assert.equal(rows.filter(r => r.date && r.date>=bounds.start && r.date<=bounds.end).length,
    c.allUseHistoricalCount, id+' period count');
  // Pass the union of uses. In the atlas the default category only shows housing.
  const {all,byDoor} = window.StudioSales.mount(null,c,{rows,bounds,asOf:meta.asOf,
    parcelResurveySources:meta.parcelResurveySources});
  const placed = new Map();
  for (const [address,records] of byDoor) for (const rec of records) placed.set(rec,address);
  const reason = !window.visible.has(c) ? 'hidden' :
    !(Number.isInteger(+c.floors) && +c.floors>0 && +c.floors<=150) ? 'height' :
    !window.located(c) ? 'location' : !rows.length ? 'noSales' : !placed.size ? 'unlocated' : 'active';
  summary[reason]++;
  const active = reason === 'active';
  assert.equal(Object.hasOwn(entry,id),active,id+' coverage '+reason);
  // Excluded communities have no candidate metadata. Exercise the mapping
  // against their catalog originals as well, and count them separately.
  const item = active ? checkMetadata(c,entry[id],rows.length,byDoor) : {...c,asOf:meta.asOf};
  const result = groupCommunity(item,structuredClone(rows));
  assert.deepEqual(result.doors.map(d => d.address),[...byDoor.keys()],id+' door labels');
  if (active) {
    checked.candidateRows += rows.length;
    if (c.positionEstimated) summary.estimated++;
    if (result.doors.filter(d => d.rows.length).length>1) checked.multiDoor++;
  } else {
    summary.excluded += rows.length;
    excludedRows[reason] += rows.length;
  }
  const seen = new Set();
  function compare(sale,address) {
    const i = sale.sourceIndex, tag = id+'['+i+']';
    assert.ok(Number.isInteger(i) && i>=0 && i<rows.length && !seen.has(i),tag);
    seen.add(i);
    const ref = all[i], row = rows[i];
    assert.equal(ref.row,row,tag);
    assert.equal(address,placed.get(ref),tag+' studio door');
    const unit = placed.has(ref) && ref.comparable ? row.unitWan : null;
    const gross = row.priceWan == null ? null : Math.round(row.priceWan*10000);
    for (const [key,expected] of Object.entries({date:row.date, level:ref.floor.number??null,
      rawFloor:row.floor, gross, priceWan:row.priceWan, unit, eligible:row.eligible,
      serial:row.transactionId, type:row.propertyUse})) {
      assert.equal(sale[key],expected,tag+' '+key);
    }
    if (!row.eligible && row.exclusionReason) assert.ok(sale.reason.includes(row.exclusionReason),tag+' exclusion');
    if (unit===null) assert.ok(sale.reason.trim(),tag+' missing reason');
    if (!placed.has(ref)) assert.match(sale.reason,/門牌|棟別|樓層/u,tag+' missing location warning');
    if (!row.date) checked.missingDate++;
    else if (!ref.current) checked.outsidePeriod++;
    checked.rows++;
    if (!active) return;
    assert.equal(sale.source+':'+sale.record,row.sourceRow.split(/[\\/]/).pop(),tag+' provenance');
    assert.ok(official.has(sale.source) && sources[sale.source]?.url,tag+' missing source');
    assert.equal(sources[sale.source]?.url,official.get(sale.source),tag+' source URL');
    if (!placed.has(ref)) {
      summary.unplaced++;
      if (row.eligible) checked.unplacedEligible++;
      return;
    }
    summary.assigned++;
    if (sale.level<0) checked.basements++;
    if (sale.level>item.floors) checked.aboveRegistry++;
    checked[unit===null?'neutral':'priced']++;
  }
  for (const door of result.doors) {
    for (const sale of door.rows) compare(sale,door.address);
    if (active) checkView(item,result,door.address,byDoor.get(door.address));
  }
  for (const sale of result.unplaced) compare(sale,undefined);
  assert.equal(colors({rows:result.unplaced}).latest.size,0,id+' unplaced color');
  assert.equal(seen.size,rows.length,id+' missing records');
}

for (const [district,file] of Object.entries(manifest.districts)) {
  const data = decode(file);
  for (const [id,rows] of Object.entries(data)) {
    const c = byId.get(id);
    assert.ok(c && c.district===district && Array.isArray(rows),district+' '+id);
    byId.delete(id);
    verify(c,rows);
  }
}
assert.equal(byId.size,0,'Missing district records');
assert.equal(checked.rows,manifest.transactionCount);
assert.equal(summary.catalog,manifest.catalogCount);
assert.equal(summary.total,summary.assigned+summary.unplaced+summary.excluded);
assert.equal(checked.candidateRows,summary.assigned+summary.unplaced);
assert.equal(Object.keys(entry).length,summary.active);
assert.equal(search.length,summary.active);
assert.equal(searchByCode.size,summary.active);
assert.deepEqual(new Set(readdirSync(dir).filter(n => /^\d+\.json$/.test(n))),
  new Set(Array.from(codes,n => n+'.json')),'Extra or missing metadata files');
assert.deepEqual(output('stats'),summary);
console.log(JSON.stringify({summary,excludedRows,checked,mismatches:0},null,2));
