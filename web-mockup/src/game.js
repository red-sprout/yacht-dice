// Display labels and setup helpers. Dice, scores, bonuses, turns and rankings come from
// the Kotlin server; this file computes none of them.
export const categoryIds = [
  'ONES', 'TWOS', 'THREES', 'FOURS', 'FIVES', 'SIXES',
  'CHOICE', 'FOUR_OF_A_KIND', 'FULL_HOUSE', 'SMALL_STRAIGHT', 'LARGE_STRAIGHT', 'YACHT',
]
export const categoryLabels = {
  ONES: '에이스', TWOS: '듀얼', THREES: '트리플', FOURS: '쿼드', FIVES: '펜타', SIXES: '헥사',
  CHOICE: '초이스', FOUR_OF_A_KIND: '포커', FULL_HOUSE: '풀 하우스',
  SMALL_STRAIGHT: '스몰 스트레이트', LARGE_STRAIGHT: '라지 스트레이트', YACHT: '요트',
}

export function gameMode(count, aiCount) {
  if (count === 1) return aiCount ? 'AI 점수 도전' : '점수 도전'
  if (aiCount === 0) return '사람끼리 대전'
  if (aiCount === count) return 'AI끼리 대전'
  return '사람과 AI 대전'
}

// Seats for the setup dialog. Automatic names follow the seat type; typed names stay.
export function makeSeats(count, aiCount, previous = [], defaultAgent = null) {
  const humans = count - aiCount
  return Array.from({ length: count }, (_, i) => {
    const type = i < humans ? 'human' : 'ai'
    const old = previous[i]
    const label = type === 'human' ? `플레이어 ${i + 1}` : `AI ${i - humans + 1}`
    const custom = old?.type === type && !/^(플레이어|AI) \d+$/.test(old.name)
    return {
      name: custom ? old.name : label,
      type,
      agentId: type === 'ai' ? (old?.type === 'ai' && old.agentId ? old.agentId : defaultAgent) : null,
    }
  })
}

export const isAgent = seat => seat.kind === 'agent'

// The seat whose turn it is, or null when the game has finished.
export const activeSeat = game => game?.turn ? game.seats[game.turn.seatIndex] : null

// Recorded turns, newest first, with how many times the dice were rolled and what was kept last.
export function recordedTurns(game) {
  const turns = []
  let rolls = 0
  let kept = null
  for (const event of game.history) {
    if (event.kind === 'ROLL') { rolls = 1; kept = null }
    if (event.kind === 'REROLL') {
      rolls += 1
      kept = event.dice.filter((_, i) => !event.positions.includes(i + 1))
    }
    if (event.kind === 'RECORD') turns.push({ ...event, rolls, kept, seat: game.seats[event.seatIndex] })
  }
  return turns.reverse()
}

// Positions (0-based) the seat in turn kept in its latest reroll this turn, for showing an AI's holds.
export function lastKept(game) {
  const turn = game.turn
  if (!turn) return []
  for (let i = game.history.length - 1; i >= 0; i--) {
    const event = game.history[i]
    if (event.seatIndex !== turn.seatIndex || event.turn !== turn.number) break
    if (event.kind === 'REROLL') return [0, 1, 2, 3, 4].filter(i => !event.positions.includes(i + 1))
  }
  return []
}
