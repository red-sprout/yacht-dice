import React, { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  BarChart3, Bot, Check, ChevronRight, CircleHelp,
  Dices, Gamepad2, LockKeyhole, Minus, Play, Plus, RotateCcw, UserRound, X,
} from 'lucide-react'
import evaluation from '../../docs/analysis/yacht-dp/summary.json'
import { agents, bonus, categories, demoGame, makeSeats, playPreviewAgent, preview, rankPlayers,
  record, reroll, startGame, total, upper } from './game'
import './style.css'

const pipPositions = [[], [4], [0, 8], [0, 4, 8], [0, 2, 6, 8], [0, 2, 4, 6, 8], [0, 2, 3, 5, 6, 8]]
const percent = (value, digits = 2) => `${(value * 100).toFixed(digits)}%`
const historyKey = 'yacht-web-mockup:games-v1'

function Die({ face }) {
  return <span className="die-face" aria-hidden="true">
    {Array.from({ length: 9 }, (_, i) => <i key={i} className={pipPositions[face].includes(i) ? 'pip' : ''} />)}
  </span>
}

function Avatar({ seat, size = '' }) {
  const Icon = seat.type === 'ai' ? Bot : UserRound
  return <span className={`avatar ${size}`} aria-hidden="true"><Icon size={18} /></span>
}

function Action({ icon: Icon, children, secondary = false, ...props }) {
  return <button className={`button ${secondary ? 'secondary' : 'primary'}`} {...props}>
    {Icon && <Icon size={17} />}{children}
  </button>
}

function Setup({ close, begin }) {
  const dialog = useRef(null)
  const [count, setCount] = useState(4)
  const [aiCount, setAiCount] = useState(2)
  const [seats, setSeats] = useState(() => makeSeats(4, 2))
  useEffect(() => { dialog.current.showModal() }, [])

  function change(nextCount, nextAi) {
    setCount(nextCount)
    setAiCount(Math.min(nextCount, nextAi))
    setSeats(current => makeSeats(nextCount, Math.min(nextCount, nextAi), current))
  }

  function changeSeat(index, fields) {
    setSeats(current => current.map((seat, i) => i === index ? { ...seat, ...fields } : seat))
  }

  return <dialog ref={dialog} className="setup" onCancel={close} aria-labelledby="setup-title">
    <form onSubmit={event => { event.preventDefault(); begin(seats) }}>
      <div className="dialog-head"><h2 id="setup-title">새 게임</h2>
        <button type="button" className="icon-button" onClick={close} aria-label="닫기"><X size={20} /></button>
      </div>
      <div className="setup-counts">
        <fieldset><legend>전체 인원</legend><div className="segments">
          {[1, 2, 3, 4].map(n => <button key={n} type="button" aria-pressed={count === n}
            onClick={() => change(n, aiCount)}>{n}명</button>)}
        </div></fieldset>
        <fieldset><legend>AI 자리</legend><div className="stepper">
          <button type="button" aria-label="AI 자리 줄이기" disabled={!aiCount} onClick={() => change(count, aiCount - 1)}><Minus size={18} /></button>
          <strong>{aiCount}자리</strong>
          <button type="button" aria-label="AI 자리 늘리기" disabled={aiCount === count} onClick={() => change(count, aiCount + 1)}><Plus size={18} /></button>
        </div></fieldset>
      </div>
      <div className="setup-seats">
        {seats.map((seat, i) => <div className="setup-seat" key={i}>
          <Avatar seat={seat} />
          <label><span>{i + 1}번 {seat.type === 'ai' ? 'AI' : '플레이어'}</span>
            <input aria-label={`${i + 1}번 이름`} value={seat.name} onChange={event => changeSeat(i, { name: event.target.value })} maxLength={22} />
          </label>
          {seat.type === 'ai' && <label><span>AI 종류</span><select aria-label={`${i + 1}번 AI 종류`}
            value={seat.agent} onChange={event => changeSeat(i, { agent: event.target.value })}>
              {Object.entries(agents).map(([id, agent]) => <option key={id} value={id}>{agent.name}</option>)}
            </select></label>}
        </div>)}
      </div>
      <div className="dialog-foot"><span>사람 {count - aiCount}명, AI {aiCount}명</span><Action icon={Play} type="submit">게임 시작</Action></div>
    </form>
  </dialog>
}

