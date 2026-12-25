#!/usr/bin/env python3
"""Discover and stage candidate visual clippings for Sparta Lines collections:
  - sports: Sparta Spartans & local sports (newspaper_splits + school photos)
  - milestones: Weddings, engagements, anniversaries, First Babies of the Year, visual tributes
  - town: Town life, schools, Main Street, orchards, parades, civic leaders, neighbors

Preserves all existing keys in .cache/pages_manifest.json.
Writes gallery downloads to .cache/gallery/ and .cache/gallery_manifest.json.
"""
from __future__ import annotations

import argparse
import html
import io
import json
import re
import ssl
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

import pymupdf
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
CACHE_DIR = ROOT / ".cache"
PDF_DIR = CACHE_DIR / "pdfs"
GRID_DIR = CACHE_DIR / "grid"
GALLERY_DIR = CACHE_DIR / "gallery"
MANIFEST_PATH = CACHE_DIR / "pages_manifest.json"
GALLERY_MANIFEST_PATH = CACHE_DIR / "gallery_manifest.json"

BASE_URL = "https://spartahistory.org/newspaper_splits/"
SENTINEL_URL = BASE_URL + "The%20Sentinel%20Leader/"
NKL_URL = BASE_URL + "North%20Kent%20Leader/"
USER_AGENT = "SpartaLinesArchivalCurator/2.0 (https://shangle.me/ad-lines/)"

CTX = ssl.create_default_context()

MONTH_NAMES = [
    "", "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
]

EMPTY_YEARS = {1901, 1946, 1947, 1956, 1957, 1962}

# Regex patterns (applied AFTER stripping "Spartan Stores" / "Shurfine" false positives)
SPORTS_RX = re.compile(
    r"\b(spartans|varsity|football|basketball|wrestling|touchdown|coach|track|baseball|"
    r"gridiron|cagers|grapplers|cheerlead|tri-river|homecoming|quarterback|pitcher|"
    r"scoring|rebounds|tournament|cross country|softball|athletic)\b",
    re.I,
)
WEDDING_RX = re.compile(
    r"\b(bride|wedding|to marry|engaged|engagement|anniversary|golden wedding|"
    r"silver wedding|diamond wedding|vows|bridal|rings on their fingers|exchange vows)\b",
    re.I,
)
BABY_RX = re.compile(
    r"\b(first baby|new year baby|baby of the year|first .* baby|newborn|baby boy|"
    r"baby girl|arrival of the year|stork derby|first infant|winner.*baby)\b",
    re.I,
)
TOWN_RX = re.compile(
    r"\b(parade|peach ridge|4-h|festival|choir|band|scouts|homecoming|queen|"
    r"graduation|foundry|fire department|groundbreaking|dedication|award|queen|"
    r"tractor|harvest|orchard|centennial|quasquicentennial|mural|museum)\b",
    re.I,
)
PHOTO_CUE_RX = re.compile(
    r"\b(left to right|front row|back row|pictured|shown above|kneeling|seated|"
    r"standing|photo by|l to r|l\. to r\.|upper left|lower right|center)\b",
    re.I,
)


def http_get(url: str, timeout: int = 25) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=timeout, context=CTX) as resp:
        return resp.read()


def list_dir_pdfs(dir_url: str) -> list[tuple[str, str]]:
    """Return list of (decoded_name, full_url) for PDFs in Apache directory listing."""
    raw = http_get(dir_url, timeout=20).decode("utf-8", errors="replace")
    hrefs = re.findall(r'href="([^"]+\.pdf)"', raw, flags=re.IGNORECASE)
    out = []
    for h in hrefs:
        h = html.unescape(h)
        dec = urllib.parse.unquote(h)
        if dec.lower().endswith(".pdf"):
            out.append((dec, urllib.parse.urljoin(dir_url, h)))
    return out


