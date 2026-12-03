import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { normalizeRepoInput, validatePluginManifest, validatePluginsList } from './validate-manifest.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT_DIR = path.resolve(__dirname, '..')
const PLUGINS_JSON = path.join(ROOT_DIR, 'plugins.json')

const issueBody = process.env.ISSUE_BODY || ''
const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || ''

function githubHeaders() {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'MoonBeam-Plugins-Submission-Bot'
  }
  if (token) headers.Authorization = `Bearer ${token}`
  return headers
}

/**
 * Parse GitHub Issue Form markdown sections rendered as:
 * ### Heading
 *
 * Value
 */
function parseIssueForm(body) {
  const sections = new Map()
  const lines = body.replace(/\r\n/g, '\n').split('\n')
  let currentKey = null
  let buffer = []

  for (const line of lines) {
    const match = line.match(/^###\s+(.+)$/)
    if (match) {
      if (currentKey !== null) {
        sections.set(currentKey, buffer.join('\n').trim())
      }
      currentKey = match[1].trim()
      buffer = []
    } else if (currentKey !== null) {
      buffer.push(line)
    }
  }
  if (currentKey !== null) {
    sections.set(currentKey, buffer.join('\n').trim())
  }
  return sections
}

function getField(sections, keywords) {
  for (const [heading, value] of sections.entries()) {
    if (keywords.some((kw) => heading.includes(kw))) {
      const cleaned = value.trim()
      if (!cleaned || cleaned === '_No response_') return ''
      return cleaned
    }
  }
  return ''
}

function setOutput(key, value) {
  const outPath = process.env.GITHUB_OUTPUT
  if (!outPath) return
  fs.appendFileSync(outPath, `${key}=${String(value).replace(/\r?\n/g, ' ')}\n`, 'utf8')
}

async function main() {
  const sections = parseIssueForm(issueBody)
  const rawRepo = getField(sections, ['GitHub 仓库', '仓库地址', 'Repository'])
  const rawId = getField(sections, ['插件 ID', 'Plugin ID'])
  const rawSubdir = getField(sections, ['子目录', 'Subdir'])
  const rawTags = getField(sections, ['标签', 'Tags'])

  const repo = normalizeRepoInput(rawRepo)
  if (!repo) {
    throw new Error(`仓库地址 "${rawRepo}" 格式不正确，请填写 owner/repo 或完整 GitHub 仓库链接。`)
  }

  const repoRes = await fetch(`https://api.github.com/repos/${repo}`, { headers: githubHeaders() })
  if (!repoRes.ok) {
    throw new Error(`无法访问 GitHub 仓库 ${repo}（HTTP ${repoRes.status}），请确认仓库为公开仓库。`)
  }
  const repoInfo = await repoRes.json()
  const branch = repoInfo.default_branch || 'main'
  const subdir = rawSubdir.replace(/^\/+|\/+$/g, '')
  const prefix = subdir ? `${subdir}/` : ''

  const manifestUrl = `https://raw.githubusercontent.com/${repo}/${branch}/${prefix}manifest.json`
  const manifestRes = await fetch(manifestUrl, { headers: { 'User-Agent': 'MoonBeam-Plugins-Submission-Bot' } })
  if (!manifestRes.ok) {
    throw new Error(`未能从 ${manifestUrl} 读取到 manifest.json（HTTP ${manifestRes.status}）。`)
  }

  let rawManifest
  try {
    rawManifest = await manifestRes.json()
  } catch {
    throw new Error(`manifest.json 不是合法的 JSON 文件：${manifestUrl}`)
  }

  const validated = validatePluginManifest(rawManifest)
  if (!validated.ok) {
    throw new Error(`manifest.json 校验失败：${validated.error}`)
  }
  const { manifest } = validated
  if (rawId && rawId !== manifest.id) {
    throw new Error(`填写的插件 ID ("${rawId}") 与 manifest.json 中的 id ("${manifest.id}") 不一致。`)
  }

  const mainRel = manifest.main || 'main.js'
  const mainUrl = `https://raw.githubusercontent.com/${repo}/${branch}/${prefix}${mainRel.replace(/^\/+/, '')}`
  const mainRes = await fetch(mainUrl, { method: 'HEAD', headers: { 'User-Agent': 'MoonBeam-Plugins-Submission-Bot' } })
  if (!mainRes.ok) {
    throw new Error(`未在仓库中找到入口文件 ${mainUrl}（HTTP ${mainRes.status}）。`)
  }

  const tags = rawTags
    .split(/[,，\s]+/)
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 5)

  const current = JSON.parse(fs.readFileSync(PLUGINS_JSON, 'utf8'))
  const existing = current.plugins.find(
    (p) =>
      p.id === manifest.id ||
      (normalizeRepoInput(p.repo)?.toLowerCase() === repo.toLowerCase() &&
        (p.subdir || '').replace(/^\/+|\/+$/g, '').toLowerCase() === subdir.toLowerCase())
  )
  if (existing) {
    throw new Error(`该插件已在 plugins.json 中存在（id: ${existing.id}, repo: ${existing.repo}）。如需更新版本，系统会定期自动同步，无需重复提交。`)
  }

  const newEntry = {
    id: manifest.id,
    repo,
    ...(subdir ? { subdir } : {}),
    ...(tags.length > 0 ? { tags } : {})
  }
  current.plugins.push(newEntry)

  const listCheck = validatePluginsList(current)
  if (!listCheck.ok) {
    throw new Error(listCheck.error)
  }

  fs.writeFileSync(PLUGINS_JSON, `${JSON.stringify(current, null, 2)}\n`, 'utf8')
  setOutput('plugin_id', manifest.id)
  setOutput('plugin_name', manifest.name)
  setOutput('plugin_repo', repo)
  console.log(`Added ${manifest.id} (${repo}) to plugins.json`)
}

main().catch((err) => {
  setOutput('error_message', err.message)
  console.error(err.message)
  process.exit(1)
})
