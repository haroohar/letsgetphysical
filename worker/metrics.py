"""Stage 2 of the quality gate: technical image metrics (PRD: Quality-check pipeline).

Returns raw measurements only. Thresholds and verdicts live in the Node server
(src/thresholds.ts) so they can be tuned in one place against the calibration set.
"""
from __future__ import annotations

import time

import cv2
import numpy as np

METRICS_VERSION = "metrics-2"
MAX_ANALYSIS_SIDE = 2048  # blur, noise and blank checks run on at most this long side
TILE_GRID = 4


class DecodeError(ValueError):
    pass


def decode(buf: bytes) -> np.ndarray:
    img = cv2.imdecode(np.frombuffer(buf, np.uint8), cv2.IMREAD_UNCHANGED)
    if img is None:
        raise DecodeError("could not decode image")
    if img.dtype == np.uint16:
        img = (img >> 8).astype(np.uint8)
    if img.ndim == 2:
        img = cv2.cvtColor(img, cv2.COLOR_GRAY2BGR)
    return img


def split_alpha(img: np.ndarray) -> tuple[np.ndarray, float]:
    """Composite over white and return (BGR image, fraction of non-opaque pixels)."""
    if img.shape[2] != 4:
        return img, 0.0
    alpha = img[:, :, 3].astype(np.float32) / 255.0
    transparent = float(np.mean(img[:, :, 3] < 250))
    bgr = img[:, :, :3].astype(np.float32)
    white = np.full_like(bgr, 255.0)
    out = bgr * alpha[..., None] + white * (1 - alpha[..., None])
    return out.astype(np.uint8), transparent


def limit_side(gray: np.ndarray, max_side: int) -> np.ndarray:
    h, w = gray.shape
    scale = max_side / max(h, w)
    if scale >= 1:
        return gray
    return cv2.resize(gray, (round(w * scale), round(h * scale)), interpolation=cv2.INTER_AREA)


EDGE_MIN_GRADIENT = 2.0  # grey levels per pixel; smooth gradients (skies) stay below this
MIN_EDGE_FRACTION = 0.002  # a tile needs this share of edge pixels to be scored


def crete_blur(g: np.ndarray) -> float | None:
    """No-reference blur metric after Crété-Roffet et al. (2007). 0 = sharp, 1 = very blurred.

    Compares the image's gradients with those of a re-blurred copy: re-blurring a sharp
    image removes a lot of gradient energy, re-blurring a blurry one removes little.
    Only edge pixels count, so smooth areas (sky, gradients) don't read as blur.
    Returns None when the region has too few edges to judge.
    """
    g = g.astype(np.float32)
    k = np.ones((1, 9), np.float32) / 9
    b_ver = cv2.filter2D(g, -1, k.T, borderType=cv2.BORDER_REFLECT)
    b_hor = cv2.filter2D(g, -1, k, borderType=cv2.BORDER_REFLECT)
    d_f_ver = np.abs(np.diff(g, axis=0))[1:-1, 1:-1]
    d_f_hor = np.abs(np.diff(g, axis=1))[1:-1, 1:-1]
    d_b_ver = np.abs(np.diff(b_ver, axis=0))[1:-1, 1:-1]
    d_b_hor = np.abs(np.diff(b_hor, axis=1))[1:-1, 1:-1]
    m_ver = d_f_ver > EDGE_MIN_GRADIENT
    m_hor = d_f_hor > EDGE_MIN_GRADIENT
    if min(m_ver.mean(), m_hor.mean()) < MIN_EDGE_FRACTION:
        return None
    s_f_ver, s_f_hor = float(d_f_ver[m_ver].sum()), float(d_f_hor[m_hor].sum())
    s_v_ver = float(np.maximum(0, d_f_ver - d_b_ver)[m_ver].sum())
    s_v_hor = float(np.maximum(0, d_f_hor - d_b_hor)[m_hor].sum())
    return max((s_f_ver - s_v_ver) / s_f_ver, (s_f_hor - s_v_hor) / s_f_hor)


