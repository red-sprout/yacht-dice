import React, { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Activity, BarChart3, Bot, Check, ChevronRight, CircleHelp, Clock3,
  Dices, Flag, Gamepad2, Layers3, LockKeyhole, Minus, Play, Plus, RotateCcw, Trophy, UserRound, X,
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

function Avatar({ seat, index, size = '' }) {
  return <span className={`avatar ${seat.color} ${size}`} aria-hidden="true">{seat.type === 'ai' ? <Bot size={18} /> : String(index + 1).padStart(2, '0')}</span>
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
      <div className="dialog-head"><div><h2 id="setup-title">새 게임</h2><p>참여 인원과 AI를 선택하세요.</p></div>
        <button type="button" className="icon-button" onClick={close} aria-label="닫기"><X size={20} /></button>
      </div>
      <div className="setup-counts">
        <fieldset><legend>전체 인원</legend><div className="segments">
          {[1, 2, 3, 4].map(n => <button key={n} type="button" aria-pressed={count === n}
            onClick={() => change(n, aiCount)}>{n}명</button>)}
        </div></fieldset>
        <fieldset><legend>AI 인원</legend><div className="stepper">
          <button type="button" aria-label="AI 인원 줄이기" disabled={!aiCount} onClick={() => change(count, aiCount - 1)}><Minus size={18} /></button>
          <strong>{aiCount}명</strong>
          <button type="button" aria-label="AI 인원 늘리기" disabled={aiCount === count} onClick={() => change(count, aiCount + 1)}><Plus size={18} /></button>
        </div></fieldset>
      </div>
      <div className="setup-seats">
        {seats.map((seat, i) => <div className="setup-seat" key={i}>
          <Avatar seat={seat} index={i} />
          <label><span>{i + 1}번 자리 · {seat.type === 'ai' ? 'AI' : '사람'}</span>
            <input aria-label={`${i + 1}번 이름`} value={seat.name} onChange={event => changeSeat(i, { name: event.target.value })} maxLength={22} />
          </label>
          {seat.type === 'ai' && <label><span>에이전트</span><select aria-label={`${i + 1}번 에이전트`}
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
    <div className="card-head"><div><h2>점수표</h2><p>상단 점수의 합이 63점 이상이라면 상단 보너스 +35점</p></div>
      <span className="soft-tag"><Layers3 size={14} /> {game.players.length}인</span>
    </div>
    <div className="table-wrap">
      <table>
        <thead><tr><th scope="col">항목</th>{game.players.map((seat, index) =>
          <th key={index} scope="col" className={active === index ? 'active-col' : ''}>
            <span className={`score-name ${seat.color}`}>{seat.type === 'ai' ? <Bot size={14} /> : <UserRound size={14} />}{seat.name}</span>
          </th>)}</tr></thead>
        <tbody>
          {categories.map((name, i) => <ScoreRow key={name} index={i} {...{ name, game, active, selection, setSelection, points }} />)}
        </tbody>
        <tfoot><tr><th scope="row">총점</th>{game.players.map((seat, i) =>
          <td key={i} className={active === i ? 'active-col' : ''}>{total(seat.scores)}</td>)}</tr></tfoot>
      </table>
    </div>
    <div className="table-key" aria-label="점수표 표기"><span><i /> 기록 가능</span><span>— 빈칸</span><span>0 기록된 0점</span></div>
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
      <Avatar seat={seat} index={i} />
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
      <h2>{seat.name}의 차례</h2></div>
      <div className="reroll-count"><RotateCcw size={15} /><span>남은 재굴림</span><b>{game.rerolls}</b></div>
    </div>
    <div className="dice-tray">
      {game.dice.map((face, index) => {
        const kept = game.held.includes(index)
        return <div key={index} className="die-slot">
          <button className={`die-button ${kept ? 'held' : ''}`} disabled={!human || !game.rerolls}
            aria-label={`주사위 ${index + 1}, ${face}점`} aria-pressed={kept} onClick={() => toggle(index)}>
            <Die face={face} />
          </button>
          <span className={kept ? 'die-hold kept' : 'die-hold'}>{kept ? <><LockKeyhole size={11} /> 보관</> : <><span className="hold-dot" /> 보관 가능</>}</span>
        </div>
      })}
    </div>
    <div className="felt-actions">
      {human ? <>
        <p>{game.rerolls ? '주사위를 눌러 보관하거나 점수표에서 기록할 칸을 고르세요.' : '점수표에서 기록할 칸을 고르세요.'}</p>
        <Action secondary icon={RotateCcw} onClick={roll} disabled={game.rerolls === 0 || game.held.length === 5}>재굴림</Action>
      </> : <p role="status"><Bot size={16} /> {agents[seat.agent].name}의 차례입니다.</p>}
    </div>
    {human && <div className="record-bar"><div>
      <span>기록할 칸</span>
      <strong>{estimate ? categories[selection] : '점수표에서 선택'}</strong>
      {estimate && <b>+{estimate.points + estimate.extra}점{estimate.extra ? ' (보너스 포함)' : ''}</b>}
    </div><Action icon={Check} onClick={save} disabled={!estimate}>점수 기록</Action></div>}
  </section>
}

function Recent({ game }) {
  return <section className="card recent"><div className="card-head"><div><h2>최근 기록</h2></div><Clock3 size={18} /></div>
    {game.history.length ? <ul>{game.history.slice(0, 3).map(item => <li key={item.turn}>
      <span className="history-dot" /><strong>{item.name}</strong><span>{item.move}</span><b>+{item.points + item.extra}점</b>
    </li>)}</ul> : <p className="empty">첫 점수를 기록하면 이곳에 표시됩니다.</p>}
  </section>
}

function Results({ game, onNew, onMonitor }) {
  const ranked = rankPlayers(game.players)
  const best = total(ranked[0].scores)
  const winners = ranked.filter(seat => total(seat.scores) === best)
  return <section className="card result">
    <span className="trophy"><Trophy size={29} /></span>
    <p>최종 결과</p>
    <h2>{ranked.length === 1 ? '점수 도전 완료' : winners.length > 1 ? '공동 1위' : `${ranked[0].name} 승리`}</h2>
    <strong className="winning-total">{best}<small>점</small></strong>
    {winners.length > 1 && <p>{winners.map(seat => seat.name).join(', ')}</p>}
    <ol>{ranked.map((seat, i) => <li key={seat.color}><span>{ranked.findIndex(player => total(player.scores) === total(seat.scores)) + 1}위</span>
      <Avatar seat={seat} index={i} size="small" /><strong>{seat.name}</strong><small>{seat.type === 'ai' ? agents[seat.agent].name : '사람'}</small><b>{total(seat.scores)}점</b>
    </li>)}</ol>
    <div className="result-actions"><Action secondary onClick={onMonitor}>플레이 기록 보기</Action><Action icon={Plus} onClick={onNew}>새 게임</Action></div>
  </section>
}

const strategyPolicies = [['mean-dp', '평균 DP'], ['250-dp', '250점 DP'], ['280-dp', '280점 DP'],
  ['imitation-80000', 'DP 모방 모델'], ['expected', '기대 점수 기준선']]

function Benchmark() {
  const [metric, setMetric] = useState('mean')
  const metricLabels = { mean: '평균 총점', 250: '250점 달성률', 280: '280점 달성률' }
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
      <Metric icon={Layers3} title="공통 평가 시드" value={evaluation.games_per_checkpoint.toLocaleString()} detail="정책별 같은 주사위 난수표" />
      <Metric icon={Activity} title="평균 DP 총점" value={evaluation.policies['mean-dp'].mean.toFixed(2)} detail="단위 점 · 평균 총점 목표" />
      <Metric icon={Flag} title="250점 DP 달성률" value={percent(evaluation.policies['250-dp']['250'].rate)} detail="728 / 8,192판" />
      <Metric icon={Trophy} title="280점 DP 달성률" value={percent(evaluation.policies['280-dp']['280'].rate, 3)} detail="38 / 8,192판" />
    </div>
    <section className="card monitor-card">
      <div className="card-head monitor-chart-head"><div><h2>정책 비교</h2><p>평가 시드 {evaluation.first_seed.toLocaleString()}–{evaluation.last_seed.toLocaleString()}</p></div>
        <div className="segments">{['mean', '250', '280'].map(id =>
          <button key={id} aria-pressed={metric === id} onClick={() => setMetric(id)}>{metricLabels[id]}</button>)}</div>
      </div>
      <div className="bars">{strategyPolicies.map(([id, title], index) => {
        const entry = evaluation.policies[id]
        return <div className="bar-row" key={id}><strong>{title}</strong><div className="bar-track">
          <div className={`bar-fill bar-${index}`} style={{ width: `${value(entry) / ceiling * 100}%` }} /></div>
          <div className="bar-value"><b>{label(entry)}</b><small>{interval(entry)}</small></div></div>
      })}</div>
    </section>
    <div className="monitor-bottom">
      <section className="card monitor-card"><h2>결정 안정성</h2><dl className="metric-list"><div><dt>AI 응답 시간 p95</dt><dd>수집 전</dd></div>
        <div><dt>시간 초과율</dt><dd>수집 전</dd></div><div><dt>불법 행동과 대체 정책 사용률</dt><dd>수집 전</dd></div></dl></section>
      <section className="card monitor-card"><h2>품질 기준</h2><dl className="metric-list"><div><dt>비교 단위</dt><dd>규칙 버전과 정책 버전</dd></div>
        <div><dt>고점 지표</dt><dd>성공 횟수, 판 수, 95% 구간</dd></div><div><dt>판단 손실</dt><dd>같은 목표의 DP 최선과 비교</dd></div></dl></section>
    </div>
  </>
}

function Metric({ icon: Icon, title, value, detail }) {
  return <article className="card metric"><div><span>{title}</span><span className="metric-icon"><Icon size={17} /></span></div>
    <strong>{value}</strong><small>{detail}</small></article>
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
    <div className="card-head"><div><h2>플레이 기록</h2><p>이 브라우저에서 끝낸 게임 {games.length}판</p></div><Action secondary icon={Plus} onClick={onNew}>새 게임</Action></div>
    <p className="monitor-note">승률은 대전 참가 횟수 기준입니다. 혼자 한 점수 도전은 승률에서 제외합니다.</p>
    {groups.length ? <div className="table-wrap"><table><thead><tr>{['유형', '참가', '승', '무', '패', '승률'].map(column => <th key={column}>{column}</th>)}</tr></thead>
      <tbody>{groups.map(group => {
        const subset = entries.filter(entry => entry.group === group)
        const count = kind => subset.filter(entry => entry.result === kind).length
        return <tr key={group}><th>{group}</th><td>{subset.length}</td><td>{count('win')}</td><td>{count('draw')}</td><td>{count('loss')}</td><td>{percent(count('win') / subset.length)}</td></tr>
      })}</tbody></table></div> : <p className="empty">끝난 대전이 없습니다. 새 게임에서 사람이나 AI 상대를 추가해 보세요.</p>}
  </section>
}

const replayCases = [
  ['record_or_reroll', '기록과 재굴림'], ['record_category', '기록할 빈칸'], ['250_or_280', '목표 점수에 따른 선택'],
]
const alias = {
  ONES: '에이스', TWOS: '듀얼', THREES: '트리플', FOURS: '쿼드', FIVES: '펜타', SIXES: '헥사',
  CHOICE: '초이스', FOUR_OF_A_KIND: '포커', FULL_HOUSE: '풀 하우스', SMALL_STRAIGHT: '스몰 스트레이트',
  LARGE_STRAIGHT: '라지 스트레이트', YACHT: '요트',
}

function Replay() {
  const [id, setId] = useState(replayCases[0][0])
  const item = evaluation.examples[id]
  return <section className="card monitor-card"><div className="card-head"><div><h2>결정 리플레이</h2>
    <p>같은 상태에서 목표별 DP가 고른 행동을 비교합니다.</p></div>
    <select aria-label="리플레이 사례" value={id} onChange={event => setId(event.target.value)}>
      {replayCases.map(([key, title]) => <option key={key} value={key}>{title}</option>)}</select></div>
    <div className="replay-state"><div className="replay-dice">{item.dice.map((face, index) => <Die key={index} face={face} />)}</div>
      <p>{item.turn}턴 · 현재 {item.current_total}점 · 남은 재굴림 {item.rerolls_remaining}회<br />
        <span>빈칸 {item.open_slots.map(slot => alias[slot]).join(', ')}</span></p>
    </div>
    <div className="table-wrap"><table><thead><tr>{['선택', '기대 총점', '250점 이상', '280점 이상'].map(title => <th key={title}>{title}</th>)}</tr></thead>
      <tbody>{item.actions.map((action, index) => <tr key={index}><th>{action.kind === 'record' ? `${alias[action.category]} 기록` : `${action.held.join(', ')} 보관`}
        <small className="replay-policy">{action.chosen_by.map(id => strategyPolicies.find(p => p[0] === id)[1]).join(', ')}</small></th>
        <td>{action.mean_dp_final_score.toFixed(2)}</td><td>{percent(action.target_250_best_continuation)}</td><td>{percent(action.target_280_best_continuation)}</td>
      </tr>)}</tbody></table></div>
  </section>
}

function Monitor({ tab, setTab, games, onNew }) {
  return <>
    <div className="page-heading"><div><h1>AI 모니터링</h1><p>목표별 성능과 실제 선택을 확인합니다.</p></div>
      <span className="page-tag"><Activity size={15} /> {tab === 'bench' ? '고정 시드 평가' : tab === 'live' ? '브라우저 기록' : '평가 장면'}</span></div>
    <div className="monitor-tabs">{[['bench', '고정 시드 평가'], ['live', '플레이 기록'], ['replay', '결정 리플레이']].map(([id, title]) =>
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
        <span><strong>YACHT DICE</strong><small>요트 다이스</small></span></a>
      <nav aria-label="주 메뉴">
        <button aria-current={menu === 'game' ? 'page' : undefined} onClick={() => selectMenu('game')}><Gamepad2 size={19} /> 게임 <ChevronRight size={15} /></button>
        <button aria-current={menu === 'monitor' ? 'page' : undefined} onClick={() => selectMenu('monitor')}><BarChart3 size={19} /> 모니터링 <ChevronRight size={15} /></button>
      </nav>
      <div className="side-footer"><span className="status-dot" /> 화면 목업<span>로컬 플레이</span></div>
    </aside>
    <main className="workspace">
      <header className="topbar"><div><span className="crumb-root">요트 다이스</span><ChevronRight size={14} /><strong>{menu === 'game' ? '게임' : '모니터링'}</strong></div>
        <button className="quiet-button" onClick={() => setDialog('rules')}><CircleHelp size={17} /> 게임 규칙</button></header>
      <div className="page">
        {menu === 'game' ? <>
          <div className="page-heading"><div><h1>게임 테이블</h1><p>{game.isSample ? '샘플 경기 · 주사위를 고르고 점수를 기록해 보세요.' : '12라운드 동안 각자 점수표를 채웁니다.'}</p></div>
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
          <div className="game-foot"><Bot size={16} /> AI의 플레이는 목업 시뮬레이션입니다.</div>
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
    <ol><li>턴마다 주사위 다섯 개를 굴리고, 남길 주사위를 고른 뒤 최대 두 번 다시 굴립니다.</li>
      <li>빈칸 하나에 점수를 기록합니다. 0점도 기록으로 처리합니다.</li>
      <li>상단 점수의 합이 63점 이상이면 보너스 35점을 받습니다.</li>
      <li>모두 12칸을 채우면 총점으로 순위를 정합니다. 최고점이 같으면 공동 1위입니다.</li></ol>
    <Action secondary onClick={close}>확인</Action>
  </dialog>
}

createRoot(document.getElementById('root')).render(<App />)
