#!/usr/bin/env python3
"""Build all static web assets and JSON catalogs for Starflight Observer.

Extracts directly from the local starflight-reverse repository (never modifies it):
  1. Starflight's real bitmap fonts from starflt2-in/R2.OVL -> public/fonts/*.ttf
  2. All Starflight II .VGA / .RAW artwork decoded via R2.OVL's 0x05e6 palette
     remap table + BIGPAL 206-color VGA DAC -> public/assets/sf2/<set>/*.png
  3. Real 2-layer 8x8 EGA creature & surface icons from SF2 ICON1:1 (0x3e)
     -> public/assets/sf2/icons/*.png
  4. Real in-game starship silhouettes from SF1 VES-BLT (0x7b, 41x55 RLE) and
     SF2 VESBLT (0x7b, 82x53 scanlines) -> public/assets/sf{1,2}/vessels/*.png
  5. Complete Starflight I & II galactic catalogs with verified PLSET-OV planet
     predictions, colonization payouts, exact EGA cmap rows, biosignature
     creature lists, ruins, verified landmarks, and exact trader/race mappings
     -> public/data/sf1.json & public/data/sf2.json
"""

from __future__ import annotations

import json
import math
import re
import struct
import sys
import zlib
from pathlib import Path

from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen

REVERSE = Path("/Users/mwilson/git/starflight-reverse")
OUT = Path("/Users/mwilson/git/starflight-observer/public")

sys.path.insert(0, str(REVERSE))
from playtest import codewheel as cw
from playtest.sf1 import ALIENS as SF1_ALIENS
from playtest.sf2 import planets as sf2_planets
from playtest.sf2.state import ALIENS as SF2_ALIENS

# Standard IBM EGA 16-color RGB palette
EGA16_RGB = [
    (0x00, 0x00, 0x00), (0x00, 0x00, 0xAA), (0x00, 0xAA, 0x00), (0x00, 0xAA, 0xAA),
    (0xAA, 0x00, 0x00), (0xAA, 0x00, 0xAA), (0xAA, 0x55, 0x00), (0xAA, 0xAA, 0xAA),
    (0x55, 0x55, 0x55), (0x55, 0x55, 0xFF), (0x55, 0xFF, 0x55), (0x55, 0xFF, 0xFF),
    (0xFF, 0x55, 0x55), (0xFF, 0x55, 0xFF), (0xFF, 0xFF, 0x55), (0xFF, 0xFF, 0xFF),
]

# Exact BMPAL indices from starflt2-out/overlays/BLT-OV.c (WEFF6 & WF006)
SF2_CPIC_BMPAL = [0x0c, 0x0c, 0x08, 0x02, 0x0b, 0x07, 0x04, 0x05, 0x06, 0x03, 0x0a, 0x09, 0x1e, 0x1f]
SF2_TRPIC_BMPAL = [0x1a, 0x0c, 0x04, 0x11, 0x08, 0x02, 0x12, 0x10, 0x14, 0x0f, 0x0d, 0x16, 0x17, 0x19, 0x1b, 0x18, 0x13, 0x15, 0x0e]

# Exact trader species -> TRPICS.VGA index from BLT-OV.c (pp_WF01B, 41 bytes)
SF2_TRADER_PIC_MAP = [
    0x00, 0x00, 0x01, 0x02, 0x02, 0x02, 0x03, 0x00, 0x04, 0x05,
    0x06, 0x06, 0x06, 0x06, 0x06, 0x06, 0x06, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x07, 0x08,
    0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x0e, 0x0f, 0x10, 0x11, 0x12,
    0x00,
]

# Exact CPICS.VGA index -> race name from SF2 ORIGINATOR+0x1d (COMM-OV.c WF04B)
SF2_CPIC_NAMES = {
    0: "TANDELOU ESHVEY",
    1: "TANDELOU ESHVARA",
    2: "KHER",
    3: "ARLA",
    4: "SPEMIN",
    5: "HUMNA HUMNA",
    6: "DWEENLE",
    7: "G'NUNK",
    8: "GORZEK",
    9: "ELTHAR-ESH",
    10: "INTERSTEL POLICE",
    11: "COMM PORTRAIT #11",
    12: "COMM PORTRAIT #12",
    13: "UHL",
}

SF2_TRPIC_NAMES = {
    0: "TANDELOU ESHVEY",
    1: "TANDELOU ESHVARA",
    2: "DWEENLE",
    3: "G'NUNK",
    4: "KHER",
    5: "ARLA",
    6: "HUMNA HUMNA",
    7: "DRAFFA BASTII",
    8: "MBE",
    9: "CH-Q-TSS-T",
    10: "AEORUIIAEO",
    11: "NGA-SENG-DIUL",
    12: "NGA-SENG-KLER",
    13: "TEEELVEEE",
    14: "LIEU VADISH",
    15: "TARN",
    16: "DJABOON",
    17: "NELSONS",
    18: "NATHRACCH",
}

# Exact surface types from PLSET-OV.c, ANALYZE-OV.c & playtest/sf2/planets.py
# (surftype 0 is Crystal Planet: ANALYZE-OV prints "UKNOWN", PLSET-OV says "SMOOTH AND FEATURELESS")
SURFACE_TYPES = {
    0: "Smooth",
    1: "Gas Giant",
    2: "Ocean",
    3: "Frozen",
    4: "Molten",
    5: "Rocky",
}

# Exact spectral star colors from ICONP-OV.c STAR-IC-CASE remapped through COLORT (0x4f6d)
# Verified directly against live in-game SF2 starmap (sf2_starmap.png):
#   M -> RED(4)->4 (#AA0000), K -> ORANGE(13)->6 (#AA5500), G -> YELLOW(14)->14 (#FFFF55),
#   F -> WHITE(15)->15 (#FFFFFF), A -> GREEN(3)->10 (#55FF55),
#   B -> BLUE(9)->11 (#55FFFF), O -> LT-BLUE(11)->9 (#5555FF)
SPECTRAL = {
    ord("O"): {"code": "O", "name": "Blue-White Supergiant", "color": "#5555FF"},
    ord("B"): {"code": "B", "name": "Blue Giant",            "color": "#55FFFF"},
    ord("A"): {"code": "A", "name": "Green-White Star",      "color": "#55FF55"},
    ord("F"): {"code": "F", "name": "White Star",            "color": "#FFFFFF"},
    ord("G"): {"code": "G", "name": "Yellow Main Sequence",  "color": "#FFFF55"},
    ord("K"): {"code": "K", "name": "Orange Dwarf",          "color": "#AA5500"},
    ord("M"): {"code": "M", "name": "Red Dwarf",             "color": "#AA0000"},
}

# Exact SF2 COLORT remap (file 0x2c LDPAL(3..7), verified live at 0x4f6d during gameplay)
# Applied to pp_CMAP by SET-COL -> W9049 -> I>C (starflt2-out/starflt.c:22949)
SF2_COLORT = [0, 1, 2, 10, 4, 5, 6, 7, 8, 11, 3, 9, 12, 6, 14, 15]

TEMP_NAMES = ("SUBFREEZING", "ARCTIC", "TEMPERATE", "TROPICAL", "SEARING", "INFERNO")
DENSITY_NAMES = ("NONE", "VERY THIN", "THIN", "MODERATE", "THICK", "VERY THICK")
WEATHER_NAMES = ("NONE", "CALM", "MODERATE", "VIOLENT", "VERY VIOLENT")


# ------------------------------------------------------------------ PNG writer

def write_png(path: Path, width: int, height: int, rgb: bytes) -> None:
    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    rows = bytearray()
    stride = width * 3
    for y in range(height):
        rows.append(0)
        rows.extend(rgb[y * stride:(y + 1) * stride])
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(bytes(rows), 9)) + chunk(b"IEND", b"")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(png)


def scale_rgb(rgb: bytes, w: int, h: int, sx: int, sy: int | None = None) -> tuple[int, int, bytes]:
    sy = sy or sx
    nw, nh = w * sx, h * sy
    out = bytearray(nw * nh * 3)
    for y in range(h):
        for x in range(w):
            o = (y * w + x) * 3
            r, g, b = rgb[o], rgb[o + 1], rgb[o + 2]
            for dy in range(sy):
                row_base = ((y * sy + dy) * nw + x * sx) * 3
                for dx in range(sx):
                    out[row_base + dx * 3] = r
                    out[row_base + dx * 3 + 1] = g
                    out[row_base + dx * 3 + 2] = b
    return nw, nh, bytes(out)


# --------------------------------------------------------------- C data parser

