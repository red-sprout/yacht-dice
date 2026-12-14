import React, { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  BarChart3, Bot, Check, CircleHelp, Dices, Gamepad2, LockKeyhole, Minus, Play, Plus, RotateCcw, UserRound, X,
} from 'lucide-react'
import evaluation from '../../docs/analysis/yacht-dp/summary.json'
import scoreData from 'virtual:yacht-scores'
import {
  UPPER_BONUS, activeIndex, agentConnection, agents, bonus, categories, demoGame,
  makeSeats, newSeed, outcomes, playPreviewAgent, preview, record, reroll, rerollsLeft, standings, startGame,
  toggleHold, total, upper,
} from './game'
import {
  categoryAlias, chartSeries, objectiveLabels, objectivePolicy, operationRows, policyRows, replayCases,
} from './policies'
import './style.css'

const pipPositions = [[], [4], [0, 8], [0, 4, 8], [0, 2, 6, 8], [0, 2, 4, 6, 8], [0, 2, 3, 5, 6, 8]]
const historyKey = 'yacht-web-mockup:games-v2'
const number = value => value.toLocaleString('ko-KR')
// Rates under 1% keep three decimals so 0.464% and 0.122% stay distinguishable.
const percent = (rate, digits) => `${(rate * 100).toFixed(digits ?? (Math.abs(rate) < 0.01 && rate !== 0 ? 3 : 2))}%`
const pointDiff = (rate, digits) => `${rate > 0 ? '+' : rate < 0 ? '−' : ''}${Math.abs(rate * 100).toFixed(digits ?? (Math.abs(rate) < 0.01 ? 3 : 2))}%p`
const signed = (value, digits = 2) => `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value).toFixed(digits)}`
const urlSeed = (() => {
  const raw = new URLSearchParams(window.location.search).get('seed')
  return raw !== null && /^\d+$/.test(raw) ? Number(raw) >>> 0 : null
})()
const aiDelay = Number(new URLSearchParams(window.location.search).get('ai-delay') ?? 450)

function Die({ face }) {
  return <span className="die-face" aria-hidden="true">
    {Array.from({ length: 9 }, (_, i) => <i key={i} className={pipPositions[face].includes(i) ? 'pip' : ''} />)}
  </span>
}

function SeatIcon({ seat, size = 16 }) {
  const Icon = seat.type === 'ai' ? Bot : UserRound
  return <Icon size={size} aria-hidden="true" />
}

const seatKind = seat => seat.type === 'ai' ? agents[seat.agent].name : '사람'

function Action({ icon: Icon, children, secondary = false, className = '', ...props }) {
  return <button className={`button ${secondary ? 'secondary' : 'primary'} ${className}`} {...props}>
    {Icon && <Icon size={17} aria-hidden="true" />}{children}
  </button>
}

function gameMode(count, aiCount) {
  if (count === 1) return aiCount ? 'AI 점수 도전' : '점수 도전'
  if (aiCount === 0) return '사람끼리 대전'
  if (aiCount === count) return 'AI끼리 대전'
  return '사람과 AI 대전'
}

function Setup({ close, begin }) {
  const dialog = useRef(null)
  const [count, setCount] = useState(4)
  const [aiCount, setAiCount] = useState(2)
  const [seats, setSeats] = useState(() => makeSeats(4, 2))
  useEffect(() => { dialog.current.showModal() }, [])

  function change(nextCount, nextAi) {
    const ai = Math.max(0, Math.min(nextCount, nextAi))
    setCount(nextCount)
    setAiCount(ai)
    setSeats(current => makeSeats(nextCount, ai, current))
  }
  const changeSeat = (index, fields) => setSeats(current => current.map((seat, i) => i === index ? { ...seat, ...fields } : seat))

  return <dialog ref={dialog} className="setup" onCancel={close} aria-labelledby="setup-title">
    <form onSubmit={event => { event.preventDefault(); begin(seats) }}>
      <div className="dialog-head"><h2 id="setup-title">새 게임</h2>
        <button type="button" className="icon-button" onClick={close} aria-label="새 게임 닫기"><X size={20} /></button>
      </div>
      <div className="setup-counts">
        <fieldset><legend>전체 인원</legend><div className="segments">
          {[1, 2, 3, 4].map(n => <button key={n} type="button" aria-pressed={count === n}
            onClick={() => change(n, aiCount)}>{n}명</button>)}
        </div></fieldset>
        <fieldset><legend>AI 자리</legend><div className="stepper">
          <button type="button" aria-label="AI 자리 하나 줄이기" disabled={!aiCount} onClick={() => change(count, aiCount - 1)}><Minus size={18} /></button>
          <strong aria-live="polite">{aiCount}자리</strong>
          <button type="button" aria-label="AI 자리 하나 늘리기" disabled={aiCount === count} onClick={() => change(count, aiCount + 1)}><Plus size={18} /></button>
        </div></fieldset>
      </div>
      <div className="setup-seats">
        {seats.map((seat, i) => <div className="setup-seat" key={i}>
          <span className="seat-icon"><SeatIcon seat={seat} size={17} /></span>
          <label><span>{i + 1}번 자리 · {seat.type === 'ai' ? 'AI' : '사람'}</span>
            <input aria-label={`${i + 1}번 자리 이름`} value={seat.name} onChange={event => changeSeat(i, { name: event.target.value })} maxLength={16} />
          </label>
          {seat.type === 'ai' ? <label><span>AI 종류</span><select aria-label={`${i + 1}번 자리 AI 종류`} aria-describedby={`agent-note-${i}`}
            value={seat.agent} onChange={event => changeSeat(i, { agent: event.target.value })}>
            {Object.entries(agents).map(([id, agent]) => <option key={id} value={id}>{agent.name}</option>)}
          </select></label> : <span />}
          {seat.type === 'ai' && <p className="agent-note" id={`agent-note-${i}`}>{agents[seat.agent].objective}</p>}
        </div>)}
      </div>
      {aiCount > 0 && <p className="setup-note">AI 자리는 모두 {agentConnection}으로 플레이합니다. 실제 policy는 아직 연결하지 않았습니다.</p>}
      <div className="dialog-foot"><span>{gameMode(count, aiCount)} · 사람 {count - aiCount}명, AI {aiCount}명</span>
        <Action icon={Play} type="submit">게임 시작</Action></div>
    </form>
  </dialog>
}

