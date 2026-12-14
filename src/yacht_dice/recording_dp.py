from dataclasses import dataclass
from functools import cache, lru_cache

from yacht_dice.agents import (
    Decision,
    Hold,
    _expected_gain,
    expected_move,
    reroll_positions,
)
from yacht_dice.expectations import FACES, dice_counts, possible_holds, roll_outcomes
from yacht_dice.game import (
    DICE_COUNT,
    REROLLS_PER_TURN,
    UPPER_BONUS,
    UPPER_BONUS_THRESHOLD,
    Game,
    Scorecard,
)
from yacht_dice.rules import Category, category_scores

ALL_OPEN = (1 << len(Category)) - 1
type Plan = tuple[float, int, int, int]


def open_categories_mask(scorecard: Scorecard) -> int:
    return sum(
        1 << category for category in Category if scorecard.scores[category] is None
    )


@cache
def reachable_upper_totals(open_upper_mask: int) -> tuple[int, ...]:
    totals = {0}
    for category in Category:
        if category < Category.CHOICE and not open_upper_mask & (1 << category):
            totals = {
                total + count * (category + 1)
                for total in totals
                for count in range(DICE_COUNT + 1)
            }
    return tuple(sorted(totals))


@cache
def _upper_totals(open_mask: int) -> tuple[int, ...]:
    return tuple(
        sorted(
            {
                min(total, UPPER_BONUS_THRESHOLD)
                for total in reachable_upper_totals(open_mask)
            }
        )
    )


@dataclass(frozen=True)
class RecordingValue:
    points: int
    bonus: int
    future: float

    @property
    def total(self) -> float:
        return self.points + self.bonus + self.future


