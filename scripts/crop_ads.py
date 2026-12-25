#!/usr/bin/env python3
"""Crop high-res display ads from archival PDFs using scripts/ad_specs.json,
generate opaque-hashed WebP assets (zero year leaks in filenames/IDs),
a shuffled XOR+Base64 encoded data/catalog.json, and QA contact sheets.
"""
from __future__ import annotations

import base64
import hashlib
import json
import math
import random
import sys
from pathlib import Path

import fitz  # PyMuPDF
from PIL import Image, ImageDraw, ImageFilter, ImageFont, ImageOps

ROOT = Path(__file__).resolve().parent.parent
CACHE_DIR = ROOT / ".cache"
MANIFEST_PATH = CACHE_DIR / "pages_manifest.json"
GALLERY_MANIFEST_PATH = CACHE_DIR / "gallery_manifest.json"
SPECS_PATH = ROOT / "scripts" / "ad_specs.json"
ADS_OUT_DIR = ROOT / "assets" / "ads"
CATALOG_OUT_PATH = ROOT / "data" / "catalog.json"
LEGACY_DATA_PATH = ROOT / "data" / "ads.json"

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


def _has_year_pattern(tok: str) -> bool:
    for i in range(len(tok) - 3):
        if tok[i : i + 2] in ("18", "19") and tok[i + 2 : i + 4].isdigit():
            return True
    return False


def opaque_token(spec_id: str) -> str:
    # Advance salt if random hex happens to contain a misleading "18xx"/"19xx" pattern.
    # Preserves exact legacy v2 salt prefix for existing ad tokens.
    for salt in range(64):
        tok = hashlib.sha256(f"sparta-ad-lines-v2:{salt}:{spec_id}".encode("utf-8")).hexdigest()[:10]
        if not _has_year_pattern(tok):
            return tok
    return hashlib.sha256(f"sparta-ad-lines-v2:{spec_id}".encode("utf-8")).hexdigest()[:10]


