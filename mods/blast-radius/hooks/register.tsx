// Blast Radius: holds risky Bash and PowerShell commands and shows what they would change.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { HeldCommand } from '../types'
import { classify } from './bash'
import { bandsFile, orderRows, parseOrder, stackBands } from './bands'
import { classifyPowerShell } from './powershell'
import type { Risk } from './risk'
import { themeFrom } from './themes'
import type { Theme } from './themes'
import { fuseLine, layoutFor, themedWindow } from './window'

const PANE = 'blast-radius'
const MAX_LISTED = 200
const DEFAULT_TIMEOUT_SECONDS = 60

// Held by the host, so the drawing redraws when a command is held or released.
const held = atom({ plugin: 'blast-radius', key: 'held' } as const, null as HeldCommand | null)

// How each shell tool's command is read; any other tool passes through.
const READERS = new Map<string, (command: string) => Risk | null>([
  ['Bash', classify],
  ['PowerShell', classifyPowerShell],
])

let bandOrder: Promise<string[]> | undefined // read once per session: restart to apply

export const register: Register = (on, options) => {
  // How long a held command waits for a press before it is cancelled; 0 waits forever.
  const timeoutSeconds = timeoutFrom(options.timeoutSeconds)
  const theme = themeFrom(options.theme)
  // The press of a Button, by held command id.
  const decisions = new Map<string, 'proceed' | 'cancel'>()
  // The call holding the pane now. Checked and claimed in one step, so two waiting calls can't both take it.
  let holder: string | null = null

  on('tool.call', { tool: /^(Bash|PowerShell)$/ }, async ($, e, next) => {
    const command = 'command' in e ? e.command : undefined
    const reader = READERS.get(e.tool)
    if (!reader || typeof command !== 'string') return next(e)
    const found = reader(command)
    if (!found) return next(e)

    // Nothing draws the session (a plain `claude -p` run): nobody can see the buttons, so refuse now.
    if ((await $.session.surfaces()).length === 0) {
      const { summary } = await measure($, found)
      return {
        deny:
          `blast-radius: cancelled this command because this session has no screen, so nobody can answer. ` +
          `It would have: ${summary}. Ask the user to run it themselves.`,
      }
    }

    // One command is held at a time; a second waits its turn (the first one's timeout bounds the wait).
    for (;;) {
      // The call ended while it waited its turn: leave the held one alone.
      if (next.signal.aborted) return { deny: 'blast-radius: held this command, but the call was stopped before it was shown.' }
      if (holder === null && (await read($, held)) === null && holder === null) break
      await pause($, next.signal)
    }
    holder = e.tool_use_id
    try {
      const measured = await measure($, found)
      const one: HeldCommand = {
        id: e.tool_use_id,
        command,
        risk: found.risk,
        ...measured,
        where: 'pane',
        secondsLeft: timeoutSeconds > 0 ? timeoutSeconds : null,
      }
      await update($, held, () => one)

      const opened = await $.ui.open({ id: PANE, title: 'Blast Radius', focus: true })
      if (!opened.isPlaced) {
        await update($, held, h => (h ? { ...h, where: 'band' as const } : h)) // too narrow for a pane: draw above the prompt
      }

      // Time spent inside $ calls doesn't count against the hook's time limit.
      // Nobody pressing within the timeout counts as Cancel, so an unattended session never stalls.
      const deadline = timeoutSeconds > 0 ? (await $.clock.now()) + timeoutSeconds * 1000 : null
      let isTimedOut = false
      while (!decisions.has(one.id) && !next.signal.aborted) {
        if (deadline !== null) {
          const left = Math.ceil((deadline - (await $.clock.now())) / 1000)
          if (left <= 0) {
            isTimedOut = !decisions.has(one.id) // a press that landed at the deadline still counts
            break
          }
          if (left !== one.secondsLeft) {
            one.secondsLeft = left
            await update($, held, h => (h && h.id === one.id ? { ...h, secondsLeft: left } : h))
          }
        }
        await pause($, next.signal)
      }
      const decision = isTimedOut ? 'cancel' : (decisions.get(one.id) ?? 'cancel')
      decisions.delete(one.id)
      await update($, held, () => null)
      await $.ui.close({ id: PANE })

      // Runs as written, unless the call ended meanwhile.
      if (decision === 'proceed' && !next.signal.aborted) return next(e)
      if (decision === 'proceed') return { deny: 'blast-radius: the call was stopped before the command could run.' }
      if (isTimedOut) {
        return {
          deny:
            `blast-radius: held this command and nobody answered within ${timeoutSeconds} s, so it was cancelled. ` +
            `It would have: ${one.summary}. Don't retry it on your own: ask the user to run it, or run it again once they're back.`,
        }
      }
      return {
        deny: `blast-radius: the user pressed Cancel on this command. It would have: ${one.summary}.`,
      }
    } finally {
      holder = null
      // If the hold failed partway, don't leave its command blocking the next call.
      await update($, held, h => (h && h.id === e.tool_use_id ? null : h)).catch(() => {})
    }
  }).catch(($, e, next) =>
    // Fail closed: a hold that throws or outruns the hook's time limit cancels the command, never lets it run unheld.
    next.called ? next(e) : { deny: 'blast-radius: could not hold this command to show what it would change, so it was cancelled. Ask the user to run it themselves.' },
  )

  // The hook's loop picks the press up.
  const decide = (id: string, decision: 'proceed' | 'cancel') => {
    decisions.set(id, decision)
  }

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const one = await read($, held)
    const { Text } = $.ui.resolve(e)
    if (!one) return <Text dimColor>Nothing held.</Text>
    return report($, e, one, decide, { theme, total: timeoutSeconds, columns: e.props.bodyColumns })
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const one = await read($, held)
    if (!one || one.where !== 'band' || e.props.hasSurvey) return next(e)
    // a held command takes the whole band until answered; the key lets the band order place it
    return stackBands(undefined, 'blast-radius', report($, e, one, decide, { theme, total: timeoutSeconds, columns: e.props.bodyColumns }), 'below', await (bandOrder ??= readBandOrder($).catch(() => [])))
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

function report(
  $: EngineInterface,
  e: Parameters<EngineInterface['ui']['resolve']>[0],
  one: HeldCommand,
  decide: (id: string, d: 'proceed' | 'cancel') => void,
  look: { theme: Theme; total: number; columns: number },
) {
  const { Box, Text, Button } = $.ui.resolve(e)
  const label = { delete: 'Deletes files', 'force-push': 'Force push', migration: 'Database migration' }[one.risk]
  const shown = one.where === 'band' ? one.details.slice(0, 5) : one.details
  const isPlain = look.theme === 'plain'
  const at = { secondsLeft: one.secondsLeft, total: look.total }
  const layout = layoutFor(look.theme, at, look.columns, one.where === 'band')
  const content = (
    <Box flexDirection="column" {...(isPlain ? { paddingX: 1 } : { flexGrow: 1, flexShrink: 1, minWidth: 0 })}>
      <Text>
        <Text color="red" bold>{'⚠ Blast Radius held a command '}</Text>
        <Text dimColor>{`(${label})`}</Text>
      </Text>
      <Text color="yellow" wrap="truncate-end">{`$ ${one.command}`}</Text>
      <Text bold>{one.summary}</Text>
      {shown.map(line => (
        <Text dimColor wrap="truncate-end">{`  ${line}`}</Text>
      ))}
      {one.details.length > shown.length && <Text dimColor>{`  … ${one.details.length - shown.length} more`}</Text>}
      <Box flexDirection="row" gap={1}>
        <Button key="cancel" label="Cancel" hotkey="c" variant="primary" autoFocus onPress={() => decide(one.id, 'cancel')} />
        <Button key="proceed" label="Proceed" hotkey="y" onPress={() => decide(one.id, 'proceed')} />
        {isPlain && one.secondsLeft != null && (
          <Text key="countdown" color={one.secondsLeft <= 10 ? 'yellow' : undefined} dimColor={one.secondsLeft > 10}>
            {`auto-cancels in ${one.secondsLeft} s`}
          </Text>
        )}
      </Box>
      {!isPlain && fuseLine({ Box, Text }, e.surface, at, layout.textColumns)}
    </Box>
  )
  return isPlain ? content : themedWindow({ Box, Text }, e.surface, at, layout, content)
}

// The timeoutSeconds option as whole seconds: a number or a numeric string, 0 to wait forever.
export function timeoutFrom(value: unknown): number {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return DEFAULT_TIMEOUT_SECONDS
  return Math.ceil(n) // a positive fraction stays a timeout, never 0 (wait forever)
}

// What the command would touch, from the tools' own commands.
// Paths the preview can't resolve without running the command: shell variables, command substitution, ~user.
// git in a folder the command names, before any prompt: never run that repo's own fsmonitor hook.
const GIT_ARGS = ['-c', 'core.fsmonitor=false', '--no-optional-locks']
const UNRESOLVED = /[$`]|^~[^/]/
const UNRESOLVED_QUOTED = /[$`~]/ // with quotes around, even ~ and $HOME are unknown

async function measure($: EngineInterface, found: Risk): Promise<Pick<HeldCommand, 'summary' | 'details'>> {
  // ~ and $HOME are expanded here; anything else with a variable is reported as unknown, never as "nothing".
  // Windows sets no HOME unless a shell does: use USERPROFILE there, with the slashes Git Bash reads.
  const home =
    (await $.env.get('HOME').catch(() => undefined)) ||
    (await $.env.get('USERPROFILE').catch(() => undefined))?.replace(/\\/g, '/') ||
    ''
  // With quotes in the command we can't tell '~' (literal) from ~ (home): don't expand, report it instead.
  const expand = (p: string) => (home && !found.hasQuotes ? p.replace(/^~(?=\/|$)/, home).replace(/\$\{HOME\}|\$HOME\b/g, home) : p)
  const cwd = found.cwd ? expand(found.cwd) : undefined
  const unresolved = found.hasQuotes ? UNRESOLVED_QUOTED : UNRESOLVED
  const init = cwd && !unresolved.test(cwd) ? { cwd, timeoutMs: 10_000 } : { timeoutMs: 10_000 }
  try {
    if (found.risk === 'delete') {
      if (found.fromPipe) return { summary: "can't preview: the paths come from a pipeline, check by hand", details: [] }
      const targets = (found.targets ?? []).map(expand)
      // No path named (only -Filter or -Include, which delete from the current folder): never "delete nothing".
      if (targets.length === 0) return { summary: "can't preview: the command names no path, check by hand", details: [] }
      const { bash } = await hostTools($)
      if (!bash) return { summary: "can't preview: Git Bash not found, check by hand", details: [] }
      const unknown = targets.filter(t => unresolved.test(t))
      if (unknown.length > 0 || (cwd !== undefined && unresolved.test(cwd))) {
        const list = unknown.length > 0 ? unknown : [`cd ${found.cwd}`]
        return { summary: `can't preview: ${list.length === 1 ? 'a path uses' : `${list.length} paths use`} a shell variable, check by hand`, details: list.slice(0, MAX_LISTED) }
      }
      // Unquoted $t expands globs, and nothing else, without running the command. A name starting with `-`
      // (a file called `-delete` matched by `*`) goes in as `./-delete`, so du and find never read it as a flag.
      // IFS is a newline only, so a path with spaces stays one word; globs still expand.
      const script =
        "IFS=$'\\n'; " +
        'shopt -s nullglob; for t in "$@"; do for p in $t; do [ -e "$p" ] || continue; case $p in -*) p=./$p ;; esac; ' +
        'echo "S $(du -sk -- "$p" | cut -f1)"; find "$p" -type f | head -n 5000 | sed "s/^/F /"; done; done'
      const r = await $.process.run([bash, '-c', script, 'blast-radius', ...targets], init)
      const lines = r.stdout.split('\n')
      const files = lines.filter(l => l.startsWith('F ')).map(l => short(l.slice(2), targets))
      const kb = lines.filter(l => l.startsWith('S ')).reduce((sum, l) => sum + Number(l.slice(2)), 0)
      if (files.length === 0 && kb === 0) {
        // A relative path is looked up from the command's cd, else the session folder: say which, the shell may be elsewhere.
        const isRelative = targets.some(t => !/^([/~]|[A-Za-z]:)/.test(t))
        return { summary: `delete nothing that exists right now${isRelative ? ` (relative paths checked from ${cwd ?? 'the session folder'})` : ''}`, details: [] }
      }
      return {
        summary: `delete ${files.length >= 5000 ? '5000+' : files.length} file${files.length === 1 ? '' : 's'} (${size(kb)})`,
        details: files.slice(0, MAX_LISTED),
      }
    }
    const { git } = await hostTools($)
    if (found.risk === 'force-push') {
      if (!git) return { summary: "can't preview: Git not found, check by hand", details: [] }
      const lost = await $.process.run([git, ...GIT_ARGS, 'log', '--oneline', 'HEAD..@{u}'], init)
      const ahead = await $.process.run([git, ...GIT_ARGS, 'log', '--oneline', '@{u}..HEAD'], init)
      const gone = lost.stdout.split('\n').filter(Boolean)
      const added = ahead.stdout.split('\n').filter(Boolean)
      return {
        summary: `overwrite the remote branch: ${gone.length} remote commit${gone.length === 1 ? '' : 's'} lost, ${added.length} pushed (as of the last fetch)`,
        details: [...gone.map(c => `lost   ${c}`), ...added.map(c => `pushed ${c}`)].slice(0, MAX_LISTED),
      }
    }
    const status = git ? (await $.process.run([git, ...GIT_ARGS, 'status', '--porcelain'], init)).stdout : ''
    const touched = status.split('\n').filter(l => /migrat|schema|prisma|supabase|drizzle/i.test(l))
    return {
      summary: 'change the database schema (not previewable here)',
      details: touched.map(l => `uncommitted ${l.trim()}`).slice(0, MAX_LISTED),
    }
  } catch {
    return { summary: `run a risky ${found.risk} command (could not measure it)`, details: [] }
  }
}

// A path from the folder being deleted (build/chunk-1.js), not the whole path.
function short(file: string, targets: string[]) {
  for (const t of targets) {
    const base = t.replace(/\/+$/, '')
    const parent = base.includes('/') ? base.slice(0, base.lastIndexOf('/') + 1) : ''
    if (parent && file.startsWith(parent)) return file.slice(parent.length)
  }
  return file
}

function size(kb: number) {
  if (kb >= 1024 * 1024) return `${(kb / 1024 / 1024).toFixed(1)} GB`
  if (kb >= 1024) return `${(kb / 1024).toFixed(1)} MB`
  return `${kb} KB`
}

// Where the preview's shell and git live on this host, and the command the hold loop waits a quarter second
// with; null where there is none.
type HostTools = { bash: string | null; git: string | null; wait: string[] | null }
const POSIX_TOOLS: HostTools = { bash: 'bash', git: 'git', wait: ['sleep', '0.25'] }
const NO_TOOLS: HostTools = { bash: null, git: null, wait: null } // on Windows, never PATH's: it may be WSL's, or an .exe in the folder
let hostToolsFound: Promise<HostTools> | undefined // looked up once per session

function hostTools($: EngineInterface): Promise<HostTools> {
  return (hostToolsFound ??= findHostTools($).catch(() => NO_TOOLS))
}

// Forgets the host tools found, for tests.
export function resetHostTools() {
  hostToolsFound = undefined
}

// Off Windows: bash, git and sleep from PATH. On Windows: Git for Windows' own bash.exe, git.exe and sleep.exe
// by full path, since PATH's `bash` is often WSL's launcher (C:\Windows\System32\bash.exe), which garbles the
// preview's arguments, `sleep` is no executable there at all, and a bare name is looked up in the working folder
// first (a git.exe in the folder a command cds to). Without Git, Windows' own PowerShell waits.
async function findHostTools($: EngineInterface): Promise<HostTools> {
  // Windows gives every process OS=Windows_NT; macOS and Linux don't set it. Past here, a failure finds nothing.
  if ((await $.env.get('OS').catch(() => undefined)) !== 'Windows_NT') return POSIX_TOOLS
  const exists = (path: string) => $.fs.exists(path).catch(() => false)
  const pinned = await $.env.get('CLAUDE_CODE_GIT_BASH_PATH').catch(() => undefined) // Claude Code's own setting for Git Bash
  const programFiles = await $.env.get('ProgramFiles').catch(() => undefined)
  const programW6432 = await $.env.get('ProgramW6432').catch(() => undefined)
  const localAppData = await $.env.get('LOCALAPPDATA').catch(() => undefined)
  const roots = [
    pinned?.replace(/[\\/](usr[\\/])?bin[\\/]bash\.exe$/i, ''),
    programFiles && `${programFiles}\\Git`,
    programW6432 && `${programW6432}\\Git`,
    localAppData && `${localAppData}\\Programs\\Git`,
    'C:\\Program Files\\Git',
  ].filter((root): root is string => !!root)
  let bash = pinned && (await exists(pinned)) ? pinned : null
  let git: string | null = null
  let sleep: string | null = null
  for (const root of roots) {
    if (!bash && (await exists(`${root}\\bin\\bash.exe`))) bash = `${root}\\bin\\bash.exe`
    for (const at of ['cmd', 'bin', 'mingw64\\bin']) {
      if (!git && (await exists(`${root}\\${at}\\git.exe`))) git = `${root}\\${at}\\git.exe`
    }
    if (!sleep && (await exists(`${root}\\usr\\bin\\sleep.exe`))) sleep = `${root}\\usr\\bin\\sleep.exe`
  }
  if (sleep) return { bash, git, wait: [sleep, '0.25'] }
  const powershell = `${(await $.env.get('SystemRoot').catch(() => undefined)) || 'C:\\Windows'}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`
  const wait = (await exists(powershell)) ? [powershell, '-NoProfile', '-NonInteractive', '-Command', 'Start-Sleep -Milliseconds 250'] : null
  return { bash, git, wait }
}

// A quarter-second wait. A process run doesn't count against the hook's time limit, and real time passes
// while a test's clock stands still. $.clock.sleep counts against it, so it is the last resort only: should
// the hook overrun, its .catch cancels the command. Never throws: the loops check the signal themselves.
async function pause($: EngineInterface, signal: AbortSignal) {
  const { wait } = await hostTools($)
  if (wait && (await $.process.run(wait).then(() => true, () => false))) return
  await $.clock.sleep(250, { signal }).catch(() => {})
}
