import React, { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  BarChart3, Bot, Check, ChevronDown, CircleHelp, Dices, Gamepad2, LockKeyhole, Minus, Play, Plus, RotateCcw, UserRound, X,
} from 'lucide-react'
import baseline from '../../docs/analysis/llm-baseline/summary.json'
import { ApiError, api } from './api'
import {
  activeSeat, categoryIds, categoryLabels, gameMode, isAgent, lastKept, makeSeats, recordedTurns,
} from './game'
import './style.css'

const pipPositions = [[], [4], [0, 8], [0, 4, 8], [0, 2, 6, 8], [0, 2, 4, 6, 8], [0, 2, 3, 5, 6, 8]]
const number = value => value.toLocaleString('ko-KR')
const percent = (rate, digits) => `${(rate * 100).toFixed(digits ?? (Math.abs(rate) < 0.01 && rate !== 0 ? 3 : 2))}%`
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
  const order = ['mean-dp', 'rule-based', 'ollama-llm']
  const choices = [...agents].sort((left, right) => order.indexOf(left.id) - order.indexOf(right.id))
  const defaultAgent = choices.find(agent => agent.id === 'mean-dp') ?? choices[0]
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
        <th scope="col">최대</th><th scope="col">Timeout rate</th><th scope="col">Fallback rate</th><th scope="col">Invalid actions</th></tr></thead>
      <tbody>{decisions.map(row => <tr key={`${row.agentId} ${row.policyVersion}`}>
        <th scope="row">{agentName(row.agentId)}<small>{row.policyVersion}</small></th>
        <td>{number(row.decisions)}</td><td>{ms(row.p50Ms)}</td><td>{ms(row.p95Ms)}</td><td>{ms(row.maxMs)}</td>
        <td>{rate(row.timeouts, row.decisions)}</td><td>{rate(row.fallbacks, row.decisions)}</td>
        <td>{number(row.invalidActions)}건</td>
      </tr>)}</tbody></table></div>
      : <p className="empty">아직 AI 결정이 없습니다. AI 자리가 있는 게임을 진행하면 여기에 쌓입니다.</p>}
    <SourceLine>latency는 서버가 AI에 상태를 넘긴 뒤 답을 받기까지의 시간이고, p50과 p95는 실제 결정 시간 중 하나입니다(nearest-rank). 기본 제한 1초 안에 답하지 않은 결정은 timeout, 규칙에 어긋난 행동은 Invalid action으로 셉니다. 이 두 경우와 AI 오류에서는 규칙 기반 AI가 대신 두고, 이를 fallback으로 셉니다.</SourceLine>
  </section>
}

const baselineNames = { 'mean-dp': '평균 DP', 'rule-based': '규칙 기반' }
const baselineName = version => {
  const id = version.split(' ')[0].replace(/-kotlin-\d+$/, '')
  if (baselineNames[id]) return baselineNames[id]
  const model = version.match(/\(([^@)]+)/)?.[1] ?? 'LLM'
  return `${model}${version.includes(' think ') ? ' think' : ''}`
}

