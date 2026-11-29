/* Stream the exact cohort recognized by the production address/floor parser.
 * A frozen manifest may refer to content-addressed shards in the active map.
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const [mapDir, manifestPath] = process.argv.slice(2);
const map = path.resolve(mapDir);
require(path.join(map, 'floor-sales.js'));
require(path.join(map, 'address-floors.js'));
const manifest = JSON.parse(fs.readFileSync(manifestPath));
const active = JSON.parse(fs.readFileSync(path.join(map, 'market-ledger/manifest.json')));
if (JSON.stringify(active.sources) !== JSON.stringify(manifest.sources)) {
  throw new Error('Current and cohort market sources differ; reconcile IDs before continuing');
}
function rows(part) {
  const bytes = fs.readFileSync(path.join(map, 'market-ledger', part.file));
  if (crypto.createHash('sha256').update(bytes).digest('hex') !== part.sha256) {
    throw new Error('Market shard hash mismatch: ' + part.file);
  }
  const result = JSON.parse(bytes);
  if (result.length !== part.count) throw new Error('Market shard length mismatch');
  return result;
}
for (const [district, districtData] of Object.entries(manifest.districts)) {
  const owned = new Set();
  for (const part of active.districts[district].parts) {
    for (const row of rows(part)) if (row[12]) owned.add(row[8]+':'+row[9]);
  }
  for (const part of districtData.parts) {
    for (const row of rows(part)) {
      if (row[12]) continue;
      const building = AddressFloors.identify(row, district);
      if (!building) continue;
      const claimed = owned.has(row[8]+':'+row[9]);
      const use = manifest.labels.types[row[2]];
      const priceRule = manifest.labels.floorPrice[row[16][2]];
      const item = [district, row[8], row[9], row[1], row[3], row[0], row[16][0],
        building.level, building.height, building.completed, use, claimed, priceRule, row[5], building.door];
      process.stdout.write(JSON.stringify(item)+'\n');
    }
  }
}
