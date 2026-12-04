import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import {
  normalizeLogin,
  loadTrustedAuthors,
  evaluateAutoMerge
} from '../scripts/check-trusted-author.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const scriptPath = path.join(repoRoot, 'scripts/check-trusted-author.mjs')
const submitWorkflowPath = path.join(repoRoot, '.github/workflows/submit-plugin.yml')
const validateWorkflowPath = path.join(repoRoot, '.github/workflows/validate-pr.yml')

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'trusted-author-test-'))
}

function assertBasicYamlWellFormed(filePath) {
  const text = fs.readFileSync(filePath, 'utf8')
  assert.match(text, /^name: .+/m)
  assert.match(text, /^on:/m)
  assert.match(text, /^jobs:/m)
  assert.equal(text.includes('\t'), false, 'YAML must not contain tab indentation')
  assert.equal(text.includes('\r'), false, 'YAML must use LF line endings')
  for (const [index, line] of text.split('\n').entries()) {
    const indent = line.match(/^ */)[0].length
    assert.equal(indent % 2, 0, `line ${index + 1} has odd indentation`)
  }
}

test('normalizeLogin trims, lowercases, and rejects non-strings', () => {
  assert.equal(normalizeLogin('  Yelle233  '), 'yelle233')
  assert.equal(normalizeLogin(''), '')
  assert.equal(normalizeLogin(null), '')
  assert.equal(normalizeLogin(undefined), '')
  assert.equal(normalizeLogin(42), '')
})

test('loadTrustedAuthors loads the repository whitelist containing yelle233', () => {
  const authors = loadTrustedAuthors(path.join(repoRoot, 'trusted-authors.json'))
  assert.equal(authors instanceof Set, true)
  assert.equal(authors.has('yelle233'), true)
})

test('evaluateAutoMerge accepts a trusted issue author and trusted sender', () => {
  const trustedAuthors = new Set(['yelle233'])
  const result = evaluateAutoMerge({
    issueAuthor: 'yelle233',
    eventSender: 'yelle233',
    trustedAuthors
  })
  assert.deepEqual(result, {
    eligible: true,
    reason: 'trusted',
    normalizedAuthor: 'yelle233'
  })
})

test('evaluateAutoMerge compares author and sender case-insensitively', () => {
  const result = evaluateAutoMerge({
    issueAuthor: 'Yelle233',
    eventSender: 'YELLE233',
    trustedAuthors: new Set(['yelle233'])
  })
  assert.equal(result.eligible, true)
  assert.equal(result.normalizedAuthor, 'yelle233')
})

test('evaluateAutoMerge rejects an external issue author', () => {
  const result = evaluateAutoMerge({
    issueAuthor: 'external-user',
    eventSender: 'yelle233',
    trustedAuthors: new Set(['yelle233'])
  })
  assert.equal(result.eligible, false)
  assert.equal(result.reason, 'untrusted-author')
})

test('evaluateAutoMerge rejects a trusted author when sender is external', () => {
  const result = evaluateAutoMerge({
    issueAuthor: 'yelle233',
    eventSender: 'external-user',
    trustedAuthors: new Set(['yelle233'])
  })
  assert.equal(result.eligible, false)
  assert.equal(result.reason, 'untrusted-sender')
})

test('evaluateAutoMerge rejects missing or empty actors', () => {
  const trustedAuthors = new Set(['yelle233'])
  for (const input of [
    { issueAuthor: '', eventSender: 'yelle233' },
    { issueAuthor: 'yelle233', eventSender: '' },
    { issueAuthor: null, eventSender: 'yelle233' },
    { issueAuthor: 'yelle233', eventSender: undefined }
  ]) {
    const result = evaluateAutoMerge({ ...input, trustedAuthors })
    assert.equal(result.eligible, false)
    assert.equal(result.reason, 'missing-actor')
  }
})

test('loadTrustedAuthors rejects invalid schemas and invalid GitHub logins', () => {
  const dir = tempDir()
  const invalidSchema = path.join(dir, 'invalid-schema.json')
  fs.writeFileSync(invalidSchema, JSON.stringify({ authors: 'yelle233' }))
  assert.throws(() => loadTrustedAuthors(invalidSchema), /authors array/)

  const invalidLogin = path.join(dir, 'invalid-login.json')
  fs.writeFileSync(invalidLogin, JSON.stringify({ authors: ['-bad-login'] }))
  assert.throws(() => loadTrustedAuthors(invalidLogin), /Invalid GitHub login/)
})

