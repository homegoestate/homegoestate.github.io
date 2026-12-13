#!/usr/bin/env python3
"""Export tainan-map V5 transactions as district files for market-ask.

Reads tainan-map/data-manifest.json and the district transaction shards.
Writes tainan-map/market-ref/index.json plus one JSON file per district.
Does not modify V5 inputs or their schema.

unitWan is copied as stored. When V5 calculated a comparable unit price, that
figure already excludes parking price and parking area. null means V5 did not
publish a parking-excluded unit price; this script does not divide priceWan by
areaPing to fill the gap.

    python3 -B scripts/export-market-ref.py
    python3 -B scripts/export-market-ref.py --check
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MAP_DIR = ROOT / "tainan-map"
MANIFEST_PATH = MAP_DIR / "data-manifest.json"
OUT_DIR = MAP_DIR / "market-ref"

PARK_LABEL = {
    "無車位": "",
    "車位價與面積均扣除": "車位已拆",
    "車位無法拆算": "車位未拆價",
}

ROW_KEYS = (
    "transactionId",
    "district",
    "communityId",
    "date",
    "address",
    "buildingType",
    "mainUse",
    "priceWan",
    "unitWan",
    "areaPing",
    "parkingMode",
    "park",
    "floor",
    "roomCount",
    "hallCount",
    "bathCount",
    "buildingCompletionDate",
    "saleTarget",
    "eligible",
    "notes",
)


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def dump(value) -> bytes:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8") + b"\n"


def load_manifest() -> tuple[dict, bytes]:
    raw = MANIFEST_PATH.read_bytes()
    return json.loads(raw), raw


def row_from(district: str, community_id: str, source: dict) -> dict:
    mode = source.get("parkingMode")
    if mode not in PARK_LABEL:
        raise SystemExit(f"Unknown parkingMode {mode!r} in {district} {source.get('transactionId')}")
    row = {
        "transactionId": source.get("transactionId"),
        "district": district,
        "communityId": community_id,
        "date": source.get("date"),
        "address": source.get("address"),
        "buildingType": source.get("buildingType"),
        "mainUse": source.get("mainUse"),
        "priceWan": source.get("priceWan"),
        "unitWan": source.get("unitWan"),
        "areaPing": source.get("areaPing"),
        "parkingMode": mode,
        "park": PARK_LABEL[mode],
        "floor": source.get("floor"),
        "roomCount": source.get("roomCount"),
        "hallCount": source.get("hallCount"),
        "bathCount": source.get("bathCount"),
        "buildingCompletionDate": source.get("buildingCompletionDate"),
        "saleTarget": source.get("saleTarget"),
        "eligible": source.get("eligible"),
        "notes": source.get("notes"),
    }
    if tuple(row) != ROW_KEYS:
        raise SystemExit("Row field order drifted")
    if not row["transactionId"]:
        raise SystemExit(f"Missing transactionId in {district} {community_id}")
    return row


def build() -> tuple[dict, dict[str, bytes]]:
    manifest, manifest_bytes = load_manifest()
    as_of = manifest["asOf"]
    files: dict[str, str] = {}
    districts = []
    payloads: dict[str, bytes] = {}
    total = 0
    seen_ids: set[str] = set()

    for district, entry in manifest["districts"].items():
        match = re.search(r"transactions-(\d+)-", entry["json"])
        if not match:
            raise SystemExit(f"Cannot name export for {district}: {entry['json']}")
        filename = f"d{match.group(1)}.json"
        shard = json.loads((MAP_DIR / entry["json"]).read_text(encoding="utf-8"))
        rows = []
        for community_id, transactions in shard.items():
            if not isinstance(transactions, list):
                raise SystemExit(f"{district} {community_id} is not a transaction list")
            for source in transactions:
                row = row_from(district, community_id, source)
                if row["unitWan"] != source.get("unitWan"):
                    raise SystemExit(f"unitWan changed for {row['transactionId']}")
                if row["transactionId"] in seen_ids:
                    raise SystemExit(f"Duplicate transactionId {row['transactionId']}")
                seen_ids.add(row["transactionId"])
                rows.append(row)
        rows.sort(key=lambda item: (item["transactionId"], item["communityId"], item["date"] or "", item["address"] or ""))
        body = {
            "asOf": as_of,
            "district": district,
            "count": len(rows),
            "rows": rows,
        }
        encoded = dump(body)
        digest = sha256(encoded)
        # Confirm the parking-excluded price survives a JSON round trip.
        restored = json.loads(encoded)
        if restored["asOf"] != as_of or restored["count"] != len(rows):
            raise SystemExit(f"{district} export header does not match source")
        for original, copied in zip(rows, restored["rows"]):
            if copied["unitWan"] != original["unitWan"] or copied["parkingMode"] != original["parkingMode"]:
                raise SystemExit(f"Round trip changed {original['transactionId']}")
        files[district] = filename
        districts.append({
            "district": district,
            "file": filename,
            "count": len(rows),
            "sha256": digest,
        })
        payloads[filename] = encoded
        total += len(rows)

    if total != manifest["transactionCount"]:
        raise SystemExit(f"Exported {total} rows, manifest transactionCount is {manifest['transactionCount']}")

    index = {
        "schema": 1,
        "pattern": "market-ask-data-ref",
        "asOf": as_of,
        "source": "tainan-map",
        "sourceVersion": manifest["version"],
        "sourceDataSha256": manifest["sourceDataSha256"],
        "manifestSha256": sha256(manifest_bytes),
        "transactionCount": total,
        "catalogCount": manifest["catalogCount"],
        "districtCount": len(districts),
        "files": files,
        "districts": districts,
        "rowFields": list(ROW_KEYS),
        "parking": {
            "unitWan": "Copied from V5. Comparable 萬元/坪 after parking price and parking area are removed. null means V5 published no parking-excluded unit price. Do not compute priceWan / areaPing.",
            "areaPing": "V5 transfer area in 坪, including parking area. This is not a parking-excluded 建坪.",
            "park": PARK_LABEL,
        },
        "consumer": {
            "note": "這份目錄只從台南房產地圖 V5 匯出，不改母庫。asOf、成交筆數與 unitWan（已扣車位的可比單價；V5 沒有算出來就是 null）與 data-manifest.json 及各區交易檔一致。market-ask 請先讀 index.json，再依 files 只抓需要的行政區。不要用總價除以含車位坪數回填單價。",
            "staticBase": "https://homegoestate.github.io/tainan-map/market-ref/",
            "copyFrom": "tainan-map/market-ref/",
            "load": "Fetch index.json, then fetch files[district]. Each district file is {asOf, district, count, rows}. asOf on every district file matches this index and tainan-map/data-manifest.json.",
            "marketAskDate": "rows[].date is YYYY-MM-DD. market-ask F.date is a YYYYMMDD integer: Number(String(date).replaceAll('-', '')).",
            "marketAskPark": "rows[].park is '' | '車位已拆' | '車位未拆價', mapped only from V5 parkingMode. Use rows[].unitWan as F.unit. Leave F.unit null when unitWan is null.",
            "notInV5": ["road", "mainPing", "totalFloors", "lift", "parkPing", "parkWan"],
        },
    }
    return index, payloads


def write_output(index: dict, payloads: dict[str, bytes]) -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    expected = set(payloads) | {"index.json"}
    for path in OUT_DIR.iterdir():
        if path.is_file() and path.name not in expected:
            path.unlink()
    for name, payload in payloads.items():
        (OUT_DIR / name).write_bytes(payload)
    (OUT_DIR / "index.json").write_bytes(dump(index))


def check() -> None:
    index, payloads = build()
    index_path = OUT_DIR / "index.json"
    if not index_path.is_file():
        raise SystemExit("Missing tainan-map/market-ref/index.json. Run scripts/export-market-ref.py.")
    on_disk = json.loads(index_path.read_text(encoding="utf-8"))
    manifest, _ = load_manifest()
    if on_disk.get("asOf") != manifest["asOf"] or index["asOf"] != manifest["asOf"]:
        raise SystemExit(f"asOf mismatch: manifest {manifest['asOf']}, export {on_disk.get('asOf')}")
    if on_disk.get("transactionCount") != manifest["transactionCount"]:
        raise SystemExit("Exported transactionCount does not match data-manifest.json")
    if sum(item["count"] for item in on_disk.get("districts", [])) != manifest["transactionCount"]:
        raise SystemExit("District counts do not add up to transactionCount")
    for item in on_disk["districts"]:
        file_path = OUT_DIR / item["file"]
        if not file_path.is_file():
            raise SystemExit(f"Missing {item['file']}")
        raw = file_path.read_bytes()
        if sha256(raw) != item["sha256"]:
            raise SystemExit(f"sha256 mismatch for {item['file']}")
        body = json.loads(raw)
        if body.get("asOf") != manifest["asOf"]:
            raise SystemExit(f"{item['file']} asOf {body.get('asOf')} != manifest {manifest['asOf']}")
        if body.get("count") != item["count"] or len(body.get("rows", [])) != item["count"]:
            raise SystemExit(f"{item['file']} count does not match its rows")
    if dump(on_disk) != dump(index):
        raise SystemExit("market-ref/index.json is stale. Run scripts/export-market-ref.py.")
    for name, payload in payloads.items():
        if (OUT_DIR / name).read_bytes() != payload:
            raise SystemExit(f"{name} is stale. Run scripts/export-market-ref.py.")
    print(f"PASS market-ref asOf {manifest['asOf']} transactions {manifest['transactionCount']} districts {len(payloads)}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Verify the committed export against V5. Do not write.")
    args = parser.parse_args()
    if args.check:
        check()
        return
    index, payloads = build()
    write_output(index, payloads)
    print(f"Wrote {OUT_DIR.relative_to(ROOT)} asOf {index['asOf']} transactions {index['transactionCount']} districts {index['districtCount']}")


if __name__ == "__main__":
    try:
        main()
    except BrokenPipeError:
        sys.exit(0)
