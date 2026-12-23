import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { normalizeRepoInput, validatePluginManifest, validatePluginsList } from './validate-manifest.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT_DIR = path.resolve(__dirname, '..')
const PLUGINS_JSON = path.join(ROOT_DIR, 'plugins.json')
const REGISTRY_JSON = path.join(ROOT_DIR, 'registry.json')

const checkOnly = process.argv.includes('--check-only')
const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || ''

function githubHeaders(accept = 'application/vnd.github+json') {
  const headers = {
    Accept: accept,
    'User-Agent': 'MoonBeam-Plugins-Registry-Bot'
  }
  if (token) headers.Authorization = `Bearer ${token}`
  return headers
}

async function fetchJson(url) {
  const res = await fetch(url, { headers: githubHeaders() })
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for ${url}`)
  }
  return res.json()
}

async function urlExists(url) {
  const res = await fetch(url, {
    method: 'HEAD',
    headers: { 'User-Agent': 'MoonBeam-Plugins-Registry-Bot' }
  })
  return res.ok
}

function buildRawUrl(repo, branch, subdir, file) {
  const cleanSubdir = subdir ? `${subdir.replace(/^\/+|\/+$/g, '')}/` : ''
  const cleanFile = String(file).replace(/^\/+/, '')
  return `https://raw.githubusercontent.com/${repo}/${branch}/${cleanSubdir}${cleanFile}`
}

async function resolvePluginEntry(sourceEntry, prevById) {
  const repo = normalizeRepoInput(sourceEntry.repo)
  if (!repo) throw new Error(`Invalid repo: ${sourceEntry.repo}`)

  const subdir =
    typeof sourceEntry.subdir === 'string' ? sourceEntry.subdir.trim().replace(/^\/+|\/+$/g, '') : ''
  const prev = sourceEntry.id ? prevById.get(sourceEntry.id) : undefined

  let repoInfo = null
  try {
    repoInfo = await fetchJson(`https://api.github.com/repos/${repo}`)
  } catch (err) {
    console.warn(`[warn] Failed to query GitHub repo ${repo}: ${err.message}`)
  }

  const branch =
    (typeof sourceEntry.branch === 'string' && sourceEntry.branch.trim()) ||
    repoInfo?.default_branch ||
    prev?.branch ||
    'main'

  const stars = typeof repoInfo?.stargazers_count === 'number' ? repoInfo.stargazers_count : prev?.stars ?? 0
  const updatedAt = repoInfo?.pushed_at || prev?.updatedAt || undefined

  let zipUrl = typeof sourceEntry.zipUrl === 'string' ? sourceEntry.zipUrl.trim() : undefined
  if (!zipUrl && !sourceEntry.bundledExampleId) {
    try {
      const release = await fetchJson(`https://api.github.com/repos/${repo}/releases/latest`)
      const assets = Array.isArray(release.assets) ? release.assets : []
      const zipAsset =
        (sourceEntry.zipAssetName &&
          assets.find((a) => a.name === sourceEntry.zipAssetName)) ||
        assets.find((a) => typeof a.name === 'string' && a.name.toLowerCase().endsWith('.zip'))
      if (zipAsset?.browser_download_url) {
        zipUrl = zipAsset.browser_download_url
      }
    } catch {
      // No GitHub release yet; raw manifestUrl + mainUrl or zipball can still be used.
    }
  }

  const manifestUrl = buildRawUrl(repo, branch, subdir, 'manifest.json')
  let remoteManifest = null
  try {
    const rawManifest = await fetchJson(manifestUrl)
    const validated = validatePluginManifest(rawManifest)
    if (!validated.ok) {
      throw new Error(`Invalid remote manifest for ${repo}: ${validated.error}`)
    }
    remoteManifest = validated.manifest
  } catch (err) {
    if (sourceEntry.bundledExampleId) {
      console.warn(`[warn] Using inline metadata for bundled example ${sourceEntry.id}: ${err.message}`)
    } else if (prev && !checkOnly) {
      console.warn(`[warn] Using previous registry entry for ${repo}: ${err.message}`)
    } else if (checkOnly) {
      throw err
    }
  }

  const id = remoteManifest?.id || sourceEntry.id
  const name = sourceEntry.name || remoteManifest?.name || prev?.name
  const version = remoteManifest?.version || sourceEntry.version || prev?.version || '1.0.0'
  const description = sourceEntry.description || remoteManifest?.description || prev?.description
  const author = sourceEntry.author || remoteManifest?.author || prev?.author || repo.split('/')[0]
  const minAppVersion = remoteManifest?.minAppVersion || sourceEntry.minAppVersion || prev?.minAppVersion
  const isDesktopOnly =
    typeof remoteManifest?.isDesktopOnly === 'boolean'
      ? remoteManifest.isDesktopOnly
      : Boolean(sourceEntry.isDesktopOnly)
  const permissions = remoteManifest?.permissions || sourceEntry.permissions || prev?.permissions || []

  if (!id || !name || !description) {
    throw new Error(`Plugin entry for ${repo} missing required fields (id/name/description)`)
  }

  const mainRel = remoteManifest?.main || 'main.js'
  const mainUrl = buildRawUrl(repo, branch, subdir, mainRel)
  let stylesUrl
  if (remoteManifest?.styles) {
    const candidateStyles = buildRawUrl(repo, branch, subdir, remoteManifest.styles)
    try {
      if (await urlExists(candidateStyles)) stylesUrl = candidateStyles
    } catch {
      // ignore styles check failure
    }
  }

  const categories =
    (Array.isArray(remoteManifest?.categories) && remoteManifest.categories.length > 0
      ? remoteManifest.categories
      : undefined) ||
    (Array.isArray(sourceEntry.categories) && sourceEntry.categories.length > 0
      ? sourceEntry.categories
      : undefined) ||
    (Array.isArray(prev?.categories) && prev.categories.length > 0 ? prev.categories : undefined)
  const platforms =
    (Array.isArray(remoteManifest?.platforms) && remoteManifest.platforms.length > 0
      ? remoteManifest.platforms
      : undefined) ||
    (Array.isArray(sourceEntry.platforms) && sourceEntry.platforms.length > 0
      ? sourceEntry.platforms
      : undefined) ||
    (Array.isArray(prev?.platforms) && prev.platforms.length > 0 ? prev.platforms : undefined)

  let coverUrl =
    typeof sourceEntry.coverUrl === 'string' && /^https:\/\//i.test(sourceEntry.coverUrl.trim())
      ? sourceEntry.coverUrl.trim()
      : undefined
  if (!coverUrl && remoteManifest?.cover) {
    const candidateCover = buildRawUrl(repo, branch, subdir, remoteManifest.cover)
    try {
      if (await urlExists(candidateCover)) coverUrl = candidateCover
    } catch {
      // ignore cover check failure
    }
  }
  if (!coverUrl && typeof prev?.coverUrl === 'string' && /^https:\/\//i.test(prev.coverUrl.trim())) {
    coverUrl = prev.coverUrl.trim()
  }

  const tags = Array.isArray(sourceEntry.tags)
    ? sourceEntry.tags.filter((t) => typeof t === 'string' && t.trim()).map((t) => t.trim())
    : prev?.tags

  return {
    id,
    name,
    version,
    description,
    author,
    repo,
    ...(minAppVersion ? { minAppVersion } : {}),
    isDesktopOnly,
    permissions,
    ...(categories ? { categories } : {}),
    ...(platforms ? { platforms } : {}),
    homepage:
      sourceEntry.homepage ||
      remoteManifest?.homepage ||
      `https://github.com/${repo}${subdir ? `/tree/${branch}/${subdir}` : ''}`,
    ...(zipUrl ? { zipUrl } : {}),
    manifestUrl,
    mainUrl,
    ...(stylesUrl ? { stylesUrl } : {}),
    ...(coverUrl ? { coverUrl } : {}),
    ...(sourceEntry.bundledExampleId ? { bundledExampleId: sourceEntry.bundledExampleId } : {}),
    stars,
    ...(updatedAt ? { updatedAt } : {}),
    ...(tags && tags.length > 0 ? { tags } : {})
  }
}

