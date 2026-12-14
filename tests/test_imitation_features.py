import pytest

from yacht_dice.agents import reroll_positions
from yacht_dice.expectations import dice_counts
from yacht_dice.game import Game, Scorecard
from yacht_dice.generate_dataset import BOUNDARY_MASKS, BOUNDARY_ROLLS, _state_rows
from yacht_dice.imitation_features import (
    FEATURE_COUNT,
    decision_features,
    record_features,
    reroll_features,
    state_features,
)
from yacht_dice.recording_dp import FullGameDP
from yacht_dice.rules import Category


@pytest.mark.parametrize("rerolls", [0, 1, 2])
def test_imitation_features_match_dataset_for_all_legal_actions(rerolls):
    mask, roll = BOUNDARY_MASKS["test"], BOUNDARY_ROLLS["test"]
    game = Game(seed=0)
    game._scorecard = Scorecard((0, 2, 15, 20, 25, None, 5, 0, None, 0, 0, None))
    game._dice = (6,) * 5
    game._rerolls_remaining = rerolls
    assert dice_counts(game.dice) == roll

    oracle = FullGameDP(mask)
    rows = list(_state_rows(oracle, mask, 62, roll, rerolls))
    moves, features = decision_features(game)
    assert len(rows) == len(moves)
    base = state_features(roll, mask, 62, rerolls)
    expected_moves, expected_features = [], []
    for row in rows:
        action = row["action"]
        if action["kind"] == "record":
            category = Category(action["category"])
            expected_moves.append(category)
            expected_features.append(
                base + record_features(category, row["points"], row["bonus"])
            )
        else:
            hold = action["hold_counts"]
            expected_moves.append(reroll_positions(game.dice, hold))
            expected_features.append(base + reroll_features(hold))
    assert moves == expected_moves
    assert features == expected_features
    assert all(len(x) == FEATURE_COUNT for x in features)