class RecordingDP:
    """Optimize recording while the expected policy still decides when and how to reroll."""

    def __init__(self, open_mask: int = ALL_OPEN) -> None:
        histograms = tuple(
            counts
            for size in range(DICE_COUNT + 1)
            for counts, _ in roll_outcomes(size)
        )
        self._index = {counts: i for i, counts in enumerate(histograms)}
        self._rolls = roll_outcomes(DICE_COUNT)
        self._first_roll = len(histograms) - len(self._rolls)
        self._hold_sizes = tuple(map(sum, histograms))
        self._hold_order = {hold: rank for rank, hold in enumerate(sorted(histograms))}
        self._histograms = histograms
        self._extensions = tuple(
            tuple(
                self._index[
                    tuple(count + (index == face) for index, count in enumerate(hold))
                ]
                for face in FACES
            )
            for hold in histograms[: self._first_roll]
        )
        self._legal_holds = tuple(
            tuple(self._index[hold] for hold in possible_holds(counts))
            for counts, _ in self._rolls
        )
        self._reroll_holds = tuple(legal[:-1] for legal in self._legal_holds)
        self._scores = tuple(
            zip(*(category_scores(counts) for counts, _ in self._rolls))
        )
        self._plans: dict[tuple[Category, int], tuple[Plan, ...]] = {}
        self._turn_values: dict[int, dict[int, float]] = {
            0: dict.fromkeys(range(UPPER_BONUS_THRESHOLD + 1), 0.0)
        }
        weights = tuple(weight for _, weight in self._rolls)
        for mask in range(1, open_mask + 1):
            if mask & ~open_mask:
                continue
            categories = tuple(
                category for category in Category if mask & (1 << category)
            )
            self._turn_values[mask] = {}
            for upper in _upper_totals(mask & ((1 << Category.CHOICE) - 1)):
                self._turn_values[mask][upper] = self._turn(
                    mask, upper, categories, weights
                )

    def _category_plans(self, category: Category, upper: int) -> tuple[Plan, ...]:
        # The upper bonus depends only on how many matching faces are still needed.
        needed = 0
        if category < Category.CHOICE and upper < UPPER_BONUS_THRESHOLD:
            face = category + 1
            needed = (UPPER_BONUS_THRESHOLD - upper + face - 1) // face
        if needed > DICE_COUNT:
            needed = 0

        key = (category, needed)
        if key not in self._plans:
            representative_upper = UPPER_BONUS_THRESHOLD - needed * (category + 1)
            plans = tuple(
                (
                    _expected_gain(hold, category, representative_upper),
                    size,
                    -self._hold_order[hold],
                    idx,
                )
                for idx, (hold, size) in enumerate(
                    zip(self._histograms, self._hold_sizes, strict=True)
                )
            )
            self._plans[key] = tuple(
                max(plans[idx] for idx in legal) for legal in self._legal_holds
            )
        return self._plans[key]

    def _recording_value(
        self, mask: int, upper: int, category: Category, points: int
    ) -> RecordingValue:
        next_upper = (
            min(upper + points, UPPER_BONUS_THRESHOLD)
            if category < Category.CHOICE
            else upper
        )
        bonus = UPPER_BONUS if upper < next_upper == UPPER_BONUS_THRESHOLD else 0
        return RecordingValue(
            points, bonus, self._turn_values[mask ^ (1 << category)][next_upper]
        )

    def _turn(
        self,
        mask: int,
        upper: int,
        categories: tuple[Category, ...],
        weights: tuple[int, ...],
    ) -> float:
        record = self._best_record_values(mask, upper, categories)

        # Comparing best plans across categories preserves both tie-breaks in expected_move:
        # more dice kept first, then the earliest hold in histogram order.
        holds = tuple(
            max(plans)[3]
            for plans in zip(
                *(self._category_plans(category, upper) for category in categories),
                strict=True,
            )
        )
        values = record
        for _ in range(REROLLS_PER_TURN):
            outcomes = self._hold_expectations(values)
            values = [
                outcomes[hold] if hold < self._first_roll else record[idx]
                for idx, hold in enumerate(holds)
            ]
        return self._first_roll_value(values, weights)

    def _best_record_values(
        self, mask: int, upper: int, categories: tuple[Category, ...]
    ) -> list[float]:
        scores = []
        for category in categories:
            points_by_roll = self._scores[category]
            values = {
                points: self._recording_value(mask, upper, category, points).total
                for points in set(points_by_roll)
            }
            scores.append(tuple(map(values.__getitem__, points_by_roll)))
        return list(map(max, zip(*scores, strict=True)))

    def _hold_expectations(self, values: list[float]) -> list[float]:
        outcomes = [0.0] * self._first_roll + values
        for idx in range(self._first_roll - 1, -1, -1):
            a, b, c, d, e, f = self._extensions[idx]
            outcomes[idx] = (
                outcomes[a]
                + outcomes[b]
                + outcomes[c]
                + outcomes[d]
                + outcomes[e]
                + outcomes[f]
            ) / len(FACES)
        return outcomes

    @staticmethod
    def _first_roll_value(values: list[float], weights: tuple[int, ...]) -> float:
        return (
            sum(value * weight for value, weight in zip(values, weights, strict=True))
            / len(FACES) ** DICE_COUNT
        )

    def start_value(self, mask: int = ALL_OPEN, upper: int = 0) -> float:
        return self._turn_values[mask][min(upper, UPPER_BONUS_THRESHOLD)]

    def expected_hold(self, counts: Hold, mask: int, upper: int) -> Hold:
        """Return the baseline hold when a reroll remains, including keep-all."""
        roll = self._index[counts] - self._first_roll
        return self._histograms[
            max(
                self._category_plans(category, upper)[roll]
                for category in Category
                if mask & (1 << category)
            )[3]
        ]

    def record_values(
        self, counts: Hold, mask: int, upper: int
    ) -> dict[Category, RecordingValue]:
        roll = self._index[counts] - self._first_roll
        upper = min(upper, UPPER_BONUS_THRESHOLD)
        return {
            category: self._recording_value(
                mask, upper, category, self._scores[category][roll]
            )
            for category in Category
            if mask & (1 << category)
        }

    def recording_move(self, game: Game) -> Decision:
        decision = expected_move(game)
        if not isinstance(decision, Category):
            return decision
        values = self.record_values(
            dice_counts(game.dice),
            open_categories_mask(game.scorecard),
            game.scorecard.upper_total,
        )
        return max(values, key=lambda category: values[category].total)


