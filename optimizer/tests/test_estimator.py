import pytest
from fastapi.testclient import TestClient

import estimator
from estimator import build_model, round_to_scale, save_model, suggest
from main import app

client = TestClient(app)

# A tiny made-up training set: "typo" tasks are small, "migrate" tasks are big.
# The real model is trained by train_estimator.py on the public dataset.
SMALL = ["Fix typo on login page", "Fix typo in footer", "Fix typo in error message"]
BIG = ["Migrate database to new server", "Migrate all reports to new database",
       "Migrate user accounts to new server"]


@pytest.fixture(scope="module")
def model():
    texts = SMALL + BIG
    points = [1, 1, 1, 8, 8, 8]
    return build_model(texts, typicals=[3] * 6, points=points, alpha=0.1, default_typical=3)


@pytest.fixture
def model_file(model, tmp_path, monkeypatch):
    path = tmp_path / "story_points.joblib"
    save_model(model, path)
    monkeypatch.setenv("ESTIMATOR_MODEL_PATH", str(path))
    return path


def test_rounds_to_the_planning_poker_scale():
    assert round_to_scale(0.3) == 1
    assert round_to_scale(4.2) == 5
    assert round_to_scale(6) == 5   # 6/5 = 1.2 is closer than 8/6 = 1.33
    assert round_to_scale(7) == 8
    assert round_to_scale(500) == 100


def test_a_big_sounding_task_gets_more_points_than_a_small_one(model):
    small = suggest(model, "Fix typo on settings page", None, [])
    big = suggest(model, "Migrate settings to new database", None, [])

    assert small.story_points < big.story_points


def test_uses_the_teams_own_scale_once_it_has_three_estimates(model):
    task = ("Migrate settings to new database", None)

    few = suggest(model, *task, [20, 20])
    small_team = suggest(model, *task, [1, 1, 2])
    big_team = suggest(model, *task, [13, 20, 20])

    assert few.basis == "default"
    assert small_team.basis == "team" and big_team.basis == "team"
    assert small_team.story_points < big_team.story_points


def test_estimate_endpoint_suggests_points(model_file):
    res = client.post("/estimate", json={
        "title": "Migrate settings to new database",
        "description": "Move the settings table",
        "teamStoryPoints": [3, 5, 5],
    })

    assert res.status_code == 200
    body = res.json()
    assert body["basis"] == "team"
    assert body["storyPoints"] in estimator.SCALE


def test_estimate_says_when_the_model_is_not_trained(tmp_path, monkeypatch):
    monkeypatch.setenv("ESTIMATOR_MODEL_PATH", str(tmp_path / "missing.joblib"))

    res = client.post("/estimate", json={"title": "Anything"})

    assert res.status_code == 503
    assert "not trained" in res.json()["detail"]


@pytest.mark.parametrize("body", [
    {},
    {"title": ""},
    {"title": "x" * 201},
    {"title": "Task", "teamStoryPoints": [3, 0]},
    {"title": "Task", "teamStoryPoints": "3"},
])
def test_estimate_rejects_bad_input(model_file, body):
    res = client.post("/estimate", json=body)

    assert res.status_code == 422
