# /// script
# requires-python = ">=3.11"
# dependencies = ["fonttools"]
# ///
"""Build Starflight Observer assets, pixel fonts, and JSON catalogs from
a local starflight-reverse checkout (with starflt1-in/ and starflt2-in/).
"""

import json
import pathlib
import re
import struct
import sys
import zlib

from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen

REVERSE = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else pathlib.Path("/Users/mwilson/git/starflight-reverse")
OUT = pathlib.Path(__file__).resolve().parent.parent / "public"


# ------------------------------------------------------------------ helpers

def write_png(path: pathlib.Path, w: int, h: int, rgb: bytes):
    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
    raw = bytearray()
    for y in range(h):
        raw.append(0)
        raw.extend(rgb[y * w * 3:(y + 1) * w * 3])
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(bytes(raw), 9))
        + chunk(b"IEND", b"")
    )


def parse_c_structs(text: str, array_name: str):
    """Parse C designated-initializer struct rows from `type array[]={ ... };`."""
    m = re.search(rf"{re.escape(array_name)}\[\]\s*=\s*\{{(.*?)\n\}};", text, re.S)
    if not m:
        raise ValueError(f"array {array_name} not found")
    rows = []
    # Tokenizer for `.key = value` where value is string, `{...}`, hex, or int
    pat = re.compile(
        r'\.(\w+)\s*=\s*("(?:\\.|[^"\\])*"|\{[^}]*\}|-?0x[0-9a-fA-F]+|-?\d+)'
    )
    for line in m.group(1).splitlines():
        line = line.strip()
        if not line.startswith("{"):
            continue
        fields = {}
        for fm in pat.finditer(line):
            k, v = fm.group(1), fm.group(2)
            if v.startswith('"'):
                # Unescape C string literal (including \?, \", \\, \ooo)
                inner = v[1:-1]
                inner = re.sub(r"\\([0-7]{3})", lambda om: chr(int(om.group(1), 8)), inner)
                inner = inner.replace(r"\?", "?").replace(r'\"', '"').replace(r"\\", "\\")
                fields[k] = inner.rstrip(" .")
            elif v.startswith("{"):
                fields[k] = [int(x.strip(), 0) for x in v[1:-1].split(",") if x.strip()]
            else:
                fields[k] = int(v, 0)
        if fields:
            rows.append(fields)
    return rows


def parse_c_string_array(text: str, array_name: str):
    m = re.search(rf"{re.escape(array_name)}\[\]\s*=\s*\{{(.*?)\n\}};", text, re.S)
    if not m:
        return []
    out = []
    for sm in re.finditer(r'"((?:\\.|[^"\\])*)"', m.group(1)):
        s = sm.group(1)
        s = re.sub(r"\\([0-7]{3})", lambda om: chr(int(om.group(1), 8)), s)
        s = s.replace(r"\?", "?").replace(r'\"', '"').replace(r"\\", "\\")
        out.append(s.rstrip(" ."))
    return out


def parse_c_cmap(text: str):
    m = re.search(r"char\s+cmap\[\]\[0x40\]\s*=\s*\{(.*?)\n\};", text, re.S)
    if not m:
        return []
    out = []
    for lm in re.finditer(r"\{([^}]+)\}", m.group(1)):
        out.append([int(x.strip(), 0) for x in lm.group(1).split(",") if x.strip()])
    return out


# ----------------------------------------------------------- TrueType fonts

