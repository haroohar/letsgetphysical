"""HTTP wrapper for the metrics worker. POST raw image bytes to /metrics."""
from fastapi import FastAPI, HTTPException, Request

from metrics import METRICS_VERSION, DecodeError, compute

MAX_BYTES = 40 * 1024 * 1024
app = FastAPI(title="print-quality-worker")


@app.get("/healthz")
def healthz():
    return {"ok": True, "version": METRICS_VERSION}


@app.post("/metrics")
async def metrics(request: Request):
    body = await request.body()
    if not body:
        raise HTTPException(400, "empty body")
    if len(body) > MAX_BYTES:
        raise HTTPException(413, "image too large")
    try:
        return compute(body)
    except DecodeError as e:
        raise HTTPException(422, str(e)) from e
