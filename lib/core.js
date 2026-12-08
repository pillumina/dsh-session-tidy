/**
 * Pure helpers shared by the Host half and its tests.
 *
 * Nothing here touches the filesystem, the network, or the Harness: every
 * function takes plain values and returns plain values, so the rules that
 * decide "can this session be put away" can be unit-tested without a runtime.
 */

export const DAY_MS = 86_400_000
export const DEFAULT_THRESHOLD_DAYS = 7
export const MIN_THRESHOLD_DAYS = 1
export const MAX_THRESHOLD_DAYS = 3650

/** Diagnosis-trace statuses that mean the trace is closed (see ascend-sleuth `trace-status.yaml`). */
export const TRACE_TERMINAL_STATUSES = new Set(['resolved', 'escalated', 'archived'])

const SESSION_ID = /^[A-Za-z0-9._-]{1,128}$/
const TOP_LEVEL_KEY = /^([A-Za-z_][A-Za-z0-9_-]*):(?:\s+(.*))?$/
const OUTCOME_KEY = /^outcome:\s*(.*)$/
const INLINE_OUTCOME = /outcome:\s*([A-Za-z_][A-Za-z0-9_-]*)/

/** Whether a value is a usable session id (no path separators, no traversal). */
export function isSessionId(value) {
  return typeof value === 'string' && value !== '.' && value !== '..' && SESSION_ID.test(value)
}

/** Clamp a day count to the supported range, falling back when it is not an integer in range. */
export function normalizeThreshold(value, fallback = DEFAULT_THRESHOLD_DAYS) {
  if (!Number.isInteger(value) || value < MIN_THRESHOLD_DAYS || value > MAX_THRESHOLD_DAYS) return fallback
  return value
}

/** Clamp a positive integer cap, falling back when the value is unusable. */
export function normalizeCap(value, fallback, max) {
  if (!Number.isInteger(value) || value < 1 || value > max) return fallback
  return value
}

/**
 * Normalize the plugin's persisted state.
 * @param raw - parsed JSON from the state file, or anything else when it was unreadable.
 * @returns a complete state: a nullable threshold override and the "done" marks.
 */
export function normalizeState(raw) {
  const marks = {}
  if (raw !== null && typeof raw === 'object' && raw.marks !== null && typeof raw.marks === 'object') {
    for (const [id, at] of Object.entries(raw.marks)) {
      if (isSessionId(id) && Number.isFinite(at) && at > 0) marks[id] = at
    }
  }
  const thresholdDays = raw !== null && typeof raw === 'object'
    ? normalizeThreshold(raw.thresholdDays, null)
    : null
  return { version: 1, thresholdDays, marks }
}

