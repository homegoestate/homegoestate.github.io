'use strict';

/*
 * Convert the prepared Overpass extracts in scripts/tower-input into the small
 * around-data contract used by tainan-map/tower.
 *
 * Coordinate convention is deliberately local to each door:
 *   x = metres east of the door, z = metres south of the door.
 * Geometry is quantised to whole metres and simplified only after the local
 * projection.  The source remains the OSM extract; this file does not query
 * the network or invent a street/place name.
 */

const fs = require('node:fs');
const path = require('node:path');

const repoRoot = path.resolve(__dirname, '..');
const defaultOsmCandidates = [path.resolve(__dirname, 'tower-input')];

function parseArgs(argv) {
  const options = { check: false, osmDir: null, picks: null, outDir: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--check') {
      options.check = true;
    } else if (arg === '--osm-dir' || arg === '--picks' || arg === '--out-dir') {
      const value = argv[++i];
      if (!value) throw new Error(`${arg} 需要路徑`);
      options[{ '--osm-dir': 'osmDir', '--picks': 'picks', '--out-dir': 'outDir' }[arg]] = path.resolve(value);
    } else if (arg === '--help' || arg === '-h') {
      console.log([
        '用法：node scripts/tower-around.cjs [--check] [--osm-dir DIR] [--picks FILE] [--out-dir DIR]',
        '預設讀取網站內的 scripts/tower-input/，輸出到 tainan-map/tower/around/。',
        '--check 只讀既有輸出並驗證，不會寫檔。',
      ].join('\n'));
      process.exit(0);
    } else {
      throw new Error(`不認得的參數：${arg}`);
    }
  }
  if (!options.osmDir) options.osmDir = defaultOsmCandidates.find((dir) => fs.existsSync(dir));
  if (!options.osmDir) options.osmDir = defaultOsmCandidates[0];
  if (!options.picks) options.picks = path.join(options.osmDir, 'picks.json');
  if (!options.outDir) options.outDir = path.join(repoRoot, 'tainan-map', 'tower', 'around');
  return options;
}

function readJson(file) {
  if (file.endsWith('.gz')) return JSON.parse(require('node:zlib').gunzipSync(fs.readFileSync(file)));
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function numberFrom(value) {
  if (value === undefined || value === null) return null;
  const match = String(value).replace(',', '.').match(/-?\d+(?:\.\d+)?/);
  return match ? Number(match[0]) : null;
}

function rounded(value, digits = 0) {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
}

function parseHeight(value) {
  const n = numberFrom(value);
  if (!Number.isFinite(n) || n <= 0) return null;
  return /(?:ft|feet|foot)\b/i.test(String(value)) ? n * 0.3048 : n;
}

function parseLevels(value) {
  if (value === undefined || value === null) return null;
  const matches = String(value).match(/\d+(?:\.\d+)?/g);
  if (!matches) return null;
  const levels = Math.max(...matches.map(Number));
  return Number.isFinite(levels) && levels > 0 ? levels : null;
}

// OSM's building:levels is preferred.  The fallback is intentionally coarse:
// it gives the renderer a footprint height while the UI can state that most
// surrounding heights are estimated.
function heightFor(tags) {
  const explicit = parseHeight(tags.height);
  if (explicit !== null && explicit <= 500) return rounded(explicit, 1);
  const levels = parseLevels(tags['building:levels']);
  if (levels !== null && levels <= 200) return rounded(levels * 3, 1);
  const kind = String(tags.building || '').toLowerCase();
  const fallback = {
    garage: 3,
    garages: 3,
    carport: 3,
    roof: 3,
    shed: 3,
    outbuilding: 3,
    greenhouse: 3,
    house: 6,
    detached: 6,
    semidetached_house: 6,
    terrace: 9,
    industrial: 8,
    warehouse: 8,
    silo: 12,
  }[kind];
  return fallback || 6;
}

function pointKey(point) {
  return `${point[0]},${point[1]}`;
}

function distanceToSegment(point, a, b) {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  if (dx === 0 && dz === 0) return Math.hypot(point[0] - a[0], point[1] - a[1]);
  const t = Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dz) / (dx * dx + dz * dz)));
  return Math.hypot(point[0] - (a[0] + t * dx), point[1] - (a[1] + t * dz));
}

