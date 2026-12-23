#!/usr/bin/env python3
"""Fetch archival newspaper inner pages from spartahistory.org and render
medium-res PNG inspection sheets with a 0-100% X/Y coordinate grid overlay.
"""
from __future__ import annotations

import argparse
import html
import json
import random
import re
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

import fitz  # PyMuPDF
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
CACHE_DIR = ROOT / ".cache"
PDF_DIR = CACHE_DIR / "pdfs"
GRID_DIR = CACHE_DIR / "grid"
MANIFEST_PATH = CACHE_DIR / "pages_manifest.json"

BASE_URL = "https://spartahistory.org/newspaper_splits/"
SENTINEL_URL = BASE_URL + "The%20Sentinel%20Leader/"
NKL_URL = BASE_URL + "North%20Kent%20Leader/"

USER_AGENT = "SpartaAdLinesArchivalCurator/1.0 (https://shangle.me/ad-lines/)"

MONTH_NAMES = [
    "", "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
]

DEFAULT_TARGETS = [
    # 1900s
    {"key": "1906", "paper": "sentinel", "year": 1906},
    {"key": "1907", "paper": "sentinel", "year": 1907},
    {"key": "1908", "paper": "sentinel", "year": 1908},
    {"key": "1909", "paper": "sentinel", "year": 1909},
    # 1910s
    {"key": "1910", "paper": "sentinel", "year": 1910},
    {"key": "1911", "paper": "sentinel", "year": 1911},
    {"key": "1912", "paper": "sentinel", "year": 1912},
    {"key": "1914", "paper": "sentinel", "year": 1914},
    {"key": "1916", "paper": "sentinel", "year": 1916},
    {"key": "1918", "paper": "sentinel", "year": 1918},
    {"key": "1919", "paper": "sentinel", "year": 1919},
    # 1920s
    {"key": "1921", "paper": "sentinel", "year": 1921},
    {"key": "1923", "paper": "sentinel", "year": 1923},
    {"key": "1925", "paper": "sentinel", "year": 1925},
    {"key": "1926", "paper": "sentinel", "year": 1926},
    {"key": "1928", "paper": "sentinel", "year": 1928},
    {"key": "1929", "paper": "sentinel", "year": 1929},
    # 1930s
    {"key": "1930", "paper": "sentinel", "year": 1930},
    {"key": "1932", "paper": "sentinel", "year": 1932},
    {"key": "1934", "paper": "sentinel", "year": 1934},
    {"key": "1936", "paper": "sentinel", "year": 1936},
    {"key": "1938", "paper": "sentinel", "year": 1938},
    {"key": "1939", "paper": "sentinel", "year": 1939},
    # 1940s
    {"key": "1940", "paper": "sentinel", "year": 1940},
    {"key": "1942", "paper": "sentinel", "year": 1942},
    {"key": "1944", "paper": "sentinel", "year": 1944},
    {"key": "1946", "paper": "sentinel", "year": 1946},
    {"key": "1948", "paper": "sentinel", "year": 1948},
    {"key": "1949", "paper": "sentinel", "year": 1949},
    # 1950s
    {"key": "1950", "paper": "sentinel", "year": 1950},
    {"key": "1952", "paper": "sentinel", "year": 1952},
    {"key": "1954", "paper": "sentinel", "year": 1954},
    {"key": "1956", "paper": "sentinel", "year": 1956},
    {"key": "1958", "paper": "sentinel", "year": 1958},
    {"key": "1959", "paper": "sentinel", "year": 1959},
    # 1960s
    {"key": "1960", "paper": "sentinel", "year": 1960},
    {"key": "1962", "paper": "sentinel", "year": 1962},
    {"key": "1964", "paper": "sentinel", "year": 1964},
    {"key": "1966", "paper": "sentinel", "year": 1966},
    {"key": "1968", "paper": "sentinel", "year": 1968},
    {"key": "1969", "paper": "sentinel", "year": 1969},
    # 1970s
    {"key": "1970", "paper": "sentinel", "year": 1970},
    {"key": "1971", "paper": "sentinel", "year": 1971},
    {"key": "1977_01", "paper": "nkl", "year": 1977, "month_dir": "01_1977"},
    {"key": "1977_07", "paper": "nkl", "year": 1977, "month_dir": "07_1977"},
    {"key": "1977_10", "paper": "nkl", "year": 1977, "month_dir": "10_1977"},
    {"key": "1978_01", "paper": "nkl", "year": 1978, "month_dir": "01_1978"},
    {"key": "1978_07", "paper": "nkl", "year": 1978, "month_dir": "07_1978"},
    {"key": "1978_10", "paper": "nkl", "year": 1978, "month_dir": "10_1978"},
]


