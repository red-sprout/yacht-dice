"""Render the published training diagnosis from its saved evaluation logs."""

import json
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
from matplotlib import font_manager
from matplotlib.ticker import MultipleLocator

ROOT = Path("artifacts")
OUT = Path(__file__).resolve().parents[1] / "figures"
report = json.loads((ROOT / "training-diagnosis.json").read_text())
hold = json.loads((ROOT / "training-diagnosis-hold-all.json").read_text())
logs = [
    json.loads(line)
    for line in (ROOT / "last-reroll-4h-training.jsonl").read_text().splitlines()
]
logs = [row for row in logs if row.get("event") == "checkpoint"]

fonts = (
    Path("/System/Library/Fonts/Supplemental/AppleGothic.ttf"),
    Path("/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc"),
)
font = next((path for path in fonts if path.is_file()), None)
if font is None:
    raise FileNotFoundError("Install AppleGothic or Noto Sans CJK for Korean labels.")
font_manager.fontManager.addfont(font)
plt.rcParams.update(
    {
        "font.family": font_manager.FontProperties(fname=font).get_name(),
        "font.size": 12,
        "axes.titleweight": "normal",
        "axes.unicode_minus": False,
        "text.color": "#1e293b",
        "axes.labelcolor": "#334155",
        "xtick.color": "#475569",
        "ytick.color": "#475569",
    }
)

ACCENT = "#244d75"
NEUTRAL = "#59636d"
GRAY = "#8b949d"
INK = "#22344a"
GRID = "#dce4eb"


def style(ax):
    ax.set_axisbelow(True)
    ax.grid(axis="y", color=GRID)
    ax.spines[["top", "right", "left"]].set_visible(False)
    ax.spines["bottom"].set_color(GRID)
    ax.tick_params(length=0, pad=7)


def finish(fig, filename):
    fig.savefig(
        OUT / filename, dpi=170, facecolor="white", bbox_inches="tight", pad_inches=0.22
    )
    plt.close(fig)


fig, ax = plt.subplots(figsize=(9, 4.0), layout="constrained")
style(ax)
start = report["checkpoints"]["last-reroll-v1"]["validation"]["regret_points"]
final = report["checkpoints"]["last-reroll-4h"]["validation"]["regret_points"]
end = report["logged_regret"]["final"]["training_seconds"] / 3600
best = report["logged_regret"]["lowest_periodic_save"]
ax.plot(
    [row["training_seconds"] / 3600 for row in logs],
    [row["validation_regret"] for row in logs],
    color=GRAY,
    lw=0.8,
    alpha=0.68,
    label="1분마다 저장한 값",
)
ax.plot(
    [0.5, 1.5, 2.5, 3.5],
    report["logged_regret"]["mean_per_hour"],
    marker="o",
    color=ACCENT,
    lw=2.5,
    label="1시간 단위 평균",
)
ax.axhline(start, color=NEUTRAL, ls="--", lw=1.0, label="학습 전 0.1181점")
ax.scatter(
    [best["training_seconds"] / 3600, end],
    [best["validation_regret"], final],
    color=[ACCENT, NEUTRAL],
    s=44,
    zorder=4,
)
ax.annotate(
    "37분  0.0393",
    (best["training_seconds"] / 3600, best["validation_regret"]),
    (12, -2),
    textcoords="offset points",
    ha="left",
    va="center",
    color=ACCENT,
)
ax.annotate(
    "종료  0.2415",
    (end, final),
    (-4, 10),
    textcoords="offset points",
    ha="right",
    va="bottom",
    color=NEUTRAL,
)
ax.set(
    xlim=(-0.03, 4.08),
    ylim=(0, max(row["validation_regret"] for row in logs) + 0.018),
    xlabel="누적 학습 시간",
    ylabel="Validation regret (점)",
)
ax.set_xticks(range(5), [f"{hour}시간" for hour in range(5)])
ax.yaxis.set_major_locator(MultipleLocator(0.05))
ax.set_title("같은 데이터로 4시간 더 학습한 결과", loc="left", pad=14)
ax.legend(loc="upper left", frameon=False, fontsize=10, ncols=1)
finish(fig, "training-regret-over-time.png")


