"""Convert a TTF into MapLibre SDF glyph PBFs (range 0-255), fontnik-compatible.

Usage: python make_glyphs.py FONT.ttf "Font Stack Name" OUT_DIR
       python make_glyphs.py --inspect FILE.pbf CHAR    (print metrics of one glyph)
"""
import sys
import numpy as np
import freetype
from scipy.ndimage import distance_transform_edt

SIZE, BUFFER, RADIUS, CUTOFF = 24, 3, 8, 0.25


# --- minimal protobuf encoding/decoding -------------------------------------
def varint(n):
    out = bytearray()
    while True:
        b = n & 0x7F
        n >>= 7
        if n:
            out.append(b | 0x80)
        else:
            out.append(b)
            return bytes(out)


def zigzag(n):
    return (n << 1) ^ (n >> 31)


def field_varint(num, v):
    return varint(num << 3) + varint(v)


def field_bytes(num, b):
    return varint((num << 3) | 2) + varint(len(b)) + b


def read_varint(buf, i):
    shift = n = 0
    while True:
        b = buf[i]
        i += 1
        n |= (b & 0x7F) << shift
        shift += 7
        if not b & 0x80:
            return n, i


def parse(buf):
    i, out = 0, []
    while i < len(buf):
        key, i = read_varint(buf, i)
        num, wt = key >> 3, key & 7
        if wt == 0:
            v, i = read_varint(buf, i)
        elif wt == 2:
            ln, i = read_varint(buf, i)
            v = buf[i:i + ln]
            i += ln
        else:
            raise ValueError(wt)
        out.append((num, v))
    return out


# --- SDF ---------------------------------------------------------------------
def sdf(bitmap):
    h, w = bitmap.shape
    padded = np.zeros((h + 2 * BUFFER, w + 2 * BUFFER), dtype=float)
    padded[BUFFER:BUFFER + h, BUFFER:BUFFER + w] = bitmap / 255.0
    inside = padded > 0.5
    d_out = distance_transform_edt(~inside)
    d_in = distance_transform_edt(inside)
    d = d_out - d_in
    vals = 255 - 255 * (d / RADIUS + CUTOFF)
    return np.clip(np.round(vals), 0, 255).astype(np.uint8)


def build(ttf, name, outdir):
    import os
    face = freetype.Face(ttf)
    face.set_char_size(SIZE * 64)
    ascender = face.size.ascender >> 6
    glyphs = b""
    for cp in range(0, 256):
        if face.get_char_index(cp) == 0:
            continue
        face.load_char(cp, freetype.FT_LOAD_RENDER | freetype.FT_LOAD_NO_HINTING)
        g = face.glyph
        bm = g.bitmap
        w, h = bm.width, bm.rows
        msg = field_varint(1, cp)
        if w and h:
            arr = np.array(bm.buffer, dtype=np.uint8).reshape(h, bm.pitch)[:, :w]
            msg += field_bytes(2, sdf(arr).tobytes())
        msg += field_varint(3, w) + field_varint(4, h)
        msg += field_varint(5, zigzag(g.bitmap_left))
        msg += field_varint(6, zigzag(g.bitmap_top - ascender))
        msg += field_varint(7, int(round(g.advance.x / 64)))
        glyphs += field_bytes(3, msg)
    stack = field_bytes(1, name.encode()) + field_bytes(2, b"0-255") + glyphs
    os.makedirs(os.path.join(outdir, name), exist_ok=True)
    with open(os.path.join(outdir, name, "0-255.pbf"), "wb") as f:
        f.write(field_bytes(1, stack))
    # Empty files for other ranges so requests don't 404.
    for r in ("256-511", "8192-8447"):
        empty = field_bytes(1, field_bytes(1, name.encode()) + field_bytes(2, r.encode()))
        with open(os.path.join(outdir, name, f"{r}.pbf"), "wb") as f:
            f.write(empty)


def inspect(pbf, ch):
    data = open(pbf, "rb").read()
    for num, stack in parse(data):
        for n2, v in parse(stack):
            if n2 == 3:
                fields = dict((k, x) for k, x in parse(v) if k != 2)
                if fields.get(1) == ord(ch):
                    unz = lambda z: (z >> 1) ^ -(z & 1)
                    print(dict(id=fields[1], w=fields.get(3), h=fields.get(4), left=unz(fields.get(5, 0)),
                               top=unz(fields.get(6, 0)), adv=fields.get(7)))


if __name__ == "__main__":
    if sys.argv[1] == "--inspect":
        inspect(sys.argv[2], sys.argv[3])
    elif sys.argv[1] == "--metrics":
        face = freetype.Face(sys.argv[2]); face.set_char_size(SIZE * 64)
        face.load_char(sys.argv[3], freetype.FT_LOAD_RENDER | freetype.FT_LOAD_NO_HINTING)
        g = face.glyph
        print(dict(w=g.bitmap.width, h=g.bitmap.rows, left=g.bitmap_left, top=g.bitmap_top,
                   asc=face.size.ascender >> 6, adv=g.advance.x / 64))
    else:
        build(sys.argv[1], sys.argv[2], sys.argv[3])
