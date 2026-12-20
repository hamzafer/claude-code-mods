// Mission Control: /mission opens a pane with two views of the current turn.
//   who  · the main loop, its subagents and every tool call they make, live
//   code · a rendered map of the files Claude reads and edits, the imports between
//          them, a glow on what it touches right now, and one line on each change
// A band line sums it up while Claude works.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, Timer } from 'claude-code'

import type { MapFile, MissionNode } from '../types'
import { importsOf, page, svg, textMap } from './map'
import { label, lines, summary } from './tree'
import { bandsFile, orderRows, parseOrder, stackBands } from './bands'

const PANE = 'mission-control'
// The first of these that exists draws the code map: Chrome on macOS, then Linux builds.
const CHROMES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium-browser',
  '/usr/bin/chromium',
]
const MAX_NODES = 300
const MAX_FILES = 14
const BAND_AFTER_MS = 30_000 // the band stays this long after a turn ends
// Tools that are Claude Code's own bookkeeping, not work: kept out of the tree.
const INTERNAL = new Set(['SubagentHandback', 'ToolSearch', 'TaskCreate', 'TaskUpdate', 'TaskGet', 'TaskList'])
// Files that belong on a code map: source, config and docs, not images or binaries.
export const CODE_FILE = /\.(tsx?|jsx?|mjs|cjs|py|go|rs|rb|java|kt|swift|c|h|cc|cpp|hpp|cs|php|vue|svelte|css|scss|html|md|mdx|json|ya?ml|toml|sh|sql|lua|ex|exs)$/i

// Held by the host, so a hot reload keeps the picture.
const nodes = atom({ plugin: 'mission-control', key: 'nodes' } as const, [] as MissionNode[])
const files = atom({ plugin: 'mission-control', key: 'files' } as const, [] as MapFile[])
const view = atom({ plugin: 'mission-control', key: 'view' } as const, 'who' as 'who' | 'code')
const frame = atom({ plugin: 'mission-control', key: 'frame' } as const, null as { file: string; n: number } | null)
const turn = atom({ plugin: 'mission-control', key: 'turn' } as const, 0)
const now = atom({ plugin: 'mission-control', key: 'now' } as const, 0)

// Drawing bookkeeping; a reload starts it over.
const draw = { size: { columns: 100, rows: 30 }, pending: false, dirty: false, n: 0, error: '', isPageOpen: false }
const changes = new Map<string, string[]>() // path → this turn's edits, for the one-line "why"
const MAX_CHANGES = 5 // the first edit and the latest few per file are enough for the "why"
// No Windows terminal draws pictures: there the map is lines in the pane and a page in the browser.
let isWindows = false
// WSL runs Linux but draws in a Windows terminal, which shows no pictures either, and its
// browser is the Windows one. Its paths stay POSIX, so only the drawing side changes.
let isWsl = false
// Neither host draws pictures in its terminal: the map is lines in the pane, and a page in the browser.
const isTextMap = () => isWindows || isWsl

// Under the cap, the oldest tool calls go first; main and the agents always stay.
export function cap(list: MissionNode[]) {
  if (list.length <= MAX_NODES) return list
  const tools = list.filter(n => n.kind === 'tool')
  const room = Math.max(0, MAX_NODES - (list.length - tools.length))
  const keep = new Set(room === 0 ? [] : tools.slice(-room))
  return list.filter(n => n.kind !== 'tool' || keep.has(n))
}

// The first `max` characters, cut at a word.
function words(text: string, max: number) {
  const t = text.replace(/\s+/g, ' ').trim()
  if (t.length <= max) return t
  const cut = t.lastIndexOf(' ', max)
  return `${t.slice(0, cut > max * 0.5 ? cut : max)}…`
}

let bandOrder: Promise<string[]> | undefined // read once per session: restart to apply

