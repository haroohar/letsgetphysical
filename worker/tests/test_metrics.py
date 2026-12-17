import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient

from app import app
from metrics import compute


def detailed(w=1024, h=1024, seed=0):
    """Sharp synthetic image: random shapes and lines with hard edges."""
    rng = np.random.default_rng(seed)
    img = np.full((h, w, 3), 230, np.uint8)
    for _ in range(300):
        c = tuple(int(x) for x in rng.integers(0, 255, 3))
        x, y = int(rng.integers(0, w)), int(rng.integers(0, h))
        if rng.random() < 0.5:
            cv2.circle(img, (x, y), int(rng.integers(4, 60)), c, -1, cv2.LINE_AA)
        else:
            cv2.line(img, (x, y), (int(rng.integers(0, w)), int(rng.integers(0, h))), c, int(rng.integers(1, 4)), cv2.LINE_AA)
    return img


def png(img):
    return cv2.imencode(".png", img)[1].tobytes()


def test_sharp_vs_blurred():
    img = detailed()
    sharp = compute(png(img))["blur"]["sharpest_quartile"]
    blurred = compute(png(cv2.GaussianBlur(img, (0, 0), 3)))["blur"]["sharpest_quartile"]
    assert sharp < 0.45 < blurred


def test_jpeg_blockiness():
    img = detailed()
    clean = compute(png(img))["blockiness"]
    q = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 8])[1].tobytes()
    blocky = compute(q)["blockiness"]
    assert clean < 1.1 and blocky > clean + 0.2


def test_letterbox_borders():
    img = detailed(1024, 768)
    img = cv2.copyMakeBorder(img, 128, 128, 0, 0, cv2.BORDER_CONSTANT, value=(0, 0, 0))
    b = compute(png(img))["borders"]
    assert b["px"]["top"] == 128 and b["px"]["bottom"] == 128
    assert b["left"] < 0.01 and b["right"] < 0.01


def test_transparency_and_blank():
    rgba = np.zeros((512, 512, 4), np.uint8)
    rgba[100:400, 100:400] = (40, 80, 120, 255)
    m = compute(png(rgba))
    assert m["has_alpha"] and m["transparent_fraction"] > 0.5
    blank = compute(png(np.full((512, 512, 3), 128, np.uint8)))
    assert blank["gray_std"] < 1 and blank["blur"]["sharpest_quartile"] is None


def test_http():
    client = TestClient(app)
    assert client.get("/healthz").json()["ok"]
    r = client.post("/metrics", content=png(detailed(256, 256)))
    assert r.status_code == 200 and r.json()["width"] == 256
    assert client.post("/metrics", content=b"nope").status_code == 422
