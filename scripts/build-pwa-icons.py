#!/usr/bin/env python3
"""Write GetEmojicon PWA PNG icons from scripts/ge-pwa-master.jpg.

Standard icons are full-bleed Lanczos resizes of the square master.
The maskable icon insets that artwork by ~10% on each edge and fills the
margin with the master's top-left indigo so the 4-icon mark stays inside
Android's 80% safe circle.

Browser-tab favicons are Lanczos resizes of icons/icon-512.png, with a
light unsharp mask at 16 and 32 so the 4-icon mark stays readable.
"""
from io import BytesIO
from pathlib import Path
import struct

from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
MASTER = Path(__file__).resolve().parent / "ge-pwa-master.jpg"
OUT = ROOT / "icons"
MASKABLE_PAD = 0.10
FAVICON_SIZES = (16, 32, 48)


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


def favicon_image(source, size):
    image = source.resize((size, size), Image.Resampling.LANCZOS)
    if size <= 32:
        image = image.filter(ImageFilter.UnsharpMask(radius=0.6, percent=170, threshold=1))
    return image.convert("RGB")


def png_bytes(image):
    buf = BytesIO()
    image.save(buf, format="PNG", optimize=True)
    return buf.getvalue()


def write_ico(path, images):
    payloads = [png_bytes(image) for image in images]
    count = len(images)
    offset = 6 + 16 * count
    entries = []
    for image, payload in zip(images, payloads):
        width, height = image.size
        entries.append(
            struct.pack(
                "<BBBBHHII",
                width if width < 256 else 0,
                height if height < 256 else 0,
                0,
                0,
                1,
                32,
                len(payload),
                offset,
            )
        )
        offset += len(payload)
    path.write_bytes(struct.pack("<HHH", 0, 1, count) + b"".join(entries) + b"".join(payloads))


def write_favicons():
    source_path = OUT / "icon-512.png"
    source = Image.open(source_path).convert("RGB")
    if source.size != (512, 512):
        raise SystemExit(f"icon-512.png must be 512x512, got {source.size}")
    images = {size: favicon_image(source, size) for size in FAVICON_SIZES}
    write_png(images[16], ROOT / "favicon-16x16.png")
    write_png(images[32], ROOT / "favicon-32x32.png")
    write_ico(ROOT / "favicon.ico", [images[16], images[32], images[48]])
    print("wrote favicon-16x16.png 16x16")
    print("wrote favicon-32x32.png 32x32")
    print("wrote favicon.ico 16x16+32x32+48x48")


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
    write_favicons()


if __name__ == "__main__":
    write_icons()