/** Read one YAML scalar the way the trace writer writes it: trim, unquote, drop a trailing comment, treat empty and null as absent. */
function scalar(raw) {
  const value = raw.trim()
  if (value === '') return undefined
  if (value.startsWith("'") || value.startsWith('"')) {
    const quoted = /^(['"])(.*?)\1\s*(?:#.*)?$/.exec(value)
    if (quoted === null) return undefined
    const inner = quoted[2].trim()
    return inner === '' ? undefined : inner
  }
  // A plain scalar ends at a ` #` comment.
  const hash = value.indexOf(' #')
  const plain = (hash === -1 ? value : value.slice(0, hash)).trim()
  if (plain === '' || plain === '~' || plain === 'null') return undefined
  return plain
}

/**
 * Read the three top-level trace fields the panel needs.
 *
 * The trace links to a Harness session through `harness_session`; the file name
 * is the diagnosis's own slug and is deliberately not used as the link. The
 * feedback outcome is the one directly under `feedback:`, at the indentation
 * of that block's own keys: an `outcome` nested under `feedback.entries` is a
 * per-entry result and is not read.
 * @param text - one trace file's text.
 * @returns the linked session id, the status, and the feedback outcome, each possibly undefined.
 */
export function parseTrace(text) {
  let harnessSession
  let status
  let outcome
  // undefined: not inside `feedback`; null: inside it, child indentation unknown yet.
  let feedbackIndent
  for (const rawLine of text.split('\n')) {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine
    const trimmed = line.trim()
    if (trimmed === '' || trimmed.startsWith('#')) continue
    const indent = line.length - line.trimStart().length
    if (indent > 0) {
      if (feedbackIndent !== undefined && outcome === undefined) {
        if (feedbackIndent === null) feedbackIndent = indent
        if (indent === feedbackIndent) {
          const match = OUTCOME_KEY.exec(trimmed)
          if (match !== null) outcome = scalar(match[1])
        }
      }
      continue
    }
    feedbackIndent = undefined
    const match = TOP_LEVEL_KEY.exec(line)
    if (match === null) continue
    const key = match[1]
    const value = scalar(match[2] ?? '')
    if (key === 'harness_session') harnessSession = value
    else if (key === 'status') status = value
    else if (key === 'feedback') {
      if (value !== undefined && !value.startsWith('&') && !value.startsWith('*')) {
        // `feedback: pending` (older traces) and `feedback: {…}` carry the outcome directly.
        if (value.startsWith('{')) {
          const inline = INLINE_OUTCOME.exec(value)
          if (inline !== null) outcome = inline[1]
        } else {
          outcome = value
        }
      } else {
        feedbackIndent = null
      }
    }
    if (harnessSession !== undefined && status !== undefined && outcome !== undefined) break
  }
  return { harnessSession, status, outcome }
}

/** Whether a trace says the diagnosis is closed and nobody is still owed a field report. */
export function isTraceDone(trace) {
  return TRACE_TERMINAL_STATUSES.has(trace.status) && trace.outcome !== 'pending'
}

/**
 * Fold the two log facts the panel needs from one session's events.
 *
 * `title` is the latest logged title (`session/title`), or null. `boundary` is
 * the latest turn boundary: a `turn/end` with its reason, a `user/message`
 * (the user spoke last and nobody answered), or `none` for an empty log.
 * Trailing events that are neither (a title write, for instance) are skipped.
 * @param events - the session's events in ascending seq order.
 * @returns the folded title and turn boundary.
 */
export function readLogFacts(events) {
  let title
  let boundary
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (event === null || typeof event !== 'object') continue
    if (title === undefined && event.type === 'session/title') {
      const value = event.data?.title
      title = typeof value === 'string' && value.trim() !== '' ? value : null
    }
    if (boundary === undefined && (event.type === 'turn/end' || event.type === 'user/message')) {
      boundary = event.type === 'user/message'
        ? { kind: 'user-message' }
        : { kind: 'turn-end', reason: typeof event.data?.reason?.kind === 'string' ? event.data.reason.kind : 'unknown' }
    }
    if (title !== undefined && boundary !== undefined) break
  }
  return { title: title ?? null, boundary: boundary ?? { kind: 'none' } }
}

/**
 * Decide where one cold session belongs.
 *
 * A cold session is suggested for archiving unless something still needs it.
 * Only the user's own "done" mark is trusted without the log. A closed
 * diagnosis trace is a reason, not a verdict on whatever was said in that
 * session afterwards, so the log is still read when the budget allows.
 * @param input - the session's explicit signals, reported activity, whether
 *   Harness supplied an activity time, and the folded log facts.
 * @returns the section, the suggestion reason, and the blockers that decided it.
 */
export function classifyCold(input) {
  const blockers = []
  const kinds = [...new Set(Array.isArray(input.activityKinds) ? input.activityKinds : [])]
  if (kinds.length > 0) blockers.push({ code: 'activity', kinds })
  if (input.activityKnown === false) blockers.push({ code: 'no-activity-data' })
  if (input.markedDone !== true) {
    const boundary = input.facts?.boundary
    if (boundary === undefined) blockers.push({ code: 'unverified' })
    else if (boundary.kind === 'user-message') blockers.push({ code: 'unanswered' })
    else if (boundary.kind === 'turn-end' && boundary.reason !== 'completed') {
      blockers.push({ code: 'turn-not-completed', reason: boundary.reason })
    }
  }
  const reason = input.markedDone === true ? 'marked' : input.domain?.done === true ? 'domain' : 'idle'
  return { section: blockers.length > 0 ? 'hold' : 'suggested', reason, blockers }
}

/**
 * Turn the session corpus into panel rows and pick out the cold ones.
 *
 * Only top-level sessions the sidebar can show are listed: a session that
 * belongs to a workspace, or one that is archived. Subagent children follow
 * their parent and are left out.
 * @param input - the corpus records, the controller's cached summaries, the
 *   workspaces, the archive and pin sets, the done marks, a running probe, the
 *   current time, the idle window in days, and the session the panel is open in.
 * @returns every row, and the cold rows that still need a verdict.
 */
export function assembleRows(input) {
  const { records, summaries, workspaces, archived, pinned, marks, isRunning, now, thresholdDays, current = null } = input
  const workspaceOf = new Map()
  for (const workspace of workspaces) {
    for (const id of workspace.sessionIds) workspaceOf.set(id, workspace)
  }
  const rows = []
  const cold = []
  for (const record of records) {
    const header = record.header
    if (header.origin === 'subagent') continue
    const workspace = workspaceOf.get(header.id)
    if (workspace === undefined && !archived.has(header.id)) continue

    const summary = summaries.get(header.id)
    const updatedAt = Number.isFinite(summary?.updatedAt) ? summary.updatedAt : header.createdAt
    const running = summary?.running === true || isRunning(header.id)
    const title = typeof summary?.projections?.values?.title === 'string' ? summary.projections.values.title : null
    const row = {
      id: header.id,
      workspaceId: workspace?.id ?? null,
      title,
      cwd: header.cwd ?? null,
      createdAt: header.createdAt,
      updatedAt,
      ageDays: Math.max(0, Math.floor((now - updatedAt) / DAY_MS)),
      running,
      pinned: pinned.has(header.id),
      archived: archived.has(header.id),
      markedDone: marks[header.id] !== undefined,
      current: current !== null && header.id === current,
      // Without a cached summary there is no activity time to judge coldness by.
      activityKnown: summary !== undefined,
      domain: null,
      section: 'active',
      reason: null,
      blockers: [],
    }
    rows.push(row)
    if (row.archived) {
      row.section = 'archived'
      continue
    }
    if (row.running) continue
    if (row.ageDays < thresholdDays) continue
    if (row.current) {
      row.reason = 'current'
      continue
    }
    if (row.pinned) {
      row.reason = 'pinned'
      continue
    }
    cold.push(row)
  }
  return { rows, cold }
}

/**
 * Parse audit-log lines, keeping the newest ones.
 * @param text - JSONL text; torn or foreign lines are skipped.
 * @param limit - how many trailing entries to keep; zero or less keeps all.
 * @returns the parsed entries in file order.
 */
export function parseLogLines(text, limit) {
  const entries = []
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue
    try {
      const value = JSON.parse(line)
      if (value !== null && typeof value === 'object' && Number.isFinite(value.at)) entries.push(value)
    } catch {
      // A torn tail line is not an error: the next append repairs nothing, but the rest stays readable.
    }
  }
  return limit > 0 ? entries.slice(-limit) : entries
}
