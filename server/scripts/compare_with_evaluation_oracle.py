"""Check where FullGameDP and the C++ evaluation oracle choose differently, and by how much.

The server's average DP is a port of FullGameDP. The published mean-dp scores came from the
C++ oracle in docs/analysis/yacht-dp. This replays the oracle's games and, at every state,
asks FullGameDP for its move. Where the two moves differ, it reports the FullGameDP value of
both moves. A gap near zero means the two policies only broke an exact tie differently.

Build the oracle first, as in docs/dp-objective-comparison.md, then run from the repository root:
    uv run --no-sync python server/scripts/compare_with_evaluation_oracle.py 8192
"""

import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path("docs/analysis/yacht-dp").resolve()))

from evaluate_dp import Oracle, decode  # noqa: E402
from evaluate_models import FIRST_SEED  # noqa: E402

from yacht_dice.agents import reroll_positions  # noqa: E402
from yacht_dice.evaluate_recording import TapeGame, dice_tape  # noqa: E402
from yacht_dice.expectations import dice_counts  # noqa: E402
from yacht_dice.recording_dp import FullGameDP, open_categories_mask  # noqa: E402
from yacht_dice.rules import Category  # noqa: E402


def full_value(oracle: FullGameDP, game, decision) -> float:
    counts = dice_counts(game.dice)
    records, holds = oracle.action_values(
        counts,
        open_categories_mask(game.scorecard),
        game.scorecard.upper_total,
        game.rerolls_remaining,
    )
    if isinstance(decision, Category):
        return records[decision].total
    kept = dice_counts(
        tuple(f for p, f in enumerate(game.dice, 1) if p not in decision)
    )
    return holds[kept]


def main() -> None:
    games = int(sys.argv[1]) if len(sys.argv) > 1 else 1024
    cpp = Oracle()
    cpp.lib.solve(cpp.pointer, 0, min(8, os.cpu_count() or 1))
    full = FullGameDP()
    states = differing = differing_games = 0
    largest = 0.0
    examples = []
    for seed in range(FIRST_SEED, FIRST_SEED + games):
        game = TapeGame(dice_tape(seed))
        game_differs = False
        while not game.finished:
            states += 1
            published = decode(cpp.best(game, None), game)
            ours = full.move(game)
            if not isinstance(ours, Category):
                # FullGameDP and the oracle may realise the same kept faces with other positions.
                ours = reroll_positions(
                    game.dice,
                    dice_counts(
                        tuple(f for p, f in enumerate(game.dice, 1) if p not in ours)
                    ),
                )
            if ours != published:
                differing += 1
                game_differs = True
                gap = full_value(full, game, ours) - full_value(full, game, published)
                largest = max(largest, abs(gap))
                if len(examples) < 5:
                    examples.append(
                        {
                            "seed": seed,
                            "turn": game.turns_completed + 1,
                            "dice": game.dice,
                            "rerolls": game.rerolls_remaining,
                            "server": str(ours),
                            "published": str(published),
                            "value_gap": gap,
                        }
                    )
            if isinstance(published, Category):
                game.record(published)
            else:
                game.reroll(published)
        differing_games += game_differs
    print(
        json.dumps(
            {
                "games": games,
                "states": states,
                "differing_states": differing,
                "games_with_a_difference": differing_games,
                "largest_value_gap": largest,
                "examples": examples,
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
