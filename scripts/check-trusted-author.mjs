import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DEFAULT_TRUSTED_AUTHORS_PATH = path.resolve(__dirname, '../trusted-authors.json')
const GITHUB_LOGIN_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/

export function normalizeLogin(login) {
  return typeof login === 'string' ? login.trim().toLowerCase() : ''
}

export function loadTrustedAuthors(filePath = DEFAULT_TRUSTED_AUTHORS_PATH) {
  const data = JSON.parse(fs.readFileSync(filePath, 'utf8'))
  if (!data || typeof data !== 'object' || !Array.isArray(data.authors)) {
    throw new Error('trusted-authors.json must contain an authors array')
  }
  const authors = new Set()
  for (const item of data.authors) {
    const trimmed = typeof item === 'string' ? item.trim() : ''
    if (typeof item !== 'string' || !GITHUB_LOGIN_RE.test(trimmed)) {
      throw new Error(`Invalid GitHub login in trusted-authors.json: ${String(item)}`)
    }
    authors.add(trimmed.toLowerCase())
  }
  return authors
}

export function evaluateAutoMerge({ issueAuthor, eventSender, trustedAuthors }) {
  const normalizedAuthor = normalizeLogin(issueAuthor)
  const normalizedSender = normalizeLogin(eventSender)
  const trusted = trustedAuthors instanceof Set ? trustedAuthors : new Set(trustedAuthors || [])

  if (!normalizedAuthor || !normalizedSender) {
    return { eligible: false, reason: 'missing-actor', normalizedAuthor }
  }
  if (!trusted.has(normalizedAuthor)) {
    return { eligible: false, reason: 'untrusted-author', normalizedAuthor }
  }
  if (!trusted.has(normalizedSender)) {
    return { eligible: false, reason: 'untrusted-sender', normalizedAuthor }
  }
  return { eligible: true, reason: 'trusted', normalizedAuthor }
}

function writeOutput(name, value) {
  if (!process.env.GITHUB_OUTPUT) return
  fs.appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${String(value)}\n`, 'utf8')
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isDirectRun) {
  if (process.argv.includes('--validate')) {
    try {
      const authors = loadTrustedAuthors()
      console.log(`Trusted authors validation passed (${authors.size} author(s))`)
    } catch (error) {
      console.error(`Trusted authors validation failed: ${error instanceof Error ? error.message : String(error)}`)
      process.exit(1)
    }
  } else {
    const trustedAuthors = loadTrustedAuthors()
    const result = evaluateAutoMerge({
      issueAuthor: process.env.ISSUE_AUTHOR || '',
      eventSender: process.env.EVENT_SENDER || '',
      trustedAuthors
    })
    writeOutput('is_trusted', result.eligible ? 'true' : 'false')
    writeOutput('reason', result.reason)
    console.log(`Trusted author check: is_trusted=${result.eligible ? 'true' : 'false'} reason=${result.reason}`)
  }
}
