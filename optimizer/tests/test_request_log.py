import json
import logging

import pytest
from fastapi.testclient import TestClient

from main import app
from request_log import logger

client = TestClient(app)


@pytest.fixture
def lines():
    """The log lines written during the test, as dicts."""
    records: list[logging.LogRecord] = []

    class Collect(logging.Handler):
        def emit(self, record):
            records.append(record)

    handler = Collect()
    logger.addHandler(handler)
    yield lambda: [json.loads(r.getMessage()) for r in records]
    logger.removeHandler(handler)


def test_logs_one_json_line_per_request_and_sends_the_id_back(lines):
    res = client.post("/estimate?q=secret-query", json={"title": ""})

    request_id = res.headers["x-request-id"]
    assert len(request_id) == 36
    [line] = lines()
    assert line["requestId"] == request_id
    assert line["service"] == "optimizer"
    assert line["level"] == "info"
    assert line["msg"] == "request"
    assert line["method"] == "POST"
    assert line["path"] == "/estimate"
    assert line["status"] == 422
    assert line["durationMs"] >= 0
    assert "secret-query" not in json.dumps(line)


def test_reuses_the_backends_request_id_and_replaces_an_odd_one(lines):
    good = client.get("/nope", headers={"X-Request-Id": "abc-123_x"})
    bad = client.get("/nope", headers={"X-Request-Id": "two words"})

    assert good.headers["x-request-id"] == "abc-123_x"
    assert bad.headers["x-request-id"] != "two words"
    assert [line["requestId"] for line in lines()] == ["abc-123_x", bad.headers["x-request-id"]]


def test_does_not_log_successful_health_checks(lines):
    client.get("/health")

    assert lines() == []


def test_does_not_log_request_bodies(lines):
    client.post("/estimate", json={"title": "Very private task title"})

    assert "Very private task title" not in json.dumps(lines())
