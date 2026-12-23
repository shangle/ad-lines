#!/usr/bin/env python3
"""Crop high-res display ads from archival PDFs using scripts/ad_specs.json,
generate optimized WebP files + data/ads.json + QA contact sheets.
"""
from __future__ import annotations

import json
import math
import sys
from pathlib import Path

import fitz  # PyMuPDF
from PIL import Image, ImageDraw, ImageFont, ImageOps

ROOT = Path(__file__).resolve().parent.parent
CACHE_DIR = ROOT / ".cache"
MANIFEST_PATH = CACHE_DIR / "pages_manifest.json"
SPECS_PATH = ROOT / "scripts" / "ad_specs.json"
ADS_OUT_DIR = ROOT / "assets" / "ads"
DATA_OUT_PATH = ROOT / "data" / "ads.json"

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


def gentle_enhance(img: Image.Image) -> Image.Image:
    """Apply gentle archival contrast while keeping authentic newsprint tone."""
    gray = img.convert("L")
    # Mild percentile autocontrast so faint ink reads clearly without crushing halftones
    enhanced = ImageOps.autocontrast(gray, cutoff=(0.5, 0.5))
    # Blend slightly with a warm archival newsprint tint (very subtle, authentic look)
    # Dark ink stays deep charcoal, paper stays warm off-white #F6F1E5
    rgb = ImageOps.colorize(
        enhanced,
        black=(24, 21, 18),
        white=(246, 241, 229),
    )
    return rgb


def crop_single_ad(spec: dict, manifest: dict) -> dict:
    ad_id = spec["id"]
    page_key = spec["pageKey"]
    if page_key not in manifest:
        raise KeyError(f"pageKey '{page_key}' missing from manifest for ad '{ad_id}'")
    meta = manifest[page_key]
    pdf_path = Path(meta["localPdfPath"])
    if not pdf_path.exists():
        raise FileNotFoundError(f"PDF missing: {pdf_path}")

    bbox = spec["bbox"]
    x0, y0, x1, y1 = [float(v) for v in bbox]
    # Normalize if given as 0..100 percentages
    if max(x0, y0, x1, y1) > 1.0:
        x0, y0, x1, y1 = x0 / 100.0, y0 / 100.0, x1 / 100.0, y1 / 100.0
    if not (0.0 <= x0 < x1 <= 1.0 and 0.0 <= y0 < y1 <= 1.0):
        raise ValueError(f"Invalid bbox for {ad_id}: {bbox}")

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
        # Render clipped region at high DPI, capped so max dim ~1000px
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

    img = gentle_enhance(img)

    max_dim = 1000
    if max(img.size) > max_dim:
        img.thumbnail((max_dim, max_dim), Image.Resampling.LANCZOS)

    ADS_OUT_DIR.mkdir(parents=True, exist_ok=True)
    out_path = ADS_OUT_DIR / f"{ad_id}.webp"

    quality = 84
    img.save(out_path, "WEBP", quality=quality, method=6)
    # Keep file comfortably under 300 KB
    while out_path.stat().st_size > 280_000 and quality > 62:
        quality -= 6
        img.save(out_path, "WEBP", quality=quality, method=6)

    year = int(meta["year"])
    month = int(meta["month"])
    day = int(meta["day"]) if meta.get("day") is not None else None
    sort_key = year * 10000 + month * 100 + (day if day is not None else 1)

    category = spec["category"]
    if category not in VALID_CATEGORIES:
        raise ValueError(f"Invalid category '{category}' for {ad_id}")

    return {
        "id": ad_id,
        "image": f"assets/ads/{ad_id}.webp",
        "year": year,
        "month": month,
        "day": day,
        "dateDisplay": meta["dateDisplay"],
        "sortKey": sort_key,
        "title": spec["title"],
        "advertiser": spec["advertiser"],
        "category": category,
        "newspaper": meta["newspaper"],
        "page": meta["page"],
        "sourceUrl": meta["sourceUrl"],
        "clueNote": spec["clueNote"],
        "width": img.size[0],
        "height": img.size[1],
    }


def make_qa_sheets(records: list[dict], per_sheet: int = 12) -> list[Path]:
    """Build contact sheets of cropped ads for strict visual QA."""
    cols = 4
    rows = math.ceil(per_sheet / cols)
    cell_w, cell_h = 340, 340
    label_h = 44
    pad = 14

    try:
        font = ImageFont.truetype("arial.ttf", 14)
        font_sm = ImageFont.truetype("arial.ttf", 12)
    except Exception:
        font = ImageFont.load_default()
        font_sm = font

    # Remove old qa sheets
    for old in CACHE_DIR.glob("qa_sheet_*.png"):
        old.unlink()

    sheets: list[Path] = []
    for i in range(0, len(records), per_sheet):
        batch = records[i : i + per_sheet]
        sheet_w = cols * cell_w + (cols + 1) * pad
        sheet_h = rows * (cell_h + label_h) + (rows + 1) * pad
        canvas = Image.new("RGB", (sheet_w, sheet_h), (230, 224, 212))
        draw = ImageDraw.Draw(canvas)

        for idx, rec in enumerate(batch):
            r = idx // cols
            c = idx % cols
            x0 = pad + c * (cell_w + pad)
            y0 = pad + r * (cell_h + label_h + pad)
            draw.rectangle([x0 - 2, y0 - 2, x0 + cell_w + 2, y0 + cell_h + label_h + 2], fill=(255, 255, 255), outline=(90, 80, 70), width=1)

            im_path = ROOT / rec["image"]
            im = Image.open(im_path).convert("RGB")
            im.thumbnail((cell_w - 8, cell_h - 8), Image.Resampling.LANCZOS)
            ix = x0 + (cell_w - im.width) // 2
            iy = y0 + (cell_h - im.height) // 2
            canvas.paste(im, (ix, iy))

            line1 = f"{rec['id']}  |  {rec['year']} ({rec['dateDisplay']})"
            line2 = f"{rec['advertiser'][:34]} — {rec['title'][:26]}"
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
    specs = json.loads(SPECS_PATH.read_text(encoding="utf-8"))

    # Optional subset of IDs passed as CLI args for fast re-cropping
    only_ids = set(sys.argv[1:]) if len(sys.argv) > 1 else None

    existing = {}
    if DATA_OUT_PATH.exists() and only_ids:
        for r in json.loads(DATA_OUT_PATH.read_text(encoding="utf-8")):
            existing[r["id"]] = r

    records = []
    for spec in specs:
        if only_ids and spec["id"] not in only_ids and spec["id"] in existing:
            records.append(existing[spec["id"]])
            continue
        rec = crop_single_ad(spec, manifest)
        kb = (ROOT / rec["image"]).stat().st_size / 1024
        print(f"[CROP] {rec['id']} ({rec['year']}) -> {rec['width']}x{rec['height']} ({kb:.1f} KB)")
        records.append(rec)

    records.sort(key=lambda r: (r["sortKey"], r["id"]))
    DATA_OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    DATA_OUT_PATH.write_text(json.dumps(records, indent=2), encoding="utf-8")

    # Clean orphan webp files
    valid_names = {Path(r["image"]).name for r in records}
    for p in ADS_OUT_DIR.glob("*.webp"):
        if p.name not in valid_names:
            p.unlink()
            print(f"[DEL orphan] {p.name}")

    sheets = make_qa_sheets(records)
    print(f"Wrote {len(records)} records to data/ads.json and {len(sheets)} QA contact sheets.")


if __name__ == "__main__":
    main()
