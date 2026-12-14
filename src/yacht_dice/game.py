from collections.abc import Iterable
from dataclasses import dataclass
from random import Random

from yacht_dice.rules import Category, score_roll

DICE_COUNT = 5
REROLLS_PER_TURN = 2
UPPER_BONUS_THRESHOLD = 63
UPPER_BONUS = 35


def _upper_bonus(upper_total: int) -> int:
    return UPPER_BONUS if upper_total >= UPPER_BONUS_THRESHOLD else 0


@dataclass(frozen=True)
class Scorecard:
    """Scores indexed by Category, with None for each open slot."""

    scores: tuple[int | None, ...] = (None,) * len(Category)

    @property
    def upper_total(self) -> int:
        return sum(
            score for score in self.scores[: Category.CHOICE] if score is not None
        )

    @property
    def bonus(self) -> int:
        return _upper_bonus(self.upper_total)

    @property
    def total(self) -> int:
        return sum(score for score in self.scores if score is not None) + self.bonus


@dataclass(frozen=True)
class ScoreOption:
    points: int
    additional_bonus: int


class Game:
    """A solo score challenge that starts with the first roll."""

    def __init__(self, *, seed: int | None = None) -> None:
        self._random = Random(seed)
        self._scorecard = Scorecard()
        self._start_turn()

    @property
    def scorecard(self) -> Scorecard:
        return self._scorecard

    @property
    def dice(self) -> tuple[int, ...]:
        return self._dice

    @property
    def rerolls_remaining(self) -> int:
        return self._rerolls_remaining

    @property
    def turns_completed(self) -> int:
        return len(Category) - self._scorecard.scores.count(None)

    @property
    def finished(self) -> bool:
        return self.turns_completed == len(Category)

    def reroll(self, positions: Iterable[int]) -> tuple[int, ...]:
        """Roll selected one-based positions and keep all other dice."""
        if self.finished:
            raise ValueError("The game is finished.")
        if self._rerolls_remaining == 0:
            raise ValueError("No rerolls remain this turn.")

        positions = tuple(positions)
        if not positions or any(
            type(position) is not int or not 1 <= position <= DICE_COUNT
            for position in positions
        ):
            raise ValueError("Select at least one die position from 1 to 5.")
        selected = set(positions)
        if len(selected) != len(positions):
            raise ValueError("Select each die position only once.")

        stage = REROLLS_PER_TURN - self._rerolls_remaining + 1
        self._dice = tuple(
            self._roll_face(stage, position) if position in selected else face
            for position, face in enumerate(self._dice, start=1)
        )
        self._rerolls_remaining -= 1
        return self._dice

    def score_options(self) -> dict[Category, ScoreOption]:
        """Preview the points and newly earned bonus for each open slot."""
        return {
            category: self._score_option(category)
            for category in Category
            if self._scorecard.scores[category] is None
        }

    def record(self, category: Category) -> ScoreOption:
        """Fill one open slot and roll the next turn unless the game is over."""
        if self.finished:
            raise ValueError("The game is finished.")
        if not isinstance(category, Category):
            raise ValueError("Select a valid score category.")
        scores = self._scorecard.scores
        if scores[category] is not None:
            raise ValueError("That score category is already filled.")

        option = self._score_option(category)
        self._scorecard = Scorecard(
            (*scores[:category], option.points, *scores[category + 1 :])
        )
        if self.finished:
            self._rerolls_remaining = 0
        else:
            self._start_turn()
        return option

    def _start_turn(self) -> None:
        self._dice = tuple(
            self._roll_face(0, position) for position in range(1, DICE_COUNT + 1)
        )
        self._rerolls_remaining = REROLLS_PER_TURN

    def _roll_face(self, stage: int, position: int) -> int:
        return self._random.randint(1, 6)

    def _score_option(self, category: Category) -> ScoreOption:
        points = score_roll(self._dice, category)
        upper_total = self._scorecard.upper_total
        if category < Category.CHOICE:
            upper_total += points
        return ScoreOption(points, _upper_bonus(upper_total) - self._scorecard.bonus)