test('CLI writes is_trusted=true to GITHUB_OUTPUT for trusted actors', () => {
  const dir = tempDir()
  const outputPath = path.join(dir, 'github-output')
  const stdout = execFileSync(process.execPath, [scriptPath], {
    env: {
      ...process.env,
      ISSUE_AUTHOR: 'Yelle233',
      EVENT_SENDER: 'yelle233',
      GITHUB_OUTPUT: outputPath
    },
    encoding: 'utf8'
  })
  assert.match(stdout, /is_trusted=true/)
  const output = fs.readFileSync(outputPath, 'utf8')
  assert.match(output, /(^|\n)is_trusted=true(\n|$)/)
  assert.match(output, /(^|\n)reason=trusted(\n|$)/)
})

test('CLI writes is_trusted=false to GITHUB_OUTPUT for external submissions', () => {
  const dir = tempDir()
  const outputPath = path.join(dir, 'github-output')
  execFileSync(process.execPath, [scriptPath], {
    env: {
      ...process.env,
      ISSUE_AUTHOR: 'external-user',
      EVENT_SENDER: 'external-user',
      GITHUB_OUTPUT: outputPath
    },
    encoding: 'utf8'
  })
  const output = fs.readFileSync(outputPath, 'utf8')
  assert.match(output, /(^|\n)is_trusted=false(\n|$)/)
  assert.match(output, /(^|\n)reason=untrusted-author(\n|$)/)
})

test('CLI --validate succeeds with exit code 0', () => {
  const stdout = execFileSync(process.execPath, [scriptPath, '--validate'], {
    encoding: 'utf8'
  })
  assert.match(stdout, /Trusted authors validation passed \(1 author\(s\)\)/)
})

test('submit-plugin workflow is well-formed and implements trusted auto-merge flow', () => {
  assertBasicYamlWellFormed(submitWorkflowPath)
  const text = fs.readFileSync(submitWorkflowPath, 'utf8')
  assert.match(text, /on:\n  issues:\n    types: \[opened, edited, reopened\]/)
  assert.match(text, /if: contains\(github\.event\.issue\.labels\.\*\.name, 'plugin-submission'\)/)
  assert.match(text, /contents: write/)
  assert.match(text, /pull-requests: write/)
  assert.match(text, /issues: write/)

  const trustIndex = text.indexOf('- name: Check trusted author whitelist')
  const createIndex = text.indexOf('- name: Create Pull Request')
  const autoIndex = text.indexOf('- name: Auto-merge PR for trusted author')
  const manualIndex = text.indexOf('- name: Comment PR link for manual review')
  assert.ok(trustIndex !== -1, 'missing trust check step')
  assert.ok(createIndex !== -1, 'missing create PR step')
  assert.ok(autoIndex !== -1, 'missing auto-merge step')
  assert.ok(manualIndex !== -1, 'missing manual review step')
  assert.ok(trustIndex < createIndex, 'trust check must be immediately before Create Pull Request')
  assert.ok(createIndex < autoIndex, 'auto-merge must follow PR creation')
  assert.ok(autoIndex < manualIndex, 'manual review comment must follow auto-merge step')

  assert.match(text, /id: trust_check/)
  assert.match(text, /ISSUE_AUTHOR: \$\{\{ github\.event\.issue\.user\.login \}\}/)
  assert.match(text, /EVENT_SENDER: \$\{\{ github\.event\.sender\.login \}\}/)
  assert.match(text, /run: node scripts\/check-trusted-author\.mjs/)
  assert.match(text, /if: steps\.trust_check\.outputs\.is_trusted == 'true' && steps\.create_pr\.outputs\.pull-request-number != ''/)
  assert.match(text, /if: steps\.trust_check\.outputs\.is_trusted != 'true' && steps\.create_pr\.outputs\.pull-request-number != ''/)
  assert.match(text, /merge_method: 'squash'/)
  assert.match(text, /attempt < 3/)
  assert.match(text, /deleteRef/)
  assert.match(text, /issues\.update/)
  assert.match(text, /state: 'closed'/)
  assert.match(text, /state_reason: 'completed'/)
  assert.match(text, /白名单作者/)
  assert.match(text, /外部提交，需等待维护者人工审核合并/)
  assert.equal(text.includes("const prUrl = '${{"), false, 'github-script must receive PR URL through env')
})

test('validate-pr workflow is well-formed and validates trusted-authors.json', () => {
  assertBasicYamlWellFormed(validateWorkflowPath)
  const text = fs.readFileSync(validateWorkflowPath, 'utf8')
  assert.match(text, /pull_request:\n    paths:/)
  assert.match(text, /- 'plugins\.json'/)
  assert.match(text, /- 'trusted-authors\.json'/)
  assert.match(text, /- 'scripts\/\*\*'/)
  assert.match(text, /- name: Validate trusted-authors\.json\n        run: node scripts\/check-trusted-author\.mjs --validate/)
  assert.match(text, /run: node scripts\/validate-manifest\.mjs plugins\.json/)
})
