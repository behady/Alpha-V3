"""
The tracing itself: a lateral ceph film in, 29 landmark points out.

Everything here repeats, step for step, what the model saw while it was trained (the training
notebook's cells 4, 6 and 10). A model only finds the points on a picture prepared the way its
training pictures were, so nothing in the preparation or the decoding is "improved": greyscale read
by OpenCV, shrunk into a 512 square with black bars, one forward pass, and the centre of the hottest
spot of each heatmap mapped back onto the original film.

No web framework is imported here on purpose, so test_inference.py can check the maths with nothing
but numpy and OpenCV installed.
"""

from __future__ import annotations

import os

# A small JPEG can unpack into a picture of billions of pixels. OpenCV reads this limit once, when
# it is imported, so it has to be set before the import. 120 million pixels is far above any real
# ceph film (a large one is about 3000 x 2400) and unpacks to about 120 MB of greyscale.
os.environ.setdefault("OPENCV_IO_MAX_IMAGE_PIXELS", str(120_000_000))

import logging  # noqa: E402
import tempfile  # noqa: E402
import threading  # noqa: E402
import time  # noqa: E402
from pathlib import Path  # noqa: E402
from typing import Any, Callable  # noqa: E402

import cv2  # noqa: E402
import numpy as np  # noqa: E402

log = logging.getLogger("ceph")

# The side of the square the model looks at, and how far around the hottest pixel the centre is
# averaged (4 each way = a 9 x 9 window). Both are fixed by the training run.
SIZE = 512
RADIUS = 4

# The model's own names, in the order of its output channels (ceph_landmarks_mixed.json). The two
# soft-tissue names really do end in a backtick. The web app turns these into its own ids.
NAMES = [
    "A", "ANS", "B", "Me", "N", "Or", "Pog", "PNS", "Pn", "R", "S", "Ar", "Co", "Gn", "Go", "Po",
    "LPM", "LIT", "LMT", "UPM", "UIA", "UIT", "UMT", "LIA", "Li", "Ls", "N`", "Pog`", "Sn",
]

INPUT_NAME = "image"
OUTPUT_NAME = "heatmaps"

# The graph and its weights. onnxruntime looks for the weights file beside the graph under exactly
# this name, so the two must always sit in one folder.
GRAPH_FILE = "ceph_landmarks_mixed.onnx"
DATA_FILE = "ceph_landmarks_mixed.onnx.data"


class NotAnImage(ValueError):
    """The bytes are not a picture OpenCV can open."""


class ModelMissing(RuntimeError):
    """The weights are not available right now (not uploaded yet, no access, or a broken file)."""


def read_film(data: bytes) -> np.ndarray:
    """
    The film as one greyscale channel, 8 bits, turned the way the camera says it should be shown.

    IMREAD_GRAYSCALE applies the file's EXIF rotation, so the points come back in the frame a
    browser shows the picture in, which is the frame the web app stores them in.
    """
    if not data:
        raise NotAnImage("empty body")
    try:
        img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_GRAYSCALE)
    except cv2.error as error:  # includes "image is larger than the pixel limit"
        raise NotAnImage("OpenCV could not open it") from error
    if img is None or img.ndim != 2 or img.shape[0] < 1 or img.shape[1] < 1:
        raise NotAnImage("not an image")
    return img


def letterbox(img: np.ndarray) -> tuple[np.ndarray, float, int, int]:
    """
    Shrinks the film so its longer side is 512 and centres it on a black 512 square.

    Returns the square, the scale used, and where the film starts inside it (left, top), which is
    what is needed to map a point found on the square back onto the film.
    """
    h, w = img.shape[:2]
    scale = SIZE / max(h, w)
    # A film can never be this thin, but a zero-wide resize would crash instead of answering.
    nh, nw = max(1, int(round(h * scale))), max(1, int(round(w * scale)))
    small = cv2.resize(img, (nw, nh), interpolation=cv2.INTER_AREA)
    top, left = (SIZE - nh) // 2, (SIZE - nw) // 2
    out = np.zeros((SIZE, SIZE), dtype=np.uint8)
    out[top:top + nh, left:left + nw] = small
    return out, scale, left, top


