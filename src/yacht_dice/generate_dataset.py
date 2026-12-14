import argparse
import gzip
import io
import json
from collections import Counter, defaultdict
from dataclasses import dataclass
from hashlib import sha256
from math import isclose
from pathlib import Path
from random import Random
from tempfile import TemporaryDirectory

from yacht_dice.agents import Hold
from yacht_dice.expectations import possible_holds, roll_outcomes
from yacht_dice.game import (
    DICE_COUNT,
    REROLLS_PER_TURN,
    UPPER_BONUS,
    UPPER_BONUS_THRESHOLD,
)
from yacht_dice.recording_dp import ALL_OPEN, FullGameDP, reachable_upper_totals
from yacht_dice.rules import Category, category_scores

DEFAULT_SEED = 2301
SPLITS = {"train": 128, "validation": 32, "test": 32}
ROLLS_PER_SCORECARD = 16
VALUE_TOLERANCE = 1e-9
UPPER_MASK = (1 << Category.CHOICE) - 1
BASE_MASK = (1 << Category.SIXES) | (1 << Category.FULL_HOUSE)
BOUNDARY_MASKS = {
    "train": BASE_MASK | (1 << Category.CHOICE),
    "validation": BASE_MASK | (1 << Category.FOUR_OF_A_KIND),
    "test": BASE_MASK | (1 << Category.YACHT),
}
LAST_MASKS = {
    "train": 1 << Category.CHOICE,
    "validation": 1 << Category.YACHT,
    "test": 1 << Category.SIXES,
}
BOUNDARY_ROLLS = {
    "train": (0, 0, 0, 0, 5, 0),
    "validation": (0, 0, 0, 5, 0, 0),
    "test": (0, 0, 0, 0, 0, 5),
}
# Reserve the empty card exclusively for train and the second sixes fixture for test.
EXTRA_CARDS = {
    "train": [(ALL_OPEN, 0)],
    "validation": [],
    "test": [(BASE_MASK, 62), (BASE_MASK, 63)],
}


@dataclass(frozen=True)
class Split:
    name: str
    cards: tuple[tuple[int, int], ...]
    rolls: tuple[Hold, ...]


def _partition(groups, pinned, rng: Random):
    pool = {name: [] for name in SPLITS}
    owners = {key: name for name, values in pinned.items() for key in values}
    for group in groups:
        items = [item for item in group if item not in owners]
        rng.shuffle(items)
        for index, item in enumerate(items):
            offset = index % 6
            name = "validation" if offset == 0 else "test" if offset == 1 else "train"
            pool[name].append(item)
    for name, items in pinned.items():
        pool[name].extend(items)
    return pool


def split_inputs(
    seed: int, train_scorecards: int = SPLITS["train"]
) -> tuple[Split, ...]:
    pinned_cards = {
        name: [
            (BOUNDARY_MASKS[name], 62),
            (BOUNDARY_MASKS[name], 63),
            (LAST_MASKS[name], 62),
            (LAST_MASKS[name], 63),
            *EXTRA_CARDS[name],
        ]
        for name in SPLITS
    }
    mask_groups = [
        [mask for mask in range(1, ALL_OPEN + 1) if mask.bit_count() == remaining]
        for remaining in range(1, len(Category) + 1)
    ]
    masks = _partition(
        mask_groups,
        {
            name: sorted({mask for mask, _ in cards})
            for name, cards in pinned_cards.items()
        },
        Random(f"{seed}:masks"),
    )
    by_pattern = defaultdict(list)
    for roll, _ in roll_outcomes(DICE_COUNT):
        by_pattern[tuple(sorted(roll))].append(roll)
    rolls = _partition(
        by_pattern.values(),
        {name: [roll] for name, roll in BOUNDARY_ROLLS.items()},
        Random(f"{seed}:rolls"),
    )

    splits = []
    for name, count in (SPLITS | {"train": train_scorecards}).items():
        rng = Random(f"{seed}:{name}:cards")
        cards = pinned_cards[name]
        if count < len(cards):
            raise ValueError(
                f"{name} requires at least {len(cards)} fixture scorecards."
            )
        excluded = {mask for mask, _ in cards}
        by_remaining = defaultdict(list)
        for mask in masks[name]:
            if mask not in excluded:
                by_remaining[mask.bit_count()].append(mask)
        for group in by_remaining.values():
            rng.shuffle(group)
        if len(cards) + sum(map(len, by_remaining.values())) < count:
            raise ValueError(f"Not enough distinct mask groups in {name}.")
        while len(cards) < count:
            for group in by_remaining.values():
                if group and len(cards) < count:
                    mask = group.pop()
                    upper = rng.choice(
                        sorted(
                            {
                                min(total, UPPER_BONUS_THRESHOLD)
                                for total in reachable_upper_totals(mask & UPPER_MASK)
                            }
                        )
                    )
                    cards.append((mask, upper))
        splits.append(Split(name, tuple(cards), tuple(sorted(rolls[name]))))
    return tuple(splits)


