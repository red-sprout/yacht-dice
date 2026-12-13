from pathlib import Path
from platform import machine, system

from yacht_dice.expectations import FACES, hold_features, possible_holds
from yacht_dice.rules import Category


def build_model():
    import mlx.nn as nn

    return nn.Sequential(
        nn.Linear(2 * len(FACES) + len(Category), 128),
        nn.ReLU(),
        nn.Linear(128, 128),
        nn.ReLU(),
        nn.Linear(128, 1),
    )


def load_last_hold(checkpoint: Path):
    if system() != "Darwin" or machine() != "arm64":
        raise ValueError("The MLX opponent runs on Apple silicon macOS.")
    try:
        import mlx.core as mx
    except ImportError as error:
        raise ValueError(
            "Install the train-mlx extra to use the MLX opponent."
        ) from error

    model = build_model()
    try:
        model.load_weights(str(checkpoint), strict=True)
        mx.eval(model.parameters())
    except (OSError, RuntimeError, ValueError) as error:
        raise ValueError(
            f"Could not load the MLX checkpoint {checkpoint}: {error}"
        ) from error

    def select(counts: tuple[int, ...], category: Category) -> tuple[int, ...]:
        holds = list(possible_holds(counts))
        features = mx.array([hold_features(counts, hold, category) for hold in holds])
        predicted = model(features).squeeze(-1)
        return holds[mx.argmax(predicted).item()]

    return select
