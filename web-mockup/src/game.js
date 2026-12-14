// Game rules for the mockup. They follow docs/v1-rules.md and src/yacht_dice/rules.py.
export const categories = [
  '에이스', '듀얼', '트리플', '쿼드', '펜타', '헥사', '초이스', '포커',
  '풀 하우스', '스몰 스트레이트', '라지 스트레이트', '요트',
]
export const UPPER_TARGET = 63
export const UPPER_BONUS = 35

// `connection` says what actually plays in this mockup. Every seat runs the same
// browser example behaviour; the real policies are only in the evaluation data.
export const agents = {
  average: { name: '평균 DP', objective: '최종 총점의 기댓값 최대화', evaluation: 'mean-dp' },
  challenge250: { name: '250점 DP', objective: '250점 이상 달성 확률 최대화', evaluation: '250-dp' },
  challenge280: { name: '280점 DP', objective: '280점 이상 달성 확률 최대화', evaluation: '280-dp' },
  model: { name: 'DP 모방 모델', objective: '평균 DP의 선택을 학습한 단일 신경망, 8만 회 학습', evaluation: 'imitation-80000' },
  rules: { name: '규칙 기반', objective: '현재 굴림과 고정 규칙으로 결정', evaluation: null },
}
export const agentConnection = '목업 예시 행동'

// mulberry32: small seeded generator so a game can be replayed from its seed.
export function nextRandom(state) {
  let t = (state + 0x6d2b79f5) >>> 0
  const next = t
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return [((t ^ (t >>> 14)) >>> 0) / 4294967296, next]
}

function rollFaces(rng, count) {
  const faces = []
  let state = rng
  for (let i = 0; i < count; i++) {
    const [value, next] = nextRandom(state)
    faces.push(1 + Math.floor(value * 6))
    state = next
  }
  return { faces, rng: state }
}

export const upper = scores => scores.slice(0, 6).reduce((sum, value) => sum + (value ?? 0), 0)
export const bonus = scores => upper(scores) >= UPPER_TARGET ? UPPER_BONUS : 0
export const total = scores => scores.reduce((sum, value) => sum + (value ?? 0), 0) + bonus(scores)
export const filled = scores => scores.filter(value => value !== null).length

export function scoreDice(dice) {
  const counts = Array.from({ length: 6 }, (_, i) => dice.filter(face => face === i + 1).length)
  const sum = dice.reduce((a, b) => a + b, 0)
  const four = counts.findIndex(count => count >= 4)
  const straight = length => counts.some((_, i) =>
    i + length <= counts.length && counts.slice(i, i + length).every(count => count > 0))
  return [
    ...counts.map((count, i) => count * (i + 1)),
    sum,
    four < 0 ? 0 : (four + 1) * 4,
    counts.includes(5) || (counts.includes(2) && counts.includes(3)) ? sum : 0,
    straight(4) ? 15 : 0,
    straight(5) ? 30 : 0,
    counts.includes(5) ? 50 : 0,
  ]
}

// Points for one open slot and the bonus that recording it would newly earn.
export function preview(scores, dice, index) {
  const points = scoreDice(dice)[index]
  const before = upper(scores)
  const extra = index < 6 && before < UPPER_TARGET && before + points >= UPPER_TARGET ? UPPER_BONUS : 0
  return { points, extra }
}

export function makeSeats(count, aiCount, previous = []) {
  const humans = count - aiCount
  return Array.from({ length: count }, (_, i) => {
    const type = i < humans ? 'human' : 'ai'
    const old = previous[i]
    const label = type === 'human' ? `플레이어 ${i + 1}` : `AI ${i - humans + 1}`
    const custom = old?.type === type && !/^(플레이어|AI) \d+$/.test(old.name)
    return {
      name: custom ? old.name : label,
      type,
      agent: old?.type === 'ai' ? old.agent : (i - humans === 1 ? 'model' : 'average'),
    }
  })
}

