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
for (const file of ['index.js', 'client.js', 'lib/core.js', 'test/core.test.js', 'test/host.test.js', 'scripts/check.mjs']) {
  try {
    execFileSync(process.execPath, ['--check', join(root, file)], { stdio: 'pipe' })
  } catch (error) {
    fail(`${file} does not parse: ${String(error.stderr ?? error.message).trim().split('\n').slice(0, 3).join(' ')}`)
  }
}

// A test that writes files must not write into the developer's real harness home.
for (const file of ['test/host.test.js']) {
  if (!read(file).includes('DSH_HOME')) fail(`${file} does not isolate $DSH_HOME`)
}

// The two halves agree
const client = read('client.js')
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

// Styles: colors come from theme tokens only
const styles = /const STYLES = `([\s\S]*?)`/.exec(client)?.[1] ?? ''
if (/#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?)\(/i.test(styles)) fail('client.js styles contain a literal color; use --dsw-alias-* tokens')

if (failures.length > 0) {
  for (const message of failures) console.error(`fail: ${message}`)
  process.exitCode = 1
} else {
  console.log(`ok: ${manifest.name}@${manifest.version}`)
}