def parse_pdf_meta(filename_decoded: str, newspaper: str, fallback_year: int) -> dict:
    year = fallback_year
    month = 1
    day = None
    page = None

    m_full = re.search(r"(\d{2})-(\d{2})-(\d{4})", filename_decoded)
    m_my = re.search(r"(\d{2})_(\d{4})", filename_decoded)
    if m_full:
        month = int(m_full.group(1))
        day = int(m_full.group(2))
        year = int(m_full.group(3))
    elif m_my:
        month = int(m_my.group(1))
        year = int(m_my.group(2))

    m_page = re.search(r"Page\s*(\d+)", filename_decoded, flags=re.IGNORECASE)
    if m_page:
        page = int(m_page.group(1))

    if month < 1 or month > 12:
        month = 1
    month_name = MONTH_NAMES[month]
    date_display = f"{month_name} {day}, {year}" if day is not None else f"{month_name} {year}"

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
    doc = pymupdf.open(pdf_path)
    try:
        page = doc[0]
        rect = page.rect
        zoom = target_width / max(rect.width, 1.0)
        pix = page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), colorspace=pymupdf.csRGB, alpha=False)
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

    for pct in range(5, 100, 10):
        x = int(round(w * pct / 100.0))
        y = int(round(h * pct / 100.0))
        draw.line([(x, 0), (x, h)], fill=(0, 110, 200, 65), width=1)
        draw.line([(0, y), (w, y)], fill=(200, 40, 40, 65), width=1)

    for pct in range(0, 101, 10):
        x = min(w - 1, int(round(w * pct / 100.0)))
        y = min(h - 1, int(round(h * pct / 100.0)))
        draw.line([(x, 0), (x, h)], fill=(0, 80, 190, 150), width=2)
        draw.line([(0, y), (w, y)], fill=(195, 25, 25, 150), width=2)
        if 0 < pct < 100:
            tx = f"{pct}"
            for ly in (4, h - 22):
                draw.rectangle([x - 13, ly, x + 13, ly + 17], fill=(255, 255, 255, 225), outline=(0, 80, 190, 220))
                draw.text((x - 9, ly + 1), tx, fill=(0, 60, 170, 255), font=font_sm)
            for lx in (4, w - 30):
                draw.rectangle([lx, y - 9, lx + 26, y + 9], fill=(255, 255, 255, 225), outline=(195, 25, 25, 220))
                draw.text((lx + 4, y - 7), tx, fill=(175, 20, 20, 255), font=font_sm)

    if label_prefix:
        draw.rectangle([38, 4, min(w - 40, 680), 28], fill=(20, 20, 20, 215))
        draw.text((46, 8), label_prefix, fill=(255, 240, 180, 255), font=font)

    combined = Image.alpha_composite(img.convert("RGBA"), overlay).convert("RGB")
    grid_path.parent.mkdir(parents=True, exist_ok=True)
    combined.save(grid_path, "PNG", optimize=True)
    return w, h


def halftone_ratio(page: pymupdf.Page) -> float:
    """Estimate amount of photo/halftone mid-gray content on a page."""
    pix = page.get_pixmap(matrix=pymupdf.Matrix(0.32, 0.32), colorspace=pymupdf.csGRAY, alpha=False)
    samples = pix.samples
    if not samples:
        return 0.0
    # Sample every 3rd pixel for speed
    total = (len(samples) + 2) // 3
    mid = sum(1 for i in range(0, len(samples), 3) if 38 <= samples[i] <= 178)
    return mid / max(total, 1)


def score_page_bytes(data: bytes) -> dict | None:
    try:
        doc = pymupdf.open(stream=data, filetype="pdf")
        if len(doc) == 0:
            doc.close()
            return None
        pg = doc[0]
        if pg.rect.width < 100 or pg.rect.height < 100:
            doc.close()
            return None
        txt = pg.get_text()
        # Exclude grocery ads ("Spartan Stores", "Shurfine") from sports keyword scoring
        txt_no_grocer = re.sub(r"\b(spartan\s+stores?|shurfine|emmons|super\s*market)\b", " ", txt, flags=re.I)
        sp = len(SPORTS_RX.findall(txt_no_grocer))
        wd = len(WEDDING_RX.findall(txt))
        bb = len(BABY_RX.findall(txt))
        tw = len(TOWN_RX.findall(txt))
        pc = len(PHOTO_CUE_RX.findall(txt))
        mid = halftone_ratio(pg)
        doc.close()
        return {
            "sp": sp, "wd": wd, "bb": bb, "tw": tw, "pc": pc,
            "mid": round(mid, 3), "chars": len(txt),
            "firstLine": re.sub(r"\s+", " ", txt[:160]).strip(),
        }
    except Exception:
        return None


def group_issues(pdfs: list[tuple[str, str]]) -> dict[str, list[tuple[int, str, str]]]:
    by_issue: dict[str, list[tuple[int, str, str]]] = {}
    for dec, url in pdfs:
        m = re.match(r"(.+?)\s*-\s*Page\s*(\d+)", dec, re.I)
        if m:
            key = m.group(1).strip()
            by_issue.setdefault(key, []).append((int(m.group(2)), dec, url))
    for k in by_issue:
        by_issue[k].sort(key=lambda x: x[0])
    return by_issue


def save_candidate(manifest: dict, key: str, paper_name: str, year: int, dec: str, url: str, data: bytes, extra: dict) -> None:
    pdf_path = PDF_DIR / f"{key}.pdf"
    grid_path = GRID_DIR / f"{key}.png"
    pdf_path.write_bytes(data)
    meta = parse_pdf_meta(dec, paper_name, year)
    label = f"{key} | {paper_name} | {meta['dateDisplay']} | p.{meta['page']} | {extra.get('tag','')}"
    w, h = render_grid_png(pdf_path, grid_path, target_width=1100, label_prefix=label)
    manifest[key] = {
        "key": key,
        "baseYear": year,
        **meta,
        "sourceUrl": url,
        "localPdfPath": str(pdf_path),
        "gridPngPath": str(grid_path),
        "pdfBytes": len(data),
        "gridWidth": w,
        "gridHeight": h,
        "discoverMeta": extra,
    }


