// Context Bar: what is filling my context window?
//   Above the prompt, the window as one stacked bar, a color per category as /context
//   draws them (system prompt, tools, MCP tools, memory files, skills, messages, free),
//   with a legend of tokens and shares and where auto-compaction runs. It refreshes after
//   each turn and a /clear. /context-bar shows or hides it, and the choice is kept across sessions.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Reading, Slice } from '../types'
import { bandsFile, orderRows, parseOrder, stackBands } from './bands'

const MIN_WIDTH = 20 // narrower than this, the bar is not drawn
const SPLIT = '   '
// /context's theme gives several rows the same grey, so each used row gets its own color, in order.
const PALETTE = ['#7aa2f7', '#7dcfff', '#bb9af7', '#9ece6a', '#e0af68', '#f7768e', '#73daca', '#ff9e64', '#c0caf5']
const MESSAGES = '#d97757' // the row that grows, in the accent color
const FREE = '#808080' // a mid grey thin line reads as empty on dark and light themes alike
const BUFFER = '#808080'
const GLYPH = { used: '█', free: '─', buffer: '░' } as const
const BAR_PX = 12 // the bar's height where it is drawn as an SVG

// Held by the host, so the bar survives a hot reload of this file.
const reading = atom({ plugin: 'context-bar', key: 'reading' } as const, null as Reading | null)
const isHidden = atom({ plugin: 'context-bar', key: 'isHidden' } as const, false)

let bandOrder: Promise<string[]> | undefined // read once per session: restart to apply

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const r = await next(e)
    await $.command.register({ name: 'context-bar', description: 'Show or hide the context window bar above the prompt' }).catch(() => {}) // a name Claude Code already has is refused: start anyway
    const hidden = (await $.store.get('isHidden').catch(() => undefined)) === true
    await update($, isHidden, () => hidden)
    void refresh($).catch(() => {})
    return r
  })

  on('turn.complete', async ($, e, next) => {
    const r = await next(e)
    if (!e.agentId) await refresh($).catch(() => {}) // a subagent's turn fills its own window, not this one
    return r
  })

  on('session.compact', async ($, e, next) => {
    const r = await next(e)
    if (!e.agentId && 'messages' in r) void refresh($).catch(() => {}) // a /compact empties the window without a turn ending
    return r
  })

  // A /clear starts a new session with no session.start and no turn yet: read the new window once the
  // end step's time bound has passed (a read still running at it would be aborted).
  on('session.end', async ($, e, next) => {
    const r = await next(e)
    if (e.reason !== 'clear') return r
    await update($, reading, () => null) // the old window is gone
    const hidden = (await $.store.get('isHidden').catch(() => undefined)) === true
    await update($, isHidden, () => hidden) // a hidden bar stays hidden in the new session
    const left = next.budget.remainingMs
    try {
      $.clock.after(Number.isFinite(left) ? left : 0, () => void refresh($).catch(() => {}))
    } catch {
      // no clock: the next turn refreshes
    }
    return r
  })

  on('command.run', { command: 'context-bar' }, async $ => {
    const hidden = await update($, isHidden, h => !h)
    await $.store.set('isHidden', hidden).catch(() => {})
    if (!hidden) await refresh($).catch(() => {})
    return { text: hidden ? 'Context bar hidden. /context-bar shows it again' : 'Context bar on' }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const rest = await next(e) // what other mods and Claude Code draw here stays, drawn above the box so one-row mods stay visible
    const r = await read($, reading)
    if (e.props.hasSurvey || (await read($, isHidden)) || !r) return rest
    const { Box, Text } = $.ui.resolve(e)
    const inner = e.props.bodyColumns - 4 // the border and padding take 4 cells
    if (inner < MIN_WIDTH) return rest

    const head = `${tokens(r.total)} of ${tokens(r.window)}${r.compactsAt ? ` · compacts at ${tokens(r.compactsAt)}` : ''}`
    const pct = ` ${r.percent}% `
    const level = r.compactsAt ? r.total / r.compactsAt : r.total / r.window
    // The desktop and mobile apps draw text in a proportional font, so a bar of glyphs overflows and
    // wraps there: they get the bar as one SVG, stretched to the band's width.
    let bar
    if (e.surface === 'desktop' || e.surface === 'mobile') {
      const { Svg } = $.ui.resolve(e)
      bar = <Svg source={svgBar(r)} alt={`Context window ${r.percent}% full`} height={BAR_PX} />
    } else {
      bar = (
        <Text>
          {cells(r, inner).map(c => (
            <Text color={c.color}>{c.text}</Text>
          ))}
        </Text>
      )
    }
    const mine = (
      <Box flexDirection="column" borderStyle="round" borderColor="inactive" paddingX={1}>
        <Box flexDirection="row" justifyContent="space-between">
          <Text wrap="truncate-end">
            <Text color="#d97757">{'◆ '}</Text>
            <Text bold>context</Text>
          </Text>
          <Text wrap="truncate-start">
            <Text dimColor>{`${head} `}</Text>
            <Text bold color="black" backgroundColor={level >= 0.9 ? 'red' : level >= 0.7 ? 'yellow' : 'green'}>{pct}</Text>
          </Text>
        </Box>
        {bar}
        {legend(r, inner).map(line => (
          <Text wrap="truncate-end">
            {line.map((s, i) => (
              <Text>
                {i > 0 && <Text>{SPLIT}</Text>}
                <Text color={s.color}>{s.kind === 'used' ? '■ ' : `${GLYPH[s.kind]} `}</Text>
                <Text dimColor={s.kind !== 'used'}>{`${s.name} `}</Text>
                <Text bold={s.kind === 'used'}>{tokens(s.tokens)}</Text>
                {s.kind === 'used' && <Text dimColor>{` ${share(s.tokens, r.window)}`}</Text>}
              </Text>
            ))}
          </Text>
        ))}
      </Box>
    )
    return stackBands(rest, 'context-bar', mine, 'below', await (bandOrder ??= readBandOrder($).catch(() => []))) // below what other mods draw, unless the band order says otherwise
  })

  // Claude Code 2.1.323+: the engine stacks each plugin's row; the band order sorts them here.
  on('ui.render', { component: 'AbovePromptList' }, async ($, e, next) => {
    bandOrder ??= readBandOrder($).catch(() => [])
    const rows = orderRows(e.props.rows, await bandOrder)
    return next(rows ? { ...e, props: { ...e.props, rows } } : e)
  })
}