const scoreRows = [
  ...[0, 1, 2, 3, 4, 5].map(index => ({ kind: 'slot', index })),
  { kind: 'upper' }, { kind: 'bonus' },
  ...[6, 7, 8, 9, 10, 11].map(index => ({ kind: 'slot', index })),
]

function Scorecard({ game, selection, setSelection }) {
  const active = activeIndex(game)
  const activeSeat = game.players[active]
  const playable = activeSeat?.type === 'human'
  return <section className="card scorecard" aria-labelledby="scorecard-title">
    <div className="card-head"><div><h2 id="scorecard-title">점수표</h2><p>상단 합계 63점 이상이면 +35점</p></div></div>
    <div className="table-wrap">
      <table>
        <thead><tr><th scope="col">항목</th>{game.players.map((seat, index) =>
          <th key={index} scope="col" className={active === index ? 'active-col' : ''} aria-current={active === index ? 'true' : undefined}>
            <span className="score-name"><SeatIcon seat={seat} size={13} />{seat.name}</span>
            {active === index && <small className="turn-tag">차례</small>}
          </th>)}</tr></thead>
        <tbody>
          {scoreRows.map(row => row.kind === 'slot'
            ? <SlotRow key={row.index} index={row.index} {...{ game, active, playable, selection, setSelection }} />
            : <tr key={row.kind} className="sum-row">
              <th scope="row">{row.kind === 'upper' ? <>상단 합계 <small>/ 63</small></> : '상단 보너스'}</th>
              {game.players.map((seat, i) => {
                const allUpper = seat.scores.slice(0, 6).every(value => value !== null)
                const value = row.kind === 'upper' ? upper(seat.scores)
                  : bonus(seat.scores) ? UPPER_BONUS : allUpper ? 0 : null
                return <td key={i} className={active === i ? 'active-col' : ''}>
                  {value === null ? <span className="dash" aria-label="미정">—</span> : value}
                </td>
              })}
            </tr>)}
        </tbody>
        <tfoot><tr><th scope="row">총점</th>{game.players.map((seat, i) =>
          <td key={i} className={active === i ? 'active-col' : ''}>{total(seat.scores)}</td>)}</tr></tfoot>
      </table>
    </div>
    <div className="table-key" aria-hidden="true">
      <span><i className="key-option">15</i>지금 기록할 점수</span>
      <span><i className="key-filled">0</i>채운 칸</span>
      <span><i className="key-empty">—</i>빈칸</span>
    </div>
  </section>
}

function SlotRow({ index, game, active, playable, selection, setSelection }) {
  const name = categories[index]
  return <tr>
    <th scope="row"><span className="slot-name">{index < 6 && <span className="mini-die"><Die face={index + 1} /></span>}{name}</span></th>
    {game.players.map((seat, i) => {
      const slot = seat.scores[index]
      const open = slot === null
      const option = open && playable && active === i
      const estimate = option ? preview(seat.scores, game.dice, index) : null
      const chosen = option && selection === index
      return <td key={i} className={active === i ? 'active-col' : ''}>
        {estimate ? <button className={`score-option ${chosen ? 'chosen' : ''} ${estimate.points === 0 ? 'zero' : ''}`}
          aria-label={`${name}에 ${estimate.points}점 기록${estimate.extra ? ', 상단 보너스 35점' : ''}`}
          aria-pressed={chosen} onClick={event => {
            setSelection(chosen ? null : index)
            // A keyboard choice moves focus to 기록, which comes earlier in the tab order.
            if (event.detail === 0 && !chosen) setTimeout(() => document.getElementById('record-button')?.focus(), 0)
          }}>
          {chosen && <Check size={11} aria-hidden="true" />}{estimate.points}
          {estimate.extra > 0 && <small>+35</small>}
        </button> : open ? <span className="dash" aria-label="빈칸">—</span> : <span className="recorded">{slot}</span>}
      </td>
    })}
  </tr>
}

function Roster({ game }) {
  const active = activeIndex(game)
  return <ol className="roster" style={{ '--seats': game.players.length }} aria-label="참가자">
    {game.players.map((seat, i) => <li key={i} className={`seat ${active === i ? 'current' : ''}`} aria-current={active === i ? 'step' : undefined}>
      <span className="seat-icon"><SeatIcon seat={seat} size={17} /></span>
      <div className="seat-name"><strong>{seat.name}</strong><small>{seatKind(seat)}{active === i ? ' · 차례' : ''}</small></div>
      <b>{total(seat.scores)}</b>
    </li>)}
  </ol>
}