def tiled_blur(g: np.ndarray, grid: int = TILE_GRID) -> dict:
    """Blur per tile. The sharpest tiles decide, so a soft background (bokeh) or empty
    sky doesn't count against an image whose subject is sharp."""
    h, w = g.shape
    scores = []
    for i in range(grid):
        for j in range(grid):
            tile = g[i * h // grid:(i + 1) * h // grid, j * w // grid:(j + 1) * w // grid]
            s = crete_blur(tile)
            if s is not None:
                scores.append(s)
    if not scores:
        return {"sharpest_quartile": None, "median": None, "tiles_scored": 0}
    arr = np.array(scores)
    return {
        "sharpest_quartile": round(float(np.percentile(arr, 25)), 4),
        "median": round(float(np.median(arr)), 4),
        "tiles_scored": len(scores),
    }


def laplacian_variance(g: np.ndarray) -> float:
    """Variance of the Laplacian at a fixed 1024 px long side, so it doesn't depend on image size."""
    small = limit_side(g, 1024)
    return round(float(cv2.Laplacian(small, cv2.CV_64F).var()), 2)


def jpeg_blockiness(g: np.ndarray) -> float:
    """Ratio of gradient strength on the 8 px JPEG grid to gradient strength elsewhere.
    About 1.0 for clean images; clearly above 1 for heavy JPEG compression."""
    g = g.astype(np.float32)
    dh = np.abs(np.diff(g, axis=1))
    dv = np.abs(np.diff(g, axis=0))
    if dh.shape[1] < 16 or dv.shape[0] < 16:
        return 1.0
    mask_h = np.zeros(dh.shape[1], bool)
    mask_h[7::8] = True
    mask_v = np.zeros(dv.shape[0], bool)
    mask_v[7::8] = True
    on = float(dh[:, mask_h].mean() + dv[mask_v, :].mean())
    off = float(dh[:, ~mask_h].mean() + dv[~mask_v, :].mean())
    return round((on + 1.0) / (off + 1.0), 4)


def noise_sigma(g: np.ndarray) -> float:
    """Fast noise estimate (Immerkær, 1996)."""
    m = np.array([[1, -2, 1], [-2, 4, -2], [1, -2, 1]], np.float32)
    h, w = g.shape
    if h < 3 or w < 3:
        return 0.0
    conv = cv2.filter2D(g.astype(np.float32), -1, m)[1:-1, 1:-1]
    return round(float(np.abs(conv).sum() * np.sqrt(0.5 * np.pi) / (6 * (w - 2) * (h - 2))), 3)


def uniform_borders(bgr: np.ndarray, max_frac: float = 0.4) -> dict:
    """Depth of flat, uniform bands at each edge, as a fraction of that dimension."""
    h, w = bgr.shape[:2]
    f = bgr.astype(np.float32)

    def depth(lines, limit: int) -> int:
        ref = lines(0).reshape(-1, 3).mean(axis=0)
        n = 0
        while n < limit:
            line = lines(n).reshape(-1, 3)
            if line.std(axis=0).max() > 4.0 or np.abs(line.mean(axis=0) - ref).max() > 6.0:
                break
            n += 1
        return n

    top = depth(lambda i: f[i], int(h * max_frac))
    bottom = depth(lambda i: f[h - 1 - i], int(h * max_frac))
    left = depth(lambda i: f[:, i], int(w * max_frac))
    right = depth(lambda i: f[:, w - 1 - i], int(w * max_frac))
    return {
        "top": round(top / h, 4),
        "bottom": round(bottom / h, 4),
        "left": round(left / w, 4),
        "right": round(right / w, 4),
        "px": {"top": top, "bottom": bottom, "left": left, "right": right},
    }


def compute(buf: bytes) -> dict:
    started = time.perf_counter()
    raw = decode(buf)
    bgr, transparent = split_alpha(raw)
    h, w = bgr.shape[:2]
    gray_native = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
    gray = limit_side(gray_native, MAX_ANALYSIS_SIDE)
    p1, p99 = np.percentile(gray, [1, 99])
    return {
        "version": METRICS_VERSION,
        "width": w,
        "height": h,
        "has_alpha": raw.shape[2] == 4,
        "transparent_fraction": round(transparent, 4),
        "gray_std": round(float(gray.std()), 3),
        "dynamic_range": round(float(p99 - p1), 2),
        "blur": tiled_blur(gray),
        "laplacian_variance": laplacian_variance(gray),
        "blockiness": jpeg_blockiness(gray_native),
        "noise_sigma": noise_sigma(gray),
        "borders": uniform_borders(bgr),
        "ms": round((time.perf_counter() - started) * 1000),
    }
