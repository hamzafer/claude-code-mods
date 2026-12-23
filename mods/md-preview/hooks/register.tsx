// md-preview: the Markdown files Claude edits, rendered like GitHub, in a pane.
//   A toast says when one changes; /md opens the pane on the latest one.
//   b shows the file before the last edit next to it now; /md compare <a> <b> shows
//   two files side by side; o opens the page in the browser.
//   GitHub renders it (gh api /markdown) when the file is in a GitHub repo, git does not
//   ignore it, gh is signed in and the githubRenderer option is on; a small built-in
//   renderer does otherwise. Headless Chrome draws the
//   page to PNG for the terminal; without Chrome or an image terminal, a text view.
//   A file Claude edits is drawn ahead, in the background, so /md opens on a page that
//   is already drawn; drawings are kept by what they show, so n/p back to a file is instant.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, StateWrite } from 'claude-code'

import type { MdFile, MdFrame, MdPair } from '../types'
import { changedChunks, parse, toHtml, toLines, withMarks } from './md'
import type { Line } from './md'
import { fileUrl, page } from './page'
import type { Side } from './page'
import { fillSlot, offerChoice, placementIn, TOOLBAR_KEYS } from './pane-grid'

const PANE = 'md-preview'
const TITLE = 'Markdown'
const PLUGIN = 'md-preview' // the name in .claude-plugin/plugin.json, as pane-grid knows it
// Chrome or a Chromium, first found; macOS first, then the usual Linux names.
export const CHROMES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
]
const GH_MAX_BYTES = 390_000 // GitHub's API takes up to about 400 KB
const BEFORE_MAX = 400_000 // longer earlier texts are not kept for b
const BEFORE_FILES = 5 // only the latest files keep their earlier text
export const MD_FILE = /\.(md|mdx|markdown)$/i
const EDIT_TOOLS = new Set(['Write', 'Edit', 'MultiEdit'])
const CELL_PX = 9 // page pixels per terminal column
const ROW_PX = 19 // page pixels per terminal row
const PART_ROWS = 250 // an Image is at most 255 rows: taller pages come in parts
const SIDE_BY_SIDE_COLUMNS = 120 // narrower panes stack a compare
const MAX_FILES = 30
const GH_TIMEOUT_MS = 10_000
const CACHE_SIZE = 20 // drawings kept, the least recently shown dropped first
const AHEAD_FILES = 5 // files waiting to be drawn ahead; older ones are dropped

// Draws page.html into part-N.png, PART_ROWS rows each; prints "<rows> <parts>".
// Headless Chrome writes its output but does not always exit: wait for the file, then
// close that Chrome (its own throwaway profile, never the person's browser).
// $1 chrome  $2 page URL  $3 out dir  $4 profile  $5 width (css px)  $6 scale
export const SCRIPT = `c="$1"; pg="$2"; out="$3"; prof="$4"; w="$5"; sc="$6"; pid=""
mkdir -p "$out"; rm -f "$out"/part-*.png "$out"/dom.html
stop() { sleep 0.2; pkill -P "$1" 2>/dev/null; kill "$1" 2>/dev/null; }
trap '[ -n "$pid" ] && { pkill -P $pid 2>/dev/null; kill $pid 2>/dev/null; }' EXIT INT TERM
"$c" --headless=new --disable-gpu --hide-scrollbars --no-first-run --no-default-browser-check --user-data-dir="$prof" --window-size="$w,800" --dump-dom "$pg" >"$out/dom.html" 2>/dev/null & pid=$!
i=0; while ! grep -q '</html>' "$out/dom.html" 2>/dev/null && [ $i -lt 100 ]; do sleep 0.1; i=$((i+1)); done; stop $pid
hgt=$(sed -n 's/.*data-height="\\([0-9]*\\)".*/\\1/p' "$out/dom.html" | head -1)
[ -n "$hgt" ] || exit 2
rows=$(( (hgt + ${ROW_PX - 1}) / ${ROW_PX} )); [ $rows -gt 1500 ] && rows=1500
n=0; at=0
while [ $at -lt $rows ]; do
  r=$((rows - at)); [ $r -gt ${PART_ROWS} ] && r=${PART_ROWS}
  f="$out/part-$n.png"
  "$c" --headless=new --disable-gpu --hide-scrollbars --no-first-run --no-default-browser-check --user-data-dir="$prof" --force-device-scale-factor="$sc" --window-size="$w,$((r * ${ROW_PX}))" --screenshot="$f" "$pg#$((at * ${ROW_PX}))" >/dev/null 2>&1 & pid=$!
  i=0; while [ ! -s "$f" ] && [ $i -lt 100 ]; do sleep 0.1; i=$((i+1)); done; stop $pid
  [ -s "$f" ] || exit 3
  n=$((n+1)); at=$((at + r))
done
echo "$rows $n"`

// Held by the host, so a hot reload keeps them.
const files = atom({ plugin: 'md-preview', key: 'files' } as const, [] as MdFile[])
const shown = atom({ plugin: 'md-preview', key: 'shown' } as const, null as string | null)
const pair = atom({ plugin: 'md-preview', key: 'pair' } as const, null as MdPair)
const compare = atom({ plugin: 'md-preview', key: 'compare' } as const, false)
const frame = atom({ plugin: 'md-preview', key: 'frame' } as const, null as MdFrame)
const view = atom({ plugin: 'md-preview', key: 'view' } as const, 'page' as 'page' | 'text')
const note = atom({ plugin: 'md-preview', key: 'note' } as const, '')