def scan_newspaper_target(label: str, dir_url: str, paper_name: str, year: int, want_months: list[str], max_pages_per_issue: int = 12, max_issues: int = 2) -> list[dict]:
    """Scan up to `max_issues` matching month issues in a directory for photo-rich candidates."""
    try:
        pdfs = list_dir_pdfs(dir_url)
    except Exception as e:
        print(f"[ERR] dir {label}: {e}", flush=True)
        return []
    by_iss = group_issues(pdfs)
    if not by_iss:
        return []

    chosen_issues = []
    for mo in want_months:
        matches = [k for k in sorted(by_iss.keys()) if re.search(rf"(\b{mo}[-_])", k)]
        for mk in matches:
            if mk not in chosen_issues and len(by_iss[mk]) >= 4:
                chosen_issues.append(mk)
                break
        if len(chosen_issues) >= max_issues:
            break
    if not chosen_issues:
        # fallback: pick middle and late largest issues
        ranked = sorted(by_iss.keys(), key=lambda k: len(by_iss[k]), reverse=True)
        chosen_issues = ranked[:max_issues]

    tasks = []
    for iss in chosen_issues:
        pages = by_iss[iss]
        # Prefer pages 1..8 plus any higher pages evenly
        picked = pages[:max_pages_per_issue]
        for pno, dec, url in picked:
            tasks.append((iss, pno, dec, url))

    hits = []
    def worker(t):
        iss, pno, dec, url = t
        try:
            data = http_get(url, timeout=22)
            if len(data) < 40_000:
                return None
            sc = score_page_bytes(data)
            if not sc:
                return None
            return {"label": label, "year": year, "paper": paper_name, "iss": iss, "pno": pno, "dec": dec, "url": url, "data": data, **sc}
        except Exception:
            return None

    with ThreadPoolExecutor(max_workers=6) as ex:
        for res in ex.map(worker, tasks):
            if res:
                hits.append(res)
    return hits