def parse_c_structs(text: str, array_name: str) -> list[dict]:
    m = re.search(rf"\b{re.escape(array_name)}\[\]\s*=\s*\{{(.*?)\n\}};", text, re.S)
    if not m:
        raise ValueError(f"Array {array_name} not found")
    body = m.group(1)
    entries: list[dict] = []
    for line in body.splitlines():
        line = line.strip()
        if not line.startswith("{"):
            continue
        line = line.rstrip(",")
        inner = line[1:-1] if line.endswith("}") else line[1:]
        obj: dict = {}
        i = 0
        n = len(inner)
        while i < n:
            while i < n and inner[i] in " ,\t":
                i += 1
            if i >= n or inner[i] != ".":
                break
            i += 1
            j = i
            while j < n and (inner[j].isalnum() or inner[j] == "_"):
                j += 1
            key = inner[i:j]
            while j < n and inner[j] in " \t=":
                j += 1
            i = j
            if i >= n:
                break
            if inner[i] == '"':
                i += 1
                buf = []
                while i < n and inner[i] != '"':
                    if inner[i] == "\\" and i + 1 < n:
                        nxt = inner[i + 1]
                        if nxt == "n":
                            buf.append("\n")
                        elif nxt == "r":
                            buf.append("\r")
                        elif nxt == "t":
                            buf.append("\t")
                        else:
                            buf.append(nxt)
                        i += 2
                    else:
                        buf.append(inner[i])
                        i += 1
                i += 1
                val = "".join(buf).rstrip(" .")
            elif inner[i] == "{":
                end = inner.index("}", i)
                nums = [int(x.strip(), 0) for x in inner[i + 1:end].split(",") if x.strip()]
                val = nums
                i = end + 1
            else:
                j = i
                while j < n and inner[j] not in ",}":
                    j += 1
                tok = inner[i:j].strip()
                val = int(tok, 0)
                i = j
            obj[key] = val
        if obj:
            entries.append(obj)
    return entries


def parse_c_string_array(text: str, array_name: str) -> list[str]:
    m = re.search(rf"\b{re.escape(array_name)}\[\]\s*=\s*\{{(.*?)\n\}};", text, re.S)
    if not m:
        raise ValueError(f"String array {array_name} not found")
    return [s.rstrip(" .") for s in re.findall(r'"((?:[^"\\]|\\.)*)"', m.group(1))]


def parse_c_cmap(text: str) -> list[list[int]]:
    m = re.search(r"\bcmap\[\]\[0x40\]\s*=\s*\{(.*?)\n\};", text, re.S)
    if not m:
        return []
    rows = []
    for rm in re.finditer(r"\{([^}]+)\}", m.group(1)):
        rows.append([int(x.strip(), 0) for x in rm.group(1).split(",") if x.strip()])
    return rows


# --------------------------------------------------------------- Font builder

def build_pixel_ttf(out_path: Path, family: str, glyphs_bits: dict[int, list[int]], w: int, h: int, advance: int) -> None:
    px = 100
    ascent = (h + 1) * px
    descent = -1 * px
    upm = (h + 2) * px

    full_bits = dict(glyphs_bits)
    for uc in range(ord("A"), ord("Z") + 1):
        lc = uc + 32
        if uc in full_bits and lc not in full_bits:
            full_bits[lc] = full_bits[uc]

    def gname(cp: int) -> str:
        return "space" if cp == 0x20 else f"uni{cp:04X}"

    glyph_order = [".notdef", "space"] + [gname(cp) for cp in sorted(full_bits) if cp != 0x20]
    cmap = {cp: gname(cp) for cp in full_bits}

    fb = FontBuilder(upm, isTTF=True)
    fb.setupGlyphOrder(glyph_order)
    fb.setupCharacterMap(cmap)

    glyf = {}
    metrics = {}

    def draw_bitmap(rows: list[int]):
        pen = TTGlyphPen(None)
        for y_idx, row in enumerate(rows):
            y_top = (h - y_idx) * px
            y_bot = y_top - px
            x = 0
            while x < w:
                if (row >> (w - 1 - x)) & 1:
                    x0 = x
                    while x < w and ((row >> (w - 1 - x)) & 1):
                        x += 1
                    pen.moveTo((x0 * px, y_bot))
                    pen.lineTo((x0 * px, y_top))
                    pen.lineTo((x * px, y_top))
                    pen.lineTo((x * px, y_bot))
                    pen.closePath()
                else:
                    x += 1
        return pen.glyph()

    notdef_rows = [0] * h
    if h >= 3:
        top = ((1 << (w - 1)) - 1) << 1
        mid = (1 << (w - 1)) | 2
        notdef_rows[0] = top
        notdef_rows[h - 1] = top
        for y in range(1, h - 1):
            notdef_rows[y] = mid
    glyf[".notdef"] = draw_bitmap(notdef_rows)
    metrics[".notdef"] = (advance * px, 0)
    glyf["space"] = TTGlyphPen(None).glyph()
    metrics["space"] = (advance * px, 0)

    for cp, rows in sorted(full_bits.items()):
        if cp == 0x20:
            continue
        name = gname(cp)
        glyf[name] = draw_bitmap(rows)
        metrics[name] = (advance * px, 0)

    fb.setupGlyf(glyf)
    fb.setupHorizontalMetrics(metrics)
    fb.setupHorizontalHeader(ascent=ascent, descent=descent)
    fb.setupNameTable({"familyName": family, "styleName": "Regular"})
    fb.setupOS2(sTypoAscender=ascent, sTypoDescender=descent, usWinAscent=ascent, usWinDescent=-descent)
    fb.setupPost()
    out_path.parent.mkdir(parents=True, exist_ok=True)
    fb.save(str(out_path))
    print(f"Wrote font {out_path} ({len(glyph_order)} glyphs, {w}x{h} px)")


def extract_fonts():
    r2 = (REVERSE / "starflt2-in/R2.OVL").read_bytes()

    def read_r2_font(k):
        desc = struct.unpack_from("<H", r2, 0x22C6 - 0x100 + 2 * k)[0]
        base, w, h, _, _, shift, first = struct.unpack_from("<HHBBBBB", r2, desc - 0x100)
        stride = 1 << shift
        end = 0x60 if first == 0x20 else 0x5B
        bits = {}
        for c in range(first, end):
            o = (base - 0x100) + (c - first) * stride * h
            if o + stride * h > len(r2):
                break
            rows = []
            for y in range(h):
                val = int.from_bytes(r2[o + y * stride:o + (y + 1) * stride], "big") >> (8 * stride - w)
                rows.append(val)
            bits[c] = rows
        return bits, w, h

    bits1, w1, h1 = read_r2_font(1)
    bits1[ord("[")] = [0b01111000, 0b01100000, 0b01100000, 0b01100000, 0b01100000, 0b01100000, 0b01111000]
    bits1[ord("]")] = [0b01111000, 0b00011000, 0b00011000, 0b00011000, 0b00011000, 0b00011000, 0b01111000]
    bits1[ord("_")] = [0, 0, 0, 0, 0, 0, 0b11111111]
    bits1[ord("|")] = [0b00011000] * 7
    build_pixel_ttf(OUT / "fonts/starflight.ttf", "Starflight", bits1, w1, h1, advance=9)

    bits2, w2, h2 = read_r2_font(2)
    for cp, rows in bits1.items():
        if cp not in bits2:
            bits2[cp] = [0] + [(r << 1) for r in rows] + [0]
    build_pixel_ttf(OUT / "fonts/starflight-display.ttf", "Starflight Display", bits2, w2, h2, advance=10)


# ------------------------------------------------ SF2 VGA/RAW exact palettes

