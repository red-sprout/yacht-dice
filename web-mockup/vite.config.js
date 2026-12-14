import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { defineConfig } from 'vite'

const scoresPath = fileURLToPath(new URL('../docs/analysis/yacht-dp/scores.csv.gz', import.meta.url))
const groups = ['mean-dp', '250-dp', '280-dp', 'expected', 'last-reroll-v1', 'last-reroll-4h',
  'imitation-20000', 'imitation-40000', 'imitation-80000']

// Reads the per-seed scores as published and exposes score counts and paired
// comparisons. The CSV itself is not changed or copied.
function scoreSummary() {
  const [header, ...rows] = gunzipSync(readFileSync(scoresPath)).toString('utf8').trim().split('\n')
  const columns = header.split(',')
  const table = rows.map(row => row.split(',').map(Number))
  const column = name => table.map(row => row[columns.indexOf(name)])
  const counts = {}
  for (const group of groups) {
    const names = columns.filter(name => name === group || name.startsWith(`${group}-`) && /-\d{3}$/.test(name))
    const histogram = Array(351).fill(0)
    for (const name of names) for (const score of column(name)) histogram[score] += 1
    counts[group] = { size: names.length * table.length, columns: names, histogram }
  }
  const mean = column('mean-dp')
  const paired = Object.fromEntries(['250-dp', '280-dp'].map(name => {
    const other = column(name)
    const result = { higher: 0, equal: 0, lower: 0 }
    other.forEach((score, i) => { result[score > mean[i] ? 'higher' : score === mean[i] ? 'equal' : 'lower'] += 1 })
    return [name, result]
  }))
  const seeds = column('seed')
  return { counts, paired, firstSeed: seeds[0], lastSeed: seeds.at(-1), games: table.length }
}

function yachtScores() {
  const id = 'virtual:yacht-scores'
  return {
    name: 'yacht-scores',
    resolveId: source => source === id ? `\0${id}` : null,
    load(source) {
      if (source !== `\0${id}`) return null
      this.addWatchFile(scoresPath)
      return `export default ${JSON.stringify(scoreSummary())}`
    },
  }
}

// The Kotlin server (server/) answers /api. Set YACHT_API to use another address.
const api = { '/api': { target: process.env.YACHT_API ?? 'http://127.0.0.1:8080', changeOrigin: false } }

export default defineConfig({ plugins: [yachtScores()], server: { proxy: api }, preview: { proxy: api } })
