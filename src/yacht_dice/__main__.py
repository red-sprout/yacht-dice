import argparse
from pathlib import Path
from random import SystemRandom

from yacht_dice.agents import AGENT_NAMES, load_policy, play_agent
from yacht_dice.game import Game
from yacht_dice.rules import Category


def _show_scorecard(game: Game) -> None:
    card = game.scorecard
    options = game.score_options()
    for category in Category:
        label = category.name.replace("_", " ").title()
        score = card.scores[category]
        if score is None:
            option = options[category]
            status = (
                f"Open | Score {option.points} | Extra bonus +{option.additional_bonus}"
            )
        else:
            status = f"Recorded {score}"
        print(f"{category + 1:2}. {label} | {status}")

    print(f"\nUpper section {card.upper_total} | Bonus {card.bonus}")
    total_label = "Final score" if game.finished else "Current total"
    print(f"{total_label} {card.total}")


def _show_turn(game: Game) -> None:
    print(f"\nTurn {game.turns_completed + 1} of {len(Category)}")
    dice = "  ".join(
        f"[{position}] {face}" for position, face in enumerate(game.dice, 1)
    )
    print(f"Dice  {dice}")
    print(f"Rerolls left {game.rerolls_remaining}\n")
    _show_scorecard(game)


def _play_command(game: Game, command: str) -> None:
    tokens = command.split()
    if tokens and tokens[0].lower() == "r":
        try:
            positions = [int(token) for token in tokens[1:]]
        except ValueError:
            raise ValueError("Use position numbers after r, as in r 1 3.") from None
        game.reroll(positions)
        return

    try:
        category = Category(int(command) - 1)
    except ValueError:
        raise ValueError(
            f"Enter a scorecard number from 1 to {len(Category)}."
        ) from None
    game.record(category)


def main() -> int:
    parser = argparse.ArgumentParser(
        prog="python -m yacht_dice", description="Play a Yacht Dice score challenge."
    )
    parser.add_argument(
        "--seed", type=int, help="Repeat the dice rolls for the same moves."
    )
    parser.add_argument(
        "--opponent",
        choices=AGENT_NAMES,
        help="Compare scores with a computer opponent.",
    )
    parser.add_argument("--checkpoint", type=Path, help="Weights for the MLX opponent.")
    args = parser.parse_args()
    if args.checkpoint is not None and args.opponent != "mlx":
        parser.error("--checkpoint requires --opponent mlx.")
    try:
        opponent = (
            load_policy(args.opponent, args.checkpoint) if args.opponent else None
        )
    except ValueError as error:
        parser.error(str(error))
    seed = args.seed if args.seed is not None else SystemRandom().getrandbits(64)

    print("Yacht Dice")
    mode = f"Score challenge vs {args.opponent}" if opponent else "Solo score challenge"
    print(f"{mode} | {len(Category)} turns\n")
    try:
        input("Press Enter to start > ")
        game = Game(seed=seed)
        _show_turn(game)
        while not game.finished:
            command = input("Scorecard number or reroll (r 1 3) > ")
            try:
                _play_command(game, command)
            except ValueError as error:
                print(f"Error: {error}")
                continue
            if not game.finished:
                _show_turn(game)
    except EOFError:
        print("\nGame ended when input closed.")
        return 1
    except KeyboardInterrupt:
        print("\nGame interrupted.")
        return 130

    print("\nFinal scorecard\n")
    _show_scorecard(game)
    if opponent is not None:
        computer = Game(seed=seed)
        play_agent(computer, opponent)
        player_score = game.scorecard.total
        computer_score = computer.scorecard.total
        print(f"Opponent score {computer_score}")
        if player_score == computer_score:
            print("Draw")
        else:
            print("You win" if player_score > computer_score else "Opponent wins")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