function DiceTable({ game, seat, selection, setSelection, setGame }) {
  const human = seat.type === 'human'
  const left = rerollsLeft(game)
  const estimate = selection === null ? null : preview(seat.scores, game.dice, selection)
  const firstDie = useRef(null)
  const focusAfterRecord = useRef(false)
  useEffect(() => {
    if (focusAfterRecord.current && human) firstDie.current?.focus({ preventScroll: true })
    focusAfterRecord.current = false
  }, [game.turn, human])

  function roll() {
    setSelection(null)
    setGame(reroll)
  }
  function save() {
    focusAfterRecord.current = true
    setGame(current => record(current, selection))
    setSelection(null)
  }
  const before = total(seat.scores)
  return <section className="felt" aria-labelledby="turn-title">
    <div className="felt-heading"><div>
      <span className="round-label">라운드 {Math.floor(game.turn / game.players.length) + 1} / 12</span>
      <h2 id="turn-title">{seat.name} 차례</h2>
      {!human && <p className="turn-note">{agents[seat.agent].name} · {agentConnection}</p>}
    </div></div>
    <div className="dice-tray" role="group" aria-label="주사위. 남길 주사위를 고르면 자물쇠가 표시됩니다">
      {game.dice.map((face, index) => {
        const kept = game.held.includes(index)
        return <div key={index} className="die-slot">
          <button ref={index === 0 ? firstDie : undefined} className={`die-button ${kept ? 'held' : ''}`} disabled={!human || !left}
            aria-label={`${index + 1}번 주사위 ${face}${kept ? ', 남김' : ''}`} aria-pressed={kept}
            onClick={() => setGame(current => toggleHold(current, index))}>
            <Die face={face} />
          </button>
          <span className="die-hold" aria-hidden="true">{kept && <><LockKeyhole size={13} />남김</>}</span>
        </div>
      })}
    </div>
    <div className="felt-actions">
      <span className="reroll-count" aria-live="polite">{left}번 남음</span>
      {human && <Action secondary icon={RotateCcw} onClick={roll} disabled={left === 0 || game.held.length === 5}>다시 굴리기</Action>}
    </div>
    {human && <div className="record-bar">
      <div className="bar-dice" aria-hidden="true">{game.dice.map((face, i) =>
        <span key={i} className={game.held.includes(i) ? 'held' : ''}><Die face={face} /></span>)}</div>
      <div className="record-text" aria-live="polite">
        <span>기록할 칸</span>
        {estimate ? <><strong>{categories[selection]} {estimate.points}점{estimate.extra ? ' + 보너스 35점' : ''}</strong>
          <b>총점 {before} → {before + estimate.points + estimate.extra}</b></> : <strong className="none">—</strong>}
      </div>
      <Action id="record-button" icon={Check} onClick={save} disabled={!estimate}>기록</Action>
    </div>}
  </section>
}

function keptText(item) {
  if (!item.kept?.length) return `${item.rolls ?? 1}번 굴림`
  const last = item.kept.at(-1)
  return `${item.rolls}번 굴림 · ${last.length ? `${last.join(' ')} 남김` : '모두 다시 굴림'}`
}

function Recent({ game }) {
  return <section className="card recent" aria-labelledby="recent-title"><div className="card-head"><h2 id="recent-title">최근 기록</h2></div>
    {game.history.length ? <ul>{game.history.slice(0, 4).map(item => <li key={item.turn}>
      <SeatIcon seat={item} size={14} />
      <div><strong>{item.name}</strong> <span>{categories[item.category]}</span><small>{keptText(item)}</small></div>
      <b>{item.points}점{item.extra ? ' +35' : ''}</b>
    </li>)}</ul> : <p className="empty">아직 기록한 칸이 없습니다.</p>}
  </section>
}

function Results({ game, onNew, onMonitor }) {
  const table = standings(game.players)
  const best = table[0].score
  const winners = table.filter(entry => entry.score === best)
  const solo = game.players.length === 1
  return <section className="card result" aria-labelledby="result-title">
    <h2 id="result-title">{solo ? '점수 도전 완료' : winners.length > 1 ? '공동 1위' : `${winners[0].seat.name} 승리`}</h2>
    <strong className="winning-total">{best}<small>점</small></strong>
    {winners.length > 1 && <p>{winners.map(entry => entry.seat.name).join(', ')}</p>}
    {solo && <p>혼자 한 게임은 대전 승률에 넣지 않습니다.</p>}
    {!solo && <ol>{table.map(entry => <li key={entry.index}>
      <span className="rank">{entry.rank === 1 && winners.length > 1 ? '공동 1위' : `${entry.rank}위`}</span>
      <SeatIcon seat={entry.seat} size={15} /><strong>{entry.seat.name}</strong><small>{seatKind(entry.seat)}</small>
      <b>{entry.score}점</b>
    </li>)}</ol>}
    <div className="result-actions">
      {!solo && <Action secondary onClick={onMonitor}>경기 기록 보기</Action>}
      <Action icon={Plus} onClick={onNew}>새 게임</Action>
    </div>
  </section>
}

function GamePage({ game, setGame, selection, setSelection, openSetup, openRecords }) {
  const seat = game.players[Math.max(0, activeIndex(game))]
  const humans = game.players.filter(player => player.type === 'human').length
  const hasAi = humans < game.players.length
  return <>
    <div className="page-heading"><div>
      <h1>{game.isSample ? '샘플 경기' : gameMode(game.players.length, game.players.length - humans)}</h1>
      <p>{game.isSample ? '중간부터 이어지는 예시 경기. 경기 기록에는 넣지 않습니다.'
        : `${game.players.length}명 · 사람 ${humans}, AI ${game.players.length - humans} · 시드 ${game.seed}`}</p>
    </div><Action secondary icon={Plus} onClick={openSetup}>새 게임</Action></div>
    <Roster game={game} />
    <div className="game-layout">
      <div className="left-stack">
        {game.finished ? <Results game={game} onNew={openSetup} onMonitor={openRecords} />
          : <DiceTable {...{ game, seat, selection, setSelection, setGame }} />}
        <Recent game={game} />
      </div>
      <Scorecard {...{ game, selection, setSelection }} />
    </div>
    {hasAi && <p className="game-foot">AI 자리 출처: {agentConnection}. 실제 policy의 평가는 모니터링의 AI 평가에 있습니다.</p>}
  </>
}

/* Monitoring */

function SourceLine({ children }) {
  return <p className="source-line">{children}</p>
}

function Metric({ title, value, detail, sub }) {
  return <article className="card metric"><h3>{title}</h3><strong>{value}</strong>
    {detail && <small>{detail}</small>}{sub && <small className="metric-sub">{sub}</small>}</article>
}

const metricValue = (entry, metric) => metric === 'mean' ? entry.mean : entry[metric].rate
const metricInterval = (entry, metric) => metric === 'mean' ? entry.mean_ci : entry[metric].ci
const formatMetric = (value, metric) => metric === 'mean' ? `${value.toFixed(2)}점` : percent(value)

