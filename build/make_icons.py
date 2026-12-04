"""Draw the app icon: canyon strata cut by a V-shaped canyon."""
import sys
from PIL import Image, ImageDraw
out = sys.argv[1]
S = 1024
im = Image.new("RGB", (S, S), "#f2ead8")
d = ImageDraw.Draw(im)
bands = ["#f6e7c1", "#e9b8a0", "#d8c27a", "#c8644a", "#b5b5a0", "#f0c9a3", "#8f9a6e", "#6c5a7a"]
top, h = 300, 72
d.rectangle([0, 0, S, top], fill="#8fc1e0")
for i, c in enumerate(bands):
    d.rectangle([0, top + i * h, S, top + (i + 1) * h], fill=c)
d.rectangle([0, top + len(bands) * h, S, S], fill="#4b3b55")
# canyon cut
poly = [(250, top), (774, top), (640, 560), (590, 760), (545, 930), (479, 930), (434, 760), (384, 560)]
d.polygon(poly, fill="#3d2f2a")
d.line([(512, 930), (512, S)], fill="#3d8fc4", width=40)
d.rectangle([490, 900, 534, S], fill="#3d8fc4")
for size, name in [(512, "icon-512.png"), (192, "icon-192.png"), (180, "apple-touch-icon.png")]:
    im.resize((size, size), Image.LANCZOS).save(f"{out}/{name}")
