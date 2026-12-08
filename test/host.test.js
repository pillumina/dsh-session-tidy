import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, beforeEach, test } from 'node:test'

import { apply } from '../index.js'

// The plugin keeps its state under $DSH_HOME; the tests get their own home so
// a run never touches the developer's real one. Each test starts with an
// empty one, so a mark written by one test cannot colour the next.
const home = mkdtempSync(join(tmpdir(), 'dsh-session-tidy-test-'))
const previousHome = process.env.DSH_HOME
process.env.DSH_HOME = home
beforeEach(() => rmSync(home, { recursive: true, force: true }))
after(() => {
  if (previousHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousHome
  rmSync(home, { recursive: true, force: true })
})

const NOW = Date.now()
const DAY = 86_400_000

/**
 * A stand-in for the Cordis context the Host half uses: the services it
 * injects, the services it looks up, and the event waterfall it asks.
 *
 * Every stub records what the plugin did, so the tests assert on the plugin's
 * own behaviour rather than on the stub.
 */
function makeContext(options = {}) {
  const calls = { registered: [], actions: [], effects: [], waterfalls: [] }
  const archived = new Set(options.archived ?? [])
  const pinned = new Set(options.pinned ?? [])
  const sessions = options.sessions ?? new Map()
  const live = new Set(options.live ?? [])

  const workspace = {
    id: 'ws-1',
    path: '/work/project',
    title: 'Project',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    sessionIds: options.sessionIds ?? [...sessions.keys()],
  }

  const registry = {
    list: () => [workspace],
    get archivedSessionIds() { return [...archived] },
    get pinnedSessionIds() { return [...pinned] },
    archiveSession: async id => {
      calls.actions.push({ verb: 'archive', id })
      if (options.activeSessions?.includes(id)) {
        const error = new Error(`cannot archive session '${id}': the session is active (turn)`)
        error.name = 'WorkspaceActiveSessionError'
        throw error
      }
      if (!sessions.has(id)) {
        const error = new Error(`cannot archive session '${id}': unknown`)
        error.name = 'WorkspaceUnknownSessionError'
        throw error
      }
      archived.add(id)
      pinned.delete(id)
    },
    unarchiveSession: async id => {
      calls.actions.push({ verb: 'unarchive', id })
      archived.delete(id)
    },
    pinSession: async id => {
      calls.actions.push({ verb: 'pin', id })
      if (archived.has(id)) {
        const error = new Error(`cannot pin session '${id}': the session is archived`)
        error.name = 'WorkspaceArchivedSessionPinError'
        throw error
      }
      pinned.add(id)
    },
    unpinSession: async id => {
      calls.actions.push({ verb: 'unpin', id })
      pinned.delete(id)
    },
  }

  const ctx = {
    logger: { warn: () => {} },
    workspaceRegistry: registry,
    sessionQuery: {
      listSessions: async () => [...sessions.values()].map(header => ({ header, live: live.has(header.id), persisted: true })),
      inspectSession: async (id, read) => {
        const header = sessions.get(id)
        if (header === undefined) throw new Error('no such session')
        const events = options.events?.[id] ?? []
        return read({ snapshotEvents: () => events })
      },
    },
    get(name) {
      if (name === 'sessionController') {
        return {
          list: async () => ({
            items: [...sessions.values()].map(header => ({
              sessionId: header.id,
              updatedAt: header.updatedAt ?? header.createdAt,
              running: options.runningSessions?.includes(header.id) ?? false,
              blank: false,
              agentAvailable: live.has(header.id),
              projections: { values: { title: options.titles?.[header.id] ?? null } },
            })),
          }),
        }
      }
      if (name === 'agents') return { get: id => (options.runningSessions?.includes(id) ? { status: 'running' } : undefined) }
      if (name === 'sessions') return { get: id => (live.has(id) ? { id } : undefined) }
      if (name === 'sessionPersistence') {
        return {
          identity: Symbol('persistence'),
          stat: async id => (sessions.has(id) ? { revision: 'rev-1' } : undefined),
        }
      }
      return undefined
    },
    async waterfall(name, request, next) {
      calls.waterfalls.push({ name, request })
      if (name === 'workspace/session-activity') {
        const active = options.activeSessions?.includes(request.sessionId) ?? false
        return active ? [{ kind: 'turn' }] : next()
      }
      return next()
    },
    effect(execute) {
      const disposer = execute()
      calls.effects.push(disposer)
      return disposer
    },
    inject(deps, callback) {
      const scope = deps.includes('connection') ? { connection: connection } : ctx
      const disposer = callback(scope)
      return { dispose: () => { if (typeof disposer === 'function') disposer() } }
    },
  }

  const connection = {
    fetch: {
      register(route) {
        calls.registered.push(route)
        return () => {}
      },
    },
  }

  const route = (path, method = 'GET') => calls.registered.find(entry => entry.path === path && entry.methods.includes(method))

  return { ctx, calls, route, archived, pinned }
}

function makeRequest(path, { method = 'GET', body } = {}) {
  const url = new URL(`http://127.0.0.1:49334${path}`)
  return new Request(url, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

/** One cold session with a completed last turn, and one with an unanswered message. */
function seedSessions(overrides = {}) {
  const cold = { id: 'cold-1', createdAt: NOW - 30 * DAY, cwd: '/work/project', updatedAt: NOW - 30 * DAY }
  const unanswered = { id: 'ask-1', createdAt: NOW - 30 * DAY, cwd: '/work/project', updatedAt: NOW - 30 * DAY }
  const fresh = { id: 'fresh-1', createdAt: NOW - DAY, cwd: '/work/project', updatedAt: NOW - DAY }
  const map = new Map([cold, unanswered, fresh].map(header => [header.id, header]))
  return {
    sessions: map,
    sessionIds: [...map.keys()],
    events: {
      'cold-1': [
        { type: 'user/message', seq: 1 },
        { type: 'turn/end', seq: 2, data: { reason: { kind: 'completed' } } },
      ],
      'ask-1': [
        { type: 'turn/end', seq: 1, data: { reason: { kind: 'completed' } } },
        { type: 'user/message', seq: 2 },
      ],
      'fresh-1': [{ type: 'user/message', seq: 1 }],
    },
    ...overrides,
  }
}

async function readSnapshot(harness) {
  const response = await harness.route('/api/session-tidy/snapshot').fetch(makeRequest('/api/session-tidy/snapshot'))
  return { response, body: await response.json() }
}

test('the plugin registers its routes on Connection', () => {
  const harness = makeContext()
  apply(harness.ctx, {})
  const paths = harness.calls.registered.map(entry => entry.path).sort()
  assert.deepEqual(paths, [
    '/api/session-tidy/act',
    '/api/session-tidy/config',
    '/api/session-tidy/log',
    '/api/session-tidy/mark',
    '/api/session-tidy/snapshot',
    '/api/session-tidy/verdict',
  ])
})

test('the verdict route answers about one session from the computed model', async () => {
  const seed = seedSessions()
  const harness = makeContext(seed)
  apply(harness.ctx, {})
  const response = await harness.route('/api/session-tidy/verdict').fetch(
    makeRequest('/api/session-tidy/verdict?sessionId=cold-1'),
  )
  const body = await response.json()
  assert.equal(response.status, 200)
  assert.equal(body.ok, true)
  assert.equal(body.verdict.section, 'suggested')
  assert.equal(body.verdict.reason, 'idle')
})

test('the verdict route refuses an invalid session id', async () => {
  const harness = makeContext(seedSessions())
  apply(harness.ctx, {})
  const response = await harness.route('/api/session-tidy/verdict').fetch(
    makeRequest('/api/session-tidy/verdict?sessionId=../etc'),
  )
  assert.equal(response.status, 400)
})

test('the verdict route answers null for a session it does not know', async () => {
  const harness = makeContext(seedSessions())
  apply(harness.ctx, {})
  const response = await harness.route('/api/session-tidy/verdict').fetch(
    makeRequest('/api/session-tidy/verdict?sessionId=not-a-session'),
  )
  const body = await response.json()
  assert.equal(body.ok, true)
  assert.equal(body.verdict, null)
})

test('the snapshot sorts sessions into the four sections with a reason', async () => {
  const seed = seedSessions()
  const harness = makeContext({ ...seed, titles: { 'cold-1': 'Cold one' } })
  apply(harness.ctx, {})
  const { response, body } = await readSnapshot(harness)

  assert.equal(response.status, 200)
  assert.equal(body.ok, true)
  const rows = new Map(body.snapshot.sessions.map(row => [row.id, row]))
  assert.equal(rows.get('cold-1').section, 'suggested')
  assert.equal(rows.get('cold-1').reason, 'idle')
  assert.equal(rows.get('cold-1').title, 'Cold one')
  assert.equal(rows.get('ask-1').section, 'hold')
  assert.deepEqual(rows.get('ask-1').blockers, [{ code: 'unanswered' }])
  assert.equal(rows.get('fresh-1').section, 'active')
  assert.deepEqual(body.snapshot.counts, { active: 1, suggested: 1, hold: 1, archived: 0 })
})
test('the snapshot never offers the session the panel is open in', async () => {
  const seed = seedSessions()
  const harness = makeContext(seed)
  apply(harness.ctx, {})
  const { body } = await readSnapshot(harness)
  const current = body.snapshot.sessions.find(row => row.id === 'cold-1')
  assert.equal(current.current, false)
})

test('the snapshot keeps a running session out of the cold list', async () => {
  const seed = seedSessions()
  const harness = makeContext({ ...seed, runningSessions: ['cold-1'] })
  apply(harness.ctx, {})
  const { body } = await readSnapshot(harness)
  const row = body.snapshot.sessions.find(entry => entry.id === 'cold-1')
  assert.equal(row.section, 'active')
  assert.equal(row.running, true)
})

test('the snapshot holds back a session with activity', async () => {
  const seed = seedSessions()
  const harness = makeContext({ ...seed, activeSessions: ['cold-1'] })
  apply(harness.ctx, {})
  const { body } = await readSnapshot(harness)
  const row = body.snapshot.sessions.find(entry => entry.id === 'cold-1')
  assert.equal(row.section, 'hold')
  assert.deepEqual(row.blockers, [{ code: 'activity', kinds: ['turn'] }])
})

test('the snapshot never sends a working directory to the browser', async () => {
  const seed = seedSessions()
  const harness = makeContext(seed)
  apply(harness.ctx, {})
  const { body } = await readSnapshot(harness)
  assert.equal(JSON.stringify(body).includes('/work/project'), false)
})

test('archiving a session goes through the registry and is logged', async () => {
  const seed = seedSessions()
  const harness = makeContext(seed)
  apply(harness.ctx, {})
  const response = await harness.route('/api/session-tidy/act', 'POST').fetch(
    makeRequest('/api/session-tidy/act', { method: 'POST', body: { action: 'archive', sessionIds: ['cold-1'] } }),
  )
  const body = await response.json()
  assert.equal(response.status, 200)
  assert.deepEqual(body.results, [{ sessionId: 'cold-1', ok: true, changed: true }])
  assert.deepEqual(harness.calls.actions, [{ verb: 'archive', id: 'cold-1' }])
  assert.equal(harness.archived.has('cold-1'), true)
})

test('archiving refuses an active session and reports the reason', async () => {
  const seed = seedSessions()
  const harness = makeContext({ ...seed, activeSessions: ['cold-1'] })
  apply(harness.ctx, {})
  const response = await harness.route('/api/session-tidy/act', 'POST').fetch(
    makeRequest('/api/session-tidy/act', { method: 'POST', body: { action: 'archive', sessionIds: ['cold-1'] } }),
  )
  const body = await response.json()
  assert.equal(body.results[0].ok, false)
  assert.equal(body.results[0].code, 'active')
  assert.equal(harness.archived.has('cold-1'), false)
})

test('the act route refuses an unknown action and a bad session id', async () => {
  const seed = seedSessions()
  const harness = makeContext(seed)
  apply(harness.ctx, {})
  const bad = await harness.route('/api/session-tidy/act', 'POST').fetch(
    makeRequest('/api/session-tidy/act', { method: 'POST', body: { action: 'delete', sessionIds: ['cold-1'] } }),
  )
  assert.equal(bad.status, 400)
  const traversal = await harness.route('/api/session-tidy/act', 'POST').fetch(
    makeRequest('/api/session-tidy/act', { method: 'POST', body: { action: 'archive', sessionIds: ['../etc'] } }),
  )
  assert.equal(traversal.status, 400)
})

test('marking a session done is written to the plugin state', async () => {
  const seed = seedSessions()
  const harness = makeContext(seed)
  apply(harness.ctx, {})
  const response = await harness.route('/api/session-tidy/mark', 'POST').fetch(
    makeRequest('/api/session-tidy/mark', { method: 'POST', body: { sessionId: 'cold-1', done: true } }),
  )
  const body = await response.json()
  assert.equal(body.ok, true)
  assert.equal(body.markedDone, true)
})

test('the config route refuses a threshold outside the range', async () => {
  const seed = seedSessions()
  const harness = makeContext(seed)
  apply(harness.ctx, {})
  const bad = await harness.route('/api/session-tidy/config', 'POST').fetch(
    makeRequest('/api/session-tidy/config', { method: 'POST', body: { thresholdDays: 0 } }),
  )
  assert.equal(bad.status, 400)
  const good = await harness.route('/api/session-tidy/config', 'POST').fetch(
    makeRequest('/api/session-tidy/config', { method: 'POST', body: { thresholdDays: 30 } }),
  )
  assert.equal(good.status, 200)
})

test('a failing log read holds the session back instead of failing the snapshot', async () => {
  const seed = seedSessions()
  const harness = makeContext({
    ...seed,
    events: {},
  })
  harness.ctx.sessionQuery.inspectSession = async () => { throw new Error('log unreadable') }
  apply(harness.ctx, {})
  const { response, body } = await readSnapshot(harness)
  assert.equal(response.status, 200)
  const row = body.snapshot.sessions.find(entry => entry.id === 'cold-1')
  assert.equal(row.section, 'hold')
  assert.deepEqual(row.blockers, [{ code: 'unverified' }])
})