// The module's own bookkeeping; a reload starts it over.
const draw = { pending: false, dirty: false, n: 0, columns: 100, failed: '', drawing: '', opened: 0, force: false }
// One drawing, in its own folder (frame-<slot>), kept until it is the least recently shown.
type Drawn = { slot: number; columns: number; parts: { file: string; rows: number }[]; n: number; via: 'GitHub' | 'built-in' }
const cache = new Map<string, Drawn>() // by what it shows (see cacheKey); oldest first
const ahead = new Set<string>() // files to draw before /md asks for them; newest last
const repos = new Map<string, string | null>() // each folder's GitHub repo, from its remotes
const ghFailed = new Set<string>() // repos whose last GitHub render failed
const turn = { isOn: false } // the main turn is under way: draw ahead once it ends
const session = { cwd: '', home: '', command: 'md', canImage: false, chrome: '', noChrome: false, ghDownUntil: 0, opener: '', useGithub: true }
let tmpDir: Promise<string> | null = null // this process's own folder for pages, pictures and the Chrome profile
const toasted = new Set<string>() // files toasted this turn
const turnBefore = new Map<string, string | null>() // each file's text before this turn's first edit
// Markdown files before the turn's first shell command, to catch writes that skip Write/Edit (`cat > README.md`).
const shot = { taken: false, isOff: false, isFull: false, listed: new Set<string>(), texts: new Map<string, string>(), tooBig: new Set<string>() }
const SNAPSHOT_FILES = 200
const SHELL_TOOLS = new Set(['Bash', 'PowerShell'])
let snapshotting: Promise<void> | null = null // shared, so parallel shell calls take one snapshot

// A Windows path comes with a drive and backslashes; everything here reads '/'. Elsewhere a backslash is part of a name.
const DRIVE = /^[A-Za-z]:[\\/]/
const slashes = (path: string) => (DRIVE.test(path) ? path.replace(/\\/g, '/') : path)
const base = (path: string) => path.slice(path.lastIndexOf('/') + 1)
const folder = (path: string) => path.slice(0, path.lastIndexOf('/')) || '/'

// What the pane shows: one file, a file before and after its last edit, or two files.
type Part = { label?: string; path: string; isBefore?: boolean }
type Plan = { key: string; title: string; parts: Part[] }
type Loaded = { label?: string; path: string; text: string; marks: number[] }
type Resolvable = Parameters<EngineInterface['ui']['resolve']>[0]
type Cell = ReturnType<typeof placementIn> // the pane-grid cell md-preview is placed in, if any

