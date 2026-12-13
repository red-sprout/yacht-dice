import subprocess
import sys

import pytest

from yacht_dice.agents import heuristic_move
from yacht_dice.game import Game
from yacht_dice.rules import Category


def play(*commands):
    return subprocess.run(
        [sys.executable, "-m", "yacht_dice", "--seed", "86"],
        input="\n".join(commands) + "\n",
        capture_output=True,
        text=True,
        timeout=10,
        check=True,
    ).stdout


def test_seeded_terminal_game_shows_the_bonus_and_finishes_all_twelve_turns():
    opening = ("", "r 2 3 4", "r 3 4")
    remaining = (
        "1",
        "r 1 2 3 4 5",
        "r 1 2 3 4 5",
        "2",
        "r 1 3 4 5",
        "r 1 4 5",
        "3",
        "r 3 4 5",
        "r 3 4",
        "4",
        "r 2 3 4 5",
        "r 2 3 5",
        "5",
        "r 1 2 4",
        "r 1 4",
        "6",
        "7",
        "8",
        "9",
        "10",
        "11",
        "12",
    )
    clean = play(*opening, *remaining)
    invalid = play(
        opening[0],
        "13",
        "r",
        "r x",
        "r 2 2",
        "r 6",
        *opening[1:],
        "r 1",
        remaining[0],
        "1",
        *remaining[1:],
    )

    assert clean.startswith("Yacht Dice\nSolo score challenge | 12 turns\n")
    assert "Press Enter to start" in clean
    assert [
        int(line.split()[1]) for line in clean.splitlines() if line.startswith("Turn ")
    ] == [turn for turn in range(1, 13) for _ in range(3 if turn <= 6 else 1)]
    assert "Rerolls left 2\n" in clean
    assert "Rerolls left 0\n" in clean
    assert "Open | Score 0 | Extra bonus +0" in clean
    assert "Sixes | Open | Score 18 | Extra bonus +35" in clean
    assert "Upper section 45 | Bonus 0\nCurrent total 45" in clean
    assert "Upper section 63 | Bonus 35\nCurrent total 98" in clean

    final_scorecard = clean.split("\nFinal scorecard\n", 1)[1]
    assert [
        int(line.rsplit(maxsplit=1)[-1])
        for line in final_scorecard.splitlines()
        if "| Recorded " in line
    ] == [3, 6, 9, 12, 15, 18, 11, 0, 0, 15, 0, 0]
    assert final_scorecard.endswith("Upper section 63 | Bonus 35\nFinal score 124\n")

    errors = [line for line in invalid.splitlines() if "Error:" in line]
    assert [line.split("Error: ")[1] for line in errors] == [
        "Enter a scorecard number from 1 to 12.",
        "Select at least one die position from 1 to 5.",
        "Use position numbers after r, as in r 1 3.",
        "Select each die position only once.",
        "Select at least one die position from 1 to 5.",
        "No rerolls remain this turn.",
        "That score category is already filled.",
    ]
    assert [
        line for line in invalid.splitlines() if line not in errors
    ] == clean.splitlines()


@pytest.mark.parametrize("opponent", ["heuristic", "expected"])
def test_terminal_opponents_work_without_a_checkpoint(opponent):
    result = subprocess.run(
        [sys.executable, "-m", "yacht_dice", "--seed", "86", "--opponent", opponent],
        input="\n" + "\n".join(map(str, range(1, 13))) + "\n",
        check=True,
        capture_output=True,
        text=True,
        timeout=20,
    )
    assert f"Score challenge vs {opponent} | 12 turns" in result.stdout
    assert "Final score " in result.stdout
    assert "Opponent score " in result.stdout
    assert result.stdout.splitlines()[-1] == "Opponent wins"


def test_mlx_opponent_rejects_a_missing_checkpoint_before_starting(tmp_path):
    result = subprocess.run(
        [
            sys.executable,
            "-m",
            "yacht_dice",
            "--opponent",
            "mlx",
            "--checkpoint",
            str(tmp_path / "missing.safetensors"),
        ],
        input="",
        capture_output=True,
        text=True,
        timeout=20,
    )
    assert result.returncode == 2
    assert "existing --checkpoint" in result.stderr
    assert "Press Enter to start" not in result.stdout


def test_equal_scores_are_a_draw_in_the_terminal():
    seed = 86
    game = Game(seed=seed)
    commands = [""]
    while not game.finished:
        decision = heuristic_move(game)
        if isinstance(decision, Category):
            commands.append(str(decision + 1))
            game.record(decision)
        else:
            commands.append("r " + " ".join(map(str, decision)))
            game.reroll(decision)

    result = subprocess.run(
        [
            sys.executable,
            "-m",
            "yacht_dice",
            "--seed",
            str(seed),
            "--opponent",
            "heuristic",
        ],
        input="\n".join(commands) + "\n",
        check=True,
        capture_output=True,
        text=True,
        timeout=20,
    )
    assert result.stdout.splitlines()[-3:] == [
        f"Final score {game.scorecard.total}",
        f"Opponent score {game.scorecard.total}",
        "Draw",
    ]
