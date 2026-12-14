"""Summarize paired scores and plot the published DP comparison."""

import csv
import gzip
import io
import json
import math
import sys
from pathlib import Path

import matplotlib
import numpy as np

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib import font_manager
from matplotlib.ticker import PercentFormatter

ROOT = Path("artifacts/yacht-dp-comparison")
OUT = Path(__file__).resolve().parent
FIGURES = OUT.parent.parent / "figures"

ACCENT = "#244d75"
NEUTRAL = "#626d78"
MUTED = "#a4abb2"
OBJECTIVES = {"mean": "mean-dp", "250": "250-dp", "280": "280-dp"}

POLICIES = {
    "expected": ("기대 점수 기준선", "-."),
    "last-reroll-v1": ("Last-reroll v1", (0, (1, 2))),
    "last-reroll-4h": ("Last-reroll 4시간", (0, (6, 2, 1, 2))),
    "imitation-20000": ("DP 모방 2만 회", (0, (3, 2))),
    "imitation-40000": ("DP 모방 4만 회", (0, (8, 3))),
    "imitation-80000": ("DP 모방 8만 회", (0, (3, 1, 1, 1))),
    "mean-dp": ("평균 DP", "-"),
    "250-dp": ("250점 DP", "--"),
    "280-dp": ("280점 DP", ":"),
}
CATEGORY_LABELS = {
    "YACHT": "요트",
    "FIVES": "펜타",
    "TWOS": "듀얼",
    "FOUR_OF_A_KIND": "포커",
    "FULL_HOUSE": "풀 하우스",
}


def read_scores(filename):
    with (ROOT / filename).open(newline="") as stream:
        rows = list(csv.DictReader(stream))
    return {key: np.array([int(row[key]) for row in rows]) for key in rows[0]}


def wilson(hits, size):
    z = 1.959963984540054
    rate = int(hits) / size
    d = 1 + z**2 / size
    midpoint = (rate + z**2 / (2 * size)) / d
    radius = z * math.sqrt(rate * (1 - rate) / size + z**2 / (4 * size**2)) / d
    return max(0.0, midpoint - radius), min(1.0, midpoint + radius)


def paired_intervals(values):
    rng = np.random.default_rng(903114)
    samples = [
        values[rng.integers(len(values), size=(100, len(values)))].mean(axis=1)
        for _ in range(100)
    ]
    return np.quantile(np.concatenate(samples), (0.025, 0.975), axis=0).T


def grouping(raw, key):
    if key in raw:
        return raw[key][:, None]
    return np.column_stack([raw[f"{key}-{seed}"] for seed in (100, 101, 102)])


def summarize(raw, exact):
    groups = {
        key: grouping(raw, key)
        for key in (
            *POLICIES,
            *(
                f"imitation-{step}-{seed}"
                for step in (20000, 40000, 80000)
                for seed in (100, 101, 102)
            ),
        )
    }
    columns = []
    for group in groups.values():
        columns.extend(
            [
                group.mean(axis=1),
                (group >= 250).mean(axis=1),
                (group >= 280).mean(axis=1),
            ]
        )
    matrix = np.column_stack(columns)
    intervals = paired_intervals(matrix)
    results = {}
    for index, (name, group) in enumerate(groups.items()):
        value = {
            "size": int(group.size),
            "mean": float(group.mean()),
            "mean_ci": intervals[3 * index].tolist(),
            "quantiles": dict(
                zip(
                    ("p50", "p90", "p99"),
                    np.quantile(
                        group, [0.5, 0.9, 0.99], method="inverted_cdf"
                    ).tolist(),
                    strict=True,
                )
            ),
        }
        for j, threshold in enumerate((250, 280), 1):
            hits = int((group >= threshold).sum())
            ci = (
                wilson(hits, len(group))
                if group.shape[1] == 1
                else (0, wilson(0, len(group))[1])
                if hits == 0
                else intervals[3 * index + j].tolist()
            )
            value[str(threshold)] = {"hits": hits, "rate": hits / group.size, "ci": ci}
        results[name] = value

    baseline = matrix[:, 3 * list(groups).index("mean-dp") :][:, :3]
    differences = {}
    for name in ("250-dp", "280-dp"):
        candidate = matrix[:, 3 * list(groups).index(name) :][:, :3]
        delta = candidate - baseline
        differences[name] = dict(
            zip(
                ("mean", "250", "280"),
                [
                    {"difference": float(x), "paired_ci": interval.tolist()}
                    for x, interval in zip(
                        delta.mean(axis=0), paired_intervals(delta), strict=True
                    )
                ],
                strict=True,
            )
        )
    return {
        "first_seed": int(raw["seed"][0]),
        "last_seed": int(raw["seed"][-1]),
        "games_per_checkpoint": len(raw["seed"]),
        "policies": results,
        "differences_from_mean_dp": differences,
        "analytic_dp": exact["analytic"],
        "dp_validation": exact["checks"],
        "example_seed_count": exact["example_seed_count"],
        "examples": exact["examples"],
        "checkpoint_hashes": json.loads((ROOT / "checkpoint-hashes.json").read_text()),
    }