def load_sf2_vga_palettes():
    """Load exact Mode 13h palettes using R2.OVL's 0x05e6 remap table + BIGPAL."""
    r2 = (REVERSE / "starflt2-in/R2.OVL").read_bytes()
    f2 = cw.game_files(2)
    bp = f2.file(0x36)
    # 206 VGA DAC registers (6-bit 0..63 per channel -> 8-bit 0..255)
    dac = [
        (bp[i * 3] * 255 // 63, bp[i * 3 + 1] * 255 // 63, bp[i * 3 + 2] * 255 // 63)
        for i in range(0xCE)
    ]
    tbl = r2[0x05E6 - 0x100 : 0x05E6 - 0x100 + 32 * 16]
    palettes = []
    for p in range(32):
        row = tbl[p * 16 : (p + 1) * 16]
        palettes.append([dac[idx] if idx < len(dac) else (0, 0, 0) for idx in row])
    return palettes


def extract_sf2_art():
    pals = load_sf2_vga_palettes()
    # Verified per-image BMPAL assignments from MUSIC.c, ENDING.c, BLT-OV.c, and starflt.c:
    #   SPLSH.VGA:   BMPAL 1
    #   ENDPIC.VGA:  BMPAL 0x1d (29)
    #   PORT.RAW:    BMPAL 0 (standard EGA 16-color)
    #   CPICS.VGA:   BMPAL = SF2_CPIC_BMPAL[idx]
    #   TRPICS.VGA:  BMPAL = SF2_TRPIC_BMPAL[idx]
    #   STRPICS.RAW: BMPAL 0 (standard EGA 16-color via DrawTPI)
    #   ANIM.RAW:    BMPAL 0 (standard EGA 16-color)
    #   STARS.VGA:   BMPAL 0x1c (28)
    specs = [
        ("SPLSH.VGA",   "splsh",   lambda i: 1),
        ("ENDPIC.VGA",  "endpic",  lambda i: 0x1D),
        ("PORT.RAW",    "port",    lambda i: 0),
        ("CPICS.VGA",   "cpics",   lambda i: SF2_CPIC_BMPAL[i] if i < len(SF2_CPIC_BMPAL) else 0),
        ("TRPICS.VGA",  "trpics",  lambda i: SF2_TRPIC_BMPAL[i] if i < len(SF2_TRPIC_BMPAL) else 0),
        ("STRPICS.RAW", "strpics", lambda i: 0),
        ("ANIM.RAW",    "anim",    lambda i: 0),
        ("STARS.VGA",   "stars",   lambda i: 0x1C),
    ]
    manifest = {}
    for fname, folder, pal_fn in specs:
        b = (REVERSE / "starflt2-in" / fname).read_bytes()
        pos = 0
        idx = 0
        items = []
        while pos + 13 <= len(b) and b[pos:pos + 3] == b"RAW":
            w = struct.unpack_from("<H", b, pos + 3)[0]
            stride = b[pos + 9]
            h = b[pos + 10]
            nbytes = stride * h
            data = b[pos + 13:pos + 13 + nbytes]
            bmpal = pal_fn(idx)
            pal = pals[bmpal]
            rgb = bytearray(w * h * 3)
            for y in range(h):
                row = data[y * stride:(y + 1) * stride]
                for x in range(w):
                    byte = row[x >> 1]
                    c = (byte >> 4) if (x & 1) == 0 else (byte & 0xF)
                    r, g, bl = pal[c]
                    o = (y * w + x) * 3
                    rgb[o] = r; rgb[o + 1] = g; rgb[o + 2] = bl
            rel = f"assets/sf2/{folder}/{idx:02d}.png"
            write_png(OUT / rel, w, h, bytes(rgb))
            entry = {"idx": idx, "src": rel, "w": w, "h": h, "bmpal": bmpal}
            if folder == "cpics":
                entry["label"] = SF2_CPIC_NAMES.get(idx, f"COMM #{idx:02d}")
            elif folder == "trpics":
                entry["label"] = SF2_TRPIC_NAMES.get(idx, f"TRADER #{idx:02d}")
            elif folder == "splsh":
                entry["label"] = "TITLE SCREEN (SPLSH.VGA)"
            elif folder == "endpic":
                entry["label"] = "ENDING SCENE (ENDPIC.VGA)"
                entry["spoiler"] = True
            elif folder == "port":
                entry["label"] = "STARPORT CORRIDOR (PORT.RAW)"
            items.append(entry)
            pos += 13 + nbytes
            idx += 1
        manifest[folder] = items
        print(f"Extracted {fname:12s} -> {len(items):2d} PNGs (exact R2.OVL Mode 13h palettes)")
    return manifest


# -------------------------------------------- SF2 8x8 2-layer EGA icons (0x3e)

def extract_sf2_icons() -> list[dict]:
    """Decode SF2 ICON1:1 (file 0x3e, 59 icons, 18 bytes = 2x [color + 8 rows])."""
    f2 = cw.game_files(2)
    raw = f2.file(0x3E)
    inames_raw = f2.file(0x41)
    # ICON-NAME is packed 27-byte records (44 entries)
    icon_names = {}
    for i in range(len(inames_raw) // 27):
        s = inames_raw[i * 27:(i + 1) * 27].decode("latin1", errors="replace").strip("\x00 .")
        if s:
            icon_names[i] = s

    n_icons = len(raw) // 18
    icons = []
    for idx in range(n_icons):
        rec = raw[idx * 18:(idx + 1) * 18]
        rgb = bytearray(8 * 8 * 3)
        # Background #000018 (dark EGA panel)
        for p in range(64):
            rgb[p * 3 + 2] = 0x18
        for layer in (0, 1):
            col_idx = rec[layer * 9] & 0x0F
            cr, cg, cb = EGA16_RGB[col_idx]
            rows = rec[layer * 9 + 1 : layer * 9 + 9]
            for y in range(8):
                b = rows[y]
                for x in range(8):
                    if (b >> (7 - x)) & 1:
                        o = (y * 8 + x) * 3
                        rgb[o] = cr; rgb[o + 1] = cg; rgb[o + 2] = cb
        nw, nh, scaled = scale_rgb(bytes(rgb), 8, 8, 3, 3)
        rel = f"assets/sf2/icons/{idx:02d}.png"
        write_png(OUT / rel, nw, nh, scaled)
        icons.append({"idx": idx, "src": rel, "name": icon_names.get(idx, f"ICON #{idx}")})
    print(f"Extracted SF2 ICON1:1 -> {len(icons)} creature/surface icons")
    return icons


# ------------------------------------ Real SF1 & SF2 Vessel Sensor Silhouettes

def make_sensor_bg(w: int, h: int, step: int = 8) -> bytearray:
    rgb = bytearray(w * h * 3)
    for y in range(h):
        for x in range(w):
            o = (y * w + x) * 3
            if (x % step == 0) or (y % step == 0):
                rgb[o] = 0x00; rgb[o + 1] = 0x22; rgb[o + 2] = 0x44
            else:
                rgb[o] = 0x00; rgb[o + 1] = 0x00; rgb[o + 2] = 0x16
    return rgb


def extract_sf1_vessel_sprites(vessels: list[dict]) -> dict[int, str]:
    """Decode SF1 VES-BLT (file 0x7b, 41x55 .RUNBIT RLE) for every SF1 vessel."""
    f1 = cw.game_files(1)
    vb = f1.file(0x7B)
    out_map: dict[int, str] = {}
    W, H = 41, 55
    for v in vessels:
        idx = v["idx"]
        va = v.get("image", 0)
        if idx == 0 or va < 0x053C00:
            continue
        off = va - 0x053C00
        if off + 2 > len(vb):
            continue
        cnt = struct.unpack_from("<H", vb, off)[0]
        if cnt == 0 or off + 2 + cnt > len(vb):
            continue
        runs = vb[off + 2 : off + 2 + cnt]
        bits = []
        for i, r in enumerate(runs):
            bits.extend([i & 1] * r)
        if len(bits) < W * H:
            bits.extend([0] * (W * H - len(bits)))

        # Center inside 82x60 sensor viewport (2x horizontal pixel aspect matches EGA 160x200!)
        pad_x, pad_y = 6, 3
        cw_, ch_ = W * 2 + pad_x * 2, H + pad_y * 2
        rgb = make_sensor_bg(cw_, ch_, step=8)
        for y in range(H):
            for x in range(W):
                if bits[y * W + x]:
                    # Bright cyan core with darker cyan edge shading
                    is_edge = (
                        x == 0 or x == W - 1 or y == 0 or y == H - 1
                        or not bits[y * W + (x - 1)] or not bits[y * W + (x + 1)]
                        or not bits[(y - 1) * W + x] or not bits[(y + 1) * W + x]
                    )
                    col = (0x55, 0xFF, 0xFF) if is_edge else (0x00, 0xAA, 0xAA)
                    for dx in (0, 1):
                        px = pad_x + x * 2 + dx
                        py = pad_y + y
                        o = (py * cw_ + px) * 3
                        rgb[o], rgb[o + 1], rgb[o + 2] = col
        nw, nh, scaled = scale_rgb(bytes(rgb), cw_, ch_, 2, 2)
        rel = f"assets/sf1/vessels/{idx:02d}.png"
        write_png(OUT / rel, nw, nh, scaled)
        out_map[idx] = rel
    print(f"Extracted SF1 VES-BLT -> {len(out_map)} real ship silhouettes")
    return out_map


def extract_sf2_vessel_sprites() -> dict[int, str]:
    """Decode SF2 VESBLT (file 0x7b, 624-byte scanline records, WE84C) -> 23 ship sprites."""
    f2 = cw.game_files(2)
    vb = f2.file(0x7B)
    out_map: dict[int, str] = {}
    for img_id in range(1, 24):
        rec = vb[(img_id - 1) * 624 : img_id * 624]
        if len(rec) < 624:
            continue
        h = struct.unpack_from("<H", rec, 4)[0]
        if h == 0 or h > 80:
            continue
        W = 84
        H = h
        grid = [[0] * W for _ in range(H)]
        pos = 6
        for y in range(H):
            if pos >= len(rec):
                break
            n = rec[pos]
            pos += 1
            for _ in range(n):
                if pos + 1 >= len(rec):
                    break
                x1, x2 = rec[pos], rec[pos + 1]
                pos += 2
                for x in range(max(0, x1), min(W - 1, x2) + 1):
                    grid[y][x] = 1

        pad_x, pad_y = 6, 4
        cw_, ch_ = W + pad_x * 2, H + pad_y * 2
        rgb = make_sensor_bg(cw_, ch_, step=8)
        for y in range(H):
            for x in range(W):
                if grid[y][x]:
                    is_edge = (
                        x == 0 or x == W - 1 or y == 0 or y == H - 1
                        or not grid[y][x - 1] or not grid[y][x + 1]
                        or not grid[y - 1][x] or not grid[y + 1][x]
                    )
                    col = (0xFF, 0xFF, 0xFF) if is_edge else (0x55, 0xFF, 0xFF)
                    px, py = pad_x + x, pad_y + y
                    o = (py * cw_ + px) * 3
                    rgb[o], rgb[o + 1], rgb[o + 2] = col
        nw, nh, scaled = scale_rgb(bytes(rgb), cw_, ch_, 2, 2)
        rel = f"assets/sf2/vessels/{img_id:02d}.png"
        write_png(OUT / rel, nw, nh, scaled)
        out_map[img_id] = rel
    print(f"Extracted SF2 VESBLT  -> {len(out_map)} real ship silhouettes")
    return out_map


# ----------------------------------------- Exact PLSET-OV planet prediction

class _Rng:
    def __init__(self, seed: int):
        self.s = seed & 0xFFFF

    def frnd(self) -> int:
        self.s = (self.s * 0x7ABD + 0x1B0F) & 0xFFFF
        return self.s

    def rrnd(self, lo: int, hi: int) -> int:
        return lo + (((hi - lo) & 0xFFFF) * self.frnd() >> 16)


# Exact SF1 (SLIPPER) bell-curve filter from starflt1-out/starflt.c (0x4c4c..0x4cb8)
SF1_SLIPPER_FILTER = 0x2053
SF1_SLIPPER_CURVE = (
    0x00, 0x08, 0x10, 0x88, 0x88, 0x89, 0x25, 0x55,
    0x55, 0x57, 0x75, 0x77, 0x77, 0x7F, 0x7F, 0xFF,
    0xFF, 0xFE, 0xF7, 0xEE, 0xEE, 0xAE, 0xAE, 0xAA,
    0xA4, 0xA4, 0x91, 0x11, 0x11, 0x08, 0x10, 0x00,
)

# Exact SF1 PLSET-OV hydrosphere/atmosphere tables (note TEMPHYDR has 7 entries vs SF2's 8)
SF1_SUBHYDRO = (1, 2, 3, 4, 0)
SF1_TEMPHYDR = (5, 6, 7, 8, 0, 5, 5)
SF1_INFHYDRO = (9, 10, 11, 12, 7, 13, 0)
SF1_SUBATMO  = (14, 12, 7, 6, 0)
SF1_TEMPATMO = (15, 16, 17, 15, 18, 19, 20, 0, 15)
SF1_INFATMO  = (14, 21, 22, 12, 7, 13, 0)


def _sf1_slipper(ax: int, peak: int = 0x1E) -> int:
    """Bit-exact port of SF1's `(SLIPPER)` at 0x4c87 (starflt1-out/starflt.c)."""
    bx = (ax - peak + 0x80) & 0xFFFF
    if (bx >> 8) != 0:
        return 0
    return (SF1_SLIPPER_FILTER >> (bx & 7)) & SF1_SLIPPER_CURVE[bx >> 3]


def _temp_band(d: int) -> int:
    if d in (-2, -1, 0, 1):
        return 2 - d
    return 5 if d < 0 else 0


def predict_sf1_planet(
    x: int,
    y: int,
    spectral: str,
    orbit: int,
    species: int,
    tpl: dict,
    *,
    is_starport: bool = False,
) -> dict:
    """Reproduce Starflight 1 PLSET-OV (PLAN-RUL) + CAPTAIN.c colonization score bit-for-bit."""
    rx, ry = x * 8, y * 8
    a = _Rng(ry).frnd()
    b = _Rng(rx).frnd()
    r = _Rng(a ^ b ^ orbit)

    mclass = tpl.get("massclass", 0)
    surf = tpl.get("surftype", 5)
    mass = tpl.get("mass", 0)
    lseed = tpl.get("lseed", 0)
    minerals = tpl.get("min", 0)
    if species <= 0x11:
        # WF094: clear lseed, roll mass (WEDE2), roll minerals via (SLIPPER) with PEAK=0x1e (WF06E)
        lseed = 0
        lo = sf2_planets.LO_MASS[mclass] if mclass < len(sf2_planets.LO_MASS) else 1
        hi = sf2_planets.HI_MASS[mclass] if mclass < len(sf2_planets.HI_MASS) else 100
        mass = r.rrnd(lo, hi)
        while True:
            v = r.rrnd(0, 0x100)
            if _sf1_slipper(v, 0x1E):
                minerals = v
                break

    # WF086 -> WEE46 runs unconditionally (even for species > 0x11) to keep PRNG lockstep
    dx = (rx - 125) & 0xFFFF
    dy = (ry - 100) & 0xFFFF
    dist = math.isqrt(((dx * dx) & 0xFFFF) + ((dy * dy) & 0xFFFF))
    top = min(dist // 10 + 5, 23)
    els = []
    for _ in range(3):
        e = r.rrnd(1, top)
        while e == 6:
            e = r.rrnd(1, top)
        els.append(e)
    if species == 0x17:  # Crystal Planet: Endurium only
        els = [6, 6, 6]

    # WEE92: atmospheric density
    dens = min(mass // 70, 5)
    if dens < 5 and r.rrnd(1, 100) < 50:
        dens += 1
    if 2 <= dens < 6 and r.rrnd(1, 100) < 50:
        dens -= 1
    if lseed:
        dens = max(dens, 1)

    # WF01C: weather / atmospheric activity
    weather = min(dens, 4)
    if r.rrnd(1, 100) < 50:
        weather -= 1
    weather = max(weather, 0)

    # WEFEA: coldest / warmest temperature bands
    sc = sf2_planets.SPECTRAL.get(spectral, 3)
    cold = _temp_band(orbit - sc)
    warm = _temp_band(orbit - (2 if dens else 4) - sc)
    avg = (warm + cold) // 2

    def roll_hydro() -> int:
        table = SF1_SUBHYDRO if avg == 0 else SF1_INFHYDRO if avg == 5 else SF1_TEMPHYDR
        return table[r.rrnd(0, len(table))]

    def roll_atmo() -> int:
        table = SF1_SUBATMO if avg == 0 else SF1_INFATMO if avg == 5 else SF1_TEMPATMO
        return table[r.rrnd(0, len(table))]

    def wf1c8() -> int:
        if not dens:
            return 0
        while True:
            val = roll_atmo()
            if val:
                return val

    # WF1E6: hydrosphere & atmosphere
    # Only Earth (0x12) and Heaven (0x22) force water + nitrogen/oxygen.
    # Other lseed != 0 planets force hydro=5 (water) but still roll random atmosphere via WF1C8!
    if species in (0x12, 0x22):
        hydro, atmo = 5, 15
    elif lseed:
        hydro = 5
        while True:
            atmo = wf1c8()
            if atmo:
                break
    else:
        while True:
            hydro = roll_hydro()
            if hydro or surf != 2:
                break
        atmo = wf1c8()

    # Exact SF1 colonization rules from CAPTAIN.c (/LOG-PLAN + WF30E)
    faults = []
    if is_starport: faults.append("starport")
    if surf == 1: faults.append("gas giant")
    if cold > 3: faults.append("too hot")
    if warm < 2: faults.append("too cold")
    if mass > 200: faults.append("gravity")
    if weather > 2: faults.append("weather")
    if not (15 <= atmo < 17 or hydro == 2): faults.append("no oxygen")
    if not (hydro == 5 or atmo == 0x15): faults.append("no water")

    colonizable = len(faults) == 0
    score = 0
    payout = 0
    if colonizable:
        s = (cold <= 3) + (warm >= 2)
        s += (mass > 69) + (mass < 131)
        s += (weather < 4) + (weather < 3)
        s += (lseed > 0)
        s += max(1, minerals // 50) if minerals else 0
        score = s * 5
        payout = max(100, score * 1000)

    return {
        "mass": mass,
        "coldest": cold,
        "warmest": warm,
        "atmodensity": dens,
        "weather": weather,
        "atmo": atmo,
        "hydro": hydro,
        "elements": els,
        "minerals": minerals,
        "colonizable": colonizable,
        "colony_score": score,
        "colony_payout": payout,
        "colony_optimal": score > 40,
    }


def compute_cmap_row(game: int, surftype: int, has_life: bool) -> int:
    """Exact S>CM + WEEFE + SET-COLORMAP / SET-COL EGA row index."""
    base = 10 if game == 1 else 5  # SF1 EGA rows 10..14, SF2 EGA rows 5..9
    if surftype == 4:      # Molten -> #CLRMAP 4
        clrmap = 4
    elif surftype == 1:    # Gas Giant -> #CLRMAP 5
        clrmap = 5
    elif surftype == 3:    # Frozen -> #CLRMAP 3
        clrmap = 3
    else:                  # Ocean (2) or Rocky (5) -> #CLRMAP 1 if life else 2
        clrmap = 1 if has_life else 2
    return base + (clrmap - 1)


# -------------------------------------------- Instance tree extras & ruins

def extract_galaxy_extras(game: int):
    f = cw.game_files(game)
    inst_txt = (REVERSE / f"starflt{game}-out/data/instance.h").read_text()

    nodes = {}
    for m in re.finditer(
        r"instanceoffset=0x([0-9a-f]+), \.sib=0x([0-9a-f]+), \.prev=0x([0-9a-f]+), "
        r"\.off=0x([0-9a-f]+), \.class=0x([0-9a-f]+), \.species=0x([0-9a-f]+)",
        inst_txt,
    ):
        off = int(m.group(1), 16)
        nodes[off] = (int(m.group(2), 16), int(m.group(4), 16), int(m.group(5), 16), int(m.group(6), 16))

    # Fixed RUIN (class 0x29) and STARPORT (class 0x0c) children per planet
    fixed_ruins: dict[int, list[int]] = {}
    starport_planets: set[int] = set()
    for off, (sib, child, cls, sp) in nodes.items():
        if cls == 0x20 and child:
            cur = child
            seen = set()
            while cur and cur not in seen and cur in nodes:
                seen.add(cur)
                csib, _, ccls, csp = nodes[cur]
                if ccls == 0x29:
                    fixed_ruins.setdefault(off, []).append(csp)
                elif ccls == 0x0C:
                    starport_planets.add(off)
                cur = csib

    nebulae = []
    for off, (_, _, cls, _) in nodes.items():
        if cls == 0x2E:
            b = f.b[off:off + 20]
            x = struct.unpack_from("<H", b, 0x0D)[0] >> 3
            y = struct.unpack_from("<H", b, 0x0F)[0] >> 3
            radius = b[0x0A]
            past = bool(b[0x11] & 1) if game == 2 else True
            nebulae.append({"x": x, "y": y, "r": radius, "past": past})

    fluxes = []
    seen_flux = set()
    for off, (_, _, cls, _) in nodes.items():
        if cls == 0x2D:
            b = f.b[off:off + 20]
            x1 = struct.unpack_from("<H", b, 0x0D)[0] >> 3
            y1 = struct.unpack_from("<H", b, 0x0F)[0] >> 3
            x2 = struct.unpack_from("<H", b, 0x0B)[0] >> 3
            y2 = struct.unpack_from("<H", b, 0x11)[0] >> 3
            key = tuple(sorted([(x1, y1), (x2, y2)]))
            if key not in seen_flux and 0 <= x1 <= 250 and 0 <= y1 <= 220 and 0 <= x2 <= 250 and 0 <= y2 <= 220:
                seen_flux.add(key)
                fluxes.append({"x1": x1, "y1": y1, "x2": x2, "y2": y2})

    return nebulae, fluxes, fixed_ruins, starport_planets


# ----------------------------------------------------------- Landmarks & Races

SF1_RACES = [
    {"id": 1, "name": "ELOWAN", "home": [148, 63], "disposition": "Peaceful / Plant-like", "summary": "Gentle photosynthetic humanoids persecuted by the Thrynn. Deeply knowledgeable about sector history and eager for peaceful alliance."},
    {"id": 2, "name": "GAZURTOID", "home": [68, 66], "disposition": "Fanatical / Hostile", "summary": "Zealous amphibious crusaders who despise air-breathing species and demand tribute or battle on sight."},
    {"id": 3, "name": "MECHANS", "home": [145, 107], "disposition": "Ancient Androids", "summary": "Long-lived synthetic caretakers guarding Heaven and the secrets of Noah 9, the Ancients, and the Old Empire."},
    {"id": 4, "name": "MYSTERIONS", "home": [125, 100], "disposition": "Transcendent / Enigmatic", "summary": "Mysterious entities linked directly to the Ancient exodus and the fate of the Old Empire."},
    {"id": 6, "name": "SPEMIN", "home": [82, 148], "disposition": "Cowardly / Blustering", "summary": "Gelatinous shapeshifters who talk tough until challenged, then quickly grovel. Hold crucial clues to the Crystal Planet."},
    {"id": 7, "name": "THRYNN", "home": [56, 144], "disposition": "Mercantile / Scheming", "summary": "Reptilian traders locked in an ancient feud with the Elowan. Pragmatic, calculating, and willing to deal when it serves their interests."},
    {"id": 8, "name": "VELOX", "home": [150, 148], "disposition": "Cautious / Proud", "summary": "Insectoid hive builders who value precision, courtesy, and mutual respect. Key allies against the Uhlek."},
    {"id": 9, "name": "UHLEK", "home": [55, 32], "disposition": "Hostile Hive Mind", "summary": "A relentless predatory swarm directed from the Uhlek Brain World. Terrifying in combat unless weakened by disrupting their central intelligence."},
    {"id": 11, "name": "MINSTRELS", "home": [125, 100], "disposition": "Enigmatic / Musical", "summary": "Wandering spacefaring singers who trade cryptic verses containing coordinates, lore, and warnings about the flaring stars."},
]

SF1_LANDMARKS = [
    {"name": "ARTH (STARPORT)", "x": 125, "y": 100, "orbit": 3, "era": "both", "spoiler": False, "note": "Homeworld of the Arth colonists and Interstel Starport (Orbit 3)."},
    {"name": "HEAVEN (MECHANS)", "x": 145, "y": 107, "orbit": 4, "era": "both", "spoiler": True, "note": "Mechan-guarded Noah 9 colony site (Orbit 4)."},
    {"name": "EARTH & MARS (SOL)", "x": 215, "y": 86, "orbit": 3, "era": "both", "spoiler": True, "note": "Lost cradle of humanity — Hypercube on Earth (Orbit 3), Ring Device on Mars (Orbit 4)."},
    {"name": "NEW SCOTLAND", "x": 180, "y": 124, "orbit": 3, "era": "both", "spoiler": True, "note": "Site of the Rod Device and Captain Harrison's trail (2nd planet, Orbit 3)."},
    {"name": "HARRISON'S BASE", "x": 81, "y": 98, "orbit": 1, "era": "both", "spoiler": True, "note": "Captain Harrison's hidden base holding the Velox Ellipsoid (Orbit 1)."},
    {"name": "UHLEK BRAIN WORLD", "x": 55, "y": 32, "orbit": 4, "era": "both", "spoiler": True, "note": "Central hive nexus of the Uhlek swarm (2nd planet, Orbit 4)."},
    {"name": "AKTERON 6", "x": 165, "y": 84, "orbit": 8, "era": "both", "spoiler": True, "note": "Institute report detailing the true nature of the Crystal Planet (6th planet, Orbit 8)."},
    {"name": "CRYSTAL PLANET", "x": 192, "y": 152, "orbit": 5, "era": "both", "spoiler": True, "note": "The source of the flaring star catastrophe and final mission nexus (Orbit 5)."},
]

# Verified SF2 landmarks (Starport at 35,73 purple star; Singularity at 244,149; Past landmarks tagged era="past")
SF2_LANDMARKS = [
    {"name": "STARPORT", "x": 35, "y": 73, "orbit": 8, "era": "both", "spoiler": False, "isStarport": True, "note": "Interstel Starport — home base for Trade Routes of the Cloud Nebula (Orbit 8)."},
    {"name": "SINGULARITY", "x": 244, "y": 149, "orbit": 0, "era": "both", "spoiler": False, "isSingularity": True, "note": "Temporal anomaly linking the Present and the Past — raise shields before entering."},
    {"name": "PAST DWEENLE", "x": 54, "y": 195, "orbit": 6, "era": "past", "spoiler": True, "note": "Dweenle homeworld in the Past era; trades ancient knowledge for a Nid Berry Bush."},
    {"name": "PAST UHL", "x": 126, "y": 139, "orbit": 2, "era": "past", "spoiler": True, "note": "Past-only Uhl system (center of the 6 Past-only stars around 126,139) — houses the Past Uhl encounter (ENCOUNTER 22)."},
    {"name": "HALLS OF MEMORY", "x": 131, "y": 219, "orbit": 7, "era": "past", "spoiler": True, "note": "Ancient Leghk archive in the Past era granting the unfinished Uhl Weapon and Data Cube."},
    {"name": "GORZEK", "x": 28, "y": 79, "orbit": 7, "era": "present", "spoiler": True, "note": "Home of Gorzek, who joins the Leghk device to complete the Uhl Weapon."},
    {"name": "UHL STRONGHOLD", "x": 117, "y": 153, "orbit": 2, "era": "present", "spoiler": True, "note": "Stronghold of the Umanu fleet and the Uhl Brain deep inside the Cloud Nebula."},
]


# ----------------------------------------------------------- JSON builders

# Exact SF1 C>EGA color remap from starflt1-out/starflt.c (0x4fbb -> 0x4fcd)
SF1_W4FBB = [0x0, 0x2, 0x1, 0x9, 0x4, 0x6, 0x8, 0xA, 0x5, 0x7, 0xB, 0x3, 0xE, 0xC, 0xD, 0xF]
SF1_W4FCD = [0x0, 0x1, 0x2, 0xA, 0x4, 0x5, 0x6, 0x7, 0x8, 0xB, 0x3, 0x9, 0xC, 0x6, 0xE, 0xF]
SF1_C_TO_EGA = {SF1_W4FBB[i]: SF1_W4FCD[i] for i in range(16)}


def decode_sf1_hybrid(raw: bytes) -> tuple[int, int, bytes]:
    """Decode Starflight 1 .HYBRID multi-layer EGA image (BLT-OV.c DrawHYBRID)."""
    _, h, w, n_layers = struct.unpack_from("<HBBB", raw, 0)
    grid = [[0] * w for _ in range(h)]
    pos = 5
    for _ in range(n_layers):
        flen, col_raw, is_rle = struct.unpack_from("<HBB", raw, pos)
        ega_col = SF1_C_TO_EGA.get(col_raw & 0x0F, col_raw & 0x0F)
        payload = raw[pos + 4 : pos + flen]
        if is_rle:
            cnt = struct.unpack_from("<H", payload, 0)[0]
            runs = payload[2 : 2 + cnt]
            px = 0
            for idx, rlen in enumerate(runs):
                if (idx & 1) == 0:  # .EGARUNBIT: even index DRAWS, odd index SKIPS
                    for k in range(rlen):
                        p = px + k
                        if p < w * h:
                            grid[p // w][p % w] = ega_col
                px += rlen
        else:
            # Raw {BLT} 1-bit MSB-first 16-bit big-endian words (BLTFRAME)
            bit_idx = 0
            total = w * h
            for wi in range(0, len(payload) - 1, 2):
                word = struct.unpack_from("<H", payload, wi)[0]
                for b in range(15, -1, -1):
                    if bit_idx >= total:
                        break
                    if (word >> b) & 1:
                        grid[bit_idx // w][bit_idx % w] = ega_col
                    bit_idx += 1
        pos += flen

    # Render at 2:1 horizontal EGA 160x200 pixel aspect ratio (e.g. 72x120 -> 144x120)
    out_w = w * 2
    rgb = bytearray(out_w * h * 3)
    for y in range(h):
        for x in range(w):
            r, g, b = EGA16_RGB[grid[y][x] & 0x0F]
            for dx in (0, 1):
                o = (y * out_w + x * 2 + dx) * 3
                rgb[o], rgb[o + 1], rgb[o + 2] = r, g, b
    return out_w, h, bytes(rgb)


def extract_sf1_art() -> dict:
    """Extract all Starflight 1 (1986) HYBRID comm portraits, scenes, and ICON1:1 icons."""
    f1 = cw.game_files(1)
    cpic_specs = [
        (0x06, 1,  "elo", "ELOWAN"),
        (0x08, 2,  "gaz", "GAZURTOID"),
        (0x09, 3,  "mec", "MECHAN"),
        (0x15, 4,  "mys", "MYSTERION"),
        (0x1E, 5,  "nom", "NOMAD"),
        (0x1F, 6,  "spe", "SPEMIN"),
        (0x21, 7,  "thr", "THRYNN"),
        (0x25, 8,  "vel", "VELOX"),
        (0x26, 10, "vpr", "VELOX PROBE"),
        (0x27, 11, "min", "MINSTREL"),
        (0x8E, 21, "cop", "INTERSTEL POLICE"),
    ]
    cpics = []
    for idx, (fid, race_id, slug, label) in enumerate(cpic_specs):
        w, h, rgb = decode_sf1_hybrid(f1.file(fid))
        rel = f"assets/sf1/cpics/{slug}.png"
        write_png(OUT / rel, w, h, rgb)
        cpics.append({"idx": idx, "race_id": race_id, "src": rel, "w": w, "h": h, "label": label})

    # Scenes: combined Starport (TPORT + BPORT) + Interstel Medallion
    tw, th, trgb = decode_sf1_hybrid(f1.file(0x2C))
    bw, bh, brgb = decode_sf1_hybrid(f1.file(0x31))
    mw, mh, mrgb = decode_sf1_hybrid(f1.file(0x3C))

    write_png(OUT / "assets/sf1/scenes/starport.png", tw, th + bh, trgb + brgb)
    write_png(OUT / "assets/sf1/scenes/tport.png", tw, th, trgb)
    write_png(OUT / "assets/sf1/scenes/bport.png", bw, bh, brgb)
    write_png(OUT / "assets/sf1/scenes/med.png", mw, mh, mrgb)
    scenes = [
        {"idx": 0, "src": "assets/sf1/scenes/starport.png", "w": tw, "h": th + bh, "label": "STARPORT CORRIDOR (FULL)"},
        {"idx": 1, "src": "assets/sf1/scenes/tport.png",    "w": tw, "h": th,      "label": "STARPORT UPPER (TPORT-PIC)"},
        {"idx": 2, "src": "assets/sf1/scenes/bport.png",    "w": bw, "h": bh,      "label": "STARPORT LOWER (BPORT-PIC)"},
        {"idx": 3, "src": "assets/sf1/scenes/med.png",      "w": mw, "h": mh,      "label": "INTERSTEL MEDALLION (MED-PIC)"},
    ]

    # Crew Personnel Portraits (0x7d..0x81, PERSONNEL-OV.c WEB45: WBLT=54, LBLT=100, .EGARUNBIT, GREY2)
    crew_specs = [
        (0x7D, "hum", "HUMAN CREW (HUM-PIC)"),
        (0x7E, "vel", "VELOX CREW (VEL-PIC)"),
        (0x7F, "thr", "THRYNN CREW (THR-PIC)"),
        (0x80, "elo", "ELOWAN CREW (ELO-PIC)"),
        (0x81, "and", "ANDROID CREW (AND-PIC)"),
    ]
    crew = []
    CW, CH = 54, 98
    for idx, (fid, slug, label) in enumerate(crew_specs):
        raw_c = f1.file(fid)
        cnt = struct.unpack_from("<H", raw_c, 0)[0]
        runs = raw_c[2 : 2 + cnt]
        grid = [[0] * CW for _ in range(CH)]
        px = 0
        for ri, rlen in enumerate(runs):
            if (ri & 1) == 1:
                for k in range(rlen):
                    p = px + k
                    if p < CW * CH:
                        grid[p // CW][p % CW] = 1
            px += rlen
        out_w = CW * 2
        rgb = make_sensor_bg(out_w, CH, step=8)
        for y in range(CH):
            for x in range(CW):
                if grid[y][x]:
                    is_edge = (
                        x == 0 or x == CW - 1 or y == 0 or y == CH - 1
                        or not grid[y][x - 1] or not grid[y][x + 1]
                        or not grid[y - 1][x] or not grid[y + 1][x]
                    )
                    col = (0xFF, 0xFF, 0xFF) if is_edge else (0xAA, 0xAA, 0xAA)
                    for dx in (0, 1):
                        o = (y * out_w + x * 2 + dx) * 3
                        rgb[o], rgb[o + 1], rgb[o + 2] = col
        rel = f"assets/sf1/crew/{slug}.png"
        write_png(OUT / rel, out_w, CH, bytes(rgb))
        crew.append({"idx": idx, "src": rel, "w": out_w, "h": CH, "label": label})

    # SF1 ICON1:1 (file 0x3e, 50 icons, 18 bytes = 2x [color_raw + 8 rows])
    raw_ic = f1.file(0x3E)
    raw_inames = f1.file(0x41)
    # Record 0 in SF1 ICON-NAME is 32 bytes (5 trailing padding spaces), then 27 bytes each
    inames = {}
    if len(raw_inames) >= 32:
        inames[0] = raw_inames[0:32].decode("latin1", errors="replace").strip("\x00 .")
        pos_n = 32
        idx_n = 1
        while pos_n + 27 <= len(raw_inames):
            s = raw_inames[pos_n : pos_n + 27].decode("latin1", errors="replace").strip("\x00 .")
            if s:
                inames[idx_n] = s
            pos_n += 27
            idx_n += 1
    icons = []
    for idx in range(len(raw_ic) // 18):
        rec = raw_ic[idx * 18 : (idx + 1) * 18]
        rgb = bytearray(8 * 8 * 3)
        # Mid-slate background so both bright EGA layers and black-silhouette layers stay legible
        for p in range(64):
            rgb[p * 3] = 0x22
            rgb[p * 3 + 1] = 0x36
            rgb[p * 3 + 2] = 0x4E
        for layer in (0, 1):
            col = SF1_C_TO_EGA.get(rec[layer * 9] & 0x0F, rec[layer * 9] & 0x0F)
            cr, cg, cb = EGA16_RGB[col]
            rows = rec[layer * 9 + 1 : layer * 9 + 9]
            for y in range(8):
                b = rows[y]
                for x in range(8):
                    if (b >> (7 - x)) & 1:
                        o = (y * 8 + x) * 3
                        rgb[o], rgb[o + 1], rgb[o + 2] = cr, cg, cb
        nw, nh, scaled = scale_rgb(bytes(rgb), 8, 8, 3, 3)
        rel = f"assets/sf1/icons/{idx:02d}.png"
        write_png(OUT / rel, nw, nh, scaled)
        icons.append({"idx": idx, "src": rel, "w": nw, "h": nh, "label": inames.get(idx, f"ICON #{idx:02d}")})

    print(f"Extracted SF1 HYBRID art -> {len(cpics)} comm portraits, {len(scenes)} scenes, {len(crew)} crew, {len(icons)} icons")
    return {"cpics": cpics, "scenes": scenes, "crew": crew, "icons": icons}


def build_sf1_json(sf1_art):
    data_h = (REVERSE / "starflt1-out/data.h").read_text()
    starsys_h = (REVERSE / "starflt1-out/data/starsystem.h").read_text()

    planet_templates = parse_c_structs(data_h, "planets")
    vessels = parse_c_structs(data_h, "vessels")
    elements = parse_c_string_array(data_h, "elements")
    compounds = parse_c_string_array(data_h, "compounds")
    cmap = parse_c_cmap(data_h)
    # SF1 SET-COLORMAP copies records 10..14 straight into CMAP (already hardware EGA indices).

    # Hardcoded 48x24 signed heightmap for Earth (species 18, file 0x8a, ORBIT-OV WF0C7)
    f1 = cw.game_files(1)
    earthmap = list(struct.unpack("<1152b", f1.file(0x8A)[:1152]))

    sprite_map = extract_sf1_vessel_sprites(vessels)
    clean_vessels = []
    for v in vessels:
        if v["idx"] == 0:
            continue
        v_copy = {k: val for k, val in v.items() if k != "scan"}
        v_copy["faction"] = SF1_ALIENS.get(v["originator"], f"FACTION #{v['originator']}")
        v_copy["sprite"] = sprite_map.get(v["idx"])
        clean_vessels.append(v_copy)

    raw_systems = [s for s in parse_c_structs(starsys_h, "starsystem") if s["species"] != -1]
    raw_planets = [p for p in parse_c_structs(starsys_h, "planets") if p["species"] != -1]
    nebulae, fluxes, fixed_ruins, starport_planets = extract_galaxy_extras(1)

    sys_lookup = {s["instanceoffset"]: s for s in raw_systems}
    by_sys: dict[int, list[dict]] = {}
    for p in raw_planets:
        s = sys_lookup.get(p["starsystemoffset"])
        sp_code = SPECTRAL.get(s["species"], {"code": "G"})["code"] if s else "G"
        tpl = planet_templates[p["species"]] if 0 <= p["species"] < len(planet_templates) else {}
        surftype = tpl.get("surftype", 5)
        lseed = tpl.get("lseed", 0)
        bioseed = tpl.get("bioseed", 0)
        is_starport = p["instanceoffset"] in starport_planets
        pred = predict_sf1_planet(
            p["x"], p["y"], sp_code, p["orbit"], p["species"], tpl, is_starport=is_starport
        )

        ruin_tags = []
        if tpl.get("ancientruins", 0) > 0:
            ruin_tags.append("ANCIENT RUINS")
        if tpl.get("recentruins", 0) > 0:
            ruin_tags.append("RECENT RUINS")
        if p["instanceoffset"] in fixed_ruins:
            if "ANCIENT RUINS" not in ruin_tags:
                ruin_tags.append("ANCIENT RUIN SITE")

        # In SF1, lseed (PLANET+0x04) is the sole indicator of life (Earth has lseed=0, bioseed=0x00c7).
        has_bio = bool(lseed > 0)
        bio_summary = []
        if has_bio:
            bio_summary.append(f"BIOSPHERE DENSITY: {lseed}")
            if bioseed:
                bio_summary.append(f"ECOSYSTEM SEED: 0x{bioseed:04X}")
            bio_summary.append("PROCEDURAL SF1 FLORA & FAUNA")

        p_obj = {
            "id": f"0x{p['instanceoffset']:06x}",
            "orbit": p["orbit"],
            "species": p["species"],
            "seed": p["seed"],
            "surftype": surftype,
            "surface": SURFACE_TYPES.get(surftype, "Unknown"),
            "cmap_row": compute_cmap_row(1, surftype, lseed > 0),
            "mass": pred["mass"],
            "massclass": tpl.get("massclass", 0),
            "lseed": lseed,
            "bioseed": bioseed,
            "bio_list": bio_summary,
            "minerals": pred["minerals"],
            "ancientruins": tpl.get("ancientruins", 0),
            "recentruins": tpl.get("recentruins", 0),
            "ruins": ruin_tags,
            "elements": pred["elements"],
            "warmest": pred["warmest"],
            "coldest": pred["coldest"],
            "weather": pred["weather"],
            "atmodensity": pred["atmodensity"],
            "atmo": pred["atmo"],
            "hydro": pred["hydro"],
            "colonizable": pred["colonizable"],
            "colony_payout": pred["colony_payout"],
            "colony_optimal": pred["colony_optimal"],
        }
        by_sys.setdefault(p["starsystemoffset"], []).append(p_obj)

    systems = []
    for s in raw_systems:
        sp = SPECTRAL.get(s["species"], {"code": chr(s["species"]) if 32 <= s["species"] < 127 else "?", "name": "Star", "color": "#FFFFFF"})
        pls = sorted(by_sys.get(s["instanceoffset"], []), key=lambda x: x["orbit"])
        systems.append({
            "id": f"0x{s['instanceoffset']:06x}",
            "x": s["x"],
            "y": s["y"],
            "spectral": sp["code"],
            "spectralName": sp["name"],
            "color": sp["color"],
            "flaredate": s["flaredate"],
            "orbitmask": s["orbitmask"],
            "loggedmask": s["loggedmask"],
            "planets": pls,
        })

    cpic_by_race = {c["race_id"]: c["src"] for c in sf1_art["cpics"]}
    sf1_races = [dict(r, pic_src=cpic_by_race.get(r["id"])) for r in SF1_RACES]

    sf1_art_full = dict(sf1_art)
    sf1_art_full["vessels"] = [
        {"idx": v["idx"], "src": v["sprite"], "w": 188, "h": 122, "label": f"{v['faction']} (#{v['idx']})"}
        for v in clean_vessels if v.get("sprite")
    ]

    sf1 = {
        "game": 1,
        "title": "STARFLIGHT I",
        "year": 1986,
        "currency": "MU",
        "bounds": {"w": 250, "h": 220},
        "systems": systems,
        "nebulae": nebulae,
        "fluxes": fluxes,
        "landmarks": SF1_LANDMARKS,
        "races": sf1_races,
        "vessels": clean_vessels,
        "elements": elements,
        "compounds": compounds,
        "cmap": cmap,
        "earthmap": earthmap,
        "art": sf1_art_full,
    }
    p = OUT / "data/sf1.json"
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(sf1, separators=(",", ":")))
    n_col = sum(1 for s in systems for pl in s["planets"] if pl["colonizable"])
    print(f"Wrote {p} ({len(systems)} systems, {len(raw_planets)} planets, {n_col} colonizable, {len(clean_vessels)} vessels)")


def build_sf2_json(art_manifest, icons):
    data_h = (REVERSE / "starflt2-out/data.h").read_text()
    starsys_h = (REVERSE / "starflt2-out/data/starsystem.h").read_text()

    planet_templates = parse_c_structs(data_h, "planets")
    vessels = parse_c_structs(data_h, "vessels")
    elements = parse_c_structs(data_h, "elements")
    compounds = parse_c_string_array(data_h, "compounds")
    artifacts = parse_c_structs(data_h, "artifacts")
    traders = parse_c_structs(data_h, "traders")
    creatures = parse_c_structs(data_h, "creatures")
    trademaps = parse_c_structs(data_h, "trademaps")
    crewmembers = parse_c_structs(data_h, "crewmembers")
    regions = parse_c_structs(data_h, "regions")
    cmap_raw = parse_c_cmap(data_h)
    # Apply SF2 SET-COL -> W9049 -> I>C (COLORT) remap so cmap[5..9] hold exact hardware EGA/VGA colors!
    cmap = [
        [SF2_COLORT[v & 0x0F] for v in row] if idx >= 5 else row
        for idx, row in enumerate(cmap_raw)
    ]

    for tm in trademaps:
        tm["legs"] = [v >> 3 for v in tm.get("legs", [])]

    # Attach exact creature icon from CREATURE+0x1a (file 0x44)
    # Per starflt2 W9548: icon IDs > 0x5a subtract 0x28 to index into ICON1:1!
    f2 = cw.game_files(2)
    cr_raw = f2.file(0x44)
    icon_by_idx = {ic["idx"]: ic for ic in icons}
    for c in creatures:
        idx = c["idx"]
        off = idx * 34
        if off + 0x1B <= len(cr_raw) and idx > 0:
            raw_id = cr_raw[off + 0x1A]
            icon_id = raw_id - 0x28 if raw_id > 0x5A else raw_id
            ic = icon_by_idx.get(icon_id)
            c["icon_idx"] = icon_id
            c["icon_src"] = ic["src"] if ic else None
            c["icon_name"] = ic["name"] if (ic and icon_id <= 19) else ""
        else:
            c["icon_idx"] = None
            c["icon_src"] = None
            c["icon_name"] = ""

    # Decode ECOSYSTEM table (file 0x59, 14 bytes/rec: bytes 0..6 = creature IDs)
    eco_raw = f2.file(0x59)
    eco_creatures: dict[int, list[int]] = {}
    for eco_id in range(1, len(eco_raw) // 14):
        rec = eco_raw[eco_id * 14 : (eco_id + 1) * 14]
        eco_creatures[eco_id] = [cid for cid in rec[:7] if cid > 0]

    # Extract real SF2 vessel silhouettes & attach exact SF2_ALIENS faction names
    vessel_sprites = extract_sf2_vessel_sprites()
    clean_vessels = []
    for v in vessels:
        if v["idx"] == 0:
            continue
        v_copy = dict(v)
        v_copy["faction"] = SF2_ALIENS.get(v["originator"], f"FACTION #{v['originator']}")
        v_copy["sprite"] = vessel_sprites.get(v.get("image"))
        clean_vessels.append(v_copy)

    # Exact trader portraits (BLT-OV.c WF01B) + market vs non-trading classification
    trpics = art_manifest.get("trpics", [])
    trader_coords: dict[int, list[int]] = {}

    raw_systems = [s for s in parse_c_structs(starsys_h, "starsystem") if s["species"] != -1]
    raw_planets = [p for p in parse_c_structs(starsys_h, "planets") if p["species"] != -1]
    nebulae, fluxes, fixed_ruins, starport_planets = extract_galaxy_extras(2)

    sys_lookup = {s["instanceoffset"]: s for s in raw_systems}
    by_sys: dict[int, list[dict]] = {}
    for p in raw_planets:
        s = sys_lookup.get(p["starsystemoffset"])
        sp_code = SPECTRAL.get(s["species"], {"code": "G"})["code"] if s else "G"
        is_present = bool(s["flags"] & 0x01) if s else True
        tpl = planet_templates[p["species"]] if 0 <= p["species"] < len(planet_templates) else {}
        surftype = tpl.get("surftype", 5)
        trader_idx = tpl.get("trader", 0)
        if trader_idx and trader_idx not in trader_coords:
            trader_coords[trader_idx] = [p["x"], p["y"], p["orbit"]]

        # Use the exact verified playtest/sf2/planets.py PLSET-OV predictor!
        pred = sf2_planets.predict(p["x"], p["y"], sp_code, p["orbit"], p["species"])
        eco_id = pred.ecosystem
        bio_ids = eco_creatures.get(eco_id, [])

        # Collect EVERY ruin type present on this planet
        ruin_tags = []
        if tpl.get("ancientruins", 0) > 0:
            ruin_tags.append("ANCIENT RUINS")
        if tpl.get("leghkruins", 0) > 0:
            ruin_tags.append("LEGHK RUINS")
        for rsp in set(fixed_ruins.get(p["instanceoffset"], [])):
            if rsp == 5:
                ruin_tags.append("HALLS OF MEMORY")
            elif rsp == 6:
                ruin_tags.append("LOWAR RUINS")
            elif "ANCIENT RUINS" not in ruin_tags:
                ruin_tags.append("ANCIENT RUIN SITE")

        # SF2 CAPTAIN.c (/LOG-PLAN + WF303): Past-only planets (PAST*0x80), Starport's planet,
        # and gas giants cannot be colonized.
        colonizable = (
            pred.colonizable
            and is_present
            and (p["instanceoffset"] not in starport_planets)
            and (surftype != 1)
        )
        payout = pred.score * 1000 if colonizable else 0

        p_obj = {
            "id": f"0x{p['instanceoffset']:06x}",
            "orbit": p["orbit"],
            "species": p["species"],
            "seed": p["seed"],
            "surftype": surftype,
            "surface": SURFACE_TYPES.get(surftype, "Unknown"),
            "cmap_row": compute_cmap_row(2, surftype, eco_id > 0),
            "mass": pred.mass,
            "massclass": tpl.get("massclass", 0),
            "ecosystem": eco_id,
            "bio_ids": bio_ids,
            "minerals": pred.minerals,
            "ancientruins": tpl.get("ancientruins", 0),
            "leghkruins": tpl.get("leghkruins", 0),
            "ruins": ruin_tags,
            "elements": list(pred.elements),
            "warmest": pred.warmest,
            "coldest": pred.coldest,
            "weather": pred.weather,
            "atmodensity": pred.density,
            "atmo": pred.atmo,
            "hydro": pred.hydro,
            "trader": trader_idx,
            "colonizable": colonizable,
            "colony_payout": payout,
            "colony_optimal": colonizable and pred.score > 40,
        }
        by_sys.setdefault(p["starsystemoffset"], []).append(p_obj)

    for t in traders:
        idx = t["idx"]
        has_trade = bool(t.get("sell1") or t.get("sell2") or t.get("sell3") or t.get("buy1") or t.get("buy2"))
        is_market = bool(t.get("economy", 0) > 0 and (has_trade or idx == 9))  # Arla (#9) buys Shyneum / has economy=3
        if is_market and idx < len(SF2_TRADER_PIC_MAP):
            pic_i = SF2_TRADER_PIC_MAP[idx]
            t["pic_idx"] = pic_i
            t["pic_src"] = trpics[pic_i]["src"] if pic_i < len(trpics) else None
        else:
            t["pic_idx"] = None
            t["pic_src"] = None
        t["is_market"] = is_market
        t["location"] = trader_coords.get(idx)

    systems = []
    for s in raw_systems:
        is_starport = (s["x"] == 35 and s["y"] == 73)
        sp = SPECTRAL.get(s["species"], {"code": chr(s["species"]) if 32 <= s["species"] < 127 else "?", "name": "Star", "color": "#FFFFFF"})
        pls = sorted(by_sys.get(s["instanceoffset"], []), key=lambda x: x["orbit"])
        systems.append({
            "id": f"0x{s['instanceoffset']:06x}",
            "x": s["x"],
            "y": s["y"],
            "spectral": sp["code"],
            "spectralName": "Interstel Starport System" if is_starport else sp["name"],
            "color": "#FF55FF" if is_starport else sp["color"],
            "isStarport": is_starport,
            "flags": s["flags"],
            "charted": bool(s["flags"] & 0x80),
            "present": bool(s["flags"] & 0x01),
            "orbitmask": s["orbitmask"],
            "loggedmask": s["loggedmask"],
            "planets": pls,
        })

    sf2 = {
        "game": 2,
        "title": "STARFLIGHT II: TRADE ROUTES OF THE CLOUD NEBULA",
        "year": 1989,
        "currency": "SP",
        "bounds": {"w": 250, "h": 220},
        "systems": systems,
        "nebulae": nebulae,
        "fluxes": fluxes,
        "landmarks": SF2_LANDMARKS,
        "traders": traders,
        "trademaps": trademaps,
        "creatures": creatures,
        "artifacts": artifacts,
        "vessels": clean_vessels,
        "elements": elements,
        "compounds": compounds,
        "crewmembers": crewmembers,
        "regions": regions,
        "cmap": cmap,
        "art": art_manifest,
    }
    p = OUT / "data/sf2.json"
    p.write_text(json.dumps(sf2, separators=(",", ":")))
    n_col = sum(1 for s in systems for pl in s["planets"] if pl["colonizable"])
    n_mkt = sum(1 for t in traders if t["is_market"])
    print(f"Wrote {p} ({len(systems)} systems, {len(raw_planets)} planets, {n_col} colonizable, {n_mkt} markets, {len(clean_vessels)} vessels)")


def main():
    extract_fonts()
    sf1_art = extract_sf1_art()
    art_manifest = extract_sf2_art()
    icons = extract_sf2_icons()
    build_sf1_json(sf1_art)
    build_sf2_json(art_manifest, icons)
    print("Asset & catalog build complete.")


if __name__ == "__main__":
    main()
