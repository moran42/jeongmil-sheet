"""PNG 아이콘 생성기 (외부 라이브러리 없이 zlib 만 사용).

python tools/make_icons.py  ->  icon-192.png, icon-512.png, apple-touch-icon.png
"""
import math
import os
import struct
import zlib

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def clamp(v, lo=0.0, hi=1.0):
    return max(lo, min(hi, v))


def sd_round_rect(px, py, cx, cy, hw, hh, r):
    qx = abs(px - cx) - (hw - r)
    qy = abs(py - cy) - (hh - r)
    outside = math.hypot(max(qx, 0.0), max(qy, 0.0))
    inside = min(max(qx, qy), 0.0)
    return outside + inside - r


def sd_segment(px, py, ax, ay, bx, by):
    pax, pay = px - ax, py - ay
    bax, bay = bx - ax, by - ay
    h = clamp((pax * bax + pay * bay) / (bax * bax + bay * bay))
    return math.hypot(pax - bax * h, pay - bay * h)


def mix(a, b, t):
    return tuple(a[i] + (b[i] - a[i]) * t for i in range(3))


def render(size):
    s = size
    c1, c2 = (59, 130, 255), (74, 47, 224)
    white = (255, 255, 255)
    tab = (207, 216, 255)
    ink = (47, 91, 255)
    rows = []
    for y in range(s):
        row = bytearray([0])
        for x in range(s):
            px, py = x + 0.5, y + 0.5
            col = mix(c1, c2, (px + py) / (2 * s))

            # 시트(흰 종이)
            d = sd_round_rect(px, py, 0.5 * s, 0.5 * s, 0.205 * s, 0.28 * s, 0.06 * s)
            col = mix(col, white, clamp(0.5 - d))

            # 클립
            d = sd_round_rect(px, py, 0.5 * s, 0.205 * s, 0.1 * s, 0.045 * s, 0.03 * s)
            col = mix(col, tab, clamp(0.5 - d))

            # 체크 표시
            w = 0.03 * s
            d1 = sd_segment(px, py, 0.385 * s, 0.51 * s, 0.47 * s, 0.595 * s) - w
            d2 = sd_segment(px, py, 0.47 * s, 0.595 * s, 0.625 * s, 0.415 * s) - w
            col = mix(col, ink, clamp(0.5 - min(d1, d2)))

            row += bytes(int(round(v)) for v in col)
        rows.append(bytes(row))
    return b''.join(rows)


def write_png(path, size):
    raw = render(size)

    def chunk(tag, data):
        body = tag + data
        return struct.pack('>I', len(data)) + body + struct.pack('>I', zlib.crc32(body) & 0xFFFFFFFF)

    png = b'\x89PNG\r\n\x1a\n'
    png += chunk(b'IHDR', struct.pack('>IIBBBBB', size, size, 8, 2, 0, 0, 0))
    png += chunk(b'IDAT', zlib.compress(raw, 9))
    png += chunk(b'IEND', b'')
    with open(path, 'wb') as fh:
        fh.write(png)
    print('wrote', path)


if __name__ == '__main__':
    write_png(os.path.join(ROOT, 'icon-192.png'), 192)
    write_png(os.path.join(ROOT, 'icon-512.png'), 512)
    write_png(os.path.join(ROOT, 'apple-touch-icon.png'), 180)
