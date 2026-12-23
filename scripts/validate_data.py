#!/usr/bin/env python3
"""Validate encoded data/catalog.json and obfuscated WebP assets before publishing."""
from __future__ import annotations

import base64
import json
import re
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CATALOG_PATH = ROOT / "data" / "catalog.json"
LEGACY_DATA_PATH = ROOT / "data" / "ads.json"
ADS_DIR = ROOT / "assets" / "ads"
CATALOG_KEY = b"sparta-ad-lines-press-1906"

VALID_CATEGORIES = {
    "Groceries & Food",
    "Auto & Transport",
    "Fashion & Goods",
    "Appliances & Tech",
    "Home & Hardware",
    "Entertainment",
    "Health & Pharmacy",
    "Local Services",
}

REQUIRED_FIELDS = [
    "id", "image", "year", "month", "dateDisplay", "sortKey",
    "title", "advertiser", "category", "newspaper", "sourceUrl",
    "clueNote", "width", "height",
]


def decode_catalog(envelope: dict) -> list[dict]:
    xored = base64.b64decode(envelope["p"])
    raw = bytes(b ^ CATALOG_KEY[i % len(CATALOG_KEY)] for i, b in enumerate(xored))
    return json.loads(raw.decode("utf-8"))


def main() -> None:
    errors: list[str] = []

    if LEGACY_DATA_PATH.exists():
        errors.append("Legacy plaintext data/ads.json still exists (must be removed)")

    if not CATALOG_PATH.exists():
        print("FAIL: data/catalog.json does not exist")
        sys.exit(1)

    envelope = json.loads(CATALOG_PATH.read_text(encoding="utf-8"))
    if envelope.get("v") != 2 or not isinstance(envelope.get("p"), str):
        print("FAIL: invalid catalog envelope")
        sys.exit(1)

    ads = decode_catalog(envelope)

    if len(ads) < 40:
        errors.append(f"Expected >= 40 ads, got {len(ads)}")

    # Ensure no leftover ad_19*.webp files on disk
    leftover = [p.name for p in ADS_DIR.glob("*.webp") if re.search(r"19\d\d", p.name) or p.name.startswith("ad_")]
    if leftover:
        errors.append(f"Found legacy/year-leaking filenames in assets/ads/: {leftover[:5]}")

    seen_ids = set()
    decades = Counter()
    cats = Counter()
    years_seq = []
    years_set = set()
    total_kb = 0.0

    for idx, ad in enumerate(ads):
        for field in REQUIRED_FIELDS:
            if field not in ad or ad[field] in (None, ""):
                if field == "page":
                    continue
                errors.append(f"Ad[{idx}] ({ad.get('id')}) missing/empty field '{field}'")

        aid = ad.get("id", f"idx_{idx}")
        if aid in seen_ids:
            errors.append(f"Duplicate id: {aid}")
        seen_ids.add(aid)

        # Anti-spoiler checks on ID and image filename
        if re.search(r"19[0-9]{2}", aid):
            errors.append(f"{aid}: id contains a 19xx year substring")
        img_rel = ad.get("image", "")
        img_name = Path(img_rel).name
        if not re.match(r"^[0-9a-f]{10}\.webp$", img_name):
            errors.append(f"{aid}: image filename '{img_name}' is not an opaque 10-hex-char .webp token")
        if re.search(r"19[0-9]{2}", img_name):
            errors.append(f"{aid}: image filename '{img_name}' leaks a year")

        url = ad.get("sourceUrl", "")
        if not url.startswith("https://spartahistory.org/newspaper_splits/"):
            errors.append(f"{aid}: invalid sourceUrl {url}")

        cat = ad.get("category")
        if cat not in VALID_CATEGORIES:
            errors.append(f"{aid}: invalid category '{cat}'")
        cats[cat] += 1

        img_path = ROOT / img_rel
        if not img_path.exists():
            errors.append(f"{aid}: missing image {img_path}")
        else:
            sz = img_path.stat().st_size
            total_kb += sz / 1024
            if sz < 8_000 or sz > 350_000:
                errors.append(f"{aid}: image size {sz} B out of [8KB, 350KB] range")

        y = ad.get("year")
        if isinstance(y, int):
            decades[f"{(y // 10) * 10}s"] += 1
            years_set.add(y)
            years_seq.append(y)
        else:
            errors.append(f"{aid}: invalid year {y}")

    # Confirm catalog array order is shuffled (not chronologically sorted)
    if years_seq == sorted(years_seq) or years_seq == sorted(years_seq, reverse=True):
        errors.append("Catalog array order is monotonically sorted by year (must be shuffled)")

    for dec in ["1900s", "1910s", "1920s", "1930s", "1940s", "1950s", "1960s", "1970s"]:
        if decades[dec] == 0:
            errors.append(f"Missing coverage in decade {dec}")

    print(f"Total ads: {len(ads)} | Distinct years: {len(years_set)} | Span: {min(years_set)}-{max(years_set)}")
    print(f"Total asset size: {total_kb / 1024:.2f} MB (avg {total_kb / max(len(ads), 1):.1f} KB/ad)")
    print(f"Catalog shuffled sample (first 8 years): {years_seq[:8]}")
    print("Decades:", dict(sorted(decades.items())))
    print("Categories:", dict(sorted(cats.items())))

    if errors:
        print("\nVALIDATION ERRORS:")
        for e in errors:
            print(" -", e)
        sys.exit(1)

    print("\nALL VALIDATION & ANTI-SPOILER CHECKS PASSED.")


if __name__ == "__main__":
    main()
