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

VALID_DECKS = {"ads", "sports", "milestones", "town"}

VALID_CATEGORIES = {
    # Vintage Ads
    "Groceries & Food",
    "Auto & Transport",
    "Fashion & Goods",
    "Appliances & Tech",
    "Home & Hardware",
    "Entertainment",
    "Health & Pharmacy",
    "Local Services",
    # Sparta Spartans & Sports
    "Football",
    "Basketball",
    "Wrestling & Track",
    "Baseball & Softball",
    "School Athletics",
    "Sports Stars",
    # Weddings, Babies & Milestones
    "Wedding & Bridal",
    "Engagement",
    "Anniversary",
    "Baby & Youth",
    "Memorial & Tribute",
    # Town Life & Community
    "Schools & Classes",
    "Main Street & Business",
    "Farms & Orchards",
    "Civic & Community",
    "Parades & Holidays",
}

REQUIRED_FIELDS = [
    "id", "deck", "image", "year", "month", "dateDisplay", "sortKey",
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

    if len(ads) < 95:
        errors.append(f"Expected >= 95 archival items, got {len(ads)}")

    # Ensure no leftover ad_19*.webp files on disk
    leftover = [p.name for p in ADS_DIR.glob("*.webp") if re.search(r"(18|19)\d\d", p.name) or p.name.startswith("ad_")]
    if leftover:
        errors.append(f"Found legacy/year-leaking filenames in assets/ads/: {leftover[:5]}")

    seen_ids = set()
    decades = Counter()
    ads_decades = Counter()
    decks = Counter()
    deck_years: dict[str, set[int]] = {d: set() for d in VALID_DECKS}
    cats = Counter()
    years_seq = []
    years_set = set()
    total_kb = 0.0

    for idx, ad in enumerate(ads):
        for field in REQUIRED_FIELDS:
            if field not in ad or ad[field] in (None, ""):
                if field == "page":
                    continue
                errors.append(f"Item[{idx}] ({ad.get('id')}) missing/empty field '{field}'")

        aid = ad.get("id", f"idx_{idx}")
        if aid in seen_ids:
            errors.append(f"Duplicate id: {aid}")
        seen_ids.add(aid)

        # Anti-spoiler checks on ID and image filename
        if re.search(r"(18|19)[0-9]{2}", aid):
            errors.append(f"{aid}: id contains an 18xx/19xx year substring")
        img_rel = ad.get("image", "")
        img_name = Path(img_rel).name
        if not re.match(r"^[0-9a-f]{10}\.webp$", img_name):
            errors.append(f"{aid}: image filename '{img_name}' is not an opaque 10-hex-char .webp token")
        if re.search(r"(18|19)[0-9]{2}", img_name):
            errors.append(f"{aid}: image filename '{img_name}' leaks a year")

        url = ad.get("sourceUrl", "")
        if not url.startswith("https://spartahistory.org/"):
            errors.append(f"{aid}: invalid sourceUrl {url}")

        deck = ad.get("deck")
        if deck not in VALID_DECKS:
            errors.append(f"{aid}: invalid deck '{deck}'")
        else:
            decks[deck] += 1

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
            if sz < 6_000 or sz > 350_000:
                errors.append(f"{aid}: image size {sz} B out of [6KB, 350KB] range")

        y = ad.get("year")
        if isinstance(y, int):
            dec = f"{(y // 10) * 10}s"
            decades[dec] += 1
            if deck == "ads":
                ads_decades[dec] += 1
            if deck in deck_years:
                deck_years[deck].add(y)
            years_set.add(y)
            years_seq.append(y)
        else:
            errors.append(f"{aid}: invalid year {y}")

    # Confirm catalog array order is shuffled (not chronologically sorted)
    if years_seq == sorted(years_seq) or years_seq == sorted(years_seq, reverse=True):
        errors.append("Catalog array order is monotonically sorted by year (must be shuffled)")

    for dec in ["1900s", "1910s", "1920s", "1930s", "1940s", "1950s", "1960s", "1970s"]:
        if ads_decades[dec] == 0:
            errors.append(f"Vintage Ads deck missing coverage in decade {dec}")

    for d in sorted(VALID_DECKS):
        if decks[d] < 15:
            errors.append(f"Deck '{d}' has only {decks[d]} items (need >= 15)")
        if len(deck_years[d]) < 12:
            errors.append(f"Deck '{d}' spans only {len(deck_years[d])} distinct years (need >= 12)")

    print(f"Total items: {len(ads)} | Distinct years: {len(years_set)} | Span: {min(years_set)}-{max(years_set)}")
    print(f"Total asset size: {total_kb / 1024:.2f} MB (avg {total_kb / max(len(ads), 1):.1f} KB/item)")
    print("Decks:", {d: f"{decks[d]} items / {len(deck_years[d])} yrs" for d in sorted(VALID_DECKS)})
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
