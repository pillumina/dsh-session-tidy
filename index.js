/**
 * dsh-session-tidy — Host half.
 *
 * The panel's whole model is computed here: one snapshot lists every
 * workspace session with its activity, coldness, blockers, and suggestion, and
 * every write the panel offers goes through this file so each one lands in a
 * local audit log. The Client half only renders the snapshot and posts
 * actions.
 *
 * The routes live on Connection's exact Fetch registry, so they inherit its
 * Host/Origin fence and browser authentication and work on Web and Desktop.
 */

import { appendFile, mkdir, open, readFile, readdir, rename, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

import {
  DAY_MS,
  MAX_THRESHOLD_DAYS,
  MIN_THRESHOLD_DAYS,
  assembleRows,
  classifyCold,
  isSessionId,
  isTraceDone,
  normalizeCap,
  normalizeState,
  normalizeThreshold,
  parseLogLines,
  parseTrace,
  readLogFacts,
} from './lib/core.js'

const PLUGIN_ID = 'dsh-session-tidy'
// Literal paths: the Client half calls the same strings, and `npm run check`
// compares the two files to keep them in step.
const SNAPSHOT_PATH = '/api/session-tidy/snapshot'
const VERDICT_PATH = '/api/session-tidy/verdict'
const ACT_PATH = '/api/session-tidy/act'
const MARK_PATH = '/api/session-tidy/mark'
const CONFIG_PATH = '/api/session-tidy/config'
const LOG_PATH = '/api/session-tidy/log'

const ACTIONS = new Set(['archive', 'unarchive', 'pin', 'unpin'])
const NO_STORE = { 'cache-control': 'no-store' }

const MAX_BODY_BYTES = 64 * 1024
const MAX_SESSION_IDS = 500
const LOG_TAIL = 20
const MAX_LOG_LIMIT = 500
const LOG_TAIL_BYTES = 1024 * 1024
const MAX_TRACE_BYTES = 2 * 1024 * 1024
const INSPECT_CONCURRENCY = 6
const FACTS_CACHE_LIMIT = 5000
const DEFAULT_MAX_DEEP_CHECKS = 120
const MAX_DEEP_CHECKS = 5000
const DEFAULT_MAX_TRACE_FILES = 2000
const MAX_TRACE_FILES = 20000
/** How long a computed model stays good for the hover card's single-session question. */
const VERDICT_CACHE_MS = 60_000

export const name = PLUGIN_ID
export const inject = ['workspaceRegistry', 'sessionQuery']

/** An HTTP-shaped failure: the route answers with this status and code. */
class HttpError extends Error {
  constructor(status, code, message) {
    super(message)
    this.name = 'HttpError'
    this.status = status
    this.code = code
  }
}

/**
 * Mount the panel's routes once Connection is available.
 * @param ctx - plugin context; `workspaceRegistry` and `sessionQuery` are required.
 * @param config - the patch row's config: `thresholdDays`, `maxDeepChecks`, `maxTraceFiles`.
 */
export function apply(ctx, config) {
  const settings = {
    thresholdDays: normalizeThreshold(config?.thresholdDays),
    maxDeepChecks: normalizeCap(config?.maxDeepChecks, DEFAULT_MAX_DEEP_CHECKS, MAX_DEEP_CHECKS),
    maxTraceFiles: normalizeCap(config?.maxTraceFiles, DEFAULT_MAX_TRACE_FILES, MAX_TRACE_FILES),
  }
  const store = createStore(ctx)
  const factsCache = new Map()
  // The computed model, shared by the panel and the hover card.
  const cache = { at: 0, rows: new Map(), snapshot: null }

  ctx.effect(() => {
    const fiber = ctx.inject(['connection'], (scope) => {
      const register = (path, method, handler) => scope.connection.fetch.register({
        path,
        methods: [method],
        requestBody: 'buffered',
        fetch: request => respond(request, () => handler(request)),
      })
      const disposers = [
        register(SNAPSHOT_PATH, 'GET', request => buildSnapshot(ctx, settings, store, factsCache, request, cache)),
        register(VERDICT_PATH, 'GET', request => handleVerdict(ctx, settings, store, factsCache, request, cache)),
        register(ACT_PATH, 'POST', request => handleAct(ctx, store, request)),
        register(MARK_PATH, 'POST', request => handleMark(store, request)),
        register(CONFIG_PATH, 'POST', request => handleConfig(store, request)),
        register(LOG_PATH, 'GET', request => handleLog(store, request)),
      ]
      return () => {
        for (const dispose of disposers) void dispose()
      }
    })
    return () => disposeFiber(fiber)
  }, `${PLUGIN_ID}: routes`)
}

// ── Snapshot ────────────────────────────────────────────────────────────────

/**
 * Compute the panel's whole model.
 *
 * Titles, last-prompt time, and running state come from the session
 * controller's cached list; only cold candidates pay for a log read, and that
 * read is cached against the stored log's revision. Sessions that are running,
 * pinned, or still have activity are never suggested.
 *
 * The result is kept in memory, so the hover card can answer about one
 * session without recomputing the model and without ever disagreeing with
 * the panel.
 * @returns the response body: `{ ok: true, snapshot }`.
 */
async function buildSnapshot(ctx, settings, store, factsCache, request, cache) {
  const signal = request.signal
  // The session the panel is open in is never suggested: archiving what the
  // user is reading is never what they meant.
  const requested = new URL(request.url).searchParams.get('current')
  const current = isSessionId(requested) ? requested : null
  const state = await store.load()
  const thresholdDays = state.thresholdDays ?? settings.thresholdDays
  const now = Date.now()
  const registry = ctx.workspaceRegistry
  const workspaces = registry.list()
  const archived = new Set(registry.archivedSessionIds)
  const pinned = new Set(registry.pinnedSessionIds)

  const records = await ctx.sessionQuery.listSessions(signal)
  const controller = ctx.get('sessionController')
  const summaries = new Map()
  if (typeof controller?.list === 'function') {
    const { items } = await controller.list({}, signal)
    for (const item of items) summaries.set(item.sessionId, item)
  }
  const agents = ctx.get('agents')
  const sessions = ctx.get('sessions')
  const persistence = ctx.get('sessionPersistence')

  const { rows, cold } = assembleRows({
    records,
    summaries,
    workspaces,
    archived,
    pinned,
    marks: state.marks,
    isRunning: id => agents?.get(id)?.status === 'running',
    now,
    thresholdDays,
    current,
  })
  await attachDomainSignals(ctx, rows, settings.maxTraceFiles, signal)

  // Oldest first, so a bounded deep-check budget covers the sessions most
  // likely to be archivable.
  cold.sort((left, right) => left.updatedAt - right.updatedAt)
  let budget = settings.maxDeepChecks
  await mapLimit(cold, INSPECT_CONCURRENCY, async (row) => {
    const verdict = await judgeSession(ctx, sessions, persistence, factsCache, row, signal, budget)
    budget -= verdict.cost
    row.section = verdict.section
    row.reason = verdict.reason
    row.blockers = verdict.blockers
  })

  rows.sort((left, right) => right.updatedAt - left.updatedAt)
  const counts = { active: 0, suggested: 0, hold: 0, archived: 0 }
  for (const row of rows) counts[row.section] += 1
  signal.throwIfAborted()

  const snapshot = {
    generatedAt: now,
    thresholdDays,
    thresholdSource: state.thresholdDays === null ? 'config' : 'panel',
    workspaces: workspaces.map(workspace => ({ id: workspace.id, title: workspace.title })),
    sessions: rows.map(({ cwd, ...row }) => row),
    counts,
    log: await store.readLog(LOG_TAIL),
    logPath: logPath(),
  }
  cache.snapshot = snapshot
  cache.rows = new Map(rows.map(row => [row.id, row]))
  cache.at = Date.now()
  return { ok: true, snapshot }
}

/**
 * Answer what the panel would say about one session.
 *
 * The model is computed once and kept, so the hover card and the panel always
 * agree. A cache older than a minute is recomputed.
 */
async function handleVerdict(ctx, settings, store, factsCache, request, cache) {
  const sessionId = new URL(request.url).searchParams.get('sessionId')
  if (!isSessionId(sessionId)) throw new HttpError(400, 'bad-request', 'sessionId is invalid')
  const stale = cache.at === 0 || Date.now() - cache.at > VERDICT_CACHE_MS
  if (stale) await buildSnapshot(ctx, settings, store, factsCache, request, cache)
  const row = cache.rows.get(sessionId)
  if (row === undefined) return { ok: true, verdict: null }
  return {
    ok: true,
    verdict: {
      section: row.section,
      reason: row.reason,
      blockers: row.blockers,
      thresholdDays: cache.snapshot.thresholdDays,
    },
  }
}

/**
 * Read `traces/*.yaml` once per working directory and attach the diagnosis
 * state to the sessions it links to. A workspace without a `traces` directory
 * costs one failed directory read and nothing else.
 */
async function attachDomainSignals(ctx, rows, maxTraceFiles, signal) {
  const directories = [...new Set(rows.map(row => row.cwd).filter(cwd => cwd !== null))]
  const scans = new Map()
  await mapLimit(directories, 4, async (cwd) => {
    scans.set(cwd, await scanTraces(ctx, cwd, maxTraceFiles, signal))
  })
  for (const row of rows) {
    if (row.cwd === null) continue
    const trace = scans.get(row.cwd)?.get(row.id)
    if (trace === undefined) continue
    row.domain = { name: 'ascend-sleuth', status: trace.status, outcome: trace.outcome, done: trace.done, file: trace.file }
  }
}

/** Map every linked Harness session in one working directory's traces to its diagnosis state. */
async function scanTraces(ctx, cwd, maxTraceFiles, signal) {
  const directory = join(cwd, 'traces')
  const found = new Map()
  let entries
  try {
    entries = await readdir(directory, { withFileTypes: true, signal })
  } catch (error) {
    if (error?.name !== 'AbortError' && error?.code !== 'ENOENT' && error?.code !== 'ENOTDIR') {
      ctx.logger?.warn?.(`[${PLUGIN_ID}] cannot list ${directory}`, error)
    }
    return found
  }
  // Sorted, so a directory larger than the cap always yields the same subset.
  const files = entries
    .filter(entry => entry.isFile() && /\.ya?ml$/i.test(entry.name))
    .map(entry => entry.name)
    .sort()
    .slice(0, maxTraceFiles)
  const parsed = await mapLimit(files, 8, async (name) => {
    const file = join(directory, name)
    try {
      const info = await stat(file, { signal })
      if (info.size > MAX_TRACE_BYTES) return undefined
      const trace = parseTrace(await readFile(file, 'utf8', { signal }))
      return trace.harnessSession === undefined ? undefined : { ...trace, file: name }
    } catch (error) {
      if (error?.name !== 'AbortError') ctx.logger?.warn?.(`[${PLUGIN_ID}] cannot read ${file}`, error)
      return undefined
    }
  })
  // Merged in name order, so the answer does not depend on which read finished
  // first. Two traces can link to one session (a diagnosis resumed in it): a
  // closed one wins, and between equals the first file wins.
  for (const trace of parsed) {
    if (trace === undefined) continue
    const done = isTraceDone(trace)
    const existing = found.get(trace.harnessSession)
    if (existing !== undefined && (existing.done || !done)) continue
    found.set(trace.harnessSession, {
      status: trace.status ?? null,
      outcome: trace.outcome ?? null,
      done,
      file: trace.file,
    })
  }
  return found
}

/**
 * Decide where one session belongs.
 *
 * The same rules the panel shows, so the hover card and the panel never
 * disagree about a session.
 * @param ctx - plugin context.
 * @param sessions - the live session store.
 * @param persistence - the durable session store, when mounted.
 * @param factsCache - the log-fact cache, shared across calls.
 * @param row - the session row to judge.
 * @param signal - cancellation for the reads.
 * @param budget - how many log reads this call may still pay for.
 * @returns the verdict and how much budget it used.
 */
async function judgeSession(ctx, sessions, persistence, factsCache, row, signal, budget) {
  let kinds = []
  try {
    const activity = await ctx.waterfall('workspace/session-activity', { sessionId: row.id }, () => Promise.resolve([]))
    kinds = [...new Set(activity.map(entry => entry.kind))]
  } catch (error) {
    // An activity provider that fails is not evidence of inactivity.
    kinds = ['unknown']
    ctx.logger?.warn?.(`[${PLUGIN_ID}] activity check failed for ${row.id}`, error)
  }
  let facts = null
  let cost = 0
  // Only the user's own mark skips the log. A closed diagnosis trace is a
  // reason to suggest, not proof that nothing was asked in that session
  // afterwards.
  if (!row.markedDone && row.activityKnown) {
    const key = await revisionOf(sessions, persistence, row.id, signal)
    const cached = key === undefined ? undefined : factsCache.get(row.id)
    // A cached read costs no budget, so each refresh works through the
    // sessions the previous one could not reach.
    if (key !== undefined && cached !== undefined && cached.identity === key.identity && cached.revision === key.revision) {
      facts = cached.facts
    } else if (budget > 0) {
      cost = 1
      facts = await loadFacts(ctx, factsCache, row.id, key, signal)
    }
  }
  const verdict = classifyCold({
    markedDone: row.markedDone,
    domain: row.domain,
    activityKinds: kinds,
    activityKnown: row.activityKnown,
    facts,
  })
  return { ...verdict, cost }
}

/**
 * The cache key for one session's folded facts, or undefined when there is
 * none: no persistence service, or a live session whose log changes without a
 * new revision.
 */
async function revisionOf(sessions, persistence, sessionId, signal) {
  if (persistence === undefined || sessions?.get(sessionId) !== undefined) return undefined
  try {
    const revision = (await persistence.stat(sessionId, { signal }))?.revision
    // A revision is only comparable within the persistence instance that issued it.
    return revision === undefined ? undefined : { identity: persistence.identity, revision }
  } catch {
    return undefined
  }
}

/**
 * Fold one session's title and last turn boundary, remembering the answer for
 * the given cache key.
 * @returns the facts, or null when the log could not be read.
 */
async function loadFacts(ctx, cache, sessionId, key, signal) {
  try {
    const facts = await ctx.sessionQuery.inspectSession(sessionId, session => readLogFacts(session.snapshotEvents()), signal)
    if (key !== undefined) {
      if (cache.size >= FACTS_CACHE_LIMIT) cache.delete(cache.keys().next().value)
      cache.set(sessionId, { identity: key.identity, revision: key.revision, facts })
    }
    return facts
  } catch (error) {
    ctx.logger?.warn?.(`[${PLUGIN_ID}] cannot read the log of ${sessionId}`, error)
    return null
  }
}

// ── Actions ─────────────────────────────────────────────────────────────────

/**
 * Apply one batch action to the named sessions and record every attempt.
 *
 * A registry call on a session that is already in the requested state resolves
 * without writing, so each result also says whether anything changed.
 * @returns the response body: `{ ok: true, action, results }`, one result per id.
 */
async function handleAct(ctx, store, request) {
  const body = await readJson(request)
  const action = body.action
  if (!ACTIONS.has(action)) throw new HttpError(400, 'bad-action', 'action must be archive, unarchive, pin, or unpin')
  const sessionIds = parseSessionIds(body.sessionIds)
  const registry = ctx.workspaceRegistry
  const membership = action === 'archive' || action === 'unarchive' ? 'archivedSessionIds' : 'pinnedSessionIds'
  const results = []
  for (const sessionId of sessionIds) {
    const before = registry[membership].includes(sessionId)
    try {
      // Archiving deliberately omits `stopActivity`: a session that is still
      // active is refused, never stopped on the user's behalf.
      if (action === 'archive') await registry.archiveSession(sessionId)
      else if (action === 'unarchive') await registry.unarchiveSession(sessionId)
      else if (action === 'pin') await registry.pinSession(sessionId)
      else await registry.unpinSession(sessionId)
      results.push({ sessionId, ok: true, changed: before !== registry[membership].includes(sessionId) })
    } catch (error) {
      results.push({ sessionId, ok: false, code: actionErrorCode(error), message: messageOf(error) })
    }
  }
  const at = Date.now()
  await store.appendLog(results.map(result => ({
    at,
    kind: action,
    sessionId: result.sessionId,
    ok: result.ok,
    ...(result.ok ? { changed: result.changed } : { code: result.code }),
  })))
  return { ok: true, action, results }
}

/** Mark one session as done (or clear the mark) so it is suggested without waiting out the idle window. */
async function handleMark(store, request) {
  const body = await readJson(request)
  const sessionId = body.sessionId
  if (!isSessionId(sessionId)) throw new HttpError(400, 'bad-request', 'sessionId is invalid')
  const done = body.done === true
  const state = await store.update(current => {
    const marks = { ...current.marks }
    if (done) marks[sessionId] = Date.now()
    else delete marks[sessionId]
    return { ...current, marks }
  })
  await store.appendLog([{ at: Date.now(), kind: done ? 'mark-done' : 'unmark', sessionId, ok: true }])
  return { ok: true, sessionId, markedDone: state.marks[sessionId] !== undefined }
}

/** Persist the idle window the user typed into the panel. */
async function handleConfig(store, request) {
  const body = await readJson(request)
  const thresholdDays = body.thresholdDays
  if (!Number.isInteger(thresholdDays) || thresholdDays < MIN_THRESHOLD_DAYS || thresholdDays > MAX_THRESHOLD_DAYS) {
    throw new HttpError(400, 'bad-threshold', `thresholdDays must be an integer between ${MIN_THRESHOLD_DAYS} and ${MAX_THRESHOLD_DAYS}`)
  }
  await store.update(current => ({ ...current, thresholdDays }))
  await store.appendLog([{ at: Date.now(), kind: 'set-threshold', sessionId: null, ok: true, value: thresholdDays }])
  return { ok: true, thresholdDays }
}

/** Read the audit log, newest entries last. */
async function handleLog(store, request) {
  const requested = Number(new URL(request.url).searchParams.get('limit'))
  const limit = normalizeCap(Number.isFinite(requested) ? Math.trunc(requested) : LOG_TAIL, LOG_TAIL, MAX_LOG_LIMIT)
  return { ok: true, entries: await store.readLog(limit), path: logPath() }
}

// ── State and audit log ─────────────────────────────────────────────────────

function dataDirectory() {
  const configured = process.env.DSH_HOME
  const home = typeof configured === 'string' && configured.trim() !== '' ? configured.trim() : join(homedir(), '.dsh')
  return join(resolve(home), 'plugins', PLUGIN_ID)
}

function statePath() {
  return join(dataDirectory(), 'state.json')
}

function logPath() {
  return join(dataDirectory(), 'actions.jsonl')
}

/**
 * The plugin's own files: the threshold override and "done" marks in
 * `state.json`, and one JSON line per attempted write in `actions.jsonl`.
 * Writes are serialized through one queue.
 */
function createStore(ctx) {
  let state = null
  let queue = Promise.resolve()

  async function readStateFile() {
    try {
      return normalizeState(JSON.parse(await readFile(statePath(), 'utf8')))
    } catch (error) {
      if (error?.code !== 'ENOENT') ctx.logger?.warn?.(`[${PLUGIN_ID}] state file unreadable; starting fresh`, error)
      return null
    }
  }

  async function load() {
    if (state === null) state = (await readStateFile()) ?? normalizeState(null)
    return state
  }

  function update(change) {
    const run = queue.then(async () => {
      // Re-read first: another process sharing this DSH home may have written
      // its own marks or threshold since this one last looked.
      const current = (await readStateFile()) ?? await load()
      const next = change(current)
      await mkdir(dataDirectory(), { recursive: true })
      const temporary = `${statePath()}.tmp`
      await writeFile(temporary, `${JSON.stringify(next, null, 2)}\n`, 'utf8')
      await rename(temporary, statePath())
      state = next
      return next
    })
    queue = run.then(() => undefined, () => undefined)
    return run
  }

  async function appendLog(entries) {
    if (entries.length === 0) return
    try {
      await mkdir(dataDirectory(), { recursive: true })
      await appendFile(logPath(), `${entries.map(entry => JSON.stringify(entry)).join('\n')}\n`, 'utf8')
    } catch (error) {
      // A failed audit write must not undo the action it was recording.
      ctx.logger?.warn?.(`[${PLUGIN_ID}] cannot append to the audit log`, error)
    }
  }

  async function readLog(limit) {
    const file = logPath()
    let handle
    try {
      const info = await stat(file)
      // One byte of overlap, so a window that begins exactly on a line
      // boundary still keeps that whole first line.
      const start = Math.max(0, info.size - LOG_TAIL_BYTES - 1)
      handle = await open(file, 'r')
      const buffer = Buffer.alloc(info.size - start)
      await handle.read(buffer, 0, buffer.length, start)
      const text = buffer.toString('utf8')
      const lines = text.split('\n')
      if (start > 0 && !text.startsWith('\n')) lines.shift()
      return parseLogLines(lines.join('\n'), limit)
    } catch (error) {
      if (error?.code !== 'ENOENT') ctx.logger?.warn?.(`[${PLUGIN_ID}] cannot read the audit log`, error)
      return []
    } finally {
      await handle?.close()
    }
  }

  return { load, update, appendLog, readLog }
}

// ── Plumbing ────────────────────────────────────────────────────────────────

/** Answer one route: a JSON body on success, a coded JSON error otherwise. */
async function respond(request, work) {
  try {
    return Response.json(await work(), { headers: NO_STORE })
  } catch (error) {
    if (error instanceof HttpError) {
      return Response.json({ ok: false, error: { code: error.code, message: error.message } }, { status: error.status, headers: NO_STORE })
    }
    if (request.signal.aborted) return new Response(null, { status: 499 })
    return Response.json({ ok: false, error: { code: 'internal', message: messageOf(error) } }, { status: 500, headers: NO_STORE })
  }
}

/** Read a small JSON object body, refusing anything larger than the cap. */
async function readJson(request) {
  const declared = Number(request.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) throw new HttpError(413, 'too-large', 'request body is too large')
  const text = await request.text()
  if (Buffer.byteLength(text, 'utf8') > MAX_BODY_BYTES) throw new HttpError(413, 'too-large', 'request body is too large')
  if (text.trim() === '') return {}
  let value
  try {
    value = JSON.parse(text)
  } catch {
    throw new HttpError(400, 'bad-request', 'request body is not JSON')
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new HttpError(400, 'bad-request', 'request body must be a JSON object')
  }
  return value
}

function parseSessionIds(value) {
  if (!Array.isArray(value) || value.length === 0) throw new HttpError(400, 'bad-request', 'sessionIds must be a non-empty array')
  if (value.length > MAX_SESSION_IDS) throw new HttpError(400, 'too-many', `at most ${MAX_SESSION_IDS} sessions per request`)
  const ids = [...new Set(value)]
  if (!ids.every(isSessionId)) throw new HttpError(400, 'bad-request', 'sessionIds contains an invalid session id')
  return ids
}

/** Map a registry refusal to a stable code the panel can explain. */
function actionErrorCode(error) {
  switch (error?.name) {
    case 'WorkspaceActiveSessionError': return 'active'
    case 'WorkspaceArchivedSessionPinError': return 'archived'
    case 'WorkspaceUnknownSessionError': return 'unknown'
    default: return 'failed'
  }
}

function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

/** Run `worker` over `items` with at most `limit` in flight, preserving order in the result. */
async function mapLimit(items, limit, worker) {
  const results = new Array(items.length)
  let cursor = 0
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor
      cursor += 1
      results[index] = await worker(items[index], index)
    }
  })
  await Promise.all(runners)
  return results
}

/** `ctx.inject` returns a fiber; older shapes return a disposer function. */
function disposeFiber(fiber) {
  if (typeof fiber === 'function') fiber()
  else if (fiber !== null && typeof fiber === 'object' && typeof fiber.dispose === 'function') fiber.dispose()
}