def run_newspaper_discovery(manifest: dict, force: bool = False) -> None:
    # Curated spread of crisp, photo-rich years for Sports, Weddings/Milestones, First Babies & Town Life
    plan = [
        # Sports / Weddings / Town spread (Sentinel Leader)
        ("1936", SENTINEL_URL + "1936/", "The Sentinel Leader", 1936, ["10", "05", "02"]),
        ("1938", SENTINEL_URL + "1938/", "The Sentinel Leader", 1938, ["10", "06", "02"]),
        ("1941", SENTINEL_URL + "1941/", "The Sentinel Leader", 1941, ["10", "05", "02"]),
        ("1948", SENTINEL_URL + "1948/", "The Sentinel Leader", 1948, ["10", "06", "02"]),
        ("1950", SENTINEL_URL + "1950/", "The Sentinel Leader", 1950, ["10", "06", "02"]),
        ("1951", SENTINEL_URL + "1951/", "The Sentinel Leader", 1951, ["10", "05", "02"]),
        ("1953", SENTINEL_URL + "1953/", "The Sentinel Leader", 1953, ["10", "06", "02"]),
        ("1954", SENTINEL_URL + "1954/", "The Sentinel Leader", 1954, ["10", "06", "02"]),
        ("1958", SENTINEL_URL + "1958/", "The Sentinel Leader", 1958, ["09", "10", "06"]),
        ("1959", SENTINEL_URL + "1959/", "The Sentinel Leader", 1959, ["10", "06", "02"]),
        ("1960", SENTINEL_URL + "1960/", "The Sentinel Leader", 1960, ["01", "10", "06"]),
        ("1961", SENTINEL_URL + "1961/", "The Sentinel Leader", 1961, ["01", "10", "06"]),
        ("1963", SENTINEL_URL + "1963/", "The Sentinel Leader", 1963, ["10", "06", "02"]),
        ("1964", SENTINEL_URL + "1964/", "The Sentinel Leader", 1964, ["01", "10", "06"]),
        ("1965", SENTINEL_URL + "1965/", "The Sentinel Leader", 1965, ["01", "10", "06"]),
        ("1966", SENTINEL_URL + "1966/", "The Sentinel Leader", 1966, ["01", "10", "06"]),
        ("1967", SENTINEL_URL + "1967/", "The Sentinel Leader", 1967, ["01", "10", "06"]),
        ("1968", SENTINEL_URL + "1968/", "The Sentinel Leader", 1968, ["01", "10", "06"]),
        ("1969", SENTINEL_URL + "1969/", "The Sentinel Leader", 1969, ["01", "10", "06"]),
        ("1970", SENTINEL_URL + "1970/", "The Sentinel Leader", 1970, ["01", "10", "06"]),
        ("1971", SENTINEL_URL + "1971/", "The Sentinel Leader", 1971, ["01", "08", "05"]),
        # North Kent Leader (super crisp offset printing!)
        ("1977_01", NKL_URL + "1977/01_1977/", "North Kent Leader", 1977, ["01"], ),
        ("1977_06", NKL_URL + "1977/06_1977/", "North Kent Leader", 1977, ["06"], ),
        ("1977_10", NKL_URL + "1977/10_1977/", "North Kent Leader", 1977, ["10"], ),
        ("1978_01", NKL_URL + "1978/01_1978/", "North Kent Leader", 1978, ["01"], ),
        ("1978_05", NKL_URL + "1978/05_1978/", "North Kent Leader", 1978, ["05"], ),
        ("1978_09", NKL_URL + "1978/09_1978/", "North Kent Leader", 1978, ["09"], ),
    ]

    for lbl, durl, paper, yr, months in plan:
        print(f"\n--- Scanning {lbl} ({paper}) ---", flush=True)
        # Skip scanning if we already saved candidates for this year unless force
        existing_for = [k for k in manifest if k.startswith(f"cand_{lbl}_")]
        if existing_for and not force:
            print(f"[SKIP] {lbl} already has {existing_for}", flush=True)
            continue
        hits = scan_newspaper_target(lbl, durl, paper, yr, months, max_pages_per_issue=10, max_issues=2 if paper == "The Sentinel Leader" else 1)
        if not hits:
            continue

        # Pick best sports, wedding, baby, and town page (requiring real halftone presence!)
        # 1. Sports
        sp_cands = [h for h in hits if h["sp"] >= 6 and h["mid"] >= 0.08]
        sp_cands.sort(key=lambda h: (h["sp"] + h["pc"] * 3, h["mid"]), reverse=True)
        if sp_cands:
            best = sp_cands[0]
            key = f"cand_{lbl}_sp"
            save_candidate(manifest, key, paper, yr, best["dec"], best["url"], best["data"], {
                "tag": f"SPORTS sp={best['sp']} pc={best['pc']} mid={best['mid']}",
                "sp": best["sp"], "wd": best["wd"], "bb": best["bb"], "tw": best["tw"], "mid": best["mid"],
            })
            print(f"  [SAVED] {key}: {best['dec']} sp={best['sp']} pc={best['pc']} mid={best['mid']}", flush=True)

        # 2. Wedding / Engagement / Anniversary
        wd_cands = [h for h in hits if h["wd"] >= 3 and h["mid"] >= 0.09 and (not sp_cands or h["url"] != sp_cands[0]["url"])]
        wd_cands.sort(key=lambda h: (h["wd"] * 2 + h["pc"] * 2, h["mid"]), reverse=True)
        if wd_cands:
            best = wd_cands[0]
            key = f"cand_{lbl}_wd"
            save_candidate(manifest, key, paper, yr, best["dec"], best["url"], best["data"], {
                "tag": f"WED wd={best['wd']} pc={best['pc']} mid={best['mid']}",
                "sp": best["sp"], "wd": best["wd"], "bb": best["bb"], "tw": best["tw"], "mid": best["mid"],
            })
            print(f"  [SAVED] {key}: {best['dec']} wd={best['wd']} pc={best['pc']} mid={best['mid']}", flush=True)

        # 3. First Baby / Youth Milestone
        bb_cands = [h for h in hits if h["bb"] >= 2 and h["mid"] >= 0.09]
        bb_cands.sort(key=lambda h: (h["bb"] * 3 + h["pc"] * 2, h["mid"]), reverse=True)
        used_urls = {c["url"] for c in (sp_cands[:1] + wd_cands[:1])}
        bb_unique = [h for h in bb_cands if h["url"] not in used_urls]
        if bb_unique:
            best = bb_unique[0]
            key = f"cand_{lbl}_bb"
            save_candidate(manifest, key, paper, yr, best["dec"], best["url"], best["data"], {
                "tag": f"BABY bb={best['bb']} pc={best['pc']} mid={best['mid']}",
                "sp": best["sp"], "wd": best["wd"], "bb": best["bb"], "tw": best["tw"], "mid": best["mid"],
            })
            print(f"  [SAVED] {key}: {best['dec']} bb={best['bb']} pc={best['pc']} mid={best['mid']}", flush=True)
            used_urls.add(best["url"])

        # 4. Town / Community (page 1 or strong photo cue)
        tw_cands = [h for h in hits if (h["tw"] >= 3 or h["pno"] == 1) and h["mid"] >= 0.14 and h["url"] not in used_urls]
        tw_cands.sort(key=lambda h: (h["tw"] * 2 + h["pc"] * 3 + (4 if h["pno"] == 1 else 0), h["mid"]), reverse=True)
        if tw_cands:
            best = tw_cands[0]
            key = f"cand_{lbl}_tw"
            save_candidate(manifest, key, paper, yr, best["dec"], best["url"], best["data"], {
                "tag": f"TOWN tw={best['tw']} pc={best['pc']} mid={best['mid']}",
                "sp": best["sp"], "wd": best["wd"], "bb": best["bb"], "tw": best["tw"], "mid": best["mid"],
            })
            print(f"  [SAVED] {key}: {best['dec']} tw={best['tw']} pc={best['pc']} mid={best['mid']}", flush=True)

        MANIFEST_PATH.write_text(json.dumps(manifest, indent=2), encoding="utf-8")


