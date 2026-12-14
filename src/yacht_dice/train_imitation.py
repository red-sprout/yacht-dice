import argparse
import gzip
import json
from dataclasses import dataclass
from hashlib import sha256
from importlib.metadata import version
from itertools import groupby, islice
from pathlib import Path
from time import perf_counter

import mlx.core as mx
import mlx.nn as nn
import mlx.optimizers as optim
import numpy as np

from yacht_dice.imitation_features import (
    FEATURE_COUNT,
    record_features,
    reroll_features,
    state_features,
)
from yacht_dice.rules import Category

TARGET_SCALE = 25.0
LEARNING_RATE = 0.001
BATCH_SIZE = 1024
MAX_EPOCHS = 160
PATIENCE = 12
VALIDATE_EVERY_STEPS = 250
SEEDS = (100, 101, 102)
MODEL_SCHEMA = 1


def build_model() -> nn.Sequential:
    return nn.Sequential(
        nn.Linear(FEATURE_COUNT, 128),
        nn.ReLU(),
        nn.Linear(128, 128),
        nn.ReLU(),
        nn.Linear(128, 1),
    )


@dataclass(frozen=True)
class Dataset:
    features: np.ndarray
    regrets: np.ndarray
    offsets: np.ndarray
    contexts: np.ndarray

    def metrics(self, predicted: np.ndarray) -> dict:
        if not np.isfinite(predicted).all():
            raise ValueError("Model produced a non-finite action score.")
        selected = np.array(
            [
                start + np.argmax(predicted[start:end])
                for start, end in zip(self.offsets[:-1], self.offsets[1:], strict=True)
            ]
        )
        losses = self.regrets[selected]

        def summarize(values):
            return {
                "decisions": len(values),
                "mean_regret": float(values.mean()),
                "p95_regret": float(np.quantile(values, 0.95)),
                "optimal_fraction": float((values <= 1e-9).mean()),
                "regret_ge_5": int((values >= 5).sum()),
            }

        return {
            **summarize(losses),
            "mean_regret_by_rerolls_remaining": {
                str(rerolls): summarize(losses[self.contexts[:, 0] == rerolls])
                for rerolls in np.unique(self.contexts[:, 0])
            },
            "upper_62_or_63": summarize(losses[self.contexts[:, 1] >= 62]),
            "last_slot": summarize(losses[self.contexts[:, 2] == 1]),
        }


def read_split(root: Path, manifest: dict, name: str) -> Dataset:
    split = manifest["splits"][name]
    path = root / split["file"]
    if sha256(path.read_bytes()).hexdigest() != split["sha256"]:
        raise ValueError(f"The dataset checksum differs for {name}.")
    x, regrets, contexts = [], [], []
    offsets = [0]
    with gzip.open(path, "rt", encoding="utf-8") as stream:
        for _, rows in groupby(
            map(json.loads, stream), key=lambda row: row["state_id"]
        ):
            examples = list(rows)
            state = examples[0]["state"]
            mask, upper, rerolls = (
                state["open_mask"],
                state["upper_capped"],
                state["rerolls"],
            )
            base = state_features(tuple(state["dice_counts"]), mask, upper, rerolls)
            best = max(row["q"] for row in examples)
            for row in examples:
                action = row["action"]
                if action["kind"] == "record":
                    action_features = record_features(
                        Category(action["category"]), row["points"], row["bonus"]
                    )
                else:
                    action_features = reroll_features(tuple(action["hold_counts"]))
                x.append(base + action_features)
                regrets.append(best - row["q"])
            offsets.append(len(x))
            contexts.append((rerolls, upper, mask.bit_count()))
    if len(x) != split["rows"] or len(contexts) != split["decision_states"]:
        raise ValueError(f"The dataset counts differ for {name}.")
    return Dataset(
        np.array(x, dtype=np.float32),
        np.array(regrets, dtype=np.float64),
        np.array(offsets, dtype=np.int32),
        np.array(contexts, dtype=np.int32),
    )


def _full_batches(rng, rows: int):
    carry = np.empty(0, dtype=np.int32)
    while True:
        order = np.concatenate((carry, rng.permutation(rows).astype(np.int32)))
        stop = len(order) - len(order) % BATCH_SIZE
        for start in range(0, stop, BATCH_SIZE):
            yield order[start : start + BATCH_SIZE]
        carry = order[stop:]


def _training_windows(
    rng, rows: int, fixed_steps: int | None, snapshot_steps: frozenset[int]
):
    if fixed_steps is None:
        for _ in range(MAX_EPOCHS):
            order = rng.permutation(rows).astype(np.int32)
            yield (
                order[start : start + BATCH_SIZE]
                for start in range(0, rows, BATCH_SIZE)
            )
    else:
        batches = _full_batches(rng, rows)
        boundaries = (
            set(range(VALIDATE_EVERY_STEPS, fixed_steps, VALIDATE_EVERY_STEPS))
            | snapshot_steps
            | {fixed_steps}
        )
        start = 0
        for stop in sorted(boundaries):
            yield islice(batches, stop - start)
            start = stop


