export const categories = [
  '에이스', '듀얼', '트리플', '쿼드', '펜타', '헥사', '초이스', '포커',
  '풀 하우스', '스몰 스트레이트', '라지 스트레이트', '요트',
]

export const agents = {
  average: { name: '평균 DP', description: '최종 총점의 기댓값 최대화', color: 'indigo' },
  challenge250: { name: '250점 DP', description: '250점 이상 달성 확률 최대화', color: 'amber' },
  challenge280: { name: '280점 DP', description: '280점 이상 달성 확률 최대화', color: 'amber' },
  model: { name: 'DP 모방 모델', description: '8만 회 학습한 단일 신경망', color: 'violet' },
  rules: { name: '규칙 기반', description: '현재 굴림과 고정된 규칙으로 결정', color: 'slate' },
}

export const colors = ['mint', 'indigo', 'amber', 'violet']
export const rollDie = () => 1 + Math.floor(Math.random() * 6)
const rollFive = () => Array.from({ length: 5 }, rollDie)
export const upper = (scores) => scores.slice(0, 6).reduce((sum, value) => sum + (value ?? 0), 0)
export const bonus = (scores) => upper(scores) >= 63 ? 35 : 0
export const total = (scores) => scores.reduce((sum, value) => sum + (value ?? 0), 0) + bonus(scores)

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

export function preview(scores, dice, index) {
  const points = scoreDice(dice)[index]
  const extra = index < 6 && upper(scores) < 63 && upper(scores) + points >= 63 ? 35 : 0
  return { points, extra }
}

export function makeSeats(count, aiCount, previous = []) {
  const humans = count - aiCount
  return Array.from({ length: count }, (_, i) => {
    const type = i < humans ? 'human' : 'ai'
    const old = previous[i]
    const label = type === 'human' ? `플레이어 ${i + 1}` : `AI ${i - humans + 1}`
    return { name: old?.type === type ? old.name : label, type,
      agent: old?.agent ?? (i - humans === 1 ? 'model' : 'average'), color: colors[i] }
  })
}

export function startGame(seats) {
  return { players: seats.map((seat, i) => ({
    ...seat, name: seat.name.trim() || (seat.type === 'ai' ? `AI ${i + 1}` : `플레이어 ${i + 1}`),
    scores: Array(categories.length).fill(null),
  })), turn: 0, dice: rollFive(), held: [], rerolls: 2, history: [], finished: false, isSample: false }
}

export function demoGame() {
  const players = makeSeats(4, 2).map((seat, i) => ({
    ...seat,
    name: ['플레이어 1', '플레이어 2', '전략 AI', '모델 AI'][i],
    scores: [
      [3, 6, 9, 12, 15, null, 21, null, null, null, null, null],
      [2, 8, 6, null, 15, 18, null, 16, null, null, null, null],
      [3, 6, null, 16, 20, 18, null, null, 22, null, null, null],
      [1, 4, 9, 12, null, 18, 21, null, null, 15, null, null],
    ][i],
  }))
  return { players, turn: 24, dice: [1, 2, 3, 4, 6], held: [0, 1, 2, 3], rerolls: 1,
    finished: false, isSample: true, history: [
      { name: '모델 AI', move: '스몰 스트레이트', points: 15, extra: 0, turn: 23 },
      { name: '전략 AI', move: '풀 하우스', points: 22, extra: 0, turn: 22 },
      { name: '플레이어 2', move: '포커', points: 16, extra: 0, turn: 21 },
    ] }
}

export function record(game, index, dice = game.dice) {
  const seatIndex = game.turn % game.players.length
  const seat = game.players[seatIndex]
  if (game.finished || index < 0 || index >= categories.length || seat.scores[index] !== null) return game
  const { points, extra } = preview(seat.scores, dice, index)
  const scores = seat.scores.map((value, i) => i === index ? points : value)
  const players = game.players.map((player, i) => i === seatIndex ? { ...player, scores } : player)
  const turn = game.turn + 1
  const finished = turn === game.players.length * categories.length
  return { ...game, players, turn, finished, held: [], dice: finished ? dice : rollFive(),
    rerolls: finished ? 0 : 2, history: [
      { name: seat.name, move: categories[index], points, extra, turn: game.turn }, ...game.history,
    ] }
}

export function reroll(game) {
  if (game.finished || game.rerolls === 0 || game.held.length === 5) return game
  return { ...game, dice: game.dice.map((face, index) => game.held.includes(index) ? face : rollDie()),
    rerolls: game.rerolls - 1 }
}

export function playPreviewAgent(game) {
  const { scores, agent } = game.players[game.turn % game.players.length]
  let dice = game.dice
  const ranked = () => categories.map((_, i) => i).filter(i => scores[i] === null)
    .map(i => {
      const { points, extra } = preview(scores, dice, i)
      const strategic = agent !== 'rules'
      const upperValue = strategic && upper(scores) < 63 && i < 6 ? points / 3 : 0
      return { i, weight: points + extra + upperValue }
    }).sort((a, b) => b.weight - a.weight)
  for (let left = game.rerolls; left > 0; left--) {
    const high = agent === 'challenge250' || agent === 'challenge280'
    if (ranked()[0].weight >= (high ? 32 : 24)) break
    const faces = [1, 2, 3, 4, 5, 6]
    const group = faces.reduce((best, face) =>
      dice.filter(d => d === face).length >= dice.filter(d => d === best).length ? face : best, 1)
    dice = dice.map(face => face === group ? face : rollDie())
  }
  return record(game, ranked()[0].i, dice)
}

export function rankPlayers(players) {
  return [...players].sort((a, b) => total(b.scores) - total(a.scores))
}