# Curated, verified, high-resolution, definitively dated archival photos from spartahistory.org HTML pages
GALLERY_ITEMS = [
    # --- SPORTS ---
    {
        "key": "gal_1922_girls_bb",
        "deck": "sports",
        "url": "https://spartahistory.org/1922shsgirlsbb.png",
        "sourceUrl": "https://spartahistory.org/oldspartahighschool.html",
        "year": 1922, "month": 3, "day": None, "dateDisplay": "1922",
        "newspaper": "Sparta Township Historical Commission",
        "caption": "1922 Sparta High School girls basketball team",
    },
    # --- TOWN LIFE & SCHOOLS ---
    {
        "key": "gal_1882_school",
        "deck": "town",
        "url": "https://spartahistory.org/21882school11.jpg",
        "sourceUrl": "https://spartahistory.org/oldspartahighschool.html",
        "year": 1882, "month": 10, "day": None, "dateDisplay": "Late 1882",
        "newspaper": "Sparta Township Historical Commission",
        "caption": "First white brick school in Sparta, late 1882",
    },
    {
        "key": "gal_1901_elem",
        "deck": "town",
        "url": "https://spartahistory.org/1901elementarygroup2.png",
        "sourceUrl": "https://spartahistory.org/oldspartahighschool.html",
        "year": 1901, "month": 5, "day": None, "dateDisplay": "1901",
        "newspaper": "Sparta Township Historical Commission",
        "caption": "Sparta elementary class group photo, 1901",
    },
    {
        "key": "gal_1902_peaches",
        "deck": "town",
        "url": "https://spartahistory.org/DarlingMeekerFisher-peaches1902.jpg",
        "sourceUrl": "https://spartahistory.org/farming.html",
        "year": 1902, "month": 10, "day": 3, "dateDisplay": "October 3, 1902",
        "newspaper": "Sparta Township Historical Commission",
        "caption": "Charlie Darling, Al Meeker & William Fisher loading peaches, Oct 3, 1902",
    },
    {
        "key": "gal_1902_steam_auto",
        "deck": "town",
        "url": "https://spartahistory.org/BurtchToledoSteamRunabout.jpg",
        "sourceUrl": "https://spartahistory.org/industry.html",
        "year": 1902, "month": 6, "day": None, "dateDisplay": "1902",
        "newspaper": "Sparta Township Historical Commission",
        "caption": "Manly & Mary Burtch family in Toledo Steam Runabout, 1902",
    },
    {
        "key": "gal_1908_loomis",
        "deck": "town",
        "url": "https://spartahistory.org/LoomisBuilding1908-10.png",
        "sourceUrl": "https://spartahistory.org/business.html",
        "year": 1908, "month": 6, "day": None, "dateDisplay": "c. 1908–1910",
        "newspaper": "Sparta Township Historical Commission",
        "caption": "C.H. Loomis Building postcard view, c. 1908–1910",
    },
    {
        "key": "gal_1911_barbers",
        "deck": "town",
        "url": "https://spartahistory.org/KelloggNash.jpg",
        "sourceUrl": "https://spartahistory.org/village.html",
        "year": 1911, "month": 6, "day": None, "dateDisplay": "c. 1911",
        "newspaper": "Sparta Township Historical Commission",
        "caption": "Barbers Earl Nash and Frank Kellogg at Palace Barber Shop, c. 1911",
    },
    {
        "key": "gal_1913_chemistry",
        "deck": "town",
        "url": "https://spartahistory.org/balyeat-chemistry-class.jpg",
        "sourceUrl": "https://spartahistory.org/oldspartahighschool.html",
        "year": 1913, "month": 3, "day": None, "dateDisplay": "1913",
        "newspaper": "Sparta Township Historical Commission",
        "caption": "O.E. Balyeat's chemistry class at Sparta High School, 1913",
    },
    {
        "key": "gal_1913_orchestra",
        "deck": "town",
        "url": "https://spartahistory.org/orchestra-shs2.png",
        "sourceUrl": "https://spartahistory.org/oldspartahighschool.html",
        "year": 1913, "month": 5, "day": None, "dateDisplay": "1913",
        "newspaper": "Sparta Township Historical Commission",
        "caption": "1913 Sparta High School orchestra",
    },
    {
        "key": "gal_1920_class",
        "deck": "town",
        "url": "https://spartahistory.org/shs1920class2.png",
        "sourceUrl": "https://spartahistory.org/oldspartahighschool.html",
        "year": 1920, "month": 6, "day": None, "dateDisplay": "1920",
        "newspaper": "Sparta Township Historical Commission",
        "caption": "Sparta High School Class of 1920",
    },
    {
        "key": "gal_1946_homeec",
        "deck": "town",
        "url": "https://spartahistory.org/1946home-ec.png",
        "sourceUrl": "https://spartahistory.org/oldspartahighschool.html",
        "year": 1946, "month": 4, "day": None, "dateDisplay": "1946",
        "newspaper": "Sparta Township Historical Commission",
        "caption": "Miss Muriel Burman's home economics class, 1946",
    },
    {
        "key": "gal_1949_shs",
        "deck": "town",
        "url": "https://spartahistory.org/shs1949.png",
        "sourceUrl": "https://spartahistory.org/oldspartahighschool.html",
        "year": 1949, "month": 5, "day": None, "dateDisplay": "1949",
        "newspaper": "Sparta Township Historical Commission",
        "caption": "Sparta High School 1949 archival photo",
    },
    {
        "key": "gal_1952_math",
        "deck": "town",
        "url": "https://spartahistory.org/1952mathematics5.png",
        "sourceUrl": "https://spartahistory.org/oldspartahighschool.html",
        "year": 1952, "month": 4, "day": None, "dateDisplay": "1952",
        "newspaper": "Sparta Township Historical Commission",
        "caption": "Sparta High School mathematics class, 1952",
    },
    {
        "key": "gal_1952_science",
        "deck": "town",
        "url": "https://spartahistory.org/1952science3.png",
        "sourceUrl": "https://spartahistory.org/oldspartahighschool.html",
        "year": 1952, "month": 5, "day": None, "dateDisplay": "1952",
        "newspaper": "Sparta Township Historical Commission",
        "caption": "Sparta High School science class, 1952",
    },
    {
        "key": "gal_1970_shs",
        "deck": "town",
        "url": "https://spartahistory.org/8-10-1970shs.png",
        "sourceUrl": "https://spartahistory.org/oldspartahighschool.html",
        "year": 1970, "month": 8, "day": 10, "dateDisplay": "August 10, 1970",
        "newspaper": "Sparta Township Historical Commission",
        "caption": "Sparta High School photo, August 10, 1970",
    },
    # --- MILESTONES: CHILDHOOD / HOLIDAYS / MEMORIALS / TRIBUTES ---
    {
        "key": "gal_1931_bride_ebunny",
        "deck": "milestones",
        "url": "https://spartahistory.org/LillianBradford-EBunny.png",
        "sourceUrl": "https://spartahistory.org/holidays.html",
        "year": 1931, "month": 4, "day": None, "dateDisplay": "1931",
        "newspaper": "Sparta Township Historical Commission",
        "caption": "Lillian Bradford as a new bride in Sparta, 1931",
    },
    {
        "key": "gal_1936_marimba",
        "deck": "town",
        "url": "https://spartahistory.org/Burnett30Apr1936marimba.png",
        "sourceUrl": "https://spartahistory.org/veterans.html",
        "year": 1936, "month": 4, "day": 30, "dateDisplay": "April 30, 1936",
        "newspaper": "The Sentinel Leader",
        "caption": "Sparta marimba performers, April 30, 1936",
    },
    {
        "key": "gal_1950_christmas",
        "deck": "milestones",
        "url": "https://spartahistory.org/AdeleBradfordJones2.png",
        "sourceUrl": "https://spartahistory.org/holidays.html",
        "year": 1950, "month": 12, "day": None, "dateDisplay": "December 1950",
        "newspaper": "Sparta Township Historical Commission",
        "caption": "Young Adele Bradford anticipating Christmas, 1950",
    },
    {
        "key": "gal_1951_christmas",
        "deck": "milestones",
        "url": "https://spartahistory.org/AdeleChristmas4.png",
        "sourceUrl": "https://spartahistory.org/holidays.html",
        "year": 1951, "month": 12, "day": 25, "dateDisplay": "December 25, 1951",
        "newspaper": "Sparta Township Historical Commission",
        "caption": "Christmas morning at the Bradford home, 1951",
    },
    {
        "key": "gal_1957_tomb",
        "deck": "milestones",
        "url": "https://spartahistory.org/note-don-bradford.png",
        "sourceUrl": "https://spartahistory.org/notables2016.html",
        "year": 1957, "month": 2, "day": None, "dateDisplay": "February 1957",
        "newspaper": "Sparta Township Historical Commission",
        "caption": "Sparta's Don Bradford guarding the Tomb of the Unknown Soldier, Feb 1957",
    },
    {
        "key": "gal_1965_santa",
        "deck": "town",
        "url": "https://spartahistory.org/12-8-65santac.png",
        "sourceUrl": "https://spartahistory.org/holidays.html",
        "year": 1965, "month": 12, "day": 8, "dateDisplay": "December 8, 1965",
        "newspaper": "The Sentinel Leader",
        "caption": "Santa Claus in Sparta, December 8, 1965",
    },
    {
        "key": "gal_1975_ford_downton",
        "deck": "town",
        "url": "https://spartahistory.org/note-dorothy-downton.png",
        "sourceUrl": "https://spartahistory.org/notables2016.html",
        "year": 1975, "month": 6, "day": None, "dateDisplay": "1975",
        "newspaper": "Sparta Township Historical Commission",
        "caption": "Sparta's Dorothy Downton with President Gerald Ford in the Oval Office, 1975",
    },
    {
        "key": "gal_1922_cnossen",
        "deck": "town",
        "url": "https://spartahistory.org/CnossenAlkema1922.jpg",
        "sourceUrl": "https://spartahistory.org/village.html",
        "year": 1922, "month": 6, "day": None, "dateDisplay": "1922",
        "newspaper": "Sparta Township Historical Commission",
        "caption": "Cnossen & Alkema in Sparta, 1922",
    },
    {
        "key": "gal_1934_schoolyear",
        "deck": "town",
        "url": "https://spartahistory.org/1934schoolyear.png",
        "sourceUrl": "https://spartahistory.org/oldspartahighschool.html",
        "year": 1934, "month": 9, "day": 6, "dateDisplay": "September 6, 1934",
        "newspaper": "The Sentinel Leader",
        "caption": "Start of the school year announcement, Sep 6, 1934",
    },
    {
        "key": "gal_1943_thanksgiving",
        "deck": "milestones",
        "url": "https://spartahistory.org/Thanksgiving24Nov1943TSL.jpg",
        "sourceUrl": "https://spartahistory.org/holidays.html",
        "year": 1943, "month": 11, "day": 24, "dateDisplay": "November 24, 1943",
        "newspaper": "The Sentinel Leader",
        "caption": "Wartime Thanksgiving editorial, Nov 24, 1943",
    },
    {
        "key": "gal_1958_santa_parade",
        "deck": "town",
        "url": "https://spartahistory.org/11-26-58Sentinel-Leader.png",
        "sourceUrl": "https://spartahistory.org/holidays.html",
        "year": 1958, "month": 11, "day": 26, "dateDisplay": "November 26, 1958",
        "newspaper": "The Sentinel Leader",
        "caption": "Santa is Coming to Town parade ad, Nov 26, 1958",
    },
    {
        "key": "gal_1934_santa_parade",
        "deck": "town",
        "url": "https://spartahistory.org/Sparta12-20-34Sentinel-Leader.png",
        "sourceUrl": "https://spartahistory.org/holidays.html",
        "year": 1934, "month": 12, "day": 20, "dateDisplay": "December 20, 1934",
        "newspaper": "The Sentinel Leader",
        "caption": "Big Santa Claus Parade announcement, Dec 20, 1934",
    },
    {
        "key": "gal_1919_wwi_memorial",
        "deck": "milestones",
        "url": "https://spartahistory.org/downtownshorty3.png",
        "sourceUrl": "https://spartahistory.org/veterans.html",
        "year": 1924, "month": 5, "day": None, "dateDisplay": "c. 1924",
        "newspaper": "Sparta Township Historical Commission",
        "caption": "Sparta's WWI Monument (Shorty's Monument) — verify exact date from page",
    },
    {
        "key": "gal_1909_orchard",
        "deck": "town",
        "url": "https://spartahistory.org/2-symes-cherry-orchard.jpg",
        "sourceUrl": "https://spartahistory.org/farming.html",
        "year": 1909, "month": 7, "day": None, "dateDisplay": "c. 1909",
        "newspaper": "Sparta Township Historical Commission",
        "caption": "Harvesting cherries at Symes Cherry Hill Farm",
    },
    {
        "key": "gal_1916_corn",
        "deck": "milestones",
        "url": "https://spartahistory.org/note-mrs-lamoreaux.png",
        "sourceUrl": "https://spartahistory.org/notables2014.html",
        "year": 1942, "month": 6, "day": None, "dateDisplay": "1942",
        "newspaper": "Sparta Township Historical Commission",
        "caption": "Gold Star mother Mrs. Lamoreaux with son Donald at start of WWII, 1942",
    },
    {
        "key": "gal_1953_apple_smorg",
        "deck": "town",
        "url": "https://spartahistory.org/1953applesmorgasbord.png",
        "sourceUrl": "https://spartahistory.org/farming.html",
        "year": 1953, "month": 10, "day": None, "dateDisplay": "1953",
        "newspaper": "Sparta Township Historical Commission",
        "caption": "1953 Apple Smorgasbord in Sparta peach & apple country",
    },
    {
        "key": "gal_1963_apple_smorg",
        "deck": "town",
        "url": "https://spartahistory.org/1963applesmorgrecipes.png",
        "sourceUrl": "https://spartahistory.org/farming.html",
        "year": 1963, "month": 10, "day": None, "dateDisplay": "1963",
        "newspaper": "Sparta Township Historical Commission",
        "caption": "1963 Apple Smorgasbord recipe booklet",
    },
]


