// Captures the game and monitoring screens in docs/figures with headless Chrome.
// Start the Kotlin server with an empty match file and the dev server first (see README),
// then run from the repository root:
//   node web-mockup/scripts/capture.mjs http://127.0.0.1:4173
// Every finished capture game is stored on that server, so the records screen shows them.
// Set CHROME to the Chrome binary if it is not in the default macOS location.
import { spawn } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const base = process.argv[2] ?? 'http://127.0.0.1:4173'
const out = new URL('../../docs/figures/', import.meta.url)
const chrome = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const port = 9300 + Math.floor(Math.random() * 400)
const browser = spawn(chrome, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), 'yacht-capture-'))}`,
  '--hide-scrollbars', '--force-color-profile=srgb', 'about:blank'], { stdio: 'ignore' })
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

async function connect() {
  for (let i = 0; i < 50; i++) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
      const page = targets.find(target => target.type === 'page')
      if (page) return new WebSocket(page.webSocketDebuggerUrl)
    } catch { /* Chrome is still starting */ }
    await sleep(200)
  }
  throw new Error('Chrome did not start')
}

const socket = await connect()
await new Promise(resolve => socket.addEventListener('open', resolve, { once: true }))
let id = 0
const pending = new Map()
socket.addEventListener('message', event => {
  const message = JSON.parse(event.data)
  if (pending.has(message.id)) {
    const { resolve, reject } = pending.get(message.id)
    pending.delete(message.id)
    message.error ? reject(new Error(message.error.message)) : resolve(message.result)
  }
})
const send = (method, params = {}) => new Promise((resolve, reject) => {
  id += 1
  pending.set(id, { resolve, reject })
  socket.send(JSON.stringify({ id, method, params }))
})
async function run(source) {
  const result = await send('Runtime.evaluate', { expression: `(async () => { ${source} })()`, awaitPromise: true, returnByValue: true })
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? 'script failed')
  return result.result.value
}

// Page helpers shared by every scene.
const helpers = `
  window.sleep = ms => new Promise(r => setTimeout(r, ms));
  window.button = text => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === text);
  window.until = async test => { for (let i = 0; i < 400; i++) { if (test()) return; await sleep(25) } throw new Error('timeout') };
  window.setupGame = async (count, ai) => {
    await until(() => button('새 게임') && !button('새 게임').disabled);
    button('새 게임').click(); await until(() => document.querySelector('dialog.setup .setup-seats'));
    const d = document.querySelector('dialog.setup');
    [...d.querySelectorAll('.segments button')].find(b => b.textContent === count + '명').click(); await sleep(30);
    for (let i = 0; i < 4; i++) {
      const now = Number(d.querySelector('.stepper strong').textContent.replace('자리', ''));
      if (now > ai) d.querySelector('[aria-label="AI 자리 하나 줄이기"]').click();
      if (now < ai) d.querySelector('[aria-label="AI 자리 하나 늘리기"]').click();
      await sleep(30);
    }
    await sleep(50);
  };
  window.startGame = async () => {
    [...document.querySelectorAll('dialog button')].find(b => b.textContent.includes('게임 시작')).click();
    await until(() => !document.querySelector('dialog.setup') && document.querySelector('.roster'));
  };
  // Records the highest preview in each human turn; the server plays the AI turns.
  window.playHuman = async (records = 999) => {
    for (let n = 0; n < records && !document.querySelector('.result');) {
      const options = [...document.querySelectorAll('.score-option')];
      if (!options.length) { await sleep(25); continue }
      const value = b => parseInt(b.textContent) + (b.querySelector('small') ? 35 : 0);
      options.sort((a, z) => value(z) - value(a))[0].click();
      await sleep(10); button('기록').click(); n += 1;
      await until(() => document.querySelector('.result') || !document.querySelector('.score-option') || !document.querySelector('.score-option.chosen'));
      await sleep(30);
    }
    await until(() => document.querySelector('.result') || document.querySelector('.score-option'));
  };
  window.menu = async name => { [...document.querySelectorAll('nav button')].find(b => b.textContent.includes(name)).click(); await sleep(100) };
  window.tab = async name => { [...document.querySelectorAll('[role=tab]')].find(b => b.textContent === name).click(); await sleep(100); window.scrollTo(0, 0) };
