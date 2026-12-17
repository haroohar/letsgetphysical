"""Generate the synthetic calibration set (deterministic, seeded).

Covers the technical checks: resolution, blur, JPEG compression, letterbox bars,
transparency and blank images. Semantic cases (watermarks, garbled text, AI defects,
screenshots) need real images: see calibration/real/README.md.

Usage: python calibration/generate.py [out_dir]   (default calibration/generated)
"""
from __future__ import annotations

import json
import sys
import zlib
from pathlib import Path

import cv2
import numpy as np

OUT = Path(sys.argv[1] if len(sys.argv) > 1 else Path(__file__).parent / "generated")
SIZES = [(1024, 1024), (1024, 1536), (1536, 1024)]  # ChatGPT output sizes (w, h)
PALETTES = [
    [(38, 70, 83), (42, 157, 143), (233, 196, 106), (244, 162, 97), (231, 111, 81)],
    [(13, 27, 42), (27, 38, 59), (65, 90, 119), (119, 141, 169), (224, 225, 221)],
    [(88, 129, 87), (163, 177, 138), (218, 215, 205), (58, 90, 64), (52, 78, 65)],
]


def rng_for(*key) -> np.random.Generator:
    return np.random.default_rng(zlib.crc32(repr(("calib",) + key).encode()))


