import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';

// Read both indexes separately so a moved reference or a stale market release
// cannot silently show another apartment's price on a door marker.
export function checkDoorBuildings(root) {
  const map = resolve(root, 'tainan-map');
  const bytes = name => readFileSync(resolve(map, name));
  const json = name => JSON.parse(bytes(name));
  const sha = data => createHash('sha256').update(data).digest('hex');
  const index = json('door-buildings/manifest.json');
  const market = json('market-ledger/manifest.json');
  assert.equal(index.schema, 1);
  assert.equal(index.marketManifestSha256, sha(bytes('market-ledger/manifest.json')));
  assert.equal(index.catalogManifestSha256, sha(bytes('data-manifest.json').toString('utf8').replaceAll('\r\n','\n')));
  assert.equal(index.boundarySha256, sha(bytes('district-boundaries.js')));
  assert.equal(index.officialARows, market.count);
  assert.equal(index.asOf, market.latestBatch);
  assert.equal(Object.values(index.reasons).reduce((a,b) => a+b, 0), index.cohortRows);
  const sums = {markers:0, rows:0, observedDoorFloors:0, pricedDoorFloors:0,
    priceRows:0, adjacentPairs:0, doorsWithPairs:0, doorsWithMultipleFloors:0};
  const refKeys = new Set(), ids = new Set(), coords = new Set();
  const js = {};
  runInNewContext(bytes('floor-sales.js').toString(), js);
  runInNewContext(bytes('address-floors.js').toString(), js);
  for (const [district, entry] of Object.entries(index.districts)) {
    const block = bytes('door-buildings/'+entry.file);
    assert.equal(sha(block), entry.sha256, entry.file);
    const markers = JSON.parse(block);
    assert.equal(markers.length, entry.count);
    const sourceRows = new Map();
    for (const part of market.districts[district].parts) {
      for (const row of json('market-ledger/'+part.file)) {
        if(row[16] && market.labels.floorPrice[row[16][2]]==='採計住宅單價') {
          assert(['房地(土地+建物)','房地(土地+建物)+車位'].includes(row[15]), district+' 非房地標的不應採計樓層價格');
        }
        sourceRows.set(row[8]+':'+row[9],row);
      }
    }
    let districtRows = 0;
    for (const item of markers) {
      assert.equal(item.district, district);
      assert.ok(item.door.startsWith(district) && item.id === 'door-'+sha(Buffer.from(item.door)).slice(0,16));
      assert.ok(!ids.has(item.id)); ids.add(item.id);
      const point = item.lat+','+item.lng;
      assert.ok(!coords.has(point) && item.lng>120 && item.lng<121 && item.lat>22 && item.lat<24);
      coords.add(point);
      assert.equal(item.count, item.refs.length);
      assert.equal(item.plateRows.length, item.refs.length);
      assert.ok(item.plateRows.every(n=>Number.isSafeInteger(n) && n>=2));
      assert.equal(item.plateRow, item.plateRows[0]);
      const observed = new Set(), priced = new Set();
      for (const [source, line] of item.refs) {
        const key = source+':'+line, row = sourceRows.get(key);
        assert.ok(row && !refKeys.has(key), district+' '+item.id+' '+key);
        refKeys.add(key);
        const b = js.AddressFloors.identify(row, district);
        assert.ok(b && b.height===item.height && b.completed===item.completed);
        assert.equal(market.labels.types[row[2]], item.type);
        assert.equal(row[12],0, 'Row already has a community '+key);
        observed.add(b.level);
        if (market.labels.floorPrice[row[16][2]]==='採計住宅單價' && row[5]>0) {
          priced.add(b.level); sums.priceRows++;
        }
      }
      const adjacent = [...priced].filter(n=>priced.has(n===1?-1:n-1)).length;
      assert.equal(observed.size, item.floors); assert.equal(priced.size, item.pricedFloors);
      assert.equal(adjacent, item.adjacentPairs);
      sums.markers++; sums.rows += item.count; sums.observedDoorFloors += observed.size;
      sums.pricedDoorFloors += priced.size; sums.adjacentPairs += adjacent;
      if (adjacent) sums.doorsWithPairs++;
      if (observed.size>1) sums.doorsWithMultipleFloors++;
      districtRows += item.count;
    }
    assert.equal(districtRows, entry.rows);
  }
  assert.deepEqual(sums,index.summary);
  const cohortBytes = bytes('door-buildings/'+index.cohortManifestFile);
  assert.equal(sha(cohortBytes),index.cohortManifestSha256);
  const cohort = JSON.parse(cohortBytes);
  assert.deepEqual(cohort.sources,market.sources);
  const totals = {cohortRows:0,namedCommunityRows:0,doorMapRows:0,unresolvedRows:0};
  for(const [district,area] of Object.entries(cohort.districts)) {
    const named = new Set();
    for (const part of market.districts[district].parts)
      for (const r of json('market-ledger/'+part.file)) if (r[12]) named.add(r[8]+':'+r[9]);
    const counts = {cohortRows:0,namedCommunityRows:0,doorMapRows:0,unresolvedRows:0};
    for(const part of area.parts) {
      const raw = bytes('market-ledger/'+part.file);
      assert.equal(sha(raw),part.sha256);
      for(const r of JSON.parse(raw)) {
        if(r[12] || !js.AddressFloors.identify(r,district)) continue;
        counts.cohortRows++;
        const k=r[8]+':'+r[9];
        if(named.has(k)) counts.namedCommunityRows++;
        else if(refKeys.has(k)) counts.doorMapRows++;
        else counts.unresolvedRows++;
      }
    }
    if(counts.cohortRows) {
      const reported=index.districtReconciliation[district];
      for(const k of Object.keys(counts)) assert.equal(counts[k],reported[k]||0,district+' '+k);
    }
    for(const k of Object.keys(counts)) totals[k]+=counts[k];
  }
  assert.deepEqual(totals,index.reconciliation);
  assert.equal(totals.doorMapRows,sums.rows);
  console.log('Verified door markers:', sums.markers, 'source rows:', sums.rows);
}
