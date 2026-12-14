import argparse
import json
from hashlib import sha256
from itertools import batched
from pathlib import Path
from statistics import mean
from time import perf_counter

import mlx.core as mx
import numpy as np

from yacht_dice.agents import expected_move, play_agent
from yacht_dice.evaluate_recording import TapeGame, dice_tape, paired_summary
from yacht_dice.imitation_features import FEATURE_COUNT, decision_features
from yacht_dice.rules import Category
from yacht_dice.train_imitation import MODEL_SCHEMA, build_model, read_split

FIRST_128_VS_512_SEED = 1_600_001
FINAL_GAMES = 8_192
GAMES_PER_BATCH = 256
BUDGET_FIELDS = (
    "fixed_steps",
    "model_schema",
    "feature_count",
    "learning_rate",
    "batch_size",
    "target_scale",
)


def read_run(dataset: Path, run: Path) -> tuple[dict, dict]:
    manifest_bytes = (dataset / "manifest.json").read_bytes()
    training = json.loads((run / "training.json").read_text())
    if sha256(manifest_bytes).hexdigest() != training["dataset_manifest_sha256"]:
        raise ValueError(f"Dataset does not match {run}.")
    if (training["model_schema"], training["feature_count"]) != (
        MODEL_SCHEMA,
        FEATURE_COUNT,
    ):
        raise ValueError("Model schema does not match this evaluator.")
    if training.get("fixed_steps") is None:
        raise ValueError("The coverage comparison requires fixed-step training.")
    return json.loads(manifest_bytes), training


def _rollout_batch(model, tapes) -> list[int]:
    games = [TapeGame(tape) for tape in tapes]
    active = games
    while active:
        candidates = []
        rows = []
        for game in active:
            moves, features = decision_features(game)
            candidates.append(moves)
            rows.extend(features)
        predicted = np.array(model(mx.array(rows, dtype=mx.float32)).squeeze(-1))
        if not np.isfinite(predicted).all():
            raise ValueError("Non-finite action scores during rollout.")
        offset = 0
        remaining = []
        for game, moves in zip(active, candidates, strict=True):
            end = offset + len(moves)
            move = moves[int(np.argmax(predicted[offset:end]))]
            offset = end
            if isinstance(move, Category):
                game.record(move)
            else:
                game.reroll(move)
            if not game.finished:
                remaining.append(game)
        active = remaining
    return [game.scorecard.total for game in games]


def evaluate_checkpoint(checkpoint, info, validation, expected_validation, test, tapes):
    if sha256(checkpoint.read_bytes()).hexdigest() != info["sha256"]:
        raise ValueError(f"Checkpoint is inconsistent: {checkpoint}")
    model = build_model()
    model.load_weights(str(checkpoint), strict=True)
    val_metrics = validation.metrics(
        np.array(model(mx.array(validation.features)).squeeze(-1))
    )
    if val_metrics != expected_validation:
        raise ValueError(
            f"Reloaded checkpoint did not reproduce validation: {checkpoint}"
        )
    test_metrics = test.metrics(np.array(model(mx.array(test.features)).squeeze(-1)))
    totals = [
        score
        for batch in batched(tapes, GAMES_PER_BATCH)
        for score in _rollout_batch(model, batch)
    ]
    return val_metrics, test_metrics, totals


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Compare equally budgeted DP imitators on nested training sets."
    )
    for name in ("small-dataset", "large-dataset", "small-run", "large-run"):
        parser.add_argument(f"--{name}", type=Path, required=True)
    parser.add_argument(
        "--first-seed", type=int, help="First game seed in the evaluation."
    )
    args = parser.parse_args()
    started = perf_counter()
    small_data, small_training = read_run(args.small_dataset, args.small_run)
    large_data, large_training = read_run(args.large_dataset, args.large_run)
    if any(small_training[field] != large_training[field] for field in BUDGET_FIELDS):
        parser.error("Training budgets and model schemas must match.")
    small_count = small_training["train_scorecards"]
    large_count = large_training["train_scorecards"]
    if small_count >= large_count:
        parser.error("The large training set must contain more scorecards.")
    first_seed = args.first_seed
    if first_seed is None:
        if (small_count, large_count) != (128, 512):
            parser.error("--first-seed is required for a new comparison.")
        first_seed = FIRST_128_VS_512_SEED
    seeds = range(first_seed, first_seed + FINAL_GAMES)
    small_cards = small_data["splits"]["train"]["scorecards"]
    if large_data["splits"]["train"]["scorecards"][: len(small_cards)] != small_cards:
        parser.error("The large training set must extend the small training set.")
    for name in ("validation", "test"):
        if small_data["splits"][name]["sha256"] != large_data["splits"][name]["sha256"]:
            parser.error(f"The held-out {name} split must match.")
    pairs = list(zip(small_training["runs"], large_training["runs"], strict=True))
    if not pairs:
        parser.error("The experiment needs at least one matched training seed.")
    updates = small_training["fixed_steps"]
    exposures = updates * small_training["batch_size"]
    for first, second in pairs:
        if first["seed"] != second["seed"]:
            parser.error("Training seeds must match.")
        for run in (first, second):
            if run["gradient_steps"] != updates or run["row_exposures"] != exposures:
                parser.error(
                    "Both conditions must have the same actual update and exposure counts."
                )

    mx.set_default_device(mx.gpu)
    validation = read_split(args.small_dataset, small_data, "validation")
    test = read_split(args.small_dataset, small_data, "test")
    tapes = tuple(dice_tape(seed) for seed in seeds)
    scores = [{"seed": seed} for seed in seeds]
    for row, tape in zip(scores, tapes, strict=True):
        game = TapeGame(tape)
        play_agent(game, expected_move)
        row["expected"] = game.scorecard.total

    results = {}
    for count, training, path in (
        (small_count, small_training, args.small_run),
        (large_count, large_training, args.large_run),
    ):
        runs = []
        for run in training["runs"]:
            info = run["final_checkpoint"]
            checkpoint = path / info["file"]
            val_metrics, test_metrics, totals = evaluate_checkpoint(
                checkpoint, info, validation, run["final_validation"], test, tapes
            )
            for row, score in zip(scores, totals, strict=True):
                row[f"{count}_{run['seed']}"] = score
            runs.append(
                {
                    "seed": run["seed"],
                    "checkpoint": info,
                    "final_validation": val_metrics,
                    "test": test_metrics,
                    "best_step": run["best_step"],
                    "best_validation": run["best_validation"],
                    "game_mean_score": mean(totals),
                }
            )
        results[str(count)] = runs

    for row in scores:
        for count in (small_count, large_count):
            row[str(count)] = mean(
                row[f"{count}_{run['seed']}"] for run in results[str(count)]
            )
    print(
        json.dumps(
            {
                "first_seed": seeds.start,
                "last_seed": seeds.stop - 1,
                "steps_per_seed": updates,
                "row_exposures_per_seed": exposures,
                "runs": results,
                "mean_expected_score": mean(row["expected"] for row in scores),
                "coverage_comparison": paired_summary(
                    scores, str(small_count), str(large_count)
                ),
                "wall_seconds": perf_counter() - started,
                "scores_by_seed": scores,
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
