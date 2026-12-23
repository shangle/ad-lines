#!/usr/bin/env python3
"""Validate data/ads.json and cropped WebP assets before publishing."""
from __future__ import annotations

import json
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_PATH = ROOT / "data" / "ads.json"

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


def main() -> None:
    if not DATA_PATH.exists():
        print("FAIL: data/ads.json does not exist")
        sys.exit(1)

    ads = json.loads(DATA_PATH.read_text(encoding="utf-8"))
    errors: list[str] = []

    if len(ads) < 40:
        errors.append(f"Expected >= 40 ads, got {len(ads)}")

    seen_ids = set()
    decades = Counter()
    cats = Counter()
    years = set()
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

        url = ad.get("sourceUrl", "")
        if not url.startswith("https://spartahistory.org/newspaper_splits/"):
            errors.append(f"{aid}: invalid sourceUrl {url}")

        cat = ad.get("category")
        if cat not in VALID_CATEGORIES:
            errors.append(f"{aid}: invalid category '{cat}'")
        cats[cat] += 1

        img_path = ROOT / ad.get("image", "")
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
            years.add(y)
        else:
            errors.append(f"{aid}: invalid year {y}")

    for dec in ["1900s", "1910s", "1920s", "1930s", "1940s", "1950s", "1960s", "1970s"]:
        if decades[dec] == 0:
            errors.append(f"Missing coverage in decade {dec}")

    print(f"Total ads: {len(ads)} | Distinct years: {len(years)} | Span: {min(years)}-{max(years)}")
    print(f"Total asset size: {total_kb / 1024:.2f} MB (avg {total_kb / max(len(ads), 1):.1f} KB/ad)")
    print("Decades:", dict(sorted(decades.items())))
    print("Categories:", dict(sorted(cats.items())))

    if errors:
        print("\nVALIDATION ERRORS:")
        for e in errors:
            print(" -", e)
        sys.exit(1)

    print("\nALL VALIDATION CHECKS PASSED.")


if __name__ == "__main__":
    main()
