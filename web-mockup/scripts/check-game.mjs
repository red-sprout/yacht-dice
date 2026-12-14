// Scripted checks for the mockup game rules. Run with `npm --prefix web-mockup run check`.
import assert from 'node:assert/strict'
import {
  activeIndex, bonus, makeSeats, outcomes, playPreviewAgent, preview, record, reroll, rerollsLeft, scoreDice,
  standings, startGame, toggleHold, total, upper,
} from '../src/game.js'

const results = []
function check(name, fn) {
  results.push(name)
  fn()
}

// Human seats pick the open slot with the most points; ties go to the lowest index.
function bestSlot(game) {
  const seat = game.players[activeIndex(game)]
  return seat.scores.map((value, i) => value === null ? i : -1).filter(i => i >= 0)
    .map(i => ({ i, value: preview(seat.scores, game.dice, i).points + preview(seat.scores, game.dice, i).extra }))
    .sort((a, b) => b.value - a.value || a.i - b.i)[0].i
}

function playOut(game) {
  let turns = 0
  while (!game.finished) {
    const seat = game.players[activeIndex(game)]
    game = seat.type === 'ai' ? playPreviewAgent(game) : record(game, bestSlot(game))
    turns += 1
  }
  return { game, turns }
}

check('scoring cases from docs/v1-rules.md', () => {
  const at = (dice, name) => scoreDice(dice)[['에이스', '듀얼', '트리플', '쿼드', '펜타', '헥사', '초이스', '포커', '풀 하우스', '스몰 스트레이트', '라지 스트레이트', '요트'].indexOf(name)]
  assert.equal(at([6, 6, 6, 6, 6], '풀 하우스'), 30)
  assert.equal(at([6, 6, 6, 6, 6], '포커'), 24)
  assert.equal(at([6, 6, 6, 6, 6], '요트'), 50)
  assert.equal(at([6, 6, 6, 6, 2], '풀 하우스'), 0)
  assert.equal(at([6, 6, 6, 6, 2], '포커'), 24)
  assert.equal(at([1, 2, 3, 4, 4], '스몰 스트레이트'), 15)
  assert.equal(at([1, 2, 3, 4, 4], '라지 스트레이트'), 0)
  for (const dice of [[1, 2, 3, 4, 5], [2, 3, 4, 5, 6]]) {
    assert.equal(at(dice, '스몰 스트레이트'), 15)
    assert.equal(at(dice, '라지 스트레이트'), 30)
  }
  assert.equal(at([3, 3, 2, 2, 2], '풀 하우스'), 12)
  assert.equal(at([1, 3, 4, 5, 6], '스몰 스트레이트'), 15)
})

check('same seed gives the same dice', () => {
  const a = startGame(makeSeats(1, 0), 2301)
  const b = startGame(makeSeats(1, 0), 2301)
  assert.deepEqual(a.dice, b.dice)
  assert.deepEqual(reroll(a).dice, reroll(b).dice)
})

check('held dice stay and only two more rolls are allowed', () => {
  let game = startGame(makeSeats(1, 0), 77)
  assert.equal(rerollsLeft(game), 2)
  game = toggleHold(toggleHold(game, 0), 3)
  const kept = [game.dice[0], game.dice[3]]
  game = reroll(game)
  assert.deepEqual([game.dice[0], game.dice[3]], kept)
  assert.equal(rerollsLeft(game), 1)
  game = reroll(toggleHold(toggleHold(game, 0), 3))
  assert.equal(rerollsLeft(game), 0)
  const after = reroll(game)
  assert.equal(after, game, 'a third reroll must be refused')
  assert.equal(toggleHold(game, 1), game, 'holding is refused once no rolls are left')
  const allHeld = [0, 1, 2, 3, 4].reduce((g, i) => toggleHold(g, i), startGame(makeSeats(1, 0), 5))
  assert.equal(reroll(allHeld), allHeld, 'rolling with all five held is refused')
})

check('recording right after the first roll ends the turn', () => {
  const game = startGame(makeSeats(2, 0), 9)
  const next = record(game, 6)
  assert.equal(next.players[0].scores[6], game.dice.reduce((a, b) => a + b, 0))
  assert.equal(activeIndex(next), 1)
  assert.equal(rerollsLeft(next), 2)
})

