"""Rebuild the small, offline-capable finder from the reviewed map and 3D entry list."""
import argparse
from collections import Counter
from hashlib import sha256
import gzip
import json
from pathlib import Path
import re


def load(path):
    return json.loads(path.read_bytes())


def project(root, towers):
    manifest = load(root/'data-manifest.json')

    def checked(entry):
        raw = (root/entry['json']).read_bytes()
        packed = (root/entry['gzip']).read_bytes()
        if (sha256(raw).hexdigest() != entry['sha256']
                or sha256(packed).hexdigest() != entry['gzipSha256']
                or gzip.decompress(packed) != raw):
            raise ValueError(entry['json'])
        return json.loads(raw)

    catalog = checked(manifest['summary'])
    lookup = {r['id']: r for r in catalog['communities'] + catalog.get('legacyCommunities', [])}
    period = catalog['meta']['periods']['36m']
    start, end = period['start'], period['end']
    assert end == manifest['asOf'] == catalog['meta']['asOf']
    data, seen, total = {}, set(), 0
    for district, entry in manifest['districts'].items():
        for code, rows in checked(entry).items():
            total += len(rows)
            selected = []
            for row in rows:
                if not (row['eligible'] and row['propertyUse'] == 'residential'
                        and row['date'] and start <= row['date'] <= end):
                    continue
                serial = row['transactionId']
                assert serial and serial not in seen and district == lookup[code]['district']
                seen.add(serial)
                selected.append([row['date'], row['priceWan'], row['buildingCompletionDate'],
                                 row['roomCount'], row['hallCount'], row['bathCount'],
                                 int('車位' in row['saleTarget']), row['floor']])
            if selected:
                data[code] = [district, lookup[code]['name'], towers.get(code),
                              sorted(selected, key=lambda r: r[0], reverse=True)]
    assert total == manifest['transactionCount'] and 0 < len(seen) <= total
    return data, start, manifest


def embedded(script):
    return json.loads(script.split('const DB=', 1)[1].split(', $=', 1)[0])


def verify_projection(expected, actual):
    assert actual.keys() == expected.keys()
    for code, (area, name, tower, rows) in expected.items():
        entry = actual[code]
        assert entry[:3] == [area, name, tower], code
        assert Counter(map(tuple, entry[3])) == Counter(map(tuple, rows)), code


def rewrite(root, check):
    towers = root/'tower/communities'
    data, start, manifest = project(root, load(towers/'entry.json'))
    end = manifest['asOf']
    assert load(towers/'stats.json')['asOf'] == end
    size = sum(len(v[3]) for v in data.values())
    districts = len({v[0] for v in data.values()})
    digest = manifest['sourceDataSha256']
    assert re.fullmatch('[0-9a-f]{64}', digest)
    info = (f"const EMBEDDED_SNAPSHOT=Object.freeze({{asOf:'{end}',sourceDataSha256:'{digest}',"
            f"catalogCount:{len(data)},transactionCount:{size},districtCount:{districts},startDate:'{start}'}});")
    folder = root/'find'
    js, html = folder/'find.js', folder/'index.html'
    script, page = js.read_text(encoding='utf8'), html.read_text(encoding='utf8')
    assert script.count('const DB=') == 1 and script.count(', $=') == 1
    start_pos = script.index('const DB=') + len('const DB=')
    end_pos = script.index(', $=', start_pos)
    compact = json.dumps(data, ensure_ascii=False, separators=(',', ':'), allow_nan=False)
    script = script[:start_pos] + compact + script[end_pos:]
    script, n = re.subn(r'(?m)^const EMBEDDED_SNAPSHOT=.*$', lambda _: info, script)
    assert n == 1
    verify_projection(data, embedded(script))
    values = dict(date=end.replace('-', '/'), range=(start+' 至 '+end).replace('-', '/'),
                  transactions=f'{size:,}', catalog=f'{len(data):,}', districts=f'{districts:,}')
    for field, value in values.items():
        pattern = f'<span data-snapshot-{field}>[^<]*</span>'
        page, n = re.subn(pattern, f'<span data-snapshot-{field}>{value}</span>', page)
        assert n > 0, field
    tag = sha256(script.encode()).hexdigest()[:12]
    page, n = re.subn(r'src="find\.js\?v=[^"]+"', 'src="find.js?v='+tag+'"', page)
    assert n == 1
    for file, value in [(js, script), (html, page)]:
        if value != file.read_text(encoding='utf8'):
            if check:
                raise ValueError('Outdated projection or cache key: '+file.name)
            file.write_bytes(value.encode())
    print(end, size, 'residential transactions,', len(data), 'communities,', districts, 'districts', tag)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true')
    rewrite(Path(__file__).resolve().parents[1]/'tainan-map', parser.parse_args().check)