def _card_rolls(split: Split, seed: int, mask: int, upper: int) -> tuple[Hold, ...]:
    rng = Random(f"{seed}:{split.name}:{mask}:{upper}:rolls")
    fixture = BOUNDARY_ROLLS[split.name]
    available = [roll for roll in split.rolls if roll != fixture]
    # Use the same fixture roll on both sides of the bonus threshold.
    return (fixture, *rng.sample(available, ROLLS_PER_SCORECARD - 1))


def _check_fixture_values(oracle: FullGameDP) -> None:
    counts = BOUNDARY_ROLLS["test"]
    mask = BOUNDARY_MASKS["test"]
    records, holds = oracle.action_values(counts, mask, 62, 1)
    expected = (
        78.17070720049293,
        81.81228376491205,
        106.78707457012966,
        77.94010176209905,
    )
    actual = (*(value.total for value in records.values()), holds[(0, 0, 0, 0, 0, 4)])
    if not all(
        isclose(a, b, rel_tol=0, abs_tol=VALUE_TOLERANCE)
        for a, b in zip(actual, expected, strict=True)
    ):
        raise ValueError("Labels disagree with independently enumerated sixes fixture.")
    for upper, bonus in ((62, 35), (63, 0), (64, 0)):
        records, holds = oracle.action_values(counts, LAST_MASKS["test"], upper, 0)
        value = records[Category.SIXES]
        if holds or (value.points, value.bonus, value.future) != (30, bonus, 0.0):
            raise ValueError("Last-slot sixes or upper bonus fixture is incorrect.")


def _state_rows(oracle: FullGameDP, mask: int, upper: int, roll: Hold, rerolls: int):
    records, holds = oracle.action_values(roll, mask, upper, rerolls)
    expected_records = {category for category in Category if mask & (1 << category)}
    expected_holds = (
        {hold for hold in possible_holds(roll) if hold != roll} if rerolls else set()
    )
    if records.keys() != expected_records or holds.keys() != expected_holds:
        raise ValueError("Dataset actions differ from the legal actions.")
    scores = category_scores(roll)
    state = {
        "open_mask": mask,
        "upper_capped": upper,
        "dice_counts": roll,
        "rerolls": rerolls,
    }
    state_id = f"{mask}:{upper}:{''.join(map(str, roll))}:{rerolls}"
    best = max([value.total for value in records.values()] + list(holds.values()))
    for category, value in records.items():
        bonus = (
            UPPER_BONUS
            if (
                category < Category.CHOICE
                and upper < UPPER_BONUS_THRESHOLD <= upper + scores[category]
            )
            else 0
        )
        if (value.points, value.bonus) != (scores[category], bonus) or (
            mask.bit_count() == 1 and value.future != 0
        ):
            raise ValueError("Recording reward disagrees with the rules.")
        yield _row(
            state_id,
            state,
            {"kind": "record", "category": int(category)},
            value.points,
            value.bonus,
            value.future,
            best,
        )
    for hold, future in holds.items():
        yield _row(
            state_id, state, {"kind": "reroll", "hold_counts": hold}, 0, 0, future, best
        )


def _row(state_id, state, action, points, bonus, future, best):
    q = points + bonus + future
    return {
        "state_id": state_id,
        "state": state,
        "action": action,
        "points": points,
        "bonus": bonus,
        "future_points": future,
        "q": q,
        "regret": best - q,
        "optimal": best - q <= VALUE_TOLERANCE,
    }