check('zero is a record and a filled slot cannot be reused', () => {
  let game = { ...startGame(makeSeats(1, 0), 3), dice: [1, 2, 3, 5, 6] }
  game = record(game, 11)
  assert.equal(game.players[0].scores[11], 0)
  assert.equal(total(game.players[0].scores), 0)
  const again = record({ ...game, dice: [4, 4, 4, 4, 4] }, 11)
  assert.equal(again.players[0].scores[11], 0, 'the zero stays')
  assert.equal(again.turn, game.turn, 'the turn does not move on')
})

check('upper 62 and 63, bonus applied once', () => {
  const s62 = [3, 8, 12, 16, 15, 8, null, null, null, null, null, null]
  const s63 = [3, 8, 12, 16, 15, 9, null, null, null, null, null, null]
  assert.equal(upper(s62), 62)
  assert.equal(bonus(s62), 0)
  assert.equal(total(s62), 62)
  assert.equal(upper(s63), 63)
  assert.equal(bonus(s63), 35)
  assert.equal(total(s63), 98)
  const withLower = [...s63.slice(0, 6), 20, 24, 0, 15, 30, 50]
  assert.equal(total(withLower), 63 + 35 + 139)
  const beforeSix = [3, 8, 12, 16, 15, null, null, null, null, null, null, null]
  assert.deepEqual(preview(beforeSix, [6, 6, 1, 1, 1], 5), { points: 12, extra: 35 })
  assert.deepEqual(preview(beforeSix, [6, 1, 1, 1, 1], 5), { points: 6, extra: 0 })
  const already = [3, 8, 12, 16, 25, null, null, null, null, null, null, null]
  assert.deepEqual(preview(already, [6, 6, 6, 1, 1], 5), { points: 18, extra: 0 })
  const upper33 = [3, 8, 12, 10, 0, null, null, null, null, null, null, null]
  assert.equal(upper(upper33), 33)
  assert.deepEqual(preview(upper33, [6, 6, 6, 6, 6], 5), { points: 30, extra: 35 })
  assert.deepEqual(preview(upper33, [6, 6, 6, 6, 6], 11), { points: 50, extra: 0 })
  assert.deepEqual(preview(upper33, [6, 6, 6, 6, 1], 5), { points: 24, extra: 0 })
})

check('solo game: 12 turns with seed 2301', () => {
  const { game, turns } = playOut(startGame(makeSeats(1, 0), 2301))
  assert.equal(turns, 12)
  assert.ok(game.players[0].scores.every(value => value !== null))
  assert.equal(outcomes(game), null, 'solo games stay out of win rates')
  assert.equal(record(game, 0), game)
  assert.equal(reroll(game), game)
  results.push(`  solo total ${total(game.players[0].scores)} (upper ${upper(game.players[0].scores)}, bonus ${bonus(game.players[0].scores)})`)
})

check('mixed game: person and AI, 24 turns with seed 2302', () => {
  const seats = makeSeats(2, 1)
  const { game, turns } = playOut(startGame(seats, 2302))
  assert.equal(turns, 24)
  assert.equal(game.history.length, 24)
  assert.deepEqual(game.history.map(item => item.turn % 2 === 0 ? 'human' : 'ai').reverse(), game.history.map(item => item.type).reverse())
  assert.ok(game.history.every(item => item.rolls >= 1 && item.rolls <= 3))
  const result = outcomes(game)
  assert.equal(result.filter(r => r === 'win').length + result.filter(r => r === 'draw').length >= 1, true)
  results.push(`  totals ${game.players.map(seat => `${seat.name} ${total(seat.scores)}`).join(', ')} -> ${result.join(', ')}`)
})

check('four seats finish after 48 turns', () => {
  const { game, turns } = playOut(startGame(makeSeats(4, 2), 4404))
  assert.equal(turns, 48)
  assert.ok(game.players.every(seat => seat.scores.every(value => value !== null)))
})

check('tie: shared first place counts as a draw', () => {
  const scores = [1, 2, 3, 4, 5, 6, 10, 0, 0, 0, 0, 0]
  const game = { players: [{ name: 'A', type: 'human', scores }, { name: 'B', type: 'ai', agent: 'average', scores: [...scores] }, { name: 'C', type: 'human', scores: [...scores.slice(0, 11), 0].map((v, i) => i === 6 ? 5 : v) }] }
  assert.deepEqual(outcomes(game), ['draw', 'draw', 'loss'])
  assert.deepEqual(standings(game.players).map(entry => entry.rank), [1, 1, 3])
})

console.log(results.map(line => line.startsWith('  ') ? line : `ok - ${line}`).join('\n'))
