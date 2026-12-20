// Which PR a Bash command merges, read from bare()'s output. No engine calls here.
import { at, commandWords, EXEC_ACTIONS, PR_FROM_INPUT } from './shell'

// What a command merges:
//   - none: no merge;
//   - unknown: a merge, but merge-gate can't tell which PR gh will merge;
//   - many: merges of more than one PR (gh pr merge 1 && gh pr merge 2), each would need its own check;
//   - pr: one PR, by its number, URL or branch (none: the current branch's), in `repo` (none: this one).
export type Merge = { kind: 'none' } | { kind: 'unknown' } | { kind: 'many' } | { kind: 'pr'; pr?: string; repo?: string }
type Target = Extract<Merge, { kind: 'pr' }>
const NONE: Merge = { kind: 'none' }
const UNKNOWN: Merge = { kind: 'unknown' }

const GH_MERGE = new RegExp(at('gh', 'pr', 'merge'), 'g')
const GH_API = new RegExp(at('gh', 'api'), 'g') // any gh api call may be the merge

// Every gh command that merges is read, so a second merge after the first is not missed. Two forms merge a PR:
//   - gh pr merge: the PR is its number, URL or branch (the first word that is not an option or an
//     option's value); the repo a -R/--repo given to gh or to merge.
//   - gh api with -X/--method PUT on repos/<owner>/<repo>/pulls/<n>/merge ({owner}/{repo}: this repo).
// Before gh, a GH_REPO=o/r names the repo (an option wins over it, as in gh). Unknown for gh run by a
// command that supplies the PR (xargs, parallel, find -exec, fd -x), GH_HOST or a GH_REPO set earlier
// in the command, a quote or $( left open, or a PUT whose endpoint is not written out or on another host.
export function prArgs(shell: string): Merge {
  const found = [...[...shell.matchAll(GH_MERGE)].map(m => [m, PR_MERGE] as const), ...[...shell.matchAll(GH_API)].map(m => [m, API_MERGE] as const)]
  found.sort(([a], [b]) => (a.index ?? 0) - (b.index ?? 0))
  const ticks = backticks(shell)
  const budget = { left: shell.length + 65_536 } // past it, the command is read as unknown: held
  const ghEnv = shell.search(/\bGH_(?:REPO|HOST)\b/)
  const targets = new Map<string, Target>()
  for (const [m, form] of found) {
    const index = m.index ?? 0
    const merge = readGh(shell, m, form, { inBacktick: ticks(index) % 2 === 1, budget, envBefore: ghEnv >= 0 && ghEnv < index })
    if (merge.kind === 'unknown') return merge
    if (merge.kind === 'pr') targets.set(JSON.stringify([merge.pr, merge.repo]), merge)
  }
  if (targets.size > 1) return { kind: 'many' }
  return targets.values().next().value ?? NONE
}

// How many unescaped backticks come up to and with each index; indexes are asked in order.
function backticks(shell: string) {
  let at = 0
  let count = 0
  return (index: number) => {
    for (; at <= index && at < shell.length; at++) if (shell[at] === '\x60' && shell[at - 1] !== '\\') count++
    return count
  }
}

// A gh command's options that take a value, by each spelling (-R, --repo) -> its long name.
type ValueOpts = Map<string, string>
const valueOpts = (...opts: string[][]) => new Map(opts.flatMap(names => names.map(n => [n, names[names.length - 1]] as [string, string])))
type Args = { words: string[]; opts: Map<string, string | undefined> }
type Form = { opts: ValueOpts; read: (before: Args, after: Args) => Merge }

const PR_MERGE: Form = {
  opts: valueOpts(['-b', '--body'], ['-F', '--body-file'], ['-t', '--subject'], ['-A', '--author-email'], ['--match-head-commit'], ['-R', '--repo']),
  read: (before, after) => {
    const repo = after.opts.get('--repo') ?? before.opts.get('--repo')
    return { kind: 'pr', ...(after.words[0] !== undefined && { pr: after.words[0] }), ...(repo !== undefined && { repo }) }
  },
}

const MERGE_PATH = /(?:^|\/)repos\/([^/]+)\/([^/]+)\/pulls\/([^/?#]+)\/merge\/?(?:[?#].*)?$/
const API_MERGE: Form = {
  opts: valueOpts(['-X', '--method'], ['-H', '--header'], ['-f', '--raw-field'], ['-F', '--field'], ['--input'], ['-q', '--jq'], ['-t', '--template'], ['--hostname'], ['--cache'], ['-p', '--preview']),
  read: (_before, after) => {
    const method = after.opts.get('--method')
    if (method === undefined || (/^[a-z]+$/i.test(method) && method.toUpperCase() !== 'PUT')) return NONE // GET, POST...: not a merge
    const endpoint = after.words[0]
    if (endpoint === undefined || !/^[\w./{}:?=&%-]+$/.test(endpoint)) return UNKNOWN // "$URL", or one xargs supplies
    const path = MERGE_PATH.exec(endpoint)
    if (!path) return NONE
    if (endpoint.includes('://') || after.opts.has('--hostname')) return UNKNOWN // maybe another host
    const here = /^[{:]/.test(path[1] ?? '') // {owner}/{repo} or :owner/:repo: the repo gh runs in
    return { kind: 'pr', pr: path[3], ...(!here && { repo: `${path[1]}/${path[2]}` }) }
  },
}

// The gh command matched at `m`, read by its form, with what comes before gh on its line.
type Context = { inBacktick: boolean; budget: { left: number }; envBefore: boolean }
function readGh(shell: string, m: RegExpMatchArray, form: Form, { inBacktick, budget, envBefore }: Context): Merge {
  const rest = commandWords(shell, { from: (m.index ?? 0) + m[0].length, inBacktick, budget })
  if (!rest) return UNKNOWN
  const head = m[0].split(/\s+/)
  const gh = head.findIndex(w => /(?:^|[^\w-])gh$/.test(w))
  const merge = form.read(readArgs(head.slice(gh + 1), form.opts), readArgs(rest, form.opts)) // options before merge: gh -R o/r pr merge
  if (merge.kind !== 'pr') return merge
  if (EXEC_ACTIONS.includes(head[0] ?? '')) return UNKNOWN // find -exec gh pr merge {}: the PR is a file find names
  if (envBefore) return UNKNOWN // GH_REPO or GH_HOST set earlier: export GH_REPO=o/r; gh pr merge 1
  let envRepo: string | undefined
  for (const word of head.slice(0, gh)) {
    const command = /[^/({`;&|\s]+$/.exec(word)?.[0]
    const repo = /^GH_REPO=([^"'$]+)$/.exec(word)?.[1]
    if (repo) envRepo = repo
    else if (/GH_(?:REPO|HOST)/.test(word)) return UNKNOWN
    // env -i, env -, sudo or doas after GH_REPO=: gh may run without it, so it is not the repo checked
    else if (envRepo && /^(?:-i|-|--ignore-environment)$|(?:^|[^\w-])(?:sudo|doas)$/.test(word)) return UNKNOWN
    if (/(?:^|[;&|({`])\w+=/.test(word)) continue
    if (command !== undefined && PR_FROM_INPUT.includes(command)) return UNKNOWN
  }
  return { ...(envRepo !== undefined && { repo: envRepo }), ...merge }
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
