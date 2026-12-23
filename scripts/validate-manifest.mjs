import fs from 'node:fs'
import path from 'node:path'

export const ALLOWED_PERMISSIONS = new Set([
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
])

export const ALLOWED_CATEGORIES = new Set([
  'functionality',
  'appearance',
  'entertainment',
  'productivity'
])

export const ALLOWED_PLATFORMS = new Set([
  'windows',
  'macos',
  'linux',
  'android'
])

const COVER_EXT_RE = /\.(?:png|jpe?g|webp)$/i

function isSafeRelativeAsset(filePath) {
  if (typeof filePath !== 'string') return false
  const trimmed = filePath.trim()
  if (!trimmed || trimmed.startsWith('/') || trimmed.startsWith('\\')) return false
  if (/^[a-zA-Z]:/.test(trimmed)) return false
  const parts = trimmed.split(/[/\\]+/)
  return parts.every((seg) => seg !== '' && seg !== '.' && seg !== '..')
}

function normalizeRelativeAsset(filePath) {
  return filePath.trim().replace(/\\/g, '/').replace(/^(?:\.\/)+/, '')
}

function filterAllowedKeys(value, allowed) {
  if (!Array.isArray(value)) return []
  const items = []
  for (const entry of value) {
    if (typeof entry === 'string' && allowed.has(entry) && !items.includes(entry)) {
      items.push(entry)
    }
  }
  return items
}

function validateJsonAssetList(raw, field, noun) {
  if (raw === undefined) return { ok: true, items: [] }
  if (!Array.isArray(raw)) {
    return { ok: false, error: `manifest.${field} 必须是相对路径数组` }
  }
  if (raw.length > 16) {
    return { ok: false, error: `manifest.${field} 最多包含 16 个${noun}` }
  }
  const items = []
  for (const item of raw) {
    if (typeof item !== 'string' || !isSafeRelativeAsset(item) || !/\.json$/i.test(item.trim())) {
      return { ok: false, error: `manifest.${field} 只能包含安全的相对 .json 文件路径` }
    }
    const norm = item.trim().replace(/\\/g, '/')
    if (!items.includes(norm)) items.push(norm)
  }
  return { ok: true, items }
}

/**
 * Normalize a GitHub repo input such as:
 * - owner/repo
 * - https://github.com/owner/repo
 * - https://github.com/owner/repo.git
 */
export function normalizeRepoInput(raw) {
  if (typeof raw !== 'string') return null
  let text = raw.trim()
  if (!text) return null
  text = text.replace(/^https?:\/\/(www\.)?github\.com\//i, '')
  text = text.replace(/\.git$/i, '').replace(/\/+$/, '')
  const parts = text.split('/').filter(Boolean)
  if (parts.length < 2) return null
  const [owner, repo] = parts
  if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repo)) {
    return null
  }
  return `${owner}/${repo}`
}