function simplifyPath(points, tolerance) {
  if (points.length <= 2) return points;
  const toleranceSquared = tolerance * tolerance;
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [start, end] = stack.pop();
    let best = toleranceSquared;
    let index = -1;
    for (let i = start + 1; i < end; i += 1) {
      const dx = points[i][0] - points[start][0];
      const dz = points[i][1] - points[start][1];
      const ex = points[end][0] - points[start][0];
      const ez = points[end][1] - points[start][1];
      const denominator = ex * ex + ez * ez;
      let distance;
      if (denominator === 0) distance = Math.hypot(dx, dz);
      else {
        const t = Math.max(0, Math.min(1, (dx * ex + dz * ez) / denominator));
        distance = Math.hypot(points[i][0] - (points[start][0] + t * ex), points[i][1] - (points[start][1] + t * ez));
      }
      const squared = distance * distance;
      if (squared > best) {
        best = squared;
        index = i;
      }
    }
    if (index !== -1) {
      keep[index] = 1;
      stack.push([start, index], [index, end]);
    }
  }
  return points.filter((_, index) => keep[index]);
}

function cleanPath(points, tolerance) {
  const deduped = [];
  for (const point of points) {
    if (!point || !Number.isFinite(point[0]) || !Number.isFinite(point[1])) continue;
    if (!deduped.length || pointKey(deduped[deduped.length - 1]) !== pointKey(point)) deduped.push(point);
  }
  if (deduped.length > 1 && pointKey(deduped[0]) === pointKey(deduped[deduped.length - 1])) deduped.pop();
  if (deduped.length < 2) return [];
  const simplified = simplifyPath(deduped, tolerance);
  const result = [];
  for (const point of simplified) {
    if (!result.length || pointKey(result[result.length - 1]) !== pointKey(point)) result.push(point);
  }
  if (result.length > 1 && pointKey(result[0]) === pointKey(result[result.length - 1])) result.pop();
  return result;
}

function flattenPath(points) {
  const flat = [];
  for (const [x, z] of points) flat.push(x, z);
  return flat;
}

function pathFromGeometry(geometry, project, tolerance) {
  if (!Array.isArray(geometry)) return [];
  const points = geometry.map((point) => project(point)).filter(Boolean);
  return flattenPath(cleanPath(points, tolerance));
}

function relationPaths(element, project, tolerance) {
  if (!Array.isArray(element.members)) return [];
  const members = element.members.filter((member) => member.type === 'way' && Array.isArray(member.geometry));
  const outer = members.filter((member) => member.role === 'outer');
  const chosen = outer.length ? outer : members;
  const memberPaths = chosen.map((member) => pathFromGeometry(member.geometry, project, tolerance)).filter((pathData) => pathData.length >= 4);
  return stitchPaths(memberPaths).filter((pathData) => pathData.length >= 6);
}

// Multipolygon relations can split one outer ring over several two-point
// member ways.  Join exact projected endpoints so those OSM areas are not
// silently discarded.  Unconnected members remain independent paths.
function stitchPaths(paths) {
  const pending = paths.map((pathData) => pathData.map((_, index) => index % 2 === 0
    ? [pathData[index], pathData[index + 1]]
    : null).filter(Boolean));
  const result = [];
  while (pending.length) {
    let current = pending.pop();
    let changed = true;
    while (changed) {
      changed = false;
      for (let i = pending.length - 1; i >= 0; i -= 1) {
        const candidate = pending[i];
        const currentStart = pointKey(current[0]);
        const currentEnd = pointKey(current[current.length - 1]);
        const candidateStart = pointKey(candidate[0]);
        const candidateEnd = pointKey(candidate[candidate.length - 1]);
        let merged = null;
        if (currentEnd === candidateStart) merged = current.concat(candidate.slice(1));
        else if (currentEnd === candidateEnd) merged = current.concat(candidate.slice(0, -1).reverse());
        else if (currentStart === candidateEnd) merged = candidate.concat(current.slice(1));
        else if (currentStart === candidateStart) merged = candidate.slice().reverse().concat(current.slice(1));
        if (merged) {
          current = merged;
          pending.splice(i, 1);
          changed = true;
          break;
        }
      }
    }
    if (current.length > 1 && pointKey(current[0]) === pointKey(current[current.length - 1])) current.pop();
    result.push(flattenPath(current));
  }
  return result;
}