def encode_catalog(records: list[dict]) -> dict:
    raw = json.dumps(records, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    xored = bytes(b ^ CATALOG_KEY[i % len(CATALOG_KEY)] for i, b in enumerate(raw))
    return {"v": 2, "p": base64.b64encode(xored).decode("ascii")}


def decode_catalog(envelope: dict) -> list[dict]:
    xored = base64.b64decode(envelope["p"])
    raw = bytes(b ^ CATALOG_KEY[i % len(CATALOG_KEY)] for i, b in enumerate(xored))
    return json.loads(raw.decode("utf-8"))


def enhance_image(img: Image.Image, mode: str = "newsprint") -> Image.Image:
    """Apply tailored archival tone enhancement per clipping type."""
    if mode == "archive_photo":
        # Preserve authentic natural sepia/B&W tone of museum scans
        rgb = img.convert("RGB")
        return ImageOps.autocontrast(rgb, cutoff=(0.2, 0.2))
    if mode == "photo":
        # Gentler halftone tone curve + mild unsharp for crisp newspaper faces/teams
        gray = img.convert("L")
        enhanced = ImageOps.autocontrast(gray, cutoff=(0.25, 0.25))
        enhanced = enhanced.filter(ImageFilter.UnsharpMask(radius=0.8, percent=45, threshold=4))
        return ImageOps.colorize(enhanced, black=(18, 16, 14), white=(245, 240, 230))
    # Default: newsprint ads
    gray = img.convert("L")
    enhanced = ImageOps.autocontrast(gray, cutoff=(0.5, 0.5))
    return ImageOps.colorize(enhanced, black=(24, 21, 18), white=(246, 241, 229))


def crop_single_item(spec: dict, manifest: dict, gman: dict) -> dict:
    raw_id = spec["id"]
    token = opaque_token(raw_id)
    ad_id = f"c_{token}"
    deck = spec.get("deck", "ads")
    if deck not in VALID_DECKS:
        raise ValueError(f"Invalid deck '{deck}' for {raw_id}")

    source_type = spec.get("sourceType", "pdf")
    enhance_mode = spec.get("enhance", "newsprint" if deck == "ads" else ("archive_photo" if source_type == "image" else "photo"))

    if source_type == "image":
        gkey = spec["galleryKey"]
        if gkey not in gman:
            raise KeyError(f"galleryKey '{gkey}' missing from gallery_manifest for '{raw_id}'")
        meta = gman[gkey]
        img_path = Path(meta["localPath"])
        if not img_path.exists():
            raise FileNotFoundError(f"Gallery image missing: {img_path}")
        img = Image.open(img_path).convert("RGB")
        if "bbox" in spec and spec["bbox"]:
            x0, y0, x1, y1 = [float(v) for v in spec["bbox"]]
            if max(x0, y0, x1, y1) > 1.0:
                x0, y0, x1, y1 = x0 / 100.0, y0 / 100.0, x1 / 100.0, y1 / 100.0
            w, h = img.size
            img = img.crop((int(round(x0 * w)), int(round(y0 * h)), int(round(x1 * w)), int(round(y1 * h))))
        page_num = None
    else:
        page_key = spec["pageKey"]
        if page_key not in manifest:
            raise KeyError(f"pageKey '{page_key}' missing from manifest for '{raw_id}'")
        meta = manifest[page_key]
        pdf_path = Path(meta["localPdfPath"])
        if not pdf_path.exists():
            raise FileNotFoundError(f"PDF missing: {pdf_path}")

        bbox = spec["bbox"]
        x0, y0, x1, y1 = [float(v) for v in bbox]
        if max(x0, y0, x1, y1) > 1.0:
            x0, y0, x1, y1 = x0 / 100.0, y0 / 100.0, x1 / 100.0, y1 / 100.0
        if not (0.0 <= x0 < x1 <= 1.0 and 0.0 <= y0 < y1 <= 1.0):
            raise ValueError(f"Invalid bbox for {raw_id}: {bbox}")

        doc = fitz.open(pdf_path)
        try:
            page = doc[0]
            r = page.rect
            clip = fitz.Rect(
                r.x0 + x0 * r.width,
                r.y0 + y0 * r.height,
                r.x0 + x1 * r.width,
                r.y0 + y1 * r.height,
            )
            base_dpi = 240
            scale = base_dpi / 72.0
            est_max = max(clip.width, clip.height) * scale
            if est_max > 1500:
                scale = 1500.0 / max(clip.width, clip.height)
            elif est_max < 850:
                scale = 1000.0 / max(clip.width, clip.height)

            mat = fitz.Matrix(scale, scale)
            pix = page.get_pixmap(matrix=mat, clip=clip, colorspace=fitz.csRGB, alpha=False)
            img = Image.frombytes("RGB", [pix.width, pix.height], pix.samples)
        finally:
            doc.close()
        page_num = meta.get("page")

    img = enhance_image(img, enhance_mode)

    max_dim = 1000
    if max(img.size) > max_dim:
        img.thumbnail((max_dim, max_dim), Image.Resampling.LANCZOS)

    ADS_OUT_DIR.mkdir(parents=True, exist_ok=True)
    out_path = ADS_OUT_DIR / f"{token}.webp"

    quality = 84
    img.save(out_path, "WEBP", quality=quality, method=6)
    while out_path.stat().st_size > 280_000 and quality > 62:
        quality -= 6
        img.save(out_path, "WEBP", quality=quality, method=6)

    year = int(spec.get("yearOverride", meta["year"]))
    month = int(spec.get("monthOverride", meta["month"]))
    day = spec.get("dayOverride", meta.get("day"))
    day = int(day) if day is not None else None
    date_display = spec.get("dateDisplayOverride", meta["dateDisplay"])
    sort_key = year * 10000 + month * 100 + (day if day is not None else 1)

    category = spec["category"]
    if category not in VALID_CATEGORIES:
        raise ValueError(f"Invalid category '{category}' for {raw_id}")

    return {
        "id": ad_id,
        "deck": deck,
        "image": f"assets/ads/{token}.webp",
        "year": year,
        "month": month,
        "day": day,
        "dateDisplay": date_display,
        "sortKey": sort_key,
        "title": spec["title"],
        "advertiser": spec["advertiser"],
        "category": category,
        "newspaper": spec.get("newspaperOverride", meta["newspaper"]),
        "page": page_num,
        "sourceUrl": meta["sourceUrl"],
        "clueNote": spec["clueNote"],
        "width": img.size[0],
        "height": img.size[1],
    }


def make_qa_sheets(records: list[dict], per_sheet: int = 12) -> list[Path]:
    """Build contact sheets of cropped items for strict visual QA."""
    ordered = sorted(records, key=lambda r: (r["deck"], r["sortKey"], r["id"]))
    cols = 4
    rows = math.ceil(per_sheet / cols)
    cell_w, cell_h = 340, 340
    label_h = 44
    pad = 14

    try:
        font = ImageFont.truetype("arial.ttf", 13)
        font_sm = ImageFont.truetype("arial.ttf", 12)
    except Exception:
        font = ImageFont.load_default()
        font_sm = font

    for old in CACHE_DIR.glob("qa_sheet_*.png"):
        old.unlink()

    sheets: list[Path] = []
    for i in range(0, len(ordered), per_sheet):
        batch = ordered[i : i + per_sheet]
        sheet_w = cols * cell_w + (cols + 1) * pad
        sheet_h = rows * (cell_h + label_h) + (rows + 1) * pad
        canvas = Image.new("RGB", (sheet_w, sheet_h), (230, 224, 212))
        draw = ImageDraw.Draw(canvas)

        for idx, rec in enumerate(batch):
            r = idx // cols
            c = idx % cols
            x0 = pad + c * (cell_w + pad)
            y0 = pad + r * (cell_h + label_h + pad)
            draw.rectangle(
                [x0 - 2, y0 - 2, x0 + cell_w + 2, y0 + cell_h + label_h + 2],
                fill=(255, 255, 255),
                outline=(90, 80, 70),
                width=1,
            )

            im = Image.open(ROOT / rec["image"]).convert("RGB")
            im.thumbnail((cell_w - 8, cell_h - 8), Image.Resampling.LANCZOS)
            ix = x0 + (cell_w - im.width) // 2
            iy = y0 + (cell_h - im.height) // 2
            canvas.paste(im, (ix, iy))

            line1 = f"[{rec['deck']}] {rec['year']} | {rec['id']} ({rec['dateDisplay']})"
            line2 = f"{rec['advertiser'][:30]} — {rec['title'][:28]}"
            draw.text((x0 + 6, y0 + cell_h + 4), line1, fill=(175, 30, 25), font=font)
            draw.text((x0 + 6, y0 + cell_h + 23), line2, fill=(35, 30, 25), font=font_sm)

        sheet_path = CACHE_DIR / f"qa_sheet_{len(sheets) + 1}.png"
        canvas.save(sheet_path, "PNG", optimize=True)
        sheets.append(sheet_path)
    return sheets


def main() -> None:
    if not MANIFEST_PATH.exists():
        print("Manifest missing. Run fetch_pages.py first.")
        sys.exit(1)
    if not SPECS_PATH.exists():
        print("ad_specs.json missing.")
        sys.exit(1)

    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    gman = json.loads(GALLERY_MANIFEST_PATH.read_text(encoding="utf-8")) if GALLERY_MANIFEST_PATH.exists() else {}
    specs = json.loads(SPECS_PATH.read_text(encoding="utf-8"))

    only_ids = set(sys.argv[1:]) if len(sys.argv) > 1 else None
    existing = {}
    if CATALOG_OUT_PATH.exists() and only_ids:
        for r in decode_catalog(json.loads(CATALOG_OUT_PATH.read_text(encoding="utf-8"))):
            existing[r["id"]] = r

    records = []
    for spec in specs:
        tok = opaque_token(spec["id"])
        obf_id = f"c_{tok}"
        if only_ids and spec["id"] not in only_ids and obf_id not in only_ids and obf_id in existing:
            # Ensure deck field stays synced if unchanged item
            rec = existing[obf_id]
            rec["deck"] = spec.get("deck", rec.get("deck", "ads"))
            records.append(rec)
            continue
        rec = crop_single_item(spec, manifest, gman)
        kb = (ROOT / rec["image"]).stat().st_size / 1024
        print(f"[CROP] [{rec['deck']}] {spec['id']} -> {rec['id']} ({rec['width']}x{rec['height']}, {kb:.1f} KB)")
        records.append(rec)

    # Shuffle deterministically so array order NEVER leaks chronology
    random.Random(20261223).shuffle(records)

    CATALOG_OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    CATALOG_OUT_PATH.write_text(json.dumps(encode_catalog(records), indent=2), encoding="utf-8")

    # Remove legacy plaintext data/ads.json if present
    if LEGACY_DATA_PATH.exists():
        LEGACY_DATA_PATH.unlink()
        print("[DEL legacy] data/ads.json")

    # Clean orphan & legacy ad_19*.webp files
    valid_names = {Path(r["image"]).name for r in records}
    for p in ADS_OUT_DIR.glob("*.webp"):
        if p.name not in valid_names:
            p.unlink()
            print(f"[DEL orphan/legacy] {p.name}")

    sheets = make_qa_sheets(records)
    print(f"Wrote {len(records)} shuffled, encoded records to data/catalog.json and {len(sheets)} QA sheets.")


if __name__ == "__main__":
    main()
