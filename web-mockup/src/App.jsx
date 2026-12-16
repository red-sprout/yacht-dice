import React, { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  BarChart3, Bot, Check, ChevronDown, CircleHelp, Dices, Gamepad2, LockKeyhole, Minus, Play, Plus, RotateCcw, UserRound, X,
} from 'lucide-react'
import evaluation from '../../docs/analysis/yacht-dp/summary.json'
import scoreData from 'virtual:yacht-scores'
import { ApiError, api } from './api'
import {
  activeSeat, categoryIds, categoryLabels, gameMode, isAgent, lastKept, makeSeats, recordedTurns,
} from './game'
import {
  categoryAlias, chartSeries, objectiveLabels, objectivePolicy, operationRows, policyRows, replayCases,
} from './policies'
import './style.css'

const pipPositions = [[], [4], [0, 8], [0, 4, 8], [0, 2, 6, 8], [0, 2, 4, 6, 8], [0, 2, 3, 5, 6, 8]]
const number = value => value.toLocaleString('ko-KR')
// Rates under 1% keep three decimals so 0.464% and 0.122% stay distinguishable.
const percent = (rate, digits) => `${(rate * 100).toFixed(digits ?? (Math.abs(rate) < 0.01 && rate !== 0 ? 3 : 2))}%`
const pointDiff = (rate, digits) => `${rate > 0 ? '+' : rate < 0 ? '−' : ''}${Math.abs(rate * 100).toFixed(digits ?? (Math.abs(rate) < 0.01 ? 3 : 2))}%p`
const signed = (value, digits = 2) => `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value).toFixed(digits)}`
const urlSeed = (() => {
  const raw = new URLSearchParams(window.location.search).get('seed')
  return raw !== null && /^\d+$/.test(raw) ? Number(raw) : null
})()
const gameKey = 'yacht-dice:game-id'
const aiDelay = Number(new URLSearchParams(window.location.search).get('ai-delay') ?? 450)
const serverHint = '서버에 연결할 수 없습니다. README의 "Game server" 명령으로 Kotlin 서버를 먼저 실행하세요.'

/** Adds 이 or 가 after a name. Names that end in a Latin letter, such as DP, read with a final vowel. */
function withSubject(name) {
  const code = name.charCodeAt(name.length - 1) - 0xac00
  return `${name}${code >= 0 && code < 11172 && code % 28 ? '이' : '가'}`
}

function Die({ face }) {
  return <span className="die-face" aria-hidden="true">
    {Array.from({ length: 9 }, (_, i) => <i key={i} className={pipPositions[face].includes(i) ? 'pip' : ''} />)}
  </span>
}

function SeatIcon({ seat, size = 16 }) {
  const Icon = seat.kind === 'agent' || seat.type === 'ai' ? Bot : UserRound
  return <Icon size={size} aria-hidden="true" />
}

const seatKind = seat => isAgent(seat) ? seat.agentName ?? seat.agentId : '사람'

function Action({ icon: Icon, children, secondary = false, className = '', ...props }) {
  return <button className={`button ${secondary ? 'secondary' : 'primary'} ${className}`} {...props}>
    {Icon && <Icon size={17} aria-hidden="true" />}{children}
  </button>
}

function AgentPicker({ index, choices, selected, onSelect }) {
  const [open, setOpen] = useState(false)
  const [showHelp, setShowHelp] = useState(false)
  const trigger = useRef(null)
  const label = `${index + 1}번 자리 AI 종류`
  const helpId = `agent-help-${index}`
  const optionsId = `agent-options-${index}`
  return <div className="agent-picker" onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) {
      setOpen(false)
      setShowHelp(false)
    }
  }} onKeyDown={event => {
    if (event.key === 'Escape' && (open || showHelp)) {
      event.preventDefault()
      setOpen(false)
      setShowHelp(false)
      trigger.current?.focus()
    }
  }}>
    <span>AI 종류</span>
    <div className="agent-picker-controls">
      <button type="button" ref={trigger} aria-label={`${label}, ${selected?.name ?? ''}`}
        aria-expanded={open} aria-controls={optionsId} aria-describedby={helpId}
        onClick={() => { setOpen(!open); setShowHelp(false) }}>
        {selected?.name}<ChevronDown size={15} aria-hidden="true" />
      </button>
      <button type="button" className="agent-help" aria-label="선택한 AI 설명" aria-controls={helpId}
        aria-expanded={showHelp} onClick={() => setShowHelp(!showHelp)}><CircleHelp size={17} aria-hidden="true" /></button>
      <p className="agent-description" id={helpId} data-visible={showHelp}>{selected?.objective}</p>
    </div>
    <div id={optionsId} className="agent-options" role="group" aria-label={label} hidden={!open}>
      {choices.map(agent => <div className="agent-option" key={agent.id}>
        <button type="button" aria-pressed={agent.id === selected?.id}
          aria-describedby={`${helpId}-${agent.id}`} onClick={() => {
            onSelect(agent.id)
            setOpen(false)
            trigger.current?.focus()
          }}>{agent.name}</button>
        <p className="agent-description" id={`${helpId}-${agent.id}`}>{agent.objective}</p>
      </div>)}
    </div>
  </div>
}