export const register: Register = on => {
  let timer: Timer | undefined // one clock, even if session.start fires again

  on('session.start', async ($, e, next) => {
    const r = await next(e)
    isWindows = (await $.env.get('OS')) === 'Windows_NT'
    isWsl = !isWindows && (await isWslHost($))
    await $.command.register({ name: 'mission', description: 'Open the live map of agents and tool calls; /mission code opens the code map', argumentHint: '[who|code]' }).catch(() => {})
    timer?.cancel()
    timer = $.clock.every(1000, () => {
      void (async () => {
        const busy = (await read($, nodes)).some(n => n.status === 'running')
        if (busy) await update($, now, () => Date.now())
      })().catch(() => {})
    })
    return r
  })

  on('turn.start', async ($, e, next) => {
    const t = (await read($, turn)) + 1
    await update($, turn, () => t)
    changes.clear()
    const main: MissionNode = { id: 'main', parent: null, kind: 'main', label: `main · ${words(e.text, 50)}`, family: 'main', status: 'running', start: Date.now() }
    // A background agent still running from the last turn carries over, with its open calls.
    await update($, nodes, list => {
      const agents = list.filter(n => n.kind === 'agent' && n.status === 'running').map(a => ({ ...a, parent: 'main' }))
      const ids = new Set(agents.map(a => a.id))
      const open = list.filter(n => n.kind === 'tool' && n.status === 'running' && ids.has(n.parent ?? ''))
      return [main, ...agents, ...open]
    })
    return next(e)
  })

  on('agent.spawn', async ($, e, next) => {
    const r = await next(e)
    if (r.agentId) {
      const id = r.agentId
      const agent: MissionNode = { id, parent: e.parentAgentId ?? 'main', kind: 'agent', label: e.description || e.subagentType, family: 'agent', status: 'running', start: Date.now() }
      await update($, nodes, list => cap([...list, agent]))
    }
    return r
  })

  on('tool.call', async ($, e, next) => {
    if (e.tool === 'Agent') return next(e) // its subagent shows up through agent.spawn
    if (INTERNAL.has(e.tool)) return next(e) // bookkeeping, not work a person would follow
    const args = e as unknown as Record<string, unknown>
    const { label: text, family } = label(args)
    const id = e.tool_use_id
    await update($, nodes, list => {
      // A call from an agent this tree does not know hangs off main rather than nowhere.
      const parent = e.agentId && list.some(n => n.id === e.agentId) ? e.agentId : 'main'
      return cap([...list, { id, parent, kind: 'tool', label: text, family, status: 'running', start: Date.now() }])
    })
    const raw = typeof args.file_path === 'string' ? args.file_path : undefined
    const path = raw && isWindows ? raw.replace(/\\/g, '/') : raw // one separator, so names and imports resolve
    if (path) await touch($, path, e.tool === 'Read' ? 'read' : e.tool === 'Write' ? 'write' : e.tool === 'Edit' ? 'edit' : 'search', false)

    let failed = true
    let r: Awaited<ReturnType<typeof next>>
    try {
      r = await next(e)
      failed = r.deny !== undefined || r.isError === true
    } finally {
      await update($, nodes, list => list.map(n => (n.id === id ? { ...n, status: failed ? 'failed' : 'done', end: Date.now() } : n)))
    }
    if (path && !failed && (e.tool === 'Edit' || e.tool === 'Write')) {
      const what = e.tool === 'Edit' ? `- ${String(args.old_string ?? '').slice(0, 300)}\n+ ${String(args.new_string ?? '').slice(0, 300)}` : `wrote ${String(args.content ?? '').slice(0, 400)}`
      const list = [...(changes.get(path) ?? []), what]
      changes.set(path, list.length > MAX_CHANGES ? [list[0]!, ...list.slice(1 - MAX_CHANGES)] : list) // the first edit and the latest few
      await touch($, path, e.tool === 'Edit' ? 'edit' : 'write', true)
    }
    return r
  })

  on('turn.complete', async ($, e, next) => {
    const r = await next(e)
    const id = e.agentId ?? 'main'
    const failed = e.reason === 'error' || e.reason === 'aborted'
    const isMain = !e.agentId
    // The main turn ending closes everything it left marked running, so the clock can rest.
    await update($, nodes, list => {
      // Only main's own leftovers: a background agent still running keeps its open calls.
      const live = new Set(list.filter(n => n.kind === 'agent' && n.status === 'running' && n.id !== id).map(n => n.id))
      const close = (n: MissionNode) => n.id === id || (isMain && n.kind === 'tool' && !live.has(n.parent ?? ''))
      return list.map(n => (close(n) && n.status === 'running' ? { ...n, status: failed ? 'failed' : 'done', end: Date.now() } : n))
    })
    if (isMain) {
      const t = await read($, turn)
      void explain($, t, new Map(changes)).catch(() => {}) // in the background, so the turn ends at once
    }
    return r
  })

  on('command.run', { command: 'mission' }, async ($, e) => {
    const arg = e.args.trim().toLowerCase()
    if (arg === 'code' || arg === 'who') await update($, view, () => arg)
    await $.ui.open({ id: PANE, title: 'Mission Control', focus: true })
    void renderSoon($).catch(() => {})
    const s = summary(await read($, nodes))
    return { text: `Mission Control: ${s.agents} agents · ${s.tools} tool calls · ${(await read($, files)).length} files. w: who · c: code · q: close` }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    await read($, now) // subscribes the pane to the clock
    const v = await read($, view)
    const rows = Math.max(6, (e.props.scroll?.bodyRows ?? 30) - 3)
    const columns = Math.max(20, e.props.bodyColumns)
    const head = (
      <Box flexDirection="row" gap={1}>
        <Button key="who" label="Who" hotkey="w" variant={v === 'who' ? 'primary' : undefined} onPress={() => update($, view, () => 'who')} />
        <Button key="code" label="Code" hotkey="c" variant={v === 'code' ? 'primary' : undefined} onPress={() => void setCode($).catch(() => {})} />
        {v === 'code' && isTextMap() && <Button key="open" label="Browser" hotkey="b" onPress={() => void openPage($).catch(() => {})} />}
        <Button key="close" label="Close" hotkey="q" role="dismiss" onPress={() => $.ui.close({ id: PANE })} />
      </Box>
    )

    if (v === 'code') {
      if (e.surface !== 'terminal') {
        return (
          <Box flexDirection="column">
            {head}
            <Text dimColor>The code map draws in the terminal.</Text>
          </Box>
        )
      }
      if (isTextMap()) {
        const t = await read($, turn)
        const list = await read($, files)
        const map = textMap(list, { at: Date.now(), turn: t, columns })
        const changed = list.filter(f => f.changedTurn === t && t > 0).length
        // The tree takes what room is left; the loose files keep their line at the bottom.
        const room = rows - 1 - (map.loose.length ? 2 : 0)
        return (
          <Box flexDirection="column">
            {head}
            <Text dimColor>{`${list.length} files · ${changed} changed · b: the drawn map in your browser`}</Text>
            {draw.error !== '' && <Text color="red">{draw.error}</Text>}
            {list.length === 0 && <Text dimColor>Files Claude reads or edits show up here.</Text>}
            {map.rows.slice(0, room).map(r => (
              <Text wrap="truncate-end">
                {r.lead !== '' && <Text dimColor>{r.lead}</Text>}
                {r.mark !== '' && <Text color={r.tone === 'read' ? 'blue' : r.tone === 'edit' ? 'yellow' : r.tone === 'changed' ? 'green' : undefined} dimColor={r.tone === 'dim'}>{`${r.mark} `}</Text>}
                {r.title !== '' && <Text bold={r.tone !== 'dim'}>{r.title}</Text>}
                {r.note !== '' && <Text dimColor>{r.note}</Text>}
              </Text>
            ))}
            {map.loose.length > 0 && <Text> </Text>}
            {map.loose.length > 0 && <Text wrap="truncate-end" dimColor>{`not linked  ${map.loose.map(title => `· ${title}`).join('  ')}`}</Text>}
          </Box>
        )
      }
      const { Image } = $.ui.resolve(e)
      // A fixed 16:10 shape from the pane's width: lines coming and going above the prompt
      // change the pane's height, and must not resize (and jolt) the picture.
      const imageRows = Math.min(rows, Math.round(columns * 0.3))
      if (draw.size.columns !== columns || draw.size.rows !== imageRows) {
        draw.size = { columns, rows: imageRows }
        void renderSoon($).catch(() => {})
      }
      const f = await read($, frame)
      return (
        <Box flexDirection="column">
          {head}
          {f ? (
            <Image key="map" source={{ file: f.file, format: 'png', generation: f.n }} columns={draw.size.columns} rows={draw.size.rows} alt="Code map" />
          ) : (
            <Text dimColor>{draw.error || 'Drawing the code map…'}</Text>
          )}
        </Box>
      )
    }

    const at = Date.now()
    const ls = lines(await read($, nodes), at)
    const s = summary(await read($, nodes))
    return (
      <Box flexDirection="column">
        {head}
        <Text dimColor>{`${s.agents} agents (${s.running} running) · ${s.tools} tool calls${s.failed ? ` · ${s.failed} failed` : ''}`}</Text>
        {ls.length === 0 && <Text dimColor>Nothing yet. Start a task and watch it fill in.</Text>}
        {ls.slice(-rows + 1).map(l => (
          <Text wrap="truncate-end">
            <Text dimColor>{l.prefix}</Text>
            <Text color={l.status === 'running' ? 'yellow' : l.status === 'failed' ? 'red' : l.node.kind === 'tool' ? undefined : 'green'} bold={l.node.kind !== 'tool'} dimColor={l.status === 'done' && l.node.kind === 'tool'}>
              {l.text}
            </Text>
          </Text>
        ))}
      </Box>
    )
  })

  // The band: one summary line while Claude works, and for a short while after.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const rest = await next(e) // what other mods and Claude Code draw here stays
    const list = await read($, nodes)
    const main = list.find(n => n.kind === 'main')
    const s = summary(list)
    const isRecent = main !== undefined && (main.status === 'running' || Date.now() - (main.end ?? 0) < BAND_AFTER_MS)
    if (e.props.hasSurvey || !isRecent || s.tools + s.agents === 0) return rest
    const t = await read($, turn)
    const edited = (await read($, files)).filter(f => f.changedTurn === t).length
    const { Text } = $.ui.resolve(e)
    const mine = (
      <Text wrap="truncate-end">
        <Text color="blue" bold>{' ◈ mission: '}</Text>
        <Text>{`${s.agents ? `${s.running}/${s.agents} agents · ` : ''}${s.tools} tools${s.failed ? ` · ${s.failed} failed` : ''}${edited ? ` · ${edited} files changed` : ''}`}</Text>
        <Text dimColor>{'  ·  /mission'}</Text>
      </Text>
    )
    return stackBands(rest, 'mission-control', mine, 'above', await (bandOrder ??= readBandOrder($).catch(() => []))) // above what other mods draw, unless the band order says otherwise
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

async function setCode($: EngineInterface) {
  await update($, view, () => 'code')
  await renderSoon($)
}

// Notes a file Claude touched, with the relative imports it has.
async function touch($: EngineInterface, path: string, act: MapFile['act'], isChange: boolean) {
  if (!CODE_FILE.test(path)) return // an image, a PDF, a lockfile: not code to map
  const t = await read($, turn)
  const text = await $.fs.read(path).catch(() => '')
  const imports = typeof text === 'string' ? importsOf(path, text.slice(0, 200_000)) : [] // imports sit near the top
  await update($, files, list => {
    const old = list.find(f => f.path === path)
    const next: MapFile = { path, act, at: Date.now(), changedTurn: isChange ? t : (old?.changedTurn ?? 0), imports: imports.length ? imports : (old?.imports ?? []), why: isChange ? undefined : old?.why }
    return [...list.filter(f => f.path !== path), next].sort((a, b) => b.at - a.at).slice(0, MAX_FILES)
  })
  await renderSoon($)
  $.clock.after(5500, () => {
    void renderSoon($).catch(() => {}) // again once the glow has faded
    // The text map has no picture to redraw, and the clock rests between turns: nudge the
    // pane, so "editing now" fades with the glow instead of staying until the next change.
    if (isTextMap()) void update($, now, () => Date.now()).catch(() => {})
  })
}

// One plain line per changed file, from what changed this turn.
async function explain($: EngineInterface, forTurn: number, edits: Map<string, string[]>) {
  if (edits.size === 0) return
  const paths = [...edits.keys()]
  const plain = (t: string) => t.replace(/[<>"]/g, ' ')
  const body = paths.map((p, i) => `<file n="${i + 1}" name="${plain(p.split('/').slice(-2).join('/'))}">\n${plain((edits.get(p) ?? []).join('\n').slice(0, 1500))}\n</file>`).join('\n')
  const r = await $.model.complete({
    model: 'haiku',
    maxTokens: 400,
    system: 'For each file, say in plain words what changed, at most 60 characters, no em dashes. Reply with a JSON array of strings only, one per file, in the same order.',
    prompt: `${body}\n\nReply with the JSON array only: ${paths.length} strings.`,
  })
  if (!r.isAnswered) return
  let whys: unknown
  try {
    whys = JSON.parse(r.text.slice(r.text.indexOf('['), r.text.lastIndexOf(']') + 1))
  } catch {
    return
  }
  if (!Array.isArray(whys)) return
  // By position, so nothing has to match a path the model may have rewritten.
  const byPath = new Map(paths.map((p, i) => [p, typeof whys[i] === 'string' ? (whys[i] as string).replace(/\s*—\s*/g, ', ').slice(0, 80) : undefined]))
  // A slow answer from an earlier turn must not label this turn's changes.
  if ((await read($, turn)) !== forTurn) return
  await update($, files, list => list.map(f => (byPath.get(f.path) && f.changedTurn === forTurn ? { ...f, why: byPath.get(f.path) } : f)))
  await renderSoon($)
}

// Draws the code map at most about once a second, only while someone looks at it.
async function renderSoon($: EngineInterface) {
  if (draw.pending) {
    draw.dirty = true // drawing now: draw once more when it is done
    return
  }
  if (isTextMap()) {
    if (!draw.isPageOpen) return // the browser page is the picture, kept fresh once opened
  } else {
    if ((await read($, view)) !== 'code') return
    const isUp = (await $.ui.panes()).some(p => p.id === PANE && p.isPlaced)
    if (!isUp) return
  }
  draw.pending = true
  draw.dirty = false
  $.clock.after(700, () => {
    void (isTextMap() ? refreshPage($) : renderMap($))
      .catch(() => {})
      .finally(() => {
        draw.pending = false // only now: two Chromes must never share the profile
        if (draw.dirty) void renderSoon($).catch(() => {})
      })
  })
}

async function renderMap($: EngineInterface) {
  let chrome = ''
  for (const path of CHROMES) {
    if (await $.fs.exists(path)) {
      chrome = path
      break
    }
  }
  if (!chrome) {
    draw.error = `The code map needs Google Chrome or Chromium at one of: ${CHROMES.join(', ')}.`
    await update($, now, () => Date.now()) // redraw the pane with the message
    return
  }
  draw.error = ''
  const tmp = ((await $.env.get('TMPDIR').catch(() => undefined)) ?? '/tmp').replace(/\/$/, '')
  const dir = `${tmp}/mission-control`
  const n = ++draw.n
  const width = Math.round(draw.size.columns * 9)
  const height = Math.round(draw.size.rows * 19)
  const svgPath = `${dir}/map.svg`
  const png = `${dir}/map-${n % 2}.png` // two files in turn, so the shown one is never half written
  await $.fs.write(svgPath, svg(await read($, files), { width, height, at: Date.now(), turn: await read($, turn) }))
  // Headless Chrome writes the screenshot but does not always exit: wait for the file,
  // then close that Chrome (its own throwaway profile, never the person's browser).
  const script =
    'mkdir -p "$(dirname "$2")"; rm -f "$2"; "$1" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=2 --no-first-run --no-default-browser-check ' +
    '--user-data-dir="$3" --window-size="$4" --screenshot="$2" "$5" >/dev/null 2>&1 & pid=$!; ' +
    'i=0; while [ ! -s "$2" ] && [ $i -lt 150 ]; do sleep 0.1; i=$((i+1)); done; sleep 0.2; pkill -P $pid 2>/dev/null; kill $pid 2>/dev/null; [ -s "$2" ]'
  const r = await $.process.run(['sh', '-c', script, 'mission-control', chrome, png, `${dir}/chrome`, `${width},${height}`, `file://${encodeURI(svgPath)}`], { timeoutMs: 20_000 })
  if (r.exitCode === 0) {
    await update($, frame, () => ({ file: png, n }))
    return
  }
  draw.error = `${chrome} could not draw the code map.`
  await update($, now, () => Date.now()) // redraw the pane with the message
}

// True under WSL. Every WSL kernel names Microsoft in /proc/version, which is also there
// when the environment is stripped (a systemd unit, `env -i`), unlike WSL_DISTRO_NAME.
async function isWslHost($: EngineInterface) {
  const v = await $.fs.read('/proc/version').catch(() => '')
  return typeof v === 'string' && /microsoft|wsl/i.test(v)
}

async function pagePath($: EngineInterface) {
  if (isWsl) {
    const tmp = ((await $.env.get('TMPDIR').catch(() => undefined)) ?? '/tmp').replace(/\/$/, '')
    return `${tmp}/mission-control-map.html` // a POSIX path: openPage hands the browser the Windows form
  }
  const tmp = ((await $.env.get('TEMP')) ?? 'C:\\Windows\\Temp').replace(/\\$/, '')
  return `${tmp}\\mission-control-map.html` // right in TEMP, which always exists: the engine makes no folders
}

// The drawn map as a page the browser reloads: no Chrome to run, the browser draws the SVG.
async function renderPage($: EngineInterface) {
  await $.fs.write(await pagePath($), page(svg(await read($, files), { width: 1400, height: 820, at: Date.now(), turn: await read($, turn) })))
}

// Redraws the open page; a failed write shows in the pane, as it does when opening.
async function refreshPage($: EngineInterface) {
  const was = draw.error
  try {
    await renderPage($)
    draw.error = ''
  } catch {
    draw.error = `Could not update ${await pagePath($)}.`
  }
  if (draw.error !== was) await update($, now, () => Date.now()) // redraw the pane with the message
}

// Opens the drawn map in the default browser; from then on each change redraws it.
async function openPage($: EngineInterface) {
  try {
    await renderPage($)
  } catch {
    draw.isPageOpen = false
    draw.error = `Could not write ${await pagePath($)}.`
    await update($, now, () => Date.now()) // redraw the pane with the message
    return
  }
  draw.isPageOpen = true
  draw.error = ''
  const path = await pagePath($)
  // explorer.exe is the Windows one either way, and cannot read a POSIX path: under WSL
  // wslpath turns it into the \\wsl.localhost form a Windows browser opens.
  const win = isWsl ? await toWindowsPath($, path) : path
  if (win === '') {
    draw.isPageOpen = false
    draw.error = `Could not turn ${path} into a Windows path: is wslpath on the PATH?`
    await update($, now, () => Date.now()) // redraw the pane with the message
    return
  }
  await $.process.run(['explorer.exe', win]).catch(() => {}) // explorer exits 1 even when it opened the page
}

// A POSIX path as Windows sees it, or '' when wslpath cannot say.
async function toWindowsPath($: EngineInterface, path: string) {
  const r = await $.process.run(['wslpath', '-w', path], { timeoutMs: 5_000 }).catch(() => undefined)
  return r?.exitCode === 0 ? r.stdout.trim() : ''
}