def setup_style():
    fonts = (
        Path("/System/Library/Fonts/Supplemental/AppleGothic.ttf"),
        Path("/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc"),
    )
    path = next((path for path in fonts if path.is_file()), None)
    if path is None:
        raise FileNotFoundError(
            "Install AppleGothic or Noto Sans CJK to render the Korean labels."
        )
    font_manager.fontManager.addfont(path)
    plt.rcParams.update(
        {
            "font.family": font_manager.FontProperties(fname=path).get_name(),
            "font.size": 11,
            "axes.unicode_minus": False,
            "text.color": "#1e293b",
            "axes.labelcolor": "#334155",
            "xtick.color": "#475569",
            "ytick.color": "#475569",
        }
    )


def tidy(ax, axis="y"):
    ax.set_axisbelow(True)
    ax.grid(axis=axis, color="#e2e8f0", linewidth=0.75)
    ax.spines[["top", "right", "left"]].set_visible(False)
    ax.spines["bottom"].set_color("#cbd5e1")
    ax.tick_params(length=0, pad=6)


def save(fig, name):
    fig.savefig(
        FIGURES / name, dpi=170, facecolor="white", bbox_inches="tight", pad_inches=0.18
    )
    plt.close(fig)


def distribution(raw):
    fig, axes = plt.subplots(1, 2, figsize=(11, 4.7), layout="constrained")
    for ax, low, high in zip(axes, (40, 220), (300, 292), strict=True):
        tidy(ax)
        x = np.arange(low, high + 1)
        for name, (label, line) in POLICIES.items():
            highlight = name.endswith("-dp")
            color = ACCENT if highlight else MUTED
            scores = np.sort(grouping(raw, name).ravel())
            survival = (len(scores) - np.searchsorted(scores, x)) / len(scores)
            if low == 220:
                survival = np.where(survival > 0, survival, np.nan)
            ax.step(
                x,
                survival,
                where="post",
                color=color,
                ls=line,
                lw=2 if highlight else 1.1,
                label=label,
            )
        for threshold in (250, 280):
            ax.axvline(threshold, lw=0.9, color="#8b96a3", ls="--")
        ax.set_xlim(low, high)
        ax.set_xlabel("최종 점수")
    axes[0].set(title="전체 점수 분포", ylabel="이 점수 이상 달성한 비율", ylim=(0, 1))
    axes[1].set(title="고점 구간 확대", yscale="log", ylim=(0.000075, 0.35))
    for ax in axes:
        ax.yaxis.set_major_formatter(
            PercentFormatter(1, decimals=None if ax is axes[0] else 2)
        )
    axes[1].legend(
        loc="lower left", fontsize=8.5, frameon=True, ncols=1, framealpha=0.95
    )
    fig.suptitle("같은 주사위 난수표 8,192개로 비교", x=0.075, ha="left", fontsize=16)
    save(fig, "dp-objective-score-distribution.png")


def comparison(results):
    fig, axes = plt.subplots(
        1,
        3,
        figsize=(12, 4.5),
        sharey=True,
        layout="constrained",
        gridspec_kw={"width_ratios": (1.1, 1, 1)},
    )
    for ax, metric, title in zip(
        axes,
        ("mean", "250", "280"),
        ("평균 총점", "250점 이상", "280점 이상"),
        strict=True,
    ):
        tidy(ax, "x")
        for index, key in enumerate(POLICIES):
            color = ACCENT if key == OBJECTIVES[metric] else NEUTRAL
            values = results[key]
            value = values["mean"] if metric == "mean" else values[metric]["rate"] * 100
            lo, hi = (
                values["mean_ci"]
                if metric == "mean"
                else [p * 100 for p in values[metric]["ci"]]
            )
            pos = len(POLICIES) - index - 1
            ax.hlines(pos, lo, hi, color=color, linewidth=2)
            ax.scatter(
                value,
                pos,
                color=color,
                marker="s" if key == OBJECTIVES[metric] else "o",
                s=32,
                zorder=3,
            )
            ax.annotate(
                f"{value:.2f}" if metric == "mean" else percent_label(value),
                (hi, pos),
                xytext=(5, 0),
                textcoords="offset points",
                va="center",
                fontsize=9,
                color=color,
            )
        ax.set_title(title, fontsize=13)
        ax.set_ylim(-0.65, len(POLICIES) - 0.32)
    axes[0].set_xlim(150, 199)
    axes[1].set_xlim(0, 11.5)
    axes[2].set_xlim(0, 0.84)
    axes[0].set_yticks(range(len(POLICIES)), [x[0] for x in POLICIES.values()][::-1])
    axes[0].set_xlabel("점")
    for ax in axes[1:]:
        ax.set_xlabel("달성 비율 (%)")
    fig.suptitle("평균 총점과 목표 달성률 (95% 구간)", x=0.09, ha="left", fontsize=16)
    save(fig, "dp-objective-results.png")


