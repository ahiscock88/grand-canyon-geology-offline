"""Download Terrarium-encoded elevation tiles (AWS Open Data, public) for the map
extent and pack them into an MBTiles file, ready for `pmtiles convert`.

Usage: python fetch_dem.py OUT.mbtiles [MAXZOOM]
"""
import math
import sqlite3
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor

BBOX = (-114.0326, 35.4754, -110.9592, 36.5242)  # same as Clark's maxBounds
URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"


def tile_xy(lon, lat, z):
    n = 2 ** z
    x = int((lon + 180) / 360 * n)
    y = int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n)
    return x, y


def tiles(minz, maxz):
    for z in range(minz, maxz + 1):
        x0, y0 = tile_xy(BBOX[0], BBOX[3], z)
        x1, y1 = tile_xy(BBOX[2], BBOX[1], z)
        for x in range(x0, x1 + 1):
            for y in range(y0, y1 + 1):
                yield z, x, y


def get(t):
    z, x, y = t
    req = urllib.request.Request(URL.format(z=z, x=x, y=y), headers={"User-Agent": "gcgeo-build"})
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                return t, r.read()
        except Exception:
            if attempt == 3:
                raise


def main():
    out = sys.argv[1]
    maxz = int(sys.argv[2]) if len(sys.argv) > 2 else 12
    todo = list(tiles(5, maxz))
    print(f"{len(todo)} tiles")
    db = sqlite3.connect(out)
    db.executescript("""
        DROP TABLE IF EXISTS tiles; DROP TABLE IF EXISTS metadata;
        CREATE TABLE metadata (name text, value text);
        CREATE TABLE tiles (zoom_level integer, tile_column integer, tile_row integer, tile_data blob);
        CREATE UNIQUE INDEX tile_index on tiles (zoom_level, tile_column, tile_row);
    """)
    meta = {
        "name": "terrain", "format": "png", "type": "baselayer", "minzoom": "5", "maxzoom": str(maxz),
        "bounds": ",".join(map(str, BBOX)),
        "attribution": "Terrain: Mapzen/Tilezen terrain tiles (AWS Open Data); USGS 3DEP and others",
    }
    db.executemany("INSERT INTO metadata VALUES (?,?)", meta.items())
    total = 0
    with ThreadPoolExecutor(16) as ex:
        for i, ((z, x, y), data) in enumerate(ex.map(get, todo)):
            db.execute("INSERT INTO tiles VALUES (?,?,?,?)", (z, x, (2 ** z - 1) - y, data))
            total += len(data)
            if i % 200 == 0:
                print(i, f"{total/1e6:.1f} MB", flush=True)
    db.commit()
    print(f"done: {total/1e6:.1f} MB")


if __name__ == "__main__":
    main()
