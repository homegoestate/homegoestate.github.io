import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';

// Join the published examples to the complete, independently checked door inventory.
export function checkDistrictExamples(root) {
  const map = resolve(root, 'tainan-map');
  const read = file => JSON.parse(readFileSync(resolve(map, file), 'utf8'));
  const buyer = file => read('buyer-comparisons/' + file);
  const guide = read('buyer-examples.json');
  const inventory = buyer('manifest.json');
  const market = read('market-ledger/manifest.json');
  assert.equal(guide.asOf, inventory.asOf);
  assert.equal(guide.sourceCount, inventory.sources.length);
  assert.equal(guide.marketRows, market.count);
  assert.deepEqual(guide.districts.map(d => d.district).sort(), Object.keys(inventory.districts).sort());
  assert.equal(guide.districts.length, 37);
  const sum = {};
  for (const d of guide.districts) {
    const meta = inventory.districts[d.district];
    const area = buyer(meta.file);
    const audit = buyer(meta.auditFile);
    const parts = new Map();
    const pairs = door => {
      if (!door.detailFile) return [];
      if (!parts.has(door.detailFile)) parts.set(door.detailFile, buyer(door.detailFile));
      return parts.get(door.detailFile);
    };
    const groups = {strong:0, weak:0, strongDoors:0, weakDoors:0, repeatPairs:0, unitPairs:0};
    let doors = 0, rows = 0, eligible = 0, unavailable = 0;
    for (const [id, door] of Object.entries(area.buildings)) {
      doors++; rows += door.rows; eligible += door.eligible;
      if (door.status === 'unavailable') unavailable++;
      if (!door.detailFile) continue;
      const present = new Set();
      for (const pair of pairs(door)[id].pairs) {
        if (pair.type !== 'adjacent') { groups[pair.type + 'Pairs']++; continue; }
        const level = pair.quality === 'comparable' ? 'strong' : 'weak';
        groups[level]++; present.add(level);
      }
      for (const level of present) groups[level + 'Doors']++;
    }
    const c = d.counts;
    const wanted = {...groups, doors, rows, eligible, unavailableDoors:unavailable,
      otherPairs:groups.repeatPairs + groups.unitPairs, marketRows:market.districts[d.district].count};
    for (const [key, expected] of Object.entries(wanted)) assert.equal(c[key], expected, d.district + key);
    assert.equal(c.marketRows, c.rows + c.unassignedRows + c.otherUseRows, d.district);
    for (const [key, value] of Object.entries(c)) sum[key] = (sum[key] || 0) + value;
    for (const tier of ['strong','weak','insufficient']) {
      const ex = d[tier];
      if (tier !== 'insufficient') assert.equal(Boolean(ex), c[tier] > 0, d.district + tier);
      if (!ex) { assert(d.absent[tier]?.length, d.district); continue; }
      const door = area.buildings[ex.doorId];
      assert.equal(ex.address, door.door);
      const param = new URL(ex.url, 'https://homegoestate.github.io/tainan-map/').searchParams;
      assert.deepEqual([param.get('view'),param.get('district'),param.get('door')], ['doors',d.district,ex.doorId]);
      if (tier === 'insufficient') {
        assert.equal(door.pairCount, 0);
        assert.equal(ex.rows, door.rows); assert.equal(ex.reason, door.reason);
        assert(!param.has('a') && !param.has('b'));
        const ref = audit[ex.doorId].find(row => row[1] === ex.source.record &&
          inventory.sources[row[0]].label === ex.source.label && row[7] === ex.serial);
        assert(ref, ex.address); continue;
      }
      const pair = pairs(door)[ex.doorId].pairs.find(p => p.first.serial === param.get('a') && p.second.serial === param.get('b'));
      assert.equal(pair?.type, 'adjacent', ex.address);
      assert.equal(pair.quality, tier === 'strong' ? 'comparable' : 'reference');
      assert.equal(pair.daysApart, ex.daysApart); assert.deepEqual(ex.criteria,pair.criteria);
      assert.deepEqual(ex.limits,pair.limits);
      if (tier === 'weak') assert(ex.weakReasons.length > 0);
      for (const key of ['first','second']) {
        const summary = ex[key], original = pair[key];
        for (const field of ['serial','date','floor','unitSuffix','grossTwd','parkingTwd','netTwd','unitTwdPerM2','parkingCount','netM2','layout']) {
          assert.equal(summary[field], original[field], ex.address + '/' + field);
        }
        assert.equal(summary.source.record, original.source.record);
        assert.equal(summary.source.label, inventory.sources[original.source.index].label);
        assert.equal(new URL(summary.source.url).hostname, 'plvr.land.moi.gov.tw');
        assert(Math.abs(summary.unitWan - original.unitTwdPerM2 / 3025) < 1e-7);
      }
      assert.equal(ex.second.floor - ex.first.floor, 1);
      assert(Math.abs(ex.deltaUnitWan - (ex.second.unitTwdPerM2 - ex.first.unitTwdPerM2) / 3025) < 1e-7);
    }
  }
  assert.deepEqual(sum, guide.totals);
  assert.equal(sum.marketRows + guide.unknownDistrictRows, market.count);
  return {districts:guide.districts.length, adjacent:sum.strong, reference:sum.weak, doors:sum.doors};
}