// The band order file, as the claude-code-mods checklist saves it; [] on any error.
async function readBandOrder($: EngineInterface): Promise<string[]> {
  // Where the checklist saves it: os.homedir() is USERPROFILE on Windows (even when HOME is set) and HOME elsewhere.
  const home = (await $.env.get('USERPROFILE')) || (await $.env.get('HOME'))
  const file = bandsFile(await $.env.get('CLAUDE_CONFIG_DIR'), home)
  return file && (await $.fs.exists(file)) ? parseOrder(await $.fs.read(file)) : []
}

// Forgets the cached band order, for tests.
export function resetBandOrder() {
  bandOrder = undefined
}

// Asks the engine for /context's breakdown, estimated locally (no token-count calls).
async function refresh($: EngineInterface) {
  if (await read($, isHidden)) return
  const usage = await $.session.usage({ breakdown: 'summary' })
  const b = usage.context.breakdown
  if (!b || !(b.rawMaxTokens > 0)) return // no window to measure against
  const pct = await $.env.get('CLAUDE_AUTOCOMPACT_PCT_OVERRIDE').catch(() => undefined)
  const pctOverride = pct ? parseFloat(pct) : undefined // parsed as auto-compaction parses it
  await update($, reading, () => toReading(b, pctOverride))
}

// The breakdown's threshold leaves out CLAUDE_AUTOCOMPACT_PCT_OVERRIDE; auto-compaction applies it
// as min(threshold, effective window * pct / 100) when 0 < pct <= 100. The effective window (the
// window less room for output) is what the threshold sits a fixed 13k buffer below.
const AUTOCOMPACT_BUFFER = 13_000
export function compactPoint(threshold: number, pctOverride?: number) {
  if (!(pctOverride !== undefined && pctOverride > 0 && pctOverride <= 100)) return threshold
  return Math.min(threshold, Math.floor((threshold + AUTOCOMPACT_BUFFER) * (pctOverride / 100)))
}