def http_get(url: str, timeout: int = 30) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()


def list_dir_hrefs(dir_url: str) -> list[str]:
    raw = http_get(dir_url).decode("utf-8", errors="replace")
    hrefs = re.findall(r'href="([^"]+)"', raw, flags=re.IGNORECASE)
    out = []
    for h in hrefs:
        h = html.unescape(h)
        if h.startswith("?") or h.startswith("/") or h.startswith("http"):
            continue
        out.append(h)
    return out


def parse_pdf_meta(filename_decoded: str, newspaper: str, fallback_year: int) -> dict:
    """Parse month, day, year, page number from Sentinel Leader or NKL PDF filenames."""
    # Example 1: The Sentinel Leader - 08_1906 - Page 2 .pdf
    # Example 2: The Sentinel Leader - 01-06-1965 - Page 2.pdf
    # Example 3: North Kent Leader - 01-12-1977 - Page 2.pdf
    year = fallback_year
    month = 1
    day = None
    page = None

    m_full = re.search(r'(\d{2})-(\d{2})-(\d{4})', filename_decoded)
    m_my = re.search(r'(\d{2})_(\d{4})', filename_decoded)
    if m_full:
        month = int(m_full.group(1))
        day = int(m_full.group(2))
        year = int(m_full.group(3))
    elif m_my:
        month = int(m_my.group(1))
        year = int(m_my.group(2))

    m_page = re.search(r'Page\s*(\d+)', filename_decoded, flags=re.IGNORECASE)
    if m_page:
        page = int(m_page.group(1))

    if month < 1 or month > 12:
        month = 1
    month_name = MONTH_NAMES[month]
    if day is not None:
        date_display = f"{month_name} {day}, {year}"
    else:
        date_display = f"{month_name} {year}"

    return {
        "newspaper": newspaper,
        "year": year,
        "month": month,
        "day": day,
        "dateDisplay": date_display,
        "page": page,
        "filename": filename_decoded,
    }


def render_grid_png(pdf_path: Path, grid_path: Path, target_width: int = 1100, label_prefix: str = "") -> tuple[int, int]:
    """Render first page of PDF at ~target_width with 0-100% X/Y grid overlay."""
    doc = fitz.open(pdf_path)
    try:
        page = doc[0]
        rect = page.rect
        zoom = target_width / max(rect.width, 1.0)
        mat = fitz.Matrix(zoom, zoom)
        pix = page.get_pixmap(matrix=mat, colorspace=fitz.csRGB, alpha=False)
        img = Image.frombytes("RGB", [pix.width, pix.height], pix.samples)
    finally:
        doc.close()

    w, h = img.size
    overlay = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(overlay)

    try:
        font = ImageFont.truetype("arial.ttf", 14)
        font_sm = ImageFont.truetype("arial.ttf", 12)
    except Exception:
        font = ImageFont.load_default()
        font_sm = font

    # Minor 5% lines
    for pct in range(5, 100, 10):
        x = int(round(w * pct / 100.0))
        y = int(round(h * pct / 100.0))
        draw.line([(x, 0), (x, h)], fill=(0, 110, 200, 65), width=1)
        draw.line([(0, y), (w, y)], fill=(200, 40, 40, 65), width=1)

    # Major 10% lines + labels
    for pct in range(0, 101, 10):
        x = min(w - 1, int(round(w * pct / 100.0)))
        y = min(h - 1, int(round(h * pct / 100.0)))
        draw.line([(x, 0), (x, h)], fill=(0, 80, 190, 150), width=2)
        draw.line([(0, y), (w, y)], fill=(195, 25, 25, 150), width=2)

        if 0 < pct < 100:
            tx = f"{pct}"
            # Top & bottom X labels
            for ly in (4, h - 22):
                draw.rectangle([x - 13, ly, x + 13, ly + 17], fill=(255, 255, 255, 225), outline=(0, 80, 190, 220))
                draw.text((x - 9, ly + 1), tx, fill=(0, 60, 170, 255), font=font_sm)
            # Left & right Y labels
            for lx in (4, w - 30):
                draw.rectangle([lx, y - 9, lx + 26, y + 9], fill=(255, 255, 255, 225), outline=(195, 25, 25, 220))
                draw.text((lx + 4, y - 7), tx, fill=(175, 20, 20, 255), font=font_sm)

    if label_prefix:
        draw.rectangle([38, 4, min(w - 40, 560), 28], fill=(20, 20, 20, 210))
        draw.text((46, 8), label_prefix, fill=(255, 240, 180, 255), font=font)

    combined = Image.alpha_composite(img.convert("RGBA"), overlay).convert("RGB")
    grid_path.parent.mkdir(parents=True, exist_ok=True)
    combined.save(grid_path, "PNG", optimize=True)
    return w, h


