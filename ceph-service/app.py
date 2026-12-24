"""
The ceph tracing server: one small web service that places the 29 landmarks on a lateral ceph film.

It is its own server, not part of the Next.js app, for the same reason the voice service is: the
model is 98 MB of weights that must stay loaded in memory between requests, and it needs OpenCV and
onnxruntime, none of which belong in a serverless function. The web app's own server calls it (see
src/lib/orthoClinical/tracer.ts); a browser never does.

It sleeps when nobody uses it (Cloud Run, minimum instances 0), so the first film after a quiet
period waits a few extra seconds while the server wakes and fetches the weights.

The model itself is in inference.py. This file is only the door: who may ask, how big a film may
be, and what is answered when something is wrong.
"""

from __future__ import annotations

import hmac
import logging
import os

from fastapi import FastAPI, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse

from inference import ModelMissing, ModelStore, NotAnImage, predict

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s %(message)s")
log = logging.getLogger("ceph")

# A phone photo of a film, compressed by the web app, is under 2 MB. 15 MB leaves room for a film
# exported straight from the x-ray machine and stops anything absurd before it is unpacked.
MAX_BYTES = 15 * 1024 * 1024

# The label stored on every tracing, so a tracing can later be tied to the model that made it.
MODEL_VERSION = os.environ.get("MODEL_VERSION", "mixed-2026-12-24").strip() or "mixed-2026-12-24"

store = ModelStore.from_env()

# No /docs or /openapi.json: the server is on the open internet and has nothing to advertise.
app = FastAPI(title="ceph-tracer", docs_url=None, redoc_url=None, openapi_url=None)


def fail(status: int, reason: str, error: str) -> JSONResponse:
    return JSONResponse({"ok": False, "reason": reason, "error": error}, status_code=status)


def key_is_right(given: str) -> bool:
    """
    The shared key is the only lock on this server (Cloud Run lets anyone reach the address).

    With no key configured the answer is always no: a server deployed without its key must refuse
    everybody, not welcome everybody. The comparison takes the same time whether the first or the
    last character is wrong, so the key cannot be guessed one character at a time.
    """
    expected = os.environ.get("CEPH_KEY", "").strip()
    if not expected or not given:
        return False
    return hmac.compare_digest(given.strip().encode("utf-8"), expected.encode("utf-8"))


class TooLarge(Exception):
    pass


async def read_body(request: Request) -> bytes:
    """
    The whole body, refused as soon as it is known to be too big.

    The declared length is checked first so an honest oversized upload is refused before a byte is
    read; the running count catches a body that declares no length or lies about it.
    """
    declared = request.headers.get("content-length", "")
    if declared.isdigit() and int(declared) > MAX_BYTES:
        raise TooLarge()
    chunks: list[bytes] = []
    total = 0
    async for chunk in request.stream():
        total += len(chunk)
        if total > MAX_BYTES:
            raise TooLarge()
        chunks.append(chunk)
    return b"".join(chunks)


@app.get("/health")
def health() -> dict:
    """
    Says the server is up, and whether the model is already in memory. It never loads the model
    and never fails: a health check that could time out on a 98 MB download would have the
    platform restarting a perfectly good server.
    """
    return {"ok": True, "modelLoaded": store.loaded, "model": MODEL_VERSION}


@app.post("/trace")
async def trace(request: Request) -> JSONResponse:
    # The key is checked before the body is read, so a stranger cannot make the server swallow
    # 15 MB just to be told no.
    if not key_is_right(request.headers.get("x-ceph-key", "")):
        return fail(401, "unauthorized", "Wrong or missing key.")

    try:
        data = await read_body(request)
    except TooLarge:
        return fail(413, "too_large", "The film is larger than 15 MB.")
    if not data:
        return fail(400, "not_an_image", "No film was sent.")

    try:
        # Loading the model and running it both block for seconds, so they run off the event loop:
        # /health and a second film must still be answered meanwhile.
        session = await run_in_threadpool(store.session)
        result = await run_in_threadpool(predict, session, data)
    except NotAnImage:
        return fail(400, "not_an_image", "The file is not an image that can be read.")
    except ModelMissing:
        return fail(503, "model_missing", "The tracing model is not loaded. Try again in a minute.")
    except Exception:  # noqa: BLE001 - whatever it was, the caller gets JSON, the log gets the trace
        log.exception("tracing failed")
        return fail(500, "server_error", "The tracing failed.")

    return JSONResponse({"ok": True, "model": MODEL_VERSION, **result})
