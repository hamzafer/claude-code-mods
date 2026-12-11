// Blast Radius: holds risky Bash and PowerShell commands and shows what they would change.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { HeldCommand } from '../types'
import { bandsFile, orderRows, parseOrder, stackBands } from './bands'

const PANE = 'blast-radius'
const MAX_LISTED = 200
const DEFAULT_TIMEOUT_SECONDS = 60

// Held by the host, so the drawing redraws when a command is held or released.
const held = atom({ plugin: 'blast-radius', key: 'held' } as const, null as HeldCommand | null)

const MIGRATION =
  /\b(prisma\s+(migrate|db\s+push)|supabase\s+(db\s+(reset|push)|migration\s+up)|drizzle-kit\s+(push|migrate)|knex\s+migrate|sequelize(-cli)?\s+db:migrate|rails\s+db:(migrate|reset|drop)|alembic\s+(upgrade|downgrade)|typeorm\s+migration:run)\b/

// fromPipe: the paths come down a pipeline (`Get-ChildItem | Remove-Item -Recurse`), so none are named.
type Risk = { risk: HeldCommand['risk']; cwd?: string; targets?: string[]; hasQuotes?: boolean; fromPipe?: boolean }

// How each shell tool's command is read; any other tool passes through.
const READERS = new Map<string, (command: string) => Risk | null>([
  ['Bash', command => classify(command)],
  ['PowerShell', command => classifyPowerShell(command)],
])

let bandOrder: Promise<string[]> | undefined // read once per session: restart to apply

export const register: Register = (on, options) => {
  // How long a held command waits for a press before it is cancelled; 0 waits forever.
  const timeoutSeconds = timeoutFrom(options.timeoutSeconds)
  // The press of a Button, by held command id.
  const decisions = new Map<string, 'proceed' | 'cancel'>()
  // The call holding the pane now. Checked and claimed in one step, so two waiting calls can't both take it.
  let holder: string | null = null

  // No { tool } matcher: one matcher names one tool, and both shells run commands.
  on('tool.call', async ($, e, next) => {
    const command = (e as unknown as { command?: unknown }).command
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

      if (decision === 'proceed') return next(e) // runs as written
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
  })

  // The hook's loop picks the press up.
  const decide = (id: string, decision: 'proceed' | 'cancel') => {
    decisions.set(id, decision)
  }

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const one = await read($, held)
    const { Text } = $.ui.resolve(e)
    if (!one) return <Text dimColor>Nothing held.</Text>
    return report($, e, one, decide)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const one = await read($, held)
    if (!one || one.where !== 'band' || e.props.hasSurvey) return next(e)
    // a held command takes the whole band until answered; the key lets the band order place it
    return stackBands(undefined, 'blast-radius', report($, e, one, decide), 'below', await (bandOrder ??= readBandOrder($).catch(() => [])))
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
  const file = bandsFile(await $.env.get('CLAUDE_CONFIG_DIR'), await $.env.get('HOME'))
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
) {
  const { Box, Text, Button } = $.ui.resolve(e)
  const label = { delete: 'Deletes files', 'force-push': 'Force push', migration: 'Database migration' }[one.risk]
  const shown = one.where === 'band' ? one.details.slice(0, 5) : one.details
  return (
    <Box flexDirection="column" paddingX={1}>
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
        {one.secondsLeft != null && (
          <Text key="countdown" color={one.secondsLeft <= 10 ? 'yellow' : undefined} dimColor={one.secondsLeft > 10}>
            {`auto-cancels in ${one.secondsLeft} s`}
          </Text>
        )}
      </Box>
    </Box>
  )
}

// The timeoutSeconds option as whole seconds: a number or a numeric string, 0 to wait forever.
export function timeoutFrom(value: unknown): number {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return DEFAULT_TIMEOUT_SECONDS
  return Math.ceil(n) // a positive fraction stays a timeout, never 0 (wait forever)
}

