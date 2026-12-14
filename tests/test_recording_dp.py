from functools import cache

import pytest

from yacht_dice.agents import expected_move
from yacht_dice.evaluate_recording import TapeGame, dice_tape
from yacht_dice.expectations import roll_outcomes
from yacht_dice.game import Game, Scorecard
from yacht_dice.recording_dp import FullGameDP, RecordingDP
from yacht_dice.rules import Category, category_scores


def test_recording_dp_matches_direct_chance_enumeration():
    sixes, full_house, yacht = Category.SIXES, Category.FULL_HOUSE, Category.YACHT
    mask = (1 << sixes) | (1 << full_house) | (1 << yacht)
    oracle = RecordingDP(mask)
    reference_game = Game(seed=0)

    @cache
    def direct_value(mask, upper, counts, rerolls):
        # Distribute the upper sum across filled categories exactly as a real scorecard would.
        for scores in ((0, 2, 15, 20, 25), (0, 6, 12, 20, 25)):
            if sum(scores) == upper:
                break
        scores = tuple(
            None
            if mask & (1 << category)
            else scores[category]
            if category < sixes
            else (30 if category == sixes else 0)
            for category in Category
        )
        reference_game._scorecard = Scorecard(scores)
        reference_game._dice = tuple(
            face for face, count in enumerate(counts, 1) for _ in range(count)
        )
        reference_game._rerolls_remaining = rerolls
        dice = reference_game.dice
        decision = expected_move(reference_game)
        if isinstance(decision, Category):
            values = []
            for category in Category:
                if not mask & (1 << category):
                    continue
                points = category_scores(counts)[category]
                next_upper = min(63, upper + points) if category == sixes else upper
                bonus = 35 if upper < next_upper == 63 else 0
                values.append(
                    points + bonus + direct_start(mask ^ (1 << category), next_upper)
                )
            return max(values)

        kept = tuple(dice[pos - 1] for pos in range(1, 6) if pos not in decision)
        assert oracle.expected_hold(counts, mask, upper) == tuple(
            kept.count(face) for face in range(1, 7)
        )
        return sum(
            weight
            * direct_value(
                mask,
                upper,
                tuple(kept.count(face) + count for face, count in enumerate(rolled, 1)),
                rerolls - 1,
            )
            for rolled, weight in roll_outcomes(len(decision))
        ) / 6 ** len(decision)

    @cache
    def direct_start(mask, upper):
        if not mask:
            return 0.0
        return (
            sum(
                weight * direct_value(mask, upper, counts, 2)
                for counts, weight in roll_outcomes(5)
            )
            / 6**5
        )

    # A 62-point card can only stay at 62 or earn the bonus when sixes is recorded.
    for upper in (62, 63):
        assert oracle.start_value(mask, upper) == pytest.approx(
            direct_start(mask, upper)
        )
        all_sixes = (0, 0, 0, 0, 0, 5)
        values = oracle.record_values(all_sixes, mask, upper)
        assert max(values, key=lambda c: values[c].total) == yacht
        values = oracle.record_values(all_sixes, mask ^ (1 << yacht), upper)
        assert max(values, key=lambda c: values[c].total) == full_house
        values = oracle.record_values(all_sixes, 1 << sixes, upper)
        assert set(values) == {sixes}
        assert values[sixes].points == 30
        assert values[sixes].bonus == (35 if upper == 62 else 0)
        assert values[sixes].future == 0


def test_dice_tape_pairs_by_turn_stage_and_position():
    tape = dice_tape(1_200_001)
    first, second = TapeGame(tape), TapeGame(tape)
    assert first.dice == second.dice == tape[0][0]
    assert first.reroll((1, 3))[2] == second.reroll((3, 5))[2] == tape[0][1][2]
    assert first.reroll((2,))[1] == tape[0][2][1]
    first.record(Category.ONES)
    second.record(Category.TWOS)
    assert first.dice == second.dice == tape[1][0]


def test_full_dp_compares_early_recording_with_rerolling():
    yacht = Category.YACHT
    game = Game(seed=0)
    game._scorecard = Scorecard((1, 0, 0, 0, 0, 0, 5, 0, 0, 0, 0, None))
    oracle = FullGameDP(1 << yacht)

    game._dice = (6, 6, 6, 6, 1)
    assert oracle.move(game) == (5,)
    assert oracle.choice_loss(game, yacht) > 0

    game._dice = (6,) * 5
    assert oracle.move(game) == yacht
    assert oracle.choice_loss(game, yacht) == 0
    assert oracle.choice_loss(game, (5,)) > 0