class FullGameDP(RecordingDP):
    """Compare every legal recording and reroll using the same scorecard recurrence."""

    def _turn(
        self,
        mask: int,
        upper: int,
        categories: tuple[Category, ...],
        weights: tuple[int, ...],
    ) -> float:
        record = self._best_record_values(mask, upper, categories)
        values = record
        for _ in range(REROLLS_PER_TURN):
            values = self._best_decision_values(record, self._hold_expectations(values))
        return self._first_roll_value(values, weights)

    def _best_decision_values(
        self, record: list[float], outcomes: list[float]
    ) -> list[float]:
        return [
            max(record_value, max(map(outcomes.__getitem__, holds)))
            for record_value, holds in zip(record, self._reroll_holds, strict=True)
        ]

    @lru_cache(maxsize=4096)
    def _decision_outcomes(self, mask: int, upper: int) -> tuple[list[float], ...]:
        categories = tuple(category for category in Category if mask & (1 << category))
        record = self._best_record_values(mask, upper, categories)
        stages = []
        values = record
        for _ in range(REROLLS_PER_TURN):
            outcomes = self._hold_expectations(values)
            stages.append(outcomes)
            values = self._best_decision_values(record, outcomes)
        return tuple(stages)

    def action_values(
        self, counts: Hold, mask: int, upper: int, rerolls: int
    ) -> tuple[dict[Category, RecordingValue], dict[Hold, float]]:
        """Return every legal record and proper hold with full-game remaining-score values."""
        upper = min(upper, UPPER_BONUS_THRESHOLD)
        records = self.record_values(counts, mask, upper)
        if rerolls == 0:
            return records, {}
        if not 0 < rerolls <= REROLLS_PER_TURN:
            raise ValueError("Rerolls must be in the turn's legal range.")
        outcomes = self._decision_outcomes(mask, upper)[rerolls - 1]
        legal = self._reroll_holds[self._index[counts] - self._first_roll]
        return records, {self._histograms[hold]: outcomes[hold] for hold in legal}

    def move(self, game: Game) -> Decision:
        counts = dice_counts(game.dice)
        mask = open_categories_mask(game.scorecard)
        upper = min(game.scorecard.upper_total, UPPER_BONUS_THRESHOLD)
        records = self.record_values(counts, mask, upper)
        category = max(records, key=lambda choice: records[choice].total)
        if not game.rerolls_remaining:
            return category
        outcomes = self._decision_outcomes(mask, upper)[game.rerolls_remaining - 1]
        legal = self._reroll_holds[self._index[counts] - self._first_roll]
        best = max(legal, key=outcomes.__getitem__)
        if outcomes[best] > records[category].total + 1e-12:
            return reroll_positions(game.dice, self._histograms[best])
        return category

    def choice_loss(self, game: Game, decision: Decision) -> float:
        counts = dice_counts(game.dice)
        mask = open_categories_mask(game.scorecard)
        upper = min(game.scorecard.upper_total, UPPER_BONUS_THRESHOLD)
        records = self.record_values(counts, mask, upper)
        best = max(value.total for value in records.values())
        if not game.rerolls_remaining:
            return best - records[decision].total
        outcomes = self._decision_outcomes(mask, upper)[game.rerolls_remaining - 1]
        legal = self._reroll_holds[self._index[counts] - self._first_roll]
        best = max(best, max(map(outcomes.__getitem__, legal)))
        if isinstance(decision, Category):
            return best - records[decision].total
        kept = dice_counts(
            tuple(face for pos, face in enumerate(game.dice, 1) if pos not in decision)
        )
        return best - outcomes[self._index[kept]]
