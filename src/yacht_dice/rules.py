from collections.abc import Sequence
from enum import IntEnum


class Category(IntEnum):
    ONES = 0
    TWOS = 1
    THREES = 2
    FOURS = 3
    FIVES = 4
    SIXES = 5
    CHOICE = 6
    FOUR_OF_A_KIND = 7
    FULL_HOUSE = 8
    SMALL_STRAIGHT = 9
    LARGE_STRAIGHT = 10
    YACHT = 11


def score_roll(dice: Sequence[int], category: Category) -> int:
    """Score five dice in one category."""
    if len(dice) != 5 or any(die not in range(1, 7) for die in dice):
        raise ValueError("A roll must contain five dice with faces from 1 to 6.")
    counts = tuple(dice.count(face) for face in range(1, 7))
    return category_scores(counts)[category]


def category_scores(counts: tuple[int, ...]) -> tuple[int, ...]:
    """Return all category scores for a histogram of five dice."""
    face_scores = tuple(face * count for face, count in enumerate(counts, 1))
    total = sum(face_scores)
    return (
        *face_scores,
        total,
        next((4 * face for face, count in enumerate(counts, 1) if count >= 4), 0),
        total if (2 in counts and 3 in counts) or 5 in counts else 0,
        15 if any(all(counts[start : start + 4]) for start in range(3)) else 0,
        30 if all(counts[:5]) or all(counts[1:]) else 0,
        50 if 5 in counts else 0,
    )