def _sigmoid(x: np.ndarray) -> np.ndarray:
    """The same curve as torch.sigmoid, written so a very negative logit cannot overflow."""
    x = x.astype(np.float32, copy=False)
    out = np.empty_like(x)
    positive = x >= 0
    out[positive] = 1.0 / (1.0 + np.exp(-x[positive]))
    e = np.exp(x[~positive])
    out[~positive] = e / (1.0 + e)
    return out


def decode(logits: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """
    One point per heatmap, in the 512 square's pixels, plus how sure the model was of each.

    The point is not simply the hottest pixel: it is the weighted centre of the 9 x 9 window around
    it, which is what gives an answer finer than one pixel. `logits` are the raw outputs (no sigmoid
    in the graph), shape (points, height, width).

    The confidence is the height of the peak after the sigmoid, 0..1. The training notebook did not
    compute one; a flat, low peak is the model saying "I am guessing", which the dentist should see.
    """
    k, h, w = logits.shape
    hottest = logits.reshape(k, -1).argmax(-1)
    points = np.zeros((k, 2), dtype=np.float64)
    confidence = np.zeros((k,), dtype=np.float64)
    for ki in range(k):
        y0, x0 = int(hottest[ki] // w), int(hottest[ki] % w)
        ya, yb = max(0, y0 - RADIUS), min(h, y0 + RADIUS + 1)
        xa, xb = max(0, x0 - RADIUS), min(w, x0 + RADIUS + 1)
        window = _sigmoid(logits[ki, ya:yb, xa:xb]).astype(np.float64)
        total = max(float(window.sum()), 1e-6)
        points[ki, 0] = float((window.sum(0) * np.arange(xa, xb, dtype=np.float64)).sum()) / total
        points[ki, 1] = float((window.sum(1) * np.arange(ya, yb, dtype=np.float64)).sum()) / total
        confidence[ki] = float(_sigmoid(logits[ki, y0:y0 + 1, x0:x0 + 1])[0, 0])
    return points, confidence


def predict(session: Any, image_bytes: bytes) -> dict:
    """
    Traces one film. `session` is anything with onnxruntime's `run(output_names, feeds)`.

    Answers the film's size and every point in the ORIGINAL film's pixels (x to the right, y down),
    under the model's own names.
    """
    img = read_film(image_bytes)
    box, scale, left, top = letterbox(img)
    tensor = (box.astype(np.float32) / 255.0)[None, None]  # (1, 1, 512, 512), values 0..1
    heatmaps = np.asarray(session.run([OUTPUT_NAME], {INPUT_NAME: tensor})[0])
    if heatmaps.shape != (1, len(NAMES), SIZE, SIZE):
        raise RuntimeError(f"unexpected model output shape {heatmaps.shape}")
    points, confidence = decode(heatmaps[0])
    points = (points - np.array([left, top], dtype=np.float64)) / scale
    if not (np.isfinite(points).all() and np.isfinite(confidence).all()):
        # NaN is not valid JSON; better a clear failure than a half-readable answer.
        raise RuntimeError("the model answered a value that is not a number")
    h, w = img.shape[:2]
    return {
        "width": int(w),
        "height": int(h),
        "points": {name: [round(float(x), 3), round(float(y), 3)] for name, (x, y) in zip(NAMES, points)},
        "confidence": {name: round(float(c), 4) for name, c in zip(NAMES, confidence)},
    }


def build_session(folder: Path, threads: int = 2) -> Any:
    """Opens the model from a folder that holds the graph and its weights side by side."""
    import onnxruntime as ort  # imported late so the maths above can be tested without it

    for name in (GRAPH_FILE, DATA_FILE):
        if not (folder / name).is_file() or (folder / name).stat().st_size == 0:
            raise FileNotFoundError(f"{name} is not in {folder}")

    options = ort.SessionOptions()
    # The server has 2 vCPU. Left alone, onnxruntime starts a thread per core of the HOST machine,
    # which on a shared host is dozens of threads fighting over two.
    options.intra_op_num_threads = max(1, threads)
    options.inter_op_num_threads = 1
    options.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
    session = ort.InferenceSession(str(folder / GRAPH_FILE), sess_options=options, providers=["CPUExecutionProvider"])

    # A different model uploaded under the same file name would answer 29 wrong points with a
    # straight face. Refuse it here instead.
    inputs = [i.name for i in session.get_inputs()]
    outputs = {o.name: o.shape for o in session.get_outputs()}
    if INPUT_NAME not in inputs or OUTPUT_NAME not in outputs:
        raise RuntimeError(f"not the ceph model: inputs {inputs}, outputs {list(outputs)}")
    channels = outputs[OUTPUT_NAME][1] if len(outputs[OUTPUT_NAME]) == 4 else None
    if isinstance(channels, int) and channels != len(NAMES):
        raise RuntimeError(f"not the ceph model: {channels} points, expected {len(NAMES)}")
    return session


def download_weights(bucket_name: str, prefix: str, folder: Path) -> None:
    """Copies the two model files from the bucket into `folder`, using the server's own account."""
    from google.cloud import storage  # imported late: not needed (or installed) for local runs

    folder.mkdir(parents=True, exist_ok=True)
    bucket = storage.Client().bucket(bucket_name)
    for name in (GRAPH_FILE, DATA_FILE):
        target = folder / name
        if target.is_file() and target.stat().st_size > 0:
            continue
        # Downloaded under another name first, so a download cut half way is never mistaken for
        # the real file on the next try.
        part = folder / f"{name}.part"
        try:
            bucket.blob(f"{prefix.strip('/')}/{name}").download_to_filename(str(part))
            os.replace(part, target)
        finally:
            part.unlink(missing_ok=True)


class ModelStore:
    """
    Holds the one loaded model and brings it in the first time it is asked for.

    Loading takes a few seconds (98 MB of weights), so it is done once and under a lock: two films
    arriving together on a cold server wait for the same load rather than starting two. When the
    weights cannot be had, every caller is told "missing" at once and the next real attempt waits
    30 seconds, so a server with no weights does not hammer the bucket on every request.
    """

    def __init__(
        self,
        model_dir: str = "",
        bucket: str = "",
        prefix: str = "",
        threads: int = 2,
        retry_seconds: float = 30.0,
        fetch: Callable[[str, str, Path], None] = download_weights,
        open_session: Callable[[Path, int], Any] = build_session,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self.model_dir = model_dir.strip()
        self.bucket = bucket.strip()
        self.prefix = prefix.strip()
        self.threads = threads
        self.retry_seconds = retry_seconds
        self._fetch = fetch
        self._open = open_session
        self._clock = clock
        self._lock = threading.Lock()
        self._session: Any = None
        self._failed_at: float | None = None
        self._failure = ""

    @classmethod
    def from_env(cls) -> "ModelStore":
        threads = os.environ.get("CEPH_THREADS", "2")
        return cls(
            model_dir=os.environ.get("MODEL_DIR", ""),
            bucket=os.environ.get("MODEL_BUCKET", "alpha-v2-ffc98.firebasestorage.app"),
            prefix=os.environ.get("MODEL_PREFIX", "ml-models/ceph"),
            threads=int(threads) if threads.isdigit() and int(threads) > 0 else 2,
        )

    @property
    def loaded(self) -> bool:
        return self._session is not None

    def session(self) -> Any:
        if self._session is not None:
            return self._session
        with self._lock:
            if self._session is not None:  # another request loaded it while this one waited
                return self._session
            now = self._clock()
            if self._failed_at is not None and now - self._failed_at < self.retry_seconds:
                raise ModelMissing(self._failure)
            downloaded: Path | None = None
            try:
                if self.model_dir:
                    folder = Path(self.model_dir)
                else:
                    folder = Path(tempfile.gettempdir()) / "ceph-model"
                    self._fetch(self.bucket, self.prefix, folder)
                    downloaded = folder
                started = self._clock()
                self._session = self._open(folder, self.threads)
                log.info("ceph model loaded from %s in %.1fs", folder, self._clock() - started)
            except Exception as error:  # noqa: BLE001 - every cause ends the same way: no model for now
                if downloaded is not None:
                    # The files arrived but would not open (a wrong or damaged upload). Thrown away,
                    # so the next try fetches whatever is in the bucket by then instead of failing
                    # on the same bad copy until the server is restarted.
                    for name in (GRAPH_FILE, DATA_FILE):
                        (downloaded / name).unlink(missing_ok=True)
                self._failed_at = self._clock()
                self._failure = f"{type(error).__name__}: {error}"[:300]
                log.error("ceph model not available: %s", self._failure)
                raise ModelMissing(self._failure) from error
            self._failed_at = None
            self._failure = ""
            return self._session
