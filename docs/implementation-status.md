# 구현과 검증 현황

같은 요청을 재개할 때 이 문서와 `git status --short`를 먼저 확인합니다. 완료한 단계는 다시 구현할 필요가 없습니다. 코드를 추가로 바꾼 경우 해당 테스트와 전체 통합 검증을 다시 실행합니다.

| 단계 | 상태와 근거 |
| --- | --- |
| 1–3 | 완료. 1인 12턴 게임과 점수 미리보기에 컴퓨터 상대 모드, 총점 비교, 무승부 판정 추가. `tests/test_game.py`와 `tests/test_cli.py`에서 확인. |
| 4–5 | 완료. 규칙 기반 상대와 기대 점수 기반 상대, 같은 시드로 실행하는 평가 도구 구현. `tests/test_agents.py`에서 완주, 재현성, 평가 출력 확인. |
| 6 | 완료. 기존 checkpoint와 새 checkpoint를 불러와 한 번 더 굴릴 수 있을 때 남길 주사위를 고르는 데 사용. Apple M5에서 학습과 MLX 상대 터미널 완주, 256판 비교 실행. |
| 7 | MacBook과 Dell의 새 기본 환경에서 Ruff와 테스트 32개 통과. `act`에서도 테스트 32개 통과. 첫 버전 커밋 `5aad6ba`의 [GitHub Actions](https://github.com/red-sprout/yacht-dice/actions/runs/49140745787) 성공. |
| 8 | 완료. README에 설치, 플레이, 규칙, 선택형 학습과 평가 명령 기록. |

## 재개할 때 확인할 파일

- 기존 가중치 `artifacts/last-reroll.safetensors`, 새 가중치 `artifacts/last-reroll-v1.safetensors`
- MacBook 학습 결과 `artifacts/v1-training.json`, MacBook과 Dell 평가 결과 `artifacts/v1-evaluation-mac.json`과 `artifacts/v1-evaluation-dell.json`
- MLX 상대 완주 출력 `artifacts/v1-mlx-game.txt`, 로컬 워크플로 출력 `artifacts/v1-actions.log`

위 경로에 결과가 있으면 먼저 내용을 확인합니다. 학습과 평가는 checkpoint나 정책을 바꿨거나 필요한 결과 파일이 없을 때 실행합니다. 명령은 [README](../README.md)에 있습니다. Dell은 `dell` SSH 별칭과 `~/.local/bin/uv`로 접근하며, 터미널 앱은 각 기기에서 직접 실행합니다.

로컬 CI는 `act push -j check -P ubuntu-latest=node:24-bookworm --container-architecture linux/arm64 --pull=false`로 실행했습니다. GitHub에서 확인한 기존 실행은 [CI 49136652981](https://github.com/red-sprout/yacht-dice/actions/runs/49136652981)입니다.

## 평가 결과

시드 `700001`부터 `700256`까지 각 정책을 256판씩 실행했습니다. 다음 결과와 결정당 평균 시간은 Apple M5에서 측정했습니다.

| 정책 | 평균 점수 | 결정당 평균 시간 |
| --- | ---: | ---: |
| 규칙 기반 | 144.19 | 0.014 ms |
| 기대 점수 기반 | 158.14 | 0.025 ms |
| 기존 MLX 가중치 | 157.49 | 0.093 ms |
| 새 MLX 가중치 | 160.01 | 0.091 ms |

새 가중치는 기대 점수 기반 상대에 76승, 61패, 119무를 기록했습니다. 평균은 1.87점 높았고 결정 시간은 약 3.6배였습니다. 전체 턴을 학습할지는 추가 비교 결과를 보고 정합니다.

## 4시간 추가 학습

2026년 12월 14일 02시 31분부터 06시 31분까지 Apple M5 GPU에서 `last-reroll-v1.safetensors`를 이어서 학습했습니다. 학습 루프에서 14,400.0012초 동안 2,457,543에폭을 완료했습니다. 기존 40에폭 비교 실험의 가중치와 결과는 그대로 남깁니다.

같은 시드 256개에서 시작 가중치는 평균 160.01점, 최종 가중치는 평균 155.12점을 기록했습니다. 추가 학습 모델은 시작 모델과 비교해 64승, 113패, 79무였습니다. 별도로 보관한 검증 굴림에서도 validation regret이 0.1181점에서 0.2415점으로 늘었습니다. README의 첫 플레이 예제는 평균 점수가 더 높았던 시작 가중치를 사용합니다.

최종 가중치 `artifacts/last-reroll-4h.safetensors`로 시드 `86`의 터미널 대전을 끝까지 실행했습니다. 자세한 결과는 `artifacts/last-reroll-4h-evaluation.json`, 학습 로그는 `artifacts/last-reroll-4h-training.jsonl`, 대전 출력은 `artifacts/last-reroll-4h-game.txt`에 있습니다. 실행 정보는 `artifacts/last-reroll-4h-process.json`, 재개용 모델과 옵티마이저 상태는 `artifacts/last-reroll-4h-state.safetensors`에 남깁니다. 이 기록이 있으면 같은 4시간 실험을 다시 시작할 필요가 없습니다.

굴림 수, 학습률, 확정 점수 계산을 따로 바꿨을 때의 결과는 [Last-reroll 모델의 4시간 추가 학습 진단](mlx-training-diagnosis.md)에 정리했습니다.

## 웹 게임 서버 연결

React 화면을 Kotlin Spring Boot 서버(`server/`)에 연결해 사람과 AI가 브라우저에서 한 판을 마치고, 최종 점수와 승패가 경기 기록에 남는 데까지 구현했습니다. AI는 평균 DP, DP 모방 모델, 규칙 기반, 250점 DP, 280점 DP를 고를 수 있습니다. 구조, API, 검증 결과는 [웹 게임 문서](web-mockup.md)에 있습니다.

| 항목 | 상태와 근거 |
| --- | --- |
| 게임 도메인 | 완료. 차례, 주사위 표, 합법 행동, 점수와 상단 보너스, 순위와 승패를 `server/src/main/kotlin/yachtdice/domain`에서 판정. `GameTest` 10개 통과 |
| 평균 DP 연결 | 완료. `FullGameDP`를 Kotlin으로 옮겨 `AgentPolicyPort`에 연결. Python 기준값(시작 기대 총점 601개, 선택 2,207개, 64판 총점)과 모두 일치. 공개 평가 8,192판의 평균은 190.09점 대 190.24점이며, 차이는 기대 총점이 같은 행동 사이의 동점 처리에서 생김 |
| 250점 DP와 280점 DP 연결 | 완료. `oracle.cpp`를 Kotlin `TargetDp`로 옮겨 같은 포트에 연결. C++ 기준값(시작 값 3,008개, 상태 2,208개의 행동 값과 선택)과 비트 단위로 같고, 공개 평가 8,192판씩 16,384판의 총점이 모두 같음. 표 약 220MB는 서버 시작 후 별도 스레드에서 만들고, 준비되면 AI 목록에 나옴 |
| DP 모방 모델 연결 | 완료. 8만 회 학습 시드 100의 가중치를 MLX 없이 Kotlin `ImitationModel`로 계산. MLX CPU 기준 상태 1,089개의 후보, 점수(차이 최대 1.5×10⁻⁶), 선택이 같고 평가 시드 8,192판의 총점이 모두 같음. GPU로 낸 공개 점수와는 7,940판이 같음 |
| 규칙 기반 AI 연결 | 완료. Python `heuristic_move`를 Kotlin `RuleBasedAgentPolicy`로 옮김. Python이 둔 상태 1,038개의 선택과 평가 시드 8,192판의 총점(평균 143.58점)이 모두 같음. 브라우저에서 시드 2000001 153점 확인 |
| 로컬 LLM 실험 AI | 실험. Ollama의 `qwen3:8b`를 `OllamaAgentPolicy`로 연결하고 30초 제한을 따로 둠. 시드 2000001~2000005 평균 74.4점(같은 시드 규칙 기반 147.2점), 결정 p50 1.62초, 규칙 위반 157개 중 2건. Ollama가 모델을 갖고 떠 있을 때만 목록에 나옴. MacBook에서만 확인 |
| HTTP API와 경기 기록 | 완료. 24턴 완주, 중복 요청 409, 동시 요청 8개 중 1개만 성공, 경기 기록에 policy 버전 저장. `GameApiTest` 4개 통과 |
| DB 저장과 AI 결정 기록 | 완료. 게임, 경기, AI 결정을 H2 파일 DB에 저장하고 Flyway로 표를 만듦. 서버를 다시 켜면 게임을 이벤트 재생으로 복원. AI 결정마다 시간과 결과를 남기고, 1초 timeout, 오류, 규칙 위반에서는 규칙 기반 AI가 대신 둠. `/api/decisions/stats`와 경기 기록 탭에서 p50·p95 latency, Timeout rate, Fallback rate, Invalid actions 표시. 브라우저와 Dell에서 재시작 후 이어 하기 확인 |
| React 연결 | 완료. 브라우저에서 시드 2302 24턴 두 번, 시드 58 동점, 375px 화면 확인. 시드 2000001에서 사람, 250점 DP, 280점 DP의 3인 게임을 끝까지 진행해 공개 점수와 같은 197점과 148점 확인. 로컬 점수 계산과 예시 AI는 삭제 |
| MacBook | 서버 테스트, `bootRun`, `bootJar`, 웹 빌드와 브라우저 진행 확인 |
| Dell | 커밋 `a225471`을 임시 폴더에 풀어 서버 테스트 19개 통과(OpenJDK 21.0.13). `bootRun`에서 DP 표를 1.5초에 만들고, `/api/agents`와 시드 2302 새 게임이 MacBook과 같은 주사위와 기록 후보를 돌려줌. Node가 없어 웹 화면은 Dell에서 실행하지 않음. 고점 DP 연결 후에도 서버 테스트 24개 통과, `bootRun`에서 고점 DP 표를 53초에 만들고 세 AI가 목록에 나옴. 규칙 기반 AI 연결 후 서버 테스트 28개 통과, 8,192판 총점이 Python과 같음. DB 저장 후 서버 테스트 35개 통과, `bootRun`을 다시 켠 뒤 진행 중인 게임이 이어짐 |

이어서 할 작업은 다음 순서입니다.

1. 추가 학습과 배포를 진행합니다. 배포할 때 고점 DP 표를 서버 시작마다 만들지, 한 번 만든 파일을 읽을지 정합니다.
