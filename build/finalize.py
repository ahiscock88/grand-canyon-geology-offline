"""Write data/manifest.json (offline file list) and sw.js (app-shell cache) for the app.
Run after any change to app files or data. Usage: python finalize.py ../app
"""
import hashlib
import json
import os
import sys

app = os.path.abspath(sys.argv[1])
DATA = ["geology.pmtiles", "basemap.pmtiles", "terrain.pmtiles"]


def h(path):
    m = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            m.update(chunk)
    return m.hexdigest()


# 1. data manifest
files = [{"name": n, "size": os.path.getsize(os.path.join(app, "data", n))} for n in DATA]
data_hash = hashlib.sha256("".join(h(os.path.join(app, "data", n)) for n in DATA).encode()).hexdigest()[:10]
manifest = {"version": data_hash, "files": files}
json.dump(manifest, open(os.path.join(app, "data", "manifest.json"), "w"), indent=1)

# 2. web app manifest
webmanifest = {
    "name": "Grand Canyon Geology",
    "short_name": "GC Geology",
    "description": "Offline geologic map of the Grand Canyon (USGS data compiled by Ryan Clark).",
    "start_url": "./",
    "scope": "./",
    "display": "standalone",
    "background_color": "#efe9df",
    "theme_color": "#3d2f2a",
    "icons": [
        {"src": "icons/icon-192.png", "sizes": "192x192", "type": "image/png"},
        {"src": "icons/icon-512.png", "sizes": "512x512", "type": "image/png"},
        {"src": "icons/icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable"},
    ],
}
json.dump(webmanifest, open(os.path.join(app, "manifest.webmanifest"), "w"), indent=1)

# 3. service worker: precache everything except the big data files
shell = []
for root, _, names in os.walk(app):
    for n in names:
        rel = os.path.relpath(os.path.join(root, n), app).replace(os.sep, "/")
        if rel.endswith(".pmtiles") or rel == "sw.js" or n.startswith("."):
            continue
        shell.append(rel)
shell.sort()
shell_hash = hashlib.sha256("".join(h(os.path.join(app, p)) for p in shell).encode()).hexdigest()[:10]
template = open(os.path.join(os.path.dirname(__file__), "sw.template.js")).read()
sw = template.replace("__VERSION__", shell_hash).replace("__FILES__", json.dumps(["./"] + shell, indent=1))
open(os.path.join(app, "sw.js"), "w").write(sw)
total = sum(f["size"] for f in files)
print(f"data {data_hash} ({total/1e6:.1f} MB), shell {shell_hash} ({len(shell)} files)")
