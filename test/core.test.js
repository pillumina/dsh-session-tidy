import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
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
} from '../lib/core.js'

test('isSessionId accepts ids and refuses traversal or separators', () => {
  assert.equal(isSessionId('session-12'), true)
  assert.equal(isSessionId('a.b_c-1'), true)
  assert.equal(isSessionId('.'), false)
  assert.equal(isSessionId('..'), false)
  assert.equal(isSessionId('a/b'), false)
  assert.equal(isSessionId(''), false)
  assert.equal(isSessionId(42), false)
})

test('normalizeThreshold keeps whole days in range and falls back otherwise', () => {
  assert.equal(normalizeThreshold(30), 30)
  assert.equal(normalizeThreshold(0), 7)
  assert.equal(normalizeThreshold(2.5), 7)
  assert.equal(normalizeThreshold('14'), 7)
  assert.equal(normalizeThreshold(99999), 7)
  assert.equal(normalizeThreshold('x', null), null)
})

test('normalizeCap keeps positive integers up to the maximum', () => {
  assert.equal(normalizeCap(10, 5, 20), 10)
  assert.equal(normalizeCap(0, 5, 20), 5)
  assert.equal(normalizeCap(21, 5, 20), 5)
  assert.equal(normalizeCap(1.5, 5, 20), 5)
})

test('normalizeState keeps valid marks and drops the rest', () => {
  const state = normalizeState({ thresholdDays: 14, marks: { 'session-1': 1700000000000, '../x': 1, 'session-2': 'soon' } })
  assert.deepEqual(state, { version: 1, thresholdDays: 14, marks: { 'session-1': 1700000000000 } })
  assert.deepEqual(normalizeState(null), { version: 1, thresholdDays: null, marks: {} })
  assert.equal(normalizeState({ thresholdDays: -3 }).thresholdDays, null)
})

test('parseTrace reads the three top-level fields', () => {
  const trace = parseTrace([
    '# comment',
    'session_id: 2026-12-01-issue-7-npu-hang',
    'harness_session: session-42',
    'status: resolved',
    'feedback:',
    '  case: vllm-ascend-1234',
    '  outcome: resolved',
    'trace:',
    '  - {step: 1, action: triage}',
    '  - role: user',
    '    content: "status: not a top-level key"',
  ].join('\n'))
  assert.deepEqual(trace, { harnessSession: 'session-42', status: 'resolved', outcome: 'resolved' })
})

test('parseTrace reads an inline feedback map and quoted values', () => {
  const trace = parseTrace('harness_session: "session-7"\nstatus: \'escalated\'\nfeedback: {case: null, outcome: not_resolved}\n')
  assert.deepEqual(trace, { harnessSession: 'session-7', status: 'escalated', outcome: 'not_resolved' })
})

test('parseTrace treats empty and null values as absent', () => {
  assert.deepEqual(parseTrace('harness_session: ""\nstatus: null\nfeedback:\n'), { harnessSession: undefined, status: undefined, outcome: undefined })
})

test('parseTrace reads the outcome directly under feedback, not one under entries', () => {
  const trace = parseTrace([
    'harness_session: session-9',
    'status: resolved',
    'feedback:',
    '  entries:',
    '    - id: case-1',
    '      outcome: not_applied',
    '  outcome: pending',
  ].join('\n'))
  assert.deepEqual(trace, { harnessSession: 'session-9', status: 'resolved', outcome: 'pending' })
})

test('parseTrace reads an older scalar feedback and ignores a trailing comment', () => {
  assert.equal(parseTrace('harness_session: session-3\nstatus: resolved   # 已定位\nfeedback: pending\n').outcome, 'pending')
  assert.equal(parseTrace('status: resolved   # 已定位\n').status, 'resolved')
  assert.equal(parseTrace('status: "resolved"  # 已定位\n').status, 'resolved')
})

test('parseTrace treats an anchored feedback block as a block', () => {
  const trace = parseTrace('harness_session: session-4\nstatus: resolved\nfeedback: &fb\n  outcome: resolved\n')
  assert.equal(trace.outcome, 'resolved')
})

