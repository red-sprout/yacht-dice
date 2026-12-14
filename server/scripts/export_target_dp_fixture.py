"""Export reference values from the C++ analysis oracle for the Kotlin target DP tests.

Run from the repository root after compiling the oracle as in docs/dp-objective-comparison.md:
    uv run --no-sync python server/scripts/export_target_dp_fixture.py

The fixture holds start values for sampled scorecard states and targets, and every action
value and chosen move on the first evaluation seeds for the 250-point and 280-point DP.
Values are written with float.hex so the Kotlin test can compare them bit for bit.
"""

import gzip
import json
import os
import random
import sys
from pathlib import Path

sys.path.insert(0, "docs/analysis/yacht-dp")

from evaluate_dp import Oracle, decode  # noqa: E402

from yacht_dice.evaluate_recording import TapeGame, dice_tape  # noqa: E402
from yacht_dice.recording_dp import ALL_OPEN, _upper_totals  # noqa: E402
from yacht_dice.rules import Category  # noqa: E402

TARGET = Path("server/src/test/resources/target-dp/oracle-fixture.json.gz")
GAME_SEEDS = range(2_000_001, 2_000_033)
TARGETS = (250, 280)
SAMPLED_STARTS = 3000


def main() -> None:
    oracle = Oracle()
    threads = min(8, os.cpu_count() or 1)
    oracle.lib.solve(oracle.pointer, 0, threads)
    oracle.lib.solve(oracle.pointer, 1, threads)
    oracle.validate()

    sampler = random.Random(20261214)
    cards = [
        (mask, upper)
        for mask in range(1, ALL_OPEN + 1)
        for upper in _upper_totals(mask & 63)
    ]
    starts = [(ALL_OPEN, 0, need) for need in (-1, 0, 1, 100, 190, 250, 280, 281)]
    for mask, upper in sampler.sample(cards, SAMPLED_STARTS):
        starts.append((mask, upper, sampler.choice((-1, sampler.randint(1, 281)))))
    start_values = [
        [mask, upper, need, oracle.start(mask, upper, need).hex()]
        for mask, upper, need in starts
    ]

    states = []
    for target in TARGETS:
        for seed in GAME_SEEDS:
            game = TapeGame(dice_tape(seed))
            while not game.finished:
                mask, upper, need, roll, rerolls = oracle.inputs(game, target)
                values = oracle.values(game, target)
                move = oracle.best(game, target)
                states.append(
                    {
                        "target": target,
                        "seed": seed,
                        "dice": list(game.dice),
                        "open_mask": mask,
                        "upper_total": game.scorecard.upper_total,
                        "total": game.scorecard.total,
                        "need": need,
                        "roll": roll,
                        "rerolls": rerolls,
                        "values": [
                            [i, value.hex()]
                            for i, value in enumerate(values)
                            if value != float("-inf")
                        ],
                        "move": move,
                    }
                )
                decision = decode(move, game)
                if isinstance(decision, Category):
                    game.record(decision)
                else:
                    game.reroll(decision)

    fixture = {
        "source": "docs/analysis/yacht-dp/oracle.cpp via evaluate_dp.Oracle",
        "start_values": start_values,
        "states": states,
    }
    TARGET.parent.mkdir(parents=True, exist_ok=True)
    with gzip.open(TARGET, "wt") as stream:
        json.dump(fixture, stream, separators=(",", ":"))
    print(f"{len(start_values)} start values, {len(states)} states -> {TARGET}")


if __name__ == "__main__":
    main()
