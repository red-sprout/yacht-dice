# 구현과 검증 현황

같은 요청을 재개할 때 이 문서와 `git status --short`를 먼저 확인합니다. 완료한 단계는 다시 구현할 필요가 없습니다. 코드를 추가로 바꾼 경우 해당 테스트와 전체 통합 검증을 다시 실행합니다.

| 단계 | 상태와 근거 |
| --- | --- |
| 1–3 | 완료. 1인 12턴 게임과 점수 미리보기에 컴퓨터 상대 모드, 총점 비교, 무승부 판정 추가. `tests/test_game.py`와 `tests/test_cli.py`에서 확인. |
| 4–5 | 완료. 규칙 기반 상대와 기대 점수 기반 상대, 같은 시드로 실행하는 평가 도구 구현. `tests/test_agents.py`에서 완주, 재현성, 평가 출력 확인. |
| 6 | 완료. 기존 체크포인트와 새 체크포인트를 불러와 마지막 재굴림에만 사용. Apple M5에서 학습과 MLX 상대 터미널 완주, 256판 비교 실행. |
| 7 | MacBook과 Dell의 새 기본 환경에서 Ruff와 테스트 32개 통과. `act`에서도 테스트 32개 통과. 첫 버전 커밋 `5aad6ba`의 [GitHub Actions](https://github.com/red-sprout/yacht-dice/actions/runs/49140745787) 성공. |
| 8 | 완료. README에 설치, 플레이, 규칙, 선택형 학습과 평가 명령 기록. |

## 재개할 때 확인할 파일

- 기존 가중치 `artifacts/last-reroll.safetensors`, 새 가중치 `artifacts/last-reroll-v1.safetensors`
- MacBook 학습 결과 `artifacts/v1-training.json`, MacBook과 Dell 평가 결과 `artifacts/v1-evaluation-mac.json`과 `artifacts/v1-evaluation-dell.json`
- MLX 상대 완주 출력 `artifacts/v1-mlx-game.txt`, 로컬 워크플로 출력 `artifacts/v1-actions.log`

위 경로에 결과가 있으면 먼저 내용을 확인합니다. 학습과 평가는 체크포인트나 정책을 바꿨거나 필요한 결과 파일이 없을 때 실행합니다. 명령은 [README](../README.md)에 있습니다. Dell은 `dell` SSH 별칭과 `~/.local/bin/uv`로 접근하며, 터미널 앱은 각 기기에서 직접 실행합니다.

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

40에폭 비교 실험에서 학습 루프는 약 0.24초 걸렸습니다. 2026년 12월 14일 02시 31분 KST에 같은 모델에서 4시간 추가 학습을 시작했습니다. 이전 가중치와 결과는 별도 파일로 보존합니다.

추가 학습 로그는 `artifacts/last-reroll-4h-training.jsonl`, 실행 정보는 `artifacts/last-reroll-4h-process.json`에 있습니다. 프로세스가 살아 있으면 기존 실행을 계속 확인합니다. 중단됐으면 README의 재개 명령으로 `artifacts/last-reroll-4h-state.safetensors`에서 이어갑니다. 14,400초에 도달하면 최종 체크포인트를 저장하고, 자동으로 시작 가중치와 최종 가중치를 같은 256개 시드에서 비교해 `artifacts/last-reroll-4h-evaluation.json`을 만듭니다.
