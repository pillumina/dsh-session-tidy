#!/usr/bin/env node
/**
 * Static checks for the bundle: manifest, packaged files, syntax, locale
 * metadata, icon, and the agreements between the two halves that no runtime
 * test covers here (route names, theme tokens, no Harness Client imports).
 */

import { execFileSync } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const failures = []
const fail = message => failures.push(message)
const read = path => readFileSync(join(root, path), 'utf8')

function exists(path) {
  try {
    statSync(join(root, path))
    return true
  } catch {
    return false
  }
}

// Manifest
const manifest = JSON.parse(read('package.json'))
for (const field of ['name', 'version', 'description', 'license', 'type', 'main', 'files', 'engines', 'dsh']) {
  if (manifest[field] === undefined) fail(`package.json lacks ${field}`)
}
if (typeof manifest.engines?.dsh !== 'string') fail('package.json lacks engines.dsh')
if (typeof manifest.dsh?.bundle?.patch !== 'string') fail('package.json lacks dsh.bundle.patch')
if (manifest.dsh?.client?.platform !== 'web') fail('dsh.client.platform must be "web"')
if (manifest.exports?.['./client'] === undefined) fail('package.json lacks the ./client export')

for (const [key, target] of Object.entries(manifest.exports ?? {})) {
  if (typeof target === 'string' && !target.includes('*') && !exists(target)) fail(`export ${key} points at a missing file: ${target}`)
}
for (const entry of manifest.files ?? []) {
  const base = entry.replace(/\/?\*.*$/, '')
  if (!exists(base)) fail(`files lists a missing path: ${entry}`)
}

// Patch
const patch = read(manifest.dsh.bundle.patch)
if (!/^- insert:/m.test(patch)) fail('the patch has no insert layer')
if (!patch.includes(`name: ${manifest.name}`)) fail('the patch does not insert the package by name')

// Locale metadata
for (const locale of ['en', 'zh']) {
  const data = JSON.parse(read(`locale/${locale}.json`))
  if (typeof data.meta?.title !== 'string' || data.meta.title === '') fail(`locale/${locale}.json lacks meta.title`)
  if (typeof data.meta?.description !== 'string' || data.meta.description === '') fail(`locale/${locale}.json lacks meta.description`)
}

// Icon: self-contained SVG geometry only
const icon = read('icon.svg').trim()
if (!icon.startsWith('<svg') || !icon.endsWith('</svg>')) fail('icon.svg is not a single SVG element')
for (const forbidden of ['<script', '<style', '<image', '<foreignObject', '<text', 'onload=', 'onclick=']) {
  if (icon.includes(forbidden)) fail(`icon.svg contains ${forbidden}`)
}

// Syntax
for (const file of ['index.js', 'client.js', 'lib/core.js', 'lib/view.js', 'test/core.test.js', 'test/view.test.js', 'test/host.test.js', 'scripts/check.mjs']) {
  try {
    execFileSync(process.execPath, ['--check', join(root, file)], { stdio: 'pipe' })
  } catch (error) {
    fail(`${file} does not parse: ${String(error.stderr ?? error.message).trim().split('\n').slice(0, 3).join(' ')}`)
  }
}

// The browser bundle cannot import its own package (the client module system
// refuses a row that declares itself), so client.js carries its own copy of
// the pure view rules. The two copies must agree.
const client = read('client.js')
const view = read('lib/view.js')
const clientRules = ['rowMatches', 'groupRows', 'sortRows', 'buildSections', 'normalizeSnapshot']
for (const name of clientRules) {
  const inView = new RegExp(`export function ${name}\\(`).test(view)
  const inClient = new RegExp(`function ${name}\\(`).test(client)
  if (inView !== inClient) fail(`view rule ${name} exists in only one of lib/view.js and client.js`)
}
// The bodies must match: compare the function text of each rule.
function bodyOf(text, name) {
  const start = text.search(new RegExp(`(?:export )?function ${name}\\(`))
  if (start === -1) return null
  let depth = 0
  let started = false
  for (let index = start; index < text.length; index += 1) {
    if (text[index] === '{') {
      depth += 1
      started = true
    } else if (text[index] === '}') {
      depth -= 1
      if (started && depth === 0) return text.slice(start, index + 1)
    }
  }
  return null
}
for (const name of clientRules) {
  const left = bodyOf(view, name)
  const right = bodyOf(client, name)
  if (left === null || right === null) {
    fail(`cannot compare the view rule ${name}`)
    continue
  }
  // The two copies differ only in whitespace and in the `export` keyword.
  const normalize = text => text.replace(/\s+/g, ' ').replace(/^export /, '').trim()
  if (normalize(left) !== normalize(right)) fail(`the view rule ${name} differs between lib/view.js and client.js`)
}