test('isTraceDone needs a terminal status and no pending report', () => {
  assert.equal(isTraceDone({ status: 'resolved', outcome: 'resolved' }), true)
  assert.equal(isTraceDone({ status: 'escalated', outcome: undefined }), true)
  assert.equal(isTraceDone({ status: 'resolved', outcome: 'pending' }), false)
  assert.equal(isTraceDone({ status: 'in_progress', outcome: 'resolved' }), false)
  assert.equal(isTraceDone({ status: undefined, outcome: undefined }), false)
})

test('readLogFacts folds the latest title and the last turn boundary', () => {
  const facts = readLogFacts([
    { type: 'user/message', seq: 1 },
    { type: 'turn/start', seq: 2 },
    { type: 'assistant/message', seq: 3 },
    { type: 'turn/end', seq: 4, data: { reason: { kind: 'completed' } } },
    { type: 'session/title', seq: 5, data: { title: 'First title' } },
    { type: 'session/title', seq: 6, data: { title: 'Latest title' } },
  ])
  assert.deepEqual(facts, { title: 'Latest title', boundary: { kind: 'turn-end', reason: 'completed' } })
})

test('readLogFacts reports an unanswered user message', () => {
  const facts = readLogFacts([
    { type: 'turn/end', seq: 1, data: { reason: { kind: 'completed' } } },
    { type: 'user/message', seq: 2 },
  ])
  assert.deepEqual(facts.boundary, { kind: 'user-message' })
})

test('readLogFacts keeps a turn reason it does not recognize', () => {
  const facts = readLogFacts([{ type: 'turn/end', seq: 1, data: { reason: {} } }])
  assert.deepEqual(facts.boundary, { kind: 'turn-end', reason: 'unknown' })
})

test('readLogFacts handles an empty log and an empty title', () => {
  assert.deepEqual(readLogFacts([]), { title: null, boundary: { kind: 'none' } })
  assert.equal(readLogFacts([{ type: 'session/title', seq: 1, data: { title: '  ' } }]).title, null)
})

const idle = { markedDone: false, domain: null, activityKinds: [], facts: { boundary: { kind: 'turn-end', reason: 'completed' } } }

test('classifyCold suggests a quiet session with a completed last turn', () => {
  assert.deepEqual(classifyCold(idle), { section: 'suggested', reason: 'idle', blockers: [] })
})

test('classifyCold holds back anything still active', () => {
  const verdict = classifyCold({ ...idle, activityKinds: ['job', 'turn', 'job'] })
  assert.equal(verdict.section, 'hold')
  assert.deepEqual(verdict.blockers, [{ code: 'activity', kinds: ['job', 'turn'] }])
})

test('classifyCold holds back an unanswered message and an unfinished turn', () => {
  assert.deepEqual(classifyCold({ ...idle, facts: { boundary: { kind: 'user-message' } } }).blockers, [{ code: 'unanswered' }])
  assert.deepEqual(
    classifyCold({ ...idle, facts: { boundary: { kind: 'turn-end', reason: 'error' } } }).blockers,
    [{ code: 'turn-not-completed', reason: 'error' }],
  )
})

test('classifyCold holds back a session whose log was not read', () => {
  assert.deepEqual(classifyCold({ ...idle, facts: null }).blockers, [{ code: 'unverified' }])
})

test('classifyCold trusts only the user\'s own mark without the log', () => {
  assert.deepEqual(
    classifyCold({ markedDone: true, domain: null, activityKinds: [], facts: null }),
    { section: 'suggested', reason: 'marked', blockers: [] },
  )
  assert.deepEqual(
    classifyCold({ markedDone: false, domain: { done: true }, activityKinds: [], facts: null }).blockers,
    [{ code: 'unverified' }],
  )
})

test('classifyCold lets a closed diagnosis give the reason, not skip the log', () => {
  const domain = { done: true }
  assert.deepEqual(
    classifyCold({ markedDone: false, domain, activityKinds: [], facts: { boundary: { kind: 'turn-end', reason: 'completed' } } }),
    { section: 'suggested', reason: 'domain', blockers: [] },
  )
  assert.deepEqual(
    classifyCold({ markedDone: false, domain, activityKinds: [], facts: { boundary: { kind: 'user-message' } } }).blockers,
    [{ code: 'unanswered' }],
  )
})