function Setup({ agents, close, begin, error }) {
  const dialog = useRef(null)
  const [count, setCount] = useState(2)
  const [aiCount, setAiCount] = useState(agents.length ? 1 : 0)
  const [seats, setSeats] = useState(() => makeSeats(2, agents.length ? 1 : 0))
  const [busy, setBusy] = useState(false)
  useEffect(() => { dialog.current.showModal() }, [])
  const order = ['versus-dp', 'mean-dp', '250-dp', '280-dp', 'dp-imitation', 'rule-based', 'ollama-llm']
  const choices = agents.filter(agent => count >= (agent.minSeats ?? 1))
    .sort((left, right) => order.indexOf(left.id) - order.indexOf(right.id))
  const defaultAgent = choices.find(agent => agent.defaultSeatCounts?.includes(count))
    ?? choices.find(agent => agent.id === 'mean-dp') ?? choices[0]
  const agentOf = id => choices.find(agent => agent.id === id) ?? defaultAgent

  function change(nextCount, nextAi) {
    const ai = agents.length ? Math.max(0, Math.min(nextCount, nextAi)) : 0
    setCount(nextCount)
    setAiCount(ai)
    setSeats(current => makeSeats(nextCount, ai, current))
  }
  const changeSeat = (index, fields) => setSeats(current => current.map((seat, i) => i === index ? { ...seat, ...fields } : seat))

  return <dialog ref={dialog} className="setup" onCancel={close} aria-labelledby="setup-title">
    <form onSubmit={async event => {
      event.preventDefault()
      setBusy(true)
      await begin(seats.map(seat => ({ ...seat, agentId: seat.type === 'ai' ? agentOf(seat.agentId)?.id : null })))
      setBusy(false)
    }}>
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
          <button type="button" aria-label="AI 자리 하나 늘리기" disabled={!agents.length || aiCount === count} onClick={() => change(count, aiCount + 1)}><Plus size={18} /></button>
        </div></fieldset>
      </div>
      <div className="setup-seats">
        {seats.map((seat, i) => <div className="setup-seat" key={i}>
          <span className="seat-icon"><SeatIcon seat={seat} size={17} /></span>
          <label><span>{i + 1}번 자리 · {seat.type === 'ai' ? 'AI' : '사람'}</span>
            <input aria-label={`${i + 1}번 자리 이름`} value={seat.name} onChange={event => changeSeat(i, { name: event.target.value })} maxLength={20} />
          </label>
          {seat.type === 'ai' && <AgentPicker index={i} choices={choices} selected={agentOf(seat.agentId)}
            onSelect={agentId => changeSeat(i, { agentId })} />}
        </div>)}
      </div>
      {!agents.length && <p className="setup-note">연결된 AI 없음</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="dialog-foot"><span>{gameMode(count, aiCount)} · 사람 {count - aiCount}명, AI {aiCount}명</span>
        <Action icon={Play} type="submit" disabled={busy}>게임 시작</Action></div>
    </form>
  </dialog>
}

const scoreRows = [
  ...[0, 1, 2, 3, 4, 5].map(index => ({ kind: 'slot', index })),
  { kind: 'upper' }, { kind: 'bonus' },
  ...[6, 7, 8, 9, 10, 11].map(index => ({ kind: 'slot', index })),
]

function Scorecard({ game, selection, setSelection, playable }) {
  const active = game.turn?.seatIndex ?? -1
  return <section className="card scorecard" aria-labelledby="scorecard-title">
    <div className="card-head"><div><h2 id="scorecard-title">점수표</h2><p>상단 합계 {game.upperTarget}점 이상이면 +{game.upperBonus}점</p></div></div>
    <div className="table-wrap">
      <table>
        <thead><tr><th scope="col">항목</th>{game.seats.map(seat =>
          <th key={seat.index} scope="col" className={active === seat.index ? 'active-col' : ''} aria-current={active === seat.index ? 'true' : undefined}>
            <span className="score-name"><SeatIcon seat={seat} size={13} />{seat.name}</span>
            {active === seat.index && <small className="turn-tag">차례</small>}
          </th>)}</tr></thead>
        <tbody>
          {scoreRows.map(row => row.kind === 'slot'
            ? <SlotRow key={row.index} index={row.index} {...{ game, active, playable, selection, setSelection }} />
            : <tr key={row.kind} className="sum-row">
              <th scope="row">{row.kind === 'upper' ? <>상단 합계 <small>/ {game.upperTarget}</small></> : '상단 보너스'}</th>
              {game.seats.map(seat => {
                const allUpper = seat.scores.slice(0, 6).every(value => value !== null)
                const value = row.kind === 'upper' ? seat.upperTotal : seat.bonus || allUpper ? seat.bonus : null
                return <td key={seat.index} className={active === seat.index ? 'active-col' : ''}>
                  {value === null ? <span className="dash" aria-label="미정">—</span> : value}
                </td>
              })}
            </tr>)}
        </tbody>
        <tfoot><tr><th scope="row">총점</th>{game.seats.map(seat =>
          <td key={seat.index} className={active === seat.index ? 'active-col' : ''}>{seat.total}</td>)}</tr></tfoot>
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
  const id = categoryIds[index]
  const name = categoryLabels[id]
  return <tr>
    <th scope="row"><span className="slot-name">{index < 6 && <span className="mini-die"><Die face={index + 1} /></span>}{name}</span></th>
    {game.seats.map(seat => {
      const slot = seat.scores[index]
      const open = slot === null
      const option = open && playable && active === seat.index ? game.turn.options.find(item => item.category === id) : null
      const chosen = option && selection === id
      return <td key={seat.index} className={active === seat.index ? 'active-col' : ''}>
        {option ? <button className={`score-option ${chosen ? 'chosen' : ''} ${option.points === 0 ? 'zero' : ''}`}
          aria-label={`${name}에 ${option.points}점 기록${option.bonus ? `, 상단 보너스 ${option.bonus}점` : ''}`}
          aria-pressed={chosen} onClick={event => {
            setSelection(chosen ? null : id)
            // A keyboard choice moves focus to 기록, which comes earlier in the tab order.
            if (event.detail === 0 && !chosen) setTimeout(() => document.getElementById('record-button')?.focus(), 0)
          }}>
          {chosen && <Check size={11} aria-hidden="true" />}{option.points}
          {option.bonus > 0 && <small>+{option.bonus}</small>}
        </button> : open ? <span className="dash" aria-label="빈칸">—</span> : <span className="recorded">{slot}</span>}
      </td>
    })}
  </tr>
}

function Roster({ game }) {
  const active = game.turn?.seatIndex ?? -1
  return <ol className="roster" style={{ '--seats': game.seats.length }} aria-label="참가자">
    {game.seats.map(seat => <li key={seat.index} className={`seat ${active === seat.index ? 'current' : ''}`} aria-current={active === seat.index ? 'step' : undefined}>
      <span className="seat-icon"><SeatIcon seat={seat} size={17} /></span>
      <div className="seat-name"><strong>{seat.name}</strong><small>{seatKind(seat)}{active === seat.index ? ' · 차례' : ''}</small></div>
      <b>{seat.total}</b>
    </li>)}
  </ol>
}

function DiceTable({ game, held, setHeld, selection, setSelection, act, busy, message }) {
  const seat = activeSeat(game)
  const human = !isAgent(seat)
  const { dice, rerollsLeft: left, number: turnNumber } = game.turn
  const shownHeld = human ? held : lastKept(game)
  const option = selection === null ? null : game.turn.options.find(item => item.category === selection)
  const firstDie = useRef(null)
  const focusAfterRecord = useRef(false)
  useEffect(() => {
    if (focusAfterRecord.current && human) firstDie.current?.focus({ preventScroll: true })
    focusAfterRecord.current = false
  }, [game.version, human])

  const roll = () => act(current => api.reroll(current, [0, 1, 2, 3, 4].filter(i => !held.includes(i)).map(i => i + 1)))
  function save() {
    focusAfterRecord.current = true
    act(current => api.record(current, selection))
  }
  const toggle = index => setHeld(current => current.includes(index) ? current.filter(i => i !== index) : [...current, index].sort())
  return <section className="felt" aria-labelledby="turn-title">
    <div className="felt-heading"><div>
      <span className="round-label">{turnNumber} / 12턴</span>
      <h2 id="turn-title">{seat.name} 차례</h2>
      {!human && <p className="turn-note">{withSubject(seat.agentName)} 서버에서 결정하는 중</p>}
    </div></div>
    <div className="dice-tray" role="group" aria-label="주사위. 남길 주사위를 고르면 자물쇠가 표시됩니다">
      {dice.map((face, index) => {
        const kept = shownHeld.includes(index)
        return <div key={index} className="die-slot">
          <button ref={index === 0 ? firstDie : undefined} className={`die-button ${kept ? 'held' : ''}`} disabled={!human || !left || busy}
            aria-label={`${index + 1}번 주사위 ${face}${kept ? ', 남김' : ''}`} aria-pressed={kept}
            onClick={() => toggle(index)}>
            <Die face={face} />
          </button>
          <span className="die-hold" aria-hidden="true">{kept && <><LockKeyhole size={13} />남김</>}</span>
        </div>
      })}
    </div>
    <div className="felt-actions">
      <span className="reroll-count" aria-live="polite">{left}번 남음</span>
      {human && <Action secondary icon={RotateCcw} onClick={roll} disabled={busy || left === 0 || held.length === 5}>다시 굴리기</Action>}
    </div>
    {message && <p className="turn-error" role="alert">{message}</p>}
    {human && <div className="record-bar">
      <div className="bar-dice" aria-hidden="true">{dice.map((face, i) =>
        <span key={i} className={held.includes(i) ? 'held' : ''}><Die face={face} /></span>)}</div>
      <div className="record-text" aria-live="polite">
        <span>기록할 칸</span>
        {option ? <><strong>{categoryLabels[option.category]} {option.points}점{option.bonus ? ` + 보너스 ${option.bonus}점` : ''}</strong>
          <b>총점 {seat.total} → {option.totalAfter}</b></> : <strong className="none">—</strong>}
      </div>
      <Action id="record-button" icon={Check} onClick={save} disabled={!option || busy}>기록</Action>
    </div>}
  </section>
}

function keptText(item) {
  if (item.rolls <= 1) return '1번 굴림'
  return `${item.rolls}번 굴림 · ${item.kept?.length ? `${item.kept.join(' ')} 남김` : '모두 다시 굴림'}`
}

function Recent({ game }) {
  const turns = recordedTurns(game).slice(0, 4)
  return <section className="card recent" aria-labelledby="recent-title"><div className="card-head"><h2 id="recent-title">최근 기록</h2></div>
    {turns.length ? <ul>{turns.map(item => <li key={`${item.seatIndex}-${item.turn}`}>
      <SeatIcon seat={item.seat} size={14} />
      <div><strong>{item.seat.name}</strong> <span>{categoryLabels[item.category]}</span><small>{keptText(item)}</small></div>
      <b>{item.points}점{item.bonus ? ` +${item.bonus}` : ''}</b>
    </li>)}</ul> : <p className="empty">아직 기록한 칸이 없습니다.</p>}
  </section>
}

function Results({ game, onNew, onMonitor }) {
  const table = [...game.standings].sort((a, b) => a.rank - b.rank || a.seatIndex - b.seatIndex)
  const best = table[0].total
  const winners = table.filter(entry => entry.rank === 1)
  const solo = game.seats.length === 1
  const seatOf = entry => game.seats[entry.seatIndex]
  return <section className="card result" aria-labelledby="result-title">
    <h2 id="result-title">{solo ? '점수 도전 완료' : winners.length > 1 ? '공동 1위' : `${seatOf(winners[0]).name} 승리`}</h2>
    <strong className="winning-total">{best}<small>점</small></strong>
    {winners.length > 1 && <p>{winners.map(entry => seatOf(entry).name).join(', ')}</p>}
    {solo && <p>혼자 한 게임은 대전 승률에 넣지 않습니다.</p>}
    {!solo && <ol>{table.map(entry => <li key={entry.seatIndex}>
      <span className="rank">{entry.rank === 1 && winners.length > 1 ? '공동 1위' : `${entry.rank}위`}</span>
      <SeatIcon seat={seatOf(entry)} size={15} /><strong>{seatOf(entry).name}</strong><small>{seatKind(seatOf(entry))}</small>
      <b>{entry.total}점</b>
    </li>)}</ol>}
    <div className="result-actions">
      <Action secondary onClick={onMonitor}>경기 기록 보기</Action>
      <Action icon={Plus} onClick={onNew}>새 게임</Action>
    </div>
  </section>
}

function GamePage({ game, held, setHeld, selection, setSelection, act, busy, message, openSetup, openRecords, offline }) {
  if (!game) {
    return <>
      <div className="page-heading"><div><h1>게임</h1><p>사람과 AI 자리를 정해 새 게임을 시작하세요.</p></div>
        <Action icon={Plus} onClick={openSetup} disabled={offline}>새 게임</Action></div>
      <section className="card empty-game">
        <p className={offline ? 'form-error' : 'empty'} role={offline ? 'alert' : undefined}>{offline ? serverHint : '진행 중인 게임이 없습니다.'}</p>
      </section>
    </>
  }
  const humans = game.seats.filter(seat => !isAgent(seat)).length
  const agentSeats = game.seats.filter(isAgent)
  const seat = activeSeat(game)
  return <>
    <div className="page-heading"><div>
      <h1>{gameMode(game.seats.length, game.seats.length - humans)}</h1>
      <p>{game.seats.length}명 · 사람 {humans}, AI {game.seats.length - humans} · 시드 {game.seed}</p>
    </div><Action secondary icon={Plus} onClick={openSetup}>새 게임</Action></div>
    <Roster game={game} />
    <div className="game-layout">
      <div className="left-stack">
        {game.finished ? <Results game={game} onNew={openSetup} onMonitor={openRecords} />
          : <DiceTable {...{ game, held, setHeld, selection, setSelection, act, busy, message }} />}
        <Recent game={game} />
      </div>
      <Scorecard {...{ game, selection, setSelection }} playable={!!seat && !isAgent(seat) && !busy} />
    </div>
    {agentSeats.length > 0 && <p className="game-foot">AI 자리 policy 버전: {[...new Map(agentSeats.map(seat => [seat.agentId, `${seat.agentName} ${seat.policyVersion}`])).values()].join(', ')}. 주사위, 점수, 차례는 서버가 정합니다. 모든 자리는 같은 시드의 주사위 표를 씁니다.</p>}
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
    <SourceLine>기록 없음은 측정하지 않았다는 뜻이고 0건과 다릅니다. 이 표는 공통 시드 평가 결과이고, 실제 경기에서 잰 latency, timeout, fallback, Invalid actions는 경기 기록 탭의 AI 결정 기록에 있습니다.</SourceLine>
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

const outcomeLabel = { WIN: '승', DRAW: '무', LOSS: '패' }

function LiveStats({ matches, decisions, agents, error, onNew }) {
  const [size, setSize] = useState('all')
  const [lineup, setLineup] = useState('all')
  const [rules, setRules] = useState('all')
  const [policy, setPolicy] = useState('all')
  const agentName = id => agents.find(agent => agent.id === id)?.name ?? id
  const kindOf = seat => seat.kind === 'agent' ? agentName(seat.agentId) : '사람'
  const versus = matches.filter(match => match.seats.length > 1)
  const solo = matches.length - versus.length
  const ruleVersions = [...new Set(matches.map(match => match.rulesVersion))]
  const policyVersions = [...new Set(matches.flatMap(match => match.seats.map(seat => seat.policyVersion).filter(Boolean)))]
  const keep = match => (size === 'all' || match.seats.length === Number(size))
    && (lineup === 'all' || (lineup === 'ai' ? match.seats.every(seat => seat.kind === 'agent') : match.seats.some(seat => seat.kind === 'human')))
    && (rules === 'all' || match.rulesVersion === rules)
    && (policy === 'all' || match.seats.some(seat => seat.policyVersion === policy))
  const shown = versus.filter(keep)
  const entries = shown.flatMap(match => match.seats.map(seat => ({ group: kindOf(seat), result: seat.outcome })))
  const groups = [...new Set(['사람', ...agents.map(agent => agent.name), ...entries.map(entry => entry.group)])]
    .filter(group => entries.some(entry => entry.group === group))
  return <>
    <SourceLine>출처: 게임 서버 DB(server/data/yacht-dice.mv.db)의 경기 기록과 AI 결정 기록. 끝까지 마친 게임만 경기 기록에 남고, AI 자리에는 둔 policy 버전이 함께 남습니다.</SourceLine>
    <section className="card monitor-card" aria-labelledby="live-title">
      <div className="card-head"><div><h2 id="live-title">경기 기록</h2>
        <p>끝낸 게임 {matches.length}판 · 대전 {versus.length}판 · 점수 도전 {solo}판(승률 제외)</p></div>
        <Action secondary icon={Plus} onClick={onNew}>새 게임</Action></div>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="filters">
        <label>참가 인원<select value={size} onChange={event => setSize(event.target.value)}>
          <option value="all">전체</option>{[2, 3, 4].map(n => <option key={n} value={n}>{n}명</option>)}</select></label>
        <label>상대 구성<select value={lineup} onChange={event => setLineup(event.target.value)}>
          <option value="all">전체</option><option value="human">사람 포함</option><option value="ai">AI끼리</option></select></label>
        <label>규칙 버전<select value={rules} onChange={event => setRules(event.target.value)}>
          <option value="all">전체</option>{ruleVersions.map(version => <option key={version} value={version}>{version}</option>)}</select></label>
        <label>policy 버전<select value={policy} onChange={event => setPolicy(event.target.value)}>
          <option value="all">전체</option>{policyVersions.map(version => <option key={version} value={version}>{version}</option>)}</select></label>
      </div>
      {groups.length ? <div className="table-wrap"><table className="data-table">
        <thead><tr>{['유형', '참가', '승', '무', '패', '승률'].map(column => <th key={column} scope="col">{column}</th>)}</tr></thead>
        <tbody>{groups.map(group => {
          const subset = entries.filter(entry => entry.group === group)
          const count = kind => subset.filter(entry => entry.result === kind).length
          return <tr key={group}><th scope="row">{group}</th><td>{subset.length}</td><td>{count('WIN')}</td><td>{count('DRAW')}</td>
            <td>{count('LOSS')}</td><td>{percent(count('WIN') / subset.length, 1)}</td></tr>
        })}</tbody></table></div>
        : <p className="empty">{versus.length ? '조건에 맞는 대전이 없습니다.' : '아직 끝난 대전이 없습니다. 2명 이상으로 게임을 끝내면 여기에 쌓입니다.'}</p>}
      <SourceLine>승률 = 승 ÷ 대전 참가. 공동 1위는 무승부로 세고 분모에 포함합니다.</SourceLine>
    </section>
    <section className="card monitor-card" aria-labelledby="games-title">
      <div className="card-head"><div><h2 id="games-title">최근 경기</h2></div></div>
      {matches.length ? <div className="table-wrap"><table className="data-table">
        <thead><tr><th scope="col">끝난 시각</th><th scope="col">구성</th><th scope="col">결과</th><th scope="col">시드</th><th scope="col">policy 버전</th></tr></thead>
        <tbody>{matches.slice(0, 10).map(match => {
          const table = [...match.seats].sort((a, b) => a.rank - b.rank)
          const versions = [...new Set(match.seats.map(seat => seat.policyVersion).filter(Boolean))]
          return <tr key={match.gameId}><th scope="row">{new Date(match.finishedAt).toLocaleString('ko-KR', { dateStyle: 'short', timeStyle: 'short' })}</th>
            <td>{gameMode(match.seats.length, match.seats.filter(seat => seat.kind === 'agent').length)}</td>
            <td className="result-cell">{table.map((seat, i) => <span key={i}>
              {seat.name}({kindOf(seat)}) {seat.total}점{seat.outcome ? ` ${outcomeLabel[seat.outcome]}` : ''}</span>)}</td>
            <td>{match.seed}</td><td>{versions.length ? versions.join(', ') : '—'}</td></tr>
        })}</tbody></table></div> : <p className="empty">끝낸 게임이 없습니다.</p>}
    </section>
    <DecisionStats decisions={decisions} agentName={agentName} />
  </>
}

// Measured on the game server for every AI decision in real games, including unfinished ones.
function DecisionStats({ decisions, agentName }) {
  const ms = value => `${value < 10 ? value.toFixed(2) : number(Math.round(value))} ms`
  const rate = (count, total) => `${percent(count / total, 1)} (${number(count)}건)`
  return <section className="card monitor-card" aria-labelledby="decisions-title">
    <div className="card-head"><div><h2 id="decisions-title">AI 결정 기록</h2>
      <p>실제 경기에서 AI가 둔 결정 {number(decisions.reduce((sum, row) => sum + row.decisions, 0))}개 · 끝나지 않은 게임 포함</p></div></div>
    {decisions.length ? <div className="table-wrap"><table className="data-table decision-table">
      <thead><tr><th scope="col">AI · policy 버전</th><th scope="col">결정 수</th><th scope="col">p50 latency</th><th scope="col">p95 latency</th>
        <th scope="col">최대</th><th scope="col">Timeout rate</th><th scope="col">Fallback rate</th><th scope="col">평균 점수형 전환</th><th scope="col">Invalid actions</th></tr></thead>
      <tbody>{decisions.map(row => <tr key={`${row.agentId} ${row.policyVersion}`}>
        <th scope="row">{agentName(row.agentId)}<small>{row.policyVersion}</small></th>
        <td>{number(row.decisions)}</td><td>{ms(row.p50Ms)}</td><td>{ms(row.p95Ms)}</td><td>{ms(row.maxMs)}</td>
        <td>{rate(row.timeouts, row.decisions)}</td><td>{rate(row.fallbacks, row.decisions)}</td>
        <td>{number(row.meanFallbacks ?? 0)}건</td><td>{number(row.invalidActions)}건</td>
      </tr>)}</tbody></table></div>
      : <p className="empty">아직 AI 결정이 없습니다. AI 자리가 있는 게임을 진행하면 여기에 쌓입니다.</p>}
    <SourceLine>latency는 서버가 AI에 상태를 넘긴 뒤 답을 받기까지의 시간이고, p50과 p95는 실제 결정 시간 중 하나입니다(nearest-rank). 기본 제한 1초 안에 답하지 않은 결정은 timeout, 규칙에 어긋난 행동은 Invalid action으로 셉니다. 이 두 경우와 AI 오류에서는 규칙 기반 AI가 대신 두고, 이를 fallback으로 셉니다.</SourceLine>
  </section>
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

function Monitor({ tab, setTab, matches, decisions, agents, matchError, onNew, caseId, setCaseId }) {
  const openCase = id => { setCaseId(id); setTab('replay'); window.scrollTo(0, 0) }
  return <>
    <div className="page-heading"><div><h1>모니터링</h1></div></div>
    <div className="monitor-tabs" role="tablist" aria-label="모니터링">{monitorTabs.map(([id, title]) =>
      <button key={id} role="tab" aria-selected={tab === id} id={`tab-${id}`} aria-controls="monitor-panel" onClick={() => setTab(id)}>{title}</button>)}</div>
    <div id="monitor-panel" role="tabpanel" aria-labelledby={`tab-${tab}`} className="monitor-panel">
      {tab === 'bench' ? <Benchmark openCase={openCase} /> : tab === 'live' ? <LiveStats matches={matches} decisions={decisions} agents={agents} error={matchError} onNew={onNew} />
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
  const [game, setGame] = useState(null)
  const [held, setHeld] = useState([])
  const [dialog, setDialog] = useState(null)
  const [selection, setSelection] = useState(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(null)
  const [setupError, setSetupError] = useState(null)
  const [tab, setTab] = useState('bench')
  const [caseId, setCaseId] = useState(replayCases[0].id)
  const [agents, setAgents] = useState([])
  const [offline, setOffline] = useState(false)
  const [matches, setMatches] = useState([])
  const [decisions, setDecisions] = useState([])
  const [matchError, setMatchError] = useState(null)
  const seedCounter = useRef(urlSeed)
  const gameRef = useRef(null)
  gameRef.current = game

  // The 250-point and 280-point DP join the list once the server has built their tables,
  // so the list is fetched again each time the new-game dialog opens.
  const loadAgents = useCallback(() => {
    api.agents().then(list => { setAgents(list); setOffline(false) }).catch(() => setOffline(true))
  }, [])
  useEffect(() => { if (dialog === 'setup') loadAgents() }, [dialog, loadAgents])
  useEffect(() => {
    loadAgents()
    // After a reload, continue the game this tab was showing. The server keeps it in its database.
    const id = sessionStorage.getItem(gameKey)
    if (id) api.game(id).then(setGame).catch(() => sessionStorage.removeItem(gameKey))
  }, [])
  useEffect(() => { if (game) sessionStorage.setItem(gameKey, game.id) }, [game])
  const loadMatches = useCallback(() => {
    Promise.all([api.matches(), api.decisionStats()])
      .then(([list, stats]) => { setMatches(list); setDecisions(stats); setMatchError(null) })
      .catch(() => setMatchError(serverHint))
  }, [])
  useEffect(() => { if (menu === 'monitor') loadMatches() }, [menu, loadMatches])

  // Sends one command for the game as currently shown. A refused command brings back the
  // server's state, which replaces the screen, and the reason is shown under the dice.
  const act = useCallback(async command => {
    const current = gameRef.current
    if (!current) return
    setBusy(true)
    setMessage(null)
    try {
      const next = await command(current)
      if (next.version !== current.version) {
        setSelection(null)
        // Kept dice stay through rerolls and clear when the turn passes.
        const sameTurn = next.turn && current.turn && next.turn.seatIndex === current.turn.seatIndex && next.turn.number === current.turn.number
        if (!sameTurn) setHeld([])
      }
      setGame(next)
      if (next.finished) loadMatches()
    } catch (error) {
      if (error instanceof ApiError && error.game) setGame(error.game)
      setMessage(error.code === 'NETWORK' ? serverHint : error.message)
    } finally {
      setBusy(false)
    }
  }, [loadMatches])

  // The agent in turn makes one decision at a time so its rerolls stay visible.
  const seat = activeSeat(game)
  useEffect(() => {
    if (menu !== 'game' || dialog || busy || !seat || !isAgent(seat)) return
    const timer = setTimeout(() => act(current => api.agentStep(current)), aiDelay)
    return () => clearTimeout(timer)
  }, [game, menu, dialog, busy, seat, act])

  async function begin(seats) {
    setSetupError(null)
    const seed = seedCounter.current
    try {
      const next = await api.start(seats.map(seat => ({ name: seat.name.trim(), agentId: seat.type === 'ai' ? seat.agentId : null })), seed ?? undefined)
      if (seedCounter.current !== null) seedCounter.current += 1
      setGame(next); setHeld([]); setSelection(null); setMessage(null); setMenu('game'); setDialog(null)
    } catch (error) {
      setSetupError(error.code === 'NETWORK' ? serverHint : error.message)
    }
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
          ? <GamePage {...{ game, held, setHeld, selection, setSelection, act, busy, message, offline }} openSetup={() => { setSetupError(null); setDialog('setup') }}
            openRecords={() => { setTab('live'); selectMenu('monitor') }} />
          : <Monitor {...{ tab, setTab, matches, decisions, agents, caseId, setCaseId }} matchError={matchError}
            onNew={() => { selectMenu('game'); setDialog('setup') }} />}
      </div>
    </main>
    {dialog === 'setup' && <Setup agents={agents} close={() => setDialog(null)} begin={begin} error={setupError} />}
    {dialog === 'rules' && <Rules close={() => setDialog(null)} />}
  </div>
}

createRoot(document.getElementById('root')).render(<App />)
