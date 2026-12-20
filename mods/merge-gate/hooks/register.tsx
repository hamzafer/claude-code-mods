// Merge Gate: CI, the Codex second-opinion review and the merge in one view.
//   - `codex review`: preflights ~/.codex/config.toml for the Ollama takeover, requires the
//     gpt-5.6-luna model, allows one pass per PR, and never `codex exec`.
//   - `gh pr merge`: holds the merge when CI is not green or Codex has not run, and asks.
//   - A band above the prompt for the current branch's PR, and /gate (/gate rerun).
import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, ToolCallResult } from 'claude-code'

import type { GateStatus } from '../types'
import { bandsFile, orderRows, parseOrder, stackBands } from './bands'

const LUNA = 'gpt-5.6-luna'

// These read bare()'s output, where a word is already spelled as bash reads it (\env, x''args: env, xargs).
// A command counts only where the shell starts one: at the start, after ; & | ( { or a backtick,
// on a new line, or after an option that runs a command on each file found: find's -exec, -execdir,
// -ok or -okdir (whatever find's expression before it), fd's -x, -X, --exec or --exec-batch.
// Before it may come VAR=x, wrappers (sudo, env, npx, timeout 900, nohup, xargs, flock <file>...),
// shell keywords (if, then, !...), options and numbers; between the tool and its subcommand, global
// options (codex -c k=v exec, gh -R o/r pr merge).
// Words are bounded by [^\s;&|()] and the prefix is capped, so a long command cannot make the match slow.
// Commands that run gh with the PR as their own input, so merge-gate can't tell which PR it is.
const PR_FROM_INPUT = ['xargs', 'parallel'] // wrappers: xargs gh pr merge
const EXEC_ACTIONS = ['-exec', '-execdir', '-ok', '-okdir', '-x', '-X', '--exec', '--exec-batch'] // find . -exec gh pr merge {} \;, fd -x gh pr merge
const START = String.raw`(?:^|[\n;&|({\x60]|(?<!\S)(?:${EXEC_ACTIONS.join('|')})(?=[ \t]))[ \t]*`
const WORD = String.raw`[^\s;&|()\x60]`
const PATH = String.raw`(?:${WORD}*/)?`
const WRAPPERS = `sudo|doas|env|npx|bunx|pnpx|time|timeout|nohup|nice|ionice|setsid|chronic|watch|busybox|flock|caffeinate|stdbuf|${PR_FROM_INPUT.join('|')}|command|builtin|exec|if|elif|while|until|then|do|else|!`
const WITH_ARG = 'flock' // wrappers that take one word before the command: flock <lockfile> gh pr merge
const PREFIX = String.raw`(?:(?:\w+=${WORD}*|${PATH}(?:${WRAPPERS})(?![\w-])|${PATH}(?:${WITH_ARG})[ \t]+[^\s;&|()\x60-]${WORD}*|-${WORD}+(?:[ \t]+[^\s;&|()\x60-]${WORD}*)?|\d[\w.]*)[ \t]+){0,8}`
const OPTS = String.raw`(?:\s+-\S+(?:\s+[^\s;&|)\x60-]\S*)?)*`
const at = (tool: string, ...sub: string[]) =>
  String.raw`${START}${PREFIX}${PATH}${tool}${sub.map(s => OPTS + String.raw`\s+` + s).join('')}(?![\w-])`