function Scorecard({ game, selection, setSelection }) {
  const active = game.finished ? -1 : game.turn % game.players.length
  const points = game.players.map(seat => upper(seat.scores))
  return <section className="card scorecard">
    <div className="card-head"><div><h2>점수표</h2><p>상단 63점 이상이면 +35점</p></div></div>
    <div className="table-wrap">
      <table>
        <thead><tr><th scope="col">항목</th>{game.players.map((seat, index) =>
          <th key={index} scope="col" className={active === index ? 'active-col' : ''}>
            <span className="score-name">{seat.type === 'ai' ? <Bot size={14} /> : <UserRound size={14} />}{seat.name}</span>
          </th>)}</tr></thead>
        <tbody>
          {categories.map((name, i) => <ScoreRow key={name} index={i} {...{ name, game, active, selection, setSelection, points }} />)}
        </tbody>
        <tfoot><tr><th scope="row">총점</th>{game.players.map((seat, i) =>
          <td key={i} className={active === i ? 'active-col' : ''}>{total(seat.scores)}</td>)}</tr></tfoot>
      </table>
    </div>
    <div className="table-key"><span><i /> 기록 가능</span><span>— 빈칸</span></div>
  </section>
}

function ScoreRow({ index, name, game, active, selection, setSelection, points }) {
  return <>
    {index === 6 && <tr className="bonus-row"><th scope="row">상단 합계 <small>/ 63</small><strong>상단 보너스</strong></th>
      {game.players.map((seat, i) => <td key={i} className={active === i ? 'active-col' : ''}>
        {points[i]}<strong>{bonus(seat.scores) ? '+35' : '—'}</strong></td>)}</tr>}
    <tr><th scope="row">{index < 6 && <span className="mini-die"><Die face={index + 1} /></span>}{name}</th>
      {game.players.map((seat, i) => {
        const slot = seat.scores[index]
        const available = active === i && seat.type === 'human' && slot === null
        const estimate = available ? preview(seat.scores, game.dice, index) : null
        return <td key={i} className={active === i ? 'active-col' : ''}>
          {estimate ? <button className={`score-option ${selection === index ? 'chosen' : ''}`}
            aria-label={`${name} ${estimate.points}점${estimate.extra ? ', 보너스 35점' : ''}`}
            aria-pressed={selection === index} onClick={() => setSelection(index)}>
            {estimate.points}{estimate.extra > 0 && <small>+35</small>}
          </button> : slot === null ? <span className="dash">—</span> : <span className="recorded">{slot}</span>}
        </td>
      })}
    </tr>
  </>
}

function Roster({ game }) {
  const active = game.finished ? -1 : game.turn % game.players.length
  return <div className="roster" style={{ '--seats': game.players.length }}>
    {game.players.map((seat, i) => <div key={i} className={`seat ${active === i ? 'current' : ''}`}>
      <Avatar seat={seat} />
      <div className="seat-name"><strong>{seat.name}</strong><small>{seat.type === 'ai' ? agents[seat.agent].name : '사람'}</small></div>
      <b>{total(seat.scores)}</b>
    </div>)}
  </div>
}

