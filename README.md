# Starflight Observer

Interactive galactic starmap, planetary survey console, and encyclopedia for **Starflight I (1986)** and **Starflight II: Trade Routes of the Cloud Nebula (1989)**, styled after Binary Systems' original EGA/VGA starship bridge mainframe using fonts, catalogs, and art extracted directly from the original DOS binaries.

## Running locally

```sh
python3 -m http.server 8080 -d public
```

Then open http://localhost:8080 in your browser.

## Rebuilding data, fonts, and art

Requires a local checkout of `starflight-reverse` with `starflt1-in/` and `starflt2-in/` populated from your GOG copies of Starflight 1 & 2:

```sh
uv run scripts/build_data.py /path/to/starflight-reverse
```

This generates:
- `public/fonts/starflight.ttf` & `public/fonts/starflight-display.ttf` (pixel TrueType fonts synthesized from `R2.OVL`)
- `public/data/sf1.json` & `public/data/sf2.json` (star systems, planets, nebulae, flux routes, vessels, traders, trade maps, creatures, artifacts, elements)
- `public/assets/sf2/` (decoded PNGs from `SPLSH.VGA`, `ENDPIC.VGA`, `PORT.RAW`, `CPICS.VGA`, `TRPICS.VGA`, `STRPICS.RAW`, `ANIM.RAW`, `STARS.VGA`)

## Deploying to Cloudflare

Configured for Cloudflare Workers Static Assets (`wrangler.jsonc`):

```sh
npx wrangler deploy
```

## Credits

- **Starflight I & II** were created by **Binary Systems** (Greg Johnson, Rod McConnell, Tim Lee, Bob Gonsalves, Alec Kercso, and team) and published by **Electronic Arts**. Buy the original games on [GOG](https://www.gog.com/game/starflight_1_2).
- Reverse engineering, Forth disassembly, and data extraction research by **Sebastian Macke** ([s-macke/starflight-reverse](https://github.com/s-macke/starflight-reverse)).