function DotPlot({ metric }) {
  const rows = policyRows.map(row => ({ ...row, entry: evaluation.policies[row.id] }))
  const highs = rows.map(row => metricInterval(row.entry, metric)[1])
  const lows = rows.map(row => metricInterval(row.entry, metric)[0])
  const step = metric === 'mean' ? 10 : metric === '250' ? 0.02 : 0.001
  const min = metric === 'mean' ? Math.floor(Math.min(...lows) / step) * step : 0
  const max = Math.ceil(Math.max(...highs) / step) * step
  const position = value => `${((value - min) / (max - min)) * 100}%`
  const ticks = Array.from({ length: Math.round((max - min) / step) + 1 }, (_, i) => min + i * step)
  const target = objectivePolicy[metric]
  return <figure className="dot-plot" aria-label={`${objectiveLabels[metric]} 정책별 값과 95% 구간`}>
    {rows.map(row => {
      const [low, high] = metricInterval(row.entry, metric)
      const value = metricValue(row.entry, metric)
      const focus = row.id === target
      return <div className={`dot-row ${focus ? 'focus' : ''}`} key={row.id}>
        <span className="dot-label">{row.name}{focus && <small>목표 DP</small>}</span>
        <span className="dot-track">
          <i className="whisker" style={{ left: position(low), width: `calc(${position(high)} - ${position(low)})` }} />
          <i className={`marker ${focus ? 'square' : ''}`} style={{ left: position(value) }} />
        </span>
        <span className="dot-value"><b>{formatMetric(value, metric)}</b>
          {metric !== 'mean' && <small>{number(row.entry[metric].hits)}건 / {number(row.entry.size)}</small>}</span>
      </div>
    })}
    <div className="dot-row axis" aria-hidden="true"><span /><span className="dot-track">
      {ticks.map(tick => <i key={tick} style={{ left: position(tick) }}>{metric === 'mean' ? tick : percent(tick, metric === '280' ? 1 : 0)}</i>)}
    </span><span /></div>
    <figcaption>점은 관측값, 가로선은 95% 구간입니다. 사각형은 해당 목표를 최적화한 DP입니다.</figcaption>
  </figure>
}

function survival(histogram, size, score) {
  let count = 0
  for (let i = score; i < histogram.length; i++) count += histogram[i]
  return count / size
}

function DistributionChart() {
  const [range, setRange] = useState('all')
  const [focus, setFocus] = useState('mean-dp')
  const width = 640
  const height = 290
  const pad = { left: 52, right: 16, top: 14, bottom: 38 }
  const tail = range === 'tail'
  const [xMin, xMax] = tail ? [220, 300] : [80, 300]
  const yLow = 0.0001
  const yHigh = 0.3
  const x = score => pad.left + (score - xMin) / (xMax - xMin) * (width - pad.left - pad.right)
  const y = rate => tail
    ? pad.top + (Math.log10(yHigh) - Math.log10(rate)) / (Math.log10(yHigh) - Math.log10(yLow)) * (height - pad.top - pad.bottom)
    : pad.top + (1 - rate) * (height - pad.top - pad.bottom)
  const yTicks = tail ? [0.0001, 0.001, 0.01, 0.1] : [0, 0.25, 0.5, 0.75, 1]
  const xTicks = tail ? [220, 240, 260, 280, 300] : [100, 150, 200, 250, 300]
  const paths = chartSeries.map(series => {
    const { histogram, size } = scoreData.counts[series.id]
    let d = ''
    let drawing = false
    for (let score = xMin; score <= xMax; score++) {
      const rate = survival(histogram, size, score)
      if (tail && rate < yLow) { drawing = false; continue }
      d += `${drawing ? 'L' : 'M'}${x(score).toFixed(1)},${y(rate).toFixed(1)}`
      drawing = true
    }
    return { ...series, d }
  })
  const ordered = [...paths.filter(path => path.id !== focus), paths.find(path => path.id === focus)]
  return <section className="card monitor-card" aria-labelledby="dist-title">
    <div className="card-head"><div><h2 id="dist-title">점수 분포</h2>
      <p>각 점수 이상을 받은 판의 비율. DP 모방은 학습 시드 3개 × {number(scoreData.games)}판</p></div>
      <div className="segments" role="group" aria-label="점수 구간">
        <button aria-pressed={!tail} onClick={() => setRange('all')}>전체</button>
        <button aria-pressed={tail} onClick={() => setRange('tail')}>220점 이상, 로그 눈금</button>
      </div></div>
    <div className="chart-scroll">
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`정책별 점수 이상 달성 비율, ${tail ? '220점에서 300점, 로그 눈금' : '80점에서 300점'}`}>
        {yTicks.map(tick => <g key={tick}>
          <line className="grid" x1={pad.left} x2={width - pad.right} y1={y(tick)} y2={y(tick)} />
          <text className="tick" x={pad.left - 8} y={y(tick) + 4} textAnchor="end">{percent(tick, tail ? (tick < 0.001 ? 2 : tick < 0.01 ? 1 : 0) : 0)}</text>
        </g>)}
        {xTicks.map(tick => <text key={tick} className="tick" x={x(tick)} y={height - pad.bottom + 18} textAnchor="middle">{tick}</text>)}
        {[250, 280].filter(mark => mark >= xMin).map(mark => <g key={mark}>
          <line className="target-line" x1={x(mark)} x2={x(mark)} y1={pad.top} y2={height - pad.bottom} />
          <text className="tick" x={x(mark) + 4} y={pad.top + 10}>{mark}점</text>
        </g>)}
        <text className="axis-title" x={(width + pad.left) / 2} y={height - 4} textAnchor="middle">최종 점수</text>
        {ordered.map(path => <path key={path.id} d={path.d} className={`series ${path.id === focus ? 'focus' : ''}`} strokeDasharray={path.dash || undefined} />)}
      </svg>
    </div>
    <div className="legend" role="group" aria-label="강조할 정책">
      {chartSeries.map(series => <button key={series.id} aria-pressed={focus === series.id} onClick={() => setFocus(series.id)}>
        <svg width="30" height="10" aria-hidden="true"><line x1="1" x2="29" y1="5" y2="5" strokeDasharray={series.dash || undefined} /></svg>{series.name}
      </button>)}
    </div>
  </section>
}

