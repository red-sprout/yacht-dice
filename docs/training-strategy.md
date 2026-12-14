# Yacht Dice 학습 전략

2026년 12월 14일, 코드 기준 `012a4a7`

현재 규칙에서 최적 정책의 기대 점수는 **190.0415점**입니다. 같은 주사위 난수를 준 2,048판에서 가장 좋은 기존 가중치 `last-reroll-v1`은 **157.22점**으로, 추정 Optimality Gap은 **32.82점**입니다. 4시간 추가 학습 모델은 **154.04점**에 그쳤습니다. v1을 기준 모델로 보존하고, 첫 실험에서는 **마지막 재굴림에서 실제로 기록할 수 있는 모든 항목을 비교**합니다. 그다음 전체 게임 DP를 정책으로 연결하고, 신경망 학습은 DP를 모방할 때 시작합니다.

## 현재 모델과 학습 이력

| 항목 | 확인 결과 |
| --- | --- |
| 알고리즘 | Supervised Regression. 정확히 계산한 한 번의 재굴림 기대 점수를 MSE로 학습 |
| Network | 입력 24개, hidden layer 128개씩 두 층, 출력 1개의 MLP. 두 hidden layer에 ReLU, 출력은 Linear. Float32, 학습 파라미터 19,841개 |
| State Representation | 현재 주사위 histogram 6개와 보관 후보 histogram 6개를 각각 5로 나눈 뒤 목표 Category one-hot 12개를 연결. 입력 한 행은 상태와 행동의 쌍. 빈 항목 mask, 상단 합계, 남은 재굴림은 모델 입력에서 제외 |
| Action Space | 현재 histogram $d$에서 각 눈의 보관 개수는 $0 \le h_i \le d_i$. 후보 수는 $\prod_i(d_i+1)$, 6개에서 32개. 전부 보관하면 재굴림 없이 빈 항목을 기록 |
| 학습 Target | 목표 항목 $c$의 최종 점수 기댓값을 50으로 나눈 scalar. 보너스와 다음 턴의 가치는 제외. Online Reward, Discount, Bootstrapping 없이 계산 |
| 게임 정책 | 첫 재굴림, 마지막 재굴림의 목표 항목, 실제 기록 항목은 `expected_move`가 처리. MLP는 마지막 재굴림의 보관 후보만 채점. 실제 기록 때는 목표 Category를 바꿀 수 있음 |
| Dataset | 주사위 5개의 histogram 252종. Seed `2301`로 histogram 자체를 202종 train, 50종 validation으로 분할. Train 42,432행, validation 9,984행과 600개 결정. 학습은 행마다, validation regret은 결정마다 동일 가중치 |
| Optimizer | Adam, learning rate `0.002`, bias correction 사용. 설치된 MLX 0.32.5의 기본값 $\beta_1=0.9$, $\beta_2=0.999$, $\epsilon=10^{-8}$. Gradient clipping, Weight decay, Dropout, LR schedule 설정 없음 |

$m=5-\sum_i h_i$개를 다시 굴렸을 때 histogram $x$의 확률은 $P_m(x)=m!/(6^m\prod_i x_i!)$입니다. $m!/\prod_i x_i!$는 같은 histogram을 만드는 순서의 수입니다. 학습 Target은 $y(d,h,c)=\sum_x P_m(x)S_c(h+x)/50$이고, MSE는 batch에서 $(f_\theta(d,h,c)-y)^2$의 평균입니다. 추론은 가능한 $h$를 한 batch로 채점하고 가장 큰 출력을 고릅니다. 이 모델은 고정 Category의 한 턴 기대 점수를 예측합니다. 전체 게임의 $Q^*(s,a)$는 이후 모든 턴의 최적 플레이도 포함합니다. [기대 점수와 feature](../src/yacht_dice/expectations.py), [MLP와 추론](../src/yacht_dice/mlx_policy.py), [학습 코드](../src/yacht_dice/train_mlx.py)

| Run | 초기값 | Epoch | Gradient Step | Episode와 Environment Step | 기록된 루프 시간 |
| --- | --- | ---: | ---: | --- | ---: |
| `last-reroll` | 확인 불가 | 확인 불가 | 확인 불가 | 학습 이력 확인 불가 | 확인 불가 |
| `last-reroll-v1` | Seed 100, 새 가중치 | 40 | 1,680 | 각 0 | 0.2382초 |
| `last-reroll-4h` | v1 weights, 새 Adam, Seed 100 | 2,457,543 | 103,216,806 | 각 0 | 14,400.0012초 |

