from itertools import chain
from random import Random

import pytest

from yacht_dice.game import Game, ScoreOption
from yacht_dice.rules import Category


def test_seeded_game_ends_after_twelve_records():
    game = Game(seed=2301)
    expected_scores = (0, 0, 6, 0, 5, 6, 23, 0, 0, 0, 0, 0)

    assert game.dice == (3, 2, 4, 2, 2)
    assert game.scorecard.scores == (None,) * 12
    for turn, category in enumerate(Category, start=1):
        assert not game.finished
        assert game.turns_completed == turn - 1
        assert game.rerolls_remaining == 2
        assert len(game.score_options()) == 13 - turn
        if turn % 3 == 0:
            game.reroll((5, 1))
            game.reroll(range(1, 6))
        elif turn % 3 == 1:
            game.reroll((3,))

        preview = game.score_options()[category]
        assert preview == ScoreOption(expected_scores[category], 0)
        assert game.scorecard.scores[category] is None
        final_dice = game.dice
        assert game.record(category) == preview
        assert game.scorecard.scores[category] == preview.points

    assert game.finished
    assert game.turns_completed == 12
    assert game.rerolls_remaining == 0
    assert game.dice == final_dice
    assert game.scorecard.scores == expected_scores
    assert game.scorecard.upper_total == 17
    assert game.scorecard.bonus == 0
    assert game.scorecard.total == 40
    assert game.score_options() == {}
    with pytest.raises(ValueError, match="finished"):
        game.reroll((1,))
    with pytest.raises(ValueError, match="finished"):
        game.record(Category.YACHT)
    assert game.scorecard.total == 40


def test_invalid_actions_preserve_state_and_the_seeded_rolls():
    game = Game(seed=2301)
    control = Game(seed=2301)
    for positions in ((), (2, 2), (1, 0), (1, 6), (True,), (2.0,)):
        with pytest.raises(ValueError, match="position"):
            game.reroll(positions)
    with pytest.raises(ValueError, match="valid score category"):
        game.record(-1)

    assert game.rerolls_remaining == 2
    assert game.dice == control.dice
    assert game.scorecard == control.scorecard
    assert game.reroll((1,)) == control.reroll((1,)) == (6, 2, 4, 2, 2)
    assert game.rerolls_remaining == 1
    assert game.reroll(range(1, 6)) == control.reroll(range(1, 6))
    assert game.rerolls_remaining == 0
    with pytest.raises(ValueError, match="No rerolls"):
        game.reroll((1,))

    assert (
        game.record(Category.YACHT)
        == control.record(Category.YACHT)
        == ScoreOption(0, 0)
    )
    assert game.scorecard.scores[Category.YACHT] == 0
    assert Category.YACHT not in game.score_options()
    with pytest.raises(ValueError, match="already filled"):
        game.record(Category.YACHT)
    assert game.dice == control.dice
    assert game.rerolls_remaining == 2
    assert game.turns_completed == 1
    assert game.reroll((2,)) == control.reroll((2,))
    assert game.scorecard == control.scorecard


def set_rolls(monkeypatch, *rolls):
    faces = chain.from_iterable(rolls)
    monkeypatch.setattr(Random, "randint", lambda self, low, high: next(faces))


@pytest.mark.parametrize(("ones", "upper_total", "bonus"), [(0, 62, 0), (1, 63, 35)])
def test_upper_bonus_boundary(monkeypatch, ones, upper_total, bonus):
    set_rolls(
        monkeypatch,
        (1,) * ones + (2,) * (5 - ones),
        (2, 2, 2, 2, 1),
        (3, 3, 3, 3, 1),
        (4, 4, 4, 4, 1),
        (5, 5, 5, 5, 1),
        (6, 1, 1, 1, 1),
        (1, 2, 3, 4, 5),
        (1, 1, 1, 1, 1),
    )
    game = Game()
    for category in list(Category)[: Category.SIXES]:
        game.record(category)

    assert game.scorecard.total == upper_total - 6
    assert game.scorecard.bonus == 0
    assert game.score_options()[Category.SIXES] == ScoreOption(6, bonus)
    assert game.record(Category.SIXES) == ScoreOption(6, bonus)
    assert game.scorecard.upper_total == upper_total
    assert game.scorecard.bonus == bonus
    assert game.scorecard.total == upper_total + bonus

    assert game.record(Category.CHOICE) == ScoreOption(15, 0)
    assert game.scorecard.total == upper_total + bonus + 15


def test_preview_refreshes_on_reroll_and_bonus_can_only_be_earned_once(monkeypatch):
    set_rolls(
        monkeypatch,
        (1, 1, 2, 2, 2),
        (2, 3, 3, 3, 3),
        (3, 3, 3, 4, 4),
        (4, 4, 4, 4, 4),
        (6, 6, 6, 6, 6),
        (1, 6),
        (5, 5, 5, 5, 5),
        (1, 1, 1, 1, 1),
    )
    game = Game()
    for category in (Category.ONES, Category.TWOS, Category.THREES, Category.FOURS):
        game.record(category)

    assert game.scorecard.total == 33
    assert game.score_options()[Category.SIXES] == ScoreOption(30, 35)
    assert game.score_options()[Category.YACHT] == ScoreOption(50, 0)
    game.reroll((1,))
    assert game.score_options()[Category.SIXES] == ScoreOption(24, 0)
    assert game.score_options()[Category.YACHT] == ScoreOption(0, 0)
    assert game.scorecard.total == 33
    assert game.scorecard.scores[Category.SIXES] is None
    assert game.scorecard.scores[Category.YACHT] is None

    game.reroll((1,))
    assert game.record(Category.SIXES) == ScoreOption(30, 35)
    assert game.scorecard.total == 98
    assert game.score_options()[Category.FIVES] == ScoreOption(25, 0)
    assert game.record(Category.FIVES) == ScoreOption(25, 0)
    assert game.scorecard.bonus == 35
    assert game.scorecard.total == 123
