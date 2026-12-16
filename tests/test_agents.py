import pytest

from yacht_dice.agents import load_policy, play_agent
from yacht_dice.expectations import expected_scores, roll_outcomes
from yacht_dice.game import Game
from yacht_dice.rules import Category


@pytest.mark.parametrize("name", ["heuristic", "expected"])
def test_baseline_completes_a_seeded_game(name):
    first = Game(seed=700001)
    second = Game(seed=700001)
    policy = load_policy(name)
    decisions, _ = play_agent(first, policy)
    play_agent(second, policy)

    assert 12 <= decisions <= 36
    assert first.turns_completed == 12
    assert first.finished
    assert first.scorecard == second.scorecard


def test_exact_expectations_include_weighted_and_deterministic_outcomes():
    for dice in range(6):
        assert sum(weight for _, weight in roll_outcomes(dice)) == 6**dice
    assert expected_scores((0, 0, 0, 0, 0, 0))[Category.CHOICE] == 17.5
    assert expected_scores((0, 0, 0, 0, 0, 4))[Category.YACHT] == pytest.approx(50 / 6)
    assert expected_scores((0, 0, 0, 0, 0, 5))[Category.FULL_HOUSE] == 30