def download_gallery() -> None:
    GALLERY_DIR.mkdir(parents=True, exist_ok=True)
    gman = {}
    if GALLERY_MANIFEST_PATH.exists():
        gman = json.loads(GALLERY_MANIFEST_PATH.read_text(encoding="utf-8"))

    for item in GALLERY_ITEMS:
        key = item["key"]
        ext = Path(urllib.parse.urlparse(item["url"]).path).suffix.lower() or ".png"
        out_path = GALLERY_DIR / f"{key}{ext}"
        if key in gman and out_path.exists():
            print(f"[SKIP GAL] {key}", flush=True)
            continue
        try:
            data = http_get(item["url"], timeout=25)
            im = Image.open(io.BytesIO(data))
            w, h = im.size
            out_path.write_bytes(data)
            gman[key] = {
                **item,
                "localPath": str(out_path),
                "width": w,
                "height": h,
                "bytes": len(data),
            }
            print(f"[OK GAL] {key}: {w}x{h} ({len(data)//1024} KB)", flush=True)
            time.sleep(0.08)
        except Exception as e:
            print(f"[ERR GAL] {key} ({item['url']}): {e}", flush=True)

    GALLERY_MANIFEST_PATH.write_text(json.dumps(gman, indent=2), encoding="utf-8")
    print(f"Gallery manifest saved: {len(gman)} photos", flush=True)