def build_pixel_ttf(out_path: pathlib.Path, family: str, glyphs_bits: dict[int, list[int]], w: int, h: int, advance: int):
    """Build a crisp pixel-art TrueType font directly from Starflight glyph bitmaps."""
    px = 100  # 100 font units per pixel
    upm = 1000
    ascent = h * px
    descent = -1 * px

    glyph_order = [".notdef", "space"]
    cmap = {0x20: "space"}

    def gname(cp):
        return f"u{cp:04X}"

    # Map uppercase bitmaps onto lowercase codepoints too (Starflight is all-caps)
    full_bits = dict(glyphs_bits)
    for cp in range(ord("a"), ord("z") + 1):
        up = cp - 32
        if up in full_bits and cp not in full_bits:
            full_bits[cp] = full_bits[up]

    # Add common punctuation fallbacks if missing from font 2 (display)
    for cp in sorted(full_bits):
        if cp == 0x20:
            continue
        name = gname(cp)
        glyph_order.append(name)
        cmap[cp] = name

    fb = FontBuilder(upm, isTTF=True)
    fb.setupGlyphOrder(glyph_order)
    fb.setupCharacterMap(cmap)

    glyf = {}
    metrics = {}

    def draw_bitmap(rows):
        pen = TTGlyphPen(None)
        for y, row in enumerate(rows):
            # Merge horizontal runs of lit pixels into single rectangles for clean outlines
            x = 0
            while x < w:
                if row & (1 << (w - 1 - x)):
                    x0 = x
                    while x < w and (row & (1 << (w - 1 - x))):
                        x += 1
                    y_top = (h - y) * px
                    y_bot = (h - y - 1) * px
                    pen.moveTo((x0 * px, y_bot))
                    pen.lineTo((x0 * px, y_top))
                    pen.lineTo((x * px, y_top))
                    pen.lineTo((x * px, y_bot))
                    pen.closePath()
                else:
                    x += 1
        return pen.glyph()

    # .notdef: small hollow pixel box
    notdef_rows = [0] * h
    if h >= 5 and w >= 5:
        top = (1 << (w - 1)) - 2
        mid = (1 << (w - 2)) | 2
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
        # Determine glyph count: ASCII 0x20..0x5F (or 0x40..0x5F for font 2)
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

    # Font 1: iconic 8x7 wide Starflight body/HUD font (advance 9 for crisp 1px tracking)
    bits1, w1, h1 = read_r2_font(1)
    # Add brackets / underscore / pipe / tilde if missing
    bits1.setdefault(ord("["), [0b01111000, 0b01100000, 0b01100000, 0b01100000, 0b01100000, 0b01100000, 0b01111000])
    bits1.setdefault(ord("]"), [0b01111000, 0b00011000, 0b00011000, 0b00011000, 0b00011000, 0b00011000, 0b01111000])
    bits1.setdefault(ord("_"), [0, 0, 0, 0, 0, 0, 0b11111111])
    bits1.setdefault(ord("|"), [0b00011000] * 7)
    build_pixel_ttf(OUT / "fonts/starflight.ttf", "Starflight", bits1, w1, h1, advance=9)

    # Font 2: 10x9 display header font (copy digits/punctuation from Font 1 scaled/padded into 10x9)
    bits2, w2, h2 = read_r2_font(2)
    for cp, rows in bits1.items():
        if cp not in bits2:
            # Center 8x7 glyph inside 10x9 box
            bits2[cp] = [0] + [(r << 1) for r in rows] + [0]
    build_pixel_ttf(OUT / "fonts/starflight-display.ttf", "Starflight Display", bits2, w2, h2, advance=10)


# ------------------------------------------------------------ SF2 VGA/RAW

