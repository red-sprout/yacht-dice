"""Score the saved policies on the same dice tapes as the DP comparisons."""

import argparse
import csv
import json
from hashlib import sha256
from itertools import batched
from pathlib import Path

from yacht_dice.agents import expected_move, load_policy, play_agent
from yacht_dice.evaluate_recording import TapeGame, dice_tape

FIRST_SEED = 2_000_001
GAMES = 8192
ROOT = Path("artifacts/yacht-dp-comparison")


def main() -> None:
    import mlx.core as mx

    from yacht_dice.evaluate_coverage import _rollout_batch
    from yacht_dice.train_imitation import build_model

    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--reuse",
        action="store_true",
        help="Reuse scores with matching seeds and weights.",
    )
    args = parser.parse_args()
    ROOT.mkdir(parents=True, exist_ok=True)
    mx.set_default_device(mx.gpu)
    tapes = [dice_tape(seed) for seed in range(FIRST_SEED, FIRST_SEED + GAMES)]
    columns = {}
    checksums = {}
    if args.reuse:
        with (ROOT / "models.csv").open(newline="") as stream:
            previous = list(csv.DictReader(stream))
        if [int(row["seed"]) for row in previous] != list(
            range(FIRST_SEED, FIRST_SEED + GAMES)
        ):
            raise ValueError("Cached scores must have the same game seeds.")
        columns = {
            name: [int(row[name]) for row in previous]
            for name in previous[0]
            if name != "seed"
        }
        checksums = json.loads((ROOT / "checkpoint-hashes.json").read_text())

    def cached(name, checkpoint, expected_hash=None):
        if checkpoint is None:
            return name in columns
        digest = sha256(checkpoint.read_bytes()).hexdigest()
        if expected_hash is not None and digest != expected_hash:
            raise ValueError(f"Unexpected checkpoint hash: {checkpoint}")
        if name in columns:
            if digest != checksums.get(name):
                raise ValueError(f"Cached score checkpoint changed: {checkpoint}")
            return True
        checksums[name] = digest
        return False

    for name, checkpoint in (
        ("expected", None),
        ("last-reroll-v1", Path("artifacts/last-reroll-v1.safetensors")),
        ("last-reroll-4h", Path("artifacts/last-reroll-4h.safetensors")),
    ):
        if cached(name, checkpoint):
            continue
        policy = expected_move if checkpoint is None else load_policy("mlx", checkpoint)
        totals = []
        for tape in tapes:
            game = TapeGame(tape)
            play_agent(game, policy)
            totals.append(game.scorecard.total)
        columns[name] = totals
        print(name, flush=True)

    for step, budget in ((20000, 40000), (40000, 40000), (80000, 80000)):
        directory = Path(f"artifacts/dp-steps-2048-{budget}")
        training = json.loads((directory / "training.json").read_text())
        for run in training["runs"]:
            info = (
                run["final_checkpoint"]
                if step == budget
                else run["snapshots"][str(step)]
            )
            name = f"imitation-{step}-{run['seed']}"
            checkpoint = directory / info["file"]
            if cached(name, checkpoint, info["sha256"]):
                continue
            model = build_model()
            model.load_weights(str(checkpoint), strict=True)
            columns[name] = [
                score
                for batch in batched(tapes, 256)
                for score in _rollout_batch(model, batch)
            ]
            print(name, flush=True)

    temporary = ROOT / "models.csv.tmp"
    with temporary.open("w", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerow(["seed", *columns])
        for seed, values in enumerate(zip(*columns.values(), strict=True), FIRST_SEED):
            writer.writerow([seed, *values])
    temporary.replace(ROOT / "models.csv")
    (ROOT / "checkpoint-hashes.json").write_text(json.dumps(checksums, indent=2) + "\n")


if __name__ == "__main__":
    main()
