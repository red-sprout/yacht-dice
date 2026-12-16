"""Build the full-score and threshold Bellman tables and evaluate their policies.

This produced the mean-dp, 250-dp and 280-dp columns of scores.csv.gz. Build the oracle first:
    mkdir -p artifacts/yacht-dp-comparison
    clang++ -O3 -std=c++20 -dynamiclib -pthread docs/analysis/yacht-dp/oracle.cpp \
      -o artifacts/yacht-dp-comparison/oracle.dylib
    uv run --no-sync python docs/analysis/yacht-dp/evaluate_dp.py
"""

import csv
import ctypes as c
import json
import os
from math import comb, isclose
from pathlib import Path
from time import perf_counter

from yacht_dice.agents import reroll_positions
from yacht_dice.evaluate_recording import TapeGame, dice_tape
from yacht_dice.expectations import dice_counts, possible_holds, roll_outcomes
from yacht_dice.recording_dp import ALL_OPEN, _upper_totals, open_categories_mask
from yacht_dice.rules import Category, category_scores

FIRST_SEED = 2_000_001
GAMES = 8192
ROOT = Path("artifacts/yacht-dp-comparison")

HISTOGRAMS = tuple(roll for n in range(6) for roll, _ in roll_outcomes(n))
INDEX = {roll: index for index, roll in enumerate(HISTOGRAMS)}
PARTIALS = 210
OBJECTIVES = {"mean-dp": None, "250-dp": 250, "280-dp": 280}


def game_tables():
    for hold in HISTOGRAMS[:PARTIALS]:
        yield [
            INDEX[tuple(count + (i == face) for i, count in enumerate(hold))]
            for face in range(6)
        ]
    for roll, weight in roll_outcomes(5):
        legal = [INDEX[hold] for hold in possible_holds(roll) if hold != roll]
        yield [weight, *category_scores(roll), len(legal), *legal]
    for mask in range(64):
        totals = _upper_totals(mask)
        yield [len(totals), *totals]


class Oracle:
    def __init__(self):
        table = ROOT / "rules.txt"
        table.write_text(
            "".join(" ".join(map(str, row)) + "\n" for row in game_tables())
        )
        self.lib = c.CDLL(str(ROOT / "oracle.dylib"))
        pointer = c.c_void_p
        ints = (c.c_int,)
        for name, types, result in (
            ("initialize", (c.c_char_p,), pointer),
            ("solve", (pointer, *ints * 2), None),
            ("start_value", (pointer, *ints * 3), c.c_double),
            ("action_values", (pointer, *ints * 5, c.POINTER(c.c_double)), None),
            ("choose_move", (pointer, *ints * 5), c.c_int),
            ("release", (pointer,), None),
        ):
            function = getattr(self.lib, name)
            function.argtypes = types
            function.restype = result
        self.pointer = self.lib.initialize(bytes(table))
        if not self.pointer:
            raise ValueError("Failed to initialize the DP game tables")

    def start(self, mask, upper, need):
        return self.lib.start_value(self.pointer, mask, upper, need)

    @staticmethod
    def inputs(game, target):
        return (
            open_categories_mask(game.scorecard),
            min(63, game.scorecard.upper_total),
            -1 if target is None else max(0, target - game.scorecard.total),
            INDEX[dice_counts(game.dice)] - PARTIALS,
            game.rerolls_remaining,
        )

    def best(self, game, target):
        return self.lib.choose_move(self.pointer, *self.inputs(game, target))

    def values(self, game, target):
        array = (c.c_double * (len(Category) + PARTIALS))()
        self.lib.action_values(self.pointer, *self.inputs(game, target), array)
        return array

    def validate(self):
        assert isclose(self.start(ALL_OPEN, 0, -1), 190.041485547673, abs_tol=1e-9)
        assert self.start(ALL_OPEN, 0, 250) >= self.start(ALL_OPEN, 0, 280) > 0
        single = 1 << Category.SIXES
        # With only Sixes open, each die independently has three tries to hit a six.
        p = 1 - (5 / 6) ** 3
        probs = [comb(5, k) * p**k * (1 - p) ** (5 - k) for k in range(6)]
        checks = []
        for upper, limits in (
            (62, (1, 35, 40, 41, 60, 65, 66)),
            (63, (1, 6, 12, 29, 30, 31)),
        ):
            gains = [6 * k + (35 if upper == 62 and k else 0) for k in range(6)]
            assert isclose(
                self.start(single, upper, -1),
                sum(a * b for a, b in zip(gains, probs, strict=True)),
                abs_tol=1e-10,
            )
            for need in limits:
                reference = sum(
                    q for gain, q in zip(gains, probs, strict=True) if gain >= need
                )
                assert isclose(
                    self.start(single, upper, need), reference, abs_tol=1e-12
                )
                checks.append({"upper": upper, "need": need, "probability": reference})
            out = (c.c_double * (len(Category) + PARTIALS))()
            for roll in ((1, 2, 3, 4, 5), (1, 1, 1, 1, 6), (6, 6, 6, 6, 6)):
                gain = 6 * roll.count(6) + (35 if upper == 62 and 6 in roll else 0)
                for need in (gain, gain + 1):
                    r = INDEX[dice_counts(roll)] - PARTIALS
                    self.lib.action_values(self.pointer, single, upper, need, r, 0, out)
                    assert out[Category.SIXES] == float(gain >= need)
                    assert sum(value != float("-inf") for value in out) == 1
        return checks


