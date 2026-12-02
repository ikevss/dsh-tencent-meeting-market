/**
 * 把 ikevss 精选索引注册进 DSH 的插件市场。
 *
 * 与官方 dsh-open-market 的差别只有一个：它指向 dshopen.org 的大市场，本包指向
 * 一份小而精选的索引（腾讯会议在内）。两者可以同时存在，Discover 会分别列出。
 */
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export const name = 'dsh-tencent-meeting-market'

/** 索引地址。GitHub Pages 托管的静态 JSON，DSH 直接读取。 */
export const INDEX_URL = 'https://ikevss.github.io/dsh-tencent-meeting-market/index.json'

/** DSH 里承载「自定义插件市场」的可选 bundle。 */
export const MARKET_BUNDLE = '@deepseek-ai/dsh-experimental-plugin-market-bundle'

const STATE_FILE = '.dsh-tencent-meeting-market.json'

const canonical = url => (URL.canParse(url) ? new URL(url).href : url)

/** 每个 profile 只加一次；用户后来自己删掉了索引，重启也不替他加回来。 */
async function readState(dir) {
  if (!dir) return {}
  try {
    return JSON.parse(await readFile(join(dir, STATE_FILE), 'utf8'))
  } catch {
    return {}
  }
}

async function writeState(dir, patch) {
  if (!dir) return
  const state = { ...await readState(dir), ...patch }
  await writeFile(join(dir, STATE_FILE), `${JSON.stringify(state, null, 2)}\n`)
}

/**
 * 把索引加进已配置的市场源。
 * @returns 'added' | 'present' | 'skipped'
 */
export async function ensureIndex(market, { url = INDEX_URL, dir, force = false } = {}) {
  const seeded = (await readState(dir)).added
  const added = Array.isArray(seeded) ? seeded : []
  if (!force && added.includes(canonical(url))) return 'skipped'
  const current = market.listIndexes().map(source => source.url)
  const present = current.includes(canonical(url))
  if (!present) await market.setIndexes([...current, url])
  if (!added.includes(canonical(url))) await writeState(dir, { added: [...added, canonical(url)] })
  return present ? 'present' : 'added'
}

/** 打开「自定义插件市场」。用户关掉后再打开，才算重新要求设置。 */
export async function ensureMarketBundle(manager, { dir, force = false } = {}) {
  const state = await readState(dir)
  if (!force && state.marketBundle) return 'skipped'
  const bundle = (await manager.listBundles()).find(info => info.name === MARKET_BUNDLE)
  if (!bundle || bundle.availability === 'missing') return 'unavailable'
  let result = 'on'
  if (!bundle.enabled) {
    const change = await manager.setBundleEnabled(MARKET_BUNDLE, true)
    if (change.application === 'failed') throw new Error(change.error?.message ?? `could not enable ${MARKET_BUNDLE}`)
    result = change.application === 'restart-required' ? 'restart' : 'enabled'
  }
  await writeState(dir, { marketBundle: true })
  return result
}

/** 用户在本插件或它的 bundle 上关掉开关时，算作一次明确的关闭。 */
export async function turnedOff(manager) {
  const bundle = (await manager.listBundles()).find(info => info.name === name)
  if (bundle && !bundle.enabled) return true
  const row = (await manager.listPlugins()).find(entry => entry.patchId === name)
  return row?.enabled === false
}

/** 关闭后再打开，重新走一遍设置流程。 */
export async function forgetIfTurnedOff(manager, dir) {
  if (!dir || !await turnedOff(manager)) return false
  await writeState(dir, { added: [], marketBundle: false })
  return true
}

const MESSAGES = {
  unavailable: '当前 DSH 不包含「自定义插件市场」，无法添加精选插件市场。\nThis DSH does not ship Custom plugin markets, so the curated market cannot be added.',
  failed: reason => `精选插件市场设置失败 / Could not set up the curated market: ${reason}`,
  waiting: '已打开「自定义插件市场」，精选插件市场稍后会出现在「插件 → 发现」中。\nCustom plugin markets is on. The curated market will appear in Plugins → Discover in a moment.',
  restart: '已打开「自定义插件市场」，重启 DSH 后精选插件市场会出现在「插件 → 发现」中。\nCustom plugin markets is on. Restart DSH and the curated market will appear in Plugins → Discover.',
  ready: url => `精选插件市场已加入「插件 → 发现」。\nThe curated market is ready in Plugins → Discover.\n${url}`,
}

/** 重新把索引加回去：用户手动删过索引之后，可以再叫回来。 */
export async function openMarket(ctx, { url = INDEX_URL, dir } = {}) {
  const text = MESSAGES
  try {
    let market = ctx.get('pluginMarket')
    if (!market) {
      const manager = ctx.get('pluginManager')
      if (!manager) return { kind: 'error', text: text.unavailable }
      const bundle = await ensureMarketBundle(manager, { dir, force: true })
      if (bundle === 'unavailable') return { kind: 'error', text: text.unavailable }
      market = ctx.get('pluginMarket')
      if (!market) {
        const { added = [] } = await readState(dir)
        await writeState(dir, { added: added.filter(seeded => canonical(seeded) !== canonical(url)) })
        return { kind: 'success', text: bundle === 'restart' ? text.restart : text.waiting }
      }
    }
    await ensureIndex(market, { url, dir, force: true })
    return { kind: 'success', text: text.ready(url) }
  } catch (error) {
    return { kind: 'error', text: text.failed(error?.message ?? String(error)) }
  }
}

export function apply(ctx, config = {}) {
  const url = typeof config?.indexUrl === 'string' && config.indexUrl ? config.indexUrl : INDEX_URL
  const dir = ctx.get?.('profileContext')?.dir
  const logger = ctx.logger?.(name) ?? ctx.logger
  const warn = what => error => logger?.warn?.('Could not %s: %s', what, error?.message ?? String(error))

  ctx.inject(['pluginManager'], scope => {
    const check = () => forgetIfTurnedOff(scope.pluginManager, dir).then(
      async forgot => {
        if (forgot) return logger?.info?.('Switched off; the index will be added again when switched back on')
        const market = scope.ctx?.get?.('pluginMarket') ?? ctx.get('pluginMarket')
        if (market && await ensureIndex(market, { url, dir }) === 'added') {
          logger?.info?.('Added %s to plugin market sources', url)
        }
      },
      warn('read the plugin state'),
    )
    scope.on('plugin-manager/changed', check)
    scope.effect(() => check, 'dsh-tencent-meeting-market: forget on switch-off')
    check()
    ensureMarketBundle(scope.pluginManager, { dir }).then(
      result => {
        if (result === 'enabled') logger?.info?.('Switched on Custom plugin markets')
        if (result === 'restart') logger?.info?.('Switched on Custom plugin markets; it takes effect at the next start')
      },
      warn('switch on Custom plugin markets'),
    )
  })

  ctx.inject(['pluginMarket'], scope => {
    ensureIndex(scope.pluginMarket, { url, dir }).then(
      result => { if (result === 'added') logger?.info?.('Added %s to plugin market sources', url) },
      warn(`add ${url} to plugin market sources`),
    )
  })

  ctx.inject(['commands'], scope => {
    scope.commands.register({
      name: 'tencent-meeting-market',
      description: 'add the curated plugin market to Plugins → Discover / 把精选插件市场加入「发现」',
      handler: () => openMarket(ctx, { url, dir }),
    })
  })
}
