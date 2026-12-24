#!/usr/bin/env python3
"""Build the 4 new winter card themes from official upstream art + 1 pine-green cardstock edition.

Sources:
  - Official illustrated layers & cover art served by 3dcards.theliang.com (same PolyForm
    Noncommercial license family as the 3d-card-master template; keep LICENSE on disk).
  - Layout boxes/lifts extracted from the public track bundle of 3dcards.theliang.com.
  - Relief / gold-foil maps baked by the upstream scripts/bake_card.py.

Reproducible run from repo root: python activity/xmas-card/tools/fetch_official_themes.py
"""

from __future__ import annotations

import json
import math
import os
import shutil
import subprocess
import sys
import tempfile
import urllib.request
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
SITE = ROOT / "site"
THEMES_ROOT = SITE / "art/themes"
UPSTREAM_BAKE = Path(tempfile.gettempdir()) / "3d-card-master/scripts/bake_card.py"
SRC_ROOT = "https://3dcards.theliang.com/assets/cards"

if not UPSTREAM_BAKE.is_file():
    raise SystemExit(f"upstream bake script missing at {UPSTREAM_BAKE} (clone Octy? 3d-card-master to temp first)")


def fetch_bytes(url: str) -> bytes:
    # Use Node fetch: the site's Cloudflare edge blocks Python's default urllib fingerprint (403).
    data = subprocess.check_output(
        [
            "node",
            "-e",
            "fetch(process.argv[1], { headers: { referer: 'https://3dcards.theliang.com/' } }).then(async r => { if (!r.ok) { console.error('HTTP ' + r.status); process.exit(2); } process.stdout.write(Buffer.from(await r.arrayBuffer())); }).catch(e => { console.error(String(e)); process.exit(3); });",
            url,
        ],
        timeout=40,
    )
    if url.endswith(".webp") and (len(data) < 20 or data[:4] != b"RIFF" or data[8:12] != b"WEBP"):
        raise RuntimeError(f"not a valid WebP from {url}")
    return data


def extract_official_layouts() -> dict:
    track_js = Path(os.environ["TEMP"], "track.js")
    if not track_js.is_file():
        with urllib.request.urlopen("https://3dcards.theliang.com/assets/track-Bklhb2CK.js", timeout=30) as r:
            track_js.write_bytes(r.read())
    bundle = track_js.read_text(encoding="utf-8")
    node_cjs = Path(tempfile.gettempdir(), "extract_official.cjs")
    node_cjs.write_text(
        """
const fs = require('fs');
const bundle = fs.readFileSync(process.argv[2], 'utf8');
function extract(varname) {
  const token = varname + '={';
  const start = bundle.indexOf(token) + varname.length + 1;
  let depth = 0, inBt = false;
  for (let i = start; i < bundle.length; i++) {
    const ch = bundle[i];
    if (ch === '`') inBt = !inBt;
    else if (!inBt) {
      if (ch === '{') depth++;
      else if (ch === '}') { depth--; if (!depth) return bundle.slice(start, i + 1); }
    }
  }
  throw new Error('unclosed ' + varname);
}
const out = {};
for (const [k, v] of [['forest-letter', 'Mu'], ['gift-atelier', 'Nu'], ['snow-town', 'Pu']]) {
  out[k] = eval('(' + extract(v) + ')');
}
process.stdout.write(JSON.stringify(out));
""",
        encoding="utf-8",
    )
    raw = subprocess.check_output(["node", str(node_cjs), str(track_js)], text=True)
    return json.loads(raw)


def write_standard_layout(key: str, items: list[dict], meta: dict) -> dict:
    return {
        "base": "./art/cover-base.webp",
        "cover": "./art/cover.webp",
        "size": [940, 1316],
        "winterEffects": True,
        "live": {"movers": {}, "greet": []},
        "glow": meta["glow"],
        "particles": meta["particles"],
        "items": items,
        "motifs": meta["motifs"],
        "backLine": meta["backLine"],
    }


