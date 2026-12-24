# Alpha Dental: ceph tracing service

A small server that places the 29 cephalometric landmarks on a lateral ceph film with our own
model. The web app's server sends it a film and gets back the points; the dentist then checks and
corrects every point on the ortho case page. It never talks to a browser and it stores nothing.

It is separate from the Next.js app because the model is 98 MB of weights that must stay loaded in
memory, and it needs OpenCV and onnxruntime. It sleeps when nobody uses it, so the first film after
a quiet period takes a few extra seconds.

**This repository is public.** No weights, no films, no key values in this folder. The ignore files
keep them out; do not work around them.

## What it answers

| Call | Answer |
| --- | --- |
| `GET /health` | `{ "ok": true, "modelLoaded": false, "model": "mixed-2026-12-24" }`. Never loads the model, never fails. |
| `POST /trace` | Body = the raw image bytes (JPEG or PNG). Header `x-ceph-key`. Answers `{ "ok": true, "model", "width", "height", "points": { "S": [x, y], ... }, "confidence": { "S": 0.93, ... } }`. |

Points are in the pixels of the film as sent (x to the right, y down), after the file's own rotation
note is applied, which is the frame a browser shows the picture in. Names are the model's own
(`UIT`, `LMT`, ``N` ``, ``Pog` `` ...); `src/lib/orthoClinical/types.ts` maps them to the app's ids.
`confidence` is the height of each heatmap peak, 0 to 1: low means the model was guessing.

Refusals, always JSON `{ "ok": false, "reason", "error" }`:

| Status | `reason` | When |
| --- | --- | --- |
| 401 | `unauthorized` | Wrong or missing `x-ceph-key`, or the server has no `CEPH_KEY` set (then it refuses everyone). |
| 413 | `too_large` | The film is over 15 MB. |
| 400 | `not_an_image` | The body is empty or not a picture OpenCV can open. |
| 503 | `model_missing` | The weights could not be fetched or opened. It looks again at most every 30 seconds. |
| 500 | `server_error` | Anything else. The details are in the server's log, not in the answer. |

## Settings (environment variables)

| Name | Default | What it is |
| --- | --- | --- |
| `CEPH_KEY` | none | The shared key the web app sends. Required. Make a long random one. |
| `MODEL_BUCKET` | `alpha-v2-ffc98.firebasestorage.app` | The bucket that holds the weights. |
| `MODEL_PREFIX` | `ml-models/ceph` | The folder inside the bucket. |
| `MODEL_VERSION` | `mixed-2026-12-24` | The label saved on every tracing. Change it whenever the weights change. |
| `MODEL_DIR` | none | Local runs only: a folder that already holds the two model files. Skips the download. |
| `CEPH_THREADS` | `2` | Threads for one tracing. Keep it equal to the server's vCPUs. |
| `PORT` | `8080` | Set by Cloud Run. |

The web app side (Vercel project settings, or `.env.local`):

```
CEPH_TRACER_URL=https://<the Cloud Run address>
CEPH_TRACER_KEY=<the same value as CEPH_KEY>
```

With either one missing the app simply says tracing is not available and the dentist places the
points by hand. Nothing else breaks.

## Where the weights live

Two files, always together and under exactly these names (the first one looks for the second
beside it):

- `ceph_landmarks_mixed.onnx` (the graph, about 280 KB)
- `ceph_landmarks_mixed.onnx.data` (the weights, about 98 MB)

Keep the originals somewhere safe outside this repository. The server reads them from
`gs://<MODEL_BUCKET>/<MODEL_PREFIX>/`. Upload them once:

```bash
gcloud storage cp ceph_landmarks_mixed.onnx ceph_landmarks_mixed.onnx.data \
  gs://alpha-v2-ffc98.firebasestorage.app/ml-models/ceph/
```

That path is not readable from a browser (the storage rules open only what they name), and it must
stay that way. The server reads it as the Cloud Run service account, which needs the role
"Storage Object Viewer" on the bucket.

