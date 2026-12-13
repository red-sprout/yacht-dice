import argparse
import json
from dataclasses import dataclass
from hashlib import sha256
from itertools import combinations
from pathlib import Path
from platform import machine, system
from statistics import mean

from yacht_dice.agents import Policy, load_policy, play_agent
from yacht_dice.game import Game

FIRST_EVALUATION_SEED = 700_001
DEFAULT_GAMES = 256


@dataclass(frozen=True)
class Result:
    score: int
    decisions: int
    elapsed_ns: int


def _run(policy: Policy, seed: int) -> Result:
    game = Game(seed=seed)
    decisions, elapsed_ns = play_agent(game, policy)
    return Result(game.scorecard.total, decisions, elapsed_ns)


def _summarize(results: list[Result]) -> dict[str, int | float]:
    decisions = sum(result.decisions for result in results)
    return {
        "mean_score": mean(result.score for result in results),
        "decisions": decisions,
        "mean_decision_ms": sum(result.elapsed_ns for result in results)
        / decisions
        / 1_000_000,
    }


def _compare(left: list[Result], right: list[Result]) -> dict[str, int | float]:
    wins = ties = losses = 0
    for first, second in zip(left, right, strict=True):
        if first.score > second.score:
            wins += 1
        elif first.score == second.score:
            ties += 1
        else:
            losses += 1
    return {
        "left_wins": wins,
        "right_wins": losses,
        "ties": ties,
        "left_win_rate": wins / len(left),
        "right_win_rate": losses / len(right),
        "mean_score_difference": mean(
            a.score - b.score for a, b in zip(left, right, strict=True)
        ),
    }


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Compare Yacht Dice opponents on the same game seeds."
    )
    parser.add_argument(
        "--games", type=int, default=DEFAULT_GAMES, help="Games per opponent."
    )
    parser.add_argument(
        "--checkpoint",
        type=Path,
        action="append",
        default=[],
        help="Include an MLX checkpoint. Repeat to compare multiple models.",
    )
    args = parser.parse_args()
    if args.games < 1:
        parser.error("--games must be positive.")

    policies = {name: load_policy(name) for name in ("heuristic", "expected")}
    checkpoints = {}
    for checkpoint in args.checkpoint:
        name = f"mlx:{checkpoint.stem}"
        if name in policies:
            parser.error(
                "Use a different filename for each checkpoint in the comparison."
            )
        try:
            policies[name] = load_policy("mlx", checkpoint)
            checkpoints[name] = sha256(checkpoint.read_bytes()).hexdigest()
        except (ValueError, OSError) as error:
            parser.error(str(error))

    seeds = range(FIRST_EVALUATION_SEED, FIRST_EVALUATION_SEED + args.games)
    # Exclude one warm-up game per policy from the timed and scored set.
    for policy in policies.values():
        _run(policy, FIRST_EVALUATION_SEED - 1)
    results = {name: [] for name in policies}
    for seed in seeds:
        for name, policy in policies.items():
            results[name].append(_run(policy, seed))

    report = {
        "games_per_policy": args.games,
        "first_seed": seeds.start,
        "last_seed": seeds.stop - 1,
        "platform": f"{system()} {machine()}",
        "checkpoint_sha256": checkpoints,
        "policies": {name: _summarize(games) for name, games in results.items()},
        "matchups": [
            {"left": left, "right": right, **_compare(results[left], results[right])}
            for left, right in combinations(results, 2)
        ],
    }
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
