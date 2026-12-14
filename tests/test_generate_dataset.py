from itertools import combinations

import pytest

from yacht_dice.expectations import roll_outcomes
from yacht_dice.generate_dataset import (
    BASE_MASK,
    BOUNDARY_MASKS,
    BOUNDARY_ROLLS,
    LAST_MASKS,
    _state_rows,
    split_inputs,
)
from yacht_dice.recording_dp import FullGameDP
from yacht_dice.rules import Category


def test_dataset_split_keeps_scorecards_and_histograms_disjoint():
    splits = split_inputs(2301)
    assert splits == split_inputs(2301)
    assert tuple(len(split.cards) for split in splits) == (128, 32, 32)
    assert sum(len(split.rolls) for split in splits) == 252
    for first, second in combinations(splits, 2):
        assert {mask for mask, _ in first.cards}.isdisjoint(
            mask for mask, _ in second.cards
        )
        assert set(first.rolls).isdisjoint(second.rolls)
    for split in splits:
        assert (BOUNDARY_MASKS[split.name], 62) in split.cards
        assert (BOUNDARY_MASKS[split.name], 63) in split.cards
        assert (LAST_MASKS[split.name], 62) in split.cards
        assert BOUNDARY_ROLLS[split.name] in split.rolls


@pytest.mark.parametrize("count", [512, 2048])
def test_expanding_training_scorecards_keeps_existing_cases_and_both_holdouts(count):
    train, validation, test = split_inputs(2301)
    expanded, expanded_validation, expanded_test = split_inputs(2301, count)

    assert len(expanded.cards) == count
    assert expanded.cards[:128] == train.cards
    assert expanded.rolls == train.rolls
    assert (expanded_validation, expanded_test) == (validation, test)
    assert {mask for mask, _ in expanded.cards}.isdisjoint(
        mask for heldout in (validation, test) for mask, _ in heldout.cards
    )
    if count == 2048:
        train_512, _, _ = split_inputs(2301, 512)
        assert expanded.cards[:512] == train_512.cards


def test_dataset_additive_targets_and_weighted_reroll_value():
    mask = BOUNDARY_MASKS["test"]
    roll = BOUNDARY_ROLLS["test"]
    hold = (0, 0, 0, 0, 0, 4)
    oracle = FullGameDP(mask)
    rows = list(_state_rows(oracle, mask, 62, roll, 2))
    assert len(rows) == 8
    assert sum(row["optimal"] for row in rows) == 1
    assert max(rows, key=lambda row: row["q"])["action"] == {
        "kind": "record",
        "category": Category.YACHT,
    }
    candidate = next(row for row in rows if row["action"].get("hold_counts") == hold)
    successor_values = []
    for rolled, weight in roll_outcomes(1):
        next_roll = tuple(a + b for a, b in zip(hold, rolled, strict=True))
        successor = _state_rows(oracle, mask, 62, next_roll, 1)
        successor_values.append(weight * max(row["q"] for row in successor))
    assert candidate["points"] == candidate["bonus"] == 0
    assert candidate["q"] == pytest.approx(sum(successor_values) / 6)
    assert candidate["future_points"] == candidate["q"]

    rows = list(_state_rows(oracle, BASE_MASK, 62, roll, 0))
    assert len(rows) == 2
    assert (
        max(rows, key=lambda row: row["q"])["action"]["category"] == Category.FULL_HOUSE
    )
    for row in rows:
        assert row["q"] == pytest.approx(
            row["points"] + row["bonus"] + row["future_points"]
        )