def labeled_values(ax, x, values, colors):
    for index, value, color in zip(x, values, colors, strict=True):
        ax.text(
            index,
            value + 0.009,
            f"{value:.3f}",
            ha="center",
            va="bottom",
            color=color,
            fontsize=11,
        )


fig, (left, right) = plt.subplots(1, 2, figsize=(10, 4.0), layout="constrained")
fig.set_constrained_layout_pads(w_pad=0.10, h_pad=0.10)
for ax in (left, right):
    style(ax)
    ax.set(ylim=(0, 0.3), ylabel="Validation regret (점)")
    ax.yaxis.set_major_locator(MultipleLocator(0.05))
trials = report["trials"]
size_results = [
    trials[key]["mean_validation_regret"] for key in ("fresh_half", "fresh_full")
]
left.bar([0, 1], size_results, color=[GRAY, ACCENT], width=0.48)
labeled_values(left, [0, 1], size_results, [INK, ACCENT])
left.set_xticks([0, 1], ["굴림 101종", "굴림 202종"])
left.set_title("학습에 넣은 굴림 수", loc="left", pad=12)
for offset, color, label, suffix, hatch in (
    (-0.17, ACCENT, "학습률 0.002", "same_lr", ""),
    (0.17, NEUTRAL, "학습률 0.0002", "lower_lr", "//"),
):
    pos = np.array([0, 1]) + offset
    values = [
        trials[f"continue_{model}_{suffix}"]["mean_validation_regret"]
        for model in ("v1", "4h")
    ]
    right.bar(pos, values, width=0.27, label=label, color=color, hatch=hatch)
    labeled_values(right, pos, values, [color, color])
right.set_xticks([0, 1], ["시작 가중치에서", "4시간 가중치에서"])
right.set_title("추가 학습의 학습률", loc="left", pad=12)
right.legend(loc="upper left", frameon=False, fontsize=9)
finish(fig, "training-controls.png")


fig, (left, right) = plt.subplots(1, 2, figsize=(10, 4.0), layout="constrained")
fig.set_constrained_layout_pads(w_pad=0.10, h_pad=0.10)
for ax in (left, right):
    style(ax)
    ax.set_xticks([0, 1], ["시작 모델", "4시간 모델"])
    ax.set_xlim(-0.26, 1.26)
left.set(ylim=(0, 0.3), ylabel="Validation regret (점)")
left.yaxis.set_major_locator(MultipleLocator(0.05))
left.set_title("검증 굴림 50종", loc="left", pad=12)
right.set(ylim=(153, 159), ylabel="게임 평균 총점")
right.yaxis.set_major_locator(MultipleLocator(1))
right.set_title("새 시드 512판", loc="left", pad=12)
for idx, stem in enumerate(("last-reroll-v1", "last-reroll-4h")):
    result = hold[stem]
    for ax, before, after, dy, fmt in (
        (
            left,
            "validation_regret",
            "validation_regret_with_exact_keep_all",
            0.009,
            ".3f",
        ),
        (right, "game_mean", "game_mean_with_exact_keep_all", 0.19, ".2f"),
    ):
        x = [idx - 0.13, idx + 0.13]
        y = [result[before], result[after]]
        ax.plot(x, y, color=GRAY, lw=1.25, zorder=2)
        for xpos, ypos, c, marker, label in zip(
            x,
            y,
            [NEUTRAL, ACCENT],
            ["o", "s"],
            ["모델 예측", "규칙으로 계산"],
            strict=True,
        ):
            ax.scatter(
                xpos,
                ypos,
                color=c,
                marker=marker,
                s=47,
                zorder=3,
                label=label if idx == 0 else None,
            )
            ax.text(
                xpos,
                ypos + dy,
                format(ypos, fmt),
                color=c,
                ha="center",
                va="bottom",
                fontsize=10,
            )
left.legend(loc="upper left", frameon=False, fontsize=9)
finish(fig, "keep-all-score-experiment.png")