def fractal(rng, w, h, octaves=7, persistence=0.55) -> np.ndarray:
    """Multi-octave value noise in 0..1: a natural, photo-like texture with fine detail."""
    acc = np.zeros((h, w), np.float32)
    amp, total = 1.0, 0.0
    for o in range(octaves):
        cells = 2 ** (o + 2)
        small = rng.random((max(2, cells * h // max(w, h)), max(2, cells * w // max(w, h)))).astype(np.float32)
        acc += amp * cv2.resize(small, (w, h), interpolation=cv2.INTER_CUBIC)
        total += amp
        amp *= persistence
    acc /= total
    return (acc - acc.min()) / (acc.max() - acc.min() + 1e-6)


def colourise(field: np.ndarray, palette) -> np.ndarray:
    pal = np.array(palette, np.float32)[:, ::-1]  # RGB → BGR
    idx = field * (len(pal) - 1)
    lo = np.floor(idx).astype(int).clip(0, len(pal) - 2)
    t = (idx - lo)[..., None]
    return (pal[lo] * (1 - t) + pal[lo + 1] * t).astype(np.uint8)


def shapes(img, rng, n, max_r):
    h, w = img.shape[:2]
    for _ in range(n):
        c = tuple(int(x) for x in rng.integers(0, 255, 3))
        x, y = int(rng.integers(0, w)), int(rng.integers(0, h))
        kind = rng.random()
        if kind < 0.4:
            cv2.circle(img, (x, y), int(rng.integers(3, max_r)), c, -1, cv2.LINE_AA)
        elif kind < 0.7:
            pts = rng.integers(-max_r, max_r, (int(rng.integers(3, 7)), 2)) + [x, y]
            cv2.fillPoly(img, [pts.astype(np.int32)], c, cv2.LINE_AA)
        else:
            cv2.line(img, (x, y), (int(rng.integers(0, w)), int(rng.integers(0, h))), c, int(rng.integers(1, 4)), cv2.LINE_AA)
    return img


def style(name: str, w: int, h: int, seed: int) -> np.ndarray:
    rng = rng_for(name, w, h, seed)
    pal = PALETTES[seed % len(PALETTES)]
    if name == "vector":  # flat illustration with hard edges
        img = np.full((h, w, 3), pal[2][::-1], np.uint8)
        return shapes(img, rng, 220, 90)
    if name == "texture":  # photo-like natural texture with detail down to the pixel
        return colourise(fractal(rng, w, h, octaves=10, persistence=0.62), pal)
    if name == "clouds":  # legitimately soft content: no pixel-level detail anywhere
        return colourise(fractal(rng, w, h), pal)
    if name == "minimal":  # mostly smooth sky gradient, a few sharp shapes
        y = np.linspace(0, 1, h, dtype=np.float32)[:, None].repeat(w, 1)
        img = colourise(y * 0.7 + 0.15, pal)
        return shapes(img, rng, 12, 120)
    if name == "painterly":  # soft washes with fine paper grain
        img = colourise(fractal(rng, w, h, octaves=4), pal)
        img = shapes(img, rng, 60, 140)
        img = cv2.GaussianBlur(img, (0, 0), 0.8)
        grain = (fractal(rng, w, h, octaves=9, persistence=0.8) - 0.5) * 18
        return np.clip(img.astype(np.float32) + grain[..., None], 0, 255).astype(np.uint8)
    if name == "poster":  # large text and graphic shapes
        img = colourise(fractal(rng, w, h, octaves=3), pal)
        img = shapes(img, rng, 30, 80)
        scale = w / 400
        for i, word in enumerate(["TEL AVIV", "SUNSET", "1987"]):
            cv2.putText(img, word, (int(w * 0.08), int(h * (0.25 + i * 0.25))), cv2.FONT_HERSHEY_DUPLEX, scale, (250, 250, 250), max(2, int(scale * 2)), cv2.LINE_AA)
        return img
    if name == "bokeh":  # sharp subject in the middle, heavily blurred background
        bg = cv2.GaussianBlur(colourise(fractal(rng, w, h), pal), (0, 0), 8)
        subject = shapes(colourise(fractal(rng, w, h), pal), rng, 120, 40)
        mask = np.zeros((h, w), np.float32)
        cv2.ellipse(mask, (w // 2, h // 2), (w // 4, h // 3), 0, 0, 360, 1.0, -1, cv2.LINE_AA)
        mask = mask[..., None]
        return (subject * mask + bg * (1 - mask)).astype(np.uint8)
    if name == "photo":  # texture + objects + lighting falloff
        img = shapes(colourise(fractal(rng, w, h), pal), rng, 80, 70)
        yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
        light = 1.1 - 0.5 * (((xx - w * 0.3) / w) ** 2 + ((yy - h * 0.3) / h) ** 2)
        return np.clip(img * light[..., None], 0, 255).astype(np.uint8)
    raise ValueError(name)


STYLES = ["vector", "texture", "minimal", "painterly", "poster", "bokeh", "photo"]
entries: list[dict] = []


def save(name: str, img: np.ndarray | bytes, label: str, codes: list[str] | None = None, note: str = "", ext: str = "png", quality: int = 95):
    path = OUT / f"{name}.{ext}"
    if isinstance(img, bytes):
        path.write_bytes(img)
    elif ext == "jpg":
        path.write_bytes(cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, quality])[1].tobytes())
    else:
        path.write_bytes(cv2.imencode(".png", img)[1].tobytes())
    entries.append({"file": path.name, "label": label, "codes": codes or [], "note": note})


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    for old in OUT.iterdir():
        old.unlink()

    for s in STYLES:
        for (w, h) in SIZES:
            for seed in (0, 1):
                save(f"good_{s}_{w}x{h}_{seed}", style(s, w, h, seed), "good")
        base = style(s, 1024, 1536, 2)
        save(f"good_{s}_jpeg90", base, "good", note="JPEG upload at quality 90", ext="jpg", quality=90)
        if s in ("texture", "vector", "photo"):
            save(f"good_{s}_2048", style(s, 2048, 2048, 3), "good", note="large upload")

        # Borderline: reported, never counted as a pass/fail error.
        save(f"either_{s}_blur1.5", cv2.GaussianBlur(base, (0, 0), 1.5), "either", note="slight blur")
        save(f"either_{s}_jpeg30", base, "either", note="JPEG quality 30", ext="jpg", quality=30)

        for sigma in (2.5, 4, 6):
            save(f"bad_{s}_blur{sigma}", cv2.GaussianBlur(base, (0, 0), sigma), "bad", ["blurry"], f"Gaussian blur sigma {sigma}")
        for q in (6, 12):
            save(f"bad_{s}_jpeg{q}", base, "bad", ["jpeg_artifacts"], f"JPEG quality {q}", ext="jpg", quality=q)
        save(f"bad_{s}_blur12", cv2.GaussianBlur(base, (0, 0), 12), "bad", ["blurry"], "extreme blur, no edges left")
        small = cv2.resize(base, (341, 512), interpolation=cv2.INTER_AREA)
        save(f"bad_{s}_upscaled3x", cv2.resize(small, (1024, 1536), interpolation=cv2.INTER_CUBIC), "bad", ["blurry"], "small image upscaled 3x")

    # Each is just under 50 PPI at 30 × 40 cm (needs at least 591 × 787 px).
    for i, (w, h) in enumerate([(512, 512), (580, 870), (768, 768), (870, 580), (590, 900)]):
        save(f"bad_tiny_{w}x{h}", style(STYLES[i], w, h, 0), "bad", ["too_few_pixels"])

    for i, (s, colour, vertical) in enumerate([("photo", 0, True), ("vector", 255, True), ("texture", 0, False), ("poster", 255, False)]):
        if vertical:
            content = style(s, 1536, 864, 4)
            img = cv2.copyMakeBorder(content, 336, 336, 0, 0, cv2.BORDER_CONSTANT, value=(colour,) * 3)
        else:
            content = style(s, 864, 1536, 4)
            img = cv2.copyMakeBorder(content, 0, 0, 336, 336, cv2.BORDER_CONSTANT, value=(colour,) * 3)
        save(f"bad_letterbox_{s}_{i}", img, "bad", ["letterbox"], "bars on two opposite edges")

    for s in ("vector", "poster", "photo"):
        img = style(s, 1024, 1536, 5)
        alpha = np.zeros((1536, 1024), np.uint8)
        cv2.ellipse(alpha, (512, 768), (380, 600), 0, 0, 360, 255, -1, cv2.LINE_AA)
        save(f"bad_transparent_{s}", np.dstack([img, alpha]), "bad", ["transparency"], "sticker with transparent background")

    # Soft content can't be told apart from blur by metrics alone: report it, don't score it.
    for (w, h) in SIZES:
        save(f"either_clouds_{w}x{h}", style("clouds", w, h, 0), "either", note="soft content, no fine detail: refused today")

    save("bad_blank_flat", np.full((1536, 1024, 3), 245, np.uint8), "bad", ["near_blank"])
    grad = np.linspace(120, 132, 1536, dtype=np.float32)[:, None, None].repeat(1024, 1).repeat(3, 2)
    save("bad_blank_faint_gradient", grad.astype(np.uint8), "bad", ["near_blank"])
    save("bad_not_an_image", b"\x89PNG\r\n\x1a\nthis is not really a png", "bad", ["undecodable"])

    (OUT / "labels.json").write_text(json.dumps(entries, indent=1))
    counts = {k: sum(e["label"] == k for e in entries) for k in ("good", "bad", "either")}
    print(f"wrote {len(entries)} images to {OUT}: {counts}")


if __name__ == "__main__":
    main()