async function main() {
  const source = JSON.parse(fs.readFileSync(PLUGINS_JSON, 'utf8'))
  const listValidation = validatePluginsList(source)
  if (!listValidation.ok) {
    throw new Error(listValidation.error)
  }

  const prevById = new Map()
  if (fs.existsSync(REGISTRY_JSON)) {
    try {
      const prev = JSON.parse(fs.readFileSync(REGISTRY_JSON, 'utf8'))
      for (const item of prev?.plugins || []) {
        if (item?.id) prevById.set(item.id, item)
      }
    } catch {
      // ignore invalid previous registry
    }
  }

  const resolved = []
  for (const entry of source.plugins) {
    resolved.push(await resolvePluginEntry(entry, prevById))
  }

  // Official bundled example first, then sort by GitHub stars descending
  resolved.sort((a, b) => {
    const aOfficial = a.bundledExampleId ? 1 : 0
    const bOfficial = b.bundledExampleId ? 1 : 0
    if (aOfficial !== bOfficial) return bOfficial - aOfficial
    return (b.stars || 0) - (a.stars || 0)
  })

  if (checkOnly) {
    console.log(`Checked ${resolved.length} plugin(s) successfully.`)
    return
  }

  const output = {
    version: 1,
    updatedAt: new Date().toISOString().slice(0, 10),
    source: 'https://github.com/yelle233/MoonBeam-Plugins',
    plugins: resolved
  }

  fs.writeFileSync(REGISTRY_JSON, `${JSON.stringify(output, null, 2)}\n`, 'utf8')
  console.log(`Generated registry.json with ${resolved.length} plugin(s).`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