function PolicyTable() {
  const interval = ci => `${percent(ci[0])}–${percent(ci[1])}`
  return <section className="card monitor-card" aria-labelledby="policy-table-title">
    <div className="card-head"><div><h2 id="policy-table-title">정책별 결과</h2>
      <p>평가 시드 {evaluation.first_seed}–{evaluation.last_seed}. 괄호는 95% 구간</p></div></div>
    <div className="table-wrap"><table className="data-table">
      <thead><tr><th scope="col">정책</th><th scope="col">표본</th><th scope="col">평균 총점</th><th scope="col">p50 / p90 / p99</th>
        <th scope="col">250점 이상</th><th scope="col">280점 이상</th></tr></thead>
      <tbody>{policyRows.map(row => {
        const entry = evaluation.policies[row.id]
        return <tr key={row.id}>
          <th scope="row">{row.name}<small>{row.makeup}</small></th>
          <td>{number(entry.size)}판</td>
          <td><b>{entry.mean.toFixed(2)}</b><small>{entry.mean_ci[0].toFixed(2)}–{entry.mean_ci[1].toFixed(2)}</small></td>
          <td>{entry.quantiles.p50} / {entry.quantiles.p90} / {entry.quantiles.p99}</td>
          <td><b>{number(entry['250'].hits)}건, {percent(entry['250'].rate)}</b><small>{interval(entry['250'].ci)}</small></td>
          <td><b>{number(entry['280'].hits)}건, {percent(entry['280'].rate)}</b><small>{interval(entry['280'].ci)}</small></td>
        </tr>
      })}</tbody>
    </table></div>
    <SourceLine>규칙 기반 상대는 이번 공통 시드 평가에 없습니다. DP 모방의 구간은 학습 시드 3개를 고정하고 게임 시드 단위로 복원 추출했습니다.</SourceLine>
  </section>
}

function PairedTable() {
  const rows = [['250-dp', '250점 DP'], ['280-dp', '280점 DP']]
  const ci = (pair, format) => `${format(pair[0])} ~ ${format(pair[1])}`
  return <section className="card monitor-card" aria-labelledby="paired-title">
    <div className="card-head"><div><h2 id="paired-title">평균 DP와 같은 판 비교</h2>
      <p>같은 시드끼리 짝지은 차이. 괄호는 paired bootstrap 95% 구간(10,000회)</p></div></div>
    <div className="table-wrap"><table className="data-table">
      <thead><tr><th scope="col">정책</th><th scope="col">평균 총점 차이</th><th scope="col">250점 이상 차이</th><th scope="col">280점 이상 차이</th>
        <th scope="col">평균 DP보다 높음 / 같음 / 낮음</th></tr></thead>
      <tbody>{rows.map(([id, name]) => {
        const diff = evaluation.differences_from_mean_dp[id]
        const pair = scoreData.paired[id]
        return <tr key={id}><th scope="row">{name}</th>
          <td><b>{signed(diff.mean.difference)}점</b><small>{ci(diff.mean.paired_ci, v => signed(v))}</small></td>
          <td><b>{pointDiff(diff['250'].difference)}</b><small>{ci(diff['250'].paired_ci, v => pointDiff(v))}</small></td>
          <td><b>{pointDiff(diff['280'].difference)}</b><small>{ci(diff['280'].paired_ci, v => pointDiff(v))}</small></td>
          <td>{number(pair.higher)} / {number(pair.equal)} / {number(pair.lower)}판</td>
        </tr>
      })}</tbody>
    </table></div>
  </section>
}

function Missing() { return <span className="missing">기록 없음</span> }

function OperationsTable() {
  const regret = (value, objective) => value === null ? <Missing /> : value === 'reference' ? <span className="reference">기준</span>
    : objective === 'mean' ? `${value.toFixed(3)}점` : `${value.toFixed(2)}%p`
  const measured = (value, unit) => value === null ? <Missing /> : `${number(value)}${unit}`
  return <section className="card monitor-card" aria-labelledby="ops-title">
    <div className="card-head"><div><h2 id="ops-title">Action regret와 응답</h2>
      <p>Action regret는 같은 상태에서 같은 목표의 DP가 고른 행동과의 차이입니다. 평균 목표는 점, 목표 점수는 %p</p></div></div>
    <div className="table-wrap"><table className="data-table">
      <thead><tr><th scope="col">policy</th><th scope="col">Action regret 평균</th><th scope="col">Action regret 250점</th><th scope="col">Action regret 280점</th>
        <th scope="col">p95 latency</th><th scope="col">Timeout rate</th><th scope="col">Fallback rate</th><th scope="col">Invalid actions</th></tr></thead>
      <tbody>{operationRows.map(row => <tr key={row.name}>
        <th scope="row">{row.name}{row.note && <small>{row.note}{row.source ? ` · ${row.source}` : ''}</small>}</th>
        <td>{regret(row.regret.mean, 'mean')}</td><td>{regret(row.regret[250], '250')}</td><td>{regret(row.regret[280], '280')}</td>
        <td>{measured(row.latency, ' ms')}</td><td>{measured(row.timeout, '%')}</td><td>{measured(row.fallback, '%')}</td>
        <td>{measured(row.invalid, '건')}</td>
      </tr>)}</tbody>
    </table></div>
    <SourceLine>기록 없음은 측정하지 않았다는 뜻이고 0건과 다릅니다. 실제 앱에서는 결정마다 policy 버전, 응답 시간, timeout, fallback, action masking 결과를 저장합니다.</SourceLine>
  </section>
}

function actionText(action) {
  return action.kind === 'record'
    ? `${categoryAlias[action.category]}에 ${action.points}점 기록`
    : action.held.length ? `${action.held.join(' ')} 남기고 다시 굴리기` : '모두 다시 굴리기'
}

function CaseSummary({ openCase }) {
  return <section className="card monitor-card" aria-labelledby="cases-title">
    <div className="card-head"><div><h2 id="cases-title">선택이 갈린 장면</h2>
      <p>평균 DP가 진행한 첫 {evaluation.example_seed_count}개 시드에서 찾은 실제 상태</p></div></div>
    <ul className="case-list">{replayCases.map(item => {
      const example = evaluation.examples[item.id]
      const [first, second] = example.actions
      return <li key={item.id}>
        <div><strong>시드 {example.seed} · {example.turn}턴 · {example.dice.join(' ')}</strong>
          <span>{first.chosen_by.map(policyName).join(', ')}: {actionText(first)}</span>
          <span>{second.chosen_by.map(policyName).join(', ')}: {actionText(second)}</span></div>
        <Action secondary onClick={() => openCase(item.id)}>사례 보기</Action>
      </li>
    })}</ul>
  </section>
}

