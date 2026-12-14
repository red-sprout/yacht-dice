"""Summarize the resumable Kotlin versus evaluation, with paired intervals by seed."""

import argparse
import csv
import math
import random
from collections import defaultdict
from pathlib import Path
from statistics import mean


def paired_interval(deltas):
    rng = random.Random(942315)
    samples = sorted(mean(rng.choices(deltas, k=len(deltas))) for _ in range(10_000))
    return samples[250], samples[9749]


def summarize(path):
    with path.open(newline="") as stream:
        rows = list(csv.DictReader(stream))
    groups = defaultdict(list)
    baseline = {}
    for row in rows:
        key = (row["seed"], row["lineup"], row["seat"], row["samples"])
        if row["policy"] == "mean-dp":
            baseline[key] = int(row["outcome"]) == 1
        groups[row["policy"]].append((key, row))
    if (
        len({row["size"] for row in rows}) != 1
        or len({row["samples"] for row in rows}) != 1
    ):
        raise ValueError(f"{path} must contain one seat count and sample budget")

    print(
        f"{path.name}: {len({row['seed'] for row in rows})} seeds, {rows[0]['size']} seats"
    )
    for policy, games in groups.items():
        if len({key for key, _ in games}) != len(games):
            raise ValueError(f"Duplicate games in {path} for {policy}")
        deltas = defaultdict(list)
        opponents = defaultdict(list)
        for key, row in games:
            win = int(row["outcome"]) == 1
            deltas[key[0]].append(int(win) - int(baseline[key]))
            opponents[key[1]].append(row)
        samples = [mean(d) for d in deltas.values()]
        lo, hi = paired_interval(samples)
        micros = sorted(int(n) for _, r in games for n in r["decision_us"].split(";"))
        p95 = micros[math.ceil(0.95 * len(micros)) - 1] / 1000
        wins = sum(r["outcome"] == "1" for _, r in games)
        draws = sum(r["outcome"] == "0" for _, r in games)
        dropped = sum(int(r["server_fallback"]) for _, r in games)
        switches = sum(int(r["mean_fallback"]) for _, r in games)
        print(
            f"{policy:<18} n={len(games):>4} W={wins:>4} D={draws:>4} "
            f"win={wins / len(games):.2%} Δ={100 * mean(samples):+.2f}pp "
            f"CI=[{100 * lo:+.2f}, {100 * hi:+.2f}] "
            f"p95={p95:.2f}ms mean-fallback={switches}/{len(micros)} server-fallback={dropped}"
        )
        if policy in {"mean-dp", "versus-dp", "versus-rule-human"}:
            print(
                "  "
                + " ".join(
                    f"{name}={sum(r['outcome'] == '1' for r in group)}/{len(group)}"
                    for name, group in opponents.items()
                )
            )


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("paths", nargs="+", type=Path)
    for path in parser.parse_args().paths:
        summarize(path)


if __name__ == "__main__":
    main()