def assemble_bake_install(key: str, stage_root: Path, cover_base: bytes, cover: bytes,
                          element_files: dict[str, bytes], standard_items: list[dict], meta: dict) -> None:
    stage = stage_root / key
    art = stage / "art"
    if art.exists():
        shutil.rmtree(art)
    (art / "elements").mkdir(parents=True)
    (art / "baked").mkdir(parents=True)
    (art / "cover-base.webp").write_bytes(cover_base)
    (art / "cover.webp").write_bytes(cover)
    for fn, data in element_files.items():
        (art / "elements" / fn).write_bytes(data)
    std_layout = write_standard_layout(key, standard_items, meta)
    (art / "layout.json").write_text(json.dumps(std_layout, ensure_ascii=False, indent=2), encoding="utf-8")

    subprocess.run(
        [sys.executable, str(UPSTREAM_BAKE), str(stage), "--tooth", "2.2", "--relief", "3.0"],
        check=True,
    )

    dest = THEMES_ROOT / key
    if dest.exists():
        shutil.rmtree(dest)
    shutil.copytree(art, dest)
    lp = dest / "layout.json"
    j = json.loads(lp.read_text(encoding="utf-8"))
    for field in ("base", "cover"):
        j[field] = j[field].replace("./art/", f"./art/themes/{key}/", 1)
    for it in j["items"]:
        it["src"] = it["src"].replace("./art/", f"./art/themes/{key}/", 1)
    for mo in j["motifs"]:
        mo["src"] = mo["src"].replace("./art/", f"./art/themes/{key}/", 1)
    lp.write_text(json.dumps(j, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"installed & baked {key}: {len(j['items'])} layers")


def main() -> None:
    only_arg = sys.argv[1] if len(sys.argv) > 1 else None
    official = {} if only_arg == "pine-noel" else extract_official_layouts()
    stage_root = Path(tempfile.gettempdir(), "citro-official-stage")
    if stage_root.exists():
        shutil.rmtree(stage_root)
    stage_root.mkdir(parents=True)

    for old in ("newyear", "aurora", "garden", "birthday"):
        stale = THEMES_ROOT / old
        if stale.exists():
            shutil.rmtree(stale)

    meta = {
        "forest-letter": {
            "glow": {"at": [427, 612], "color": "#ffd27a", "size": 0.5, "intensity": 0.7, "flicker": False},
            "particles": {"kind": "snow", "area": [215, 130, 510, 720], "count": 36, "size": 0.14},
            "motifs": [
                {"src": "./art/elements/crest.webp", "at": [0.5, 0.44], "width": 0.52, "turn": 0},
                {"src": "./art/elements/crest.webp", "at": [0.5, 0.72], "width": 0.14, "turn": 0},
            ],
            "backLine": "A letter from the winter woods",
        },
        "gift-atelier": {
            "glow": {"at": [470, 252], "color": "#ffd27a", "size": 0.55, "intensity": 0.8, "flicker": True},
            "particles": {"kind": "gold", "area": [135, 185, 670, 585], "count": 40, "size": 0.14},
            "motifs": [
                {"src": "./art/elements/clock-crest.webp", "at": [0.5, 0.44], "width": 0.48, "turn": 0},
                {"src": "./art/elements/clock-crest.webp", "at": [0.5, 0.72], "width": 0.14, "turn": 0},
            ],
            "backLine": "Wrapped with warmth and cheer",
        },
        "snow-town": {
            "glow": {"at": [710, 700], "color": "#ffd27a", "size": 0.52, "intensity": 0.78, "flicker": True},
            "particles": {"kind": "snow", "area": [150, 180, 640, 560], "count": 44, "size": 0.15},
            "motifs": [
                {"src": "./art/elements/snowflake-main.webp", "at": [0.5, 0.44], "width": 0.48, "turn": 0},
                {"src": "./art/elements/snowflake-main.webp", "at": [0.5, 0.72], "width": 0.14, "turn": 0},
            ],
            "backLine": "Warm lights find you",
        },
    }

    only = sys.argv[1] if len(sys.argv) > 1 else None
    for key in ("forest-letter", "gift-atelier", "snow-town"):
        if only and only != key:
            continue
        lay = official[key]
        cover_base = fetch_bytes(f"{SRC_ROOT}/{key}/cover-base.webp")
        cover = fetch_bytes(f"{SRC_ROOT}/{key}/cover.webp")
        el_files: dict[str, bytes] = {}
        std_items = []
        for it in lay["items"]:
            fn = it["src"].rsplit("/", 1)[1]
            if fn not in el_files:
                el_files[fn] = fetch_bytes(f"{SRC_ROOT}/{key}/elements/{fn}")
            d = {"id": it["id"], "src": f"./art/elements/{fn}", "box": list(it["box"]), "lift": it["lift"]}
            if "bob" in it:
                d["bob"] = it["bob"]
            std_items.append(d)
        assemble_bake_install(key, stage_root, cover_base, cover, el_files, std_items, meta[key])

    if only and only != "pine-noel":
        print("done (filtered)")
        return
    # ---- 5th winter theme: pine-noel (deep Christmas pine cardstock with official painted elements) ----
    pn_key = "pine-noel"
    w_src_dir = SITE / "art"
    base_src = Image.open(w_src_dir / "cover-base.webp").convert("RGB")
    W, H = base_src.size
    arch_mask = Image.new("L", (W, H), 0)
    md = ImageDraw.Draw(arch_mask)
    arc_pts = [
        (int(470 + 320 * math.cos(a)), int(432 - 300 * math.sin(a)))
        for a in [math.pi - (i * math.pi / 40) for i in range(41)]
    ]
    # Ordered simple polygon: bottom-left -> left spring -> clockwise arch -> right spring -> bottom-right
    md.polygon([(150, 948), (150, 432)] + arc_pts + [(790, 948)], fill=255)

    out_im = Image.new("RGB", (W, H))
    px, op, am = base_src.load(), out_im.load(), arch_mask.load()
    for y in range(H):
        for x in range(W):
            r, g, b = px[x, y]
            if am[x, y] > 128:
                op[x, y] = (r, g, b)
            else:
                lum = max(0.58, min(1.18, (0.299 * r + 0.587 * g + 0.114 * b) / 245.0))
                op[x, y] = (int(min(255, 33 * lum)), int(min(255, 80 * lum)), int(min(255, 60 * lum)))

    d = ImageDraw.Draw(out_im)
    d.rounded_rectangle([30, 30, W - 30, H - 30], radius=34, outline=(207, 164, 78), width=4)
    d.rounded_rectangle([46, 46, W - 46, H - 46], radius=26, outline=(207, 164, 78), width=2)
    rim_arc = [
        (int(470 + 328 * math.cos(a)), int(432 - 308 * math.sin(a)))
        for a in [math.pi - (i * math.pi / 40) for i in range(41)]
    ]
    rim_pts = [(142, 950), (142, 432)] + rim_arc + [(798, 432), (798, 950), (142, 950)]
    d.line(rim_pts, fill=(238, 232, 214), width=10, joint="curve")
    g_arc = [
        (int(470 + 334 * math.cos(a)), int(432 - 314 * math.sin(a)))
        for a in [math.pi - (i * math.pi / 40) for i in range(41)]
    ]
    g_pts = [(136, 956), (136, 432)] + g_arc + [(804, 432), (804, 956), (136, 956)]
    d.line(g_pts, fill=(207, 164, 78), width=3)

    def draw_star(dr, cx, cy, r, fill):
        pts = []
        for i in range(8):
            ang = -math.pi / 2 + i * math.pi / 4
            rr = r if i % 2 == 0 else r * 0.32
            pts.append((cx + rr * math.cos(ang), cy + rr * math.sin(ang)))
        dr.polygon(pts, fill=fill)

    for cx, cy in [(76, 76), (W - 76, 76), (76, H - 76), (W - 76, H - 76)]:
        draw_star(d, cx, cy, 15, (230, 201, 126))

    buf = __import__("io").BytesIO()
    out_im.save(buf, "WEBP", quality=94, method=6)
    cover_base_png = buf.getvalue()

    w_lay = json.loads((w_src_dir / "layout.json").read_text(encoding="utf-8"))
    keep_ids = ["star-left", "star-right", "moon", "bow-bell", "gift", "holly", "ornament", "ribbon"]
    src_items = {it["id"]: it for it in w_lay["items"]}
    el_files = {}
    std_items = []
    lift_seq = [0.012, 0.013, 0.017, 0.02, 0.022, 0.024, 0.014, 0.027]
    for idx, iid in enumerate(keep_ids):
        it = src_items[iid]
        fn = it["src"].rsplit("/", 1)[1]
        el_files[fn] = (w_src_dir / "elements" / fn).read_bytes()
        d_item = {"id": iid, "src": f"./art/elements/{fn}", "box": list(it["box"]), "lift": lift_seq[idx]}
        if "bob" in it:
            d_item["bob"] = it["bob"]
        std_items.append(d_item)
    el_files["star-2.webp"] = (w_src_dir / "elements/star-2.webp").read_bytes()
    for sx, sy in [(74, 210), (810, 210), (74, 1090), (810, 1090)]:
        std_items.append({
            "id": f"corner-{sx}-{sy}",
            "src": "./art/elements/star-2.webp",
            "box": [sx, sy, 54],
            "lift": 0.013,
        })

    # Compose flat preview cover from placed elements
    comp = Image.open(__import__("io").BytesIO(cover_base_png)).convert("RGBA")
    for it in std_items:
        fn = it["src"].rsplit("/", 1)[1]
        im = Image.open(__import__("io").BytesIO(el_files[fn])).convert("RGBA")
        bw = it["box"][2]
        bh = round(bw * im.height / im.width)
        comp.alpha_composite(im.resize((bw, bh), Image.LANCZOS), (it["box"][0], it["box"][1]))
    cov_buf = __import__("io").BytesIO()
    comp.convert("RGB").save(cov_buf, "WEBP", quality=94, method=6)

    pn_meta = {
        "glow": {"at": [418, 640], "color": "#ffd27a", "size": 0.52, "intensity": 0.7, "flicker": False},
        "particles": {"kind": "snow", "area": [218, 140, 504, 655], "count": 40, "size": 0.15},
        "motifs": [
            {"src": "./art/elements/snowflake-3.webp", "at": [0.5, 0.44], "width": 0.52, "turn": 0},
            {"src": "./art/elements/star-2.webp", "at": [0.5, 0.72], "width": 0.14, "turn": 0},
        ],
        "backLine": "Warm Wishes · Christmas Card",
    }
    el_files["snowflake-3.webp"] = (w_src_dir / "elements/snowflake-3.webp").read_bytes()
    assemble_bake_install(pn_key, stage_root, cover_base_png, cov_buf.getvalue(), el_files, std_items, pn_meta)
    print("all four winter themes ready")


if __name__ == "__main__":
    main()
