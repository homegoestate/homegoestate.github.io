// node scripts/build-community-comparison-input.cjs <public-map-dir> <intermediate.json>
// Joins each visible registry entry to its already matched transactions, then to
// the dated sale ledger by CSV record. No spatial or fuzzy name matching.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const [mapFolder, output] = process.argv.slice(2);
if (!mapFolder || !output) throw Error('Supply public map folder and output JSON filename.');
const base = path.resolve(mapFolder);
require(path.join(base, 'floor-sales.js'));
const floorSales = globalThis.FloorSales;
function read(file, hash) {
  const bytes = fs.readFileSync(path.join(base, file));
  if (hash && createHash('sha256').update(bytes).digest('hex') !== hash) throw Error('Checksum mismatch: ' + file);
  return JSON.parse(bytes);
}
const manifest = read('data-manifest.json');
const ledger = read('market-ledger/manifest.json');
const catalog = read(manifest.summary.json, manifest.summary.sha256);
// Mirror the public registry filter and stop if the UI mask changes.
const catalogMask = fs.readFileSync(path.join(base, 'app.js'), 'utf8').match(/const HIDDEN_DUPLICATES\s*=\s*new Set\((\[[^\]]*\])\)/);
if (!catalogMask) throw Error('Review the public registry visibility filter.');
const hidden = new Set(JSON.parse(catalogMask[1].replaceAll("'", '"')));
const sourceIndices = new Map(ledger.sources.map((s, i) => [s.file, i]));
const communities = {};
const hiddenCommunities = {};
const owners = new Map();
const summary = {
  catalog: catalog.communities.length, hidden: 0, hiddenRows: 0,
  visible: 0, legacyUnverified: catalog.legacyCommunities.length, totalRows: 0, locatedRows: 0,
  unresolvedRows: 0, uniqueDoors: 0, sharedDoors: 0, namedDoorMemberships: 0, noDoor: 0, noTransactions: 0,
  catalogBuildingCounts: {single: 0, multiple: 0, unreported: 0}
};
const reasonLabels = {
  missingDoor: '門牌或戶別未能唯一核對（含同筆多戶）',
  multipleBuildings: '同筆交易含多棟或建物筆數待核',
  missingSource: '未在本次內政部建物買賣 A 檔對到同筆原列'
};
function sections(s) {
  return String(s ?? '').normalize('NFKC').replace(/([路街道])([一二三四五六七八九十]+)段/g, (all, road, n) => {
    const value = floorSales.floorInfo(n + '層').number;
    return value ? road + value + '段' : all;
  });
}
function usableDoors(options, district) {
  // A repeated district prefix sometimes appears alongside its correctly
  // written alias. A floor typed into the house number or a streetless lane
  // cannot be repaired from a list of exact addresses alone.
  const result = options.map(s => s.startsWith(district + district) ? s.slice(district.length) : s);
  return [...new Set(result.filter(s => s.startsWith(district) &&
    !/^[區\d]|[A-Za-z]/.test(s.slice(district.length))))];
}
function rawDoor(text, district, candidates) {
  let value = sections(text).replace(/^(?:臺|台)南[市縣]/, '');
  if (value.startsWith(district)) value = value.slice(district.length);
  // Keep the house suffix before the floor. Drop only one unambiguous floor/unit.
  if (/[、,;~～至到()（）?\s/]/.test(value) || (value.match(/號/g) || []).length !== 1) return '';
  const parts = value.match(/^([^號]+?)(\d+(?:之\d+|-\d+)?號(?:之\d+)?)(?:(?:地下)?[零〇一二兩三四五六七八九十百千\d]+[樓層Ff](?:[之-][零〇一二兩三四五六七八九十百千\d]+)?)?$/u);
  if (!parts) return '';
  let [, street, house] = parts;
  if (house.includes('-')) {
    const m = house.match(/^(\d+)-(\d+)號$/);
    if (!m || Number(m[1]) <= Number(m[2])) return '';
    house = m[1] + '之' + m[2] + '號';
  }
  const source = street + house;
  const hits = candidates.filter(door => {
    if (!door.startsWith(district)) return false;
    const target = sections(door.slice(district.length));
    if (source === target) return true;
    if (!source.endsWith(target)) return false;
    return /^(?:[^路街段巷弄號區]{1,8}[里村](?:\d+鄰)?|\d+鄰)$/.test(source.slice(0, source.length - target.length));
  });
  return hits.length === 1 ? hits[0] : '';
}
function sourceRef(tx, byRecord) {
  const refs = new Map();
  for (const pointer of tx.sourceRows || [tx.sourceRow]) {
    const match = String(pointer).match(/(?:^|[/\\])([^/\\]+\.csv):(\d+)$/);
    if (!match) continue;
    // A current ten-day file becomes a history file after the following release.
    const file = match[1];
    const source = sourceIndices.get(file) ?? sourceIndices.get(file.replace('moi-current-', 'moi-history-'));
    const key = source + ':' + match[2], raw = byRecord.get(key);
    if (raw && raw[12] === 1 && raw[1].trim() === tx.address.trim() &&
        Math.abs(raw[4] - tx.priceWan * 10000) < 1 &&
        (raw[0] === tx.date || (raw[0].startsWith('?') && !tx.date))) {
      refs.set(key, [source, Number(match[2])]);
    }
  }
  return refs.size === 1 ? [...refs.values()][0] : null;
}
for (const [district, shard] of Object.entries(manifest.districts)) {
  const rowsByCommunity = read(shard.json, shard.sha256);
  const byRecord = new Map();
  for (const part of ledger.districts[district]?.parts || []) {
    for (const row of read('market-ledger/' + part.file, part.sha256)) byRecord.set(row[8] + ':' + row[9], row);
  }
  for (const item of catalog.communities.filter(c => c.district === district)) {
    const rows = rowsByCommunity[item.id];
    if (!Array.isArray(rows)) throw Error('Missing community transactions: ' + item.id);
    if (hidden.has(item.id)) {
      summary.hidden++;
      summary.hiddenRows += rows.length;
      hiddenCommunities[item.id] = {district, name: item.name, address: item.address,
        totalRows: rows.length, reason: '市府來源標為重複或作廢，未列入公開名冊'};
      continue;
    }
    const candidates = floorSales.doorOptions(item);
    const doors = usableDoors(candidates, district);
    const declared = usableDoors([...(item.primaryExactAddresses || []), ...(item.exactAddresses || [])], district);
    const entry = {
      district, name: item.name.replace(/^%+|%+$/g, '').trim(),
      registryBuildingCount: Number(item.buildingCount) > 0 ? Number(item.buildingCount) : null,
      doors: doors.map(door => ({door, refs: [], conflict: false})),
      totalRows: rows.length, unresolvedRows: 0, reasons: {}
    };
    if (!doors.length) entry.addressNote = candidates.length ? '名冊樓層與門牌混寫，無法定位單一門牌' :
      (item.addressNotes || []).join('、') || '名冊缺少可核對的完整單一門牌';
    const byDoor = new Map(entry.doors.map(d => [d.door, d]));
    for (const door of doors) {
      if (!door.startsWith(district) || !/號(?:之\d+)?$/.test(door)) throw Error('Review registry door: ' + door);
      if (!owners.has(door)) owners.set(door, []);
      owners.get(door).push(byDoor.get(door));
    }
    const model = floorSales.groupRows(rows, item, {asOf: manifest.asOf});
    for (const record of model.records) {
      const tx = record.row, proof = tx.doorMatch || tx.parcelMatch;
      // Supplemental doors retain the existing permit/parcel checks for this row.
      const candidates = proof
        ? (['verified-door', 'parcel'].includes(record.address.source) ? [record.address.label] : declared)
        : declared;
      const door = rawDoor(tx.address, district, candidates);
      const unit = tx.unitIdentity && rawDoor(tx.unitIdentity, district, candidates);
      const ref = sourceRef(tx, byRecord);
      let reason;
      if (!door || (tx.unitIdentity && unit !== door)) reason = 'missingDoor';
      else if (tx.singleBuilding !== true) reason = 'multipleBuildings';
      else if (!ref) reason = 'missingSource';
      if (reason) {
        entry.unresolvedRows++;
        entry.reasons[reason] = (entry.reasons[reason] || 0) + 1;
      } else {
        byDoor.get(door).refs.push(ref);
      }
    }
    communities[item.id] = entry;
    summary.visible++;
    summary.catalogBuildingCounts[entry.registryBuildingCount > 1 ? 'multiple' : entry.registryBuildingCount === 1 ? 'single' : 'unreported']++;
    summary.totalRows += rows.length;
    summary.unresolvedRows += entry.unresolvedRows;
    summary.namedDoorMemberships += doors.length;
    if (!doors.length) summary.noDoor++;
    if (!rows.length) summary.noTransactions++;
  }
}
for (const members of owners.values()) {
  if (members.length > 1) {
    summary.sharedDoors++;
    members.forEach(member => {member.conflict = true;});
  }
}
summary.uniqueDoors = owners.size;
summary.locatedRows = summary.totalRows - summary.unresolvedRows;
if (summary.totalRows + summary.hiddenRows !== manifest.transactionCount ||
    summary.visible + summary.hidden !== manifest.catalogCount || summary.hidden !== hidden.size)
  throw Error('Registry totals differ from the checked manifest.');
fs.writeFileSync(output, JSON.stringify({schema: 1, catalogVersion: manifest.version, marketAsOf: ledger.latestBatch,
  reasonLabels, summary, communities, hiddenCommunities}));
console.log(JSON.stringify(summary));