def train_seed(
    train: Dataset,
    validation: Dataset,
    output: Path,
    seed: int,
    fixed_steps: int | None,
    snapshot_steps: frozenset[int],
) -> dict:
    mx.random.seed(seed)
    rng = np.random.default_rng(seed)
    model = build_model()
    optimizer = optim.Adam(learning_rate=LEARNING_RATE, bias_correction=True)
    optimizer.init(model.trainable_parameters())
    x = mx.array(train.features)
    y = mx.array((-train.regrets / TARGET_SCALE).astype(np.float32))
    sizes = np.diff(train.offsets)
    # Every decision state has the same total weight, even with different action counts.
    w = mx.array(np.repeat(len(x) / len(sizes) / sizes, sizes).astype(np.float32))
    val_x = mx.array(validation.features)

    def loss_fn(network, features, labels, weights):
        error = network(features).squeeze(-1) - labels
        return mx.mean(weights * mx.square(error))

    loss_grad = nn.value_and_grad(model, loss_fn)

    def step(features, labels, weights):
        _, gradients = loss_grad(model, features, labels, weights)
        optimizer.update(model, gradients)

    state = [model.state, optimizer.state]
    update = mx.compile(step, inputs=state, outputs=state)
    mx.eval(x, y, w, val_x, state)

    def validate():
        return validation.metrics(np.array(model(val_x).squeeze(-1)))

    checkpoint = output / f"seed-{seed}-best.safetensors"
    initial = validate()
    best = initial
    best_window = best_step = steps = exposures = 0
    snapshots = {}
    model.save_weights(str(checkpoint))
    started = perf_counter()
    with (output / f"seed-{seed}-metrics.jsonl").open("w", encoding="utf-8") as log:
        unit = "epoch" if fixed_steps is None else "window"
        print(json.dumps({unit: 0, "step": 0, "validation": initial}), file=log)
        for window, batches in enumerate(
            _training_windows(rng, len(x), fixed_steps, snapshot_steps), 1
        ):
            for batch in batches:
                indices = mx.array(batch)
                update(x[indices], y[indices], w[indices])
                mx.async_eval(state)
                steps += 1
                exposures += len(batch)
            mx.synchronize()
            current = validate()
            print(
                json.dumps({unit: window, "step": steps, "validation": current}),
                file=log,
                flush=True,
            )
            if steps in snapshot_steps:
                path = output / f"seed-{seed}-step-{steps}.safetensors"
                model.save_weights(str(path))
                snapshots[steps] = {
                    "file": path.name,
                    "sha256": sha256(path.read_bytes()).hexdigest(),
                    "validation": current,
                    "row_exposures": exposures,
                }
            if current["mean_regret"] < best["mean_regret"]:
                best, best_window, best_step = current, window, steps
                model.save_weights(str(checkpoint))
            if fixed_steps is None and window - best_window >= PATIENCE:
                break

    final = None
    if fixed_steps is not None:
        final_path = output / f"seed-{seed}-final.safetensors"
        model.save_weights(str(final_path))
        final = {
            "file": final_path.name,
            "sha256": sha256(final_path.read_bytes()).hexdigest(),
        }
    return {
        "seed": seed,
        "epochs": window if fixed_steps is None else None,
        "best_epoch": best_window if fixed_steps is None else None,
        "best_step": best_step,
        "gradient_steps": steps,
        "row_exposures": exposures,
        "seconds": perf_counter() - started,
        "initial_validation": initial,
        "best_validation": best,
        "final_validation": current,
        "file": checkpoint.name,
        "sha256": sha256(checkpoint.read_bytes()).hexdigest(),
        "final_checkpoint": final,
        "snapshots": snapshots,
    }


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Fit legal action scores to centered full-game DP values."
    )
    parser.add_argument("--dataset", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True, help="New run directory.")
    parser.add_argument(
        "--steps", type=int, help="Run a fixed number of full-batch updates per seed."
    )
    parser.add_argument(
        "--snapshot-step",
        type=int,
        action="append",
        default=[],
        help="Save weights at this intermediate update count. Repeat for multiple snapshots.",
    )
    args = parser.parse_args()
    if args.steps is not None and args.steps < 1:
        parser.error("--steps must be positive.")
    snapshots = frozenset(args.snapshot_step)
    if snapshots and (
        args.steps is None or any(not 0 < step < args.steps for step in snapshots)
    ):
        parser.error("Snapshot steps must be strictly between zero and --steps.")
    if args.output.exists():
        parser.error(f"Output already exists: {args.output}")
    manifest_path = args.dataset / "manifest.json"
    manifest = json.loads(manifest_path.read_text())
    if (
        manifest["schema_version"] != 1
        or manifest["target"] != "additional_final_score_from_state"
    ):
        parser.error("Expected schema 1 full-game DP action labels.")
    mx.set_default_device(mx.gpu)
    train = read_split(args.dataset, manifest, "train")
    validation = read_split(args.dataset, manifest, "validation")
    args.output.mkdir(parents=True)
    runs = []
    for seed in SEEDS:
        run = train_seed(train, validation, args.output, seed, args.steps, snapshots)
        print(
            f"seed {seed}: best step {run['best_step']}, validation regret {run['best_validation']['mean_regret']:.5f}",
            flush=True,
        )
        runs.append(run)
    selected = min(runs, key=lambda run: run["best_validation"]["mean_regret"])
    summary = {
        "model_schema": MODEL_SCHEMA,
        "feature_count": FEATURE_COUNT,
        "dataset_manifest_sha256": sha256(manifest_path.read_bytes()).hexdigest(),
        "train_scorecards": manifest["splits"]["train"]["scorecard_states"],
        "train_rows": len(train.features),
        "version_mlx": version("mlx"),
        "device": mx.device_info()["device_name"],
        "learning_rate": LEARNING_RATE,
        "batch_size": BATCH_SIZE,
        "target_scale": TARGET_SCALE,
        "max_epochs": MAX_EPOCHS,
        "patience": PATIENCE,
        "fixed_steps": args.steps,
        "runs": runs,
        "selected": selected,
    }
    (args.output / "training.json").write_text(json.dumps(summary, indent=2) + "\n")


if __name__ == "__main__":
    main()