def decode(action, game):
    assert action >= 0
    if action < len(Category):
        return Category(action)
    reroll = reroll_positions(game.dice, HISTOGRAMS[action - len(Category)])
    assert reroll
    return reroll


def show(decision, game):
    if isinstance(decision, Category):
        option = game.score_options()[decision]
        return {
            "kind": "record",
            "category": decision.name,
            "points": option.points,
            "bonus": option.additional_bonus,
        }
    return {
        "kind": "reroll",
        "positions": decision,
        "held": [
            face
            for position, face in enumerate(game.dice, 1)
            if position not in decision
        ],
    }


def capture(oracle, game, seed, mean_action, examples):
    chosen = [mean_action, oracle.best(game, 250), oracle.best(game, 280)]
    if len(set(chosen)) == 1:
        return
    kinds = [action < len(Category) for action in chosen]
    labels = []
    if kinds[0] and not all(kinds):
        labels.append("record_or_reroll")
    if all(kinds):
        labels.append("record_category")
    if chosen[1] != chosen[2]:
        labels.append("250_or_280")
    if not labels:
        return
    raw = [oracle.values(game, target) for target in OBJECTIVES.values()]
    means, p250, p280 = raw
    # Select examples by genuine improvement in threshold odds at the same state.
    delta_250 = p250[chosen[1]] - p250[chosen[0]]
    delta_280 = p280[chosen[2]] - p280[chosen[0]]
    for name in labels:
        rank = (
            p280[chosen[2]] - p280[chosen[1]] + p250[chosen[1]] - p250[chosen[2]]
            if name == "250_or_280"
            else max(delta_250, delta_280)
        )
        if rank <= examples.get(name, {}).get("selection_margin", 1e-12):
            continue
        actions = []
        for action in dict.fromkeys(chosen):
            actions.append(
                {
                    **show(decode(action, game), game),
                    "chosen_by": [
                        key
                        for key, pick in zip(OBJECTIVES, chosen, strict=True)
                        if pick == action
                    ],
                    "mean_dp_final_score": game.scorecard.total + means[action],
                    "target_250_best_continuation": p250[action],
                    "target_280_best_continuation": p280[action],
                }
            )
        examples[name] = {
            "seed": seed,
            "trajectory": "mean-dp",
            "turn": game.turns_completed + 1,
            "dice": game.dice,
            "rerolls_remaining": game.rerolls_remaining,
            "current_total": game.scorecard.total,
            "upper_total": game.scorecard.upper_total,
            "open_slots": [category.name for category in game.score_options()],
            "selection_margin": rank,
            "actions": actions,
        }


def main():
    started = perf_counter()
    oracle = Oracle()
    threads = min(8, os.cpu_count() or 1)
    oracle.lib.solve(oracle.pointer, 0, threads)
    print(f"Mean table in {perf_counter() - started:.1f}s", flush=True)
    oracle.lib.solve(oracle.pointer, 1, threads)
    print(f"Both tables in {perf_counter() - started:.1f}s", flush=True)
    checks = oracle.validate()
    summary = {
        "analytic": {
            name: oracle.start(ALL_OPEN, 0, -1 if target is None else target)
            for name, target in OBJECTIVES.items()
        },
        "checks": checks,
        "solve_seconds": perf_counter() - started,
        "example_seed_count": min(256, GAMES),
    }

    examples = {}
    temporary = ROOT / "dp.csv.tmp"
    with temporary.open("w", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerow(["seed", *OBJECTIVES])
        for seed in range(FIRST_SEED, FIRST_SEED + GAMES):
            tape = dice_tape(seed)
            results = []
            for name, target in OBJECTIVES.items():
                game = TapeGame(tape)
                while not game.finished:
                    move = oracle.best(game, target)
                    if name == "mean-dp" and seed < FIRST_SEED + 256:
                        capture(oracle, game, seed, move, examples)
                    decision = decode(move, game)
                    if isinstance(decision, Category):
                        game.record(decision)
                    else:
                        game.reroll(decision)
                results.append(game.scorecard.total)
            writer.writerow([seed, *results])
            if (seed - FIRST_SEED + 1) % 2048 == 0:
                print(f"DP games per policy: {seed - FIRST_SEED + 1}", flush=True)
    temporary.replace(ROOT / "dp.csv")
    summary["examples"] = examples
    summary["total_seconds"] = perf_counter() - started
    (ROOT / "dp.json").write_text(json.dumps(summary, indent=2) + "\n")
    oracle.lib.release(oracle.pointer)
    print(json.dumps(summary["analytic"]))


if __name__ == "__main__":
    main()