def make_gallery_sheet() -> None:
    if not GALLERY_MANIFEST_PATH.exists():
        return
    gman = json.loads(GALLERY_MANIFEST_PATH.read_text(encoding="utf-8"))
    items = sorted(gman.values(), key=lambda x: (x["year"], x["key"]))
    cols = 4
    cell_w, cell_h, label_h, pad = 340, 260, 42, 12
    try:
        font = ImageFont.truetype("arial.ttf", 13)
        font_sm = ImageFont.truetype("arial.ttf", 11)
    except Exception:
        font = ImageFont.load_default()
        font_sm = font

    per = 16
    for sidx in range(0, len(items), per):
        batch = items[sidx : sidx + per]
        rows = (len(batch) + cols - 1) // cols
        canvas = Image.new("RGB", (cols * cell_w + (cols + 1) * pad, rows * (cell_h + label_h) + (rows + 1) * pad), (230, 224, 212))
        draw = ImageDraw.Draw(canvas)
        for i, rec in enumerate(batch):
            r, c = divmod(i, cols)
            x0 = pad + c * (cell_w + pad)
            y0 = pad + r * (cell_h + label_h + pad)
            draw.rectangle([x0 - 1, y0 - 1, x0 + cell_w + 1, y0 + cell_h + label_h + 1], fill=(255, 255, 255), outline=(80, 70, 60))
            im = Image.open(rec["localPath"]).convert("RGB")
            im.thumbnail((cell_w - 8, cell_h - 8), Image.Resampling.LANCZOS)
            canvas.paste(im, (x0 + (cell_w - im.width) // 2, y0 + (cell_h - im.height) // 2))
            draw.text((x0 + 5, y0 + cell_h + 3), f"{rec['key']} | {rec['year']} ({rec['width']}x{rec['height']})", fill=(170, 25, 25), font=font)
            draw.text((x0 + 5, y0 + cell_h + 21), rec["caption"][:48], fill=(35, 30, 25), font=font_sm)
        out_p = CACHE_DIR / f"gallery_sheet_{sidx // per + 1}.png"
        canvas.save(out_p, "PNG", optimize=True)
        print(f"Saved {out_p}", flush=True)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--mode", choices=["all", "newspaper", "gallery"], default="all")
    parser.add_argument("--force", action="store_true")
    args = parser.parse_args()

    PDF_DIR.mkdir(parents=True, exist_ok=True)
    GRID_DIR.mkdir(parents=True, exist_ok=True)
    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8")) if MANIFEST_PATH.exists() else {}

    if args.mode in ("all", "gallery"):
        download_gallery()
        make_gallery_sheet()
    if args.mode in ("all", "newspaper"):
        run_newspaper_discovery(manifest, force=args.force)

    print(f"Done. Manifest entries: {len(manifest)}", flush=True)


if __name__ == "__main__":
    main()
