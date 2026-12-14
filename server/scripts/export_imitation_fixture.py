"""Export reference values from the MLX DP imitation model for the Kotlin port tests.

Run from the repository root on Apple silicon with the train-mlx extra installed:
    uv run --no-sync python server/scripts/export_imitation_fixture.py

The game server serves one checkpoint, artifacts/serving/dp-imitation-80000-seed-100.safetensors.
It is the final 80,000-step weights of training seed 100 in artifacts/dp-steps-2048-80000,
the seed that run selected by validation, and the imitation-80000-100 column of the published
common-seed evaluation.

The fixture holds the model's action scores and chosen move for every decision on the first
evaluation seeds, and the totals of all 8,192 evaluation games. It runs MLX on the CPU. The
published evaluation ran on the GPU in batches of 256 games, where MLX matrix products on the
M5 differ from float64 by up to about 0.002, so a few near-tied moves there went the other way.
On the CPU the scores stay within about 2e-7 of float64.
"""

import gzip
import json
from hashlib import sha256
from itertools import batched
from pathlib import Path

import mlx.core as mx
import numpy as np

from yacht_dice.evaluate_coverage import _rollout_batch
from yacht_dice.evaluate_recording import TapeGame, dice_tape
from yacht_dice.imitation_features import decision_features
from yacht_dice.recording_dp import open_categories_mask
from yacht_dice.rules import Category
from yacht_dice.train_imitation import build_model

CHECKPOINT = Path("artifacts/serving/dp-imitation-80000-seed-100.safetensors")
CHECKPOINT_SHA256 = "256fabcc0f04956de4059186bc9b01114abc199205fda1882902f41233f12a86"
TARGET = Path("server/src/test/resources/imitation/mlx-fixture.json.gz")
GAME_SEEDS = range(2_000_001, 2_000_033)
ALL_SEEDS = range(2_000_001, 2_008_193)


def main() -> None:
    digest = sha256(CHECKPOINT.read_bytes()).hexdigest()
    if digest != CHECKPOINT_SHA256:
        raise ValueError(f"Unexpected checkpoint {CHECKPOINT}: {digest}")
    mx.set_default_device(mx.cpu)
    model = build_model()
    model.load_weights(str(CHECKPOINT), strict=True)

    states = []
    totals = []
    for seed in GAME_SEEDS:
        game = TapeGame(dice_tape(seed))
        while not game.finished:
            moves, features = decision_features(game)
            scores = np.array(model(mx.array(features, dtype=mx.float32)).squeeze(-1))
            chosen = int(np.argmax(scores))
            states.append(
                {
                    "seed": seed,
                    "dice": list(game.dice),
                    "open_mask": open_categories_mask(game.scorecard),
                    "upper_total": game.scorecard.upper_total,
                    "card": list(game.scorecard.scores),
                    "rerolls": game.rerolls_remaining,
                    "moves": [
                        move.name if isinstance(move, Category) else list(move)
                        for move in moves
                    ],
                    "scores": [float(score) for score in scores],
                    "chosen": chosen,
                }
            )
            move = moves[chosen]
            if isinstance(move, Category):
                game.record(move)
            else:
                game.reroll(move)
        totals.append({"seed": seed, "total": game.scorecard.total})

    all_totals = [
        total
        for batch in batched(map(dice_tape, ALL_SEEDS), 256)
        for total in _rollout_batch(model, list(batch))
    ]

    fixture = {
        "source": "train_imitation.build_model on the MLX CPU, decision_features",
        "checkpoint_sha256": digest,
        "states": states,
        "totals": totals,
        "evaluation_first_seed": ALL_SEEDS.start,
        "evaluation_totals": all_totals,
    }
    TARGET.parent.mkdir(parents=True, exist_ok=True)
    with gzip.open(TARGET, "wt") as stream:
        json.dump(fixture, stream, separators=(",", ":"))
    print(f"{len(states)} states, {len(totals)} games -> {TARGET}")


if __name__ == "__main__":
    main()
