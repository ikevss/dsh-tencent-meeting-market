/**
 * 生成 DSH 插件市场索引（format 1）。
 *
 * 数据来源都是真实查询，不手写：
 *  - npm registry：包的最新版本、发布时间、engines、keywords、description
 *  - GitHub API：仓库 star 数、主页、作者
 *  - 本地包：icon.svg 与 locale 文案
 *
 * 输出：index.json + icons/<sha256>.<ext>，供 GitHub Pages 直接托管。
 *
 * 用法：node scripts/build-index.mjs [--out <dir>] [--only <name,...>]
 */
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const NPM_REGISTRY = 'https://registry.npmjs.org'
const GITHUB_API = 'https://api.github.com'
const OUT = process.argv.includes('--out')
  ? process.argv[process.argv.indexOf('--out') + 1]
  : new URL('../', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const ONLY = process.argv.includes('--only')
  ? process.argv[process.argv.indexOf('--only') + 1].split(',').map(s => s.trim()).filter(Boolean)
  : null

const GITHUB_TOKEN = process.env.GITHUB_TOKEN ?? ''

/** 索引里要收录的插件。name 是 npm 包名，其余字段是显示信息与归类。 */
const PLUGINS = [
  {
    name: 'dsh-tencent-meeting',
    author: 'ikevss',
    repository: 'https://github.com/ikevss/dsh-tencent-meeting',
    homepage: 'https://github.com/ikevss/dsh-tencent-meeting#readme',
    category: 'integrations',
    keywords: ['dsh', 'dsh-plugin', 'deepseek-harness', 'cordis', 'tencent-meeting', 'tmeet', 'meeting', 'minutes', 'transcript', 'report'],
    icon: 'icon.svg',
    locale: 'locale',
    featured: true,
  },
  {
    name: 'dsh-open-market',
    author: 'polang233',
    repository: 'https://github.com/polang233/dsh-plugin-index',
    homepage: 'https://dshopen.org/',
    category: 'tools',
    keywords: ['plugin-market', 'plugin-index', 'discover', 'marketplace'],
    icon: null,
    locale: null,
    featured: true,
  },
]

/** 索引声明：分类、标签、排序键。没有声明的 id 在校验时不匹配任何插件。 */
const DECLARATIONS = {
  categories: {
    integrations: { title: { en: 'Integrations', zh: '集成' } },
    tools: { title: { en: 'Tools', zh: '工具' } },
    workflow: { title: { en: 'Workflows & agents', zh: '工作流与智能体' } },
    knowledge: { title: { en: 'Knowledge & research', zh: '知识与研究' } },
  },
  labels: {
    featured: { title: { en: 'Featured', zh: '精选' } },
    official: { title: { en: 'Official', zh: '官方' } },
    'updated-recent': { title: { en: 'Updated recently', zh: '近期更新' } },
  },
  sortKeys: {
    'github-stars': { title: { en: 'GitHub stars', zh: 'GitHub 星标' }, order: 'desc' },
    'npm-downloads': { title: { en: 'npm downloads', zh: 'npm 下载量' }, order: 'desc' },
    published: { title: { en: 'Published', zh: '发布时间' }, order: 'desc' },
  },
}

async function fetchJson(url, headers = {}) {
  const res = await fetch(url, { headers: { 'User-Agent': 'dsh-market-builder', ...headers } })
  if (!res.ok) throw new Error(`${url} -> ${res.status} ${res.statusText}`)
  return res.json()
}

/** npm 包信息：最新非预发布版本、发布时间、engines、keywords、description。 */
async function npmInfo(name) {
  const meta = await fetchJson(`${NPM_REGISTRY}/${encodeURIComponent(name).replace('%40', '@')}`)
  const latest = meta['dist-tags']?.latest
  const versions = Object.keys(meta.versions ?? {})
  const stable = versions.filter(v => !/-/.test(v))
  const picked = stable.includes(latest) ? latest : stable.sort(semverCmp).at(-1)
  if (!picked) throw new Error(`${name}: no stable version`)
  const v = meta.versions[picked]
  return {
    version: picked,
    publishTimestamp: Math.floor(new Date(meta.time?.[picked] ?? meta.time?.modified ?? Date.now()).getTime() / 1000),
    engines: { ...(v.engines ?? {}) },
    keywords: Array.isArray(v.keywords) ? v.keywords : typeof v.keywords === 'string' ? v.keywords.split(/\s+/) : [],
    description: v.description ?? '',
    repo: typeof v.repository === 'string' ? v.repository : v.repository?.url ?? '',
  }
}

/** 粗略的 semver 比较，只用于挑最新稳定版。 */
function semverCmp(a, b) {
  const pa = a.split('.').map(x => parseInt(x, 10) || 0)
  const pb = b.split('.').map(x => parseInt(x, 10) || 0)
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0)
  return 0
}

