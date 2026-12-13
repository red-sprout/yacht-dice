from functools import cache
from itertools import combinations_with_replacement, product
from math import factorial, prod

from yacht_dice.game import DICE_COUNT
from yacht_dice.rules import Category, category_scores

FACES = range(6)
MAX_SCORE = 50


def dice_counts(dice: tuple[int, ...]) -> tuple[int, ...]:
    return tuple(dice.count(face + 1) for face in FACES)


def possible_holds(counts: tuple[int, ...]):
    return product(*(range(count + 1) for count in counts))


@cache
def roll_outcomes(dice: int) -> tuple[tuple[tuple[int, ...], int], ...]:
    outcomes = []
    for roll in combinations_with_replacement(FACES, dice):
        counts = tuple(roll.count(face) for face in FACES)
        weight = factorial(dice) // prod(factorial(count) for count in counts)
        outcomes.append((counts, weight))
    return tuple(outcomes)


@cache
def expected_scores(held: tuple[int, ...]) -> tuple[float, ...]:
    rerolled = DICE_COUNT - sum(held)
    sums = [0] * len(Category)
    for rolled, weight in roll_outcomes(rerolled):
        final_roll = tuple(a + b for a, b in zip(held, rolled, strict=True))
        for index, score in enumerate(category_scores(final_roll)):
            sums[index] += score * weight
    return tuple(total / len(FACES) ** rerolled for total in sums)


def hold_features(
    counts: tuple[int, ...], held: tuple[int, ...], category: Category
) -> list[float]:
    return [count / DICE_COUNT for count in (*counts, *held)] + [
        float(option == category) for option in Category
    ]