A new model: upload it under a new prefix, then redeploy with the new `MODEL_PREFIX` and a new
`MODEL_VERSION`. Do not overwrite the files in place, or old tracings can no longer be tied to the
model that made them.

## Check it on a laptop

```bash
python ceph-service/test_inference.py
```

Needs only numpy and OpenCV. A stand-in model draws heatmaps at known places, so everything around
the model is proven: the 512 square, the sub-pixel centre, the way back to the film's own pixels,
the key, the size limit, the refusals.

With the real weights in a folder OUTSIDE the repository, and a film that is not a real patient's:

```bash
python ceph-service/test_inference.py --model-dir <folder with the two files> --image <film> --out traced.png
```

It prints the 29 points, how sure the model was, how long it took, and saves the film with the
points drawn on it. Whether the points sit on the right spots is judged by eye.

To run the server itself locally:

```bash
cd ceph-service
pip install -r requirements.txt
MODEL_DIR=<folder with the two files> CEPH_KEY=<any test value> uvicorn app:app --port 8080
curl http://localhost:8080/health
curl -X POST http://localhost:8080/trace -H "x-ceph-key: <the test value>" --data-binary @<film>
```

## Put it on Cloud Run

From the repository root, signed in to the Google project that owns the bucket:

```bash
gcloud run deploy ceph-tracer \
  --source ceph-service \
  --region europe-west1 \
  --cpu 2 --memory 2Gi \
  --concurrency 2 \
  --min-instances 0 --max-instances 2 \
  --timeout 60 \
  --allow-unauthenticated \
  --set-env-vars MODEL_BUCKET=alpha-v2-ffc98.firebasestorage.app,MODEL_PREFIX=ml-models/ceph,MODEL_VERSION=mixed-2026-12-24 \
  --set-secrets CEPH_KEY=ceph-key:latest
```

- `--allow-unauthenticated` is deliberate: the web app runs on Vercel, not inside Google, so it
  cannot use Google's own sign-in between services. The `x-ceph-key` header is the lock.
- `--set-secrets` reads the key from Secret Manager, so it never appears in a command or a log.
  Create it once: `gcloud secrets create ceph-key --data-file=-` reads the value from the
  keyboard (type or paste it, Enter, then Ctrl-Z and Enter on Windows, Ctrl-D elsewhere). Then give
  the Cloud Run service account the role "Secret Manager Secret Accessor". A stray space or line
  break around the value does no harm: both sides trim it.
- `--min-instances 0` means it costs nothing while idle. The price is the wake-up: the first film
  waits for the server to start and fetch the weights. The web app allows for that (45 seconds and
  one retry).
- 2 GiB is on purpose: the downloaded weights sit in the server's memory-backed temp folder
  (about 100 MB) beside the loaded model.

After deploying:

```bash
curl https://<the Cloud Run address>/health
# {"ok":true,"modelLoaded":false,"model":"mixed-2026-12-24"}
```

`modelLoaded` turns true after the first film. If the first film answers 503 `model_missing`, the
server log (`gcloud run services logs read ceph-tracer --region europe-west1`) says why: usually
the two files are not at the bucket path, or the service account may not read them.

## How the tracing is done

Exactly as the model was trained (see `inference.py`): the film is read as 8-bit grey by OpenCV,
shrunk so its longer side is 512 (`INTER_AREA`), centred on a black 512 square, divided by 255 and
given to the model as `image` `[1, 1, 512, 512]`. The model answers `heatmaps` `[1, 29, 512, 512]`
as raw scores. Each point is the weighted centre of the 9 x 9 window around its hottest pixel,
moved back onto the film with `(point - [left, top]) / scale`. One pass, nothing else.

The model gives pixels only. It does not know how many millimetres a pixel is, so angles and ratios
work on any film and millimetre measurements need the dentist's ruler calibration in the app.
