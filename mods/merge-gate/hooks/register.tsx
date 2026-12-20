// Merge Gate: CI, the Codex second-opinion review and the merge in one view.
//   - `codex review`: preflights ~/.codex/config.toml for the Ollama takeover, requires the
//     gpt-5.6-luna model, allows one pass per PR, and never `codex exec`.
//   - `gh pr merge`: holds the merge when CI is not green or Codex has not run, and asks.
//   - A band above the prompt for the current branch's PR, and /gate (/gate rerun).
import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, ToolCallResult } from 'claude-code'

import type { GateStatus } from '../types'
import { bandsFile, orderRows, parseOrder, stackBands } from './bands'
import { prArgs } from './merges'
import type { Merge } from './merges'
import { at, bare, cdTargets, resolveDir } from './shell'

const LUNA = 'gpt-5.6-luna'

// Where the shell runs codex exec or codex review (see shell.ts).
const CODEX_EXEC = new RegExp(at('codex', 'exec'))
const CODEX_REVIEW = new RegExp(at('codex', 'review'))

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
    const target = prArgs(shell)
    if (target.kind !== 'none') return merge($, target, e.command, () => next(e))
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

async function merge($: EngineInterface, target: Exclude<Merge, { kind: 'none' }>, command: string, run: () => Promise<ToolCallResult>): Promise<ToolCallResult> {
  if (target.kind === 'many') {
    return { deny: 'merge-gate: this command merges more than one PR, so it is held. Merge one PR per command, so each PR\'s CI and Codex review are checked.' }
  }
  const unknown = {
    deny: 'merge-gate: could not find the PR that `gh pr merge` names, so the merge is held. Name it in the command itself: its number, URL or branch, and -R owner/repo for another repo.',
  }
  if (target.kind === 'unknown') return unknown
  const dir = await runDir($, command)
  const pr = await currentPr($, dir, target)
  if (!pr && (target.pr || target.repo)) return unknown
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

// Ollama's ChatGPT toggle rewrites the config to a local server or an Ollama model.
export function isOllama(config: string) {
  const base = /^\s*openai_base_url\s*=\s*"([^"]*)"/m.exec(config)?.[1] ?? ''
  const model = /^\s*model\s*=\s*"([^"]*)"/m.exec(config)?.[1] ?? ''
  return /127\.0\.0\.1:11434|localhost:11434/.test(base) || /^(gemma|llama|qwen|mistral|deepseek|phi|gpt-oss)/i.test(model) || /:\d+b\b|:latest$/.test(model)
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