def load_manifest() -> dict:
    if MANIFEST_PATH.exists():
        return json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    return {}


def save_manifest(manifest: dict) -> None:
    MANIFEST_PATH.parent.mkdir(parents=True, exist_ok=True)
    MANIFEST_PATH.write_text(json.dumps(manifest, indent=2), encoding="utf-8")


def choose_candidates(hrefs: list[str], preferred_pages: tuple[int, ...] = (2, 3, 4, 5, 6, 7), attempt_offset: int = 0) -> list[str]:
    pdfs = [h for h in hrefs if urllib.parse.unquote(h).lower().endswith(".pdf")]
    if not pdfs:
        return []

    scored: list[tuple[int, int, str]] = []
    for h in pdfs:
        dec = urllib.parse.unquote(h)
        m = re.search(r'Page\s*(\d+)', dec, flags=re.IGNORECASE)
        p = int(m.group(1)) if m else 99
        if p in preferred_pages:
            rank = 0
        elif p >= 2:
            rank = 1
        else:
            rank = 2  # Avoid Page 1 front pages when inner pages exist
        scored.append((rank, p, h))

    # Group inner pages nicely and spread selection across months/issues
    inner = [x for x in scored if x[0] == 0]
    if not inner:
        inner = [x for x in scored if x[0] == 1]
    if not inner:
        inner = scored

    # Deterministic spread so we get different pages/months on retry
    rng = random.Random(1906 + attempt_offset * 97)
    pool = inner[:]
    rng.shuffle(pool)
    # Sort preferred slightly so we grab clean inner pages (2..6) first while keeping diversity
    return [x[2] for x in pool]


