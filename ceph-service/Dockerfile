# The weights are NOT baked into the image: they are not in the repository (it is public), so the
# server fetches them from the clinic system's own storage bucket the first time a film arrives.
FROM python:3.12-slim

# OPENCV_IO_MAX_IMAGE_PIXELS: a small file can unpack into billions of pixels; this is far above
# any real film and keeps one bad upload from eating the server's memory.
ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    OPENCV_IO_MAX_IMAGE_PIXELS=120000000

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY app.py inference.py ./

# Nothing here needs root. The weights are downloaded into the temp folder, which any user may write.
RUN useradd --create-home --uid 10001 ceph
USER ceph

# Cloud Run says which port to listen on. One worker on purpose: every worker would load its own
# copy of the model, and Cloud Run already adds whole instances when more films arrive.
CMD ["sh", "-c", "exec uvicorn app:app --host 0.0.0.0 --port ${PORT:-8080} --workers 1"]