function DiceTable({ game, seat, selection, setSelection, setGame }) {
  const estimate = selection === null ? null : preview(seat.scores, game.dice, selection)
  const human = seat.type === 'human'
  function toggle(index) {
    setGame(current => ({ ...current, held: current.held.includes(index) ? current.held.filter(i => i !== index) : [...current.held, index] }))
  }
  function roll() {
    setSelection(null)
    setGame(reroll)
  }
  function save() {
    setGame(current => record(current, selection))
    setSelection(null)
  }
  return <section className="felt" aria-label="주사위 테이블">
    <div className="felt-heading"><div><span className="round-label">라운드 {Math.floor(game.turn / game.players.length) + 1} <span>/ 12</span></span>
      <h2>{seat.name} 차례</h2></div></div>
    <div className="dice-tray">
      {game.dice.map((face, index) => {
        const kept = game.held.includes(index)
        return <div key={index} className="die-slot">
          <button className={`die-button ${kept ? 'held' : ''}`} disabled={!human || !game.rerolls}
            aria-label={`${index + 1}번 주사위, 눈 ${face}`} aria-pressed={kept} onClick={() => toggle(index)}>
            <Die face={face} />
          </button>
          <span className="die-hold" aria-hidden="true">{kept && <LockKeyhole size={13} />}</span>
        </div>
      })}
    </div>
    <div className="felt-actions">
      {human ? <>
        <span className="reroll-count" aria-live="polite">{game.rerolls}번 남음</span>
        <Action secondary icon={RotateCcw} onClick={roll} disabled={game.rerolls === 0 || game.held.length === 5}>다시 굴리기</Action>
      </> : <span role="status">AI 차례</span>}
    </div>
    {human && <div className="record-bar"><div>
      <span>기록할 칸</span>
      <strong>{estimate ? categories[selection] : '—'}</strong>
      {estimate && <b>+{estimate.points + estimate.extra}점{estimate.extra ? ', 보너스 포함' : ''}</b>}
    </div><Action icon={Check} onClick={save} disabled={!estimate}>기록</Action></div>}
  </section>
}

function Recent({ game }) {
  return <section className="card recent"><div className="card-head"><h2>최근 기록</h2></div>
    {game.history.length ? <ul>{game.history.slice(0, 3).map(item => <li key={item.turn}>
      <span className="history-dot" /><strong>{item.name}</strong><span>{item.move}</span><b>+{item.points + item.extra}점</b>
    </li>)}</ul> : <p className="empty">아직 기록 없음</p>}
  </section>
}

function Results({ game, onNew, onMonitor }) {
  const ranked = rankPlayers(game.players)
  const best = total(ranked[0].scores)
  const winners = ranked.filter(seat => total(seat.scores) === best)
  return <section className="card result">
    <h2>{ranked.length === 1 ? '점수 도전 완료' : winners.length > 1 ? '공동 1위' : `${ranked[0].name} 승리`}</h2>
    <strong className="winning-total">{best}<small>점</small></strong>
    {winners.length > 1 && <p>{winners.map(seat => seat.name).join(', ')}</p>}
    <ol>{ranked.map(seat => <li key={seat.color}><span>{ranked.findIndex(player => total(player.scores) === total(seat.scores)) + 1}위</span>
      <Avatar seat={seat} size="small" /><strong>{seat.name}</strong><small>{seat.type === 'ai' ? agents[seat.agent].name : '사람'}</small><b>{total(seat.scores)}점</b>
    </li>)}</ol>
    <div className="result-actions"><Action secondary onClick={onMonitor}>경기 기록</Action><Action icon={Plus} onClick={onNew}>새 게임</Action></div>
  </section>
}

const strategyPolicies = [['mean-dp', '평균 DP'], ['250-dp', '250점 DP'], ['280-dp', '280점 DP'],
  ['imitation-80000', 'DP 모방 모델'], ['expected', '기대 점수 기준선']]

