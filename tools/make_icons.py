#!/usr/bin/env python3
"""生成扩展图标：蓝色底 + 白色柱状条（象征查询/监控）。纯标准库，无第三方依赖。

用法：python3 tools/make_icons.py
生成 icons/icon16.png / icon48.png / icon128.png，并在 manifest.json 中
自动补上 "icons" 声明（若尚未声明），随后在 chrome://extensions 刷新扩展即可。
"""
import struct
import zlib
import os
import json

def chunk(tag, data):
    return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xffffffff)

def write_png(path, size):
    bg = (37, 99, 235)      # #2563eb
    fg = (255, 255, 255)
    rows = []
    # 三根柱子的位置和高度（按比例）
    bars = [(0.24, 0.42), (0.46, 0.66), (0.68, 0.88)]  # (中心x比例, 高度比例)
    bar_w = 0.14
    for y in range(size):
        row = bytearray()
        row.append(0)  # filter type 0
        for x in range(size):
            fx = x / size
            fy = 1 - y / size  # 从底部算起的高度
            in_bar = any(abs(fx - cx) < bar_w / 2 and fy < h for cx, h in bars)
            r, g, b = fg if in_bar else bg
            row += bytes((r, g, b))
        rows.append(bytes(row))
    raw = b"".join(rows)
    png = (b"\x89PNG\r\n\x1a\n"
           + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0))
           + chunk(b"IDAT", zlib.compress(raw, 9))
           + chunk(b"IEND", b""))
    with open(path, "wb") as f:
        f.write(png)

base = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "icons")
os.makedirs(base, exist_ok=True)
for s in (16, 48, 128):
    write_png(os.path.join(base, "icon%d.png" % s), s)
    print("written icon%d.png" % s)

# 自动补上 manifest 的 icons 声明（仓库默认不带图标，避免 clone 后无法加载）
m_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "manifest.json")
with open(m_path, "r", encoding="utf-8") as f:
    m = json.load(f)
if "icons" not in m:
    m["icons"] = {
        "16": "icons/icon16.png",
        "48": "icons/icon48.png",
        "128": "icons/icon128.png"
    }
    with open(m_path, "w", encoding="utf-8") as f:
        json.dump(m, f, ensure_ascii=False, indent=2)
        f.write("\n")
    print("manifest.json: icons 声明已补上，请刷新 chrome://extensions")
