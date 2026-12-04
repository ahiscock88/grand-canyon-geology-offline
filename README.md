# Grand Canyon Geology — offline web app (PWA)

> **All credit for this map goes to [Ryan Clark](https://github.com/rclark) and his project
> [rclark/grand-canyon-geology](https://github.com/rclark/grand-canyon-geology)
> ([live map](https://rclark.github.io/grand-canyon-geology/)).**
> He compiled, cleaned up and correlated the geologic data across six USGS quadrangles, and wrote the unit
> definitions, descriptions and map colors used here. His map styling (line types, fault symbols, unit labels in the
> FGDC geologic-age font) is the model for this app's style. This repository only repackages his work so it can be
> used **offline**, e.g. on a phone in the canyon. Please send corrections or suggestions about the geology, unit
> descriptions or correlations to [his issue tracker](https://github.com/rclark/grand-canyon-geology/issues).
>
> The underlying field mapping is by **George Billingsley and others, U.S. Geological Survey** — see the
> [source publications](#source-publications) below.

An offline viewer for Ryan Clark's compilation of the USGS (Billingsley et al.) geologic maps of the Grand Canyon.
It works like his site: tap a colored area to read the unit description. Once downloaded, it works with no signal.

## Run it on this Mac

```bash
python3 gcgeo-pwa/serve.py
```

Then open http://localhost:8765/. (`serve.py` is a small server with the Range-request support the map files need.)

## What's in `app/`

| Path | What | Size |
|---|---|---|
| `data/geology.pmtiles` | Geologic units, contacts/faults, unit-label points (zoom 8–14) | 75 MB |
| `data/basemap.pmtiles` | OpenStreetMap roads, trails, rivers, place and peak names (Protomaps) | 26 MB |
| `data/terrain.pmtiles` | Elevation tiles for hillshading (zoom 5–12, ~30 m, 1 m vertical steps) | 29 MB |
| `data/units.json` | Unit names, colors, descriptions (from `unit-definitions.csv`) | 0.2 MB |
| `data/manifest.json` | File list + version used by the offline downloader | — |
| `style.json` | MapLibre style: Clark's colors and line rules, rebuilt on open data | — |
| `fonts/` | Map label glyphs, including Clark's FGDC geologic-age font | — |
| `vendor/` | MapLibre GL JS 4.7.1, PMTiles 3.2.1 (no CDN needed) | — |
| `offline.js` | Downloads the three map files and reads tiles from the saved copy | — |
| `sw.js` | Service worker: keeps the app code itself available offline | — |

## How offline works

1. **App code** (HTML/JS/CSS/fonts/style/unit text, ~1.5 MB) is cached by the service worker on first visit.
2. **Map data** (130 MB) is saved only when you tap **Not saved for offline → Download for offline use**.
   It goes into the browser's private file storage (OPFS), or the Cache API on browsers without it.
3. The map always reads the saved copy first and falls back to the network.

Tested here: download, then server shut down, full reload, and panning to areas never viewed — all worked.
**Not yet tested on an iPhone.**

## Live site and updating it

Live at **https://ahiscock88.github.io/grand-canyon-geology-offline/**, served by GitHub Pages from the
`gh-pages` branch, which holds only the contents of `app/`. After changing anything in `app/`
(and running `build/finalize.py`), commit on `main` and publish with:

```bash
git push origin main && git push origin $(git subtree split --prefix app):refs/heads/gh-pages --force
```

## Putting it on your iPhone

iOS only allows service workers and offline storage on **HTTPS** sites, so the app must be hosted somewhere,
e.g. **GitHub Pages** (free; the largest file is 75 MB, under its 100 MB limit, and it supports Range requests).
Then on the phone:

1. Open the site in Safari → Share → **Add to Home Screen**.
2. Open it **from the Home Screen icon**, tap the offline badge, and download (on Wi‑Fi).
3. Check: airplane mode → force-quit → reopen → zoom around.

Data saved by a plain Safari tab can be cleared after ~7 days without use; Home Screen apps are exempt,
but iOS may still clear it if the phone runs very low on storage. The app shows if that happened.

## Rebuilding the data

Tools: `brew install tippecanoe pmtiles gdal`, plus Python with `numpy scipy freetype-py pillow`.
Source GeoJSON is in the parent folder (from https://grand-canyon-geology.s3.amazonaws.com/).

```bash
cd gcgeo-pwa/build
# label points
ogr2ogr -f GeoJSONSeq labels.geojsonl ../../geopolys.geojson -dialect sqlite -sql "SELECT unit, ST_Area(geometry)*1e6 AS area, ST_PointOnSurface(geometry) AS geometry FROM geopolys WHERE unit NOT IN ('river','water')"
# geology tiles (see filter.json)
tippecanoe -o geology.pmtiles --force -Z8 -z14 -L '{"file":"../../geopolys.geojson","layer":"geopolys"}' -L '{"file":"../../geolines.geojson","layer":"geolines"}' -L '{"file":"labels.geojsonl","layer":"geolabels"}' -J filter.json -x original --detect-shared-borders --simplification=2 --drop-smallest-as-needed
# basemap (pick a current build from https://build-metadata.protomaps.dev/builds.json)
pmtiles extract https://build.protomaps.com/20261201.pmtiles basemap.pmtiles --bbox=-114.0326,35.4754,-110.9592,36.5242 --maxzoom=14
# terrain
python fetch_dem.py dem.mbtiles 12 && python requant_dem.py dem.mbtiles && pmtiles convert dem.mbtiles terrain.pmtiles
# copy *.pmtiles into ../app/data, then:
python make_style.py ../../unit-definitions.csv ../app/style.json
python make_glyphs.py fgdcgeoage.ttf "FGDCGeoAge Regular" ../app/fonts
python finalize.py ../app        # ALWAYS run last: updates manifest + service worker version
```

## Known gaps

- **Coverage ends at 36°30′N** (source maps): no Lees Ferry / upper Marble Canyon.
- Line types `unknown` and map boundaries are hidden, as on Clark's site. Normal faults with codes 2.2.3/2.2.7
  (shown dashed/dotted here) were not drawn on his site.
- Ball-and-bar fault symbols are drawn by the app; their side is based on line direction in the data, as in Clark's style.
- No search box yet.

## Credits

- **Map compilation, unit definitions, descriptions and colors, and map style: Ryan Clark** —
  [github.com/rclark/grand-canyon-geology](https://github.com/rclark/grand-canyon-geology). The files
  `data/units.json`, the unit colors in `style.json`, `fonts/fgdcgeoage.ttf` and the geology in
  `data/geology.pmtiles` all come directly from his repository and data files. His README says he is happy to
  share the data and that people can do whatever they like with it.
- **Geologic mapping: George Billingsley and others, U.S. Geological Survey** (public domain).
- **Background map:** © OpenStreetMap contributors (ODbL), packaged by [Protomaps](https://protomaps.com).
- **Terrain:** Mapzen/Tilezen terrain tiles on AWS Open Data (USGS 3DEP and others).
- **Software:** [MapLibre GL JS](https://maplibre.org) and [PMTiles](https://github.com/protomaps/PMTiles).

### Source publications

- [Geologic map of the Mount Trumbull 30' x 60' quadrangle](http://pubs.usgs.gov/imap/i2766/)
- [Geologic map of the Grand Canyon 30' x 60' quadrangle](http://pubs.usgs.gov/imap/i-2688/)
- [Geologic map of the Valle 30' x 60' quadrangle](http://pubs.usgs.gov/sim/2006/2895/)
- [Geologic map of the Cameron 30' x 60' quadrangle](http://pubs.usgs.gov/sim/2007/2977/)
- [Geologic map of the Peach Springs 30' x 60' quadrangle](http://pubs.usgs.gov/sim/2006/2900/)
- [Geologic map of the Tuba City 30' x 60' quadrangle](http://pubs.er.usgs.gov/publication/sim3227)
