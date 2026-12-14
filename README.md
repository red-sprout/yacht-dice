# yacht-dice

Play a 12-turn Yacht Dice score challenge or compare your score with a computer opponent.

See the [first release scope and rules](docs/v1-rules.md) for scoring and turn rules.
The [web mockup and AI monitoring plan](docs/web-mockup.md) covers the proposed React screens.

## Web mockup

The React mockup in `web-mockup/` shows the game screens and the AI monitoring
screens. Its AI seats play scripted example moves, not the trained policies,
and match history stays in the browser's local storage.

It needs Node.js 20 or later. CI uses Node 24. Run every command from the
repository root.

Install the packages once.

```sh
npm --prefix web-mockup ci
```

Start the dev server, then open the address it prints in a browser. That is
<http://127.0.0.1:4173> unless the port is busy, in which case it picks the
next free port. Stop the server with Ctrl+C.

```sh
npm --prefix web-mockup run dev -- --port 4173
```

To replay the same dice, add a seed to the address, for example
<http://127.0.0.1:4173/?seed=2301>. The first new game uses seed 2301, the next
uses 2302, and so on. The seed in use appears under the game title. Add
`&ai-delay=40` to wait 40 ms between AI moves instead of 450 ms.

Check the game rules with fixed seeds, then build the static site into
`web-mockup/dist/`. CI runs both on every push.

```sh
npm --prefix web-mockup run check
npm --prefix web-mockup run build
```

To open the built site instead of the dev server, run the preview server and
open the address it prints, which also starts at port 4173.

```sh
npm --prefix web-mockup run preview
```

The screenshots in `docs/figures/web-mockup-*.png` are not regenerated in CI.
To redraw them, keep the dev server running and run the capture script in a
second terminal. It uses Google Chrome in its default macOS location. Set
`CHROME` to the Chrome binary on other systems.

```sh
node web-mockup/scripts/capture.mjs http://127.0.0.1:4173
```

See [web-mockup.md](docs/web-mockup.md) for the screens, the data sources and
the checks.

## Play in the terminal

From the repository root, install the base environment and start a solo game.

```sh
uv sync --locked --managed-python
uv run --no-sync python -m yacht_dice
```

Press Enter to start. Enter a scorecard number to record that slot, or enter
`r 1 3` to reroll dice at positions 1 and 3. Each open slot shows its score and
any bonus it would earn on the current roll. The final scorecard appears after
the 12th turn.

The solo game and both baseline opponents run on MacBook and Dell Ubuntu with
the base environment. Use `--seed` to repeat a game with the same moves.

```sh
uv run --no-sync python -m yacht_dice --seed 86 --opponent heuristic
uv run --no-sync python -m yacht_dice --seed 86 --opponent expected
```

The computer fills its own scorecard from the same initial seed. The higher
total wins and equal totals draw. Each game records one unused category per
turn, with up to two rerolls. An upper section total of at least 63 earns a
35-point bonus.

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

On an Apple silicon Mac, install the optional MLX dependencies and train on
the GPU. The trainer learns which dice to keep when the target category is
already chosen and one reroll remains. It holds out entire rolls for validation
and reports the average expected points lost against the exact best hold.

```sh
uv sync --locked --managed-python --extra train-mlx
uv run --no-sync python -m yacht_dice.train_mlx --epochs 40 --seed 100 --output artifacts/last-reroll-v1.safetensors
uv run --no-sync python -m yacht_dice --seed 86 --opponent mlx --checkpoint artifacts/last-reroll-v1.safetensors
```

The trainer prints its seed, validation metrics, and training duration as JSON.
Keep checkpoints under `artifacts/`. The MLX opponent requires a checkpoint and
the optional dependencies on the Mac. Dell runs the terminal game and baseline
opponents locally.

### Continue a training run

To train an existing model for four more hours, use its weights for the first
start and a new state file for this run. Repeat the same command after an
interruption. It resumes from the most recent saved epoch, including the
optimizer and batch shuffle state, and counts only time spent in the training
loop toward the four hours.

```sh
caffeinate -i uv run --no-sync python -m yacht_dice.train_mlx --seconds 14400 --seed 100 \
  --init-weights artifacts/last-reroll-v1.safetensors \
  --state artifacts/last-reroll-4h-state.safetensors \
  --output artifacts/last-reroll-4h.safetensors
```

The trainer saves progress roughly every minute. Compare the final checkpoint
with the starting weights on the fixed evaluation games.

```sh
uv run --no-sync python -m yacht_dice.evaluate --games 256 \
  --checkpoint artifacts/last-reroll-v1.safetensors \
  --checkpoint artifacts/last-reroll-4h.safetensors
```

## Compare opponents

The heuristic scores the current roll and keeps dice using fixed rules. The
expected-score opponent enumerates possible holds and calculates the expected
points from one reroll, including the chance of earning the upper bonus. It uses
that calculation at both reroll opportunities and chooses the recorded category
by its immediate points and bonus. The MLX opponent uses the expected-score
policy for the first reroll, the target category, and the recorded category. The
model chooses the hold only at the last reroll, once the target has been chosen.

```sh
uv run --no-sync python -m yacht_dice.evaluate --games 256
uv run --no-sync python -m yacht_dice.evaluate --games 256 --checkpoint artifacts/last-reroll-v1.safetensors
```

The second command runs on the Mac after training. Pass `--checkpoint` again
with a different filename to compare an earlier model in the same run. Each
policy plays seeds `700001` through `700256` with the commands above. Training
uses individual roll outcomes and does not use these game seeds. The JSON report
includes mean scores, paired wins, losses and draws, win rates, checkpoint
hashes, and mean decision time. Win rates count only wins in the numerator and
include draws in the denominator. Decision timing excludes game updates, model
loading, and one warm-up game per policy.