def percent_label(value):
    """Keep three decimals below 1% so small rates stay distinguishable."""
    return f"{value:.3f}%" if 0 < value < 1 else f"{value:.2f}%"


def action_label(action):
    if action["kind"] == "record":
        return f"{CATEGORY_LABELS[action['category']]} 기록"
    hold = ", ".join(map(str, action["held"]))
    return f"{hold} 남기기" if hold else "모두 다시 굴리기"


def examples(data):
    keys = ("record_or_reroll", "record_category", "250_or_280")
    fig, axes = plt.subplots(len(keys), 2, figsize=(10, 8.6), layout="constrained")
    for row, key in enumerate(keys):
        case = data[key]
        actions = case["actions"]
        for ax, target in zip(axes[row], (250, 280), strict=True):
            tidy(ax, "x")
            percentages = [
                100 * action[f"target_{target}_best_continuation"] for action in actions
            ]
            for index, (action, value) in enumerate(
                zip(actions, percentages, strict=True)
            ):
                names = action["chosen_by"]
                highlight = OBJECTIVES[str(target)] in names
                color = ACCENT if highlight else NEUTRAL
                ax.hlines(index, 0, value, color=color, lw=3, alpha=0.7)
                ax.scatter(
                    value,
                    index,
                    color=color,
                    marker="s" if highlight else "o",
                    s=50,
                    zorder=3,
                )
                ax.annotate(
                    percent_label(value),
                    (value, index),
                    xytext=(7, 0),
                    textcoords="offset points",
                    va="center",
                    color=color,
                )
            ax.set_xlim(-0.02 * max(percentages + [1]), max(percentages + [1]) * 1.25)
            ax.set_ylim(len(actions) - 0.45, -0.55)
            ax.set_yticks(
                range(len(actions)),
                [
                    f"{action_label(action)}\n"
                    f"{', '.join(POLICIES[name][0] for name in action['chosen_by'])}\n"
                    f"기대 총점 {action['mean_dp_final_score']:.2f}점"
                    for action in actions
                ]
                if target == 250
                else [""] * len(actions),
            )
            dice = " ".join(map(str, case["dice"]))
            title = (
                f"시드 {case['seed']}, {case['turn']}턴, 주사위 {dice}"
                if target == 250
                else ""
            )
            ax.set_title(
                f"{title}\n{target}점 이상 확률 (%)"
                if title
                else f"{target}점 이상 확률 (%)",
                loc="left",
                pad=8,
                fontsize=11,
            )
    fig.suptitle(
        "평균 DP와 목표 점수 DP의 선택이 갈린 세 장면", x=0.14, ha="left", fontsize=16
    )
    save(fig, "dp-objective-decisions.png")


def main():
    if "--figures-only" in sys.argv:
        # Redraw from the published summary and scores without rewriting them.
        with gzip.open(OUT / "scores.csv.gz", "rt", newline="") as stream:
            rows = list(csv.DictReader(stream))
        raw = {key: np.array([int(row[key]) for row in rows]) for key in rows[0]}
        summary = json.loads((OUT / "summary.json").read_text())
        setup_style()
        distribution(raw)
        comparison(summary["policies"])
        examples(summary["examples"])
        return
    raw = read_scores("dp.csv")
    models = read_scores("models.csv")
    assert np.array_equal(raw["seed"], models.pop("seed"))
    raw.update(models)
    summary = summarize(raw, json.loads((ROOT / "dp.json").read_text()))
    (OUT / "summary.json").write_text(json.dumps(summary, indent=2) + "\n")
    with (
        (OUT / "scores.csv.gz").open("wb") as binary,
        gzip.GzipFile(filename="", fileobj=binary, mode="wb", mtime=0) as compressed,
        io.TextIOWrapper(compressed, encoding="utf-8", newline="") as stream,
    ):
        writer = csv.writer(stream, lineterminator="\n")
        writer.writerow(raw)
        writer.writerows(zip(*raw.values(), strict=True))
    setup_style()
    distribution(raw)
    comparison(summary["policies"])
    examples(summary["examples"])


if __name__ == "__main__":
    main()
