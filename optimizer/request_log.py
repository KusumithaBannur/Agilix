"""Structured request logging, in the same format as the backend's: one JSON object per line.

Every request gets an id. The backend sends its own request id in the X-Request-Id header,
so the optimizer's line can be matched with the backend's line for the same user action.
Request bodies are never logged.
"""
import json
import logging
import re
import sys
import time
import uuid
from datetime import UTC, datetime

from fastapi import FastAPI, Request

logger = logging.getLogger("agilix.optimizer")
logger.setLevel(logging.INFO)
logger.propagate = False
_handler = logging.StreamHandler(sys.stdout)
_handler.setFormatter(logging.Formatter("%(message)s"))
logger.addHandler(_handler)

# Same rule as the backend: reuse a sensible id, replace anything unusual.
REQUEST_ID = re.compile(r"^[\w-]{1,100}$", re.ASCII)


def log(level: int, msg: str, **fields) -> None:
    entry = {
        "time": datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
        "level": logging.getLevelName(level).lower(),
        "service": "optimizer",
        "msg": msg,
        **fields,
    }
    # Compact, like the backend's lines: {"level":"info",...}
    logger.log(level, json.dumps(entry, separators=(",", ":")))


def add_request_logging(app: FastAPI) -> None:
    @app.middleware("http")
    async def log_request(request: Request, call_next):
        incoming = request.headers.get("x-request-id", "")
        request_id = incoming if REQUEST_ID.match(incoming) else str(uuid.uuid4())
        start = time.perf_counter()

        def finish(status: int) -> None:
            # Health checks run every few seconds; only log them when something is wrong.
            if request.url.path == "/health" and status == 200:
                return
            log(
                logging.ERROR if status >= 500 else logging.INFO,
                "request",
                requestId=request_id,
                method=request.method,
                path=request.url.path,
                status=status,
                durationMs=round((time.perf_counter() - start) * 1000, 1),
            )

        try:
            response = await call_next(request)
        except Exception:
            # The error itself is reported by the server; this keeps the request line.
            finish(500)
            raise
        finish(response.status_code)
        response.headers["X-Request-Id"] = request_id
        return response