function pathsFor(element, project, tolerance) {
  if (element.type === 'way') {
    const pathData = pathFromGeometry(element.geometry, project, tolerance);
    return pathData.length >= 4 ? [pathData] : [];
  }
  if (element.type === 'relation') return relationPaths(element, project, tolerance);
  return [];
}

function geometryPoints(element, project) {
  if (element.type === 'node' && ((Number.isFinite(element.lat) && Number.isFinite(element.lon)) || (Number.isFinite(element.x) && Number.isFinite(element.z)))) {
    return [project(element)];
  }
  if (element.type === 'way' && Array.isArray(element.geometry)) {
    return element.geometry.map((point) => project(point)).filter(Boolean);
  }
  if (element.type === 'relation' && Array.isArray(element.members)) {
    const members = element.members.filter((member) => member.type === 'way' && Array.isArray(member.geometry));
    const outer = members.filter((member) => member.role === 'outer');
    return (outer.length ? outer : members).flatMap((member) => member.geometry.map((point) => project(point)).filter(Boolean));
  }
  return [];
}

function centroid(points) {
  if (!points.length) return null;
  if (points.length < 3) {
    const sum = points.reduce((acc, point) => [acc[0] + point[0], acc[1] + point[1]], [0, 0]);
    return [rounded(sum[0] / points.length), rounded(sum[1] / points.length)];
  }
  let areaTwice = 0;
  let x = 0;
  let z = 0;
  for (let i = 0; i < points.length; i += 1) {
    const current = points[i];
    const next = points[(i + 1) % points.length];
    const cross = current[0] * next[1] - next[0] * current[1];
    areaTwice += cross;
    x += (current[0] + next[0]) * cross;
    z += (current[1] + next[1]) * cross;
  }
  if (Math.abs(areaTwice) < 0.001) {
    const sum = points.reduce((acc, point) => [acc[0] + point[0], acc[1] + point[1]], [0, 0]);
    return [rounded(sum[0] / points.length), rounded(sum[1] / points.length)];
  }
  return [rounded(x / (3 * areaTwice)), rounded(z / (3 * areaTwice))];
}

function placeType(tags) {
  const railway = String(tags.railway || '').toLowerCase();
  const transit = String(tags.public_transport || '').toLowerCase();
  if (railway === 'station' || transit === 'station' || tags.station) return '車站';
  // A campus can contain many individual school or hospital buildings.
  // Keep the facility point/grounds for distance, not each wing or classroom.
  if (tags.amenity === 'hospital' || tags.healthcare === 'hospital') return '醫院';
  if (tags.amenity === 'school' || tags.amenity === 'college' || tags.amenity === 'university') return '學校';
  if (String(tags.amenity || '').toLowerCase() === 'marketplace' || String(tags.shop || '').toLowerCase() === 'market') return '市場';
  if (String(tags.shop || '').toLowerCase() === 'supermarket') return '超市';
  return null;
}

function placeName(tags, type) {
  const values = [tags['name:zh'], tags.name, tags.official_name, tags['brand:zh'], tags.brand, tags.short_name, tags['short_name:zh']];
  for (const value of values) if (value && String(value).trim()) return String(value).trim();
  return type;
}

function distance(x, z) {
  return Math.round(Math.hypot(x, z));
}

function roadWidth(tags) {
  const explicit = numberFrom(tags.width || tags['width:carriageway']);
  if (explicit !== null && explicit > 0 && explicit <= 60) return rounded(explicit, 1);
  const highway = String(tags.highway || '').toLowerCase();
  const defaults = {
    motorway: 14,
    trunk: 12,
    primary: 10,
    secondary: 8,
    tertiary: 7,
    unclassified: 6,
    residential: 5.5,
    living_street: 4.5,
    service: 4,
    track: 3,
    path: 2,
    footway: 2,
    cycleway: 2,
  };
  const base = defaults[highway] || 5;
  const lanes = numberFrom(tags.lanes);
  return rounded(Math.max(base, lanes && lanes > 0 ? lanes * 3 : base), 1);
}

function isPark(tags) {
  const leisure = String(tags.leisure || '').toLowerCase();
  const landuse = String(tags.landuse || '').toLowerCase();
  return ['park', 'pitch', 'garden', 'golf_course', 'recreation_ground', 'sports_centre'].includes(leisure)
    || ['grass', 'recreation_ground', 'village_green'].includes(landuse);
}

