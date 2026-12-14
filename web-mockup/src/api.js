// Calls to the Kotlin game server. Vite forwards /api to it during development and preview.
export class ApiError extends Error {
  constructor(status, body) {
    super(body?.message ?? '서버에 연결할 수 없습니다.')
    this.status = status
    this.code = body?.code ?? 'NETWORK'
    this.game = body?.game ?? null
  }
}

async function call(path, body) {
  let response
  try {
    response = await fetch(`/api${path}`, body === undefined ? undefined : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
  } catch {
    throw new ApiError(0, null)
  }
  const data = await response.json().catch(() => null)
  if (!response.ok) throw new ApiError(response.status, data)
  return data
}

export const api = {
  agents: () => call('/agents'),
  matches: () => call('/matches'),
  decisionStats: () => call('/decisions/stats'),
  start: (seats, seed) => call('/games', { seats, seed }),
  game: id => call(`/games/${id}`),
  reroll: (game, positions) => call(`/games/${game.id}/reroll`, { version: game.version, positions }),
  record: (game, category) => call(`/games/${game.id}/record`, { version: game.version, category }),
  agentStep: game => call(`/games/${game.id}/agent-step`, { version: game.version }),
}
