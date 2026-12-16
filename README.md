# yacht-dice

A Yacht Dice web game, and the groundwork for teaching a local LLM to play it.
The average DP computes the move with the highest expected final score in any
state. The goal is to fine-tune a Qwen model, served by Ollama, on the DP's moves
until it chooses as well as the DP. The untrained model has been measured; see
the [LLM baseline](docs/llm-baseline.md).

- [Rules](docs/v1-rules.md)
- [Web game and server](docs/web-mockup.md)
- [Status, plan and earlier experiments](docs/implementation-status.md)

## Web game

The Kotlin Spring Boot server in `server/` owns the rules: turns, dice, legal
moves, scores, the upper bonus, rankings and the match history. The React app
in `web-mockup/` shows the state the server returns and sends the player's
choices back. An AI seat plays one of three policies:

- the average DP, ported from `FullGameDP` in `src/yacht_dice/recording_dp.py`;
- the rule-based player, ported from `heuristic_move` in `src/yacht_dice/agents.py`,
  which also moves for any AI that times out, fails or breaks the rules;
- the local LLM, when Ollama runs with its model.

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

Start the game server. It builds the average DP tables in about a second, then
listens on <http://127.0.0.1:8080>. Games, finished matches and every AI
decision are stored in the H2 database file `server/data/yacht-dice.mv.db`, so a game in progress carries on
after a restart. Flyway creates the tables on first start, and matches from an
older `server/data/matches.jsonl` are copied in once. Stop it with Ctrl+C.

```sh
server/gradlew -p server bootRun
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

### Local LLM

The server can also seat a local LLM served by [Ollama](https://ollama.com). For
every decision the model gets the rules, the dice and the points each open slot
would score now, and answers in JSON. Untrained, `qwen3:8b` on the MacBook
takes about 1.6 seconds a decision and scores far below the rule-based player.
The web app lists it as "LLM 실험" only while Ollama answers at
<http://127.0.0.1:11434> with the model pulled. The server checks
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
the limit with it. As with every AI, a timeout, an error or an illegal move is logged and the rule-based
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
Python DP and the rule-based player with moves exported from Python, replay the
8,192 evaluation seeds for both, check the value the DP gives any move, check the
rules on the domain model, rebuild stored games after a restart, check the
decision time limit and fallback, talk to a fake Ollama, and play full games
through the HTTP API. They need about 2 GB of memory and take about a minute.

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
Python DP, and the one in `server/src/test/resources/rule-based/` from the Python
rule-based player. Regenerate them after changing the Python rules or DP.

```sh
uv run --no-sync python server/scripts/export_mean_dp_fixture.py
uv run --no-sync python server/scripts/export_rule_based_fixture.py
```

## Measure the LLM

The `evaluateLlm` task compares a policy with the average DP and writes one CSV
row per decision: the move, the DP's move, the expected points the move gives up
(regret), its status and time. `games` plays solo games on the given seeds.
`states` asks about every state the average DP reaches on the seeds, without
playing the answers. A stopped run resumes where it left off. Pass `mean-dp` or
`rule-based` instead of a model name to measure the server's own policies.

```sh
server/gradlew -p server evaluateLlm --args="games 2000001 64 $PWD/artifacts/llm-baseline/qwen3-8b.csv qwen3:8b"
server/gradlew -p server evaluateLlm --args="states 2900001 100 $PWD/artifacts/llm-baseline/qwen3-8b.csv qwen3:8b 30000 2000"
server/gradlew -p server evaluateLlm --args="summary $PWD/artifacts/llm-baseline/qwen3-8b.csv"
```

The `json` mode writes the table the monitoring page shows from several CSV files.

```sh
server/gradlew -p server evaluateLlm --args="json $PWD/docs/analysis/llm-baseline/summary.json $PWD/artifacts/llm-baseline/mean-dp.csv $PWD/artifacts/llm-baseline/rule-based.csv $PWD/artifacts/llm-baseline/qwen3-8b.csv"
```

## Development

The Python package holds the rules, the average DP and the generator of DP
training data. Install uv, then run these commands from the repository root. uv
installs the Python version in `.python-version` when it is missing.

```sh
uv sync --locked --managed-python
uv run --no-sync ruff check .
uv run --no-sync ruff format --check .
uv run --no-sync pytest
```

On the Dell Ubuntu server, use `~/.local/bin/uv` if a non-interactive SSH shell
doesn't have uv on its path. Install from the same checkout and lockfile.

The [DP dataset](docs/scorecard-dataset.md) lists each state's legal moves with
their expected totals. Generate it into a new directory.

```sh
uv run --no-sync python -m yacht_dice.generate_dataset --seed 2301 --output artifacts/dp-dataset-128-repro
```

MLX stays in the optional `train-mlx` extra for Apple silicon, for the
fine-tuning to come. Keep checkpoints under `artifacts/`.