// The section order and the batch actions are data, not code: they must match.
const viewData = read('lib/view.js')
for (const [name, expected] of [['SECTION_ORDER', "['suggested', 'hold', 'active', 'archived']"]]) {
  const inView = new RegExp(`export const ${name} = (\\[[^\\]]*\\])`).exec(viewData)?.[1]
  const inClient = new RegExp(`const ${name} = (\\[[^\\]]*\\])`).exec(client)?.[1]
  if (inView !== expected || inClient !== expected) fail(`${name} differs between lib/view.js and client.js`)
}
function actionsOf(text) {
  const start = text.indexOf('SECTION_ACTIONS = {')
  if (start === -1) return null
  let depth = 0
  for (let index = start; index < text.length; index += 1) {
    if (text[index] === '{') depth += 1
    else if (text[index] === '}') {
      depth -= 1
      if (depth === 0) return text.slice(start, index + 1).replace(/\s+/g, ' ')
    }
  }
  return null
}
const actionsView = actionsOf(viewData)
const actionsClient = actionsOf(client)
if (actionsView === null || actionsClient === null || actionsView !== actionsClient) {
  fail('SECTION_ACTIONS differs between lib/view.js and client.js')
}

// The panel must read its actions from the shared table, and the table must
// cover every section the panel shows.
if (!/SECTION_ACTIONS\[/.test(client)) fail('client.js does not read SECTION_ACTIONS')
for (const key of ['suggested', 'hold', 'active', 'archived']) {
  if (!new RegExp(`\\b${key}: \\[`).test(actionsClient ?? '')) fail(`SECTION_ACTIONS lacks the ${key} section`)
}

// A test that writes files must not write into the developer's real harness home.
for (const file of ['test/host.test.js']) {
  if (!read(file).includes('DSH_HOME')) fail(`${file} does not isolate $DSH_HOME`)
}

// The two halves agree
const host = read('index.js')
if (!client.includes(`id: '${manifest.name}'`)) fail('client.js does not register under the package name')
for (const [, route] of client.matchAll(/'(api\/session-tidy\/[a-z-]+)'/g)) {
  if (!host.includes(`/${route}`)) fail(`client.js calls ${route} but the Host does not register it`)
}
if (/require\(['"]@deepseek-ai\//.test(client)) fail('client.js loads a Harness Client package as a module')

// Dictionaries: both languages carry the same keys
const keysOf = name => {
  const block = new RegExp(`const ${name} = \\{([\\s\\S]*?)\\n    \\}`).exec(client)?.[1] ?? ''
  return [...block.matchAll(/^\s*'([^']+)':/gm)].map(match => match[1])
}
const zhKeys = keysOf('zh')
const enKeys = keysOf('en')
if (zhKeys.length === 0 || enKeys.length === 0) fail('client.js dictionaries were not found')
for (const key of zhKeys) if (!enKeys.includes(key)) fail(`locale key "${key}" is missing from the en dictionary`)
for (const key of enKeys) if (!zhKeys.includes(key)) fail(`locale key "${key}" is missing from the zh dictionary`)

// The panel's idle-window bounds match the Host's
const core = read('lib/core.js')
for (const [name, value] of [['MIN_THRESHOLD_DAYS', 1], ['MAX_THRESHOLD_DAYS', 3650], ['DEFAULT_THRESHOLD_DAYS', 7]]) {
  const declared = new RegExp(`export const ${name} = (\\d+)`).exec(core)?.[1]
  const used = new RegExp(`const ${name} = (\\d+)`).exec(client)?.[1]
  if (declared !== String(value) || used !== declared) fail(`${name} differs between lib/core.js (${declared}) and client.js (${used})`)
}

// The three ways in, and the way back out of the global page.
if (!/sidebarRight\.openTab\(/.test(client)) fail("the header button does not open the panel in the right column")
if (!/selectPanel\(null\)/.test(client)) fail('the global page has no way back to the conversation')
if (!/inject: \(\) => \(\{ variant: 'page' \}\)/.test(client)) fail('the global page does not mark itself as the page variant')
if (!/'action\.back':/.test(client)) fail('client.js lacks the back-to-conversation label')
// The global page replaces the conversation, so it must protect the session on
// screen; the sidebar tab reads it from its own session scope.
if (!/currentSessionId\(ctx\)/.test(client)) fail('the global page does not read the session on screen')

// Styles: colors come from theme tokens only
const styles = /const STYLES = `([\s\S]*?)`/.exec(client)?.[1] ?? ''
if (/#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?)\(/i.test(styles)) fail('client.js styles contain a literal color; use --dsw-alias-* tokens')
// Every token the panel names must be one the theme declares: a misspelled
// token renders as an unset value, which is a silent hole in the design.
const declared = new Set(JSON.parse(read('lib/tokens.json')))
const used = new Set([...styles.matchAll(/var\((--dsw-[a-z0-9-]+)\)/g)].map(match => match[1]))
for (const token of used) {
  if (!declared.has(token)) fail(`client.js uses ${token}, which lib/tokens.json does not declare`)
}
for (const token of declared) {
  if (!used.has(token)) fail(`lib/tokens.json declares ${token}, which client.js does not use`)
}

// The panel's rows carry a relative time, not a mark: three attempts at a
// mark read worse, so the rule is enforced.
if (/\.dstidy-dot\{/.test(styles)) fail('the panel row still draws a dot')
if (!/\.dstidy-row-when\{/.test(styles)) fail('the panel row has no relative time')
if (!/\.dstidy-overview\{/.test(styles)) fail('the panel has no overview strip')
if (!/relativeTime\(row\.updatedAt/.test(client)) fail('the panel row does not show the relative time')
// The overview strip shows the four sections, each in its own colour.
for (const key of ['suggested', 'hold', 'active', 'archived']) {
  if (!new RegExp(`dstidy-overview-segment\\[data-section="${key}"\\]`).test(styles)) {
    fail(`the overview strip lacks the ${key} section`)
  }
}
// Every section stays on screen: a closed one keeps its name and count, so a
// reader never mistakes the open two for the whole list.
if (!/dstidy-section-toggle\{/.test(styles)) fail('a closed section has no header of its own')
if (!/data-open="false"/.test(client)) fail('the panel does not mark a closed section')
if (!/sections\.map\(renderSection\)/.test(client)) fail('the panel does not render every section')
if (!/empty\.nothingPending/.test(client)) fail('the panel has no empty-view explanation')
// The sidebar row carries no mark of its own: the built-in status dot is
// there, and the hover card says what the panel would say. Three attempts at
// adding a mark to that cell all read worse, so the rule is enforced.
if (/\.dstidy-rail\{/.test(styles)) fail('the sidebar row draws a rail of its own')
if (!/\.dstidy-sidebar-dot\{display:none\}/.test(styles)) fail('the sidebar row still draws the retired dot')
if (/slots\.inject\('sidebar\.session\.row\.leading'/.test(client)) fail('the sidebar row occupies the built-in dot cell')
if (!/sidebar\.session\.row\.hover/.test(client)) fail('the sidebar row has no verdict line on its hover card')
// The archive button on a row is advice: it appears only for a session the
// panel would call archivable.
if (!/verdict\.section !== 'suggested'/.test(client)) fail('the row archive button ignores the verdict')
if (!/uiWorkspace\.archiveSession/.test(client)) fail('the row archive button does not archive through the workspace service')

if (failures.length > 0) {
  for (const message of failures) console.error(`fail: ${message}`)
  process.exitCode = 1
} else {
  console.log(`ok: ${manifest.name}@${manifest.version}`)
}