function isWater(tags) {
  return Boolean(tags.natural === 'water' || tags.water || tags.waterway || ['aquaculture'].includes(String(tags.landuse || '').toLowerCase()));
}

function projector(pick) {
  const lat = Number(pick.lat);
  const lon = Number(pick.lng ?? pick.lon);
  const lonScale = 111320 * Math.cos((lat * Math.PI) / 180);
  const latScale = 110574;
  return (point) => {
    if (!point || !Number.isFinite(Number(point.lat)) || !Number.isFinite(Number(point.lon ?? point.lng))) return null;
    const x = Math.round((Number(point.lon ?? point.lng) - lon) * lonScale);
    const z = Math.round((lat - Number(point.lat)) * latScale);
    return [x, z];
  };
}

function uniquePaths(paths) {
  const seen = new Set();
  return paths.filter((pathData) => {
    const key = pathData.join(',');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function convert(pick, source, tolerance = 1, project = projector(pick)) {
  const elements = Array.isArray(source.elements) ? source.elements : [];
  const buildings = [];
  const roads = [];
  const parks = [];
  const water = [], channels = [];
  const placeCandidates = [];

  for (const element of elements) {
    const tags = element.tags || {};
    const paths = pathsFor(element, project, tolerance);
    if (tags.building && paths.length) {
      const height = heightFor(tags);
      for (const pathData of paths) buildings.push([height, pathData]);
    }
    if (tags.highway && paths.length) {
      for (const pathData of paths) if (pathData.length >= 4) roads.push([roadWidth(tags), pathData]);
    }
    if (isPark(tags) && paths.length) parks.push(...paths.filter((pathData) => pathData.length >= 6));
    // An open drain or river centreline must never be closed into a lake.
    if (isWater(tags) && paths.length && tags.waterway !== 'pressurised') {
      const first = element.geometry?.[0], last = element.geometry?.at(-1);
      const area = element.type === 'relation' || (element.closed ?? (first && first.lat === last.lat && first.lon === last.lon));
      if (area) water.push(...paths.filter(p => p.length >= 6));
      else if (tags.waterway) channels.push(...paths.filter(p => p.length >= 4));
    }

    const type = placeType(tags);
    if (type) {
      const centre = centroid(geometryPoints(element, project));
      if (centre) {
        const [x, z] = centre;
        const d = distance(x, z);
        if (d <= 650) placeCandidates.push({ type, name: placeName(tags, type), x, z, distance: d, kind: element.type });
      }
    }
  }

  // A station/school is often represented by both a node and a building.
  // Keep the first nearby same-name feature (nodes are normally listed first).
  const places = [];
  for (const candidate of placeCandidates.sort((a, b) => a.distance - b.distance)) {
    const duplicate = places.some((place) => place.type === candidate.type
      && place.name === candidate.name
      && Math.hypot(place.x - candidate.x, place.z - candidate.z) <= 25);
    if (!duplicate) {
      const { kind, ...publicPlace } = candidate;
      places.push(publicPlace);
    }
  }

  const asOf = source.osm3s && source.osm3s.timestamp_osm_base
    ? String(source.osm3s.timestamp_osm_base).slice(0, 10)
    : null;
  if (!asOf) throw new Error(`${pick.id}: OSM 檔缺少 osm3s.timestamp_osm_base`);
  return {
    asOf,
    buildings: uniquePaths(buildings.map(([height, pathData]) => [height, pathData])).sort((a, b) => a[1].length - b[1].length),
    roads: uniquePaths(roads).sort((a, b) => a[1].length - b[1].length),
    parks: uniquePaths(parks).sort((a, b) => a.length - b.length),
    channels: uniquePaths(channels),
    water: uniquePaths(water).sort((a, b) => a.length - b.length),
    places: places.map(({ type, name, x, z, distance: d }) => ({ type, name, x, z, distance: d })),
  };
}

function validate(data, label = 'around') {
  const errors = [];
  const placeTypes = new Set(['車站', '學校', '醫院', '市場', '超市']);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(data.asOf || ''))) errors.push('asOf 不是 YYYY-MM-DD');
  const checkPath = (pathData, name, minPoints) => {
    if (!Array.isArray(pathData) || pathData.length < minPoints * 2 || pathData.length % 2) {
      errors.push(`${name} 路徑點數不足或不是偶數`);
      return;
    }
    if (pathData[0] === pathData[pathData.length - 2] && pathData[1] === pathData[pathData.length - 1]) errors.push(`${name} 含重複閉合末點`);
    if (pathData.some((value) => !Number.isFinite(value))) errors.push(`${name} 含非數字`);
  };
  if (!Array.isArray(data.buildings)) errors.push('buildings 不是陣列');
  else data.buildings.forEach((entry, index) => {
    if (!Array.isArray(entry) || entry.length !== 2 || !Number.isFinite(entry[0]) || entry[0] <= 0) errors.push(`buildings[${index}] 介面錯誤`);
    else checkPath(entry[1], `buildings[${index}]`, 3);
  });
  if (!Array.isArray(data.roads)) errors.push('roads 不是陣列');
  else data.roads.forEach((entry, index) => {
    if (!Array.isArray(entry) || entry.length !== 2 || !Number.isFinite(entry[0]) || entry[0] <= 0) errors.push(`roads[${index}] 介面錯誤`);
    else checkPath(entry[1], `roads[${index}]`, 2);
  });
  for (const key of ['parks', 'water']) {
    if (!Array.isArray(data[key])) errors.push(`${key} 不是陣列`);
    else data[key].forEach((pathData, index) => checkPath(pathData, `${key}[${index}]`, 3));
  }
  if (!Array.isArray(data.channels)) errors.push('channels 不是陣列');
  else data.channels.forEach((p, i) => checkPath(p, 'channel ' + i, 2));
  if (!Array.isArray(data.places)) errors.push('places 不是陣列');
  else data.places.forEach((place, index) => {
    if (!place || !placeTypes.has(place.type) || typeof place.name !== 'string' || !Number.isFinite(place.x)
      || !Number.isFinite(place.z) || !Number.isInteger(place.distance) || place.distance < 0) errors.push(`places[${index}] 介面錯誤`);
  });
  if (errors.length) throw new Error(`${label}: ${errors.slice(0, 6).join('；')}${errors.length > 6 ? `；另 ${errors.length - 6} 項` : ''}`);
  return {
    bytes: Buffer.byteLength(JSON.stringify(data)),
    buildings: data.buildings.length,
    roads: data.roads.length,
    parks: data.parks.length,
    water: data.water.length,
    places: data.places.length,
  };
}

function sourceFileFor(osmDir, pick) {
  const file = path.join(osmDir, `${pick.id}.json`);
  return fs.existsSync(file) ? file : file + '.gz';
}

function run(options) {
  const picks = readJson(options.picks);
  if (!Array.isArray(picks) || picks.length !== 24) throw new Error(`picks.json 應有 24 棟，實際 ${picks && picks.length}`);
  if (!options.check) fs.mkdirSync(options.outDir, { recursive: true });
  const summary = [];
  for (const pick of picks) {
    const sourceFile = sourceFileFor(options.osmDir, pick);
    const outputFile = path.join(options.outDir, `${pick.id}.json`);
    if (!fs.existsSync(sourceFile)) throw new Error(`找不到 OSM 檔：${sourceFile}`);
    let data;
    if (options.check) {
      data = readJson(outputFile);
      if (JSON.stringify(data) !== JSON.stringify(convert(pick, readJson(sourceFile)))) throw Error('周邊圖資與輸入不符');
    }
    else {
      const source = readJson(sourceFile);
      data = convert(pick, source);
      fs.writeFileSync(outputFile, `${JSON.stringify(data)}\n`, 'utf8');
    }
    const stats = validate(data, pick.id);
    summary.push({ id: pick.id, ...stats });
  }
  const maxBytes = Math.max(...summary.map((item) => item.bytes));
  const over400 = summary.filter((item) => item.bytes > 400 * 1024);
  console.log(`${options.check ? '檢查' : '轉檔'} ${summary.length}/24 棟；最大 ${maxBytes} bytes；超過 400KB：${over400.length}`);
  for (const item of summary) {
    console.log(`${item.id} ${item.bytes}B buildings=${item.buildings} roads=${item.roads} parks=${item.parks} water=${item.water} places=${item.places}`);
  }
  return summary;
}

module.exports = {convert, projector, placeType, validate, readJson};
if (require.main === module) try {
  run(parseArgs(process.argv.slice(2)));
} catch (error) {
  console.error(`tower-around: ${error.message}`);
  process.exitCode = 1;
}
