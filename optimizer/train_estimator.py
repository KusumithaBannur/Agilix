"""Train and measure the story point model. Run from the optimizer folder:

    python train_estimator.py

1. Downloads the public story point dataset from Choetkiertikul et al., "A deep learning
   model for estimating story points" (IEEE TSE, 2018): 23,313 issues from 16 open-source
   projects. It goes into data/ and is not committed (the dataset has no license file).
2. Splits each project by time: the oldest 60% to train, the next 20% to choose settings,
   the newest 20% to test. A random split would let near-identical issues from the same
   period land on both sides and make the score look better than it is.
3. Prints the error on the test part, next to simple guesses the model has to beat.
4. Trains the final model on all the data and saves it to artifacts/ (also not committed).
"""
import csv
import math
import sys
import urllib.request
from pathlib import Path
from statistics import mean, median

from estimator import (DEFAULT_MODEL_PATH, build_model, predict_raw, round_to_scale,
                       save_model, task_text)

PROJECTS = [
    "appceleratorstudio", "aptanastudio", "bamboo", "clover", "datamanagement", "duracloud",
    "jirasoftware", "mesos", "moodle", "mule", "mulestudio", "springxd", "talenddataquality",
    "talendesb", "titanium", "usergrid",
]
BASE_URL = "https://raw.githubusercontent.com/morakotch/datasets/master/storypoint/IEEE%20TSE2018/dataset"
DATASET_PAGE = "https://github.com/morakotch/datasets/tree/master/storypoint/IEEE%20TSE2018/dataset"
DATA_DIR = Path(__file__).parent / "data" / "storypoint"
ALPHAS = [1, 3, 10, 30]

csv.field_size_limit(10_000_000)  # some descriptions are very long


def download() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    for project in PROJECTS:
        path = DATA_DIR / f"{project}.csv"
        if not path.exists():
            print(f"Downloading {project}.csv")
            # Download under another name first, so a download that is cut off halfway
            # is not mistaken for the complete file next time.
            partial = path.with_suffix(".part")
            try:
                urllib.request.urlretrieve(f"{BASE_URL}/{project}.csv", partial)
            except OSError as error:  # no connection, blocked, cut off...
                sys.exit(f"Could not download {project}.csv: {error}\n"
                         f"Some networks block raw.githubusercontent.com. Try another network, or "
                         f"download the CSV files\nfrom {DATASET_PAGE}\ninto {DATA_DIR}")
            partial.replace(path)


def load(project: str) -> list[dict]:
    with open(DATA_DIR / f"{project}.csv", encoding="utf-8", newline="") as f:
        rows = list(csv.DictReader(f))
    if not rows or set(rows[0]) != {"issuekey", "title", "description", "storypoint"}:
        sys.exit(f"{project}.csv does not have the expected columns")
    # The files list issues in the order they were created.
    return [
        {"text": task_text(r["title"], r["description"]), "points": float(r["storypoint"])}
        for r in rows if float(r["storypoint"]) > 0
    ]


def split(rows: list[dict]) -> tuple[list[dict], list[dict], list[dict]]:
    a, b = int(len(rows) * 0.6), int(len(rows) * 0.8)
    return rows[:a], rows[a:b], rows[b:]


def train(parts: dict[str, list[dict]], alpha: float):
    texts, typicals, points = [], [], []
    for rows in parts.values():
        typical = median(r["points"] for r in rows)
        texts += [r["text"] for r in rows]
        typicals += [typical] * len(rows)
        points += [r["points"] for r in rows]
    return build_model(texts, typicals, points, alpha, default_typical=median(points))


def evaluate(model, known: dict[str, list[dict]], unseen: dict[str, list[dict]]) -> dict:
    """Mean absolute error per project. A project's typical points come from its known tasks,
    like a team in the app whose earlier tasks already have estimates."""
    all_known = [r["points"] for rows in known.values() for r in rows]
    result = {}
    for project, rows in unseen.items():
        actual = [r["points"] for r in rows]
        typical = median(r["points"] for r in known[project])
        raw = predict_raw(model, [r["text"] for r in rows], [typical] * len(rows))
        result[project] = {
            "issues": len(rows),
            "overall median": mean(abs(a - median(all_known)) for a in actual),
            "team median": mean(abs(a - typical) for a in actual),
            "model": mean(abs(a - p) for a, p in zip(actual, raw)),
            "model, rounded": mean(abs(a - round_to_scale(p)) for a, p in zip(actual, raw)),
        }
    return result


def print_table(result: dict) -> None:
    columns = ["overall median", "team median", "model", "model, rounded"]
    print(f"{'project':20}{'issues':>7}" + "".join(f"{c:>16}" for c in columns))
    for project, row in result.items():
        print(f"{project:20}{row['issues']:>7}" + "".join(f"{row[c]:>16.2f}" for c in columns))
    total = sum(row["issues"] for row in result.values())
    print(f"{'all issues':20}{total:>7}" + "".join(
        f"{sum(row[c] * row['issues'] for row in result.values()) / total:>16.2f}" for c in columns))
    print(f"{'mean of projects':27}" + "".join(
        f"{mean(row[c] for row in result.values()):>16.2f}" for c in columns))


def main() -> None:
    download()
    data = {p: load(p) for p in PROJECTS}
    splits = {p: split(rows) for p, rows in data.items()}
    train_part = {p: s[0] for p, s in splits.items()}
    valid_part = {p: s[1] for p, s in splits.items()}
    test_part = {p: s[2] for p, s in splits.items()}
    train_and_valid = {p: s[0] + s[1] for p, s in splits.items()}
    print(f"{sum(map(len, data.values()))} issues from {len(data)} projects")

    # Choose the regularisation strength on the validation part only.
    scores = {}
    for alpha in ALPHAS:
        model = train(train_part, alpha)
        result = evaluate(model, train_part, valid_part)
        scores[alpha] = mean(row["model"] for row in result.values())
        print(f"alpha={alpha:<3} validation error (mean of projects): {scores[alpha]:.3f}")
    alpha = min(scores, key=scores.get)
    print(f"Chosen alpha: {alpha}\n")

    # Measure once on the newest 20%, which nothing above has looked at.
    model = train(train_and_valid, alpha)
    print("Test: mean absolute error in story points on the newest 20% of each project")
    print_table(evaluate(model, train_and_valid, test_part))

    final = train(data, alpha)
    save_model(final, DEFAULT_MODEL_PATH)
    print(f"\nSaved the model trained on all {sum(map(len, data.values()))} issues "
          f"to {DEFAULT_MODEL_PATH}")


if __name__ == "__main__":
    main()
