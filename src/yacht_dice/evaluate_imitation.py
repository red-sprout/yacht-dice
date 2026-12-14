import argparse
import json
from hashlib import sha256
from math import isclose
from pathlib import Path
from statistics import mean, stdev
from time import perf_counter

import mlx.core as mx
import numpy as np

from yacht_dice.agents import expected_move, play_agent
from yacht_dice.evaluate_recording import TapeGame, dice_tape, paired_summary
from yacht_dice.imitation_features import FEATURE_COUNT, decision_features
from yacht_dice.recording_dp import FullGameDP, RecordingDP
from yacht_dice.rules import Category
from yacht_dice.train_imitation import MODEL_SCHEMA, build_model, read_split

FINAL_SEEDS = range(1_500_001, 1_508_193)
EXACT_START_SCORE = 190.041485547673


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Evaluate the validation-selected DP imitation model."
    )
    parser.add_argument("--dataset", type=Path, required=True)
    parser.add_argument("--run", type=Path, required=True)
    args = parser.parse_args()
    started = perf_counter()
    training = json.loads((args.run / "training.json").read_text())
    selected = training["selected"]
    checkpoint = args.run / selected["file"]
    if sha256(checkpoint.read_bytes()).hexdigest() != selected["sha256"]:
        parser.error("Selected weights differ from the fitted checkpoint.")
    manifest_bytes = (args.dataset / "manifest.json").read_bytes()
    if sha256(manifest_bytes).hexdigest() != training["dataset_manifest_sha256"]:
        parser.error("Evaluation requires the dataset used for this training run.")
    if (training["model_schema"], training["feature_count"]) != (
        MODEL_SCHEMA,
        FEATURE_COUNT,
    ):
        parser.error("Checkpoint feature schema does not match this evaluator.")
    manifest = json.loads(manifest_bytes)

    mx.set_default_device(mx.gpu)
    model = build_model()
    model.load_weights(str(checkpoint), strict=True)
    mx.eval(model.parameters())

    def predict(features):
        return np.array(model(mx.array(features, dtype=mx.float32)).squeeze(-1))

    validation = read_split(args.dataset, manifest, "validation")
    validation_metrics = validation.metrics(predict(validation.features))
    if not isclose(
        validation_metrics["mean_regret"],
        selected["best_validation"]["mean_regret"],
        abs_tol=1e-9,
        rel_tol=0,
    ):
        raise RuntimeError(
            "Reloaded checkpoint does not reproduce its validation metric."
        )
    test = read_split(args.dataset, manifest, "test")
    test_metrics = test.metrics(predict(test.features))

    recording_dp, full_dp = RecordingDP(), FullGameDP()
    if not isclose(full_dp.start_value(), EXACT_START_SCORE, abs_tol=1e-9, rel_tol=0):
        raise RuntimeError("The DP reference value has changed.")
    baselines = {
        "expected": expected_move,
        "recording_dp": recording_dp.recording_move,
        "full_dp": full_dp.move,
    }
    scores = []
    losses = []
    for seed in FINAL_SEEDS:
        tape = dice_tape(seed)
        game = TapeGame(tape)
        while not game.finished:
            actions, features = decision_features(game)
            predicted = predict(features)
            if not np.isfinite(predicted).all():
                raise ValueError("Non-finite action score during rollout.")
            selected_action = actions[int(np.argmax(predicted))]
            losses.append(full_dp.choice_loss(game, selected_action))
            if isinstance(selected_action, Category):
                game.record(selected_action)
            else:
                game.reroll(selected_action)
        row = {"seed": seed, "imitation": game.scorecard.total}
        for name, policy in baselines.items():
            baseline = TapeGame(tape)
            play_agent(baseline, policy)
            row[name] = baseline.scorecard.total
        scores.append(row)

    print(
        json.dumps(
            {
                "checkpoint": selected["file"],
                "checkpoint_sha256": selected["sha256"],
                "validation": validation_metrics,
                "held_out_test": test_metrics,
                "start_seed": FINAL_SEEDS.start,
                "end_seed": FINAL_SEEDS.stop - 1,
                "games": len(scores),
                "exact_dp_start_value": full_dp.start_value(),
                "score": {
                    name: {
                        "mean": mean(row[name] for row in scores),
                        "sd": stdev(row[name] for row in scores),
                    }
                    for name in ("imitation", *baselines)
                },
                "imitation_minus_expected": paired_summary(
                    scores, "expected", "imitation"
                ),
                "imitation_minus_recording_dp": paired_summary(
                    scores, "recording_dp", "imitation"
                ),
                "full_dp_minus_imitation": paired_summary(
                    scores, "imitation", "full_dp"
                ),
                "trajectory": {
                    "decisions": len(losses),
                    "mean_dp_regret": mean(losses),
                    "p95_dp_regret": float(np.quantile(losses, 0.95)),
                    "illegal_actions": 0,
                },
                "wall_seconds": perf_counter() - started,
                "scores_by_seed": scores,
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