function Benchmark() {
  const [metric, setMetric] = useState('mean')
  const metricLabels = { mean: '평균 총점', 250: '250점 달성률', 280: '280점 달성률' }
  const highlightedPolicy = { mean: 'mean-dp', 250: '250-dp', 280: '280-dp' }[metric]
  const value = entry => metric === 'mean' ? entry.mean : entry[metric].rate * 100
  const label = entry => metric === 'mean' ? `${entry.mean.toFixed(2)}점` : percent(entry[metric].rate, metric === '280' ? 3 : 2)
  const interval = entry => {
    const ci = metric === 'mean' ? entry.mean_ci : entry[metric].ci
    const format = x => metric === 'mean' ? x.toFixed(2) : percent(x, metric === '280' ? 3 : 2)
    return `95% 구간 ${ci.map(format).join('–')}`
  }
  const ceiling = metric === 'mean' ? 210 : metric === '250' ? 10 : .5
  return <>
    <div className="metrics">
      <Metric title="같은 주사위 순서" value={`${evaluation.games_per_checkpoint.toLocaleString()}판`} />
      <Metric title="평균 DP" value={`${evaluation.policies['mean-dp'].mean.toFixed(2)}점`} detail="평균 총점" />
      <Metric title="250점 DP" value={percent(evaluation.policies['250-dp']['250'].rate)} detail="250점 이상, 8,192판 중 728판" />
      <Metric title="280점 DP" value={percent(evaluation.policies['280-dp']['280'].rate, 3)} detail="280점 이상, 8,192판 중 38판" />
    </div>
    <section className="card monitor-card">
      <div className="card-head monitor-chart-head"><div><h2>정책 비교</h2><p>평가 시드 {evaluation.first_seed.toLocaleString()}–{evaluation.last_seed.toLocaleString()}</p></div>
        <div className="segments">{['mean', '250', '280'].map(id =>
          <button key={id} aria-pressed={metric === id} onClick={() => setMetric(id)}>{metricLabels[id]}</button>)}</div>
      </div>
      <div className="bars">{strategyPolicies.map(([id, title]) => {
        const entry = evaluation.policies[id]
        return <div className="bar-row" key={id}><strong>{title}</strong><div className="bar-track">
          <div className={`bar-fill ${id === highlightedPolicy ? 'focus-bar' : ''}`} style={{ width: `${value(entry) / ceiling * 100}%` }} /></div>
          <div className="bar-value"><b>{label(entry)}</b><small>{interval(entry)}</small></div></div>
      })}</div>
    </section>
    <div className="monitor-bottom">
      <section className="card monitor-card"><h2>응답과 오류</h2><dl className="metric-list"><div><dt>p95 latency</dt><dd>기록 없음</dd></div>
        <div><dt>Timeout rate</dt><dd>기록 없음</dd></div><div><dt>Invalid actions</dt><dd>기록 없음</dd></div><div><dt>Fallback rate</dt><dd>기록 없음</dd></div></dl></section>
      <section className="card monitor-card"><h2>평가 기준</h2><dl className="metric-list"><div><dt>비교 단위</dt><dd>규칙 버전과 policy 버전</dd></div>
        <div><dt>250점·280점 이상</dt><dd>달성 판 수와 95% 구간</dd></div><div><dt>Action regret</dt><dd>같은 목표의 DP 최선과 비교</dd></div></dl></section>
    </div>
  </>
}

function Metric({ title, value, detail }) {
  return <article className="card metric"><div>{title}</div>
    <strong>{value}</strong>{detail && <small>{detail}</small>}</article>
}

function readHistory() {
  try { return JSON.parse(localStorage.getItem(historyKey) ?? '[]') } catch { return [] }
}

function LiveStats({ games, onNew }) {
  const eligible = games.filter(game => game.players.length > 1)
  const entries = eligible.flatMap(game => {
    const winners = rankPlayers(game.players)
    const maximum = total(winners[0].scores)
    const tie = winners.filter(seat => total(seat.scores) === maximum).length > 1
    return game.players.map(seat => ({
      group: seat.type === 'human' ? '사람' : agents[seat.agent].name,
      result: total(seat.scores) < maximum ? 'loss' : tie ? 'draw' : 'win',
    }))
  })
  const groups = [...new Set(entries.map(entry => entry.group))]
  return <section className="card monitor-card">
    <div className="card-head"><div><h2>경기 기록</h2><p>이 브라우저에서 끝낸 게임 {games.length}판</p></div><Action secondary icon={Plus} onClick={onNew}>새 게임</Action></div>
    <p className="monitor-note">승률 집계 · 2인 이상</p>
    {groups.length ? <div className="table-wrap"><table><thead><tr>{['유형', '참가', '승', '무', '패', '승률'].map(column => <th key={column}>{column}</th>)}</tr></thead>
      <tbody>{groups.map(group => {
        const subset = entries.filter(entry => entry.group === group)
        const count = kind => subset.filter(entry => entry.result === kind).length
        return <tr key={group}><th>{group}</th><td>{subset.length}</td><td>{count('win')}</td><td>{count('draw')}</td><td>{count('loss')}</td><td>{percent(count('win') / subset.length)}</td></tr>
      })}</tbody></table></div> : <p className="empty">아직 끝난 대전 없음</p>}
  </section>
}

