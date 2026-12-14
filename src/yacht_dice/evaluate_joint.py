import argparse
import json
from math import isclose
from time import perf_counter

from yacht_dice.agents import play_agent
from yacht_dice.evaluate_recording import (
    TapeGame,
    _paired_ci,
    _regret_summary,
    dice_tape,
    paired_summary,
)
from yacht_dice.game import UPPER_BONUS_THRESHOLD
from yacht_dice.recording_dp import FullGameDP, RecordingDP
from yacht_dice.rules import Category

SEEDS = {
    "development": range(1_210_001, 1_212_049),
    "final": range(1_400_001, 1_408_193),
}
EXACT_START_SCORE = 190.041485547673


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Compare constrained and full-game DP."
    )
    parser.add_argument("--phase", choices=SEEDS, required=True)
    phase = parser.parse_args().phase
    started = perf_counter()
    recording = RecordingDP()
    full = FullGameDP()
    dp_seconds = perf_counter() - started
    if not isclose(full.start_value(), EXACT_START_SCORE, rel_tol=0, abs_tol=1e-9):
        raise RuntimeError(
            "Full-game DP did not reproduce the verified starting value."
        )

    losses: dict[str, list[float]] = {
        "all_decisions": [],
        "early_recording": [],
        "upper_62_or_63": [],
        "last_open_category": [],
    }
    scores = []
    for seed in SEEDS[phase]:
        tape = dice_tape(seed)
        baseline, candidate = TapeGame(tape), TapeGame(tape)
        while not baseline.finished:
            decision = recording.recording_move(baseline)
            loss = full.choice_loss(baseline, decision)
            losses["all_decisions"].append(loss)
            if baseline.scorecard.upper_total in (
                UPPER_BONUS_THRESHOLD - 1,
                UPPER_BONUS_THRESHOLD,
            ):
                losses["upper_62_or_63"].append(loss)
            if baseline.turns_completed == len(Category) - 1:
                losses["last_open_category"].append(loss)
            if isinstance(decision, Category):
                if baseline.rerolls_remaining:
                    losses["early_recording"].append(loss)
                baseline.record(decision)
            else:
                baseline.reroll(decision)
        play_agent(candidate, full.move)
        scores.append(
            {
                "seed": seed,
                "recording_dp": baseline.scorecard.total,
                "full_dp": candidate.scorecard.total,
            }
        )
    low, high = _paired_ci([row["full_dp"] for row in scores])
    print(
        json.dumps(
            {
                "phase": phase,
                **paired_summary(scores, "recording_dp", "full_dp"),
                "restricted_dp_start_value": recording.start_value(),
                "full_dp_start_value": full.start_value(),
                "full_dp_mean_bootstrap_95_ci": [low, high],
                "starting_value_inside_full_dp_mean_ci": low
                <= full.start_value()
                <= high,
                "recording_dp_regret_against_full_dp": _regret_summary(losses),
                "dp_seconds": dp_seconds,
                "seconds": perf_counter() - started,
                "games": scores,
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