function policyName(id) {
  return policyRows.find(row => row.id === id)?.name ?? id
}

function Benchmark({ openCase }) {
  const [metric, setMetric] = useState('mean')
  const p = evaluation.policies
  return <>
    <SourceLine>출처: docs/analysis/yacht-dp/summary.json, scores.csv.gz · 평가 시드 {evaluation.first_seed}–{evaluation.last_seed} · 정책마다 같은 {number(evaluation.games_per_checkpoint)}판의 주사위 난수표</SourceLine>
    <div className="metrics">
      <Metric title="평균 DP · 평균 총점" value={`${p['mean-dp'].mean.toFixed(2)}점`} detail={`95% 구간 ${p['mean-dp'].mean_ci.map(v => v.toFixed(2)).join('–')}`} />
      <Metric title="250점 DP · 250점 이상" value={percent(p['250-dp']['250'].rate)} detail={`${number(p['250-dp'].size)}판 중 ${p['250-dp']['250'].hits}건`}
        sub={`평균 DP보다 ${pointDiff(evaluation.differences_from_mean_dp['250-dp']['250'].difference)}`} />
      <Metric title="280점 DP · 280점 이상" value={percent(p['280-dp']['280'].rate)} detail={`${number(p['280-dp'].size)}판 중 ${p['280-dp']['280'].hits}건`}
        sub={`평균 DP보다 ${pointDiff(evaluation.differences_from_mean_dp['280-dp']['280'].difference)}`} />
      <Metric title="DP 모방 8만 회 · 평균 총점" value={`${p['imitation-80000'].mean.toFixed(2)}점`}
        detail={`평균 DP보다 ${(p['mean-dp'].mean - p['imitation-80000'].mean).toFixed(2)}점 낮음`} sub="학습 시드 3개 × 8,192판" />
    </div>
    <div className="monitor-grid">
      <section className="card monitor-card" aria-labelledby="compare-title">
        <div className="card-head monitor-chart-head"><div><h2 id="compare-title">정책 비교</h2><p>{objectiveLabels[metric]}, 95% 구간</p></div>
          <div className="segments" role="group" aria-label="비교 지표">{['mean', '250', '280'].map(id =>
            <button key={id} aria-pressed={metric === id} onClick={() => setMetric(id)}>{objectiveLabels[id]}</button>)}</div>
        </div>
        <DotPlot metric={metric} />
      </section>
      <CaseSummary openCase={openCase} />
    </div>
    <DistributionChart />
    <PolicyTable />
    <PairedTable />
    <OperationsTable />
  </>
}

function readHistory() {
  try {
    const games = JSON.parse(localStorage.getItem(historyKey) ?? '[]')
    return Array.isArray(games) ? games : []
  } catch { return [] }
}

function LiveStats({ games, onNew }) {
  const [size, setSize] = useState('all')
  const [lineup, setLineup] = useState('all')
  const matches = games.filter(game => game.players.length > 1)
  const solo = games.length - matches.length
  const shown = matches.filter(game => (size === 'all' || game.players.length === Number(size))
    && (lineup === 'all' || (lineup === 'ai' ? game.players.every(seat => seat.type === 'ai') : game.players.some(seat => seat.type === 'human'))))
  const entries = shown.flatMap(game => {
    const result = outcomes(game)
    return game.players.map((seat, i) => ({ group: seatKind(seat), result: result[i] }))
  })
  const order = ['사람', ...Object.values(agents).map(agent => agent.name)]
  const groups = order.filter(group => entries.some(entry => entry.group === group))
  return <>
    <SourceLine>출처: 이 브라우저에 저장한 목업 경기(localStorage). AI 자리는 {agentConnection}이며 실제 policy 결과가 아닙니다.</SourceLine>
    <section className="card monitor-card" aria-labelledby="live-title">
      <div className="card-head"><div><h2 id="live-title">경기 기록</h2>
        <p>끝낸 게임 {games.length}판 · 대전 {matches.length}판 · 점수 도전 {solo}판(승률 제외)</p></div>
        <Action secondary icon={Plus} onClick={onNew}>새 게임</Action></div>
      <div className="filters">
        <label>참가 인원<select value={size} onChange={event => setSize(event.target.value)}>
          <option value="all">전체</option>{[2, 3, 4].map(n => <option key={n} value={n}>{n}명</option>)}</select></label>
        <label>상대 구성<select value={lineup} onChange={event => setLineup(event.target.value)}>
          <option value="all">전체</option><option value="human">사람 포함</option><option value="ai">AI끼리</option></select></label>
        <label>규칙 버전<select value="v1" disabled><option value="v1">v1</option></select></label>
        <label>policy 버전<select value="mockup" disabled><option value="mockup">{agentConnection}</option></select></label>
      </div>
      {groups.length ? <div className="table-wrap"><table className="data-table">
        <thead><tr>{['유형', '참가', '승', '무', '패', '승률'].map(column => <th key={column} scope="col">{column}</th>)}</tr></thead>
        <tbody>{groups.map(group => {
          const subset = entries.filter(entry => entry.group === group)
          const count = kind => subset.filter(entry => entry.result === kind).length
          return <tr key={group}><th scope="row">{group}</th><td>{subset.length}</td><td>{count('win')}</td><td>{count('draw')}</td>
            <td>{count('loss')}</td><td>{percent(count('win') / subset.length, 1)}</td></tr>
        })}</tbody></table></div>
        : <p className="empty">{matches.length ? '조건에 맞는 대전이 없습니다.' : '아직 끝난 대전이 없습니다. 2명 이상으로 게임을 끝내면 여기에 쌓입니다.'}</p>}
      <SourceLine>승률 = 승 ÷ 대전 참가. 공동 1위는 무승부로 세고 분모에 포함합니다. 실제 앱에서는 규칙 버전과 policy 버전으로도 거릅니다.</SourceLine>
    </section>
    <section className="card monitor-card" aria-labelledby="games-title">
      <div className="card-head"><div><h2 id="games-title">최근 경기</h2></div></div>
      {games.length ? <div className="table-wrap"><table className="data-table">
        <thead><tr><th scope="col">끝난 시각</th><th scope="col">구성</th><th scope="col">결과</th><th scope="col">시드</th></tr></thead>
        <tbody>{games.slice(0, 10).map(game => {
          const table = standings(game.players)
          const result = outcomes(game)
          return <tr key={game.id}><th scope="row">{new Date(game.endedAt).toLocaleString('ko-KR', { dateStyle: 'short', timeStyle: 'short' })}</th>
            <td>{gameMode(game.players.length, game.players.filter(seat => seat.type === 'ai').length)}</td>
            <td className="result-cell">{table.map(entry => <span key={entry.index}>
              {entry.seat.name}({seatKind(entry.seat)}) {entry.score}점{result ? ` ${{ win: '승', draw: '무', loss: '패' }[result[entry.index]]}` : ''}</span>)}</td>
            <td>{game.seed}</td></tr>
        })}</tbody></table></div> : <p className="empty">끝낸 게임이 없습니다.</p>}
    </section>
  </>
}

