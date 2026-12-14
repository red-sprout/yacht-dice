from collections.abc import Callable
from functools import cache, partial
from math import comb
from pathlib import Path
from time import perf_counter_ns

from yacht_dice.expectations import dice_counts, expected_scores, possible_holds
from yacht_dice.game import DICE_COUNT, UPPER_BONUS, UPPER_BONUS_THRESHOLD, Game
from yacht_dice.rules import Category

AGENT_NAMES = ("heuristic", "expected", "mlx")

type Hold = tuple[int, ...]
type Decision = Category | tuple[int, ...]
type Policy = Callable[[Game], Decision]
type HoldSelector = Callable[[Hold, Category], Hold]


def _best_open_category(game: Game) -> Category:
    options = game.score_options()
    return max(
        options,
        key=lambda category: (
            options[category].points + options[category].additional_bonus
        ),
    )


def heuristic_move(game: Game) -> Decision:
    category = _best_open_category(game)
    if not game.rerolls_remaining:
        return category

    if category < Category.CHOICE:
        keep_faces = {category + 1}
    elif category in (Category.SMALL_STRAIGHT, Category.LARGE_STRAIGHT):
        return category
    elif category == Category.CHOICE:
        keep_faces = {4, 5, 6}
    else:
        keep_faces = {max(game.dice, key=lambda face: (game.dice.count(face), face))}

    reroll = tuple(i for i, face in enumerate(game.dice, 1) if face not in keep_faces)
    return reroll or category


@cache
def _bonus_probability(rerolled: int, needed: int) -> float:
    return (
        sum(
            comb(rerolled, count) * 5 ** (rerolled - count)
            for count in range(max(0, needed), rerolled + 1)
        )
        / 6**rerolled
    )


def _expected_gain(held: Hold, category: Category, upper_total: int) -> float:
    points = expected_scores(held)[category]
    if category >= Category.CHOICE or upper_total >= UPPER_BONUS_THRESHOLD:
        return points
    face = category + 1
    needed = (UPPER_BONUS_THRESHOLD - upper_total + face - 1) // face
    return points + UPPER_BONUS * _bonus_probability(
        DICE_COUNT - sum(held), needed - held[category]
    )


def expected_move(game: Game, *, last_hold: HoldSelector | None = None) -> Decision:
    if not game.rerolls_remaining:
        return _best_open_category(game)

    counts = dice_counts(game.dice)
    upper_total = game.scorecard.upper_total
    open_categories = [
        category for category in Category if game.scorecard.scores[category] is None
    ]
    category, held = max(
        (
            (category, held)
            for held in possible_holds(counts)
            for category in open_categories
        ),
        key=lambda plan: (_expected_gain(plan[1], plan[0], upper_total), sum(plan[1])),
    )
    if game.rerolls_remaining == 1 and last_hold is not None:
        held = last_hold(counts, category)

    return reroll_positions(game.dice, held) or _best_open_category(game)


def reroll_positions(dice: tuple[int, ...], held: Hold) -> tuple[int, ...]:
    # Use the first positions for repeated faces to realize the chosen counts.
    keep = list(held)
    reroll = []
    for position, face in enumerate(dice, 1):
        if keep[face - 1]:
            keep[face - 1] -= 1
        else:
            reroll.append(position)
    return tuple(reroll)


def load_policy(name: str, checkpoint: Path | None = None) -> Policy:
    if name == "heuristic":
        return heuristic_move
    if name == "expected":
        return expected_move
    if name != "mlx":
        raise ValueError(f"Unknown opponent: {name}.")
    if checkpoint is None or not checkpoint.is_file():
        raise ValueError("The MLX opponent requires an existing --checkpoint file.")

    from yacht_dice.mlx_policy import load_last_hold

    return partial(expected_move, last_hold=load_last_hold(checkpoint))


def play_agent(game: Game, policy: Policy) -> tuple[int, int]:
    """Complete a scorecard and return the decision count and elapsed decision nanoseconds."""
    decisions = elapsed = 0
    while not game.finished:
        started = perf_counter_ns()
        decision = policy(game)
        elapsed += perf_counter_ns() - started
        decisions += 1
        if isinstance(decision, Category):
            game.record(decision)
        else:
            game.reroll(decision)
    return decisions, elapsed
