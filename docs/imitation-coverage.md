# DP 모방 학습의 Scorecard 범위 비교

같은 학습 예산에서 Scorecard를 128개에서 512개로 늘리자, 세 시드의 평균 validation regret이 **0.852점에서 0.587점**으로 줄었습니다. 별도 8,192판의 평균 총점은 **154.03점에서 160.78점**으로 늘었습니다.

## 비교 조건

512개 조건에는 기존 Scorecard 128개의 행동 행을 모두 넣고 Scorecard 384개를 추가했습니다. 두 조건의 검증 및 테스트 파일은 바이트 단위로 같으며, 각 집합에 1,536개 결정 상태를 담고 있습니다.

| Train 집합 | Scorecard | 고유 빈 칸 mask | 고유 굴림 | 결정 상태 | 행동 행 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 128개 반복 | 128 | 126 | 166 | 6,144 | 101,352 |
| 512개 확장 | 512 | 510 | 166 | 24,576 | 407,788 |

모델은 두 조건 모두 기존의 40개 feature, 128개 뉴런씩 두 hidden layer, 상태별 DP 최선으로 중심화한 Target을 사용했습니다. Adam의 learning rate는 0.001입니다. 시드 100, 101, 102를 두 조건에서 각각 짝지어 새로 초기화했습니다. 시드당 batch size 1,024로 10,000번 갱신해 행동 행 **10,240,000개**를 학습에 사용했습니다. 한 permutation에서 남은 행은 다음 permutation과 이어서 처리했습니다. 행별 가중치는 후보 수와 관계없이 상태별 총 가중치가 같도록 정했습니다.

같은 학습 step에서 비교하기 위해 실제 게임에는 10,000번째 갱신 직후의 가중치를 사용했습니다. Validation은 250 step마다 기록했고 최저 손실의 가중치도 별도로 남겼습니다.

| 학습 시드 | 128개 마지막 검증 손실 | 512개 마지막 검증 손실 | 감소 |
| ---: | ---: | ---: | ---: |
| 100 | 0.861 | 0.581 | 0.280 |
| 101 | 0.880 | 0.566 | 0.314 |
| 102 | 0.814 | 0.615 | 0.200 |
| 평균 | 0.852 | 0.587 | 0.264 |

두 집합에 들어간 주사위 histogram의 전체 종류는 같습니다. 같은 굴림 종류를 더 많은 Scorecard와 조합했습니다. 빈 칸이 1개, 11개, 12개인 Scorecard 수는 두 조건에서 같으며, 추가된 Scorecard는 빈 칸이 2개에서 10개인 구간에 들어갔습니다.

## 별도 12턴 평가

최종 시드 `1600001..1608192`에서 각 모델이 8,192판을 플레이했습니다. 여섯 모델에 같은 주사위 난수표를 적용했습니다. 게임마다 동일 조건의 세 학습 시드 점수를 평균 낸 뒤, 두 조건의 차이를 구했습니다. Paired 95% 구간은 이 게임 단위 차이를 10,000회 복원 추출해 계산했습니다. 이 구간은 세 학습 시드를 고정했을 때 게임 난수로 생기는 불확실성을 나타냅니다.

| 학습 시드 | 128개 평균 총점 | 512개 평균 총점 | 차이 |
| ---: | ---: | ---: | ---: |
| 100 | 153.66 | 157.02 | +3.36 |
| 101 | 155.72 | 162.86 | +7.13 |
| 102 | 152.71 | 162.47 | +9.75 |
| 세 시드 평균 | 154.03 | 160.78 | +6.75 |

평균 개선 폭의 paired bootstrap 95% 구간은 [+6.27, +7.21]점입니다. 같은 게임의 세 시드 평균을 비교하면 512개 조건이 5,039판에서 높았고, 40판에서 같았으며, 3,113판에서 낮았습니다. 두 조건 모두 불법 행동은 0건입니다.

가중치를 확정한 뒤 확인한 test regret도 1.075점에서 0.773점으로 줄었습니다. 같은 게임의 기존 `expected`는 평균 155.73점이었습니다. 512개 조건과 전체 DP의 이론 기댓값 190.0415점 사이의 추정 gap은 29.26점입니다.

다음 실험은 512개 반복 조건과 2,048개 확장 조건을 같은 학습 예산에 두고, validation regret과 12턴 평균의 추가 개선 폭을 측정하는 일입니다. [512개와 2,048개 비교](imitation-coverage-2048.md)

## 재현

```sh
uv run --no-sync python -m yacht_dice.generate_dataset --train-scorecards 512 \
  --output artifacts/dp-dataset-512-repro
uv run --no-sync python -m yacht_dice.train_imitation --steps 10000 \
  --dataset artifacts/dp-dataset-128 --output artifacts/dp-coverage-128-repro
uv run --no-sync python -m yacht_dice.train_imitation --steps 10000 \
  --dataset artifacts/dp-dataset-512-repro --output artifacts/dp-coverage-512-repro
uv run --no-sync python -m yacht_dice.evaluate_coverage \
  --small-dataset artifacts/dp-dataset-128 --large-dataset artifacts/dp-dataset-512-repro \
  --small-run artifacts/dp-coverage-128-repro --large-run artifacts/dp-coverage-512-repro \
  > artifacts/dp-coverage-512-repro/comparison.json
```

구현 커밋은 `50e6ccc`입니다. 실제 실행 결과는 `artifacts/dp-coverage-128/`과 `artifacts/dp-coverage-512/`에 있습니다. 각 디렉터리의 `training.json`은 학습 step, 총 노출 행 수, 검증 손실과 checkpoint 해시를 저장합니다. 512개 실행 디렉터리의 `comparison.json`에는 시드별 테스트 지표와 게임별 점수가 있습니다.
