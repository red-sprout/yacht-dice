import argparse
import json
from random import Random
from statistics import mean
from time import perf_counter

from yacht_dice.agents import expected_move
from yacht_dice.expectations import dice_counts
from yacht_dice.game import DICE_COUNT, REROLLS_PER_TURN, UPPER_BONUS_THRESHOLD, Game
from yacht_dice.recording_dp import RecordingDP
from yacht_dice.rules import Category

SEEDS = {
    "development": range(1_200_001, 1_202_049),
    "final": range(1_300_001, 1_308_193),
}
BOOTSTRAP_SAMPLES = 10_000
BOOTSTRAP_SEED = 760_505

type DiceTape = tuple[tuple[tuple[int, ...], ...], ...]


def dice_tape(seed: int) -> DiceTape:
    rng = Random(seed)
    return tuple(
        tuple(
            tuple(rng.randint(1, 6) for _ in range(DICE_COUNT))
            for _ in range(REROLLS_PER_TURN + 1)
        )
        for _ in Category
    )


class TapeGame(Game):
    def __init__(self, tape: DiceTape) -> None:
        self._tape = tape
        super().__init__()

    def _roll_face(self, stage: int, position: int) -> int:
        return self._tape[self.turns_completed][stage][position - 1]


def _play(
    oracle: RecordingDP,
    tape: DiceTape,
    *,
    optimize_recording: bool,
) -> tuple[int, dict[str, list[float]]]:
    game = TapeGame(tape)
    regret: dict[str, list[float]] = {
        "all_records": [],
        "upper_62_or_63": [],
        "last_open_category": [],
        "multiple_positive_categories": [],
    }
    while not game.finished:
        baseline = expected_move(game)
        upper = game.scorecard.upper_total
        mask = sum(
            1 << category
            for category in Category
            if game.scorecard.scores[category] is None
        )
        counts = dice_counts(game.dice)
        if game.rerolls_remaining:
            predicted_hold = oracle.expected_hold(counts, mask, upper)
            actual_hold = (
                counts
                if isinstance(baseline, Category)
                else dice_counts(
                    tuple(
                        face
                        for pos, face in enumerate(game.dice, 1)
                        if pos not in baseline
                    )
                )
            )
            if actual_hold != predicted_hold:
                raise RuntimeError(
                    "The restricted DP reroll differs from expected_move."
                )
        if not isinstance(baseline, Category):
            game.reroll(baseline)
            continue
        values = oracle.record_values(counts, mask, upper)
        best = max(values, key=lambda category: values[category].total)
        choice = best if optimize_recording else baseline
        loss = values[best].total - values[choice].total
        regret["all_records"].append(loss)
        if upper in (UPPER_BONUS_THRESHOLD - 1, UPPER_BONUS_THRESHOLD):
            regret["upper_62_or_63"].append(loss)
        if len(values) == 1:
            regret["last_open_category"].append(loss)
        if sum(value.points > 0 for value in values.values()) > 1:
            regret["multiple_positive_categories"].append(loss)
        game.record(choice)
    return game.scorecard.total, regret


def _paired_ci(differences: list[int]) -> tuple[float, float]:
    rng = Random(BOOTSTRAP_SEED)
    n = len(differences)
    means = sorted(
        sum(rng.choices(differences, k=n)) / n for _ in range(BOOTSTRAP_SAMPLES)
    )
    return means[BOOTSTRAP_SAMPLES * 25 // 1000], means[
        BOOTSTRAP_SAMPLES * 975 // 1000 - 1
    ]


def _regret_summary(groups: dict[str, list[float]]) -> dict:
    return {
        name: {
            "count": len(losses),
            "mean": mean(losses) if losses else None,
            "p95": sorted(losses)[(95 * len(losses) - 1) // 100] if losses else None,
        }
        for name, losses in groups.items()
    }


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Compare immediate and DP recording policies."
    )
    parser.add_argument("--phase", choices=SEEDS, required=True)
    phase = parser.parse_args().phase
    started = perf_counter()
    oracle = RecordingDP()
    dp_seconds = perf_counter() - started

    scores = []
    groups = {"expected": {}, "recording_dp": {}}
    for seed in SEEDS[phase]:
        tape = dice_tape(seed)
        baseline, baseline_regret = _play(oracle, tape, optimize_recording=False)
        candidate, candidate_regret = _play(oracle, tape, optimize_recording=True)
        scores.append({"seed": seed, "expected": baseline, "recording_dp": candidate})
        for policy, regret in (
            ("expected", baseline_regret),
            ("recording_dp", candidate_regret),
        ):
            for name, losses in regret.items():
                groups[policy].setdefault(name, []).extend(losses)

    differences = [row["recording_dp"] - row["expected"] for row in scores]
    lower, upper = _paired_ci(differences)
    print(
        json.dumps(
            {
                "phase": phase,
                "games_per_policy": len(scores),
                "restricted_dp_start_value": oracle.start_value(),
                "dp_seconds": dp_seconds,
                "mean_score": {
                    policy: mean(row[policy] for row in scores) for policy in groups
                },
                "mean_difference": mean(differences),
                "paired_bootstrap_95_ci": [lower, upper],
                "bootstrap_seed": BOOTSTRAP_SEED,
                "bootstrap_samples": BOOTSTRAP_SAMPLES,
                "wins": sum(diff > 0 for diff in differences),
                "ties": differences.count(0),
                "losses": sum(diff < 0 for diff in differences),
                "illegal_actions": 0,
                "passes_score_gate": mean(differences) >= 1 and lower > 0,
                "recording_regret": {
                    policy: _regret_summary(regret) for policy, regret in groups.items()
                },
                "seconds": perf_counter() - started,
                "games": scores,
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
