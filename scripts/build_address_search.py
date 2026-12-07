"""Build the small, house-number-sharded lookup from the released buyer inventory."""

import argparse
import hashlib
import json
import re
import unicodedata
from pathlib import Path


def build(directory, check=False):
    root = directory / 'address-search'
    inventory = json.loads((directory / 'manifest.json').read_bytes())
    buckets = [{} for _ in range(64)]
    total = 0
    source_hashes = {}
    for district, entry in inventory['districts'].items():
        content = (directory / entry['file']).read_bytes()
        if hashlib.sha256(content).hexdigest() != entry['sha256']:
            raise ValueError('Buyer source hash mismatch: ' + district)
        source_hashes[district] = entry['sha256']
        buildings = json.loads(content)['buildings']
        if len(buildings) != entry['count']:
            raise ValueError('Buyer building count mismatch: ' + district)
        for key, building in buildings.items():
            door = building['door']
            if not door.startswith(district):
                raise ValueError('Door district mismatch: ' + door)
            local = door[len(district):]
            # Both 12之3號 and 12號之3 are searched in the same shard.
            text = re.sub(r'\s+', '', unicodedata.normalize('NFKC', local))
            text = re.sub(r'號之(\d+)$', r'之\1號', text)
            number = re.search(r'(\d+)號$', text)
            if not number:
                raise ValueError('Unrecognized house number: ' + door)
            bucket = buckets[int(number[1]) % len(buckets)]
            bucket.setdefault(district, []).append([local, key])
            total += 1
    if total != inventory['totals']['buildings']:
        raise ValueError('Incomplete address index')

    previous_shards = set()
    if not check:
        root.mkdir(exist_ok=True)
        previous_manifest = root / 'manifest.json'
        if previous_manifest.is_file():
            previous = json.loads(previous_manifest.read_bytes())
            previous_shards = {item['file'] for item in previous['shards']
                               if re.fullmatch(r'h[0-9]{2}-[a-f0-9]{12}\.json', item['file'])}
    files = set()

    def write(value, name, versioned=False):
        data = json.dumps(value, ensure_ascii=False, separators=(',', ':')).encode()
        digest = hashlib.sha256(data).hexdigest()
        path = root / ((name + '-' + digest[:12] if versioned else name) + '.json')
        files.add(path.name)
        if check:
            if path.read_bytes() != data:
                raise ValueError('Address index differs: ' + path.name)
        else:
            path.write_bytes(data)
        return dict(file=path.name, sha256=digest)

    shards = [write(group, f'h{i:02d}', True) for i, group in enumerate(buckets)]
    write(dict(schema=1, count=total, sources=source_hashes, shards=shards), 'manifest')
    for obsolete in previous_shards - files:
        (root / obsolete).unlink(missing_ok=True)
    if check and {p.name for p in root.glob('*.json')} != files:
        raise ValueError('Unexpected stale address-search assets')
    return total


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory', type=Path)
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    print(build(args.directory, args.check))
