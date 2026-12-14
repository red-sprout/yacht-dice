import argparse
import json
from pathlib import Path
from statistics import mean
from time import perf_counter

import mlx.core as mx

from yacht_dice.evaluate_coverage import FINAL_GAMES, evaluate_checkpoint, read_run
from yacht_dice.evaluate_recording import dice_tape, paired_summary
from yacht_dice.train_imitation import read_split


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Compare an intermediate and final DP imitation checkpoint on paired games."
    )
    parser.add_argument("--dataset", type=Path, required=True)
    parser.add_argument("--run", type=Path, required=True)
    parser.add_argument("--snapshot-step", type=int, required=True)
    parser.add_argument("--first-seed", type=int, required=True)
    args = parser.parse_args()
    started = perf_counter()
    manifest, training = read_run(args.dataset, args.run)
    early = args.snapshot_step
    late = training["fixed_steps"]
    batch_size = training["batch_size"]
    if not 0 < early < late:
        parser.error("Snapshot step must be strictly before the final checkpoint.")
    for run in training["runs"]:
        snapshot = run.get("snapshots", {}).get(str(early))
        if snapshot is None:
            parser.error(f"Seed {run['seed']} is missing a checkpoint at step {early}.")
        if (snapshot["row_exposures"], run["row_exposures"], run["gradient_steps"]) != (
            early * batch_size,
            late * batch_size,
            late,
        ):
            parser.error(
                "Checkpoint step or exposure count does not match the schedule."
            )

    mx.set_default_device(mx.gpu)
    validation = read_split(args.dataset, manifest, "validation")
    test = read_split(args.dataset, manifest, "test")
    seeds = range(args.first_seed, args.first_seed + FINAL_GAMES)
    tapes = tuple(dice_tape(seed) for seed in seeds)
    scores = [{"seed": seed} for seed in seeds]
    results = {str(early): [], str(late): []}
    for run in training["runs"]:
        seed = run["seed"]
        snapshot = run["snapshots"][str(early)]
        checkpoints = (
            (early, snapshot, snapshot["validation"]),
            (late, run["final_checkpoint"], run["final_validation"]),
        )
        for step, info, reference in checkpoints:
            val_metrics, test_metrics, totals = evaluate_checkpoint(
                args.run / info["file"], info, validation, reference, test, tapes
            )
            results[str(step)].append(
                {
                    "seed": seed,
                    "checkpoint": {"file": info["file"], "sha256": info["sha256"]},
                    "validation": val_metrics,
                    "test": test_metrics,
                    "game_mean_score": mean(totals),
                    "best_step_in_run": run["best_step"],
                }
            )
            for row, score in zip(scores, totals, strict=True):
                row[f"{step}_{seed}"] = score

    for row in scores:
        for step in (early, late):
            row[str(step)] = mean(
                row[f"{step}_{run['seed']}"] for run in training["runs"]
            )
    print(
        json.dumps(
            {
                "first_seed": seeds.start,
                "last_seed": seeds.stop - 1,
                "train_scorecards": training["train_scorecards"],
                "row_exposures_per_seed": {
                    str(step): step * batch_size for step in (early, late)
                },
                "runs": results,
                "step_comparison": paired_summary(scores, str(early), str(late)),
                "wall_seconds": perf_counter() - started,
                "scores_by_seed": scores,
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