def _write_split(oracle: FullGameDP, split: Split, seed: int, target: Path) -> dict:
    rows = Counter(record=0, reroll=0)
    coverage = Counter()
    states = 0
    used_rolls = set()
    scorecards = []
    with (
        target.open("wb") as raw,
        gzip.GzipFile(filename="", fileobj=raw, mode="wb", mtime=0) as compressed,
        io.TextIOWrapper(compressed, encoding="utf-8") as output,
    ):
        for mask, upper in split.cards:
            raw_totals = [
                total
                for total in reachable_upper_totals(mask & UPPER_MASK)
                if min(total, UPPER_BONUS_THRESHOLD) == upper
            ]
            if not raw_totals:
                raise ValueError("Unreachable scorecard in split.")
            scorecards.append(
                {
                    "open_mask": mask,
                    "upper_capped": upper,
                    "raw_upper_totals": raw_totals,
                }
            )
            for roll in _card_rolls(split, seed, mask, upper):
                used_rolls.add(roll)
                for rerolls in range(REROLLS_PER_TURN + 1):
                    states += 1
                    examples = list(_state_rows(oracle, mask, upper, roll, rerolls))
                    coverage["upper_62"] += upper == 62
                    coverage["upper_63_representable"] += 63 in raw_totals
                    coverage["upper_over_63_representable"] += any(
                        total > 63 for total in raw_totals
                    )
                    coverage["last_slot"] += mask.bit_count() == 1
                    coverage["multiple_positive_records"] += (
                        sum(row["points"] > 0 for row in examples) > 1
                    )
                    coverage["new_bonus_available"] += any(
                        row["bonus"] > 0 for row in examples
                    )
                    for row in examples:
                        rows[row["action"]["kind"]] += 1
                        output.write(
                            json.dumps(row, separators=(",", ":"), allow_nan=False)
                            + "\n"
                        )
    if not all(coverage.values()):
        raise ValueError(f"Required state coverage is missing in {split.name}.")
    return {
        "file": target.name,
        "sha256": sha256(target.read_bytes()).hexdigest(),
        "rows": rows.total(),
        "actions": dict(rows),
        "decision_states": states,
        "scorecard_states": len(scorecards),
        "distinct_open_masks": len({mask for mask, _ in split.cards}),
        "distinct_rolls_used": len(used_rolls),
        "coverage_by_decision_state": dict(coverage),
        "scorecards": scorecards,
        "roll_pool": split.rolls,
    }


def generate(output: Path, seed: int, train_scorecards: int = SPLITS["train"]) -> dict:
    if output.exists():
        raise FileExistsError(f"Output already exists: {output}")
    output.parent.mkdir(parents=True, exist_ok=True)
    inputs = split_inputs(seed, train_scorecards)
    oracle = FullGameDP()
    if not isclose(
        oracle.start_value(), 190.041485547673, rel_tol=0, abs_tol=VALUE_TOLERANCE
    ):
        raise ValueError("Full-game DP starting score failed its reference check.")
    _check_fixture_values(oracle)
    with TemporaryDirectory(dir=output.parent) as temp:
        staged = Path(temp) / "dataset"
        staged.mkdir()
        splits = {
            split.name: _write_split(
                oracle, split, seed, staged / f"{split.name}.jsonl.gz"
            )
            for split in inputs
        }
        manifest = {
            "schema_version": 1,
            "seed": seed,
            "rolls_per_scorecard": ROLLS_PER_SCORECARD,
            "reference": {
                "policy": "full_game_dp",
                "start_value": oracle.start_value(),
            },
            "target": "additional_final_score_from_state",
            "optimal_tolerance": VALUE_TOLERANCE,
            "categories": [category.name for category in Category],
            "splits": splits,
        }
        (staged / "manifest.json").write_text(
            json.dumps(manifest, indent=2) + "\n", encoding="utf-8"
        )
        staged.rename(output)
    return manifest


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Generate paired record and reroll labels from full-game DP."
    )
    parser.add_argument(
        "--output", type=Path, required=True, help="New output directory."
    )
    parser.add_argument("--seed", type=int, default=DEFAULT_SEED)
    parser.add_argument("--train-scorecards", type=int, default=SPLITS["train"])
    args = parser.parse_args()
    try:
        manifest = generate(args.output, args.seed, args.train_scorecards)
    except (FileExistsError, ValueError) as error:
        parser.error(str(error))
    for name, split in manifest["splits"].items():
        print(
            f"{name}: {split['scorecard_states']} scorecards, {split['decision_states']} decisions, {split['rows']} action rows"
        )


if __name__ == "__main__":
    main()
