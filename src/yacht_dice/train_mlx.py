import argparse
import json
import time
from math import isfinite
from pathlib import Path

import mlx.core as mx
import mlx.nn as nn
import mlx.optimizers as optim
import numpy as np
from mlx.utils import tree_flatten, tree_unflatten

from yacht_dice.expectations import (
    MAX_SCORE,
    expected_scores,
    hold_features,
    possible_holds,
    roll_outcomes,
)
from yacht_dice.mlx_policy import build_model
from yacht_dice.rules import Category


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
        holds = list(possible_holds(roll))
        for category in Category:
            for hold in holds:
                features.append(hold_features(roll, hold, category))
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


def save_training_state(path, model, optimizer, metadata):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(".tmp.safetensors")
    arrays = dict(
        tree_flatten({"model": model.parameters(), "optimizer": optimizer.state})
    )
    mx.save_safetensors(str(temporary), arrays, {"training": json.dumps(metadata)})
    temporary.replace(path)


def load_training_state(path, model, optimizer):
    arrays, metadata = mx.load(str(path), return_metadata=True)
    model.load_weights(
        [
            (key.removeprefix("model."), value)
            for key, value in arrays.items()
            if key.startswith("model.")
        ]
    )
    optimizer.state = tree_unflatten(
        [
            (key.removeprefix("optimizer."), value)
            for key, value in arrays.items()
            if key.startswith("optimizer.")
        ]
    )
    return json.loads(metadata["training"])


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Train a policy for the last reroll in one Yacht Dice turn."
    )
    budget = parser.add_mutually_exclusive_group()
    budget.add_argument(
        "--epochs", type=int, default=40, help="Train to this epoch count."
    )
    budget.add_argument(
        "--seconds",
        type=float,
        help="Train until this many active seconds have accrued.",
    )
    parser.add_argument("--batch-size", type=int, default=1024)
    parser.add_argument("--seed", type=int, default=100)
    parser.add_argument(
        "--output", type=Path, help="Optional .safetensors checkpoint path"
    )
    parser.add_argument(
        "--init-weights",
        type=Path,
        help="Start from these model weights if no training state exists.",
    )
    parser.add_argument(
        "--state",
        type=Path,
        help="Save and resume model, optimizer, and training progress.",
    )
    parser.add_argument(
        "--save-every",
        type=float,
        default=60,
        help="Active seconds between training state saves.",
    )
    args = parser.parse_args()
    if args.epochs < 1 or args.batch_size < 1:
        parser.error("epochs and batch size must be positive")
    for seconds in (args.seconds, args.save_every):
        if seconds is not None and (not isfinite(seconds) or seconds <= 0):
            parser.error("seconds and save-every must be finite and positive")
    paths = [
        path
        for path in (args.output, args.state, args.init_weights)
        if path is not None
    ]
    if any(path.suffix != ".safetensors" for path in paths):
        parser.error("checkpoint paths must use the .safetensors suffix")
    if len(set(path.resolve() for path in paths)) != len(paths):
        parser.error("output, state, and init-weights must use different paths")

    mx.set_default_device(mx.gpu)
    mx.random.seed(args.seed)
    rng = np.random.default_rng(args.seed)
    x, y, val_x, val_y, offsets = training_data()
    if args.batch_size > len(x):
        parser.error(f"batch size must be at most {len(x)}")

    model = build_model()
    resuming = args.state is not None and args.state.is_file()
    if not resuming and args.init_weights is not None:
        model.load_weights(str(args.init_weights))
    optimizer = optim.Adam(learning_rate=0.002, bias_correction=True)
    optimizer.init(model.trainable_parameters())
    completed_epochs, elapsed = 0, 0.0
    if resuming:
        metadata = load_training_state(args.state, model, optimizer)
        if (metadata["seed"], metadata["batch_size"]) != (args.seed, args.batch_size):
            parser.error("seed and batch size must match the saved training state")
        completed_epochs = metadata["epochs"]
        elapsed = metadata["training_seconds"]
        rng.bit_generator.state = metadata["rng"]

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
    if resuming:
        initial_points = metadata["initial_validation_points"]
        initial_regret = metadata["initial_validation_regret"]

    def save_state(total_seconds: float) -> None:
        if args.state is not None:
            save_training_state(
                args.state,
                model,
                optimizer,
                {
                    "seed": args.seed,
                    "batch_size": args.batch_size,
                    "epochs": completed_epochs,
                    "training_seconds": total_seconds,
                    "rng": rng.bit_generator.state,
                    "initial_validation_points": initial_points,
                    "initial_validation_regret": initial_regret,
                },
            )

    if args.state is not None:
        print(
            json.dumps(
                {
                    "event": "resumed" if resuming else "started",
                    "training_seconds": elapsed,
                    "epochs": completed_epochs,
                }
            ),
            flush=True,
        )

    started = time.perf_counter()
    segment = 0.0
    while (
        elapsed + segment < args.seconds
        if args.seconds is not None
        else completed_epochs < args.epochs
    ):
        order = rng.permutation(len(x)).astype(np.int32)
        order = np.concatenate((order, order[: -len(order) % args.batch_size]))
        for batch in order.reshape(-1, args.batch_size):
            indices = mx.array(batch)
            compiled_step(x[indices], y[indices])
            mx.async_eval(state)
        mx.synchronize()
        completed_epochs += 1
        segment = time.perf_counter() - started
        if args.state is not None and segment >= args.save_every:
            elapsed += segment
            save_state(elapsed)
            _, interim_regret = validation_scores(model, val_x, val_y, offsets)
            print(
                json.dumps(
                    {
                        "event": "checkpoint",
                        "training_seconds": round(elapsed, 4),
                        "epochs": completed_epochs,
                        "validation_regret": round(interim_regret, 4),
                    }
                ),
                flush=True,
            )
            started = time.perf_counter()
            segment = 0.0

    elapsed += segment
    save_state(elapsed)
    points, regret = validation_scores(model, val_x, val_y, offsets)

    if args.output is not None:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        temporary = args.output.with_suffix(".tmp.safetensors")
        model.save_weights(str(temporary))
        temporary.replace(args.output)

    print(
        json.dumps(
            {
                "device": str(mx.default_device()),
                "device_name": mx.device_info()["device_name"],
                "epochs": completed_epochs,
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
