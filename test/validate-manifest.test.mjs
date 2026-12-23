import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  ALLOWED_PERMISSIONS,
  validatePluginManifest,
  validatePluginsList
} from '../scripts/validate-manifest.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function baseManifest(overrides = {}) {
  return {
    id: 'sample-plugin',
    name: 'Sample Plugin',
    version: '1.0.0',
    description: 'A sample plugin for validation tests.',
    author: 'tester',
    permissions: [],
    ...overrides
  }
}

test('ALLOWED_PERMISSIONS includes all SDK v2 permissions', () => {
  const expected = [
    'ui:popover',
    'ui:panel',
    'ui:styles',
    'ui:commands',
    'markdown:transform',
    'notes:export',
    'network:fetch',
    'ai:chat',
    'ai:vision',
    'library:read',
    'notes:write',
    'reader:control',
    'sites:profile',
    'comics:source'
  ]
  for (const perm of expected) {
    assert.equal(ALLOWED_PERMISSIONS.has(perm), true, `missing permission ${perm}`)
  }
  const result = validatePluginManifest(baseManifest({ permissions: expected }))
  assert.equal(result.ok, true)
  assert.deepEqual(result.manifest.permissions, expected)
})

test('validatePluginManifest rejects unknown permissions', () => {
  const result = validatePluginManifest(baseManifest({ permissions: ['system:shell'] }))
  assert.equal(result.ok, false)
  assert.match(result.error, /未知的插件权限声明/)
})

test('validatePluginManifest validates siteProfiles, categories, platforms, and cover', () => {
  const valid = validatePluginManifest(
    baseManifest({
      permissions: ['sites:profile'],
      siteProfiles: ['profiles/docusaurus.json', 'profiles/mkdocs.json'],
      categories: ['functionality', 'productivity', 'unknown-cat', 'functionality'],
      platforms: ['windows', 'macos', 'linux', 'android', 'ios'],
      cover: './assets/cover.webp'
    })
  )
  assert.equal(valid.ok, true)
  assert.deepEqual(valid.manifest.siteProfiles, ['profiles/docusaurus.json', 'profiles/mkdocs.json'])
  assert.deepEqual(valid.manifest.categories, ['functionality', 'productivity'])
  assert.deepEqual(valid.manifest.platforms, ['windows', 'macos', 'linux', 'android'])
  assert.equal(valid.manifest.cover, 'assets/cover.webp')

  const missingPerm = validatePluginManifest(
    baseManifest({
      permissions: [],
      siteProfiles: ['profiles/docusaurus.json']
    })
  )
  assert.equal(missingPerm.ok, false)
  assert.match(missingPerm.error, /sites:profile/)

  const traversal = validatePluginManifest(
    baseManifest({
      permissions: ['sites:profile'],
      siteProfiles: ['../escape.json']
    })
  )
  assert.equal(traversal.ok, false)

  const nonJson = validatePluginManifest(
    baseManifest({
      permissions: ['sites:profile'],
      siteProfiles: ['profiles/docusaurus.js']
    })
  )
  assert.equal(nonJson.ok, false)

  const badCover = validatePluginManifest(
    baseManifest({
      cover: 'assets/cover.svg'
    })
  )
  assert.equal(badCover.ok, false)
})

test('validatePluginManifest requires comics:source when comicSources is non-empty', () => {
  const missingPerm = validatePluginManifest(
    baseManifest({
      permissions: [],
      comicSources: ['sources/demo.json']
    })
  )
  assert.equal(missingPerm.ok, false)
  assert.match(missingPerm.error, /comics:source/)

  const valid = validatePluginManifest(
    baseManifest({
      permissions: ['comics:source'],
      comicSources: ['sources/demo.json']
    })
  )
  assert.equal(valid.ok, true)
  assert.deepEqual(valid.manifest.comicSources, ['sources/demo.json'])
})

test('repository plugins.json passes validatePluginsList', () => {
  const raw = JSON.parse(fs.readFileSync(path.join(repoRoot, 'plugins.json'), 'utf8'))
  const result = validatePluginsList(raw)
  assert.equal(result.ok, true, result.error)
})