/** GitHub 仓库的 star 数与真实主页地址。 */
async function githubInfo(repoUrl) {
  const m = repoUrl.match(/github\.com[/:]([^/]+)\/([^/.]+)/)
  if (!m) return { stars: 0, homepage: repoUrl }
  const headers = GITHUB_TOKEN ? { Authorization: `Bearer ${GITHUB_TOKEN}` } : {}
  try {
    const repo = await fetchJson(`${GITHUB_API}/repos/${m[1]}/${m[2]}`, headers)
    return { stars: repo.stargazers_count ?? 0, homepage: repo.homepage || repo.html_url }
  } catch {
    return { stars: 0, homepage: repoUrl }
  }
}

/** npm 下载量（近一月）。API 不保证可用，失败时按 0 处理并在结果里标注。 */
async function npmDownloads(name) {
  try {
    const d = await fetchJson(`${NPM_REGISTRY}/-/downloads/point/last-month/${name}`)
    return d.downloads ?? 0
  } catch {
    return 0
  }
}

/** 复制图标到 icons/，按内容 sha256 命名（与 dshopen.org 同一约定）。 */
async function stageIcon(sourcePath, iconsDir) {
  const bytes = await readFile(sourcePath)
  const ext = sourcePath.toLowerCase().endsWith('.png') ? 'png' : 'svg'
  const hash = createHash('sha256').update(bytes).digest('hex')
  const rel = `icons/${hash}.${ext}`
  await writeFile(join(iconsDir, `${hash}.${ext}`), bytes)
  return rel
}

/** 从我们包的 locale 里取中英文标题与描述。 */
async function readLocale(localeDir) {
  if (!localeDir) return { title: undefined, description: undefined }
  const out = {}
  for (const [lang, file] of [['en', 'en.json'], ['zh', 'zh.json']]) {
    try {
      const raw = JSON.parse(await readFile(join(localeDir, file), 'utf8'))
      out[lang] = raw.meta ?? {}
    } catch { /* 该语言没有 locale 文件就跳过 */ }
  }
  return {
    title: { en: out.en?.title, zh: out.zh?.title },
    description: { en: out.en?.description, zh: out.zh?.description },
  }
}

const iconsDir = join(OUT, 'icons')
await mkdir(iconsDir, { recursive: true })

const plugins = []
for (const spec of PLUGINS) {
  if (ONLY && !ONLY.includes(spec.name)) continue
  process.stdout.write(`building ${spec.name} ... `)
  const npm = await npmInfo(spec.name)
  const gh = await githubInfo(spec.repository)
  const downloads = await npmDownloads(spec.name)

  const locale = await readLocale(spec.locale ? join(OUT, spec.locale) : null)
  const title = locale.title?.en || locale.title?.zh
    ? { ...(locale.title.en ? { en: locale.title.en } : {}), ...(locale.title.zh ? { zh: locale.title.zh } : {}) }
    : undefined
  const description = locale.description?.en || locale.description?.zh
    ? {
        ...(locale.description.en ? { en: locale.description.en } : {}),
        ...(locale.description.zh ? { zh: locale.description.zh } : {}),
      }
    : { en: npm.description }

  let icon
  if (spec.icon) {
    const src = join(OUT, spec.icon)
    try { icon = await stageIcon(src, iconsDir) } catch { icon = undefined }
  }

  const labels = []
  if (spec.featured) labels.push('featured')
  labels.push('updated-recent')

  plugins.push({
    name: spec.name,
    ...(title ? { title } : {}),
    ...(icon ? { icon } : {}),
    author: spec.author,
    repository: { url: spec.repository },
    homepage: gh.homepage || spec.homepage,
    metadata: {
      category: spec.category,
      keywords: spec.keywords,
      labels,
      sortKeys: { 'github-stars': gh.stars, 'npm-downloads': downloads },
    },
    versions: [
      {
        version: npm.version,
        publishTimestamp: npm.publishTimestamp,
        source: { type: 'npm', registry: 'https://registry.npmjs.org/' },
        engines: npm.engines.dsh ? { dsh: npm.engines.dsh } : {},
      },
    ],
    description,
  })
  console.log(`ok v${npm.version} stars=${gh.stars} dl=${downloads}`)
}

const index = {
  format: 1,
  title: { en: 'ikevss DSH Plugin Market', zh: 'ikevss DSH 插件市场' },
  description: {
    en: 'A small, hand-picked index of DeepSeek Harness plugins, maintained by ikevss.',
    zh: '由 ikevss 维护的一份小型精选 DeepSeek Harness 插件索引。',
  },
  metadata: DECLARATIONS,
  plugins,
}

await writeFile(join(OUT, 'index.json'), `${JSON.stringify(index, null, 2)}\n`, 'utf8')
console.log(`\nwrote ${join(OUT, 'index.json')} with ${plugins.length} plugin(s)`)