// Which risky kind a command is, if any, looking at each part of a compound command.
export function classify(command: string): Risk | null {
  let cwd: string | undefined
  for (const part of command.split(/&&|\|\||;|\n/)) {
    const words = split(part.trim())
    if (words[0] === 'cd' && words[1]) cwd = words[1]
    const at = words.findIndex(w => w === 'rm')
    if (at !== -1 && (at === 0 || words[at - 1] === 'sudo')) {
      const args = words.slice(at + 1)
      const flags = args.filter(a => a.startsWith('-'))
      const isRecursive = flags.some(f => f === '--recursive' || (/^-[a-zA-Z]+$/.test(f) && /[rR]/.test(f)))
      // Quotes are gone after split: remember they were there, so '~' or '$HOME' are not expanded as if bare.
      if (isRecursive) return { risk: 'delete', cwd, targets: args.filter(a => !a.startsWith('-')), ...(/['"\\]/.test(command) ? { hasQuotes: true } : {}) }
    }
    if (words[0] === 'git' && words.includes('push') && words.some(w => w === '-f' || w.startsWith('--force') || /^\+/.test(w))) {
      return { risk: 'force-push', cwd }
    }
    if (MIGRATION.test(part)) return { risk: 'migration', cwd }
  }
  return null
}

const PS_DELETE = new Set(['remove-item', 'rm', 'ri', 'del', 'erase', 'rd', 'rmdir'])
const PS_CD = new Set(['cd', 'set-location', 'sl', 'chdir', 'push-location', 'pushd'])
// Remove-Item parameters, and common ones, whose value is not a path to delete.
const PS_TAKES_VALUE = new Set([
  '-include', '-exclude', '-filter', '-credential', '-stream',
  '-erroraction', '-ea', '-warningaction', '-wa', '-informationaction', '-infa', '-progressaction', '-proga',
  '-errorvariable', '-ev', '-warningvariable', '-wv', '-informationvariable', '-iv',
  '-outvariable', '-ov', '-outbuffer', '-ob', '-pipelinevariable', '-pv',
])

// The same for a PowerShell command: Remove-Item (or an alias) with -Recurse, a force push, a migration.
// Paths come back with forward slashes, as Git Bash reads them.
export function classifyPowerShell(command: string): Risk | null {
  let cwd: string | undefined
  // With quotes, '$HOME' is literal in PowerShell and '~' depends on the parameter: as in classify, report, don't expand.
  const quoted = /['"]/.test(command) ? { hasQuotes: true } : {}
  for (const part of command.split(/&&|\|\||;|\n/)) {
    const segments = part.split('|')
    for (let s = 0; s < segments.length; s++) {
      const segment = segments[s]!
      const words = psSplit(segment.trim())
      const head = (words[0] ?? '').toLowerCase()
      if (PS_CD.has(head)) {
        const to = words.slice(1).find(w => !w.startsWith('-'))
        if (to) cwd = slash(to)
      }
      if (PS_DELETE.has(head)) {
        const args = words.slice(1)
        // -Recurse, or any prefix of it down to -r, maybe with :$true
        if (args.some(a => /^-r(e(c(u(r(s(e)?)?)?)?)?)?(:\$true)?$/i.test(a))) {
          const targets: string[] = []
          for (let i = 0; i < args.length; i++) {
            const a = args[i]!
            const inline = /^-(path|literalpath|lp|pspath):(.+)$/i.exec(a)
            if (inline) targets.push(...inline[2]!.split(','))
            else if (a.startsWith('-')) {
              if (PS_TAKES_VALUE.has(a.toLowerCase())) i++ // skip its value too
            } else targets.push(...a.split(','))
          }
          const paths = targets.filter(Boolean).map(slash)
          return { risk: 'delete', cwd, targets: paths, ...quoted, ...(s > 0 && paths.length === 0 ? { fromPipe: true } : {}) }
        }
      }
      if (head === 'git' && words.includes('push') && words.some(w => w === '-f' || w.startsWith('--force') || /^\+/.test(w))) {
        return { risk: 'force-push', cwd }
      }
      if (MIGRATION.test(segment)) return { risk: 'migration', cwd }
    }
  }
  return null
}

// What the command would touch, from the tools' own commands.
// Paths the preview can't resolve without running the command: shell variables, command substitution, ~user.
// git in a folder the command names, before any prompt: never run that repo's own fsmonitor hook.
const GIT = ['git', '-c', 'core.fsmonitor=false', '--no-optional-locks']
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
      const { bash } = await hostTools($)
      if (!bash) return { summary: "can't preview: Git Bash not found, check by hand", details: [] }
      const targets = (found.targets ?? []).map(expand)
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
    if (found.risk === 'force-push') {
      const lost = await $.process.run([...GIT, 'log', '--oneline', 'HEAD..@{u}'], init)
      const ahead = await $.process.run([...GIT, 'log', '--oneline', '@{u}..HEAD'], init)
      const gone = lost.stdout.split('\n').filter(Boolean)
      const added = ahead.stdout.split('\n').filter(Boolean)
      return {
        summary: `overwrite the remote branch: ${gone.length} remote commit${gone.length === 1 ? '' : 's'} lost, ${added.length} pushed (as of the last fetch)`,
        details: [...gone.map(c => `lost   ${c}`), ...added.map(c => `pushed ${c}`)].slice(0, MAX_LISTED),
      }
    }
    const status = await $.process.run([...GIT, 'status', '--porcelain'], init)
    const touched = status.stdout.split('\n').filter(l => /migrat|schema|prisma|supabase|drizzle/i.test(l))
    return {
      summary: 'change the database schema (not previewable here)',
      details: touched.map(l => `uncommitted ${l.trim()}`).slice(0, MAX_LISTED),
    }
  } catch {
    return { summary: `run a risky ${found.risk} command (could not measure it)`, details: [] }
  }
}

// Shell-like words: quotes kept together, the quotes themselves dropped.
function split(text: string) {
  return (text.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map(w => w.replace(/^["']|["']$/g, ''))
}

// PowerShell words: a quoted run stays inside its word (-LiteralPath:"C:\x y"), the quotes dropped.
function psSplit(text: string) {
  return (text.match(/(?:[^\s"']|"[^"]*"|'[^']*')+/g) ?? []).map(w => w.replace(/["']/g, ''))
}

function slash(path: string) {
  return path.replace(/\\/g, '/')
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

// Where the preview's shell and the hold loop's sleep live on this host; null where there is none.
type HostTools = { bash: string | null; sleep: string | null }
let hostToolsFound: Promise<HostTools> | undefined // looked up once per session

function hostTools($: EngineInterface): Promise<HostTools> {
  return (hostToolsFound ??= findHostTools($).catch(() => ({ bash: 'bash', sleep: 'sleep' })))
}

// Forgets the host tools found, for tests.
export function resetHostTools() {
  hostToolsFound = undefined
}

// Off Windows: bash and sleep from PATH. On Windows: Git for Windows' own bash.exe and sleep.exe by full
// path, since PATH's `bash` is often WSL's launcher (C:\Windows\System32\bash.exe), which garbles the
// preview's arguments, and `sleep` is no executable there at all.
async function findHostTools($: EngineInterface): Promise<HostTools> {
  // Windows gives every process OS=Windows_NT; macOS and Linux don't set it.
  if ((await $.env.get('OS').catch(() => undefined)) !== 'Windows_NT') return { bash: 'bash', sleep: 'sleep' }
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
  let sleep: string | null = null
  for (const root of roots) {
    if (!bash && (await exists(`${root}\\bin\\bash.exe`))) bash = `${root}\\bin\\bash.exe`
    if (!sleep && (await exists(`${root}\\usr\\bin\\sleep.exe`))) sleep = `${root}\\usr\\bin\\sleep.exe`
  }
  return { bash, sleep }
}

// A quarter-second wait. A process run doesn't count against the hook's time limit, and real time passes
// while a test's clock stands still; $.clock.sleep only where there is no sleep to run. Never throws:
// the loops check the signal themselves.
async function pause($: EngineInterface, signal: AbortSignal) {
  const { sleep } = await hostTools($)
  try {
    if (sleep) await $.process.run([sleep, '0.25'])
    else await $.clock.sleep(250, { signal })
  } catch {
    await $.clock.sleep(250, { signal }).catch(() => {})
  }
}
