"""Export reference values from the Python average DP for the Kotlin port tests.

Run from the repository root:
    uv run --no-sync python server/scripts/export_mean_dp_fixture.py

The fixture holds dice tapes for a few seeds, start values for sampled scorecard states,
and every decision FullGameDP.move makes on the first evaluation seeds.
"""

import gzip
import json
import random
from pathlib import Path

from yacht_dice.evaluate_recording import TapeGame, dice_tape
from yacht_dice.recording_dp import ALL_OPEN, FullGameDP, open_categories_mask
from yacht_dice.rules import Category

TARGET = Path("server/src/test/resources/mean-dp/fullgamedp-fixture.json.gz")
TAPE_SEEDS = (0, 1, 58, 2301, 2302, 2_000_001, 2_000_002, 2**40 + 5)
GAME_SEEDS = range(2_000_001, 2_000_065)
SAMPLED_STARTS = 600


def main() -> None:
    oracle = FullGameDP()
    sampler = random.Random(20261214)
    keys = [
        (mask, upper)
        for mask, values in oracle._turn_values.items()
        for upper in values
    ]
    starts = [(ALL_OPEN, 0)] + sampler.sample(keys, SAMPLED_STARTS)

    decisions = []
    scores = []
    for seed in GAME_SEEDS:
        game = TapeGame(dice_tape(seed))
        while not game.finished:
            move = oracle.move(game)
            decisions.append(
                {
                    "seed": seed,
                    "dice": list(game.dice),
                    "open_mask": open_categories_mask(game.scorecard),
                    "upper_total": game.scorecard.upper_total,
                    "rerolls": game.rerolls_remaining,
                    "record": move.name if isinstance(move, Category) else None,
                    "reroll": None if isinstance(move, Category) else list(move),
                }
            )
            if isinstance(move, Category):
                game.record(move)
            else:
                game.reroll(move)
        scores.append({"seed": seed, "total": game.scorecard.total})

    fixture = {
        "source": "src/yacht_dice/recording_dp.py FullGameDP and evaluate_recording.dice_tape",
        "tapes": [
            {
                "seed": seed,
                "faces": [
                    f for turn in dice_tape(seed) for stage in turn for f in stage
                ],
            }
            for seed in TAPE_SEEDS
        ],
        "start_values": [
            {"mask": mask, "upper": upper, "value": oracle.start_value(mask, upper)}
            for mask, upper in starts
        ],
        "decisions": decisions,
        "scores": scores,
    }
    TARGET.parent.mkdir(parents=True, exist_ok=True)
    with gzip.open(TARGET, "wt", encoding="utf-8") as stream:
        json.dump(fixture, stream, separators=(",", ":"))
    print(f"{TARGET}: {len(decisions)} decisions, {len(starts)} start values")


if __name__ == "__main__":
    main()
