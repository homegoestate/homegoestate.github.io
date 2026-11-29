import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';

// Independently join every published pair back to the released ledger. Keep
// this check runnable in CI without redistributing the raw government CSVs.
export function checkBuyerComparisons(root) {
  const map = resolve(root, 'tainan-map');
  const directory = resolve(map, 'buyer-comparisons');
  function read(folder, file, digest) {
    const bytes = readFileSync(resolve(folder, file));
    if (digest) assert.equal(createHash('sha256').update(bytes).digest('hex'), digest, file);
    return JSON.parse(bytes);
  }
  const marketRoot = resolve(map, 'market-ledger');
  const market = read(marketRoot, 'manifest.json');
  const index = read(directory, 'manifest.json');
  const catalog = read(map, 'data-manifest.json');
  const doorsRoot = resolve(map, 'door-buildings');
  const doors = read(doorsRoot, 'manifest.json');
  assert.equal(index.asOf, market.latestBatch);
  assert.equal(index.marketManifestSha256,doors.marketManifestSha256);
  assert.deepEqual(index.sources,market.sources);
  const auditedRefs = new Set();
  const ledgerRefs = new Set();
  const markerIds = new Set(), reviewedMarkers = new Set(), communities = new Set();
  const totals = {districts:0, doors:0, pairs:0, comparable:0, reference:0, unavailable:0};
  for (const entry of Object.values(doors.districts)) {
    for (const door of read(doorsRoot, entry.file, entry.sha256)) markerIds.add(door.id);
  }
  const example = new Map();
  const norm = text => text.normalize('NFKC').replaceAll('臺','台').replace(/\s/g,'');
  for (const [district, shard] of Object.entries(index.districts)) {
    const area = read(directory, shard.file, shard.sha256);
    assert.equal(createHash('sha256').update(readFileSync(resolve(directory,shard.csv))).digest('hex'),shard.csvSha256);
    const audit = read(directory, shard.auditFile, shard.auditSha256);
    const ledger = new Map();
    for (const part of market.districts[district]?.parts || []) {
      for (const row of read(marketRoot, part.file, part.sha256)) {
        ledger.set(row[8]+':'+row[9], row);
        ledgerRefs.add(row[8]+':'+row[9]);
      }
    }
    for (const [cid, ids] of Object.entries(area.communities)) {
      assert(!communities.has(cid), cid);
      communities.add(cid);
      for (const id of ids) assert(area.buildings[id]?.communityIds.includes(cid), cid+' '+id);
    }
    const parts = new Map();
    for (const [id, b] of Object.entries(area.buildings)) {
      assert(['comparable','reference','unavailable'].includes(b.status), id);
      if (markerIds.has(id)) reviewedMarkers.add(id);
      totals.doors++; totals[b.status]++;
      if(b.origin==='ledger') {
        assert(!/[□■◆◇�\uE000-\uF8FF]/u.test(b.door),id);
        assert.notEqual(b.status,'comparable',id);
      }
      assert(Number.isInteger(b.rows) && b.rows >= b.eligible && b.eligible >= 0, id);
      const refs = audit[id] || [];
      assert.equal(refs.length,b.rows,id);
      assert.equal(b.historyCount,b.rows,id);
      const reasons = {};
      let eligible = 0;
      for (const [src,line,reason] of refs) {
        const key = src+':'+line;
        assert(ledger.has(key) && !auditedRefs.has(key),key);
        auditedRefs.add(key);
        assert(index.auditReasons[reason] !== undefined, key);
        if (!reason) eligible++;
        else {
          const label=index.auditReasons[reason];
          reasons[label]=(reasons[label] || 0)+1;
        }
      }
      assert.equal(b.eligible,eligible,id);
      assert.deepEqual(reasons,b.exclusions,id);
      if (!b.detailFile) {
        assert.equal(b.pairCount,0,id);
        assert.notEqual(b.status,'comparable',id);
        continue;
      }
      if (!parts.has(b.detailFile)) {
        const sha = area.detailHashes[b.detailFile];
        assert.match(sha,/^[a-f0-9]{64}$/);
        parts.set(b.detailFile, read(directory, b.detailFile, sha));
      }
      const record = parts.get(b.detailFile)[id];
      assert(record, id);
      const pairs = record.pairs;
      assert(pairs.length > 0 && pairs.length === b.pairCount && pairs.length===b.shownCount,id);
      const passing = new Set(refs.filter(r=>r[2]===0).map(r=>r[0]+':'+r[1]));
      const seen = new Set();
      for (const pair of pairs) {
        assert(['adjacent','repeat','unit'].includes(pair.type), id);
        const a = pair.first, z = pair.second;
        for (const sale of [a,z]) {
          const key = sale.source.index+':'+sale.source.record;
          assert(passing.has(key),id+' '+key);
          const row = ledger.get(key);
          assert(row, id+' '+key);
          assert.equal(norm(sale.address),norm(row[1]), id);
          assert.equal(sale.date,row[0]);
          assert.equal(sale.grossTwd,row[4]);
          assert.equal(sale.unitTwdPerM2,row[5]);
          assert(Math.abs(sale.areaM2-row[6])<1e-6,id);
          assert.equal(sale.parkingTwd,row[13] ?? 0);
          assert(Math.abs(sale.parkingM2-(row[14] ?? 0))<1e-6,id);
          assert.equal(sale.netTwd,sale.grossTwd-sale.parkingTwd);
          assert(Math.abs(sale.netM2-(sale.areaM2-sale.parkingM2))<0.011);
          assert(sale.netTwd>0 && sale.netM2>0 && sale.unitTwdPerM2>0);
          assert(Math.abs(sale.unitWan-sale.unitTwdPerM2/3025)<0.0051);
          assert(sale.serial && Number.isInteger(sale.floor));
        }
        assert.notEqual(a.serial,z.serial);
        const ids = [a.serial,z.serial].sort().join('/');
        assert(!seen.has(ids), id+' duplicate '+ids);
        seen.add(ids);
        if(pair.type==='adjacent') assert.equal(z.floor-a.floor,1,id);
        if(pair.type==='unit') {
          assert.equal(z.floor,a.floor,id);
          assert.notEqual(a.unitSuffix,z.unitSuffix,id);
          assert.equal(pair.quality,'reference',id);
        }
        if(pair.type==='repeat') {
          assert.equal(z.floor,a.floor,id);
          assert(z.date>a.date,id);
        }
        assert.equal(Math.abs(Date.parse(z.date)-Date.parse(a.date))/86400000,pair.daysApart,id);
        if(id==='door-b3a7b10c75452ee6') example.set(ids,[a,z]);
        totals.pairs++;
      }
    }
    totals.districts++;
  }
  assert.deepEqual(reviewedMarkers, markerIds);
  assert.equal(communities.size+Object.keys(index.hiddenCommunities).length,catalog.catalogCount);
  for(const id of Object.keys(index.hiddenCommunities)) assert(!communities.has(id));
  assert.equal(totals.pairs,index.totals.pairs);
  assert.equal(totals.doors,index.totals.buildings);
  for(const level of ['comparable','reference','unavailable']) assert.equal(totals[level],index.status[level]);
  assert.equal(auditedRefs.size,index.totals.rows);
  assert.equal(auditedRefs.size+index.rawUniverse.unresolvedResidentialRows+index.rawUniverse.otherUseOrType,market.count);
  const unassigned = read(directory,index.unassignedFile,index.unassignedSha256);
  for(const [district,area] of Object.entries(market.districts)) {
    if (index.districts[district]) continue;
    for(const part of area.parts) {
      for(const row of read(marketRoot,part.file,part.sha256)) ledgerRefs.add(row[8]+':'+row[9]);
    }
  }
  for (const refs of Object.values(unassigned)) {
    for (const [source,record] of refs) {
      const key=source+':'+record;
      assert(ledgerRefs.has(key) && !auditedRefs.has(key),key);
      auditedRefs.add(key);
    }
  }
  assert.deepEqual(auditedRefs,ledgerRefs);
  for(const [first,second,gross,net,unit] of [
    ['RPPPMLNJOHJGFAD67DA','RPVSMLNJOHJGFAD58DA',0,0,0],
    ['RPQNMLSJIIJGFAD57DA','RPUNMLOLRHJGFAD58DA',-80000,20000,269],
    ['RPROMLQJQHJGFAD28DA','RPPTMLNJOHJGFAD08DA',-150000,-150000,-2054]
  ]) {
    const [a,z]=example.get([first,second].sort().join('/')) || [];
    assert(a && z,'Missing verified Jianping example');
    assert.equal(z.grossTwd-a.grossTwd,gross);
    assert.equal(z.netTwd-a.netTwd,net);
    assert.equal(z.unitTwdPerM2-a.unitTwdPerM2,unit);
  }
  return {...totals,markers:reviewedMarkers.size,communities:communities.size};
}