Batch size 1,024에서는 epoch마다 576행을 덧붙여 마지막 batch를 채우므로 42번 갱신합니다. 4시간 run의 Gradient Step은 checkpoint의 `optimizer.step`과 일치합니다. 학습 루프는 게임을 진행하지 않고 같은 dataset을 반복합니다. 저장 시간, 주기적 validation, 데이터 생성은 기록된 루프 시간 밖에 있습니다. 최초 compiled update 비용은 별도로 기록되지 않았습니다. 초기 `last-reroll`의 학습 시간과 조건은 원 run 로그, 실행 명령, 당시 commit이 있어야 확인할 수 있습니다. [학습 루프](../src/yacht_dice/train_mlx.py#L208), [기존 run 기록](implementation-status.md)

### 학습 곡선과 오류

v1의 validation regret은 초기 2.9866점에서 40 epoch 후 0.1181점으로 줄었습니다. v1은 중간 epoch 로그가 없어 이 두 점만 확인됩니다. 4시간 run은 1분에 0.0521점, 37분에 저장 로그 최저인 0.0393점, 종료 시 0.2415점을 기록했습니다. `state`는 최신 파일을 덮어쓰므로 37분 시점의 게임 점수는 확인할 수 없습니다. Train RMSE는 0.553점에서 0.268점으로 줄었지만 validation RMSE는 0.818점에서 0.958점으로 늘었습니다. 같은 202종을 반복하면서 본 굴림의 예측은 좋아지고, 보지 않은 굴림에서는 더 나쁜 보관을 골랐습니다.

![4시간 학습 중 validation regret](figures/training-regret-over-time.png)

기존 독립 512판에서도 4시간 모델은 v1보다 3.12점 낮았습니다. Paired bootstrap 95% CI는 [−5.48, −0.68]입니다. 이전 실험에서 train histogram을 101종에서 202종으로 늘리자 regret이 0.132에서 0.041로 줄었습니다. 같은 16,800 Gradient Step에서 learning rate만 10분의 1로 낮췄을 때는 두 시작 가중치 모두 regret이 올랐습니다.

가장 큰 오류는 목표가 풀하우스일 때 6이 다섯 개 나온 상태였습니다. 전부 보관하면 30점이고, 한 개를 다시 굴리면 기대 점수는 5점인데 4시간 모델은 재굴림을 골랐습니다. 전부 보관하는 후보만 규칙으로 채점하자 4시간 모델의 regret은 0.242에서 0.033으로 줄고 512판 평균은 2.29점 올랐습니다. 같은 변경으로 v1의 regret도 0.118에서 0.044로 줄었지만 게임 평균은 3.02점 떨어졌습니다. 보너스와 기록 항목 변경, 이후 턴이 전체 게임 점수에 영향을 주므로 배포 후보는 게임 총점으로 고릅니다. [진단 결과와 원본 로그 위치](mlx-training-diagnosis.md)

### 게임 규칙과 Action Masking

- 다섯 주사위, 턴당 최대 두 번의 재굴림, 12개 항목의 1회 기록, 0점과 빈칸 구분, 상단 63점부터 35점 보너스. Full House는 같은 눈 5개도 인정하고 Four of a Kind는 그 눈 네 개를 더하는 프로젝트 규칙. README의 Ruff와 pytest 검증에서 32개 테스트 통과. [규칙](v1-rules.md), [게임 구현](../src/yacht_dice/game.py), [점수 계산](../src/yacht_dice/rules.py)
- 현재 Action Masking은 유효 후보 열거 방식. 채운 Category는 `score_options()`와 `expected_move`에서 제외하고, 0점인 열린 칸은 포함. MLP에는 가진 주사위로 만들 수 있는 hold만 전달. 재굴림 횟수가 0이면 기록만 선택. Hold-all은 빈 재굴림 입력으로 보내지 않고 기록으로 변환. [정책 구현](../src/yacht_dice/agents.py#L69), [MLP 추론](../src/yacht_dice/mlx_policy.py#L39)
- 모든 크기 0~5의 roll histogram 확률을 순서가 있는 주사위 열거와 대조. 462개 hold와 상단 6개 Category에 대해 상단 합계 `0, 33, 57, 62, 63`에서 보너스 포함 기대 점수를 전수 계산과 비교해 일치 확인. 이는 즉시 보너스 산식의 검증. 이후 턴에서 보너스를 완성할 가치는 전체 DP에서 반영. [확률과 보너스 구현](../src/yacht_dice/expectations.py#L20), [보너스 기대값](../src/yacht_dice/agents.py#L47)

## Baseline과 평가

프로젝트 규칙을 그대로 쓴 진단 평가입니다. 2,048개 Seed `1100001..1102048`에서 각 정책에 동일한 난수표를 줬습니다. 각 게임에서 Python `random.Random(seed)`로 턴 12개, 굴림 단계 3개, 위치 5개 순서로 난수표를 생성했습니다. 어떤 정책이 재굴림을 생략해도 다른 턴의 첫 굴림은 같습니다. Random의 행동 RNG는 `seed ^ 0xA27A`로 별도 생성했습니다. Latency는 Mac에서 warm-up 후 측정한 정책 결정당 평균으로, 주사위 굴림과 점수표 갱신 시간은 빠져 있습니다.

| Policy | 결정 방법 | Mean | SD | p10, p50, p90 | ms/결정 | DP gap 추정 |
| --- | --- | ---: | ---: | --- | ---: | ---: |
| Random | 열린 기록 action과 31개 위치 재굴림 action에서 균등 추출. 재굴림이 끝나면 기록만 허용 | 39.16 | 12.36 | 25, 37, 55 | 0.020 | 150.88 |
| Greedy | 첫 굴림에서 점수와 즉시 보너스가 최대인 항목 기록. 동률은 Category 순서 | 77.62 | 20.15 | 54, 75, 105 | 0.015 | 112.42 |
| Rule-based | 기존 `heuristic`. 현재 상위 항목의 눈이나 최빈 눈 등을 보관 | 143.22 | 36.58 | 97, 141, 193 | 0.015 | 46.82 |
| One-step Expectation | 기존 `expected`. 목표 항목 하나와 한 번 굴릴 hold를 기대 점수와 즉시 보너스로 고름 | 156.29 | 34.61 | 115, 151, 203 | 0.025 | 33.75 |
| MLX 초기 | `last-reroll` | 153.76 | 34.78 | 110, 149, 201 | 0.091 | 36.29 |
| MLX v1 | `last-reroll-v1` | 157.22 | 34.64 | 115, 152, 204 | 0.092 | 32.82 |
| MLX 4h | `last-reroll-4h` | 154.04 | 33.49 | 115, 149, 200 | 0.091 | 36.00 |
| Full-game DP | 두 번의 재굴림, 모든 기록 선택, 남은 Scorecard의 최적 가치를 계산 | 190.0415 | 미측정 | 미측정 | 미측정 | 0 |

위 평가에서 v1은 `expected`보다 평균 0.93점 높았습니다. 같은 seed에서 점수 차이를 짝지은 bootstrap 95% CI는 [+0.34, +1.52]입니다. 332승, 257패, 1,459무로 전체 대비 Win Rate는 16.2%입니다. 4시간 모델은 v1보다 평균 3.18점 낮았고 95% CI는 [−3.92, −2.44]였습니다. 원래 CLI의 256판 평균은 v1 160.01점, 4시간 155.12점입니다. 기존 CLI는 같은 seed에서 시작한 뒤 각 정책이 서로 다른 수의 난수를 소비하므로, 위 난수표 평가와 점수 차이를 직접 합산할 수 없습니다. [기존 평가 구현](../src/yacht_dice/evaluate.py), [256판 결과](implementation-status.md#4시간-추가-학습)

### Dynamic Programming으로 190.0415점을 구하는 법

Scorecard의 빈 항목 집합을 $M$, 상단 합계를 $u=\min(63,\text{upper total})$, 현재 histogram을 $d$, 재굴림 횟수를 $r$로 둡니다. 하단 누적 점수는 이미 받은 상수이고, 63점 이후의 상단 점수는 다음 보너스에 영향을 주지 않습니다. 최대 $2^{12}\times64=262{,}144$개의 턴 시작 상태와 턴 안의 252개 histogram을 사용합니다. 상대의 행동은 내 상태나 보상에 영향을 주지 않습니다.

```text
F(M,u) = 다음 턴 첫 굴림 직전의 최적 추가 기대 점수
F(∅,u) = 0

record(c) = score(c,d) + 새로 넘긴 상단 보너스 + F(M−{c}, next_u)
G(d)      = max record(c), c ∈ M
V₀(d)     = G(d)
Vᵣ(d)     = max(G(d), maxₕ E[Vᵣ₋₁(h+X)])   r=1,2, h는 d의 proper sub-histogram
F(M,u)    = E[V₂(X₅)]
```

`next_u`는 상단 항목에서만 해당 점수를 더하고 63에서 자릅니다. 보너스는 $u<63$에서 $\text{next}_u=63$이 될 때 35점을 더합니다. `record`는 빈 항목을 줄이고 `reroll`은 $r$을 줄이므로, 빈 mask에서 시작해 역순으로 풀 수 있습니다. 구현에서 mask를 오름차순으로 순회하면 $M-\{c\}$가 먼저 계산됩니다. 각 단계의 기대값은 histogram 크기 5부터 0으로 내려가며 `E(h) = sum(E(h + e_i) for i=1..6) / 6`으로 구합니다. $e_i$는 눈 $i$가 한 개 추가되는 경우입니다. 재굴림 결과에 따라 기록 항목을 선택하므로 각 결과에서 `max`를 구한 뒤 평균합니다. 기존 `expected`는 재굴림 전에 Category 하나를 고릅니다. 다른 Yahtzee 규칙에도 같은 역산 원리를 적용할 수 있습니다. [Tom Verhoeff의 Solitaire Yahtzee 분석](https://www-set.win.tue.nl/~wstomv/misc/yahtzee/yahtzee-report-unfinished.pdf)

`rules.py`에서 점수표를 생성하고 Float64로 전 상태를 계산했습니다. 보너스를 넘는 순간 지급하는 방식과 게임 종료 시 한 번 지급하는 방식 모두 시작 상태에서 **190.041485547673**으로 일치했습니다. 한 항목만 남은 상태는 Multinomial 직접 열거와 맞췄습니다. Choice는 23.333333점, Sixes만 남고 상단 57점이면 45.367197점, 보너스를 이미 받았으면 추가 기대 점수 12.638889점입니다. M5 단일 CPU 실행에서 미리 만든 table 입력을 포함해 1.27초, peak RSS 약 3.6 MiB였습니다. 이 값들은 규칙 검증과 구현의 회귀 기준으로 씁니다. 190.0415점은 최적 **평균**이므로 개별 게임에서는 더 높은 점수가 나올 수 있습니다.

### 평가 운영 기준

1. Train과 validation에는 histogram 기준 분할을 사용합니다. 데이터 범위 실험은 3개 고정 split Seed `2301, 2302, 2303`과 각 split의 공통 train Seed `100, 101, 102`를 씁니다. DP imitation은 전체 상태를 무작위 행 단위로 흩뜨리는 대신 Scorecard와 roll 특성별로 validation 그룹을 만듭니다. 게임 Seed는 학습과 분리합니다. Paired bootstrap은 seed 단위 점수 차이를 10,000회 복원 추출합니다. 여러 모델을 같은 표에 비교할 때도 seed마다 짝을 유지합니다.
2. 기존 `700001..700256`은 회귀 검사, `900001..900512`와 이번 2,048판은 진단 기록으로 둡니다. 다음 실험은 tuning `1200001..1202048`, 최종 비교 `1300001..1308192`로 고정합니다. 한 게임의 난수표는 turn, roll stage, die position을 키로 사용합니다. 동일한 점수 규칙, 합법 행동, tie-break 순서와 warm-up 범위를 기록합니다. Random이나 Exploration에는 주사위와 별도 RNG를 사용합니다.
3. 그 seed의 게임 점수와 정책 ID를 남기고 **Mean Score와 Paired 95% CI**로 판정합니다. Score Distribution은 SD와 p10, p50, p90으로 보고, Win Rate는 무승부를 포함한 비율과 W/D/L을 함께 남깁니다. Gap은 $190.0414855-\bar S$로 계산합니다. Mean Score CI의 상한과 하한을 최적 기대 점수에서 각각 빼면 Gap의 하한과 상한을 얻습니다. 예컨대 v1의 32.82점은 표본 추정치입니다. 완성된 DP 정책은 같은 난수표로 완주시키고 평균의 95% CI에 190.0415점이 들어가는지 확인합니다.
4. 학습 run에는 Gradient Step, training wall time, 도달한 regret과 게임 점수, Gradient Norm을 기록합니다. RL 실험이 생기면 별도로 실제 Environment Step당 게임 점수, TD Loss와 masked Q-Value 분포를 기록합니다. 추론은 warmed decision latency p50과 p95, 별도로 end-to-end games/s를 기록합니다. DP나 supervised 방식에서는 모델에 들어간 고유 상태 수와 oracle label 생성 비용을 Sample Efficiency에 함께 표시합니다.

## 우선순위별 학습 실험

게임 총점의 승격 기준은 사전에 정한 대조군 대비 평균 **+1점 이상**, paired 95% CI 하한 **0 초과**입니다. 후보는 tuning seed에서 고르고, 확정한 정책만 최종 seed에서 한 번 평가합니다. 학습 실험은 세 Seed에서 반복해 초기값과 배치 순서의 영향을 확인하고, 검증 신호가 5회 연속 개선되지 않으면 중단합니다. 200 Gradient Step마다 validation을 확인하고, 선택한 checkpoint만 게임 단위로 평가합니다. 표에서 별도 기준이 있는 실험은 그 기준을 함께 적용합니다.

| 우선순위와 실험 | Hypothesis | Variable | Control | Budget | Metric | Success Criteria | Stop Criteria |
| --- | --- | --- | --- | --- | --- | --- | --- |
| P0. 마지막 재굴림의 기록 선택 | 굴린 뒤 빈 항목 전체에서 고르면 미리 정한 Category 하나보다 턴 가치를 더 잘 추정 | 마지막 재굴림에서만 보너스까지 포함한 기대 최대 기록 점수 | 기존 첫 재굴림, 기록 규칙, 난수표. `expected`와 v1 모두 비교 | 학습 0 step, CPU 1개. tuning 2,048판과 최종 8,192판 | Mean Score, paired CI, decision p95 | `expected` 대비 게임 승격 기준. v1을 교체하려면 v1에도 같은 기준 | 기존보다 합법 행동 위반이 한 번이라도 발생하거나 최종 기준 미달 |
| P1. Full-game DP | 빈 항목의 미래 가치까지 고려하면 항목을 너무 빨리 소모하는 결정을 줄임 | 먼저 두 번의 턴 내 lookahead, 이어서 continuation term 추가 | 동일한 상태, 점수 함수, transition, 후보, tie-break와 seed | 학습 0 step. Float64 CPU table 1개, 교차검증과 최종 8,192판 | 시작 기댓값, simulated Mean Score, latency, Gap | 190.0414855 재현, 평균 CI에 이 값 포함, 합법성 전수 및 rollout 검사 | 단일 항목 검산이나 Bellman 검산 실패 시 policy 비교 중단 후 산식 확인 |
| P2. Supervised Learning으로 DP 모방 | 작은 MLP가 최적 정책에 가까운 선택을 학습하고 policy table 조회의 대안이 됨 | DP의 legal action value를 회귀. 이후 optimal ties를 모두 인정하는 정책 모방과 비교 | DP 라벨, 동일한 상태 split과 배포 시 합법 후보 | **새 학습**. 5만, 20만, 80만 고유 상태로 확장, Seed당 최대 20k Gradient Step, M5 GPU 1개 | DP action regret, game gap, p95, 모델 크기 | 평균 DP gap 2점 이내, local regret 0.05점 이하. DP와 latency 및 용량도 별도 비교 | 연속 두 데이터 규모에서 점수 개선 0.5점 미만이거나 DP를 쓸 때보다 운영 이점이 없으면 확장 종료 |
| P3. Continued Training | 짧게 이어 학습하고 best checkpoint를 보존하면 초기 과적합 전에 개선을 포착 | v1 weights에서 400, 1,680, 4,200 Step. Adam은 새로 시작 | 기존 MLP, Target, split, LR. 같은 예산의 무작위 초기화와 v1 step 0 | 3 train Seed, Seed당 최대 4,200 Step, M5 GPU 1개 | Validation regret, tail regret, Mean Score | regret 0.02점 이상 감소와 v1 대비 게임 승격 기준 모두 충족 | validation 5회 정체 또는 v1 대비 악화가 3회 연속이면 중단 |
| P3. Hyperparameter Tuning | 과적합 시점과 업데이트 노이즈를 제어하면 같은 예산에서 동작이 안정됨 | 아래 표의 1차 단일 변수, 이후 최대 4개 조합 | 같은 초기화, split, objective, 평가 cadence. 조건별 steps와 본 행 수 모두 기록 | Seed당 1,680 Step 1차, 상위 조건 최대 8,400 Step, GPU 1개 | regret과 Mean Score, Gradient Norm, wall time | 대조군 대비 regret 0.02점 감소와 게임 승격 기준 | 가장 낮은 validation regret이 5회 연속 정체 또는 비유한 loss 발생 |
| P3. State Representation | 빈 항목 mask와 상단 합계가 이후 항목 가치와 보너스의 문턱을 구분 | DP 모방에서 mask, capped upper total, rerolls remaining을 같은 label에서 제거 또는 추가 | legal mask와 Target을 고정. mask를 입력에서 뺀 경우에도 합법성 필터는 유지 | **새 학습**. Seed당 10k Step, GPU 1개 | DP action regret, bonus 근처와 후반부의 Total Score | full state가 ablation보다 낮은 regret과 게임 승격 기준 달성 | 각 feature가 필요한 상태에서도 개선이 없으면 표현 또는 샘플링 재검토 |
| P3. Action Space | histogram hold와 기록 action을 분리하면 중복 없이 전체 턴을 제어 | 최대 31개 proper hold와 최대 12개 기록을 별도 후보로 채점. 위치 기반 31개 재굴림과 비교 | 같은 DP label, state, 모든 규칙과 mask, 공통 tie-break | **새 학습**. Seed당 10k Step, GPU 1개 | 합법성, DP regret, p95와 후보 수 | 게임 점수 열화의 CI 하한이 −0.5점보다 높고 p95 20% 이상 감소, 또는 게임 승격 기준 | legal action 누락이나 hold의 위치 변환 오류가 한 건이라도 발생하면 중단 |
| P3. Reward Function | 점수를 얻는 시점에 reward를 주면 terminal-only보다 기여를 찾기 쉬움 | Full-turn RL에서 기록 점수와 신규 bonus를 즉시 지급하거나 최종 합계만 지급. 두 조건 모두 `gamma=1` | 동일한 masked RL 구현, seed, 탐색과 transition 예산 | **새 학습**. 조건당 최대 1M Environment Step, Seed 3개, GPU 1개 | 동일 step의 Mean Score, Gradient Norm, TD Loss | 50만 step에서 sparse 대조군 대비 게임 승격 기준 | Episode reward 합이 최종 점수와 다른 경우 즉시 중단. 1M에서 차이가 없으면 종료 |
| P4. Network Architecture | 작은 MLP도 충분하면 inference 지연을 줄일 수 있음 | 같은 층 수에서 width 64, 128, 256 비교. width가 한계일 때만 depth 비교 | 같은 DP label, batch, 초기화 규칙, feature, legal 후보 | **새 학습**. Seed당 10k Step, GPU 1개 | Gap, latency p95, 파라미터 수 | 기존 width의 게임 점수 대비 CI 하한 > −0.5점이며 p95 20% 감소, 또는 게임 승격 기준 | 256에서도 regret 개선이 0.02점 미만이면 용량 확대 종료 |
| P4. 알고리즘 변경 | 실제 transition으로부터 학습하는 방법이 DP label 없이 얼마나 효율적인지 측정 | Masked Double DQN과 masked PPO 비교. DP imitation은 고정 외부 대조군 | 동일한 게임, reward, mask, train과 evaluation seed 및 env step. 각 알고리즘의 Gradient Step도 공개 | **새 학습**. 최대 1M Environment Step과 M5 GPU 1개, 각 3 Seed | Mean Score 대비 Environment Step과 wall time, Gap | 기존 v1의 승격 기준, 이어 같은 wall time의 imitation과 비용 비교 | 250k 간격 3회에 걸쳐 1점도 개선하지 못하거나 1M 예산 초과 |
| 보류. Self-play | 상대가 내 전이에 영향을 주는 새 게임이라면 상대 정책 학습이 도움이 됨 | 대전 규칙이 바뀔 때만 고정 상대와 정책 pool 비교 | 동일한 대전 규칙, 상대 pool, seed, 시작 순서 | 현재 규칙 0 step. 대전 규칙이 생긴 뒤 별도 예산 결정 | 고정 상대 pool Win Rate와 Mean Score | 새 대전 규칙에서 Win Rate 개선의 paired CI 하한 > 0 | 지금은 각 플레이어가 자신의 Scorecard만 바꾸므로 착수 조건 미충족 |

P3의 Reward 실험은 P4의 RL 구현을 선택한 뒤 실행합니다. 점수 목적에서는 `gamma=1`일 때 기록마다 지급한 점수와 새 상단 보너스의 합이 최종 점수와 같습니다. Reroll reward는 0입니다. Terminal-only도 합은 같지만 중간 학습 신호는 줄어듭니다. 추후 shaping을 추가한다면 원 목적을 보존하도록 `Phi(next) − Phi(current)`를 더하고 terminal potential을 고정합니다.

| 방법 | 적합성과 제약 |
| --- | --- |
| DP와 정확한 Chance Model | 가장 직접적인 기준선. 이 프로젝트는 주사위 transition과 규칙을 알고 있으며 상태 공간도 작음. `expected`에서 한 턴 greedy lookahead와 전체 Scorecard DP까지 한 요소씩 비교 가능 |
| Supervised DP Imitation | 학습 자체가 목표일 때 우선. 정답의 기대 점수 차이를 직접 주며 Exploration이 필요 없음. Argmax 정답만 학습하면 동률과 행동 간 점수 차이를 잃으므로 legal action value 회귀부터 비교 |
| Masked Double DQN | discrete rollout 학습용. online network가 합법 action 중 최대 값을 고르고, target network가 그 값을 평가해 같은 추정치에서 생기는 과대평가를 줄임. Replay 효율과 TD 오차 측정에 적합 |
| Masked PPO | 합법 action만 남긴 확률 정책을 rollout으로 갱신. 직전 정책과의 확률 비율을 제한하는 objective 사용. Replay 없이 비교하기 쉽지만 새 rollout이 계속 필요 |
| Self-play | 현재의 독립 점수 경쟁에서 평균 총점은 상대가 없어도 그대로 최적화 가능. 특정 상대보다 높은 점수 확률이 목표라면 목표 점수를 상태에 두거나 상대 점수 분포를 종단 효용에 반영하는 별도 DP를 먼저 고려 |

같은 모델 형태와 데이터에서 run을 재개할 때만 Adam과 RNG가 든 state를 이어 씁니다. v1에서 새 학습 가지를 만들 때는 동일한 입력과 출력으로 weights만 불러오고 Adam을 초기화합니다. MLP 입력, 출력, Reward 의미나 알고리즘을 바꾸면 새 run과 새 checkpoint로 시작합니다. 모델 구조를 유지하면서 loss를 바꾸는 경우에도 새 학습을 기준군으로 둡니다. 이전 가중치에서 시작하는 비교가 필요하면 optimizer를 초기화한 warm-start를 별도로 기록합니다.

## Hyperparameter Tuning

Adam에서 gradient를 $g_t$라 하면 1차 moment는 $m_t=\beta_1 m_{t-1}+(1-\beta_1)g_t$, 2차 moment는 $v_t=\beta_2 v_{t-1}+(1-\beta_2)g_t^2$입니다. 초기값 0의 편향을 각각 $1-\beta_1^t$, $1-\beta_2^t$로 나눠 보정합니다. 실제 update 크기는 $\eta\hat m_t/(\sqrt{\hat v_t}+\epsilon)$입니다. Learning rate는 update 크기를, 두 beta는 과거 gradient가 남는 길이를 바꿉니다.

| 설정 | 현재 값과 수학적 의미 | 영향과 주요 관계 | 권장 범위와 순서 |
| --- | --- | --- | --- |
| Training budget | 기본 40 epoch 또는 `--seconds`. 1 epoch = ceil(dataset/batch) Step | 고정 데이터를 오래 반복하면 과적합. Batch를 바꾸면 같은 epoch도 Step이 달라짐 | 1차. 400, 1,680, 4,200, 8,400 Gradient Step. 4시간 재실행보다 best checkpoint 평가 |
| Train coverage와 split | 202 train와 50 validation histogram, Seed 2301, train 행 균등 | 가능한 hold 수가 많은 roll은 더 많은 train 행을 가짐. Validation 평균은 주사위 확률이나 실제 도달 빈도와 차이 | 1차. 같은 split에 101, 151, 202종. DP가 준비되면 실제 도달 빈도와 희귀 상태별 결과를 따로 비교 |
| Learning rate $\eta$ | `0.002`, constant | 작은 값은 보정된 gradient만큼 천천히 이동. 큰 값은 수렴 전후 선택 순위를 흔들 수 있음. Batch와 update 횟수, beta에 의존 | 2차. `0.0002, 0.0006, 0.001, 0.002, 0.004`. 기존 0.0002의 짧은 실험에서 개선 없음 |
| Batch size $B$ | `1024`, 평균 MSE에 쓰는 행 수 | 큰 batch는 gradient 평균의 변동을 줄이고 GPU 작업을 키움. 같은 40 epoch에서 B=256, 1024, 4096이면 각각 6,640, 1,680, 440 Step | 2차. `256, 512, 1024, 2048, 4096`. 먼저 같은 Step, 상위 두 조건은 같은 본 행 수로 재비교 |
| Adam $\beta_1$ | `0.9`, gradient EMA. 기억 길이 대략 10 Step | 높이면 일관된 방향에 힘을 싣고 방향 전환에 느리게 반응. LR, batch와 연동 | 3차. update가 불안정할 때 `0.8, 0.9, 0.95` |
| Adam $\beta_2$ | `0.999`, squared gradient EMA. 기억 길이 대략 1,000 Step | 높이면 분모가 천천히 변함. 짧은 run에서 0 bias 보정과 eps의 영향이 커질 수 있음 | 3차. `0.99, 0.995, 0.999` |
| Adam $\epsilon$와 bias correction | `1e-8`과 `true`. 분모 안정화와 초기 moment 보정 | eps가 분모를 지배하면 작은 gradient의 유효 learning rate가 달라짐 | 유지. 비유한 update나 저정밀도 실험에서만 `1e-8..1e-6`. bias correction 고정 |
| Loss와 label scale | MSE. 원시 점수 기준 제곱 오차에 $1/50^2$를 곱한 크기 | MSE는 큰 오차를 더 크게 반영. 목적이 action 선택이면 순위 및 최고 후보 근처 오차가 중요. Label scale 변경 시 LR와 eps 재검증 | 후순위. scale `50` 고정. 필요 시 점수 단위 threshold 1 또는 2의 Huber, 이후 DP value ranking |
| Width, depth, activation, init | 128과 128, ReLU, bias 사용. MLX Linear의 weight와 bias는 $U(-1/\sqrt{fan_{in}},1/\sqrt{fan_{in}})$ | width와 depth는 표현력과 latency, 초기 분포는 초반 gradient 크기에 영향 | 후순위. width `64,128,256`. width 선택 후 hidden depth `1,2,3`. ReLU와 초기화는 대조군에 고정 |
| Regularization과 schedule | Weight decay 0, Dropout 0, clipping 없음, LR constant | Weight decay와 Dropout은 과적합, clipping은 update 급증에 대응. 조기 종료와 중복 효과 확인 | 증상이 남을 때만. AdamW decay `1e-5..1e-3` 또는 Dropout `0.05..0.15` 중 하나. Norm 급증 시 clipping `1,5`. LR schedule은 고정 LR 다음 |
| Data와 run 설정 | Seed 100, split Seed 2301, float32, save cadence 활성 시간 60초 | Seed는 초기화와 순서에 영향. Save cadence는 복구 단위. Dtype이 달라지면 gradient 수치 범위와 실제 처리량이 달라짐 | Seed `100..102`를 반복 조건으로 고정. float32 유지. 짧은 run은 200 Step마다 평가 및 best 저장 |

Reroll 한도 2회, 상단 63점과 보너스 35점은 게임 규칙입니다. Discount factor, Exploration schedule, Target update와 Replay Buffer 크기는 현재 trainer에 해당하지 않습니다. 1차에는 step budget을 정해 coverage만, 2차에는 batch와 learning rate를 각각 바꿉니다. 그다음 단일 실험에서 우세한 learning rate 두 값과 batch 두 값의 2×2 조합만 봅니다. 여러 Seed에 걸쳐 일관된 개선이 나오면 정규화나 모델 형태를 건드립니다.

## Checkpoint와 실험 관리

세 weight 파일은 각각 Float32 tensor 6개와 빈 metadata를 가진 `.safetensors`입니다. 4시간 state에는 model tensor 6개, Adam의 `m`과 `v` 12개, learning rate와 optimizer step이 들어 있습니다. `training` metadata에는 epoch, 활성 학습 시간, seed, batch size, NumPy PCG64 상태, 초기 validation 점수와 regret이 있습니다. `--state` 파일이 있으면 우선 재개하고 없으면 `--init-weights`를 읽습니다. 저장은 epoch 경계에서 임시 파일을 만든 뒤 교체합니다. 파일에 step이 있어도 CLI의 `--epochs`와 `--seconds`는 재개 후 누적 목표입니다.

평가에 사용한 Weight SHA-256 접두사는 초기본 `a8eea318150f`, v1 `91abbf85f6ff`, 4시간 `5c03d2584565`입니다. v1은 weights만 남아 당시 Adam을 복원할 수 없습니다. 4시간 state는 같은 환경과 코드에서 epoch 경계부터 이어갈 정보가 있습니다. 현재 확인 항목은 seed와 batch size이고, ruleset, architecture, split fingerprint, 코드 버전 일치와 중단 전후 bitwise 재현성은 검사하지 않습니다. 재개 이후에 새로운 MLX 난수 연산을 넣는 경우 MLX RNG state도 보관해야 합니다. 검증하려면 동일 초기값에서 20 epoch 연속 실행과 10 epoch 저장 후 20까지 재개를 비교합니다. Adam step, 다음 배치 순서, 가중치를 비교하고 차이가 나오면 수치 허용 오차와 실행 환경을 기록합니다. [저장과 복구 코드](../src/yacht_dice/train_mlx.py#L63)

| 파일 | 저장 대상 |
| --- | --- |
| `artifacts/frozen/<checkpoint-sha>/weights.safetensors` | 기존 3개 inference weights를 해시별로 보관. 기존 4시간 state도 원본 또는 별도 백업 경로에 보존 |
| `artifacts/runs/<run-id>/manifest.json` | 부모 run ID, 초기 checkpoint SHA-256, Git commit hash, dirty 여부, ruleset 및 모델 schema, split 및 seed 목록과 fingerprint, Hyperparameter, 명령, Python과 MLX 버전, lockfile hash, OS와 CPU/GPU 정보 |
| `artifacts/runs/<run-id>/latest.safetensors` | 현재 model과 Adam, Gradient Step과 epoch, 소요 시간, RNG, dataset cursor. RL이면 Target Network, Exploration Schedule 위치, Environment Step과 episode |
| `artifacts/runs/<run-id>/replay.*` | RL에서만 Replay Buffer, 쓰기 위치, 우선순위와 RNG. `latest`가 동일 저장 세대의 replay를 해시로 참조하도록 연결 |
| `artifacts/runs/<run-id>/best.safetensors` | best validation weights. 별도 `selected.json`에 selection metric, 평가 ID, checkpoint SHA-256과 선택 시점 |
| `artifacts/runs/<run-id>/metrics.jsonl`와 `eval/*.jsonl` | 학습 곡선과 profile, seed별 평가 점수, aggregate 지표, 평가 설정. 마지막 state와 가장 높은 게임 점수를 구분해 추적 |

같은 run ID는 재개에만 사용하고, 조건을 바꾸면 부모 checkpoint를 가리키는 새 run ID를 만듭니다. MLX 모델이 없는 Mac이나 Linux에서도 규칙과 score-only 평가를 돌릴 수 있게 manifest와 평가 요약은 표준 JSON으로 유지합니다. 당장은 JSONL, 고정 manifest와 plot으로 충분합니다. TensorBoard는 동시에 여러 곡선을 자주 비교할 때, Optuna는 단일 변수 실험 뒤 조합 수가 커질 때, MLflow는 여러 머신과 사람이 artifact를 공유할 때 검토합니다. Checkpoint는 Git이 무시하는 `artifacts/`에 계속 저장합니다.

## 학습 환경과 최적화 순서

직접 확인한 MacBook Pro는 Apple M5, CPU 10코어, GPU 10코어, unified memory 32 GB, macOS 27.0.1입니다. Python 3.12.16, MLX 0.32.5, NumPy 2.5.5가 설치돼 있고 MLX trainer가 GPU를 선택합니다. 4시간 run은 활성 루프 기준 약 **7,168 Gradient Step/s**, padding 포함 **734만 행/s**였습니다. v1의 1,680 Step과 0.2382초에서도 약 **7,053 Step/s**가 나옵니다. 4시간 평가의 메모리 로그는 없습니다. 이번 2,048판 평가의 warm-up 후 MLX allocator peak는 약 270 KiB이며, 평가 inference에서 측정한 값입니다. 과거 Dell 평가 파일에는 Linux x86_64에서 `expected` 평균 0.081 ms와 Mac 0.025 ms가 기록돼 있습니다. Dell의 현재 CPU와 RAM, GPU 사용량은 현지에서 `lscpu`, `free -h`, 장치 목록과 같은 commit의 동일 평가로 확인해야 합니다. [기존 운영 기록](implementation-status.md)

| 항목 | 확인된 동작과 병목 후보 | 측정 및 개선 순서 |
| --- | --- | --- |
| CPU와 GPU 활용률 | Device는 GPU. 과거 run의 CPU 점유율과 GPU active 비율, kernel별 시간은 미기록 | 동일한 작업의 10~30초 구간을 Xcode Instruments의 Time Profiler와 Metal System Trace로 캡처. CPU shuffle, GPU busy, work submit, sync 대기를 각각 비교. [Apple Metal developer workflows](https://developer.apple.com/documentation/Xcode/Metal-developer-workflows) |
| Environment Simulation | 현재 학습은 offline supervised. 게임 simulation은 평가에서만 수행. 진단에서 `expected` 약 1,044 games/s, v1 약 314 games/s | 평가를 policy 선택과 `Game.reroll/record`로 나눠 profile. DP는 CPU table 조회를 먼저 측정. RL에서 rollout이 벽시계의 절반 이상이면 parallel env를 비교 |
| Batch 연산과 synchronization | training step은 compiled. NumPy가 매 epoch permutation을 만든 뒤 batch마다 MLX index array를 생성. 매 epoch 끝에 GPU synchronize. 추론은 한 결정의 legal holds를 batch 처리하고 `.item()`에서 결과를 읽음 | 1순위는 warm-up과 steady-state 분리, shuffle과 batch submit, GPU kernel, synchronize를 따로 측정. 대기가 지배적이면 epoch 단위 index staging, 평가 state batching, sync 간격 완화를 한 요소씩 비교 |
| CPU/GPU 간 데이터와 Memory | Unified memory에서 CPU와 GPU가 한 물리 메모리를 공유. 배열 생성과 NumPy 변환, `.item()`의 동기화 비용은 별개. Train feature와 label의 raw 크기 약 4.05 MiB | 전체 peak RSS와 MLX `get_active_memory`, `get_peak_memory`, `get_cache_memory`를 따로 기록. `mx.eval` 또는 `mx.synchronize` 전후를 구분해 실제 소요 시간 측정. [MLX Unified Memory](https://ml-explore.github.io/mlx/build/html/usage/unified_memory.html), [MLX Lazy Evaluation](https://ml-explore.github.io/mlx/build/html/usage/lazy_evaluation.html) |
| Parallel Environment와 Multiprocessing | trainer에 병렬 환경 없음. 평가 CPU 작업은 seed별 독립. MLX 모델을 여러 프로세스에서 띄우면 GPU contention과 메모리 증가 가능 | 순차와 2, 4, 8 CPU worker를 같은 8,192 seed에서 비교하고 games/s, peak RSS, latency를 기록. GPU 추론은 먼저 한 프로세스에서 batch. rollout과 IPC 비용을 함께 보고 속도가 늘 때만 worker 유지 |

평가에서 v1의 결정 시간은 `expected`의 약 3.6배였습니다. 같은 데이터에서 1억 번 넘게 가중치를 갱신하는 동안 게임 평균은 하락했습니다. Shuffle, GPU dispatch, memory bandwidth가 병목인지는 trace가 필요합니다. 이번 우선순위는 학습량 증가보다 평가 비용 측정, 정확한 DP 계산, 불필요한 반복 제거입니다.

## 첫 실험 실행 방법

1. 현재 CLI로 기준 점수를 재현합니다. 출력은 표준 출력으로 보내고 기존 weight나 state 파일에는 쓰지 않습니다. Apple silicon의 기존 MLX 환경에서 실행합니다. 이번 재검증에서 다섯 정책의 256판 평균이 기존 기록과 모두 일치했습니다.

   ```sh
   uv run --no-sync python -m yacht_dice.evaluate --games 256 \
     --checkpoint artifacts/last-reroll.safetensors \
     --checkpoint artifacts/last-reroll-v1.safetensors \
     --checkpoint artifacts/last-reroll-4h.safetensors
   ```

2. 다음 구현 회차에 `expected`를 대조군으로 두고, 마지막 재굴림 분기만 아래 순서로 평가하는 CPU policy를 추가합니다. `gain`은 `score(c,d)`와 이번 기록으로 얻는 보너스의 합입니다. Hold-all은 즉시 기록과 같으므로 reroll 쪽에서 제외합니다.

   ```text
   score_now = max(gain(c,d) for c in open_categories)
   reroll_value(h) = sum(P(x) * max(gain(c,h+x) for c in open_categories)
                         for x in outcomes(5 − sum(h)))
   r=1: score_now와 모든 proper hold의 reroll_value를 비교
   r=2 또는 r=0: 기존 expected 분기 유지
   ```

3. 다음 두 대조를 같은 난수표에서 실행합니다. 먼저 v1과 같은 목표 Category 선택을 유지하고, 모델 대신 그 항목의 정확한 기대 점수로 마지막 hold를 골라 `expected`와 같은지 봅니다. 이번 진단에서는 이 대조가 2,048판 모두 `expected`와 같은 총점을 냈습니다. 다음은 위의 `max gain` 버전을 비교해 기록 선택을 굴린 뒤로 미룬 효과를 측정합니다. 난수표와 새 policy가 필요한 비교는 별도 평가 runner에서 실행합니다. `Game`과 `category_scores`, `possible_holds`, `roll_outcomes`를 그대로 사용합니다.
4. tuning seed에서 평균 차이, CI와 p95를 기록합니다. 최종 기준을 통과하면 같은 방식으로 첫 재굴림까지 정확히 계산한 뒤 continuation term을 추가합니다. 이후 독립적인 승격 판단이 필요하면 이전에 열어 본 seed와 겹치지 않는 새 최종 seed를 사전에 지정합니다.
