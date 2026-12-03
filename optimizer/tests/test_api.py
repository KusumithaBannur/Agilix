from fastapi.testclient import TestClient

from main import app

client = TestClient(app)

REQUEST = {
    "hoursPerPoint": 2,
    "sprint": {"startDate": "2026-12-01", "endDate": "2026-12-14"},
    "members": [{"id": 1, "availableHours": 40, "skillIds": [1]}],
    "tasks": [
        {"id": 1, "priority": 1, "storyPoints": 5, "requiredSkillId": 1},
        {"id": 2, "priority": 2},
    ],
}


def test_health_says_ok():
    res = client.get("/health")

    assert res.status_code == 200
    assert res.json() == {"status": "ok"}


def test_optimize_returns_a_plan_in_camel_case():
    res = client.post("/optimize", json=REQUEST)

    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "optimal"
    assert body["assignments"] == [{"taskId": 1, "memberId": 1, "hours": 10.0}]
    assert body["unplanned"][0]["taskId"] == 2
    assert body["unplanned"][0]["reason"] == "no_story_points"
    assert body["memberLoad"] == [{"memberId": 1, "plannedHours": 10.0, "availableHours": 40.0}]


def test_rejects_a_priority_outside_1_to_4():
    bad = {**REQUEST, "tasks": [{"id": 1, "priority": 5, "storyPoints": 3}]}

    res = client.post("/optimize", json=bad)

    assert res.status_code == 422


def test_rejects_duplicate_task_ids():
    bad = {**REQUEST, "tasks": [{"id": 1, "priority": 1}, {"id": 1, "priority": 2}]}

    res = client.post("/optimize", json=bad)

    assert res.status_code == 422


def test_rejects_a_sprint_that_ends_before_it_starts():
    bad = {**REQUEST, "sprint": {"startDate": "2026-12-14", "endDate": "2026-12-01"}}

    res = client.post("/optimize", json=bad)

    assert res.status_code == 422