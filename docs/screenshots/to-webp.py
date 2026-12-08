"""Converts capture.mjs PNGs to the WebP files the README uses: python to-webp.py <png dir> [out dir]."""
import pathlib
import sys

from PIL import Image

src = pathlib.Path(sys.argv[1])
out = pathlib.Path(sys.argv[2] if len(sys.argv) > 2 else pathlib.Path(__file__).parent)
for png in sorted(src.glob('*.png')):
    im = Image.open(png).convert('RGB')
    if im.width > 1600:
        im = im.resize((1600, round(im.height * 1600 / im.width)), Image.LANCZOS)
    target = out / (png.stem + '.webp')
    im.save(target, 'WEBP', quality=80, method=6)
    print(target.name, target.stat().st_size // 1024, 'KB')
