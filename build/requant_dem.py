"""Drop sub-metre precision from Terrarium tiles (blue channel) so they compress much better."""
import io, sqlite3, sys
from PIL import Image
db = sqlite3.connect(sys.argv[1])
rows = db.execute("SELECT zoom_level,tile_column,tile_row,tile_data FROM tiles").fetchall()
before = after = 0
for z, x, y, data in rows:
    im = Image.open(io.BytesIO(data)).convert("RGB")
    r, g, b = im.split()
    b = b.point(lambda v: 0)
    out = io.BytesIO()
    Image.merge("RGB", (r, g, b)).save(out, "PNG", optimize=True)
    nd = out.getvalue()
    before += len(data); after += len(nd)
    db.execute("UPDATE tiles SET tile_data=? WHERE zoom_level=? AND tile_column=? AND tile_row=?", (nd, z, x, y))
db.commit(); db.execute("VACUUM")
print(f"{before/1e6:.1f} MB -> {after/1e6:.1f} MB")