test('classifyCold holds back a session Harness gave no activity time for', () => {
  assert.deepEqual(
    classifyCold({ ...idle, activityKnown: false }).blockers,
    [{ code: 'no-activity-data' }],
  )
})

test('parseLogLines keeps the newest entries and skips torn lines', () => {
  const lines = parseLogLines('{"at":1,"kind":"archive"}\nnot json\n\n{"at":2,"kind":"pin"}\n{"at":3,"kind":"unpin"}\n', 2)
  assert.deepEqual(lines.map(entry => entry.at), [2, 3])
  assert.equal(parseLogLines('{"at":1}\n{"at":2}\n', 0).length, 2)
})

const NOW = 1_800_000_000_000

function assemble(overrides = {}) {
  return assembleRows({
    records: [
      { header: { id: 'fresh', createdAt: NOW - 86_400_000, cwd: '/w' } },
      { header: { id: 'cold', createdAt: NOW - 30 * 86_400_000, cwd: '/w' } },
      { header: { id: 'running', createdAt: NOW - 30 * 86_400_000, cwd: '/w' } },
      { header: { id: 'pinned', createdAt: NOW - 30 * 86_400_000, cwd: '/w' } },
      { header: { id: 'archived', createdAt: NOW - 30 * 86_400_000, cwd: '/w' } },
      { header: { id: 'child', createdAt: NOW - 30 * 86_400_000, cwd: '/w', origin: 'subagent' } },
      { header: { id: 'stray', createdAt: NOW - 30 * 86_400_000, cwd: '/elsewhere' } },
    ],
    summaries: new Map([
      ['fresh', { updatedAt: NOW - 86_400_000, running: false, projections: { values: { title: 'Fresh' } } }],
      ['cold', { updatedAt: NOW - 30 * 86_400_000, running: false, projections: { values: { title: null } } }],
      ['running', { updatedAt: NOW - 30 * 86_400_000, running: true }],
    ]),
    workspaces: [{ id: 'ws', title: 'W', sessionIds: ['fresh', 'cold', 'running', 'pinned', 'archived', 'child'] }],
    archived: new Set(['archived']),
    pinned: new Set(['pinned']),
    marks: { cold: NOW },
    isRunning: () => false,
    now: NOW,
    thresholdDays: 7,
    ...overrides,
  })
}

test('assembleRows lists workspace sessions and drops subagents and strays', () => {
  const { rows } = assemble()
  assert.deepEqual(rows.map(row => row.id).sort(), ['archived', 'cold', 'fresh', 'pinned', 'running'])
})

test('assembleRows gives every row its starting section', () => {
  const { rows, cold } = assemble()
  const byId = new Map(rows.map(row => [row.id, row]))
  assert.equal(byId.get('archived').section, 'archived')
  assert.equal(byId.get('fresh').section, 'active')
  assert.equal(byId.get('fresh').title, 'Fresh')
  assert.equal(byId.get('running').section, 'active')
  assert.equal(byId.get('pinned').section, 'active')
  assert.equal(byId.get('pinned').reason, 'pinned')
  assert.equal(byId.get('cold').markedDone, true)
  assert.equal(byId.get('cold').title, null)
  assert.deepEqual(cold.map(row => row.id), ['cold'])
})

test('assembleRows uses the running probe and the header time when no summary exists', () => {
  const { rows } = assemble({ isRunning: id => id === 'cold', summaries: new Map() })
  const byId = new Map(rows.map(row => [row.id, row]))
  assert.equal(byId.get('cold').running, true)
  assert.equal(byId.get('cold').updatedAt, NOW - 30 * 86_400_000)
  // No cached summary means no activity time, so the row must not be judged cold.
  assert.equal(byId.get('cold').activityKnown, false)
  assert.equal(assemble().rows.find(row => row.id === 'cold').activityKnown, true)
})

test('assembleRows never hands the session the panel is open in to the cold list', () => {
  const { rows, cold } = assemble({ current: 'cold' })
  const byId = new Map(rows.map(row => [row.id, row]))
  assert.equal(byId.get('cold').section, 'active')
  assert.equal(byId.get('cold').reason, 'current')
  assert.equal(byId.get('cold').current, true)
  assert.equal(byId.get('fresh').current, false)
  assert.deepEqual(cold, [])
})