export function toReading(b: {
  categories: { name: string; tokens: number; color: string; kind: string }[]
  totalTokens: number
  rawMaxTokens: number
  percentage: number
  autoCompactThreshold?: number
  isAutoCompactEnabled: boolean
}, pctOverride?: number): Reading {
  const slices: Slice[] = b.categories
    .filter(c => c.kind !== 'deferred' && c.tokens > 0)
    .map(c => ({ name: c.name.toLowerCase(), tokens: c.tokens, color: c.color, kind: c.kind as Slice['kind'] }))
  const order = { used: 0, free: 1, buffer: 2 }
  slices.sort((x, y) => order[x.kind] - order[y.kind]) // stable: used rows keep /context's order
  let next = 0
  for (const s of slices) {
    s.color = s.kind === 'free' ? FREE : s.kind === 'buffer' ? BUFFER : s.name === 'messages' ? MESSAGES : PALETTE[next++ % PALETTE.length]!
  }
  return {
    slices,
    total: b.totalTokens,
    window: b.rawMaxTokens,
    percent: b.percentage,
    compactsAt: b.isAutoCompactEnabled && b.autoCompactThreshold !== undefined
      ? compactPoint(b.autoCompactThreshold, pctOverride)
      : undefined,
  }
}

// The bar as runs of cells: each slice gets its share of `width`, a used one at least one cell.
export function cells(r: Reading, width: number) {
  const sizes = r.slices.map(s => Math.max(s.kind === 'used' ? 1 : 0, Math.round((s.tokens / r.window) * width)))
  // Rounding leaves the sum a few cells off: free space takes the difference first, then the largest slices.
  let diff = width - sizes.reduce((a, n) => a + n, 0)
  const isUsed = (i: number) => r.slices[i]!.kind === 'used'
  const order = r.slices.map((_, i) => i).sort((a, b) => Number(isUsed(a)) - Number(isUsed(b)) || sizes[b]! - sizes[a]!)
  for (const i of order) {
    if (diff === 0) break
    const size = Math.max(isUsed(i) ? 1 : 0, sizes[i]! + diff)
    diff -= size - sizes[i]!
    sizes[i] = size
  }
  return r.slices.map((s, i) => ({ color: s.color, kind: s.kind, text: GLYPH[s.kind].repeat(sizes[i]!) })).filter(c => c.text !== '')
}

// The bar as an SVG: each slice gets its share of the width, a used one at least a sliver. Free
// space is a thin line and the buffer a faint block. Its own width is wider than any band, so it
// fills the band, and it stretches sideways only: the height stays BAR_PX.
export function svgBar(r: Reading) {
  const W = 1000
  const H = BAR_PX
  const sizes = r.slices.map(s => Math.max(s.kind === 'used' ? 3 : 0, (s.tokens / r.window) * W))
  const scale = W / Math.max(1, sizes.reduce((a, n) => a + n, 0)) // the slices always sum to W
  let x = 0
  const parts = r.slices.map((s, i) => {
    const w = sizes[i]! * scale
    const at = x.toFixed(2)
    x += w
    if (s.kind === 'free') return `<rect x="${at}" y="${(H / 2 - 0.75).toFixed(2)}" width="${w.toFixed(2)}" height="1.5" fill="${s.color}"/>`
    if (s.kind === 'buffer') return `<rect x="${at}" y="0" width="${w.toFixed(2)}" height="${H}" fill="${s.color}" fill-opacity="0.35"/>`
    return `<rect x="${at}" y="0" width="${w.toFixed(2)}" height="${H}" fill="${s.color}"/>`
  })
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W * 4}" height="${H}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${parts.join('')}</svg>`
}

// The legend, packed into lines no wider than `width`.
export function legend(r: Reading, width: number) {
  const lines: Slice[][] = [[]]
  let used = 0
  for (const s of r.slices) {
    const size = 2 + s.name.length + 1 + tokens(s.tokens).length + (s.kind === 'used' ? 1 + share(s.tokens, r.window).length : 0)
    const line = lines.at(-1)!
    if (line.length > 0 && used + SPLIT.length + size > width) {
      lines.push([s])
      used = size
    } else {
      used += (line.length > 0 ? SPLIT.length : 0) + size
      line.push(s)
    }
  }
  return lines.filter(l => l.length > 0)
}

export function tokens(n: number) {
  if (n >= 1_000_000) return `${+(n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 1)}M`
  if (n >= 10_000) return `${Math.round(n / 1000)}k`
  if (n >= 1000) return `${+(n / 1000).toFixed(1)}k`
  return String(n)
}

export function share(n: number, window: number) {
  const p = (n / window) * 100
  if (p > 0 && p < 0.1) return '<0.1%'
  return `${p >= 10 ? Math.round(p) : +p.toFixed(1)}%`
}
