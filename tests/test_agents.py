import json
import subprocess
import sys

import pytest

from yacht_dice.agents import expected_move, load_policy, play_agent
from yacht_dice.expectations import dice_counts, expected_scores, roll_outcomes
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


def test_model_only_replaces_the_hold_for_the_baseline_target_on_the_last_reroll():
    game = Game(seed=86)
    calls = []

    def select(counts, category):
        calls.append((counts, category))
        return (0,) * 6

    first = expected_move(game)
    assert expected_move(game, last_hold=select) == first
    assert calls == []
    game.reroll(first)
    assert expected_move(game, last_hold=select) == (1, 2, 3, 4, 5)
    assert calls == [(dice_counts(game.dice), Category.CHOICE)]
    game.reroll((1, 2, 3, 4, 5))
    assert expected_move(game, last_hold=select) == expected_move(game)
    assert len(calls) == 1


def test_evaluation_reports_matched_scores_and_timings_without_mlx():
    result = subprocess.run(
        [sys.executable, "-m", "yacht_dice.evaluate", "--games", "8"],
        check=True,
        capture_output=True,
        text=True,
        timeout=20,
    )
    report = json.loads(result.stdout)
    assert (report["first_seed"], report["last_seed"]) == (700001, 700008)
    assert report["games_per_policy"] == 8
    assert report["checkpoint_sha256"] == {}
    assert report["policies"]["heuristic"]["mean_score"] == 125
    assert report["policies"]["expected"]["mean_score"] == 144.375
    assert report["policies"]["expected"]["mean_decision_ms"] > 0
    match = report["matchups"][0]
    assert (match["left_wins"], match["right_wins"], match["ties"]) == (2, 6, 0)
    assert match["right_win_rate"] == 0.75
