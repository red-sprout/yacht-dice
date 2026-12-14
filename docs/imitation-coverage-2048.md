# DP 모방 학습의 Scorecard 범위 512개와 2,048개 비교

같은 학습 예산에서 Scorecard를 2,048개로 늘리자 validation regret은 **0.587점에서 0.418점**으로 줄었습니다. 새 시드 8,192판의 평균 총점은 **160.64점에서 169.77점**으로 올랐습니다.

## 비교 조건

2,048개 학습 집합은 기존 512개의 모든 행동 행에 Scorecard 1,536개를 추가한 집합입니다. 기존 512개 학습 행의 내용과 순서가 같고, validation과 test의 압축 파일과 SHA-256도 같습니다.

| Train 집합 | Scorecard | 고유 빈 칸 mask | 고유 굴림 | 결정 상태 | 행동 행 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 512개 반복 | 512 | 510 | 166 | 24,576 | 407,788 |
| 2,048개 확장 | 2,048 | 2,046 | 166 | 98,304 | 1,629,276 |

두 조건에 같은 40개 feature, 두 hidden layer, Adam 설정과 학습 시드 100, 101, 102를 적용했습니다. 각 시드에서 batch size 1,024로 **10,000회 갱신**, 즉 **10,240,000행**을 사용했습니다. 512개 조건은 직전 실험에서 이 조건으로 학습하고 저장한 가중치를 재사용했습니다. 두 조건 모두 10,000번째 갱신 직후의 가중치를 사용했습니다.

추가한 Scorecard는 빈 칸이 3개에서 9개인 상태에 속합니다. 고유 굴림은 166종으로 같고 학습에 사용한 총 행 수도 같으므로, 512개 조건은 원본 행 하나를 평균 약 25회, 2,048개 조건은 약 6회 사용했습니다.

## 검증과 12턴 평가

이전에 평가하지 않은 `1700001..1708192` 시드에서 모델당 8,192판을 진행했습니다. 여섯 모델에 같은 주사위 난수표를 적용했습니다. 게임마다 세 학습 시드의 평균을 구해 조건 간 점수를 짝지었고, paired bootstrap 95% 구간은 게임 단위로 복원 추출해 계산했습니다. 이 구간은 세 학습 시드를 고정했을 때 게임 난수에서 생기는 차이를 나타냅니다.

| 학습 시드 | validation regret 512개 | validation regret 2,048개 | 12턴 평균 512개 | 12턴 평균 2,048개 | 점수 차이 |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | 0.581 | 0.411 | 156.90 | 169.91 | +13.01 |
| 101 | 0.566 | 0.411 | 162.68 | 169.14 | +6.46 |
| 102 | 0.615 | 0.434 | 162.35 | 170.25 | +7.91 |
| 평균 | 0.587 | 0.418 | 160.64 | 169.77 | +9.12 |

2,048개 조건과 512개 조건의 평균 총점 차이는 +9.12점이며 paired 95% 구간은 [+8.66, +9.59]점입니다. 평균 1점 이상과 구간 하한 0 초과라는 기준을 통과했습니다. 세 시드 평균으로 2,048개 조건이 더 높은 게임은 5,419판, 같은 게임은 46판, 낮은 게임은 2,727판이었습니다. 두 조건 모두 불법 행동은 0건입니다.

test regret은 0.773점에서 0.607점으로 줄었습니다. 기존 `expected`의 같은 시드 평균은 156.00점입니다. 전체 DP의 이론 기대 점수 190.0415점과 2,048개 모델의 표본 평균 차이는 20.27점입니다.

2,048개 조건의 최저 검증 손실은 세 시드 모두 마지막 500회 갱신 안에서 나왔습니다. 다음 실험은 이 데이터와 모델을 고정하고 10,000회와 20,000회 갱신을 비교해 학습 시간을 늘릴 때의 효과를 측정합니다. [10,000회와 20,000회 비교](imitation-steps-2048.md)

## 재현

기존 [512개 데이터와 학습 결과](imitation-coverage.md)를 사용합니다. 2,048개 데이터와 새 가중치를 만들고 새 시드로 평가합니다.

```sh
uv run --no-sync python -m yacht_dice.generate_dataset --train-scorecards 2048 \
  --output artifacts/dp-dataset-2048-repro
uv run --no-sync python -m yacht_dice.train_imitation --steps 10000 \
  --dataset artifacts/dp-dataset-2048-repro --output artifacts/dp-coverage-2048-repro
uv run --no-sync python -m yacht_dice.evaluate_coverage \
  --small-dataset artifacts/dp-dataset-512 --large-dataset artifacts/dp-dataset-2048-repro \
  --small-run artifacts/dp-coverage-512 --large-run artifacts/dp-coverage-2048-repro \
  --first-seed 1700001 > artifacts/dp-coverage-2048-repro/comparison.json
```

평가 코드는 커밋 `c475559`에 있습니다. 실제 실행 파일은 `artifacts/dp-dataset-2048/`과 `artifacts/dp-coverage-2048/`에 남깁니다. `training.json`에는 seed별 학습과 검증 기록, `comparison.json`에는 게임별 총점과 조건 간 차이가 있습니다.
