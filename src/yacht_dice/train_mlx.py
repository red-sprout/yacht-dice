import argparse
import json
import time
from functools import cache
from itertools import combinations_with_replacement, product
from math import factorial, prod
from pathlib import Path

import mlx.core as mx
import mlx.nn as nn
import mlx.optimizers as optim
import numpy as np

from yacht_dice.rules import Category, category_scores

MAX_SCORE = 50
FACES = range(6)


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
    rerolled = 5 - sum(held)
    sums = [0] * len(Category)
    for rolled, weight in roll_outcomes(rerolled):
        final_roll = tuple(a + b for a, b in zip(held, rolled))
        for index, score in enumerate(category_scores(final_roll)):
            sums[index] += score * weight
    return tuple(total / 6**rerolled for total in sums)


def training_data():
    rolls = [counts for counts, _ in roll_outcomes(5)]
    validation_rolls = set(np.random.default_rng(2301).permutation(len(rolls))[:50])
    train_features, train_labels = [], []
    val_features, val_labels = [], []
    decision_offsets = [0]

    for index, roll in enumerate(rolls):
        validating = index in validation_rolls
        features = val_features if validating else train_features
        labels = val_labels if validating else train_labels
        holds = list(product(*(range(count + 1) for count in roll)))
        for category in Category:
            category_vector = [float(option == category) for option in Category]
            for hold in holds:
                features.append(
                    [count / 5 for count in (*roll, *hold)] + category_vector
                )
                labels.append(expected_scores(hold)[category] / MAX_SCORE)
            if validating:
                decision_offsets.append(len(labels))

    return (
        mx.array(train_features, dtype=mx.float32),
        mx.array(train_labels, dtype=mx.float32),
        mx.array(val_features, dtype=mx.float32),
        np.array(val_labels, dtype=np.float32),
        decision_offsets,
    )


def validation_scores(model, features, labels, offsets) -> tuple[float, float]:
    predicted = np.array(model(features).squeeze(-1))
    selected = [
        start + np.argmax(predicted[start:stop])
        for start, stop in zip(offsets, offsets[1:])
    ]
    actual_points = labels[selected] * MAX_SCORE
    best_points = np.maximum.reduceat(labels, offsets[:-1]) * MAX_SCORE
    return float(actual_points.mean()), float((best_points - actual_points).mean())


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Train a policy for the last reroll in one Yacht Dice turn."
    )
    parser.add_argument("--epochs", type=int, default=40)
    parser.add_argument("--batch-size", type=int, default=1024)
    parser.add_argument("--seed", type=int, default=100)
    parser.add_argument(
        "--output", type=Path, help="Optional .safetensors checkpoint path"
    )
    args = parser.parse_args()
    if args.epochs < 1 or args.batch_size < 1:
        parser.error("epochs and batch size must be positive")
    if args.output is not None and args.output.suffix != ".safetensors":
        parser.error("output must use the .safetensors suffix")

    mx.set_default_device(mx.gpu)
    mx.random.seed(args.seed)
    rng = np.random.default_rng(args.seed)
    x, y, val_x, val_y, offsets = training_data()
    if args.batch_size > len(x):
        parser.error(f"batch size must be at most {len(x)}")

    model = nn.Sequential(
        nn.Linear(12 + len(Category), 128),
        nn.ReLU(),
        nn.Linear(128, 128),
        nn.ReLU(),
        nn.Linear(128, 1),
    )
    optimizer = optim.Adam(learning_rate=0.002, bias_correction=True)
    optimizer.init(model.trainable_parameters())

    def loss_fn(network, features, labels):
        return mx.mean(mx.square(network(features).squeeze(-1) - labels))

    loss_and_grad = nn.value_and_grad(model, loss_fn)

    def step(features, labels):
        _, gradients = loss_and_grad(model, features, labels)
        optimizer.update(model, gradients)

    state = [model.state, optimizer.state]
    compiled_step = mx.compile(step, inputs=state, outputs=state)
    mx.eval(x, y, val_x, state)
    initial_points, initial_regret = validation_scores(model, val_x, val_y, offsets)

    started = time.perf_counter()
    for _ in range(args.epochs):
        order = rng.permutation(len(x)).astype(np.int32)
        order = np.concatenate((order, order[: -len(order) % args.batch_size]))
        for batch in order.reshape(-1, args.batch_size):
            indices = mx.array(batch)
            compiled_step(x[indices], y[indices])
            mx.async_eval(state)
        mx.synchronize()
    elapsed = time.perf_counter() - started
    points, regret = validation_scores(model, val_x, val_y, offsets)

    if args.output is not None:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        model.save_weights(str(args.output))

    print(
        json.dumps(
            {
                "device": str(mx.default_device()),
                "device_name": mx.device_info()["device_name"],
                "epochs": args.epochs,
                "batch_size": args.batch_size,
                "seed": args.seed,
                "training_examples": len(x),
                "validation_decisions": len(offsets) - 1,
                "training_seconds": round(elapsed, 4),
                "initial_validation_points": round(initial_points, 4),
                "initial_validation_regret": round(initial_regret, 4),
                "validation_points": round(points, 4),
                "validation_regret": round(regret, 4),
                "checkpoint": str(args.output) if args.output is not None else None,
            }
        )
    )


if __name__ == "__main__":
    main()