const replayCases = [
  ['record_or_reroll', '기록 또는 다시 굴리기'], ['record_category', '기록할 칸'], ['250_or_280', '250점과 280점'],
]
const alias = {
  ONES: '에이스', TWOS: '듀얼', THREES: '트리플', FOURS: '쿼드', FIVES: '펜타', SIXES: '헥사',
  CHOICE: '초이스', FOUR_OF_A_KIND: '포커', FULL_HOUSE: '풀 하우스', SMALL_STRAIGHT: '스몰 스트레이트',
  LARGE_STRAIGHT: '라지 스트레이트', YACHT: '요트',
}

function Replay() {
  const [id, setId] = useState(replayCases[0][0])
  const item = evaluation.examples[id]
  return <section className="card monitor-card"><div className="card-head"><h2>AI 선택 보기</h2>
    <select aria-label="비교할 장면" value={id} onChange={event => setId(event.target.value)}>
      {replayCases.map(([key, title]) => <option key={key} value={key}>{title}</option>)}</select></div>
    <div className="replay-state"><div className="replay-dice">{item.dice.map((face, index) => <Die key={index} face={face} />)}</div>
      <p>{item.turn}턴, {item.current_total}점, 다시 굴리기 {item.rerolls_remaining}번 남음<br />
        <span>빈칸 {item.open_slots.map(slot => alias[slot]).join(', ')}</span></p>
    </div>
    <div className="table-wrap"><table><thead><tr>{['선택', '기대 총점', '250점 이상', '280점 이상'].map(title => <th key={title}>{title}</th>)}</tr></thead>
      <tbody>{item.actions.map((action, index) => <tr key={index}><th>{action.kind === 'record' ? `${alias[action.category]} 기록` : action.held.length ? `${action.held.join(', ')} 남기기` : '모두 다시 굴리기'}
        <small className="replay-policy">{action.chosen_by.map(id => strategyPolicies.find(p => p[0] === id)[1]).join(', ')}</small></th>
        <td>{action.mean_dp_final_score.toFixed(2)}</td><td>{percent(action.target_250_best_continuation)}</td><td>{percent(action.target_280_best_continuation)}</td>
      </tr>)}</tbody></table></div>
  </section>
}

function Monitor({ tab, setTab, games, onNew }) {
  return <>
    <div className="page-heading"><h1>모니터링</h1></div>
    <div className="monitor-tabs">{[['bench', 'AI 평가'], ['live', '경기 기록'], ['replay', 'AI 선택 보기']].map(([id, title]) =>
      <button key={id} aria-pressed={tab === id} onClick={() => setTab(id)}>{title}</button>)}</div>
    {tab === 'bench' ? <Benchmark /> : tab === 'live' ? <LiveStats games={games} onNew={onNew} /> : <Replay />}
  </>
}