// owner/repo from `git remote -v`, the first GitHub remote.
export function githubRepo(remotes: string): string | null {
  const m = remotes.match(/(?:^|\s)(?:[\w.-]+@github\.com:|(?:https?|ssh|git):\/\/(?:[^@\s/]+@)?github\.com\/)([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?(?:\s|$)/m)
  return m ? `${m[1]}/${m[2]}` : null
}

// Terminals that draw pictures, and not through tmux (it passes none).
async function imageTerminal($: EngineInterface) {
  const low = (v: string | undefined) => (v ?? '').toLowerCase()
  if (low(await $.env.get('TMUX').catch(() => undefined))) return false
  const program = low(await $.env.get('TERM_PROGRAM').catch(() => undefined))
  const term = low(await $.env.get('TERM').catch(() => undefined))
  return /ghostty|iterm|wezterm|kitty/.test(program) || /kitty|ghostty|foot|wezterm/.test(term)
}

// md-preview's pane-grid cell, from pane-grid's layout; undefined without pane-grid. Read here, not through
// pane-grid.ts: Claude Code before 2.1.299 follows $ only into functions of this file.
async function readPlacement($: EngineInterface): Promise<Cell> {
  const read = (await $.state.get({ plugin: 'pane-grid', key: 'layout' } as never)) as { value?: unknown }
  return placementIn(read.value, PLUGIN)
}

// The pane is on screen; placed in a pane-grid cell, the grid pane of that cell is.
async function paneUp($: EngineInterface) {
  const cell = await readPlacement($)
  const id = cell ? cell.requestId : PANE
  return (await $.ui.panes()).some(p => p.id === id && p.isPlaced)
}

// Opens the pane, unless md-preview is placed in a pane-grid cell whose grid pane is on
// screen: it draws there instead. A cell in a closed grid pane would show nothing.
async function openPane($: EngineInterface): Promise<Cell> {
  const cell = await readPlacement($)
  if (cell && (await $.ui.panes()).some(p => p.id === cell.requestId && p.isPlaced)) return cell
  await $.ui.open({ id: PANE, title: TITLE, focus: true })
  return undefined
}

// Closes the pane when a cell appears, and opens it again only when the cell is removed,
// so a pane the person closed stays closed.
async function placeOwnPane($: EngineInterface, layout: unknown, previous: unknown) {
  const isPlaced = placementIn(layout, PLUGIN) !== undefined
  const isOpen = (await $.ui.panes()).some(p => p.id === PANE)
  if (isPlaced && isOpen) return $.ui.close({ id: PANE })
  if (isPlaced || isOpen || placementIn(previous, PLUGIN) === undefined) return
  await $.ui.open({ id: PANE, title: TITLE })
}

function absolute(arg: string) {
  const isWindows = DRIVE.test(session.cwd)
  let p = arg.replace(/^["']|["']$/g, '')
  if (isWindows) p = p.replace(/\\/g, '/') // docs\a.md, ~\a.md
  if (p.startsWith('~/') && session.home) p = session.home + p.slice(1)
  else if (!p.startsWith('/') && !(isWindows && DRIVE.test(p))) p = `${session.cwd.replace(/\/$/, '')}/${p}`
  const root = isWindows && DRIVE.test(p) ? 1 : 0 // '..' stops at C:
  const parts: string[] = []
  for (const s of p.split('/')) {
    if (s === '..') { if (parts.length > root) parts.pop() }
    else if (s && s !== '.') parts.push(s)
  }
  return root ? parts.join('/') : `/${parts.join('/')}`
}

export const register: Register = (on, options) => {
  session.useGithub = options.githubRenderer !== false
  on('session.start', async ($, e, next) => {
    const r = await next(e)
    session.cwd = slashes(e.cwd)
    // On Windows USERPROFILE first, as HOME may be unset. Elsewhere HOME, even if USERPROFILE came along (WSL).
    const profile = DRIVE.test(e.cwd) ? await $.env.get('USERPROFILE').catch(() => undefined) : undefined
    session.home = slashes(profile || (await $.env.get('HOME').catch(() => undefined)) || '')
    session.opener = ''
    session.canImage = await imageTerminal($)
    // /md, or /mdview if a built-in ever takes /md.
    for (const name of ['md', 'mdview']) {
      const ok = await $.command
        .register({ name, description: 'Preview the Markdown files Claude edited, rendered like GitHub', argumentHint: '[path | compare <a> <b> | open]' })
        .then(() => true)
        .catch(() => false)
      if (ok) {
        session.command = name
        break
      }
    }
    return r
  })

  on('turn.start', async (_$, e, next) => {
    if (!e.agentId) {
      // A subagent starting mid-turn must not drop the main turn's tracking.
      toasted.clear()
      turnBefore.clear()
      resetSnapshot()
      turn.isOn = true
    }
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const r = await next(e)
    if (e.agentId) return r
    if (shot.taken) await compareSnapshot($).catch(() => {}) // after next(e): the turn is already over
    turn.isOn = false
    await startAhead($).catch(() => {}) // the files the turn changed, each drawn once, as it left them
    return r
  })

  // Reads what the main agent wrote; never blocks or changes the call.
  on('tool.call', async ($, e, next) => {
    // Shell commands can write Markdown without Write/Edit: snapshot before the turn's first one,
    // compare at turn end. Turns without a shell command cost nothing.
    if (SHELL_TOOLS.has(e.tool) && !shot.taken && !shot.isOff) {
      snapshotting ??= takeSnapshot($).catch(() => {}).finally(() => (snapshotting = null))
      await snapshotting
    }
    if (!EDIT_TOOLS.has(e.tool) || e.agentId) return next(e)
    const given = (e as unknown as { file_path?: unknown }).file_path
    if (typeof given !== 'string' || !MD_FILE.test(given)) return next(e)
    const path = slashes(given) // one spelling for Write/Edit, the snapshot and /md
    const before = await $.fs.read(path).catch(() => null) // before the write lands
    const r = await next(e)
    if (r.deny !== undefined || r.isError === true) return r
    await changed($, path, typeof before === 'string' ? before : null).catch(() => {}) // quick: a read and a toast
    return r
  })

  on('command.run', { command: 'md' }, async ($, e) => command($, e.args))
  on('command.run', { command: 'mdview' }, async ($, e) => command($, e.args))

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => drawPane($, e, e.props.bodyColumns, undefined))

  // pane-grid: lists md-preview in empty cells, and draws the pane's content in its cell.
  // plugin: 'pane-grid' - from Claude Code 2.1.325 a matcher without `plugin` matches only panes this mod opened, and pane-grid opens every grid pane.
  on('ui.render', { component: 'Pane', requestId: /^grid-/, plugin: 'pane-grid' as never }, async ($, e, next) => {
    const cell = await readPlacement($)
    const below = await next(e)
    const { Box, Button } = $.ui.resolve(e)
    const offered = offerChoice(below, PLUGIN, cell, choice => <Button key={choice.key} plain label={choice.label} hotkey={choice.hotkey} onPress={() => {}} />)
    if (!cell || cell.requestId !== e.requestId) return offered
    const drawn = (
      <Box key={`cell:${PLUGIN}`} flexDirection="column">
        {await drawPane($, e, cell.columns > 0 ? cell.columns : e.props.bodyColumns, cell)}
      </Box>
    )
    return fillSlot(offered, PLUGIN, drawn) ?? <Box flexDirection="column">{offered}{drawn}</Box>
  })

  on('state.set', { plugin: 'pane-grid' as never, key: 'layout' as never }, async ($, e, next) => {
    const write = e as StateWrite
    const r = await next(e)
    await placeOwnPane($, write.value, write.previous).catch(() => {}) // the write already landed
    return r
  })
}

// The pane's content, `width` columns wide: in the pane, or in a pane-grid cell.
// In a cell its hotkeys act for the whole grid pane: drawn only while the cell is the active one,
// without the letters of pane-grid's toolbar, and q does not close a pane that is not open.
async function drawPane($: EngineInterface, e: Resolvable, width: number, cell: Cell) {
  const { Box, Text, Button } = $.ui.resolve(e)
  const hotkey = (k: string) => (!cell || (cell.isActive && !(TOOLBAR_KEYS as readonly string[]).includes(k)) ? k : undefined)
  const list = await read($, files)
  const path = await read($, shown)
  const two = await read($, pair)
  const isCompare = await read($, compare)
  const v = await read($, view)
  const msg = await read($, note)
  const columns = Math.max(20, width)
  draw.columns = columns
  const p = await plan($)
  const i = list.findIndex(f => f.path === path)
  const isPage = e.surface === 'terminal' && v === 'page' && session.canImage && !session.noChrome
  const f = await read($, frame)
  const file = list.find(x => x.path === path)
  const where = two ? `${base(two.a)} | ${base(two.b)}` : path ? base(path) : ''
  const info = two
    ? '  side by side'
    : `  ${i + 1}/${list.length}${isCompare ? (file?.before !== undefined ? ' · before | after' : ' · new file, no earlier version') : ''}${file?.marks.length ? ' · green bar: changed in the last edit' : ''}`
  const head = (
    <Box flexDirection="column">
      <Box flexDirection="row" flexWrap="wrap" columnGap={1}>
        <Button key="prev" label="Prev" hotkey={hotkey('p')} onPress={() => step($, -1)} />
        <Button key="next" label="Next" hotkey={hotkey('n')} onPress={() => step($, 1)} />
        <Button key="before" label={isCompare ? 'Single' : 'Before'} hotkey={hotkey('b')} onPress={() => toggleCompare($)} />
        <Button key="again" label="Render" hotkey={hotkey('r')} onPress={() => again($)} />
        <Button key="view" label={v === 'page' ? 'Text' : 'Page'} hotkey={hotkey('t')} onPress={() => toggleView($)} />
        <Button key="open" label="Browser" hotkey={hotkey('o')} onPress={() => void openInBrowser($).then(t => $.ui.toast(`md-preview: ${t}`)).catch(() => {})} />
        {!cell && <Button key="close" label="Close" hotkey="q" role="dismiss" onPress={() => $.ui.close({ id: PANE })} />}
      </Box>
      {p && (
        <Text wrap="truncate-end">
          <Text bold>{where}</Text>
          <Text dimColor>{`${info}${isPage && f?.key === p.key ? ` · ${f.via}` : ''}`}</Text>
        </Text>
      )}
    </Box>
  )
  if (!p) {
    return (
      <Box flexDirection="column">
        {head}
        <Text dimColor>{`No Markdown edits yet. /${session.command} <path> opens a file.`}</Text>
      </Box>
    )
  }

  if (isPage) {
    const key = `${p.key}@${columns}`
    const isCurrent = f !== null && f.key === p.key && f.columns === columns
    if (!isCurrent && draw.failed !== key) {
      if (draw.pending) draw.dirty = true // draw again once this one is done
      else void renderSoon($).catch(() => {})
    }
    // The last drawing of the same view stays up while a newer one draws, scaled to the width.
    const same = f !== null && sameView(f.key, p.key)
    if (f && same) {
      const { Image } = $.ui.resolve(e)
      return (
        <Box flexDirection="column">
          {head}
          {f.parts.map((part, k) => (
            <Image key={`part-${k}`} source={{ file: part.file, format: 'png', generation: f.n }} columns={columns} rows={Math.max(1, Math.min(255, Math.round((part.rows * columns) / f.columns)))} alt={k === 0 ? `${where}, rendered` : ' '} />
          ))}
        </Box>
      )
    }
  }

  // The text view: while the page draws, and where it cannot.
  const sides = await load($, p)
  const many = sides.length > 1
  const lines: Line[] = []
  for (const s of sides) {
    if (many) lines.push({ prefix: '', segs: [{ text: `── ${s.label ?? base(s.path)} ──`, bold: true, color: 'yellow' }] }, { prefix: '', segs: [] })
    lines.push(...toLines(parse(withMarks(s.text, s.marks)), columns - 2))
    if (many) lines.push({ prefix: '', segs: [] })
  }
  const status = isPage ? msg || 'Rendering…' : msg
  return (
    <Box flexDirection="column">
      {head}
      {status && <Text dimColor>{status}</Text>}
      {sides.length === 0 && <Text color="red">{`Cannot read ${where}`}</Text>}
      {lines.slice(0, 3000).map((l, k) => (
        <Text key={`l${k}`} wrap="wrap">
          <Text color="green">{l.mark ? '▌' : ' '}</Text>
          <Text dimColor>{l.prefix}</Text>
          {l.segs.length === 0 ? <Text> </Text> : l.segs.map((s, j) => (
            <Text key={`s${j}`} bold={s.bold} italic={s.italic} dimColor={s.dim} color={s.color} underline={s.underline} strikethrough={s.strike}>
              {s.text.length > 4000 ? `${s.text.slice(0, 4000)}…` : s.text /* a Text child holds at most 10,000 characters */}
            </Text>
          ))}
        </Text>
      ))}
    </Box>
  )
}

// Two keys name the same view when only the versions differ.
function sameView(a: string, b: string) {
  return a.replace(/\u0001\d+/g, '') === b.replace(/\u0001\d+/g, '')
}

// What to show now, without reading any file.
async function plan($: EngineInterface): Promise<Plan | null> {
  return planFor(await read($, files), await read($, shown), await read($, pair), await read($, compare))
}

function planFor(list: MdFile[], path: string | null, two: MdPair, isCompare: boolean): Plan | null {
  const at = (p: string) => list.find(f => f.path === p)?.at ?? 0
  if (two) return { key: `pair:${two.a}\u0001${at(two.a)}|${two.b}\u0001${at(two.b)}`, title: `${base(two.a)} | ${base(two.b)}`, parts: [{ label: base(two.a), path: two.a }, { label: base(two.b), path: two.b }] }
  if (!path) return null
  const file = list.find(f => f.path === path)
  if (isCompare && file?.before !== undefined) {
    return { key: `cmp:${path}\u0001${at(path)}`, title: `${base(path)}: before | after`, parts: [{ label: 'Before', path, isBefore: true }, { label: 'After', path }] }
  }
  return { key: `one:${path}\u0001${at(path)}`, title: base(path), parts: [{ path }] }
}

// The texts a plan shows, with the blocks to mark green.
async function load($: EngineInterface, p: Plan): Promise<Loaded[]> {
  const list = await read($, files)
  const out: Loaded[] = []
  for (const part of p.parts) {
    const file = list.find(f => f.path === part.path)
    const text = part.isBefore ? file?.before : await $.fs.read(part.path).catch(() => null)
    if (typeof text !== 'string') return []
    out.push({ label: part.label, path: part.path, text, marks: part.isBefore ? [] : (file?.marks ?? []) })
  }
  // Two files: mark what the second has that the first does not.
  if (p.key.startsWith('pair:') && out.length === 2) {
    const [a, b] = out as [Loaded, Loaded]
    b.marks = changedChunks(a.text, b.text)
    a.marks = []
  }
  return out
}

// /md, /md <path>, /md compare <a> <b>, /md open.
async function command($: EngineInterface, args: string) {
  const words = args.trim().split(/\s+/).filter(Boolean)
  if (words[0] === 'open') return { text: await openInBrowser($) }
  if (words[0] === 'compare') {
    // Quotes keep a path with spaces as one: compare "option a.md" "option b.md".
    const named = [...args.trim().matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map(m => m[1] ?? m[2] ?? m[3] ?? '')
    if (named.length !== 3) return { text: `usage: /${session.command} compare <fileA> <fileB>` }
    const [a, b] = [absolute(named[1] as string), absolute(named[2] as string)]
    for (const f of [a, b]) {
      if (!MD_FILE.test(f)) return { text: `${base(f)} is not a .md, .mdx or .markdown file.` }
      if (!(await $.fs.exists(f).catch(() => false))) return { text: `no file at ${f}` }
    }
    await update($, pair, () => ({ a, b }))
    await update($, files, list => list.map(f => (f.path === a || f.path === b ? { ...f, at: Date.now() } : f)))
    await fromCache($).catch(() => false) // already drawn: the pane opens on the page
    const cell = await openPane($)
    void renderSoon($).catch(() => {})
    if (cell) return { text: `${base(a)} | ${base(b)} side by side, in the pane-grid cell ${cell.cell} of ${cell.tab}.` }
    return { text: `${base(a)} | ${base(b)} side by side. o: open in the browser · q: close` }
  }
  let target: string | null = null
  if (words.length) {
    const abs = absolute(args.trim())
    if (!MD_FILE.test(abs)) return { text: 'give a .md, .mdx or .markdown file.' }
    if (!(await $.fs.exists(abs).catch(() => false))) return { text: `no file at ${abs}` }
    await update($, files, list => (list.some(f => f.path === abs) ? list : [{ path: abs, at: Date.now(), marks: [] }, ...list].slice(0, MAX_FILES)))
    target = abs
  } else {
    target = (await read($, files))[0]?.path ?? null
  }
  // Read again now: it may have changed outside Claude since it was last drawn.
  if (target) await update($, files, list => list.map(f => (f.path === target ? { ...f, at: Date.now() } : f)))
  if (!target) return { text: `no Markdown edits yet this session. /${session.command} <path> opens a file.` }
  await update($, shown, () => target)
  await update($, pair, () => null)
  await fromCache($).catch(() => false) // drawn ahead: the pane opens on the page
  const cell = await openPane($)
  void renderSoon($).catch(() => {})
  if (cell) return { text: `${base(target)}, in the pane-grid cell ${cell.cell} of ${cell.tab}.` }
  return { text: `${base(target)}. n/p: next/previous · b: before | after · o: browser · r: render again · t: page/text · q: close` }
}

function resetSnapshot() {
  shot.taken = false
  shot.isOff = false
  shot.isFull = false
  shot.listed.clear()
  shot.texts.clear()
  shot.tooBig.clear()
}

// The repo's Markdown files (tracked and untracked, not ignored), or null when git can't list them.
async function listMarkdown($: EngineInterface): Promise<string[] | null> {
  if (!session.cwd) return null
  const git = await $.process
    .run(['git', 'ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '*.md', '*.mdx', '*.markdown'], { cwd: session.cwd, timeoutMs: 5000 }) // a shell command waits on it
    .catch(() => null)
  if (!git || git.exitCode !== 0) return null
  const root = session.cwd.replace(/\/$/, '')
  return [...new Set(git.stdout.split('\0').filter(l => l !== '' && MD_FILE.test(l)))].map(l => `${root}/${l}`)
}

async function readAll($: EngineInterface, paths: string[]): Promise<(string | null)[]> {
  const out: (string | null)[] = []
  for (let i = 0; i < paths.length; i += 20) {
    const batch = await Promise.all(paths.slice(i, i + 20).map(p => $.fs.read(p).then(t => (typeof t === 'string' ? t : null)).catch(() => null)))
    out.push(...batch)
  }
  return out
}

async function takeSnapshot($: EngineInterface) {
  const all = await listMarkdown($)
  if (all === null) {
    shot.isOff = true // not a git repo, or git failed or timed out: stay off for this turn
    return
  }
  const paths = all.slice(0, SNAPSHOT_FILES)
  shot.isFull = all.length > SNAPSHOT_FILES
  const texts = await readAll($, paths)
  paths.forEach((p, i) => {
    shot.listed.add(p)
    const text = texts[i]
    if (typeof text === 'string' && text.length <= BEFORE_MAX) shot.texts.set(p, text)
    else shot.tooBig.add(p)
  })
  shot.taken = true
}

async function compareSnapshot($: EngineInterface) {
  const all = await listMarkdown($)
  if (all === null) return
  // A file is new only if the listing wasn't cut off; otherwise files that slid into the window would look new.
  const paths = all.filter(p => !turnBefore.has(p) && !shot.tooBig.has(p) && (shot.listed.has(p) || !shot.isFull)).slice(0, SNAPSHOT_FILES)
  const nows = await readAll($, paths)
  for (let i = 0; i < paths.length; i++) {
    const path = paths[i]
    const now = nows[i]
    if (now === null) continue
    const was = shot.texts.get(path)
    if (was === undefined) await changed($, path, null) // new file this turn
    else if (was !== now) await changed($, path, was)
  }
}

// A Markdown file changed: remember its text before and which blocks, redraw or say so.

async function changed($: EngineInterface, path: string, before: string | null) {
  const after = await $.fs.read(path).catch(() => null)
  if (typeof after !== 'string') return
  if (!turnBefore.has(path)) turnBefore.set(path, before)
  const first = turnBefore.get(path) ?? null // several edits in a turn compare with the turn's start
  const marks = changedChunks(first, after)
  const entry: MdFile = first === null || first.length > BEFORE_MAX ? { path, at: Date.now(), marks } : { path, at: Date.now(), marks, before: first }
  await update($, files, list =>
    [entry, ...list.filter(f => f.path !== path)].slice(0, MAX_FILES).map((f, i) => {
      if (i < BEFORE_FILES || f.before === undefined) return f
      const { before: _drop, ...rest } = f
      return rest
    }),
  )
  const two = await read($, pair)
  const isShown = ((await read($, shown)) === path || two?.a === path || two?.b === path) && (await paneUp($))
  if (isShown) {
    await renderSoon($)
    return
  }
  await drawAhead($, path).catch(() => {}) // quick: it queues the drawing, never waits for it
  if (toasted.has(path)) return
  toasted.add(path)
  $.ui.toast(`${base(path)} changed · /${session.command} to preview`)
}

async function step($: EngineInterface, by: number) {
  const list = await read($, files)
  if (list.length === 0) return
  const now = await read($, shown)
  const i = list.findIndex(f => f.path === now)
  const next = list[(((i + by) % list.length) + list.length) % list.length]
  if (next) await update($, shown, () => next.path)
  await update($, pair, () => null)
  await renderSoon($)
}

async function again($: EngineInterface) {
  draw.failed = ''
  session.noChrome = false
  session.chrome = ''
  session.ghDownUntil = 0
  repos.clear()
  ghFailed.clear()
  draw.force = true
  await renderSoon($) // the current picture stays up until the new one is ready
}

async function toggleView($: EngineInterface) {
  await update($, view, v => (v === 'page' ? 'text' : 'page'))
  await renderSoon($)
}

async function toggleCompare($: EngineInterface) {
  await update($, pair, () => null)
  await update($, compare, c => !c)
  await renderSoon($)
}

// One drawing at a time; a change while drawing draws once more after.
async function renderSoon($: EngineInterface) {
  if (draw.pending) {
    draw.dirty = true
    return
  }
  if (!(await plan($)) || (await read($, view)) !== 'page' || !session.canImage || session.noChrome) return
  if (!(await paneUp($))) return
  if (draw.pending) {
    draw.dirty = true // another call claimed the slot while this one checked
    return
  }
  draw.pending = true
  draw.dirty = false
  // Drawn before (ahead, or earlier this session): shown now, no Chrome.
  if (!draw.force && (await fromCache($).catch(() => false))) {
    draw.pending = false
    void afterDraw($).catch(() => {})
    return
  }
  $.clock.after(300, () => void run($, true).catch(() => {}))
}

// Draws a file Claude changed, in the background once the turn ends, so /md opens on it drawn.
// One file waits once: edited again before it is drawn, it is drawn once, as it is then.
async function drawAhead($: EngineInterface, path: string) {
  if (!session.canImage || session.noChrome || (await read($, view)) !== 'page') return
  ahead.delete(path)
  ahead.add(path)
  for (const old of ahead) if (ahead.size > AHEAD_FILES) ahead.delete(old)
  if (!turn.isOn) await startAhead($) // mid-turn, the file may change again: wait for the end
}

async function startAhead($: EngineInterface) {
  if (ahead.size === 0 || draw.pending) return // the drawing under way picks it up when done
  draw.pending = true
  draw.dirty = false
  $.clock.after(300, () => void run($, false).catch(() => {})) // edits close together wait for each other
}

// The one drawing at a time, for the pane or ahead: two Chromes must never share the profile.
// The pane comes first; then the newest file waiting to be drawn ahead.
async function run($: EngineInterface, forPane: boolean) {
  let isPane = forPane
  try {
    if (!isPane) isPane = await paneNeeds($)
    if (isPane) await renderFile($)
    else {
      const path = turn.isOn ? undefined : [...ahead].pop() // a new turn began: wait for its end
      if (path !== undefined) {
        ahead.delete(path)
        await renderAhead($, path)
      }
    }
  } catch {
    if (isPane) {
      draw.failed = draw.drawing // no retry loop: r tries again
      await update($, note, () => 'Could not draw the page. Showing text; r tries again.').catch(() => {})
    }
  } finally {
    draw.pending = false
    void afterDraw($).catch(() => {})
  }
}

// After a drawing: the pane again if it went stale meanwhile, else the next file to draw ahead.
async function afterDraw($: EngineInterface) {
  if (draw.dirty) await drawAgainIfStale($)
  if (draw.pending || ahead.size === 0 || turn.isOn) return
  draw.pending = true
  draw.dirty = false
  void run($, false).catch(() => {})
}

// Whether the open pane shows something other than what it should.
async function paneNeeds($: EngineInterface) {
  const p = await plan($)
  if (!p || (await read($, view)) !== 'page' || !session.canImage || session.noChrome || !(await paneUp($))) return false
  const f = await read($, frame)
  const isStale = (f === null || f.key !== p.key || f.columns !== draw.columns) && draw.failed !== `${p.key}@${draw.columns}`
  return draw.force || isStale
}

// After a drawing: once more only if what is on screen is no longer what to show.
async function drawAgainIfStale($: EngineInterface) {
  const p = await plan($)
  const f = await read($, frame)
  const isStale = p !== null && (f === null || f.key !== p.key || f.columns !== draw.columns) && draw.failed !== `${p.key}@${draw.columns}`
  if (draw.force || isStale) await renderSoon($)
}

// GitHub's own renderer, through the person's gh; null when it cannot be used.
async function github($: EngineInterface, md: string, path: string): Promise<string | null> {
  // Nothing here can draw or open a page on Windows yet, so no text goes to GitHub for one.
  if (!session.useGithub || DRIVE.test(session.cwd) || (await $.clock.now()) < session.ghDownUntil) return null
  if (new TextEncoder().encode(md).length > GH_MAX_BYTES) return null // too large for the API: built-in, no penalty
  const repo = await repoOf($, folder(path))
  if (!repo) return null // not in a GitHub repo: the Markdown stays on this machine
  if (!(await isTracked($, path))) return null // a file git ignores stays on this machine too
  const r = await $.process
    .run(['gh', 'api', '-X', 'POST', '/markdown', '--input', '-'], { stdin: JSON.stringify({ text: md, mode: 'markdown', context: repo }), timeoutMs: GH_TIMEOUT_MS })
    .catch(() => null)
  if (!r || r.exitCode !== 0 || !r.stdout.trim()) {
    session.ghDownUntil = (await $.clock.now()) + 60_000 // offline or signed out: built-in for a minute
    ghFailed.add(repo)
    return null
  }
  ghFailed.delete(repo)
  return r.stdout
}

// A folder's GitHub repo, asked of git once (r asks again).
async function repoOf($: EngineInterface, dir: string): Promise<string | null> {
  if (repos.has(dir)) return repos.get(dir) ?? null
  const remotes = await $.process.run(['git', '-C', dir, 'remote', '-v'], { timeoutMs: 5000 }).catch(() => null)
  const repo = remotes && remotes.exitCode === 0 ? githubRepo(remotes.stdout) : null
  if (remotes) repos.set(dir, repo) // a git that could not run is asked again next time
  return repo
}

// Whether git does not ignore the file. Asked every time, as .gitignore can change; an
// answer other than "not ignored" (git missing, an error) counts as ignored.
async function isTracked($: EngineInterface, path: string) {
  const r = await $.process
    .run(['git', '-c', 'core.fsmonitor=false', '-C', folder(path), 'check-ignore', '-q', '--', path], { timeoutMs: 5000 })
    .catch(() => null)
  return r?.exitCode === 1
}

// The renderer html() would use now, without asking GitHub. A repo whose last GitHub
// render failed counts as built-in until one works (or r), so kept drawings stay found.
async function renderer($: EngineInterface, sides: Loaded[]): Promise<'GitHub' | 'built-in'> {
  if (!session.useGithub || (await $.clock.now()) < session.ghDownUntil) return 'built-in'
  for (const s of sides) {
    if (new TextEncoder().encode(withMarks(s.text, s.marks)).length > GH_MAX_BYTES) return 'built-in'
    const repo = await repoOf($, folder(s.path))
    if (!repo || ghFailed.has(repo) || !(await isTracked($, s.path))) return 'built-in'
  }
  return 'GitHub'
}

// What a drawing shows: the files, their texts and marks, single or compare, the width, the renderer.
async function cacheKey(p: Plan, sides: Loaded[], columns: number, via: string) {
  const what = JSON.stringify([p.key.slice(0, p.key.indexOf(':')), p.title, sides.map(s => [s.label ?? '', s.path, s.text, s.marks]), columns, via])
  const sum = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(what))
  return Array.from(new Uint8Array(sum), b => b.toString(16).padStart(2, '0')).join('')
}

// A kept drawing, now the most recently shown.
function cached(key: string) {
  const d = cache.get(key)
  if (d) {
    cache.delete(key)
    cache.set(key, d)
  }
  return d
}

// A folder for a new drawing: one no kept drawing uses and not the one on screen.
function freeSlot(onScreen: string) {
  const used = new Set([...cache.values()].map(d => d.slot))
  let slot = 0
  while (used.has(slot) || onScreen.includes(`/frame-${slot}/`)) slot++
  return slot
}

function keep(key: string, d: Drawn, onScreen: string) {
  cache.delete(key)
  cache.set(key, d)
  for (const [k, old] of cache) {
    if (cache.size <= CACHE_SIZE) break
    if (!onScreen.includes(`/frame-${old.slot}/`)) cache.delete(k) // its folder is reused later
  }
}

// Draws a plan to PNG parts, or hands back the drawing kept for the same content.
// null when Chrome could not draw it.
async function drawPage($: EngineInterface, chrome: string, p: Plan, loaded: Loaded[], columns: number, force: boolean): Promise<Drawn | null> {
  const want = await renderer($, loaded)
  const hit = force ? undefined : cached(await cacheKey(p, loaded, columns, want))
  if (hit) return hit
  const { sides, via } = await html($, loaded)
  const root = await tmpRoot($)
  const f = await read($, frame)
  const onScreen = f?.parts[0]?.file ?? ''
  // Never the folder on screen: the script empties its folder first.
  const slot = freeSlot(onScreen)
  const pagePath = `${root}/page-${slot}.html`
  const out = `${root}/frame-${slot}`
  const width = columns * CELL_PX
  await $.fs.write(pagePath, page(sides, { title: p.title, width, stacked: columns < SIDE_BY_SIDE_COLUMNS }))
  const r = await $.process.run(['sh', '-c', SCRIPT, 'md-preview', chrome, fileUrl(pagePath), out, `${root}/chrome`, String(width), '2'], { timeoutMs: 120_000 })
  const m = r.stdout.match(/(\d+) (\d+)/)
  if (r.exitCode !== 0 || !m) return null
  const rows = Number(m[1])
  const parts = Array.from({ length: Number(m[2]) }, (_, k) => ({ file: `${out}/part-${k}.png`, rows: Math.min(PART_ROWS, rows - k * PART_ROWS) }))
  draw.n = Math.max(draw.n, f?.n ?? -1) + 1 // a new picture in a folder: a new generation
  const d: Drawn = { slot, columns, parts, n: draw.n, via }
  keep(await cacheKey(p, loaded, columns, via), d, onScreen) // kept by the renderer it got
  return d
}

// Shows the kept drawing of what the pane should show, when there is one; no Chrome.
async function fromCache($: EngineInterface) {
  if ((await read($, view)) !== 'page' || !session.canImage || session.noChrome) return false
  const p = await plan($)
  if (!p) return false
  const columns = draw.columns
  const loaded = await load($, p)
  if (loaded.length === 0) return false
  const d = cached(await cacheKey(p, loaded, columns, await renderer($, loaded)))
  if (!d) return false
  await update($, note, () => '')
  await update($, frame, () => ({ key: p.key, columns, parts: d.parts, n: d.n, via: d.via }))
  return true
}

// A file drawn ahead, as /md would show it, at the pane's last width; errors stay quiet.
async function renderAhead($: EngineInterface, path: string) {
  if ((await read($, view)) !== 'page' || !session.canImage || session.noChrome) return
  const chrome = await findChrome($)
  if (!chrome) return // the pane says so when it opens
  const p = planFor(await read($, files), path, null, await read($, compare))
  if (!p) return
  const loaded = await load($, p)
  if (loaded.length === 0) return
  await drawPage($, chrome, p, loaded, draw.columns, false)
}

// Each side's HTML, from GitHub where it can.
async function html($: EngineInterface, sides: Loaded[]): Promise<{ sides: Side[]; via: 'GitHub' | 'built-in' }> {
  const mds = sides.map(s => withMarks(s.text, s.marks))
  const fromGithub: string[] = []
  for (const [k, md] of mds.entries()) {
    const h1 = await github($, md, (sides[k] as Loaded).path)
    if (h1 === null) break // one side cannot: all sides use the built-in renderer, so they match
    fromGithub.push(h1)
  }
  const isGithub = fromGithub.length === sides.length
  const out = sides.map((s, k) => ({ label: s.label, dir: folder(s.path), html: isGithub ? (fromGithub[k] as string) : toHtml(parse(mds[k] as string)) }))
  return { sides: out, via: isGithub ? 'GitHub' : 'built-in' }
}

// A new folder made by mktemp: only this user can open it (0700), and no other session
// or user shares its pages or Chrome profile. Made once per load; a failed one is tried again.
function tmpRoot($: EngineInterface) {
  tmpDir ??= (async () => {
    const tmp = ((await $.env.get('TMPDIR').catch(() => undefined)) ?? '/tmp').replace(/\/$/, '')
    const r = await $.process.run(['mktemp', '-d', `${tmp}/md-preview.XXXXXXXX`], { timeoutMs: 5000 })
    const dir = r.stdout.trim()
    if (r.exitCode !== 0 || !dir.startsWith('/')) throw new Error('mktemp failed')
    return dir
  })()
  tmpDir.catch(() => (tmpDir = null))
  return tmpDir
}

async function renderFile($: EngineInterface) {
  const p = await plan($)
  if (!p) return
  const columns = draw.columns
  const key = `${p.key}@${columns}`
  draw.drawing = key
  const force = draw.force // r: draw it again, kept drawing or not
  draw.force = false
  const chrome = await findChrome($)
  if (!chrome) {
    session.noChrome = true
    await update($, note, () => 'The rendered view needs Google Chrome (or Chromium). Showing text.')
    return
  }
  const loaded = await load($, p)
  if (loaded.length === 0) {
    draw.failed = key
    await update($, note, () => `Cannot read ${p.title}. r tries again.`)
    return
  }
  const d = await drawPage($, chrome, p, loaded, columns, force)
  if (!d) {
    draw.failed = key
    await update($, note, () => 'Chrome could not draw the page. Showing text; r tries again.')
    return
  }
  await update($, note, () => '')
  await update($, frame, () => ({ key: p.key, columns, parts: d.parts, n: d.n, via: d.via }))
}

async function findChrome($: EngineInterface) {
  if (session.chrome) return session.chrome
  for (const c of CHROMES) {
    if (await $.fs.exists(c).catch(() => false)) {
      session.chrome = c
      return c
    }
  }
  return ''
}

// The same page, full size in the person's own browser: self-contained HTML in a temp file.
// Its text has no name in front: a command reply gets one from Claude Code, the Browser button's toast adds its own.
async function openInBrowser($: EngineInterface): Promise<string> {
  if (!(await read($, shown)) && !(await read($, pair))) {
    const latest = (await read($, files))[0]?.path
    if (latest) await update($, shown, () => latest)
  }
  const p = await plan($)
  if (!p) return `nothing to open yet. /${session.command} <path> picks a file.`
  const loaded = await load($, p)
  if (loaded.length === 0) return `cannot read ${p.title}`
  const { sides } = await html($, loaded)
  const root = await tmpRoot($).catch(() => null)
  if (!root) return 'could not make a temp folder for the page'
  const file = `${root}/open-${draw.opened++ % 5}.html` // five in turn, so they do not pile up
  const isWritten = await $.fs.write(file, page(sides, { title: p.title, width: 0 })).then(() => true).catch(() => false)
  if (!isWritten) return `could not write the page to ${file}`
  const r = await $.process.run([await opener($), file], { timeoutMs: 10_000 }).catch(() => null)
  return r && r.exitCode === 0 ? `opened ${p.title} in the browser` : `could not open the browser. The page is at ${file}`
}

// macOS's `open`, else `xdg-open`. Asked of uname, not of /usr/bin/open: elsewhere that path can be another program.
async function opener($: EngineInterface) {
  if (!session.opener) {
    const uname = await $.process.run(['uname', '-s'], { timeoutMs: 3_000 }).catch(() => null)
    session.opener = uname?.stdout.trim() === 'Darwin' ? 'open' : 'xdg-open'
  }
  return session.opener
}
