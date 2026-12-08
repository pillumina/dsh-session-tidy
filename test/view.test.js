import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  SECTION_ACTIONS,
  SECTION_ORDER,
  activityLevel,
  buildSections,
  groupRows,
  normalizeSnapshot,
  rowMatches,
  sortRows,
} from '../lib/view.js'

const NOW = 1_800_000_000_000
const DAY = 86_400_000

const WORKSPACES = [{ id: 'ws-1', title: 'Project' }, { id: 'ws-2', title: 'Other' }]

function row(overrides = {}) {
  return {
    id: 's-1',
    workspaceId: 'ws-1',
    title: 'A session',
    createdAt: NOW - 30 * DAY,
    updatedAt: NOW - 2 * DAY,
    running: false,
    section: 'active',
    ...overrides,
  }
}

test('activityLevel separates running, fresh, today, week, and old', () => {
  assert.equal(activityLevel(row({ running: true }), 7, NOW), 'running')
  assert.equal(activityLevel(row({ updatedAt: NOW - 1000 }), 7, NOW), 'fresh')
  assert.equal(activityLevel(row({ updatedAt: NOW - 2 * 3600000 }), 7, NOW), 'today')
  assert.equal(activityLevel(row({ updatedAt: NOW - 2 * DAY }), 7, NOW), 'week')
  assert.equal(activityLevel(row({ updatedAt: NOW - 30 * DAY }), 7, NOW), 'old')
  // A session inside the window but older than a day is still in the week.
  assert.equal(activityLevel(row({ updatedAt: NOW - 6 * DAY }), 7, NOW), 'week')
})

test('rowMatches honours the workspace filter and the search text', () => {
  assert.equal(rowMatches(row(), '', WORKSPACES, ''), true)
  assert.equal(rowMatches(row({ workspaceId: 'ws-2' }), '', WORKSPACES, 'ws-1'), false)
  assert.equal(rowMatches(row({ workspaceId: 'ws-2' }), '', WORKSPACES, 'ws-2'), true)
  assert.equal(rowMatches(row({ title: 'NPU hang' }), 'npu', WORKSPACES, ''), true)
  assert.equal(rowMatches(row(), 'project', WORKSPACES, ''), true)
  assert.equal(rowMatches(row(), 'absent', WORKSPACES, ''), false)
})

test('groupRows keeps the registry order and collects unknown workspaces', () => {
  const known = new Set(['ws-1', 'ws-2'])
  const groups = groupRows([
    row({ id: 'a', workspaceId: 'ws-2' }),
    row({ id: 'b', workspaceId: 'ws-1' }),
    row({ id: 'c', workspaceId: 'ws-gone' }),
    row({ id: 'd', workspaceId: null }),
  ], WORKSPACES, known)
  assert.deepEqual(groups.map(group => group.id), ['ws-1', 'ws-2', ''])
  assert.deepEqual(groups[2].rows.map(entry => entry.id), ['c', 'd'])
})

test('sortRows orders by activity, creation, or title', () => {
  const rows = [
    row({ id: 'a', title: 'Beta', updatedAt: NOW - DAY, createdAt: NOW - 10 * DAY }),
    row({ id: 'b', title: 'alpha', updatedAt: NOW - 5 * DAY, createdAt: NOW - DAY }),
  ]
  assert.deepEqual(sortRows(rows, 'recent').map(entry => entry.id), ['a', 'b'])
  assert.deepEqual(sortRows(rows, 'created').map(entry => entry.id), ['b', 'a'])
  assert.deepEqual(sortRows(rows, 'title').map(entry => entry.id), ['b', 'a'])
})

test('buildSections returns the four sections in order with their totals', () => {
  const sections = buildSections({
    rows: [
      row({ id: 's', section: 'suggested' }),
      row({ id: 'h', section: 'hold' }),
      row({ id: 'a', section: 'active' }),
      row({ id: 'z', section: 'archived' }),
    ],
    workspaces: WORKSPACES,
    knownWorkspaceIds: new Set(['ws-1', 'ws-2']),
    needle: '',
    workspaceFilter: '',
    sortMode: 'recent',
  })
  assert.deepEqual(sections.map(section => section.key), ['suggested', 'hold', 'active', 'archived'])
  assert.deepEqual(sections.map(section => section.total), [1, 1, 1, 1])
})

test('buildSections drops the rows a filter or a search hides', () => {
  const rows = [row({ id: 'a', workspaceId: 'ws-1' }), row({ id: 'b', workspaceId: 'ws-2' })]
  const filtered = buildSections({
    rows,
    workspaces: WORKSPACES,
    knownWorkspaceIds: new Set(['ws-1', 'ws-2']),
    needle: '',
    workspaceFilter: 'ws-2',
    sortMode: 'recent',
  })
  assert.equal(filtered.reduce((total, section) => total + section.total, 0), 1)

  const searched = buildSections({
    rows,
    workspaces: WORKSPACES,
    knownWorkspaceIds: new Set(['ws-1', 'ws-2']),
    needle: 'absent',
    workspaceFilter: '',
    sortMode: 'recent',
  })
  assert.equal(searched.reduce((total, section) => total + section.total, 0), 0)
})

test('normalizeSnapshot fills in what the panel relies on', () => {
  const snapshot = normalizeSnapshot({
    thresholdDays: 14,
    sessions: [
      { id: 'a', section: 'active' },
      { id: 'b', section: 'hold' },
      { id: 'c', section: 'unknown-section' },
      null,
    ],
    workspaces: [{ id: 'ws-1', title: 'Project' }],
  }, 7)
  assert.equal(snapshot.thresholdDays, 14)
  assert.equal(snapshot.sessions.length, 3)
  assert.deepEqual(snapshot.counts, { active: 1, suggested: 0, hold: 1, archived: 0 })
  assert.equal(snapshot.rowsById.get('b').id, 'b')
  assert.deepEqual([...snapshot.workspaceIds], ['ws-1'])
})

test('normalizeSnapshot survives a missing or broken payload', () => {
  const snapshot = normalizeSnapshot(undefined, 7)
  assert.equal(snapshot.thresholdDays, 7)
  assert.deepEqual(snapshot.sessions, [])
  assert.deepEqual(snapshot.log, [])
  assert.equal(snapshot.logPath, '')
})

test('every section declares its batch actions', () => {
  for (const key of SECTION_ORDER) {
    assert.ok(Array.isArray(SECTION_ACTIONS[key]), `${key} has no actions`)
  }
  assert.deepEqual(SECTION_ACTIONS.suggested.map(entry => entry.action), ['archive'])
  assert.deepEqual(SECTION_ACTIONS.hold.map(entry => entry.action), ['archive'])
  assert.deepEqual(SECTION_ACTIONS.active.map(entry => entry.action), ['pin', 'unpin'])
  assert.deepEqual(SECTION_ACTIONS.archived.map(entry => entry.action), ['unarchive'])
})
