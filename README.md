# yacht-dice

Play a 12-turn Yacht Dice score challenge or compare your score with a computer opponent.

See the [first release scope and rules](docs/v1-rules.md) for scoring and turn rules.
The [web game and AI monitoring document](docs/web-mockup.md) covers the React screens and the Kotlin server.

## Web game

The web game has two parts. The Kotlin Spring Boot server in `server/` owns the
rules: turns, dice, legal moves, scores, the upper bonus, rankings and the match
history. The React app in `web-mockup/` shows the state the server returns and
sends the player's choices back. An AI seat plays one of six connected
policies: the average DP, ported from `FullGameDP` in
`src/yacht_dice/recording_dp.py`; the 250-point and 280-point DP, ported from
`docs/analysis/yacht-dp/oracle.cpp`; and the DP imitation model, the MLX
network of `src/yacht_dice/train_imitation.py` run in Kotlin without MLX. Its
weights, `artifacts/serving/dp-imitation-80000-seed-100.safetensors`, are the
one checkpoint kept in git, and the server build packages them into the jar.
The rule-based player ports `heuristic_move` from `src/yacht_dice/agents.py`.
The versus player uses public scorecards and paired rollouts to choose moves
and is the default for games with two to four seats once the target tables
are ready. Solo AI games use the average DP by default. See the
[versus policy and paired evaluation](docs/versus-agent.md).

You need Java 21 for the server and Node.js 18 or later for the web app. Vite 6
accepts Node 18, 20 and 22 or later. CI uses Java 21 (Temurin) and Node 24. Run
every command from the repository root.

On a MacBook, install them with Homebrew if they are missing.

```sh
brew install openjdk@21 node
```

On the Dell Ubuntu server, install them with apt.

```sh
sudo apt install openjdk-21-jdk nodejs npm
```

The first Gradle run downloads Gradle and the server's libraries.

### Run

Start the game server. It builds the average DP tables and loads the
imitation model in about a second, then listens on <http://127.0.0.1:8080>. The 250-point and 280-point DP tables take
220 MB more and about 25 seconds on the MacBook or a minute on the Dell to
build. The server adds both target policies and the versus policy to the list
when the tables are ready. Games, finished matches and every AI decision are stored in the
H2 database file `server/data/yacht-dice.mv.db`, so a game in progress carries on
after a restart. Flyway creates the tables on first start, and matches from an
older `server/data/matches.jsonl` are copied in once. Stop it with Ctrl+C.

```sh
server/gradlew -p server bootRun
```

On a machine with little memory, disable the target DP tables. The two target
policies and the versus policy then stay out of the list.

```sh
server/gradlew -p server bootRun --args="--yacht.target-dp.enabled=false"
```

In a second terminal, install the web packages once and start the web app.

```sh
npm --prefix web-mockup ci
npm --prefix web-mockup run dev -- --port 4173
```

Open the address the web app prints, <http://127.0.0.1:4173> unless the port
is busy. The web app forwards `/api` to the server at port 8080. Set `YACHT_API`
before starting it to use another server address.

On the Dell, both servers listen only on 127.0.0.1. To play from a laptop,
forward the web port over SSH and open <http://127.0.0.1:4173> on the laptop.

```sh
ssh -L 4173:127.0.0.1:4173 dell
```

To replay the same dice, add a seed to the address, for example
<http://127.0.0.1:4173/?seed=2302>. The first new game uses seed 2302, the next
uses 2303, and so on. Every seat in a game reads the same dice tape, so each
player starts each turn from the same first roll. Add `&ai-delay=40` to wait
40 ms between AI moves instead of 450 ms.

### Local LLM experiment (optional)

The server can also seat a local LLM served by [Ollama](https://ollama.com). For
every decision the model gets the rules, the dice and the points each open slot
would score now, and answers in JSON. It is an experiment: with `qwen3:8b` on
the MacBook it takes about 1.6 seconds a decision and scores about half of what
the rule-based player does. The web app lists it as "LLM 실험" only while Ollama
answers at <http://127.0.0.1:11434> with the model pulled. The server checks
again every 15 seconds, so Ollama can start before or after it.

```sh
brew install ollama
ollama serve
```

In another terminal, download the model once (about 5.2 GB).

```sh
ollama pull qwen3:8b
```

Choose another model or address with `--yacht.llm.model` and
`--yacht.llm.base-url`, or turn the agent off with `--yacht.llm.enabled=false`.
LLM decisions get their own 30-second limit, `--yacht.llm.timeout-ms`.
`--yacht.llm.think=true` lets a reasoning model think before it answers. With
`qwen3:8b` on the MacBook that took one to five minutes a decision, so raise
the limit with it. As with
every AI, a timeout, an error or an illegal move is logged and the rule-based
player moves instead.

```sh
server/gradlew -p server bootRun --args="--yacht.llm.model=qwen3:4b"
```

### Check

Run the server tests, then build the web app into `web-mockup/dist/`. CI runs
both on every push.

```sh
server/gradlew -p server test
npm --prefix web-mockup run build
```

The server tests compare the average DP with reference values exported from the
Python DP, the 250-point and 280-point DP with values exported from the C++
oracle, the imitation model with values exported from MLX and the rule-based
player with moves exported from Python, replay the 8,192 evaluation seeds for
all five, check the
rules on the domain model, rebuild stored games after a restart, check the
decision time limit and fallback, and play full games through the HTTP API. They need
about 2 GB of memory and take about a minute.

To serve the built web app instead of the dev server, run the preview server.
It forwards `/api` the same way and also starts at port 4173.

```sh
npm --prefix web-mockup run preview
```

To run the server from a single jar, build it and start it from the repository
root.

```sh
server/gradlew -p server bootJar
java -jar server/build/libs/yacht-dice-server-0.1.0.jar --spring.datasource.url=jdbc:h2:file:./server/data/yacht-dice --yacht.import-match-file=server/data/matches.jsonl
```

### Screenshots and reference data

The screenshots in `docs/figures/web-mockup-*.png` are not regenerated in CI.
To redraw them, start the server with an empty in-memory database and the web app, then
run the capture script in a third terminal. It uses Google Chrome in its default
macOS location. Set `CHROME` to the Chrome binary on other systems.

```sh
server/gradlew -p server bootRun --args="--spring.datasource.url=jdbc:h2:mem:capture;DB_CLOSE_DELAY=-1 --yacht.import-match-file="
node web-mockup/scripts/capture.mjs http://127.0.0.1:4173
```

The DP reference fixture in `server/src/test/resources/mean-dp/` comes from the
Python DP. Regenerate it after changing the Python rules or DP.

```sh
uv run --no-sync python server/scripts/export_mean_dp_fixture.py
```

The fixture in `server/src/test/resources/target-dp/` comes from the C++
oracle. Compile the oracle as in
[dp-objective-comparison.md](docs/dp-objective-comparison.md), then export it.

```sh
uv run --no-sync python server/scripts/export_target_dp_fixture.py
```

The fixture in `server/src/test/resources/imitation/` comes from the MLX model
on the CPU. Export it on Apple silicon with the `train-mlx` extra installed.

```sh
uv run --no-sync python server/scripts/export_imitation_fixture.py
```

The fixture in `server/src/test/resources/rule-based/` comes from the Python
rule-based player. It runs in the base environment.

```sh
uv run python server/scripts/export_rule_based_fixture.py
```

See [web-mockup.md](docs/web-mockup.md) for the screens, the server design, the
API and the checks.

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