def get_sf2_bigpal():
    sys.path.insert(0, str(REVERSE))
    from playtest import codewheel as cw
    f2 = cw.game_files(2)
    bp = f2.file(0x36)
    pals = []
    for p in range(len(bp) // 48):
        chunk = bp[p * 48:(p + 1) * 48]
        pals.append([(chunk[i * 3] * 255 // 63, chunk[i * 3 + 1] * 255 // 63, chunk[i * 3 + 2] * 255 // 63) for i in range(16)])
    return pals


def extract_sf2_art():
    pals = get_sf2_bigpal()
    # Verified palettes:
    # - pal 1: SPLSH.VGA, ENDPIC.VGA
    # - pal 2: CPICS.VGA, TRPICS.VGA, STRPICS.RAW (rich VGA portrait palette!)
    # - pal 0: PORT.RAW, ANIM.RAW, STARS.VGA (standard EGA 16-color UI palette)
    specs = [
        ("SPLSH.VGA",   "splsh",   pals[1]),
        ("ENDPIC.VGA",  "endpic",  pals[1]),
        ("PORT.RAW",    "port",    pals[0]),
        ("CPICS.VGA",   "cpics",   pals[2]),
        ("TRPICS.VGA",  "trpics",  pals[2]),
        ("STRPICS.RAW", "strpics", pals[2]),
        ("ANIM.RAW",    "anim",    pals[0]),
        ("STARS.VGA",   "stars",   pals[0]),
    ]
    manifest = {}
    for fname, folder, pal in specs:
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
            items.append({"idx": idx, "src": rel, "w": w, "h": h})
            pos += 13 + nbytes
            idx += 1
        manifest[folder] = items
        print(f"Extracted {fname:12s} -> {len(items):2d} PNGs")
    return manifest


# ----------------------------------------------------------- JSON catalogs

SPECTRAL = {
    ord("O"): {"code": "O", "name": "Blue-White Supergiant", "color": "#55FFFF"},
    ord("B"): {"code": "B", "name": "Blue Giant",            "color": "#5555FF"},
    ord("A"): {"code": "A", "name": "White Star",            "color": "#FFFFFF"},
    ord("F"): {"code": "F", "name": "Yellow-White Star",     "color": "#FFFFAA"},
    ord("G"): {"code": "G", "name": "Yellow Main Sequence",  "color": "#FFFF55"},
    ord("K"): {"code": "K", "name": "Orange Dwarf",          "color": "#FF9200"},
    ord("M"): {"code": "M", "name": "Red Dwarf",             "color": "#FF5555"},
}

SURFACE_TYPES = {
    1: "Molten",
    2: "Rocky",
    3: "Water",
    4: "Frozen",
    5: "Gas Giant",
}

SF1_RACES = [
    {"id": 0, "name": "VELOX", "home": [76, 178], "disposition": "Cautious / Proud", "summary": "Insectoid hive builders who value precision, courtesy, and mutual respect. Key allies against the Uhlek and source of the Crystal Pearl.", "vessel_originators": [2]},
    {"id": 1, "name": "THRYNN", "home": [61, 149], "disposition": "Mercantile / Scheming", "summary": "Reptilian traders locked in an ancient feud with the Elowan. Pragmatic, calculating, and willing to deal when it serves their interests.", "vessel_originators": [3]},
    {"id": 2, "name": "ELOWAN", "home": [28, 129], "disposition": "Peaceful / Plant-like", "summary": "Gentle photosynthetic humanoids persecuted by the Thrynn. Deeply knowledgeable about sector history and eager for peaceful alliance.", "vessel_originators": [4]},
    {"id": 3, "name": "MECHANS", "home": [125, 100], "disposition": "Ancient Androids", "summary": "Long-lived synthetic caretakers left behind by the Ancients. Guard the secrets of Arth's origin, Noah 9, and the Crystal Planet.", "vessel_originators": [8]},
    {"id": 4, "name": "SPEMIN", "home": [165, 84], "disposition": "Cowardly / Blustering", "summary": "Gelatinous shapeshifters who talk tough until challenged, then quickly grovel. Despite their bluster, they hold crucial clues to the Crystal Planet.", "vessel_originators": [6]},
    {"id": 5, "name": "GAZURTOID", "home": [118, 134], "disposition": "Fanatical / Hostile", "summary": "Zealous amphibious crusaders who despise air-breathing species and demand tribute or battle on sight.", "vessel_originators": [5]},
    {"id": 6, "name": "UHLEK", "home": [202, 57], "disposition": "Hostile Hive Mind", "summary": "A relentless predatory swarm directed from the Uhlek Brain World. Terrifying in combat unless weakened by disrupting their central intelligence.", "vessel_originators": [7]},
    {"id": 7, "name": "MINSTRELS", "home": [140, 120], "disposition": "Enigmatic / Musical", "summary": "Wandering spacefaring singers who trade cryptic verses containing coordinates, lore, and warnings about the flaring stars.", "vessel_originators": [9]},
    {"id": 8, "name": "MYSTERIONS", "home": [174, 105], "disposition": "Transcendent / Unknown", "summary": "Mysterious entities linked directly to the Ancient exodus and the fate of the Old Empire.", "vessel_originators": [10]},
]

SF1_LANDMARKS = [
    {"name": "ARTH (STARPORT)", "x": 125, "y": 100, "orbit": 1, "spoiler": False, "note": "Homeworld of the Arth colonists and Interstel Starport."},
    {"name": "HEAVEN (MECHANS)", "x": 145, "y": 107, "orbit": 4, "spoiler": True, "note": "Mechan-guarded Noah 9 colony site (Planet 4)."},
    {"name": "EARTH & MARS (SOL)", "x": 215, "y": 86, "orbit": 3, "spoiler": True, "note": "Lost cradle of humanity — Hypercube on Earth (orbit 3), Ring Device on Mars (orbit 4)."},
    {"name": "NEW SCOTLAND", "x": 180, "y": 124, "orbit": 2, "spoiler": True, "note": "Site of the Rod Device and Captain Harrison's trail."},
    {"name": "HARRISON'S BASE", "x": 81, "y": 98, "orbit": 1, "spoiler": True, "note": "Captain Harrison's hidden base holding the Velox Ellipsoid."},
    {"name": "UHLEK BRAIN WORLD", "x": 55, "y": 32, "orbit": 2, "spoiler": True, "note": "Central hive nexus of the Uhlek swarm."},
    {"name": "AKTERON 6", "x": 165, "y": 84, "orbit": 6, "spoiler": True, "note": "Institute report detailing the true nature of the Crystal Planet."},
    {"name": "CRYSTAL PLANET", "x": 192, "y": 152, "orbit": 1, "spoiler": True, "note": "The source of the flaring star catastrophe and final mission nexus."},
]

SF2_LANDMARKS = [
    {"name": "ARTH (STARPORT)", "x": 125, "y": 100, "orbit": 1, "spoiler": False, "note": "Interstel Starport — base of operations in the Cloud Nebula era."},
    {"name": "TIME ANOMALY", "x": 244, "y": 149, "orbit": 0, "spoiler": True, "note": "Temporal gateway between the Present and the Past — raise shields before crossing."},
    {"name": "PAST DWEENLE", "x": 54, "y": 195, "orbit": 6, "spoiler": True, "note": "Dweenle homeworld in the Past era; trades ancient knowledge for a Nid Berry Bush."},
    {"name": "HALLS OF MEMORY", "x": 131, "y": 219, "orbit": 7, "spoiler": True, "note": "Ancient Leghk archive (Past era) granting the unfinished Uhl Weapon and Data Cube."},
    {"name": "GORZEK", "x": 28, "y": 79, "orbit": 7, "spoiler": True, "note": "Home of Gorzek, who joins the Leghk device to complete the Uhl Weapon."},
    {"name": "UHL STRONGHOLD", "x": 117, "y": 153, "orbit": 2, "spoiler": True, "note": "Stronghold of the Umanu fleet and the Uhl Brain deep inside the Cloud Nebula."},
]


def extract_galaxy_extras(game: int):
    sys.path.insert(0, str(REVERSE))
    from playtest import codewheel as cw
    f = cw.game_files(game)
    inst_txt = (REVERSE / f"starflt{game}-out/data/instance.h").read_text()

    nebulae = []
    for m in re.finditer(r"instanceoffset=0x([0-9a-f]+),.*?class=0x2e", inst_txt):
        off = int(m.group(1), 16)
        b = f.b[off:off + 20]
        x = struct.unpack_from("<H", b, 0x0d)[0] >> 3
        y = struct.unpack_from("<H", b, 0x0f)[0] >> 3
        radius = b[0x0a]
        # In SF2, b[0x11] & 1 marks nebulae that exist in BOTH Past & Present; 0 = Present-only Cloud Nebula
        past = bool(b[0x11] & 1) if game == 2 else True
        nebulae.append({"x": x, "y": y, "r": radius, "past": past})

    fluxes = []
    seen = set()
    for m in re.finditer(r"instanceoffset=0x([0-9a-f]+),.*?class=0x2d", inst_txt):
        off = int(m.group(1), 16)
        b = f.b[off:off + 20]
        x1 = struct.unpack_from("<H", b, 0x0d)[0] >> 3
        y1 = struct.unpack_from("<H", b, 0x0f)[0] >> 3
        x2 = struct.unpack_from("<H", b, 0x0b)[0] >> 3
        y2 = struct.unpack_from("<H", b, 0x11)[0] >> 3
        key = tuple(sorted([(x1, y1), (x2, y2)]))
        if key not in seen and 0 <= x1 <= 250 and 0 <= y1 <= 220 and 0 <= x2 <= 250 and 0 <= y2 <= 220:
            seen.add(key)
            fluxes.append({"x1": x1, "y1": y1, "x2": x2, "y2": y2})

    return nebulae, fluxes


def build_sf1_json():
    data_h = (REVERSE / "starflt1-out/data.h").read_text()
    starsys_h = (REVERSE / "starflt1-out/data/starsystem.h").read_text()

    planet_templates = parse_c_structs(data_h, "planets")
    vessels = parse_c_structs(data_h, "vessels")
    elements = parse_c_string_array(data_h, "elements")
    compounds = parse_c_string_array(data_h, "compounds")
    cmap = parse_c_cmap(data_h)

    raw_systems = [s for s in parse_c_structs(starsys_h, "starsystem") if s["species"] != -1]
    raw_planets = [p for p in parse_c_structs(starsys_h, "planets") if p["species"] != -1]

    by_sys = {}
    for p in raw_planets:
        tpl = planet_templates[p["species"]] if 0 <= p["species"] < len(planet_templates) else {}
        p_obj = {
            "id": f"0x{p['instanceoffset']:06x}",
            "orbit": p["orbit"],
            "species": p["species"],
            "seed": p["seed"],
            "surftype": tpl.get("surftype", 2),
            "surface": SURFACE_TYPES.get(tpl.get("surftype", 2), "Unknown"),
            "mass": tpl.get("mass", 0),
            "massclass": tpl.get("massclass", 0),
            "lseed": tpl.get("lseed", 0),
            "bioseed": tpl.get("bioseed", 0),
            "tseed": tpl.get("tseed", 0),
            "min": tpl.get("min", 0),
            "ancientruins": tpl.get("ancientruins", 0),
            "recentruins": tpl.get("recentruins", 0),
            "elements": [e for e in (tpl.get("element1", 0), tpl.get("element2", 0), tpl.get("element3", 0)) if e],
            "warmest": tpl.get("warmest", 0),
            "coldest": tpl.get("coldest", 0),
            "atmoactivity": tpl.get("atmoactivity", 0),
            "atmodensity": tpl.get("atmodensity", 0),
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

    nebulae, fluxes = extract_galaxy_extras(1)

    sf1 = {
        "game": 1,
        "title": "STARFLIGHT I",
        "year": 1986,
        "bounds": {"w": 250, "h": 220},
        "systems": systems,
        "nebulae": nebulae,
        "fluxes": fluxes,
        "landmarks": SF1_LANDMARKS,
        "races": SF1_RACES,
        "vessels": vessels,
        "elements": elements,
        "compounds": compounds,
        "cmap": cmap,
    }
    p = OUT / "data/sf1.json"
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(sf1, separators=(",", ":")))
    print(f"Wrote {p} ({len(systems)} systems, {len(raw_planets)} planets, {len(vessels)} vessels, {len(nebulae)} nebulae, {len(fluxes)} fluxes)")


def build_sf2_json(art_manifest):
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
    for tm in trademaps:
        # Trade map leg endpoints are stored in hyperspace units (sector * 8)
        tm["legs"] = [v >> 3 for v in tm.get("legs", [])]
    crewmembers = parse_c_structs(data_h, "crewmembers")
    regions = parse_c_structs(data_h, "regions")
    cmap = parse_c_cmap(data_h)

    raw_systems = [s for s in parse_c_structs(starsys_h, "starsystem") if s["species"] != -1]
    raw_planets = [p for p in parse_c_structs(starsys_h, "planets") if p["species"] != -1]

    by_sys = {}
    for p in raw_planets:
        tpl = planet_templates[p["species"]] if 0 <= p["species"] < len(planet_templates) else {}
        trader_idx = tpl.get("trader", 0)
        p_obj = {
            "id": f"0x{p['instanceoffset']:06x}",
            "orbit": p["orbit"],
            "species": p["species"],
            "seed": p["seed"],
            "surftype": tpl.get("surftype", 2),
            "surface": SURFACE_TYPES.get(tpl.get("surftype", 2), "Unknown"),
            "mass": tpl.get("mass", 0),
            "massclass": tpl.get("massclass", 0),
            "ecosystem": tpl.get("ecosystem", 0),
            "bioseed": tpl.get("bioseed", 0),
            "tseed": tpl.get("tseed", 0),
            "min": tpl.get("min", 0),
            "ancientruins": tpl.get("ancientruins", 0),
            "leghkruins": tpl.get("leghkruins", 0),
            "elements": [e for e in (tpl.get("element1", 0), tpl.get("element2", 0), tpl.get("element3", 0)) if e],
            "warmest": tpl.get("warmest", 0),
            "coldest": tpl.get("coldest", 0),
            "atmoactivity": tpl.get("atmoactivity", 0),
            "atmodensity": tpl.get("atmodensity", 0),
            "trader": trader_idx,
        }
        by_sys.setdefault(p["starsystemoffset"], []).append(p_obj)

    systems = []
    for s in raw_systems:
        sp = SPECTRAL.get(s["species"], {"code": chr(s["species"]) if 32 <= s["species"] < 127 else "?", "name": "Star", "color": "#FFFFFF"})
        pls = sorted(by_sys.get(s["instanceoffset"], []), key=lambda x: x["orbit"])
        # flags & 0x80: outside the Cloud Nebula (visible on the printed box starmap)
        # flags & 0x01: visible in Present era (0 = Past-only!)
        systems.append({
            "id": f"0x{s['instanceoffset']:06x}",
            "x": s["x"],
            "y": s["y"],
            "spectral": sp["code"],
            "spectralName": sp["name"],
            "color": sp["color"],
            "flags": s["flags"],
            "charted": bool(s["flags"] & 0x80),
            "present": bool(s["flags"] & 0x01),
            "orbitmask": s["orbitmask"],
            "loggedmask": s["loggedmask"],
            "planets": pls,
        })

    nebulae, fluxes = extract_galaxy_extras(2)

    sf2 = {
        "game": 2,
        "title": "STARFLIGHT II: TRADE ROUTES OF THE CLOUD NEBULA",
        "year": 1989,
        "bounds": {"w": 250, "h": 220},
        "systems": systems,
        "nebulae": nebulae,
        "fluxes": fluxes,
        "landmarks": SF2_LANDMARKS,
        "traders": traders,
        "trademaps": trademaps,
        "creatures": creatures,
        "artifacts": artifacts,
        "vessels": vessels,
        "elements": elements,
        "compounds": compounds,
        "crewmembers": crewmembers,
        "regions": regions,
        "cmap": cmap,
        "art": art_manifest,
    }
    p = OUT / "data/sf2.json"
    p.write_text(json.dumps(sf2, separators=(",", ":")))
    print(f"Wrote {p} ({len(systems)} systems, {len(raw_planets)} planets, {len(traders)} traders, {len(creatures)} creatures, {len(nebulae)} nebulae, {len(fluxes)} fluxes)")


def main():
    extract_fonts()
    art_manifest = extract_sf2_art()
    build_sf1_json()
    build_sf2_json(art_manifest)
    print("Asset & catalog build complete.")


if __name__ == "__main__":
    main()