export function validatePluginManifest(raw) {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'manifest.json 必须是合法对象' }
  }
  const id = typeof raw.id === 'string' ? raw.id.trim() : ''
  const name = typeof raw.name === 'string' ? raw.name.trim() : ''
  const version = typeof raw.version === 'string' ? raw.version.trim() : ''
  const description = typeof raw.description === 'string' ? raw.description.trim() : ''
  const author = typeof raw.author === 'string' ? raw.author.trim() : ''

  if (!/^[a-z0-9][a-z0-9-_]{1,62}$/.test(id)) {
    return { ok: false, error: `插件 id "${id}" 不合法（需为 2-63 位小写字母、数字、- 或 _）` }
  }
  if (!name) return { ok: false, error: '插件缺少 name 字段' }
  if (!version) return { ok: false, error: '插件缺少 version 字段' }
  if (!description) return { ok: false, error: '插件缺少 description 字段' }
  if (!author) return { ok: false, error: '插件缺少 author 字段' }

  const permissions = Array.isArray(raw.permissions) ? raw.permissions : []
  for (const perm of permissions) {
    if (!ALLOWED_PERMISSIONS.has(perm)) {
      return { ok: false, error: `未知的插件权限声明: ${String(perm)}` }
    }
  }

  const siteProfilesRes = validateJsonAssetList(raw.siteProfiles, 'siteProfiles', '画像文件')
  if (!siteProfilesRes.ok) return siteProfilesRes
  const siteProfiles = siteProfilesRes.items
  if (siteProfiles.length > 0 && !permissions.includes('sites:profile')) {
    return { ok: false, error: '声明 siteProfiles 时必须在 permissions 中包含 sites:profile' }
  }

  const comicSourcesRes = validateJsonAssetList(raw.comicSources, 'comicSources', '图源文件')
  if (!comicSourcesRes.ok) return comicSourcesRes
  const comicSources = comicSourcesRes.items
  if (comicSources.length > 0 && !permissions.includes('comics:source')) {
    return { ok: false, error: '声明 comicSources 时必须在 permissions 中包含 comics:source' }
  }

  const rawCover = typeof raw.cover === 'string' ? raw.cover.trim() : ''
  const cover = rawCover ? normalizeRelativeAsset(rawCover) : ''
  if (rawCover && (!cover || !isSafeRelativeAsset(cover) || /[:?#%]/.test(cover) || !COVER_EXT_RE.test(cover))) {
    return { ok: false, error: 'manifest.cover 必须是指向 PNG、JPEG 或 WebP 图片的相对路径' }
  }

  const categories = filterAllowedKeys(raw.categories, ALLOWED_CATEGORIES)
  const platforms = filterAllowedKeys(raw.platforms, ALLOWED_PLATFORMS)

  return {
    ok: true,
    manifest: {
      id,
      name,
      version,
      description,
      author,
      ...(typeof raw.minAppVersion === 'string' && raw.minAppVersion.trim()
        ? { minAppVersion: raw.minAppVersion.trim() }
        : {}),
      isDesktopOnly: Boolean(raw.isDesktopOnly),
      main: typeof raw.main === 'string' && raw.main.trim() ? raw.main.trim() : 'main.js',
      ...(typeof raw.styles === 'string' && raw.styles.trim() ? { styles: raw.styles.trim() } : {}),
      ...(siteProfiles.length > 0 ? { siteProfiles } : {}),
      ...(comicSources.length > 0 ? { comicSources } : {}),
      ...(cover ? { cover } : {}),
      ...(categories.length > 0 ? { categories } : {}),
      ...(platforms.length > 0 ? { platforms } : {}),
      permissions,
      ...(typeof raw.homepage === 'string' && raw.homepage.trim()
        ? { homepage: raw.homepage.trim() }
        : {})
    }
  }
}

export function validatePluginsList(data) {
  if (!data || !Array.isArray(data.plugins)) {
    return { ok: false, error: 'plugins.json 必须包含 plugins 数组' }
  }
  const seenIds = new Set()
  const seenRepos = new Set()

  for (let i = 0; i < data.plugins.length; i += 1) {
    const item = data.plugins[i]
    if (!item || typeof item !== 'object') {
      return { ok: false, error: `plugins[${i}] 必须是对象` }
    }
    const repo = normalizeRepoInput(item.repo)
    if (!repo) {
      return { ok: false, error: `plugins[${i}].repo ("${item.repo ?? ''}") 不是合法的 owner/repo` }
    }
    const id = typeof item.id === 'string' ? item.id.trim() : ''
    if (id && !/^[a-z0-9][a-z0-9-_]{1,62}$/.test(id)) {
      return { ok: false, error: `plugins[${i}].id ("${id}") 不合法` }
    }
    if (id) {
      if (seenIds.has(id)) return { ok: false, error: `重复的插件 id: ${id}` }
      seenIds.add(id)
    }
    const subdir = typeof item.subdir === 'string' ? item.subdir.trim().replace(/^\/+|\/+$/g, '') : ''
    const repoKey = `${repo.toLowerCase()}::${subdir.toLowerCase()}`
    if (seenRepos.has(repoKey)) {
      return { ok: false, error: `重复的仓库索引项: ${repo}${subdir ? `/${subdir}` : ''}` }
    }
    seenRepos.add(repoKey)

    if (Array.isArray(item.permissions)) {
      for (const perm of item.permissions) {
        if (!ALLOWED_PERMISSIONS.has(perm)) {
          return { ok: false, error: `plugins[${i}] 包含未识别权限: ${String(perm)}` }
        }
      }
    }
  }

  return { ok: true }
}

if (import.meta.url === `file://${path.resolve(process.argv[1] || '').replace(/\\/g, '/')}` ||
    process.argv[1]?.endsWith('validate-manifest.mjs')) {
  const target = process.argv[2] ? path.resolve(process.argv[2]) : path.resolve('plugins.json')
  if (fs.existsSync(target)) {
    const raw = JSON.parse(fs.readFileSync(target, 'utf8'))
    const result = Array.isArray(raw?.plugins) ? validatePluginsList(raw) : validatePluginManifest(raw)
    if (!result.ok) {
      console.error(`Validation failed: ${result.error}`)
      process.exit(1)
    }
    console.log(`Validation passed: ${target}`)
  }
}
