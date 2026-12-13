# yacht-dice

Exploring and benchmarking decision-making algorithms for Yacht Dice.

## Development

Install uv, then run these commands from the repository root. uv installs the
Python version in `.python-version` when it is missing.

```sh
uv sync --locked --managed-python
uv run --no-sync ruff check .
uv run --no-sync ruff format --check .
uv run --no-sync pytest
```

On the Dell Ubuntu server, use `~/.local/bin/uv` if a non-interactive SSH shell
doesn't have uv on its path. Install from the same checkout and lockfile.

## Train on Apple silicon

Install the optional MLX dependencies on the MacBook. The trainer uses the GPU
to learn which dice to keep when the score category is already chosen and one
reroll remains. Validation holds out entire dice rolls and reports how many
points the chosen action loses on average against the exact expected score.

```sh
uv sync --locked --managed-python --extra train-mlx
uv run --no-sync python -m yacht_dice.train_mlx --epochs 2
uv run --no-sync python -m yacht_dice.train_mlx --output artifacts/last-reroll.safetensors
```

The first run checks the training environment. The second uses the default 40
epochs and saves model weights. Each run prints its seed, validation score, and
training duration as JSON. Keep checkpoints under `artifacts/`.
