"""Suggests story points for a task from its title and description.

Story points are relative to each team: one team's 3 is another team's 8. So the model
does not predict points directly. It predicts how much bigger or smaller a task is than the
team's typical task (on a log scale), and the answer is scaled by that team's own typical
estimate: the median of the story points the team has already given its tasks.

The model is trained by train_estimator.py and saved with joblib. Only load model files you
trained yourself: loading a joblib file can run code from it.
"""
import math
import os
from dataclasses import dataclass
from pathlib import Path
from statistics import median
from typing import Literal

import joblib
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import Ridge
from sklearn.pipeline import Pipeline, make_pipeline

# The planning poker scale used by the teams in the training data. Suggestions are rounded
# to it, because "4.37 points" is not something a team would write down.
SCALE = (1, 2, 3, 5, 8, 13, 20, 40, 100)

# A team needs this many estimated tasks before its own median is used.
MIN_TEAM_TASKS = 3

DEFAULT_MODEL_PATH = Path(__file__).parent / "artifacts" / "story_points.joblib"


@dataclass
class StoryPointModel:
    # TF-IDF of the text, then ridge regression: predicts log(points / team's typical points).
    pipeline: Pipeline
    # Used for teams with fewer than MIN_TEAM_TASKS estimated tasks:
    # the median story points in the training data.
    default_typical: float


@dataclass
class Suggestion:
    story_points: int
    basis: Literal["team", "default"]


def task_text(title: str, description: str | None) -> str:
    return f"{title}\n{description or ''}"


def build_model(texts: list[str], typicals: list[float], points: list[float], alpha: float,
                default_typical: float) -> StoryPointModel:
    """Train a model. typicals[i] is the typical story points of the team that task i belongs to."""
    targets = [math.log(p / t) for p, t in zip(points, typicals)]
    pipeline = make_pipeline(
        # Words and pairs of words that appear in at least 2 tasks; sublinear_tf stops one
        # word repeated many times from dominating.
        TfidfVectorizer(ngram_range=(1, 2), min_df=2, max_features=50_000, sublinear_tf=True),
        Ridge(alpha=alpha),
    )
    pipeline.fit(texts, targets)
    return StoryPointModel(pipeline=pipeline, default_typical=default_typical)


def predict_raw(model: StoryPointModel, texts: list[str], typicals: list[float]) -> list[float]:
    """Unrounded predictions, used to measure the model."""
    relative = model.pipeline.predict(texts)
    return [t * math.exp(r) for t, r in zip(typicals, relative)]


def round_to_scale(points: float) -> int:
    # Closest value on a log scale: 6 is closer to 5 than to 8 in ratio (1.2x vs 1.33x).
    return min(SCALE, key=lambda s: abs(math.log(s) - math.log(points)))


def suggest(model: StoryPointModel, title: str, description: str | None,
            team_story_points: list[int]) -> Suggestion:
    if len(team_story_points) >= MIN_TEAM_TASKS:
        typical, basis = float(median(team_story_points)), "team"
    else:
        typical, basis = model.default_typical, "default"
    [raw] = predict_raw(model, [task_text(title, description)], [typical])
    return Suggestion(story_points=round_to_scale(raw), basis=basis)


def save_model(model: StoryPointModel, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    joblib.dump(model, path)


_loaded: dict[str, StoryPointModel] = {}


def load_model(path: str) -> StoryPointModel | None:
    """The trained model, or None if it has not been trained yet.

    Loaded once and then kept in memory. A missing model is not remembered, so training it
    while the server runs works without a restart.
    """
    if path not in _loaded:
        if not os.path.exists(path):
            return None
        _loaded[path] = joblib.load(path)
    return _loaded[path]


def model_path() -> str:
    return os.environ.get("ESTIMATOR_MODEL_PATH", str(DEFAULT_MODEL_PATH))