// A command that runs the next string as shell code (bash -c, sh -lc, eval, env -S) or a heredoc (bash <<EOF).
const RUNNERS = [String.raw`(?:ba|z|da|k)?sh\s+(?:-\S+\s+)*-\w*c\s+`, String.raw`eval\s+`, String.raw`env\s+(?:-\S+\s+)*(?:-\w*S\s*|--split-string(?:=|\s+))`]
const RUNNER = new RegExp(String.raw`(?:^|[\s;&|({\x60])(?:\S*/)?(?:${RUNNERS.join('|')})$`)
const SHELL_HEREDOC = /(?:^|[\s;&|({`])(?:ba|z|da|k)?sh(?:\s+-\S+)*\s*$/
const CODEX_EXEC = new RegExp(at('codex', 'exec'))
const CODEX_REVIEW = new RegExp(at('codex', 'review'))
const GH_MERGE = new RegExp(at('gh', 'pr', 'merge'))
const GH_API = new RegExp(at('gh', 'api'), 'g') // global, for matchAll: any gh api call may be the merge

// Held by the host, so the band survives a hot reload of this file.
const status = atom({ plugin: 'merge-gate', key: 'status' } as const, null as GateStatus | null)

type Pr = { number: number; title: string; branch: string; url: string }
type Checks = { pass: number; fail: number; pending: number; failing: string[] }

let bandOrder: Promise<string[]> | undefined // read once per session: restart to apply

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const r = await next(e)
    await $.command.register({ name: 'gate', description: "Show the PR's CI, Codex review and merge status; /gate rerun retries failed CI", argumentHint: '[rerun]' }).catch(() => {}) // a name Claude Code already has is refused: start anyway
    void refresh($).catch(() => {}) // background; a failed refresh just keeps the last band
    return r
  })

  on('turn.complete', async ($, e, next) => {
    const r = await next(e)
    if (!e.agentId) void refresh($).catch(() => {}) // in the background, so the turn ends at once
    return r
  })

  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const shell = bare(e.command) // what the shell runs, without quoted text, heredoc bodies or comments
    if (CODEX_EXEC.test(shell)) {
      return { deny: 'merge-gate: `codex exec` can edit the branch. The rule is review only: use `codex review`.' }
    }
    if (CODEX_REVIEW.test(shell)) return codexReview($, e.command, () => next(e))
    const named = prArgs(shell)
    if (named !== undefined) return merge($, named, e.command, () => next(e))
    return next(e)
  })

  on('command.run', { command: 'gate' }, async ($, e) => {
    if (e.args.trim() === 'rerun') return { text: await rerun($) }
    const s = await refresh($)
    return { text: s ? describeStatus(s) : 'No open PR for this branch.' }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const rest = await next(e) // what other mods and Claude Code draw here stays
    const s = await read($, status)
    if (e.props.hasSurvey || !s) return rest

    const { Text } = $.ui.resolve(e)
    const ci = s.fail > 0 ? 'red' : s.pending > 0 ? 'yellow' : 'green'
    const mine = (
      <Text wrap="truncate-end">
        <Text bold>{` ⛙ PR #${s.pr} `}</Text>
        <Text color={ci}>
          {s.fail > 0 ? `CI ✗ ${s.fail} failing` : s.pending > 0 ? `CI … ${s.pending} running` : `CI ✓ ${s.pass}`}
        </Text>
        <Text dimColor>{'  ·  '}</Text>
        <Text color={s.codex > 0 ? 'green' : 'yellow'}>{`Codex ${Math.min(s.codex, 1)}/1`}</Text>
        {s.fail > 0 && <Text dimColor>{'  ·  /gate rerun'}</Text>}
        <Text dimColor>{`  ·  ${s.title}`}</Text>
      </Text>
    )
    return stackBands(rest, 'merge-gate', mine, 'above', await (bandOrder ??= readBandOrder($).catch(() => []))) // above what other mods draw, unless the band order says otherwise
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

async function codexReview($: EngineInterface, command: string, run: () => Promise<ToolCallResult>): Promise<ToolCallResult> {
  const home = (await $.env.get('HOME')) ?? ''
  const config = await $.fs.read(`${home}/.codex/config.toml`).catch(() => '')
  if (isOllama(config)) {
    return {
      deny:
        "merge-gate: ~/.codex/config.toml points at Ollama (the Ollama app's ChatGPT toggle is on), so the review would go to a local model. " +
        'Stop and ask the user to switch the toggle off. Do not edit the config.',
    }
  }
  if (!/\bmodel\s*=\s*\\?["']?gpt-5\.6-luna["'\s]/.test(`${command} `)) {
    return { deny: `merge-gate: Codex reviews run on ${LUNA} only. Add -c 'model="${LUNA}"' to the command.` }
  }
  const key = await codexKey($, await runDir($, command))
  const done = Number((await $.store.get(key)) ?? 0)
  if (done >= 1) {
    return { deny: 'merge-gate: Codex already reviewed this PR once (rule: one pass per PR). Fix or answer its findings instead of running it again.' }
  }
  await $.store.set(key, done + 1) // counted when it starts: a quota error is not a reason to retry
  void refresh($).catch(() => {}) // background; a failed refresh just keeps the last band
  return run()
}

async function merge($: EngineInterface, named: Named | null, command: string, run: () => Promise<ToolCallResult>): Promise<ToolCallResult> {
  const dir = await runDir($, command)
  const pr = named && (await currentPr($, dir, named))
  if (!named || (!pr && (named.pr || named.repo))) {
    return {
      deny: 'merge-gate: could not find the PR that `gh pr merge` names, so the merge is held. Name it in the command itself: its number, URL or branch, and -R owner/repo for another repo.',
    }
  }
  if (!pr) return run()
  const checks = await ciChecks($, pr.url, dir)
  const codex = Number((await $.store.get(await codexKey($, dir, pr))) ?? 0)
  const missing = [
    checks.fail > 0 && `CI has ${checks.fail} failing (${checks.failing.join(', ')})`,
    checks.pending > 0 && `CI has ${checks.pending} still running`,
    codex === 0 && 'Codex has not reviewed it',
  ].filter((x): x is string => typeof x === 'string')
  if (missing.length === 0) return run()

  let answer = 'Hold'
  try {
    answer = await $.ui.ask(`merge-gate: PR #${pr.number} is not ready: ${missing.join('; ')}. Merge anyway?`, {
      options: ['Hold', 'Merge anyway'],
      header: 'Merge Gate',
    })
  } catch {
    // no one to ask: hold
  }
  if (answer === 'Merge anyway') return run()
  return { deny: `merge-gate: held the merge of PR #${pr.number}: ${missing.join('; ')}. Finish those first${checks.fail > 0 ? ' (failed CI: /gate rerun)' : ''}.` }
}

// The command as the shell reads it: heredoc bodies, quoted text and # comments blanked, so text
// that merely mentions a command (a grep pattern, a commit message, a note) is not taken for one.
// What the shell does run is kept: $( ) and backticks inside double quotes, the string given to
// bash -c or eval, a heredoc fed to a shell, and a quoted word that could name a PR or repo
// ("42", "fix-x", "o/r", a URL). A word is spelled as bash reads it: empty quotes inside it and
// backslashes before a plain character go (x''args, x\args: xargs); an empty word ('') stays.
export function bare(command: string): string {
  // The rest of the opener line (cat <<EOF | codex ...) is kept; only the body goes.
  const text = command.replace(/<<-?[ \t]*(['"]?)(\w+)\1([^\n]*)\n([\s\S]*?)\n[ \t]*\2[ \t]*(?=\n|$)/g, (_m, _q, _tag, tail: string, body: string, at: number) =>
    SHELL_HEREDOC.test(command.slice(command.lastIndexOf('\n', at - 1) + 1, at)) ? `${tail}\n${body}\n` : `${tail}\n`,
  )
  let i = 0

  // A quoted string the shell runs as a command, or a quoted PR-like word: what to keep of it, if anything.
  const keep = (out: string, inner: string) => (RUNNER.test(out) ? `(${bare(inner)})` : /^[\w./:@+-]+$/.test(inner) ? inner : null)
  // Empty quotes at i (two characters) inside a word, where bash reads them as nothing.
  const wordChar = (c = ' ') => /[^\s;&|()<>\x60]/.test(c)
  const inWord = () => wordChar(text[i - 1]) || wordChar(text[i + 2])

  // Plain shell, up to `stop` (the ) or backtick that closes a substitution) or the end.
  const plain = (stop?: string): string => {
    let out = ''
    let depth = 0
    while (i < text.length) {
      const c = text[i]
      if (c === stop && (stop !== ')' || depth === 0)) {
        i++
        return out
      }
      if (c === '$' && text[i + 1] === "'") {
        let end = i + 2 // $'...' takes backslash escapes, \' among them
        while (end < text.length && text[end] !== "'") end += text[end] === '\\' ? 2 : 1
        out += "''"
        i = end + 1
      } else if ((c === "'" || c === '"') && text[i + 1] === c && inWord()) {
        i += 2
      } else if (c === "'") {
        const end = text.indexOf("'", i + 1) < 0 ? text.length : text.indexOf("'", i + 1)
        out += keep(out, text.slice(i + 1, end)) ?? "''"
        i = end + 1
      } else if (c === '"') {
        let end = i + 1
        while (end < text.length && text[end] !== '"') end += text[end] === '\\' ? 2 : 1
        const kept = keep(out, text.slice(i + 1, end).replace(/\\(.)/g, '$1'))
        i++
        if (kept === null) out += `"${quoted()}"`
        else {
          out += kept
          i = end + 1
        }
      } else if (c === '\\') {
        out += /[\w./:@+,=%^~-]/.test(text[i + 1] ?? '') ? text[i + 1] : text.slice(i, i + 2) // \x is x; \; \| \$ stay escaped
        i += 2
      } else if (c === '#' && (i === 0 || /[\s;&|()`]/.test(text[i - 1]))) {
        const end = text.indexOf('\n', i)
        i = end < 0 ? text.length : end
      } else {
        if (c === '(') depth++
        if (c === ')') depth--
        out += c
        i++
      }
    }
    return out
  }

  // Inside double quotes: the text is dropped, the substitutions are kept.
  const quoted = (): string => {
    let out = ''
    while (i < text.length) {
      const c = text[i]
      if (c === '"') {
        i++
        return out
      }
      if (c === '\\') {
        i += 2
      } else if (c === '$' && text[i + 1] === '(') {
        i += 2
        out += `(${plain(')')})`
      } else if (c === '`') {
        i++
        out += `\`${plain('`')}\``
      } else {
        i++
      }
    }
    return out
  }

  return plain()
}

// Which PR a command merges, and in which repo: Named, or null when merge-gate can't tell which PR
// gh will merge, or undefined when it merges none. Two forms merge a PR:
//   - gh pr merge: the PR is its number, URL or branch (the first word that is not an option or an
//     option's value); the repo a -R/--repo given to gh or to merge.
//   - gh api with -X/--method PUT on repos/<owner>/<repo>/pulls/<n>/merge ({owner}/{repo}: this repo).
// Before gh, a GH_REPO=o/r names the repo (an option wins over it, as in gh). Null for gh run by a
// command that supplies the PR (xargs, parallel, find -exec, fd -x), GH_HOST or a GH_REPO set earlier
// in the command, a quote or $( left open, or a PUT whose endpoint is not written out or on another host.
type Named = { pr?: string; repo?: string }
export function prArgs(shell: string): Named | null | undefined {
  const m = GH_MERGE.exec(shell)
  if (m) return readGh(shell, m, PR_MERGE)
  for (const api of shell.matchAll(GH_API)) {
    const named = readGh(shell, api, API_MERGE)
    if (named !== undefined) return named
  }
  return undefined
}

// A gh command's options that take a value, by each spelling (-R, --repo) -> its long name.
type ValueOpts = Map<string, string>
const valueOpts = (...opts: string[][]) => new Map(opts.flatMap(names => names.map(n => [n, names[names.length - 1]] as [string, string])))
type Args = { words: string[]; opts: Map<string, string | undefined> }
type Form = { opts: ValueOpts; read: (before: Args, after: Args) => Named | null | undefined }

const PR_MERGE: Form = {
  opts: valueOpts(['-b', '--body'], ['-F', '--body-file'], ['-t', '--subject'], ['-A', '--author-email'], ['--match-head-commit'], ['-R', '--repo']),
  read: (before, after) => {
    const repo = after.opts.get('--repo') ?? before.opts.get('--repo')
    return { ...(after.words[0] !== undefined && { pr: after.words[0] }), ...(repo !== undefined && { repo }) }
  },
}

const MERGE_PATH = /(?:^|\/)repos\/([^/]+)\/([^/]+)\/pulls\/([^/?#]+)\/merge\/?(?:[?#].*)?$/
const API_MERGE: Form = {
  opts: valueOpts(['-X', '--method'], ['-H', '--header'], ['-f', '--raw-field'], ['-F', '--field'], ['--input'], ['-q', '--jq'], ['-t', '--template'], ['--hostname'], ['--cache'], ['-p', '--preview']),
  read: (_before, after) => {
    const method = after.opts.get('--method')
    if (method === undefined || (/^[a-z]+$/i.test(method) && method.toUpperCase() !== 'PUT')) return undefined // GET, POST...: not a merge
    const endpoint = after.words[0]
    if (endpoint === undefined || !/^[\w./{}:?=&%-]+$/.test(endpoint)) return null // "$URL", or one xargs supplies
    const path = MERGE_PATH.exec(endpoint)
    if (!path) return undefined
    if (endpoint.includes('://') || after.opts.has('--hostname')) return null // maybe another host
    const here = /^[{:]/.test(path[1] ?? '') // {owner}/{repo} or :owner/:repo: the repo gh runs in
    return { pr: path[3], ...(!here && { repo: `${path[1]}/${path[2]}` }) }
  },
}

// The gh command matched at `m`, read by its form, with what comes before gh on its line.
function readGh(shell: string, m: RegExpExecArray | RegExpMatchArray, form: Form): Named | null | undefined {
  const index = m.index ?? 0
  const inBacktick = (shell.slice(0, index + 1).match(/(?<!\\)\x60/g)?.length ?? 0) % 2 === 1
  const rest = commandWords(shell.slice(index + m[0].length).replace(/\\\n/g, ' '), inBacktick) // a line continued with \ goes on
  if (!rest) return null
  const head = m[0].split(/\s+/)
  const gh = head.findIndex(w => /(?:^|[^\w-])gh$/.test(w))
  const named = form.read(readArgs(head.slice(gh + 1), form.opts), readArgs(rest, form.opts)) // options before merge: gh -R o/r pr merge
  if (!named) return named
  if (EXEC_ACTIONS.includes(head[0] ?? '')) return null // find -exec gh pr merge {}: the PR is a file find names
  if (/\bGH_(?:REPO|HOST)\b/.test(shell.slice(0, index))) return null
  let envRepo: string | undefined
  for (const word of head.slice(0, gh)) {
    const command = /[^/({`;&|\s]+$/.exec(word)?.[0]
    const repo = /^GH_REPO=([^"'$]+)$/.exec(word)?.[1]
    if (repo) envRepo = repo
    else if (/GH_(?:REPO|HOST)/.test(word)) return null
    // env -i, env - or sudo after GH_REPO=: gh may run without it, so it is not the repo checked
    else if (envRepo && /^(?:-i|-|--ignore-environment)$|(?:^|[^\w-])sudo$/.test(word)) return null
    if (/(?:^|[;&|({`])\w+=/.test(word)) continue
    if (command !== undefined && PR_FROM_INPUT.includes(command)) return null
  }
  return { ...(envRepo !== undefined && { repo: envRepo }), ...named }
}

// The words and value options of a gh command, as gh reads them: --long=x or --long x; a short one
// takes the rest of its word or the next word, also at the end of a run of flags (-Ro/r, -R=o/r, -dR o/r).
function readArgs(words: string[], opts: ValueOpts): Args {
  const args: Args = { words: [], opts: new Map() }
  for (let i = 0; i < words.length; i++) {
    const word = words[i] ?? ''
    if (!word.startsWith('-')) {
      args.words.push(word)
      continue
    }
    let name: string | undefined
    let value: string | undefined
    if (word.startsWith('--')) {
      const eq = word.indexOf('=')
      name = opts.get(eq < 0 ? word : word.slice(0, eq))
      if (eq >= 0) value = word.slice(eq + 1)
    } else {
      const at = [...word].findIndex((c, k) => k > 0 && opts.has(`-${c}`))
      if (at >= 0) {
        name = opts.get(`-${word[at]}`)
        value = word.slice(at + 1).replace(/^=/, '') || undefined
      }
    }
    if (name !== undefined) args.opts.set(name, value ?? words[++i]) // else a flag: --squash, -d...
  }
  return args
}

// The words of a command, up to where it ends: ; & | a newline, or the ) or backtick that closes
// what it runs in. A quoted string, $( ) or backtick stays one word, as the shell reads it.
// Redirections and their targets are dropped. Null when a quote or ( is left open.
const REDIRECT = /^(?:\d*[<>](?!\()|&>)/ // >log, 2>&1, &>x; not <( ), which is a word
export function commandWords(text: string, inBacktick = false): string[] | null {
  const words: string[] = []
  const open: string[] = [] // the quotes, ( and backticks the reader is inside
  let word = ''
  let target = false // the next word is where a redirection goes
  const flush = () => {
    if (!word) return
    if (target) target = false
    else if (REDIRECT.test(word)) target = /^(?:\d*|&)[<>]+&?$/.test(word)
    else words.push(word)
    word = ''
  }
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    const top = open[open.length - 1]
    if (c === '\\' && top !== "'") {
      word += text.slice(i, i + 2)
      i++
      continue
    }
    if (top === undefined) {
      if (c === ')' || (c === '\x60' && inBacktick) || /[;|\n]/.test(c) || (c === '&' && text[i + 1] !== '>' && !/[<>]$/.test(word))) break
      if (/\s/.test(c)) {
        flush()
        continue
      }
      if ((c === '<' || c === '>') && !/^(?:\d*|&)$/.test(word) && !REDIRECT.test(word)) flush() // fix-x>log: the word ends here
    }
    if (c === (top === '(' ? ')' : top)) open.pop()
    else if (top !== "'" && /["'(\x60]/.test(c)) open.push(c)
    word += c
  }
  flush()
  return open.length ? null : words
}

// Ollama's ChatGPT toggle rewrites the config to a local server or an Ollama model.
export function isOllama(config: string) {
  const base = /^\s*openai_base_url\s*=\s*"([^"]*)"/m.exec(config)?.[1] ?? ''
  const model = /^\s*model\s*=\s*"([^"]*)"/m.exec(config)?.[1] ?? ''
  return /127\.0\.0\.1:11434|localhost:11434/.test(base) || /^(gemma|llama|qwen|mistral|deepseek|phi|gpt-oss)/i.test(model) || /:\d+b\b|:latest$/.test(model)
}

// The folders a command moves to before it runs the rest: each leading `cd X &&` or `cd X;`
// (also inside a leading `(` or `{`), quoted or not, then the same inside a leading
// `bash -c '...'` or `eval '...'`. Paths are returned as written, in order.
const LEAD_CD = /^[\s({]*cd[ \t]+(?:'([^']*)'|"((?:[^"\\]|\\.)*)"|((?:[^\s;&|()'"`\\]|\\.)+))[ \t]*(?:&&|;|\n)/
const LEAD_RUNNER = /^[\s({]*(?:(?:ba|z|da|k)?sh\s+(?:-\S+\s+)*-\w*c|eval)\s+(?:'([^']*)'|"((?:[^"\\]|\\.)*)")/
export function cdTargets(command: string): string[] {
  const dirs: string[] = []
  let rest = command
  for (;;) {
    const m = LEAD_CD.exec(rest)
    if (!m) break
    dirs.push(m[1] ?? m[2]?.replace(/\\(.)/g, '$1') ?? m[3].replace(/\\(.)/g, '$1'))
    rest = rest.slice(m[0].length)
  }
  const inner = LEAD_RUNNER.exec(rest)
  if (inner) dirs.push(...cdTargets(inner[1] ?? inner[2].replace(/\\(.)/g, '$1')))
  return dirs
}

// `to` resolved against the folder `from` (absolute), with `~` as `home`. Null when only the
// shell knows: a variable or glob, `cd -` or another option, `~user`.
export function resolveDir(from: string, to: string, home: string): string | null {
  if (/[$`*?]/.test(to) || to.startsWith('-') || /^~[^/]/.test(to)) return null
  const path = to === '~' || to.startsWith('~/') ? home + to.slice(1) : to.startsWith('/') ? to : `${from}/${to}`
  const parts: string[] = []
  for (const p of path.split('/')) {
    if (p === '' || p === '.') continue
    if (p === '..') parts.pop()
    else parts.push(p)
  }
  return `/${parts.join('/')}`
}

// Where the command really runs: the session's folder, moved by any leading `cd`.
async function runDir($: EngineInterface, command: string): Promise<string> {
  let dir = await $.session.cwd()
  const targets = cdTargets(command)
  if (targets.length === 0) return dir
  const home = (await $.env.get('HOME')) ?? ''
  for (const t of targets) {
    const next = resolveDir(dir, t, home)
    if (next === null) break // `cd $X`, `cd -`: keep the last folder we know
    dir = next
  }
  return dir
}

// One counter per PR (or per branch before it has one), shared across sessions and worktrees.
// A PR's counter is keyed by its URL, so a merge named by -R, GH_REPO or URL finds the review of
// that PR only. It is read from the folder the command runs in, not the session's, so a review
// started with `cd <worktree> && codex review` counts for that worktree's PR. Before a PR, the
// repo is the main checkout (git's common dir), the same for every worktree of it.
async function codexKey($: EngineInterface, dir: string, known?: Pr | null) {
  const pr = known ?? (await currentPr($, dir))
  if (pr) return `codex:${pr.url}`
  const common = await $.process.run(['git', 'rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: dir }).catch(() => null)
  const path = common?.exitCode === 0 ? common.stdout.trim() : ''
  const repo = /^\/[^\n]*$/.test(path) ? path.replace(/\/\.git\/?$/, '') : dir // old git prints a relative path
  const branch = await $.process.run(['git', 'branch', '--show-current'], { cwd: dir }).catch(() => null)
  return `codex:${repo}@${(branch?.exitCode === 0 && branch.stdout.trim()) || dir}` // detached HEAD: per folder
}

async function currentPr($: EngineInterface, dir?: string, named?: { pr?: string; repo?: string }): Promise<Pr | null> {
  const args = ['gh', 'pr', 'view', ...(named?.pr ? [named.pr] : []), ...(named?.repo ? ['-R', named.repo] : []), '--json', 'number,title,headRefName,state,url']
  const r = await $.process.run(args, { timeoutMs: 15_000, ...(dir ? { cwd: dir } : {}) }).catch(() => null)
  if (!r || r.exitCode !== 0) return null
  try {
    const o = JSON.parse(r.stdout) as { number: number; title: string; headRefName: string; state: string; url: string }
    if (o.state !== 'OPEN') return null
    return { number: o.number, title: o.title, branch: o.headRefName, url: o.url }
  } catch {
    return null
  }
}

export function countChecks(json: string): Checks {
  try {
    const rows = JSON.parse(json) as { name: string; bucket: string }[]
    return {
      pass: rows.filter(c => c.bucket === 'pass' || c.bucket === 'skipping').length,
      fail: rows.filter(c => c.bucket === 'fail' || c.bucket === 'cancel').length,
      pending: rows.filter(c => c.bucket === 'pending').length,
      failing: rows.filter(c => c.bucket === 'fail' || c.bucket === 'cancel').map(c => c.name),
    }
  } catch {
    return { pass: 0, fail: 0, pending: 0, failing: [] }
  }
}

async function ciChecks($: EngineInterface, pr: number | string, dir?: string) {
  const r = await $.process.run(['gh', 'pr', 'checks', String(pr), '--json', 'name,bucket'], { timeoutMs: 15_000, ...(dir ? { cwd: dir } : {}) }).catch(() => null)
  return countChecks(r?.stdout ?? '[]') // gh exits non-zero while checks fail or run; the JSON is still there
}

async function refresh($: EngineInterface): Promise<GateStatus | null> {
  const pr = await currentPr($)
  if (!pr) {
    await update($, status, () => null)
    return null
  }
  const checks = await ciChecks($, pr.number)
  const codex = Number((await $.store.get(await codexKey($, await $.session.cwd(), pr))) ?? 0)
  const s: GateStatus = { pr: pr.number, title: pr.title, branch: pr.branch, ...checks, codex }
  await update($, status, () => s)
  return s
}

async function rerun($: EngineInterface) {
  const pr = await currentPr($)
  if (!pr) return 'No open PR for this branch.'
  const list = await $.process.run(['gh', 'run', 'list', '--branch', pr.branch, '--json', 'databaseId,conclusion,name', '-L', '20'], { timeoutMs: 15_000 })
  const runs = (JSON.parse(list.stdout || '[]') as { databaseId: number; conclusion: string; name: string }[]).filter(r => r.conclusion === 'failure')
  if (runs.length === 0) return `No failed runs on ${pr.branch}.`
  const done: string[] = []
  for (const r of runs) {
    const x = await $.process.run(['gh', 'run', 'rerun', String(r.databaseId), '--failed'], { timeoutMs: 30_000 })
    done.push(`${r.name}: ${x.exitCode === 0 ? 'retriggered' : `failed (${x.stderr.trim().slice(0, 80)})`}`)
  }
  void refresh($).catch(() => {}) // background; a failed refresh just keeps the last band
  return `Reran failed jobs on PR #${pr.number}:\n${done.map(d => `- ${d}`).join('\n')}`
}

export function describeStatus(s: GateStatus) {
  const ready = s.fail === 0 && s.pending === 0 && s.codex > 0
  return [
    `PR #${s.pr}: ${s.title}`,
    `- CI: ${s.pass} passing, ${s.fail} failing${s.failing.length ? ` (${s.failing.join(', ')})` : ''}, ${s.pending} running`,
    `- Codex review: ${s.codex > 0 ? 'done' : 'not run yet'}`,
    `- ${ready ? 'Ready to merge' : 'Not ready to merge'}`,
  ].join('\n')
}
