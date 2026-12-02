# Рисует простые значки «H» для расширения. Запуск: python3 (нужен Pillow) tools/make-icons.py
import os, sys
from PIL import Image, ImageDraw, ImageFont
out = os.path.join(os.path.dirname(__file__), "..", "extension", "images")
os.makedirs(out, exist_ok=True)
font_path = "/System/Library/Fonts/Supplemental/Arial Bold.ttf"
def draw(size, name, toolbar=False):
    im = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    if not toolbar:
        d.rounded_rectangle([0, 0, size - 1, size - 1], radius=size // 5, fill=(32, 96, 200, 255))
    f = ImageFont.truetype(font_path, int(size * 0.72))
    color = (0, 0, 0, 255) if toolbar else (255, 255, 255, 255)
    d.text((size / 2, size / 2), "H", font=f, fill=color, anchor="mm")
    im.save(os.path.join(out, name))
for s in (48, 96, 128, 256, 512):
    draw(s, f"icon-{s}.png")

# Значок на панели Safari: синяя «H» — Claude впущен на эту вкладку, бледная — нет.
def tb(size, name, fill, letter):
    im = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle([0, 0, size - 1, size - 1], radius=size // 4, fill=fill)
    f = ImageFont.truetype(font_path, int(size * 0.74))
    d.text((size / 2, size / 2 + size * 0.02), "H", font=f, fill=letter, anchor="mm")
    im.save(os.path.join(out, name))
for s in (16, 19, 32, 38):
    tb(s, f"tb-on-{s}.png", (0, 110, 255, 255), (255, 255, 255, 255))
    tb(s, f"tb-off-{s}.png", (150, 150, 150, 70), (120, 120, 120, 150))
print("ok")