`

const desktop = { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }
const phone = { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }

async function scene(file, viewport, query, script, { fullPage = false } = {}) {
  await send('Emulation.setDeviceMetricsOverride', viewport)
  await send('Emulation.setTouchEmulationEnabled', { enabled: viewport.mobile })
  await send('Page.navigate', { url: `${base}/?${query}` })
  await sleep(600)
  await run('localStorage.clear(); sessionStorage.clear()')
  await send('Page.reload')
  await sleep(900)
  await run(helpers)
  await run(script)
  await sleep(250)
  let clip
  if (fullPage) {
    const height = await run('return document.documentElement.scrollHeight')
    await send('Emulation.setDeviceMetricsOverride', { ...viewport, height })
    await sleep(200)
    clip = { x: 0, y: 0, width: viewport.width, height, scale: 1 }
  }
  const { data } = await send('Page.captureScreenshot', { format: 'png', ...(clip ? { clip, captureBeyondViewport: true } : {}) })
  writeFileSync(new URL(file, out), Buffer.from(data, 'base64'))
  console.log(file)
}

const seed = 'seed=2302&ai-delay=10'
try {
  await send('Page.enable')
  await scene('web-mockup-setup.png', desktop, seed, `await setupGame(2, 1); document.querySelector('.agent-help').click()`)
  await scene('web-mockup-game.png', desktop, seed, `
    await setupGame(2, 1); await startGame(); await playHuman(5);
    document.querySelectorAll('.die-button')[0].click(); document.querySelectorAll('.die-button')[2].click(); await sleep(30);
    [...document.querySelectorAll('.score-option')].sort((a, b) => parseInt(b.textContent) - parseInt(a.textContent))[0].click();`)
  await scene('web-mockup-result.png', desktop, seed, `await setupGame(2, 1); await startGame(); await playHuman();`)
  await scene('web-mockup-monitor.png', desktop, seed, `await menu('모니터링')`)
  await scene('web-mockup-monitor-full.png', desktop, seed, `await menu('모니터링')`, { fullPage: true })
  await scene('web-mockup-replay.png', desktop, seed, `await menu('모니터링'); await tab('AI 선택 보기')`)
  await scene('web-mockup-records.png', desktop, seed, `
    await setupGame(1, 0); await startGame(); await playHuman();
    await setupGame(3, 1); await startGame(); await playHuman();
    await menu('모니터링'); await tab('경기 기록'); await until(() => document.querySelector('#decisions-title'))`, { fullPage: true })
  await scene('web-mockup-mobile-setup.png', phone, seed, `
    await setupGame(2, 1); document.querySelector('.agent-picker-controls button').click()`)
  await scene('web-mockup-mobile-game.png', phone, seed, `
    await setupGame(4, 2); await startGame(); await playHuman(4);
    document.querySelectorAll('.die-button')[2].click(); await sleep(30);
    [...document.querySelectorAll('.score-option')].sort((a, b) => parseInt(b.textContent) - parseInt(a.textContent))[0].click();
    document.querySelector('.scorecard').scrollIntoView({ block: 'start' });`)
  await scene('web-mockup-mobile-result.png', phone, seed, `await setupGame(4, 2); await startGame(); await playHuman(); window.scrollTo(0, 0)`)
  await scene('web-mockup-mobile-monitor.png', phone, seed, `await menu('모니터링')`)
  await scene('web-mockup-mobile-replay.png', phone, seed, `await menu('모니터링'); await tab('AI 선택 보기')`)
} finally {
  socket.close()
  browser.kill()
}