// Zero stays a plain 0; small probability gaps keep three decimals.
function regretText(gap, kind) {
  if (gap === 0) return kind === 'mean' ? '0점' : '0%p'
  if (kind === 'mean') return `${gap.toFixed(2)}점`
  const points = gap * 100
  return `${points.toFixed(points < 1 ? 3 : 2)}%p`
}

function Replay({ id, setId }) {
  const item = evaluation.examples[id]
  const best = {
    mean: Math.max(...item.actions.map(action => action.mean_dp_final_score)),
    250: Math.max(...item.actions.map(action => action.target_250_best_continuation)),
    280: Math.max(...item.actions.map(action => action.target_280_best_continuation)),
  }
  const pickBy = policy => item.actions.find(action => action.chosen_by.includes(policy))
  return <>
    <SourceLine>출처: summary.json의 선택 사례 · 평균 DP가 진행한 시드 {item.seed}에서 실제로 나온 상태</SourceLine>
    <div className="segments case-tabs" role="group" aria-label="사례">
      {replayCases.map(entry => <button key={entry.id} aria-pressed={entry.id === id} onClick={() => setId(entry.id)}>{entry.title}</button>)}
    </div>
    <section className="card monitor-card" aria-labelledby="state-title">
      <div className="card-head"><div><h2 id="state-title">당시 상태</h2></div></div>
      <div className="replay-state">
        <div className="replay-dice" aria-label={`주사위 ${item.dice.join(', ')}`}>{item.dice.map((face, index) => <Die key={index} face={face} />)}</div>
        <dl className="facts">
          <div><dt>시드</dt><dd>{item.seed}</dd></div>
          <div><dt>턴</dt><dd>{item.turn} / 12</dd></div>
          <div><dt>다시 굴리기</dt><dd>{item.rerolls_remaining}번 남음</dd></div>
          <div><dt>현재 총점</dt><dd>{item.current_total}점</dd></div>
          <div><dt>상단 합계</dt><dd>{item.upper_total} / 63</dd></div>
          <div className="wide"><dt>빈칸 {item.open_slots.length}개</dt><dd>{item.open_slots.map(slot => categoryAlias[slot]).join(', ')}</dd></div>
        </dl>
      </div>
    </section>
    <section className="card monitor-card" aria-labelledby="choice-title">
      <div className="card-head"><div><h2 id="choice-title">AI별 선택</h2></div></div>
      <div className="table-wrap"><table className="data-table compact">
        <thead><tr><th scope="col">AI</th><th scope="col" className="left">선택</th></tr></thead>
        <tbody>
          {['mean-dp', '250-dp', '280-dp'].map(policy => <tr key={policy}><th scope="row">{policyName(policy)}</th><td className="left">{actionText(pickBy(policy))}</td></tr>)}
          <tr><th scope="row">DP 모방 모델</th><td className="left"><Missing /></td></tr>
          <tr><th scope="row">규칙 기반</th><td className="left"><Missing /></td></tr>
        </tbody>
      </table></div>
    </section>
    <section className="card monitor-card" aria-labelledby="action-title">
      <div className="card-head"><div><h2 id="action-title">행동별 결과</h2>
        <p>기대 총점은 이후 평균 DP로, 각 확률은 이후 그 목표의 DP로 진행할 때의 값입니다. Action regret는 같은 목표의 DP 선택과의 차이입니다.</p></div></div>
      <div className="table-wrap"><table className="data-table">
        <thead><tr><th scope="col">행동</th><th scope="col">기대 총점</th><th scope="col">regret, 평균</th>
          <th scope="col">250점 이상</th><th scope="col">regret, 250점</th><th scope="col">280점 이상</th><th scope="col">regret, 280점</th></tr></thead>
        <tbody>{item.actions.map((action, index) => {
          const cells = [
            [action.mean_dp_final_score, best.mean, 'mean'],
            [action.target_250_best_continuation, best[250], '250'],
            [action.target_280_best_continuation, best[280], '280'],
          ]
          return <tr key={index}>
            <th scope="row">{actionText(action)}<small>{action.chosen_by.map(policyName).join(', ')}</small></th>
            {cells.map(([value, top, kind]) => {
              const isBest = value === top
              return <React.Fragment key={kind}>
                <td className={isBest ? 'best' : ''}>{kind === 'mean' ? value.toFixed(2) : percent(value)}{isBest && <small>최선</small>}</td>
                <td>{regretText(top - value, kind)}</td>
              </React.Fragment>
            })}
          </tr>
        })}</tbody>
      </table></div>
    </section>
  </>
}

const monitorTabs = [['bench', 'AI 평가'], ['replay', 'AI 선택 보기'], ['live', '경기 기록']]

