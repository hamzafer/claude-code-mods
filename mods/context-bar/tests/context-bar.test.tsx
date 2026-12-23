import { describe, expect, mock, test } from 'claude-code/testing'

import { cells, legend, resetBandOrder, share, svgBar, toReading, tokens } from '../hooks/register'

const BAND = { component: 'AbovePrompt', props: { hasSurvey: false, isWorking: false, maxRows: 20, bodyColumns: 84 } }

// /context's breakdown as the engine hands it over, for a 1M window.
const BREAKDOWN = {
  categories: [
    { name: 'System prompt', tokens: 3_400, color: 'promptBorder', kind: 'used', isDeferred: false },
    { name: 'System tools', tokens: 12_000, color: 'inactive', kind: 'used', isDeferred: false },
    { name: 'MCP tools', tokens: 2_600, color: 'cyan_FOR_SUBAGENTS_ONLY', kind: 'used', isDeferred: false },
    { name: 'MCP tools (deferred)', tokens: 40_000, color: 'inactive', kind: 'deferred', isDeferred: true },
    { name: 'Skills', tokens: 0, color: 'warning', kind: 'used', isDeferred: false },
    { name: 'Messages', tokens: 186_000, color: 'purple_FOR_SUBAGENTS_ONLY', kind: 'used', isDeferred: false },
    { name: 'Autocompact buffer', tokens: 50_000, color: 'inactive', kind: 'buffer', isDeferred: false },
    { name: 'Free space', tokens: 746_000, color: 'promptBorder', kind: 'free', isDeferred: false },
  ],
  totalTokens: 204_000,
  maxTokens: 1_000_000,
  rawMaxTokens: 1_000_000,
  percentage: 20,
  autoCompactThreshold: 950_000,
  isAutoCompactEnabled: true,
  gridRows: [],
  memoryFiles: [],
  mcpTools: [],
  agents: [],
  model: 'opus',
  apiUsage: null,
  autocompactSource: 'model-default',
}

// Stands for the engine beneath the mod.
function engine(on: any, store: Record<string, unknown> = {}, files: Record<string, string> = {}, beneath?: unknown, env: Record<string, string> = { HOME: '/home/me' }) {
  const asked: unknown[] = []
  const reads: string[] = []
  resetBandOrder()
  on('env.get', (_$: any, e: any) => ({ value: env[e.name] }))
  on('fs.exists', (_$: any, e: any) => ({ value: e.path in files }))
  on('fs.read', (_$: any, e: any) => (reads.push(e.path), { value: files[e.path] ?? '' }))
  on('session.start', (_$: any, e: any) => ({ sessionId: 's', cwd: e.cwd }))
  on('command.register', () => ({ value: undefined }))
  on('turn.complete', () => ({ text: '' }))
  on('store.get', (_$: any, e: any) => ({ value: store[e.key] }))
  on('store.set', (_$: any, e: any) => ((store[e.key] = e.value), { value: undefined }))
  on('session.usage', (_$: any, e: any) => {
    asked.push(e)
    return { value: { startedAt: 0, context: { tokens: 204_000, window: 1_000_000, percent: 20, breakdown: BREAKDOWN }, rateLimits: {}, cost: { usd: 0 } } }
  })
  on('ui.render', ($: any, e: any) => beneath ?? $.ui.resolve(e).Text({ children: 'band below' }))
  return { asked, store, reads }
}

const settle = () => new Promise(done => (globalThis as any).setTimeout(done, 20)) // the first refresh runs in the background