// How far each policy is from the average DP. Written by the evaluateLlm Gradle task; see docs/llm-baseline.md.
function LlmBaseline() {
  const rows = baseline.policies
  const games = rows[0].games
  const states = rows[0].states
  const ms = value => value < 1 ? '1 ms 미만' : value < 1000 ? `${value.toFixed(0)} ms` : `${(value / 1000).toFixed(2)}초`
  const rate = (count, total) => `${percent(count / total, 1)}`
  return <>
    <SourceLine>출처: docs/analysis/llm-baseline/summary.json · 판 단위는 시드 {games.firstSeed}–{games.lastSeed}의 {games.seeds}판, 상태 단위는 평균 DP가 시드 {states.firstSeed}–{states.lastSeed}에서 만난 상태 {number(states.decisions)}개</SourceLine>
    <section className="card monitor-card" aria-labelledby="baseline-games-title">
      <div className="card-head"><div><h2 id="baseline-games-title">혼자 둔 판</h2><p>같은 주사위 표로 끝까지 둔 결과. 규칙 위반, 오류, 시간 초과에서는 규칙 기반 AI가 대신 둡니다.</p></div></div>
      <div className="table-wrap"><table className="data-table decision-table">
        <thead><tr><th scope="col">AI · policy 버전</th><th scope="col">평균 총점</th><th scope="col">DP와 같은 수</th>
          <th scope="col">판당 손실</th><th scope="col">규칙 위반</th><th scope="col">결정 시간 p50 / p95</th></tr></thead>
        <tbody>{rows.map(row => <tr key={row.policyVersion}>
          <th scope="row">{baselineName(row.policyVersion)}<small>{row.policyVersion}</small></th>
          <td><b>{row.games.meanTotal.toFixed(2)}점</b><small>95% ±{row.games.ci95.toFixed(2)}</small></td>
          <td>{rate(row.games.sameAsDp, row.games.legal)}</td>
          <td>{row.games.regretPerGame.toFixed(1)}점</td>
          <td>{number(row.games.invalid)}건 / {number(row.games.decisions)}</td>
          <td>{ms(row.games.p50Ms)} / {ms(row.games.p95Ms)}</td>
        </tr>)}</tbody>
      </table></div>
      <SourceLine>판당 손실은 결정마다 평균 DP가 계산한 최선의 기대 총점에서 고른 수의 기대 총점을 뺀 값(Action regret)을 한 판 동안 더한 값입니다. DP와 같은 수는 기대 총점이 최선과 같은 수를 고른 비율입니다.</SourceLine>
    </section>
    <section className="card monitor-card" aria-labelledby="baseline-states-title">
      <div className="card-head"><div><h2 id="baseline-states-title">평균 DP가 만난 상태</h2><p>각 상태에서 답만 받고, 게임은 평균 DP가 이어 갑니다. 학습 데이터와 같은 분포입니다.</p></div></div>
      <div className="table-wrap"><table className="data-table decision-table">
        <thead><tr><th scope="col">AI</th><th scope="col">DP와 같은 수</th><th scope="col">결정당 손실</th><th scope="col">규칙 위반</th><th scope="col">오류 · 시간 초과</th></tr></thead>
        <tbody>{rows.map(row => <tr key={row.policyVersion}>
          <th scope="row">{baselineName(row.policyVersion)}</th>
          <td>{rate(row.states.sameAsDp, row.states.legal)}</td>
          <td>{row.states.meanRegret.toFixed(3)}점</td>
          <td>{number(row.states.invalid)}건</td>
          <td>{number(row.states.errors)}건 · {number(row.states.timeouts)}건</td>
        </tr>)}</tbody>
      </table></div>
    </section>
  </>
}

const monitorTabs = [['baseline', 'LLM 기준선'], ['live', '경기 기록']]

function Monitor({ tab, setTab, matches, decisions, agents, matchError, onNew }) {
  return <>
    <div className="page-heading"><div><h1>모니터링</h1></div></div>
    <div className="monitor-tabs" role="tablist" aria-label="모니터링">{monitorTabs.map(([id, title]) =>
      <button key={id} role="tab" aria-selected={tab === id} id={`tab-${id}`} aria-controls="monitor-panel" onClick={() => setTab(id)}>{title}</button>)}</div>
    <div id="monitor-panel" role="tabpanel" aria-labelledby={`tab-${tab}`} className="monitor-panel">
      {tab === 'baseline' ? <LlmBaseline /> : <LiveStats matches={matches} decisions={decisions} agents={agents} error={matchError} onNew={onNew} />}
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
  const [tab, setTab] = useState('baseline')
  const [agents, setAgents] = useState([])
  const [offline, setOffline] = useState(false)
  const [matches, setMatches] = useState([])
  const [decisions, setDecisions] = useState([])
  const [matchError, setMatchError] = useState(null)
  const seedCounter = useRef(urlSeed)
  const gameRef = useRef(null)
  gameRef.current = game

  // The local LLM joins the list once Ollama runs with its model, so the list is fetched again
  // each time the new-game dialog opens.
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
          : <Monitor {...{ tab, setTab, matches, decisions, agents }} matchError={matchError}
            onNew={() => { selectMenu('game'); setDialog('setup') }} />}
      </div>
    </main>
    {dialog === 'setup' && <Setup agents={agents} close={() => setDialog(null)} begin={begin} error={setupError} />}
    {dialog === 'rules' && <Rules close={() => setDialog(null)} />}
  </div>
}

createRoot(document.getElementById('root')).render(<App />)
