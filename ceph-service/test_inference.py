"""
Checks the tracing maths without the real model, and the real model when it is given.

    python ceph-service/test_inference.py
        The quick check. Needs only numpy and OpenCV (and fastapi, if present, for the door checks).
        A fake model draws heatmaps at known places, so every step around the model is proven:
        the 512 square, the sub-pixel centre, the way back to the film's own pixels, the server's
        refusals.

    python ceph-service/test_inference.py --model-dir <folder> --image <film> [--out traced.png]
        The same, then the REAL model on a real film. <folder> must hold ceph_landmarks_mixed.onnx
        and ceph_landmarks_mixed.onnx.data side by side. Prints the 29 points and, with --out,
        saves the film with the points drawn on it so they can be judged by eye.
        Keep films and weights out of this folder: the repository is public.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import logging
import math
import os
import struct
import sys
import tempfile
import threading
import time
from pathlib import Path

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))

import inference  # noqa: E402
from inference import (  # noqa: E402
    DATA_FILE, GRAPH_FILE, NAMES, SIZE, ModelMissing, ModelStore, NotAnImage, decode, letterbox, predict, read_film,
)

BACKGROUND = 1e-12


def blob_logits(centres: list[tuple[float, float]], peak: float = 0.9, sigma: float = 1.0) -> np.ndarray:
    """
    Heatmaps (as raw logits) with one round blob per channel, centred at the given (x, y).

    Sigma 1 keeps almost the whole blob inside the 9 x 9 window the decoder averages over; a wider
    blob is cut by the window unevenly when the centre sits between pixels, and that cut, not the
    decoder, would be what the test measured.
    """
    ys, xs = np.mgrid[0:SIZE, 0:SIZE].astype(np.float64)
    out = np.zeros((len(centres), SIZE, SIZE), dtype=np.float32)
    for i, (cx, cy) in enumerate(centres):
        p = peak * np.exp(-((xs - cx) ** 2 + (ys - cy) ** 2) / (2 * sigma * sigma))
        p = np.clip(p, BACKGROUND, 1 - 1e-6)
        out[i] = np.log(p / (1 - p)).astype(np.float32)
    return out


def png(img: np.ndarray) -> bytes:
    ok, data = cv2.imencode(".png", img)
    assert ok
    return data.tobytes()


class PlacedSession:
    """A stand-in model that answers blobs at fixed places on the 512 square, whatever the film."""

    def __init__(self, centres: list[tuple[float, float]]):
        self.centres = centres
        self.seen: np.ndarray | None = None

    def run(self, outputs, feeds):
        assert outputs == ["heatmaps"], outputs
        assert list(feeds) == ["image"], list(feeds)
        self.seen = feeds["image"]
        return [blob_logits(self.centres)[None]]


class BrightestSession:
    """A stand-in model that "finds" the brightest pixel of what it was shown, on every channel."""

    def run(self, outputs, feeds):
        x = feeds["image"][0, 0]
        cy, cx = np.unravel_index(int(x.argmax()), x.shape)
        return [blob_logits([(float(cx), float(cy))] * len(NAMES))[None]]


# ---------------------------------------------------------------------------------------------


def test_letterbox() -> None:
    # Portrait: the height fills the square, the width is centred with black bars left and right.
    img = np.full((1000, 800), 200, dtype=np.uint8)
    box, scale, left, top = letterbox(img)
    assert box.shape == (SIZE, SIZE) and box.dtype == np.uint8
    assert math.isclose(scale, 0.512)
    assert (left, top) == (51, 0), (left, top)          # 800 * 0.512 = 409.6 -> 410 wide; (512 - 410) // 2
    assert (box[:, :51] == 0).all() and (box[:, 51 + 410:] == 0).all()
    assert (box[:, 51:51 + 410] == 200).all()

    # Landscape: the width fills, bars above and below.
    img = np.full((600, 1200), 90, dtype=np.uint8)
    box, scale, left, top = letterbox(img)
    assert math.isclose(scale, 512 / 1200)
    assert (left, top) == (0, 128), (left, top)          # 600 * 0.42667 = 256 high; (512 - 256) // 2
    assert (box[:128] == 0).all() and (box[128 + 256:] == 0).all() and (box[128:384] == 90).all()

    # Already square and already 512: untouched.
    img = np.arange(SIZE * SIZE, dtype=np.uint32).reshape(SIZE, SIZE).astype(np.uint8)
    box, scale, left, top = letterbox(img)
    assert scale == 1.0 and (left, top) == (0, 0) and (box == img).all()

    # An odd remainder: the spare pixel goes to the far side (floor division), as in training.
    img = np.full((1024, 1002), 255, dtype=np.uint8)
    box, scale, left, top = letterbox(img)
    assert (left, top) == (5, 0), (left, top)            # 501 wide; (512 - 501) // 2 = 5, so 5 left and 6 right
    assert (box[:, :5] == 0).all() and (box[:, 5:506] == 255).all() and (box[:, 506:] == 0).all()

    # A film smaller than the square is enlarged (training did the same), and an absurdly thin
    # picture still answers instead of crashing on a zero-wide resize.
    box, scale, left, top = letterbox(np.full((100, 50), 255, dtype=np.uint8))
    assert math.isclose(scale, 5.12) and (left, top) == (128, 0) and (box[:, 128:384] == 255).all()
    box, scale, left, top = letterbox(np.full((4000, 2), 255, dtype=np.uint8))
    assert box.shape == (SIZE, SIZE) and (box > 0).any()
    print("  letterbox: ok")


def test_decode() -> None:
    centres = [
        (100.0, 200.0),      # exactly on a pixel
        (100.3, 200.7),      # between pixels
        (255.5, 255.5),      # dead centre between four pixels
        (17.25, 490.8),
        (0.0, 0.0),          # a corner: the window is cut by the edge of the picture
        (511.0, 511.0),
        (1.4, 510.2),
    ]
    points, confidence = decode(blob_logits(centres))
    assert points.shape == (len(centres), 2) and confidence.shape == (len(centres),)
    worst = 0.0
    for (cx, cy), (x, y), c in zip(centres, points, confidence):
        on_edge = min(cx, cy) < 4 or max(cx, cy) > SIZE - 5
        error = math.hypot(x - cx, y - cy)
        # At the very edge half the blob is outside the picture, so the centre is pulled inwards.
        # That is the decoder's honest behaviour, not something to hide: it is only bounded here.
        assert error < (1.0 if on_edge else 0.05), (cx, cy, x, y, error)
        if not on_edge:
            worst = max(worst, error)
        assert 0.0 < c <= 0.9 + 1e-6, c
    assert math.isclose(confidence[0], 0.9, abs_tol=1e-5), confidence[0]     # the peak sits on the pixel

    # Confidence tracks the height of the peak; a flat, cold map is "no idea".
    _, low = decode(blob_logits([(50.0, 50.0)], peak=0.2))
    assert math.isclose(low[0], 0.2, abs_tol=1e-5), low
    _, cold = decode(np.full((1, SIZE, SIZE), -30.0, dtype=np.float32))
    assert cold[0] < 1e-9

    # Very large logits must not overflow into NaN or a warning turned error.
    with np.errstate(over="raise", invalid="raise", divide="raise"):
        wild = np.full((1, SIZE, SIZE), -1000.0, dtype=np.float32)
        wild[0, 300, 40] = 1000.0
        p, c = decode(wild)
    assert np.isfinite(p).all() and math.isclose(p[0, 0], 40.0) and math.isclose(p[0, 1], 300.0) and c[0] == 1.0
    print(f"  decode: ok (worst error away from the edge {worst:.4f} px)")


def test_map_back() -> None:
    # A point known in the film's own pixels is put where the letterbox would put it, and must
    # come back to where it started. Portrait, landscape, square, and a film smaller than 512.
    for h, w in [(2400, 1900), (1700, 2300), (900, 900), (300, 420)]:
        scale = SIZE / max(h, w)
        nh, nw = int(round(h * scale)), int(round(w * scale))
        left, top = (SIZE - nw) // 2, (SIZE - nh) // 2
        rng = np.random.default_rng(h * 10007 + w)
        truth = [(float(rng.uniform(0.05, 0.95) * w), float(rng.uniform(0.05, 0.95) * h)) for _ in NAMES]
        session = PlacedSession([(x * scale + left, y * scale + top) for x, y in truth])
        answer = predict(session, png(np.zeros((h, w), dtype=np.uint8)))

        assert session.seen is not None
        assert session.seen.shape == (1, 1, SIZE, SIZE) and session.seen.dtype == np.float32
        assert answer["width"] == w and answer["height"] == h
        assert list(answer["points"]) == NAMES and list(answer["confidence"]) == NAMES
        for name, (tx, ty) in zip(NAMES, truth):
            x, y = answer["points"][name]
            # 0.05 px on the square is 0.05 / scale px on the film.
            assert math.hypot(x - tx, y - ty) < 0.05 / scale + 0.002, (h, w, name, (tx, ty), (x, y))
            assert 0.0 < answer["confidence"][name] <= 1.0
    json.dumps(answer)   # plain floats and ints only: it must survive the trip as JSON
    print("  map back to the film: ok")


def test_full_path() -> None:
    # The whole path on real pixels: a bright dot on a dark film goes through read, letterbox and
    # /255; the stand-in model points at the brightest pixel it was shown; the answer must land on
    # the dot. This catches a swapped axis or a wrong offset, which fixed heatmaps cannot.
    for h, w, dot in [(2000, 1500, (1100, 400)), (1200, 2100, (300, 900)), (640, 640, (500, 100))]:
        img = np.zeros((h, w), dtype=np.uint8)
        cv2.circle(img, dot, 12, 255, -1)
        scale = SIZE / max(h, w)
        answer = predict(BrightestSession(), png(img))
        for name in ("S", "N`", "Pog`"):
            x, y = answer["points"][name]
            # The dot is several pixels wide after shrinking, so "brightest" is any pixel of it.
            assert math.hypot(x - dot[0], y - dot[1]) < 12 + 1.5 / scale, (h, w, dot, (x, y))

    # What the model is shown is 0..1, never 0..255.
    session = PlacedSession([(10.0, 10.0)] * len(NAMES))
    predict(session, png(np.full((700, 500), 255, dtype=np.uint8)))
    assert session.seen is not None and float(session.seen.max()) == 1.0 and float(session.seen.min()) == 0.0

    # A colour picture and one with 16 bits are read as plain 8-bit grey.
    colour = np.zeros((300, 200, 3), dtype=np.uint8)
    colour[..., 1] = 255
    assert read_film(png(colour)).shape == (300, 200)
    deep = np.full((300, 200), 65535, dtype=np.uint16)
    grey = read_film(png(deep))
    assert grey.dtype == np.uint8 and int(grey.max()) == 255

    # A model answering the wrong shape is a failure, not 29 wrong points.
    class WrongShape:
        def run(self, outputs, feeds):
            return [np.zeros((1, 19, SIZE, SIZE), dtype=np.float32)]
    try:
        predict(WrongShape(), png(np.zeros((64, 64), dtype=np.uint8)))
        raise AssertionError("a wrong output shape must be refused")
    except RuntimeError:
        pass
    print("  full path with a stand-in model: ok")


def test_exif_frame() -> None:
    # A phone can save a photo lying on its side with a note saying "turn me". Browsers obey the
    # note, so the points must be in the turned frame too. This proves the installed OpenCV obeys it.
    img = np.zeros((20, 40), dtype=np.uint8)   # 40 wide, 20 high as stored
    ok, data = cv2.imencode(".jpg", img)
    assert ok
    raw = data.tobytes()
    tiff = b"II*\x00\x08\x00\x00\x00" + struct.pack("<H", 1) + struct.pack("<HHIHH", 0x0112, 3, 1, 6, 0) + b"\x00\x00\x00\x00"
    exif = b"Exif\x00\x00" + tiff
    turned = raw[:2] + b"\xff\xe1" + struct.pack(">H", len(exif) + 2) + exif + raw[2:]
    assert read_film(raw).shape == (20, 40)
    assert read_film(turned).shape == (40, 20), "this OpenCV ignores EXIF rotation: points would be in the wrong frame"
    answer = predict(PlacedSession([(256.0, 256.0)] * len(NAMES)), turned)
    assert (answer["width"], answer["height"]) == (20, 40)
    print("  EXIF rotation frame: ok")


def test_not_an_image() -> None:
    for junk in (b"", b"hello, I am not a film", b"\xff\xd8\xff\xe0 broken jpeg", b"%PDF-1.7 ..."):
        try:
            read_film(junk)
            raise AssertionError(f"{junk[:12]!r} must be refused")
        except NotAnImage:
            pass
    print("  not an image: ok")


def test_model_store() -> None:
    # The store logs every failed load, which is right on the server and only noise here.
    logging.getLogger("ceph").disabled = True
    try:
        _model_store_checks()
    finally:
        logging.getLogger("ceph").disabled = False
    print("  model store (load once, retry every 30 s, local folder): ok")


def _model_store_checks() -> None:
    now = [1000.0]
    fetched: list[tuple[str, str]] = []
    opened: list[Path] = []
    weights_there = [False]

    def fetch(bucket: str, prefix: str, folder: Path) -> None:
        fetched.append((bucket, prefix))
        if not weights_there[0]:
            raise FileNotFoundError("no such object")

    def open_session(folder: Path, threads: int):
        opened.append(folder)
        return object()

    store = ModelStore(bucket="b", prefix="p/q", fetch=fetch, open_session=open_session, clock=lambda: now[0])
    assert not store.loaded

    # No weights: "missing", and the bucket is asked once, not on every request.
    for _ in range(3):
        try:
            store.session()
            raise AssertionError("must be missing")
        except ModelMissing:
            pass
    assert len(fetched) == 1 and not opened and not store.loaded

    now[0] += 29.0
    try:
        store.session()
        raise AssertionError("must still be missing")
    except ModelMissing:
        pass
    assert len(fetched) == 1

    # After 30 seconds it looks again, and this time the weights have been uploaded.
    now[0] += 1.5
    weights_there[0] = True
    first = store.session()
    assert store.loaded and len(fetched) == 2 and fetched[-1] == ("b", "p/q") and len(opened) == 1
    assert store.session() is first and len(fetched) == 2 and len(opened) == 1      # loaded once, kept

    # Two films arriving together on a cold server wait for ONE load.
    loads = [0]

    def slow_open(folder: Path, threads: int):
        loads[0] += 1
        time.sleep(0.15)
        return object()

    cold = ModelStore(model_dir="anywhere", fetch=fetch, open_session=slow_open)
    got: list[object] = []
    workers = [threading.Thread(target=lambda: got.append(cold.session())) for _ in range(4)]
    before = len(fetched)
    for t in workers:
        t.start()
    for t in workers:
        t.join()
    assert loads[0] == 1 and len(got) == 4 and all(g is got[0] for g in got)
    assert len(fetched) == before, "MODEL_DIR must skip the download"

    # A local folder without the files: the real opener says so and the store reports missing.
    with tempfile.TemporaryDirectory() as empty:
        local = ModelStore(model_dir=empty)
        try:
            local.session()
            raise AssertionError("an empty folder must be missing")
        except ModelMissing as error:
            assert GRAPH_FILE in str(error), str(error)
        (Path(empty) / GRAPH_FILE).write_bytes(b"graph")
        try:
            inference.build_session(Path(empty))
            raise AssertionError("the weights file is needed too")
        except FileNotFoundError as error:
            assert DATA_FILE in str(error), str(error)

    # A damaged upload: the files arrive but will not open. They are thrown away, so the next try
    # downloads again instead of failing on the same bad copy for ever.
    with tempfile.TemporaryDirectory() as scratch:
        real_tmp = tempfile.tempdir
        tempfile.tempdir = scratch
        try:
            clock = [0.0]
            copies = [0]

            def fetch_copy(bucket: str, prefix: str, folder: Path) -> None:
                copies[0] += 1
                folder.mkdir(parents=True, exist_ok=True)
                for name in (GRAPH_FILE, DATA_FILE):
                    (folder / name).write_bytes(b"damaged" if copies[0] == 1 else b"good")

            def open_checked(folder: Path, threads: int):
                if (folder / GRAPH_FILE).read_bytes() != b"good":
                    raise RuntimeError("cannot parse the graph")
                return object()

            damaged = ModelStore(bucket="b", prefix="p", fetch=fetch_copy, open_session=open_checked, clock=lambda: clock[0])
            try:
                damaged.session()
                raise AssertionError("a damaged file must not load")
            except ModelMissing:
                pass
            assert not (Path(scratch) / "ceph-model" / GRAPH_FILE).exists()
            assert not (Path(scratch) / "ceph-model" / DATA_FILE).exists()
            clock[0] += 31.0
            assert damaged.session() is not None and copies[0] == 2
        finally:
            tempfile.tempdir = real_tmp

    # Environment defaults.
    saved = {k: os.environ.pop(k, None) for k in ("MODEL_DIR", "MODEL_BUCKET", "MODEL_PREFIX", "CEPH_THREADS")}
    try:
        default = ModelStore.from_env()
        assert default.bucket == "alpha-v2-ffc98.firebasestorage.app" and default.prefix == "ml-models/ceph"
        assert default.model_dir == "" and default.threads == 2
        os.environ["CEPH_THREADS"] = "zero"
        assert ModelStore.from_env().threads == 2
    finally:
        os.environ.pop("CEPH_THREADS", None)
        for k, v in saved.items():
            if v is not None:
                os.environ[k] = v


# ---------------------------------------------------------------------------------------------


async def asgi_call(app, method: str, path: str, headers: dict[str, str] | None = None, chunks: list[bytes] | None = None):
    """Drives the web app directly, the way the server would, with no network and no test client."""
    scope = {
        "type": "http", "asgi": {"version": "3.0"}, "http_version": "1.1", "method": method, "path": path,
        "raw_path": path.encode(), "query_string": b"", "root_path": "", "scheme": "http",
        "headers": [(k.lower().encode(), v.encode()) for k, v in (headers or {}).items()],
        "client": ("127.0.0.1", 1), "server": ("test", 80),
    }
    pending = list(chunks or [b""])
    sent: list[dict] = []

    async def receive():
        if pending:
            chunk = pending.pop(0)
            return {"type": "http.request", "body": chunk, "more_body": bool(pending)}
        return {"type": "http.disconnect"}

    async def send(message):
        sent.append(message)

    await app(scope, receive, send)
    status = next(m["status"] for m in sent if m["type"] == "http.response.start")
    body = b"".join(m.get("body", b"") for m in sent if m["type"] == "http.response.body")
    return status, json.loads(body)


def test_door() -> None:
    try:
        import fastapi  # noqa: F401
    except ImportError:
        print("  the server's door: SKIPPED (fastapi is not installed here)")
        return

    saved_key = os.environ.pop("CEPH_KEY", None)
    import app as service

    class FakeStore:
        loaded = False
        missing = False

        def session(self):
            if self.missing:
                raise ModelMissing("not uploaded")
            self.loaded = True
            return PlacedSession([(256.0, 256.0)] * len(NAMES))

    fake = FakeStore()
    real_store, service.store = service.store, fake
    film = png(np.zeros((1000, 800), dtype=np.uint8))

    def call(method, path, headers=None, chunks=None):
        return asyncio.run(asgi_call(service.app, method, path, headers, chunks))

    try:
        status, body = call("GET", "/health")
        assert status == 200 and body == {"ok": True, "modelLoaded": False, "model": service.MODEL_VERSION}, body

        # No key configured on the server: nobody gets in, whatever they send.
        for headers in ({}, {"x-ceph-key": ""}, {"x-ceph-key": "anything"}):
            status, body = call("POST", "/trace", headers, [film])
            assert status == 401 and body["ok"] is False and body["reason"] == "unauthorized", (status, body)

        os.environ["CEPH_KEY"] = "test-key-not-a-real-one\n"      # a stray newline from a secret store
        for headers in ({}, {"x-ceph-key": "wrong"}, {"x-ceph-key": "test-key-not-a-real-on"}, {"x-ceph-key": "test-key-not-a-real-one-and-more"}):
            status, body = call("POST", "/trace", headers, [film])
            assert status == 401, (headers, status, body)
        assert fake.loaded is False, "a stranger must not be able to make the server load the model"
        good = {"x-ceph-key": "test-key-not-a-real-one"}

        # Too big: by its declared size, and by its real size when it declares none.
        status, body = call("POST", "/trace", {**good, "content-length": str(service.MAX_BYTES + 1)}, [b"x"])
        assert status == 413 and body["reason"] == "too_large", (status, body)
        mega = b"\x00" * (1024 * 1024)
        status, body = call("POST", "/trace", good, [mega] * 16)
        assert status == 413 and body["reason"] == "too_large", (status, body)

        status, body = call("POST", "/trace", good, [b""])
        assert status == 400 and body["reason"] == "not_an_image", (status, body)
        status, body = call("POST", "/trace", good, [b"this is a text file"])
        assert status == 400 and body["reason"] == "not_an_image", (status, body)

        fake.missing = True
        status, body = call("POST", "/trace", good, [film])
        assert status == 503 and body["reason"] == "model_missing", (status, body)
        fake.missing = False

        # The happy path, with the film arriving in pieces as it does over a real connection.
        third = len(film) // 3
        status, body = call("POST", "/trace", good, [film[:third], film[third:2 * third], film[2 * third:]])
        assert status == 200 and body["ok"] is True, (status, body)
        assert body["model"] == service.MODEL_VERSION and body["width"] == 800 and body["height"] == 1000
        assert list(body["points"]) == NAMES and list(body["confidence"]) == NAMES
        # The middle of the square is the middle of the film.
        x, y = body["points"]["S"]
        assert math.hypot(x - 400.0, y - 500.0) < 1.1, (x, y)
        assert math.isclose(body["confidence"]["S"], 0.9, abs_tol=1e-3)

        status, body = call("GET", "/health")
        assert status == 200 and body["modelLoaded"] is True

        # A crash inside the model is answered as JSON, never as a bare stack trace.
        class Broken:
            def run(self, outputs, feeds):
                raise ValueError("boom")
        fake.session = lambda: Broken()     # type: ignore[method-assign]
        logging.getLogger("ceph").disabled = True
        status, body = call("POST", "/trace", good, [film])
        logging.getLogger("ceph").disabled = False
        assert status == 500 and body == {"ok": False, "reason": "server_error", "error": "The tracing failed."}, body

        # Nothing to browse on a public address.
        for path in ("/docs", "/openapi.json", "/redoc"):
            status, _ = call("GET", path)
            assert status == 404, (path, status)
    finally:
        service.store = real_store
        os.environ.pop("CEPH_KEY", None)
        if saved_key is not None:
            os.environ["CEPH_KEY"] = saved_key
    print("  the server's door (key, size, refusals, answer): ok")


# ---------------------------------------------------------------------------------------------


def run_real_model(model_dir: str, image: str, out: str) -> None:
    """The real model on a real film. Not part of the quick check: it needs the 98 MB weights."""
    data = Path(image).read_bytes()
    store = ModelStore(model_dir=model_dir)
    started = time.perf_counter()
    try:
        session = store.session()
    except ModelMissing as error:
        sys.exit(f"The real model could not be opened: {error}")
    loaded = time.perf_counter()
    answer = predict(session, data)
    first = time.perf_counter()
    predict(session, data)
    second = time.perf_counter()

    w, h = answer["width"], answer["height"]
    assert list(answer["points"]) == NAMES
    outside = [n for n, (x, y) in answer["points"].items() if not (0 <= x <= w and 0 <= y <= h)]
    unsure = [n for n, c in answer["confidence"].items() if c < 0.5]
    print(f"film {w} x {h} px; model loaded in {loaded - started:.1f}s; first tracing {first - loaded:.2f}s, second {second - first:.2f}s")
    for name in NAMES:
        x, y = answer["points"][name]
        print(f"  {name:5s} x {x:8.1f}  y {y:8.1f}  sure {answer['confidence'][name]:.2f}")
    print(f"points outside the film: {outside or 'none'}")
    print(f"points the model was unsure of (below 0.5): {unsure or 'none'}")

    if out:
        picture = cv2.cvtColor(read_film(data), cv2.COLOR_GRAY2BGR)
        size = max(3, round(max(w, h) / 300))
        for name in NAMES:
            x, y = (int(round(v)) for v in answer["points"][name])
            colour = (0, 200, 255) if answer["confidence"][name] < 0.5 else (80, 220, 80)
            cv2.circle(picture, (x, y), size, colour, -1)
            cv2.putText(picture, name, (x + size + 2, y - size), cv2.FONT_HERSHEY_SIMPLEX, size / 6, colour, max(1, size // 3))
        cv2.imwrite(out, picture)
        print(f"saved the traced film to {out}")
    print("real model: ran (judge the points by eye; this check cannot know where they should be)")


def main() -> None:
    parser = argparse.ArgumentParser(description="Check the ceph tracing service.")
    parser.add_argument("--model-dir", default="", help="folder with the real model's two files")
    parser.add_argument("--image", default="", help="a lateral ceph film to trace with the real model")
    parser.add_argument("--out", default="", help="where to save the film with the points drawn on it")
    args = parser.parse_args()

    print(f"python {sys.version.split()[0]}, numpy {np.__version__}, opencv {cv2.__version__}")
    test_letterbox()
    test_decode()
    test_map_back()
    test_full_path()
    test_exif_frame()
    test_not_an_image()
    test_model_store()
    test_door()
    print("ceph-service: all passed")

    if args.model_dir or args.image:
        if not (args.model_dir and args.image):
            parser.error("--model-dir and --image go together")
        run_real_model(args.model_dir, args.image, args.out)


if __name__ == "__main__":
    main()