describe('context-bar', () => {
  test('helpers', () => {
    expect(tokens(3_400)).toBe('3.4k')
    expect(tokens(186_000)).toBe('186k')
    expect(tokens(1_000_000)).toBe('1M')
    expect(tokens(950)).toBe('950')
    expect(share(3_400, 1_000_000)).toBe('0.3%')
    expect(share(186_000, 1_000_000)).toBe('19%')
    expect(share(494, 1_000_000)).toBe('<0.1%')

    const r = toReading(BREAKDOWN)
    // Deferred and empty rows are left out; used first, then free, then the buffer.
    expect(r.slices.map(s => s.name)).toEqual(['system prompt', 'system tools', 'mcp tools', 'messages', 'free space', 'autocompact buffer'])
    expect(r.compactsAt).toBe(950_000)
    // Every used row has its own color, and none matches free space or the buffer.
    const colors = r.slices.filter(s => s.kind === 'used').map(s => s.color)
    expect(new Set(colors).size).toBe(colors.length)
    expect(cells(r, 80).find(c => c.kind === 'buffer')?.text).toMatch(/^░+$/)
    expect(cells(r, 80).find(c => c.kind === 'free')?.text).toMatch(/^─+$/)

    for (const width of [20, 47, 80, 200]) {
      const bar = cells(r, width)
      expect(bar.reduce((n, c) => n + c.text.length, 0)).toBe(width) // always exactly the width
      expect(bar.filter(c => c.kind === 'used').every(c => c.text.length >= 1)).toBe(true) // a small used slice still shows
    }
    for (const line of legend(r, 40)) {
      const size = line.reduce((n, s, i) => n + (i ? 3 : 0) + 2 + s.name.length + 1 + tokens(s.tokens).length + (s.kind === 'used' ? 1 + share(s.tokens, r.window).length : 0), 0)
      expect(size <= 40 || line.length === 1).toBe(true)
    }
    expect(toReading({ ...BREAKDOWN, isAutoCompactEnabled: false }).compactsAt).toBeUndefined()
    // CLAUDE_AUTOCOMPACT_PCT_OVERRIDE lowers the point, as a share of the effective window (threshold + 13k);
    // out-of-range values are ignored as auto-compaction does.
    expect(toReading(BREAKDOWN, 50).compactsAt).toBe(481_500)
    expect(toReading(BREAKDOWN, 50.5).compactsAt).toBe(486_315)
    expect(toReading(BREAKDOWN, 98).compactsAt).toBe(943_740)
    expect(toReading(BREAKDOWN, 100).compactsAt).toBe(950_000)
    for (const pct of [undefined, NaN, 0, -5, 150]) expect(toReading(BREAKDOWN, pct).compactsAt).toBe(950_000)
  })

  test('draws the bar and legend above the prompt from a summary breakdown', async ($, on) => {
    const { asked } = engine(on)
    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' } as any)
    await settle()
    expect(asked).toEqual([{ breakdown: 'summary' }]) // estimated locally, never the token-count API

    const band = await $.ui.mount({ plugin: 'context-bar', surface: 'terminal', ...BAND } as any)
    expect(await band.find({ type: 'Text', text: /204k of 1M · compacts at 950k/ })).toBeDefined()
    expect(await band.find({ type: 'Text', text: / 20% / })).toBeDefined()
    expect(await band.find({ type: 'Text', text: /^messages $/ })).toBeDefined()
    expect(await band.find({ type: 'Text', text: /^186k$/ })).toBeDefined()
    expect(await band.find({ type: 'Text', text: /mcp tools \(deferred\)/ })).toBeUndefined()
    expect(await band.find({ type: 'Text', text: 'band below' })).toBeDefined() // the band beneath stays
    expect(await band.find({ type: 'Text', text: /^─+$/ })).toBeDefined() // the terminal's bar is glyphs
    expect(await band.find({ type: 'Svg' })).toBeUndefined()
    // the box is the bottom of the stack: what other mods draw sits above it
    const root: any = await band.drawn()
    expect(root.props.key).toBe('bands')
    const kids = root.children as any[]
    expect(kids[0].children).toEqual(['band below'])
    expect(kids[1].props.key).toBe('band:context-bar')
    expect(kids[1].children[0].props.borderStyle).toBe('round')
    await band.unmount()
  })

  test('the SVG bar has one rect per slice and fills its width', () => {
    const r = toReading(BREAKDOWN)
    const svg = svgBar(r)
    const rects = [...svg.matchAll(/<rect x="([\d.]+)"[^>]*? width="([\d.]+)"/g)].map(m => ({ x: parseFloat(m[1]!), width: parseFloat(m[2]!) }))
    expect(rects.length).toBe(r.slices.length)
    expect(rects[0]!.x).toBe(0)
    for (let i = 1; i < rects.length; i++) expect(Math.abs(rects[i]!.x - (rects[i - 1]!.x + rects[i - 1]!.width)) < 0.02).toBe(true) // no gap, no overlap
    const last = rects.at(-1)!
    expect(Math.round(last.x + last.width)).toBe(1000) // the whole viewBox
    expect(rects.every(rect => rect.width > 2)).toBe(true) // a small used slice still shows
    expect(svg).toContain('viewBox="0 0 1000 12"')
    expect(svg).toContain('preserveAspectRatio="none"') // stretches to the band's width
  })

  test('the desktop and mobile apps draw the bar as one SVG, not as glyphs', async ($, on) => {
    engine(on)
    await $.session.start({ surface: 'desktop', isInteractive: true, cwd: '/work' } as any)
    await settle()
    for (const surface of ['desktop', 'mobile']) {
      const band = await $.ui.mount({ plugin: 'context-bar', surface, ...BAND } as any)
      const svg: any = await band.find({ type: 'Svg' })
      expect(svg.props.source).toBe(svgBar(toReading(BREAKDOWN)))
      expect(svg.props.alt).toBe('Context window 20% full')
      expect(await band.find({ type: 'Text', text: /[█─░]{2,}/ })).toBeUndefined() // glyphs overflow and wrap in a proportional font
      expect(await band.find({ type: 'Text', text: /^messages $/ })).toBeDefined() // the header and legend stay text
      await band.unmount()
    }
  })

  test('follows the band order file', async ($, on) => {
    // another band mod drew its column beneath
    const beneath = {
      type: 'Box',
      props: { key: 'bands', flexDirection: 'column' },
      children: [{ type: 'Box', props: { key: 'band:where-am-i' }, children: [{ type: 'Text', children: ['here'] }] }],
    }
    engine(on, {}, { '/home/me/.claude/claude-code-mods/bands.json': '{"order":["context-bar","where-am-i"]}' }, beneath)
    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' } as any)
    await settle()
    const band = await $.ui.mount({ plugin: 'context-bar', surface: 'terminal', ...BAND } as any)
    const root: any = await band.drawn()
    expect(root.children.map((c: any) => c.props.key)).toEqual(['band:context-bar', 'band:where-am-i'])
    await band.unmount()
  })

  test('on Windows reads the order file under USERPROFILE, where the checklist saves it, even with HOME set', async ($, on) => {
    const file = '/profile/me/.claude/claude-code-mods/bands.json'
    const { reads } = engine(on, {}, { [file]: '{"order":["context-bar"]}' }, undefined, { USERPROFILE: '/profile/me', HOME: '/home/me' })
    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' } as any)
    await settle()
    const band = await $.ui.mount({ plugin: 'context-bar', surface: 'terminal', ...BAND } as any)
    await band.drawn()
    await settle()
    expect(reads).toEqual([file])
    await band.unmount()
  })

  test('reads the band order file once per session', async ($, on) => {
    const { reads } = engine(on, {}, { '/home/me/.claude/claude-code-mods/bands.json': '{"order":["context-bar"]}' })
    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' } as any)
    await settle()
    for (let i = 0; i < 2; i++) {
      const band = await $.ui.mount({ plugin: 'context-bar', surface: 'terminal', ...BAND } as any)
      await band.drawn()
      await band.unmount()
    }
    expect(reads).toEqual(['/home/me/.claude/claude-code-mods/bands.json'])
  })

  test('refreshes after a main turn, not after a subagent turn', async ($, on) => {
    const { asked } = engine(on)
    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' } as any)
    await settle()
    await $.turn.complete({ reason: 'answer', answer: 'ok', durationMs: 1, agentId: 'a1' } as any)
    expect(asked.length).toBe(1)
    await $.turn.complete({ reason: 'answer', answer: 'ok', durationMs: 1 } as any)
    expect(asked.length).toBe(2)
  })

  test('refreshes after a compaction', async ($, on) => {
    const { asked } = engine(on)
    on('session.compact', () => ({ messages: [{ role: 'user', text: 'summary', toolUses: [] }] }))
    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' } as any)
    await settle()
    await $.session.compact({ trigger: 'manual', messages: [{ role: 'user', text: 'hi', toolUses: [] }] } as any)
    await settle()
    expect(asked.length).toBe(2)
  })

  test('reads the new window after a /clear, not after an exit', async ($, on) => {
    const { asked } = engine(on)
    const clock = mock.clock(on)
    on('session.end', (_$: any, e: any) => ({ sessionId: e.sessionId }))
    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' } as any)
    await settle()
    expect(asked.length).toBe(1)
    await $.session.end({ reason: 'prompt_input_exit', sessionId: 's', resume: {} } as any)
    await clock.advance(20_000)
    expect(asked.length).toBe(1)
    await $.session.end({ reason: 'clear', sessionId: 's', resume: {} } as any)
    await clock.advance(1)
    await settle()
    expect(asked.length).toBe(1) // not inside the end step's time bound
    await clock.advance(20_000) // past it, whatever the bound
    await settle()
    expect(asked.length).toBe(2)
  })

  test('/context-bar hides and shows it, and remembers the choice', async ($, on) => {
    const { store } = engine(on)
    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' } as any)
    await settle()
    expect((await $.command.run({ command: 'context-bar', args: '' } as any)).text).toMatch(/hidden/)
    expect(store.isHidden).toBe(true)
    let band = await $.ui.mount({ plugin: 'context-bar', surface: 'terminal', ...BAND } as any)
    expect(await band.find({ type: 'Text', text: /of 1M/ })).toBeUndefined()
    await band.unmount()

    expect((await $.command.run({ command: 'context-bar', args: '' } as any)).text).toBe('Context bar on')
    expect(store.isHidden).toBe(false)
    band = await $.ui.mount({ plugin: 'context-bar', surface: 'terminal', ...BAND } as any)
    expect(await band.find({ type: 'Text', text: /of 1M/ })).toBeDefined()
    await band.unmount()
  })

  test('a /clear drops the old window and takes the stored hidden choice', async ($, on) => {
    const { asked, store } = engine(on)
    const clock = mock.clock(on)
    on('session.end', (_$: any, e: any) => ({ sessionId: e.sessionId }))
    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' } as any)
    await settle()
    expect(asked.length).toBe(1)
    store.isHidden = true // hidden since, as another session would store it
    await $.session.end({ reason: 'clear', sessionId: 's', resume: {} } as any)
    let band = await $.ui.mount({ plugin: 'context-bar', surface: 'terminal', ...BAND } as any)
    expect(await band.find({ type: 'Text', text: /of 1M/ })).toBeUndefined() // the old window is gone at once
    await band.unmount()
    await clock.advance(20_000)
    await settle()
    expect(asked.length).toBe(1) // hidden: no read
    band = await $.ui.mount({ plugin: 'context-bar', surface: 'terminal', ...BAND } as any)
    expect(await band.find({ type: 'Text', text: /of 1M/ })).toBeUndefined()
    await band.unmount()
  })

  test('a session that hid it starts hidden', async ($, on) => {
    engine(on, { isHidden: true })
    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' } as any)
    await settle()
    const band = await $.ui.mount({ plugin: 'context-bar', surface: 'terminal', ...BAND } as any)
    expect(await band.find({ type: 'Text', text: /of 1M/ })).toBeUndefined()
    await band.unmount()
  })
})
