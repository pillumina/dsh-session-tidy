/**
 * The pure view rules, for the Node tests.
 *
 * `client.js` holds the same rules inline: a browser bundle cannot import its
 * own package, because the client module system refuses a row that declares
 * itself in `dsh.client.external`. `npm run check` compares the two copies so
 * they cannot drift apart.
 */

export const SECTION_ORDER = ['suggested', 'hold', 'active', 'archived']

export const SECTION_ACTIONS = {
  suggested: [{ action: 'archive', label: 'action.archive' }],
  hold: [{ action: 'archive', label: 'action.forceArchive' }],
  active: [{ action: 'pin', label: 'action.pin' }, { action: 'unpin', label: 'action.unpin' }],
  archived: [{ action: 'unarchive', label: 'action.unarchive' }],
}
export const SORT_MODES = ['recent', 'created', 'title']

/**
 * How recently the session was used, as a four-step scale.
 *
 * The steps are fine enough that a session you are working in right now is
 * never in the same band as one from earlier today: `fresh` is the last hour,
 * `today` the last day, `week` the last seven days, and `old` anything
 * older. `running` is what the harness reports right now.
 */
export function activityLevel(row, thresholdDays, now) {
  if (row.running === true) return 'running'
  const age = now - row.updatedAt
  if (age < 3600000) return 'fresh'
  if (age < 86400000) return 'today'
  if (age < thresholdDays * 86400000) return 'week'
  return 'old'
}

/** Whether a row passes the search box and the workspace filter. */
export function rowMatches(row, needle, workspaces, workspaceFilter) {
  if (workspaceFilter !== '' && row.workspaceId !== workspaceFilter) return false
  if (needle === '') return true
  const title = (row.title ?? '').toLowerCase()
  const workspace = (workspaces.find(entry => entry.id === row.workspaceId)?.title ?? '').toLowerCase()
  return title.includes(needle) || workspace.includes(needle)
}

/**
 * Group rows by workspace, keeping the registry's workspace order and
 * collecting the rows of no known workspace into one group at the end.
 */
export function groupRows(rows, workspaces, knownWorkspaceIds) {
  const byWorkspace = new Map()
  const ungrouped = []
  for (const row of rows) {
    if (row.workspaceId !== null && knownWorkspaceIds.has(row.workspaceId)) {
      if (!byWorkspace.has(row.workspaceId)) byWorkspace.set(row.workspaceId, [])
      byWorkspace.get(row.workspaceId).push(row)
    } else {
      ungrouped.push(row)
    }
  }
  const groups = []
  for (const workspace of workspaces) {
    const list = byWorkspace.get(workspace.id)
    if (list !== undefined) groups.push({ id: workspace.id, title: workspace.title, rows: list })
  }
  if (ungrouped.length > 0) groups.push({ id: '', title: null, rows: ungrouped })
  return groups
}

/**
 * Order the rows of one section.
 *
 * `recent` is the default: the session used most lately comes first. `created`
 * is for finding the newest work, `title` for finding one by name.
 */
export function sortRows(rows, mode) {
  const ordered = [...rows]
  if (mode === 'created') {
    ordered.sort((left, right) => right.createdAt - left.createdAt)
  } else if (mode === 'title') {
    ordered.sort((left, right) => (left.title ?? '').localeCompare(right.title ?? '', undefined, { numeric: true }))
  } else {
    ordered.sort((left, right) => right.updatedAt - left.updatedAt)
  }
  return ordered
}

/**
 * Build the section list the panel renders.
 *
 * @param input - the snapshot's rows and workspaces, the search text, the
 *   workspace filter, the sort mode, the current time, and the idle window.
 * @returns one entry per section: its key, its rows grouped by workspace, and
 *   how many rows it holds in total.
 */
export function buildSections(input) {
  const { rows, workspaces, knownWorkspaceIds, needle, workspaceFilter, sortMode } = input
  const visible = rows.filter(row => rowMatches(row, needle, workspaces, workspaceFilter))
  return SECTION_ORDER.map(key => {
    const own = visible.filter(row => row.section === key)
    const grouped = groupRows(sortRows(own, sortMode), workspaces, knownWorkspaceIds)
    return { key, groups: grouped, total: own.length }
  })
}

/**
 * Complete a snapshot from the Host: fill in what the panel relies on, and
 * index the rows by id.
 */
export function normalizeSnapshot(raw, fallbackThresholdDays) {
  const sessions = Array.isArray(raw?.sessions) ? raw.sessions : []
  const workspaces = Array.isArray(raw?.workspaces) ? raw.workspaces : []
  const counts = { active: 0, suggested: 0, hold: 0, archived: 0 }
  const rowsById = new Map()
  for (const row of sessions) {
    if (row === null || typeof row !== 'object' || typeof row.id !== 'string') continue
    rowsById.set(row.id, row)
    if (Object.hasOwn(counts, row.section)) counts[row.section] += 1
  }
  return {
    thresholdDays: Number.isFinite(raw?.thresholdDays) ? raw.thresholdDays : fallbackThresholdDays,
    workspaces,
    sessions: [...rowsById.values()],
    counts,
    rowsById,
    workspaceIds: new Set(workspaces.map(workspace => workspace.id)),
    log: Array.isArray(raw?.log) ? raw.log : [],
    logPath: typeof raw?.logPath === 'string' ? raw.logPath : '',
  }
}
