#!/usr/bin/env python3
"""Write GetEmojicon PWA PNG icons from scripts/ge-pwa-master.jpg.

Standard icons are full-bleed Lanczos resizes of the square master.
The maskable icon insets that artwork by ~10% on each edge and fills the
margin with the master's top-left indigo so the 4-icon mark stays inside
Android's 80% safe circle.
"""
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
MASTER = Path(__file__).resolve().parent / "ge-pwa-master.jpg"
OUT = ROOT / "icons"
MASKABLE_PAD = 0.10


def load_master():
    master = Image.open(MASTER).convert("RGB")
    if master.size[0] != master.size[1]:
        raise SystemExit(f"Master must be square, got {master.size}")
    return master


def sample_edge_indigo(master):
    return master.getpixel((0, 0))


def write_png(image, path):
    path.parent.mkdir(parents=True, exist_ok=True)
    image.save(path, format="PNG", optimize=True)


def standard_icon(master, size):
    return master.resize((size, size), Image.Resampling.LANCZOS)


def maskable_icon(master, size=512, pad=MASKABLE_PAD):
    indigo = sample_edge_indigo(master)
    canvas = Image.new("RGB", (size, size), indigo)
    inner = max(1, int(round(size * (1 - 2 * pad))))
    scaled = master.resize((inner, inner), Image.Resampling.LANCZOS)
    offset = (size - inner) // 2
    canvas.paste(scaled, (offset, offset))
    return canvas


def write_icons():
    master = load_master()
    files = {
        "icon-192.png": standard_icon(master, 192),
        "icon-512.png": standard_icon(master, 512),
        "icon-512-maskable.png": maskable_icon(master, 512),
        "apple-touch-icon.png": standard_icon(master, 180),
    }
    for name, image in files.items():
        write_png(image, OUT / name)
        print(f"wrote icons/{name} {image.size[0]}x{image.size[1]}")


if __name__ == "__main__":
    write_icons()
