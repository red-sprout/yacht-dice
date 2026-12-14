// Labels and sources for the monitoring screens. Numbers come from
// docs/analysis/yacht-dp/summary.json and scores.csv.gz unless a row names a document.
export const policyRows = [
  { id: 'mean-dp', name: '평균 DP', objective: 'mean', makeup: '최종 총점 기댓값을 최대화하는 DP' },
  { id: '250-dp', name: '250점 DP', objective: '250', makeup: '250점 이상 확률을 최대화하는 DP' },
  { id: '280-dp', name: '280점 DP', objective: '280', makeup: '280점 이상 확률을 최대화하는 DP' },
  { id: 'imitation-80000', name: 'DP 모방 8만 회', makeup: '모든 결정을 맡는 단일 신경망. 학습 시드 3개' },
  { id: 'imitation-40000', name: 'DP 모방 4만 회', makeup: '같은 구조, 4만 회 학습. 학습 시드 3개' },
  { id: 'imitation-20000', name: 'DP 모방 2만 회', makeup: '같은 구조, 2만 회 학습. 학습 시드 3개' },
  { id: 'last-reroll-v1', name: 'Last-reroll MLX v1', makeup: '복합 policy. 기대 점수 기준선이 첫 다시 굴리기, 목표 항목, 기록할 칸을 정하고 모델은 마지막 다시 굴리기에서 남길 주사위만 고름' },
  { id: 'last-reroll-4h', name: 'Last-reroll MLX 4시간', makeup: '위와 같은 복합 policy. 모델만 4시간 추가 학습' },
  { id: 'expected', name: '기대 점수 기준선', makeup: '한 번 더 굴렸을 때의 기대 점수로 남길 주사위를 고르는 기존 상대' },
]

export const objectiveLabels = { mean: '평균 총점', 250: '250점 이상', 280: '280점 이상' }
export const objectivePolicy = { mean: 'mean-dp', 250: '250-dp', 280: '280-dp' }

export const chartSeries = [
  { id: 'mean-dp', name: '평균 DP', dash: '' },
  { id: '250-dp', name: '250점 DP', dash: '9 4' },
  { id: '280-dp', name: '280점 DP', dash: '2 3' },
  { id: 'imitation-80000', name: 'DP 모방 8만 회', dash: '10 3 2 3' },
  { id: 'expected', name: '기대 점수 기준선', dash: '4 2' },
]

// null means no measurement. 'reference' marks the DP that defines the regret.
export const operationRows = [
  { name: '평균 DP', regret: { mean: 'reference', 250: null, 280: null }, latency: null, timeout: null, fallback: null, invalid: null },
  { name: '250점 DP', regret: { mean: null, 250: 'reference', 280: null }, latency: null, timeout: null, fallback: null, invalid: null },
  { name: '280점 DP', regret: { mean: null, 250: null, 280: 'reference' }, latency: null, timeout: null, fallback: null, invalid: null },
  {
    name: 'DP 모방 8만 회', regret: { mean: 0.252, 250: null, 280: null }, latency: null, timeout: null, fallback: null, invalid: 0,
    source: 'docs/imitation-steps-80000.md', note: 'Action regret는 validation 상태 1,536개의 세 시드 평균. Invalid actions는 12턴 평가 기준',
  },
  {
    name: '기대 점수 기준선', regret: { mean: null, 250: null, 280: null }, latency: null, timeout: null, fallback: null, invalid: 0,
    source: 'docs/recording-experiment.md', note: '기록 결정 98,304개',
  },
  { name: '목업 예시 AI', regret: { mean: null, 250: null, 280: null }, latency: null, timeout: null, fallback: null, invalid: null, note: '브라우저에서 측정하지 않음' },
]

export const categoryAlias = {
  ONES: '에이스', TWOS: '듀얼', THREES: '트리플', FOURS: '쿼드', FIVES: '펜타', SIXES: '헥사',
  CHOICE: '초이스', FOUR_OF_A_KIND: '포커', FULL_HOUSE: '풀 하우스', SMALL_STRAIGHT: '스몰 스트레이트',
  LARGE_STRAIGHT: '라지 스트레이트', YACHT: '요트',
}

export const replayCases = [
  { id: 'record_or_reroll', title: '기록 또는 다시 굴리기' },
  { id: 'record_category', title: '기록할 칸' },
  { id: '250_or_280', title: '250점과 280점' },
]
