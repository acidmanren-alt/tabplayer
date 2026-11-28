# アプリアイコン(PNG)を作るスクリプト
# 使い方: このフォルダの1つ上(TABPlayer)で  python3 tools/make-icons.py
# 追加のソフトは不要(Python だけで PNG を書き出す)。
#
# デザイン: 濃い紺の背景に、TAB譜の4本の線と黄色い再生マーク。

import struct
import zlib
from pathlib import Path

BG = (31, 36, 48)        # 背景(紺)
LINE = (200, 206, 216)   # 弦の線(明るいグレー)
ACCENT = (255, 200, 60)  # 再生マーク(黄色)
NUM = (107, 156, 255)    # フレット番号っぽい丸(青)

SS = 3  # なめらかにするため、3倍の細かさで描いてから縮める


def inside(x, y, size, maskable):
    """座標(0〜1)の点が何色かを返す"""
    # maskable アイコンは周りが切り取られることがあるので、絵を小さめに描く
    s = 0.72 if maskable else 1.0
    x = (x - 0.5) / s + 0.5
    y = (y - 0.5) / s + 0.5

    # 再生マーク(三角形): 右寄り
    tx0, ty0, ty1, tx1 = 0.56, 0.30, 0.70, 0.84
    if tx0 <= x <= tx1:
        half = (ty1 - ty0) / 2 * (1 - (x - tx0) / (tx1 - tx0))
        if abs(y - 0.5) <= half:
            return ACCENT
    # フレット番号の丸
    for cx, cy in [(0.22, 0.20), (0.40, 0.40), (0.26, 0.60), (0.44, 0.80)]:
        if (x - cx) ** 2 + (y - cy) ** 2 <= 0.045 ** 2:
            return NUM
    # 弦(横線4本)
    for ly in [0.20, 0.40, 0.60, 0.80]:
        if 0.10 <= x <= 0.90 and abs(y - ly) <= 0.018:
            return LINE
    return BG


def render(size, maskable=False, rounded=False):
    big = size * SS
    rows = []
    for py in range(size):
        row = bytearray([0])  # PNG の各行の先頭は「フィルター種別」(0=なし)
        for px in range(size):
            r = g = b = a = 0
            for sy in range(SS):
                for sx in range(SS):
                    x = (px * SS + sx + 0.5) / big
                    y = (py * SS + sy + 0.5) / big
                    alpha = 255
                    if rounded:  # 角を丸くする(Mac の Chrome などで見栄えが良い)
                        rr = 0.18
                        cx = min(max(x, rr), 1 - rr)
                        cy = min(max(y, rr), 1 - rr)
                        if (x - cx) ** 2 + (y - cy) ** 2 > rr ** 2:
                            alpha = 0
                    c = inside(x, y, size, maskable)
                    r += c[0] * alpha; g += c[1] * alpha; b += c[2] * alpha; a += alpha
            n = SS * SS
            if a:
                row += bytes([r // a, g // a, b // a, a // n])
            else:
                row += bytes([0, 0, 0, 0])
        rows.append(bytes(row))
    return png(size, size, b"".join(rows))


def png(w, h, raw):
    def chunk(kind, data):
        c = struct.pack(">I", len(data)) + kind + data
        return c + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)
    ihdr = struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)  # 8bit RGBA
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")


out = Path(__file__).resolve().parent.parent / "icons"
out.mkdir(exist_ok=True)
(out / "icon-192.png").write_bytes(render(192, rounded=True))
(out / "icon-512.png").write_bytes(render(512, rounded=True))
(out / "icon-maskable-512.png").write_bytes(render(512, maskable=True))
(out / "apple-touch-icon.png").write_bytes(render(180))  # iPhone/iPad 用(角はiOSが自動で丸める)
print("icons/ にアイコンを書き出しました")
