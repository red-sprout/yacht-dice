"""Export reference moves and totals of the rule-based player for the Kotlin port tests.

Run from the repository root with the base environment:
    uv run python server/scripts/export_rule_based_fixture.py

The rule-based player is yacht_dice.agents.heuristic_move. It plays the same dice tapes as the
common-seed evaluation (seeds 2000001 to 2008192). The fixture holds every decision of the first
32 games and the totals of all 8,192 games.
"""

import gzip
import json
from pathlib import Path

from yacht_dice.agents import heuristic_move
from yacht_dice.evaluate_recording import TapeGame, dice_tape
from yacht_dice.rules import Category

TARGET = Path("server/src/test/resources/rule-based/heuristic-fixture.json.gz")
GAME_SEEDS = range(2_000_001, 2_000_033)
ALL_SEEDS = range(2_000_001, 2_008_193)


def play(seed: int, states: list[dict] | None = None) -> int:
    game = TapeGame(dice_tape(seed))
    while not game.finished:
        move = heuristic_move(game)
        if states is not None:
            states.append(
                {
                    "seed": seed,
                    "dice": list(game.dice),
                    "card": list(game.scorecard.scores),
                    "rerolls": game.rerolls_remaining,
                    "move": move.name if isinstance(move, Category) else list(move),
                }
            )
        if isinstance(move, Category):
            game.record(move)
        else:
            game.reroll(move)
    return game.scorecard.total


def main() -> None:
    states: list[dict] = []
    totals = [{"seed": seed, "total": play(seed, states)} for seed in GAME_SEEDS]
    all_totals = [play(seed) for seed in ALL_SEEDS]
    fixture = {
        "source": "yacht_dice.agents.heuristic_move on evaluate_recording.TapeGame",
        "states": states,
        "totals": totals,
        "evaluation_first_seed": ALL_SEEDS.start,
        "evaluation_totals": all_totals,
    }
    TARGET.parent.mkdir(parents=True, exist_ok=True)
    with gzip.open(TARGET, "wt") as stream:
        json.dump(fixture, stream, separators=(",", ":"))
    mean = sum(all_totals) / len(all_totals)
    print(f"{len(states)} states, {len(all_totals)} games, mean {mean:.4f} -> {TARGET}")


if __name__ == "__main__":
    main()
