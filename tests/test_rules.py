import pytest

from yacht_dice.rules import Category, score_roll


@pytest.mark.parametrize(
    ("dice", "category", "expected"),
    [
        ([6, 6, 6, 2, 2], Category.FULL_HOUSE, 22),
        ([6, 6, 6, 6, 6], Category.FULL_HOUSE, 30),
        ([6, 6, 6, 6, 2], Category.FULL_HOUSE, 0),
        ([6, 6, 6, 6, 6], Category.FOUR_OF_A_KIND, 24),
        ([6, 6, 6, 6, 6], Category.YACHT, 50),
        ([1, 2, 3, 4, 4], Category.SMALL_STRAIGHT, 15),
        ([2, 3, 4, 5, 5], Category.SMALL_STRAIGHT, 15),
        ([6, 3, 4, 5, 3], Category.SMALL_STRAIGHT, 15),
        ([1, 2, 3, 5, 6], Category.SMALL_STRAIGHT, 0),
        ([2, 3, 4, 5, 6], Category.SMALL_STRAIGHT, 15),
        ([1, 2, 3, 4, 5], Category.LARGE_STRAIGHT, 30),
        ([2, 3, 4, 5, 6], Category.LARGE_STRAIGHT, 30),
        ([1, 2, 3, 4, 4], Category.LARGE_STRAIGHT, 0),
        ([1, 3, 5, 1, 2], Category.CHOICE, 12),
        ([1, 3, 5, 1, 2], Category.ONES, 2),
    ],
)
def test_score_roll(dice, category, expected):
    assert score_roll(dice, category) == expected


@pytest.mark.parametrize("dice", [[1, 2, 3, 4], [1, 2, 3, 4, 7]])
def test_score_roll_requires_five_valid_dice(dice):
    with pytest.raises(ValueError, match="five dice"):
        score_roll(dice, Category.CHOICE)