function App() {
  const [menu, setMenu] = useState('game')
  const [game, setGame] = useState(demoGame)
  const [dialog, setDialog] = useState(null)
  const [selection, setSelection] = useState(9)
  const [tab, setTab] = useState('bench')
  const [games, setGames] = useState(readHistory)
  const seat = game.players[game.turn % game.players.length]

  useEffect(() => {
    if (menu !== 'game' || dialog || game.finished || seat.type !== 'ai') return
    const timer = setTimeout(() => {
      setSelection(null)
      setGame(current => playPreviewAgent(current))
    }, 390)
    return () => clearTimeout(timer)
  }, [game, menu, dialog, seat.type])

  const lastSaved = useRef(null)
  useEffect(() => {
    if (!game.finished || game.isSample || lastSaved.current === game) return
    lastSaved.current = game
    setGames(current => {
      const next = [game, ...current].slice(0, 120)
      try { localStorage.setItem(historyKey, JSON.stringify(next)) } catch { /* local state remains available */ }
      return next
    })
  }, [game])

  const openSetup = () => setDialog('setup')
  function begin(seats) {
    setGame(startGame(seats)); setSelection(null); setMenu('game'); setDialog(null)
  }
  function selectMenu(next) {
    setMenu(next)
    window.scrollTo(0, 0)
  }
  return <div className="shell">
    <aside className="sidebar">
      <a href="#game" className="brand" onClick={() => selectMenu('game')}><span className="brand-mark"><Dices size={25} /></span>
        <span><strong>요트 다이스</strong></span></a>
      <nav aria-label="주 메뉴">
        <button aria-current={menu === 'game' ? 'page' : undefined} onClick={() => selectMenu('game')}><Gamepad2 size={19} /> 게임 <ChevronRight size={15} /></button>
        <button aria-current={menu === 'monitor' ? 'page' : undefined} onClick={() => selectMenu('monitor')}><BarChart3 size={19} /> 모니터링 <ChevronRight size={15} /></button>
      </nav>
    </aside>
    <main className="workspace">
      <header className="topbar"><div><span className="crumb-root">요트 다이스</span><ChevronRight size={14} /><strong>{menu === 'game' ? '게임' : '모니터링'}</strong></div>
        <button className="quiet-button" onClick={() => setDialog('rules')}><CircleHelp size={17} /> 게임 규칙</button></header>
      <div className="page">
        {menu === 'game' ? <>
          <div className="page-heading"><div><h1>{game.isSample ? '샘플 경기' : '요트 다이스'}</h1></div>
            <Action secondary icon={Plus} onClick={openSetup}>새 게임</Action></div>
          <Roster game={game} />
          <div className="game-layout">
            <div className="left-stack">
              {game.finished ? <Results game={game} onNew={openSetup} onMonitor={() => { setTab('live'); selectMenu('monitor') }} /> :
                <DiceTable {...{ game, seat, selection, setSelection, setGame }} />}
              <Recent game={game} />
            </div>
            <Scorecard {...{ game, selection, setSelection }} />
          </div>
          {game.players.some(player => player.type === 'ai') && <div className="game-foot">예시 AI 사용</div>}
        </> : <Monitor tab={tab} setTab={setTab} games={games} onNew={openSetup} />}
      </div>
    </main>
    {dialog === 'setup' && <Setup close={() => setDialog(null)} begin={begin} />}
    {dialog === 'rules' && <Rules close={() => setDialog(null)} />}
  </div>
}

function Rules({ close }) {
  const dialog = useRef(null)
  useEffect(() => { dialog.current.showModal() }, [])
  return <dialog ref={dialog} className="setup rules" onCancel={close} aria-labelledby="rules-title">
    <div className="dialog-head"><h2 id="rules-title">게임 규칙</h2>
      <button className="icon-button" onClick={close} aria-label="닫기"><X size={20} /></button></div>
    <ol><li>턴마다 주사위 다섯 개를 굴리고, 남길 주사위를 고른 뒤 두 번 더 굴릴 수 있습니다.</li>
      <li>빈칸 하나에 점수를 기록합니다. 0점도 기록으로 처리합니다.</li>
      <li>상단 점수의 합이 63점 이상이면 보너스 35점을 받습니다.</li>
      <li>모두 12칸을 채우면 총점으로 순위를 정합니다. 최고점이 같으면 공동 1위입니다.</li></ol>
    <Action secondary onClick={close}>확인</Action>
  </dialog>
}

createRoot(document.getElementById('root')).render(<App />)