export const newSeed = () => (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0

export function startGame(seats, seed = newSeed()) {
  const { faces, rng } = rollFaces(seed >>> 0, 5)
  return {
    seed: seed >>> 0,
    rng,
    players: seats.map((seat, i) => ({
      ...seat,
      name: seat.name.trim() || (seat.type === 'ai' ? `AI ${i + 1}` : `플레이어 ${i + 1}`),
      scores: Array(categories.length).fill(null),
    })),
    turn: 0, dice: faces, held: [], rolls: 1, history: [], finished: false, isSample: false,
  }
}

export const rerollsLeft = game => 3 - game.rolls
export const activeIndex = game => game.finished ? -1 : game.turn % game.players.length

// A fixed mid-game state for the first screen. Names and scores are made up.
export function demoGame() {
  const players = makeSeats(4, 2).map((seat, i) => ({
    ...seat,
    name: ['플레이어 1', '플레이어 2', 'AI 1', 'AI 2'][i],
    scores: [
      [3, 6, 9, 12, 15, null, null, null, null, null, null, 0],
      [2, 8, 6, null, 15, 18, null, 16, null, null, null, null],
      [3, 6, null, 16, 20, 18, null, null, 22, null, null, null],
      [1, 4, 9, 12, null, 18, 21, null, null, 15, null, null],
    ][i],
  }))
  return {
    seed: 0, rng: 2024, players, turn: 24, dice: [1, 2, 3, 4, 6], held: [0, 1, 2, 3], rolls: 2,
    finished: false, isSample: true, history: [
      { name: 'AI 2', type: 'ai', category: 9, points: 15, extra: 0, turn: 23, kept: [[1, 2, 3, 4]], rolls: 2 },
      { name: 'AI 1', type: 'ai', category: 8, points: 22, extra: 0, turn: 22, kept: [], rolls: 1 },
      { name: '플레이어 2', type: 'human', category: 7, points: 16, extra: 0, turn: 21, kept: [], rolls: 3 },
    ],
  }
}

export function toggleHold(game, index) {
  if (game.finished || rerollsLeft(game) === 0 || index < 0 || index > 4) return game
  const held = game.held.includes(index) ? game.held.filter(i => i !== index) : [...game.held, index].sort()
  return { ...game, held }
}

export function reroll(game) {
  if (game.finished || rerollsLeft(game) === 0 || game.held.length === 5) return game
  const open = [0, 1, 2, 3, 4].filter(i => !game.held.includes(i))
  const { faces, rng } = rollFaces(game.rng, open.length)
  const dice = [...game.dice]
  open.forEach((position, i) => { dice[position] = faces[i] })
  return { ...game, dice, rng, rolls: game.rolls + 1, keptLog: [...(game.keptLog ?? []), game.held.map(i => game.dice[i])] }
}

export function record(game, index) {
  const seatIndex = activeIndex(game)
  if (seatIndex < 0) return game
  const seat = game.players[seatIndex]
  if (index === null || index < 0 || index >= categories.length || seat.scores[index] !== null) return game
  const { points, extra } = preview(seat.scores, game.dice, index)
  const scores = seat.scores.map((value, i) => i === index ? points : value)
  const players = game.players.map((player, i) => i === seatIndex ? { ...player, scores } : player)
  const turn = game.turn + 1
  const finished = turn === game.players.length * categories.length
  const next = finished ? { faces: game.dice, rng: game.rng } : rollFaces(game.rng, 5)
  return {
    ...game, players, turn, finished, held: [], dice: next.faces, rng: next.rng,
    rolls: finished ? 3 : 1, keptLog: [],
    history: [{
      name: seat.name, type: seat.type, agent: seat.agent, category: index, points, extra,
      turn: game.turn, kept: game.keptLog ?? [], rolls: game.rolls, dice: game.dice,
    }, ...game.history],
  }
}

// Browser example behaviour for AI seats. It is not one of the evaluated policies.
export function previewAgentChoice(game) {
  const seat = game.players[activeIndex(game)]
  const open = categories.map((_, i) => i).filter(i => seat.scores[i] === null)
  const strategic = seat.agent !== 'rules'
  const ranked = open.map(i => {
    const { points, extra } = preview(seat.scores, game.dice, i)
    const upperValue = strategic && upper(seat.scores) < UPPER_TARGET && i < 6 ? points / 3 : 0
    const sparePenalty = points === 0 && i === 11 ? 4 : 0
    return { i, weight: points + extra + upperValue - sparePenalty }
  }).sort((a, b) => b.weight - a.weight || a.i - b.i)
  const high = seat.agent === 'challenge250' || seat.agent === 'challenge280'
  if (rerollsLeft(game) > 0 && ranked[0].weight < (high ? 32 : 24)) {
    const counts = [1, 2, 3, 4, 5, 6].map(face => game.dice.filter(d => d === face).length)
    const best = counts.reduce((pick, count, i) => count >= counts[pick] ? i : pick, 0) + 1
    const held = game.dice.map((face, i) => face === best ? i : -1).filter(i => i >= 0)
    return { kind: 'reroll', held: held.length === 5 ? [] : held }
  }
  return { kind: 'record', category: ranked[0].i }
}

export function playPreviewAgent(game) {
  let current = game
  for (let step = 0; step < 3; step++) {
    const choice = previewAgentChoice(current)
    if (choice.kind === 'record') return record(current, choice.category)
    current = reroll({ ...current, held: choice.held })
  }
  return record(current, previewAgentChoice(current).category)
}

// Rank with ties: equal totals share the rank of the first of them.
export function standings(players) {
  const sorted = players.map((seat, index) => ({ seat, index, score: total(seat.scores) }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
  return sorted.map(entry => ({ ...entry, rank: sorted.findIndex(other => other.score === entry.score) + 1 }))
}

// Win, draw or loss for each seat. Solo games return null and stay out of win rates.
export function outcomes(game) {
  if (game.players.length < 2) return null
  const best = Math.max(...game.players.map(seat => total(seat.scores)))
  const leaders = game.players.filter(seat => total(seat.scores) === best).length
  return game.players.map(seat => total(seat.scores) < best ? 'loss' : leaders > 1 ? 'draw' : 'win')
}