def fetch_target(target: dict, manifest: dict, attempt_offset: int = 0, force: bool = False, extra_slot: str | None = None) -> bool:
    key = extra_slot or target["key"]
    if key in manifest and not force:
        gp = Path(manifest[key]["gridPngPath"])
        if gp.exists():
            print(f"[SKIP] {key} already fetched")
            return True

    paper = target["paper"]
    year = target["year"]

    if paper == "sentinel":
        dir_url = f"{SENTINEL_URL}{year}/"
        newspaper_name = "The Sentinel Leader"
    else:
        month_dir = target["month_dir"]
        dir_url = f"{NKL_URL}{year}/{month_dir}/"
        newspaper_name = "North Kent Leader"

    try:
        hrefs = list_dir_hrefs(dir_url)
    except Exception as e:
        print(f"[ERR] {key} dir listing {dir_url}: {e}")
        return False

    # If flat folder contains subdirs (unlikely except 1901), dive into first non-empty
    pdfs = [h for h in hrefs if urllib.parse.unquote(h).lower().endswith(".pdf")]
    if not pdfs:
        subdirs = [h for h in hrefs if h.endswith("/")]
        for sd in subdirs:
            sub_url = urllib.parse.urljoin(dir_url, sd)
            try:
                sub_hrefs = list_dir_hrefs(sub_url)
                sub_pdfs = [h for h in sub_hrefs if urllib.parse.unquote(h).lower().endswith(".pdf")]
                if sub_pdfs:
                    dir_url = sub_url
                    hrefs = sub_hrefs
                    break
            except Exception:
                continue

    already_urls = {v.get("sourceUrl") for v in manifest.values()}
    candidates = choose_candidates(hrefs, attempt_offset=attempt_offset + hash(key) % 13)
    if not candidates:
        print(f"[ERR] {key} no PDFs found in {dir_url}")
        return False

    # Try candidates until one downloads cleanly and renders a valid non-blank page
    for cand in candidates[:6]:
        source_url = urllib.parse.urljoin(dir_url, cand)
        if source_url in already_urls and not force:
            continue
        decoded = urllib.parse.unquote(cand)
        meta = parse_pdf_meta(decoded, newspaper_name, year)
        pdf_path = PDF_DIR / f"{key}.pdf"
        grid_path = GRID_DIR / f"{key}.png"

        try:
            data = http_get(source_url, timeout=45)
            if len(data) < 40_000:
                print(f"[WARN] {key} skipped tiny PDF ({len(data)} B): {decoded}")
                continue
            pdf_path.write_bytes(data)

            # Verify PDF opens & has pages
            doc = fitz.open(pdf_path)
            ok = len(doc) > 0 and doc[0].rect.width > 100 and doc[0].rect.height > 100
            doc.close()
            if not ok:
                print(f"[WARN] {key} invalid PDF dims: {decoded}")
                continue

            label = f"{key} | {newspaper_name} | {meta['dateDisplay']} | p.{meta['page']}"
            w, h = render_grid_png(pdf_path, grid_path, target_width=1100, label_prefix=label)

            manifest[key] = {
                "key": key,
                "baseYear": year,
                **meta,
                "sourceUrl": source_url,
                "localPdfPath": str(pdf_path),
                "gridPngPath": str(grid_path),
                "pdfBytes": len(data),
                "gridWidth": w,
                "gridHeight": h,
                "attemptOffset": attempt_offset,
            }
            save_manifest(manifest)
            print(f"[OK] {key}: {meta['dateDisplay']} p.{meta['page']} ({len(data)//1024} KB)")
            time.sleep(0.15)
            return True
        except Exception as e:
            print(f"[WARN] {key} failed {decoded}: {e}")
            continue

    print(f"[ERR] {key} exhausted candidates")
    return False


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--keys", nargs="*", help="Only fetch these target keys")
    parser.add_argument("--retry-year", type=str, help="Fetch an alternate page for a key (e.g. 1934 or 1977_01)")
    parser.add_argument("--add-alt", action="store_true", help="Save retry under <key>_b instead of overwriting")
    parser.add_argument("--offset", type=int, default=1, help="Seed offset for retry")
    args = parser.parse_args()

    PDF_DIR.mkdir(parents=True, exist_ok=True)
    GRID_DIR.mkdir(parents=True, exist_ok=True)
    manifest = load_manifest()

    if args.retry_year:
        target = next((t for t in DEFAULT_TARGETS if t["key"] == args.retry_year), None)
        if target is None:
            # Synthesize a Sentinel Leader target for any year requested
            y = int(args.retry_year[:4])
            target = {"key": args.retry_year, "paper": "sentinel", "year": y}
        slot = f"{target['key']}_b{args.offset}" if args.add_alt else target["key"]
        prev_offset = manifest.get(target["key"], {}).get("attemptOffset", 0)
        ok = fetch_target(target, manifest, attempt_offset=prev_offset + args.offset, force=True, extra_slot=slot)
        sys.exit(0 if ok else 1)

    targets = DEFAULT_TARGETS
    if args.keys:
        want = set(args.keys)
        targets = [t for t in DEFAULT_TARGETS if t["key"] in want]
        missing = want - {t["key"] for t in targets}
        for m in sorted(missing):
            if re.match(r"^\d{4}$", m):
                targets.append({"key": m, "paper": "sentinel", "year": int(m)})

    ok_count = 0
    for t in targets:
        if fetch_target(t, manifest):
            ok_count += 1
    print(f"Done: {ok_count}/{len(targets)} targets ready. Manifest has {len(manifest)} entries.")


if __name__ == "__main__":
    main()
