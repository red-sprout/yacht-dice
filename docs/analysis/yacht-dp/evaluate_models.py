"""Score the saved policies on the same dice tapes as the DP comparisons."""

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

    ROOT.mkdir(parents=True, exist_ok=True)
    mx.set_default_device(mx.gpu)
    tapes = [dice_tape(seed) for seed in range(FIRST_SEED, FIRST_SEED + GAMES)]
    columns = {}
    checksums = {}
    for name, checkpoint in (
        ("expected", None),
        ("last-reroll-v1", Path("artifacts/last-reroll-v1.safetensors")),
        ("last-reroll-4h", Path("artifacts/last-reroll-4h.safetensors")),
    ):
        policy = expected_move if checkpoint is None else load_policy("mlx", checkpoint)
        if checkpoint is not None:
            checksums[name] = sha256(checkpoint.read_bytes()).hexdigest()
        totals = []
        for tape in tapes:
            game = TapeGame(tape)
            play_agent(game, policy)
            totals.append(game.scorecard.total)
        columns[name] = totals
        print(name, flush=True)

    directory = Path("artifacts/dp-steps-2048-40000")
    training = json.loads((directory / "training.json").read_text())
    for run in training["runs"]:
        for step, info in (
            (20000, run["snapshots"]["20000"]),
            (40000, run["final_checkpoint"]),
        ):
            name = f"imitation-{step}-{run['seed']}"
            checkpoint = directory / info["file"]
            checksums[name] = sha256(checkpoint.read_bytes()).hexdigest()
            if checksums[name] != info["sha256"]:
                raise ValueError(f"Unexpected checkpoint hash: {checkpoint}")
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
