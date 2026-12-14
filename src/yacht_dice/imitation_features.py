from yacht_dice.agents import Decision, Hold, reroll_positions
from yacht_dice.expectations import FACES, MAX_SCORE, dice_counts, possible_holds
from yacht_dice.game import (
    DICE_COUNT,
    REROLLS_PER_TURN,
    UPPER_BONUS,
    UPPER_BONUS_THRESHOLD,
    Game,
)
from yacht_dice.recording_dp import open_categories_mask
from yacht_dice.rules import Category

FEATURE_COUNT = 2 * len(FACES) + 2 * len(Category) + 4


def state_features(
    counts: Hold, open_mask: int, upper: int, rerolls: int
) -> list[float]:
    return [
        *(count / DICE_COUNT for count in counts),
        *(float(bool(open_mask & (1 << category))) for category in Category),
        min(upper, UPPER_BONUS_THRESHOLD) / UPPER_BONUS_THRESHOLD,
        rerolls / REROLLS_PER_TURN,
    ]


def record_features(category: Category, points: int, bonus: int) -> list[float]:
    return [
        *(float(option == category) for option in Category),
        *([0.0] * len(FACES)),
        points / MAX_SCORE,
        bonus / UPPER_BONUS,
    ]


def reroll_features(hold: Hold) -> list[float]:
    return [
        *([0.0] * len(Category)),
        *(count / DICE_COUNT for count in hold),
        0.0,
        0.0,
    ]


def decision_features(game: Game) -> tuple[list[Decision], list[list[float]]]:
    counts = dice_counts(game.dice)
    base = state_features(
        counts,
        open_categories_mask(game.scorecard),
        game.scorecard.upper_total,
        game.rerolls_remaining,
    )
    options = game.score_options()
    moves: list[Decision] = list(options)
    features = [
        base + record_features(category, option.points, option.additional_bonus)
        for category, option in options.items()
    ]
    if game.rerolls_remaining:
        for hold in possible_holds(counts):
            if hold != counts:
                moves.append(reroll_positions(game.dice, hold))
                features.append(base + reroll_features(hold))
    return moves, features
