"""
The phone apps' icons (Dentist on white, Desk on dark, so the two never look alike on one phone), made from the website's own Alpha mark (public/icons/icon-512.png), so the
phone app and the website wear the same badge. Run from the repo root:  python scripts/staff-app-icons.py
Needs Pillow. Writes into apps/staff/assets/images.
"""
from PIL import Image

SRC = "public/icons/icon-512.png"
OUT = "apps/staff/assets/images/"


def mark():
    """The mark alone on a clear background: white becomes see-through, edges keep their own colour."""
    im = Image.open(SRC).convert("RGB")
    out = Image.new("RGBA", im.size)
    src, dst = im.load(), out.load()
    for y in range(im.height):
        for x in range(im.width):
            r, g, b = src[x, y]
            a = 255 - min(r, g, b)
            if a == 0:
                dst[x, y] = (255, 255, 255, 0)
                continue
            k = a / 255
            dst[x, y] = tuple(max(0, min(255, round((c - (1 - k) * 255) / k))) for c in (r, g, b)) + (a,)
    return out.crop(out.getbbox())


def placed(m, size, share, colour=None):
    """The mark centred on a clear square, filling `share` of its width. `colour`: a one-colour silhouette."""
    w = round(size * share)
    h = round(m.height * w / m.width)
    scaled = m.resize((w, h), Image.LANCZOS)
    if colour:
        flat = Image.new("RGBA", scaled.size, colour + (0,))
        flat.putalpha(scaled.getchannel("A"))
        scaled = flat
    canvas = Image.new("RGBA", (size, size), (255, 255, 255, 0))
    canvas.alpha_composite(scaled, ((size - w) // 2, (size - h) // 2))
    return canvas


m = mark()
white = lambda size: Image.new("RGBA", (size, size), (255, 255, 255, 255))

icon = white(1024)
icon.alpha_composite(placed(m, 1024, 0.72))
icon.convert("RGB").save(OUT + "icon.png")
# Android cuts its own shape out of the middle two thirds: the mark stays inside it.
placed(m, 1024, 0.5).save(OUT + "android-icon-foreground.png")
white(512).convert("RGB").save(OUT + "android-icon-background.png")
placed(m, 432, 0.5, (255, 255, 255)).save(OUT + "android-icon-monochrome.png")
splash = placed(m, 512, 1.0)
splash.crop(splash.getbbox()).save(OUT + "splash-icon.png")
fav = white(48)
fav.alpha_composite(placed(m, 48, 0.8))
fav.convert("RGB").save(OUT + "favicon.png")

# --- the Desk app: the same mark on the dark tile, its black A turned white -------------------------
DARK = (17, 19, 24)  # #111318, the apps' own near-black


def on_dark(m):
    """The mark with its black parts white; the yellow alpha keeps its colour."""
    out = m.copy()
    px = out.load()
    for y in range(out.height):
        for x in range(out.width):
            r, g, b, a = px[x, y]
            if a and max(r, g, b) - min(r, g, b) < 70:
                px[x, y] = (255, 255, 255, a)
    return out


d = on_dark(m)
dark = lambda size: Image.new("RGBA", (size, size), DARK + (255,))
desk_icon = dark(1024)
desk_icon.alpha_composite(placed(d, 1024, 0.72))
desk_icon.convert("RGB").save(OUT + "desk-icon.png")
placed(d, 1024, 0.5).save(OUT + "desk-android-icon-foreground.png")
dark(512).convert("RGB").save(OUT + "desk-android-icon-background.png")
print("icons written")