function Monitor({ tab, setTab, games, onNew, caseId, setCaseId }) {
  const openCase = id => { setCaseId(id); setTab('replay'); window.scrollTo(0, 0) }
  return <>
    <div className="page-heading"><div><h1>모니터링</h1></div></div>
    <div className="monitor-tabs" role="tablist" aria-label="모니터링">{monitorTabs.map(([id, title]) =>
      <button key={id} role="tab" aria-selected={tab === id} id={`tab-${id}`} aria-controls="monitor-panel" onClick={() => setTab(id)}>{title}</button>)}</div>
    <div id="monitor-panel" role="tabpanel" aria-labelledby={`tab-${tab}`} className="monitor-panel">
      {tab === 'bench' ? <Benchmark openCase={openCase} /> : tab === 'live' ? <LiveStats games={games} onNew={onNew} />
        : <Replay id={caseId} setId={setCaseId} />}
    </div>
  </>
}

function Rules({ close }) {
  const dialog = useRef(null)
  useEffect(() => { dialog.current.showModal() }, [])
  const rows = [
    ['에이스 ~ 헥사', '해당 눈의 합'], ['초이스', '다섯 눈의 합'], ['포커', '같은 눈 네 개 이상이면 그 눈 × 4'],
    ['풀 하우스', '같은 눈 3개 + 2개, 또는 다섯 개 모두 같으면 다섯 눈의 합'], ['스몰 스트레이트', '연속된 서로 다른 눈 네 개면 15점'],
    ['라지 스트레이트', '연속된 눈 다섯 개면 30점'], ['요트', '다섯 눈이 모두 같으면 50점'],
  ]
  return <dialog ref={dialog} className="setup rules" onCancel={close} aria-labelledby="rules-title">
    <div className="dialog-head"><h2 id="rules-title">게임 규칙</h2>
      <button className="icon-button" onClick={close} aria-label="게임 규칙 닫기"><X size={20} /></button></div>
    <ol><li>매 턴 주사위 다섯 개를 굴립니다. 남길 주사위를 고르고 최대 두 번 더 굴릴 수 있습니다. 첫 굴림 직후에도 기록할 수 있습니다.</li>
      <li>빈칸 하나에 기록하면 다음 사람 차례입니다. 0점도 기록이며 채운 칸은 다시 쓸 수 없습니다.</li>
      <li>상단 합계가 63점 이상이면 보너스 35점을 한 번 받습니다.</li>
      <li>모두 12칸을 채우면 총점으로 순위를 정합니다. 최고점이 같으면 공동 1위입니다.</li></ol>
    <table className="rules-table"><tbody>{rows.map(([name, rule]) => <tr key={name}><th scope="row">{name}</th><td>{rule}</td></tr>)}</tbody></table>
    <Action secondary onClick={close}>닫기</Action>
  </dialog>
}

function App() {
  const [menu, setMenu] = useState('game')
  const [game, setGame] = useState(demoGame)
  const [dialog, setDialog] = useState(null)
  const [selection, setSelection] = useState(9)
  const [tab, setTab] = useState('bench')
  const [caseId, setCaseId] = useState(replayCases[0].id)
  const [games, setGames] = useState(readHistory)
  const seedCounter = useRef(urlSeed)
  const active = activeIndex(game)
  const seat = active < 0 ? null : game.players[active]

  useEffect(() => {
    if (menu !== 'game' || dialog || !seat || seat.type !== 'ai') return
    const timer = setTimeout(() => {
      setSelection(null)
      setGame(current => activeIndex(current) >= 0 && current.players[activeIndex(current)].type === 'ai' ? playPreviewAgent(current) : current)
    }, aiDelay)
    return () => clearTimeout(timer)
  }, [game, menu, dialog, seat])

  const lastSaved = useRef(null)
  useEffect(() => {
    if (!game.finished || game.isSample || lastSaved.current === game) return
    lastSaved.current = game
    const entry = {
      id: `${Date.now()}-${game.seed}`, endedAt: new Date().toISOString(), seed: game.seed, rulesVersion: 'v1', policyVersion: 'mockup-example',
      players: game.players.map(({ name, type, agent, scores }) => ({ name, type, agent: type === 'ai' ? agent : undefined, scores })),
    }
    setGames(current => {
      const next = [entry, ...current].slice(0, 200)
      try { localStorage.setItem(historyKey, JSON.stringify(next)) } catch { /* history stays in memory */ }
      return next
    })
  }, [game])

  function begin(seats) {
    let seed = newSeed()
    if (seedCounter.current !== null) { seed = seedCounter.current; seedCounter.current += 1 }
    setGame(startGame(seats, seed)); setSelection(null); setMenu('game'); setDialog(null)
  }
  function selectMenu(next) {
    setMenu(next)
    window.scrollTo(0, 0)
  }
  const menuItems = [['game', '게임', Gamepad2], ['monitor', '모니터링', BarChart3]]
  return <div className="shell">
    <aside className="sidebar">
      <span className="brand"><span className="brand-mark"><Dices size={22} aria-hidden="true" /></span><strong>요트 다이스</strong></span>
      <nav aria-label="주 메뉴">{menuItems.map(([id, title, Icon]) =>
        <button key={id} aria-current={menu === id ? 'page' : undefined} onClick={() => selectMenu(id)}><Icon size={19} aria-hidden="true" />{title}</button>)}
      </nav>
    </aside>
    <main className="workspace">
      <header className="topbar"><strong>{menu === 'game' ? '게임' : '모니터링'}</strong>
        <button className="quiet-button" onClick={() => setDialog('rules')}><CircleHelp size={17} aria-hidden="true" />게임 규칙</button></header>
      <div className="page">
        {menu === 'game'
          ? <GamePage {...{ game, setGame, selection, setSelection }} openSetup={() => setDialog('setup')}
            openRecords={() => { setTab('live'); selectMenu('monitor') }} />
          : <Monitor {...{ tab, setTab, games, caseId, setCaseId }} onNew={() => { selectMenu('game'); setDialog('setup') }} />}
      </div>
    </main>
    {dialog === 'setup' && <Setup close={() => setDialog(null)} begin={begin} />}
    {dialog === 'rules' && <Rules close={() => setDialog(null)} />}
  </div>
}

createRoot(document.getElementById('root')).render(<App />)
