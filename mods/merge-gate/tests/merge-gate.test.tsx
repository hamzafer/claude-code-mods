import { describe, expect, test } from 'claude-code/testing'

import { prArgs } from '../hooks/merges'
import { countChecks, isOllama, resetBandOrder } from '../hooks/register'
import { bare, cdTargets, commandWords, resolveDir } from '../hooks/shell'

const NONE = { kind: 'none' }
const UNKNOWN = { kind: 'unknown' }
const MANY = { kind: 'many' }

const LUNA_REVIEW = `codex review -c 'model="gpt-5.6-luna"' --base main --title "Add mods"`
const BAND = { component: 'AbovePrompt', props: { hasSurvey: false, isWorking: false, maxRows: 10, bodyColumns: 140 } }

// gh pr merge run by a command that supplies the PR (xargs, parallel, find -exec): merge-gate can't
// tell which PR it is, so these are held as "could not find the PR".
const EXTERNAL_PR = [
  '/usr/bin/xargs gh pr merge',
  'find . -name x -exec gh pr merge {} \\;',
  'find . -execdir gh pr merge {} \\;',
  '/usr/bin/find . -ok /usr/bin/gh pr merge {} \\;',
  'find . -okdir gh pr merge {} \\;',
  'parallel gh pr merge ::: 1 2',
  'printf "1\\n2\\n" | /usr/bin/parallel gh pr merge',
  'printf 1|xargs gh pr merge',
  'x;find . -exec gh pr merge {} \\;',
  'a&&parallel gh pr merge ::: 1',
  'a|/usr/bin/xargs gh pr merge',
  'find . \\( -name a \\) -exec gh pr merge {} \\;',
  "find . '(' -name a ')' -exec gh pr merge {} \\;",
  'find . -type f -name x -mtime -1 -maxdepth 2 -exec gh pr merge {} \\;',
  // find's expression can be any length, and hold any word
  'find a b c d e f g h i j k l m n o p q -exec gh pr merge 1 \\;',
  'find . -name a -name b -name c -name d -name e -name f -name g -name h -name i -exec gh pr merge 1 \\;',
  'find . -newer x\\;y -exec gh pr merge 1 \\;',
  'find . -exec env gh pr merge 1 \\;',
  // escaped wrappers and find
  '\\xargs gh pr merge',
  'ls | \\parallel gh pr merge',
  '\\find . -exec gh pr merge 1 \\;',
  'sudo \\xargs gh pr merge',
]

// A folder git and gh know: its main checkout, its branch and that branch's open PR (if any).
type Dir = { repo: string; branch: string; pr?: number }

// Stands for the engine beneath the mod: a repo with PR #42, its checks, the Codex config, a dialog.
// With `dirs`, git and gh answer for the folder they run in (session folder `cwd`, /repo by default).
// With `prs`, gh answers for a PR named on the command line (`gh pr view <args>` -> its URL), and
// `checks` are those of the PRs in o/r: asked for by URL, as gh gives it. A folder's repo is github.com<repo>.
function engine(
  on: any,
  opts: { config?: string; checks?: object[]; answer?: string; cwd?: string; dirs?: Record<string, Dir>; prs?: Record<string, string>; bands?: string; beneath?: unknown } = {},
) {
  const ran: string[] = []
  resetBandOrder()
  const store = new Map<string, unknown>()
  on('tool.call', { tool: 'AskUserQuestion' }, (_$: any, e: any) => {
    const question = e.questions[0].question
    return { result: { questions: e.questions, answers: { [question]: opts.answer ?? 'Hold' } }, text: '' }
  })
  on('tool.call', (_$: any, e: any) => {
    ran.push(e.command)
    return { result: {}, text: 'ok' }
  })
  on('session.start', (_$: any, e: any) => ({ sessionId: 's', cwd: e.cwd }))
  on('command.register', () => ({ value: undefined }))
  on('env.get', () => ({ value: '/Users/me' }))
  on('fs.exists', (_$: any, e: any) => ({ value: e.path.endsWith('/bands.json') && opts.bands !== undefined }))
  on('fs.read', (_$: any, e: any) => ({ value: e.path.endsWith('/bands.json') ? opts.bands : opts.config ?? 'model = "gpt-6-astra"\n' }))
  on('store.get', (_$: any, e: any) => ({ value: store.get(e.key) }))
  on('store.set', (_$: any, e: any) => (store.set(e.key, e.value), { value: undefined }))
  on('session.cwd', () => ({ value: opts.cwd ?? '/repo' }))
  on('ui.render', ($: any, e: any) => opts.beneath ?? $.ui.resolve(e).Text({ children: 'band below' }))
  on('process.run', (_$: any, e: any) => {
    const argv = (e.argv as string[]).join(' ')
    const ok = (stdout: string, exitCode = 0) => ({ value: { exitCode, stdout, stderr: '' } })
    const named = /^gh pr view (.+) --json /.exec(argv)?.[1]
    if (opts.prs && named !== undefined) {
      const url = opts.prs[named]
      const n = Number(url?.split('/').pop())
      return url ? ok(JSON.stringify({ number: n, title: `PR ${n}`, headRefName: 'fix-x', state: 'OPEN', url })) : ok('', 1)
    }
    if (opts.prs && argv.startsWith('gh pr checks ')) {
      const theirs = argv.startsWith('gh pr checks https://github.com/o/r/pull/')
      return ok(JSON.stringify(theirs ? opts.checks : [{ name: 'test', bucket: 'pass' }]), 1)
    }
    if (opts.dirs) {
      const cwd: string = e.init?.cwd ?? opts.cwd ?? '/repo'
      const d = opts.dirs[cwd]
      if (!d) return ok('', 128) // not a git repo
      if (argv.startsWith('git rev-parse')) return ok(`${d.repo}/.git\n`)
      if (argv.startsWith('git branch')) return ok(`${d.branch}\n`)
      if (argv.startsWith('gh pr view')) {
        return d.pr ? ok(JSON.stringify({ number: d.pr, title: `PR ${d.pr}`, headRefName: d.branch, state: 'OPEN', url: `https://github.com${d.repo}/pull/${d.pr}` })) : ok('', 1)
      }
    }
    if (argv.startsWith('git rev-parse')) return ok('/repo\n')
    if (argv.startsWith('git branch')) return ok('feat/mods\n')
    if (argv.startsWith('gh pr view')) return ok(JSON.stringify({ number: 42, title: 'Add mods', headRefName: 'feat/mods', state: 'OPEN', url: 'https://github.com/me/repo/pull/42' }))
    if (argv.startsWith('gh pr checks')) return ok(JSON.stringify(opts.checks ?? [{ name: 'test', bucket: 'pass' }]), 1)
    return ok('')
  })
  return { ran, store }
}

const start = ($: any) => $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/repo' })

describe('merge-gate', () => {
  test('helpers', () => {
    expect(isOllama('model = "gpt-6-astra"')).toBe(false)
    expect(isOllama('openai_base_url = "http://127.0.0.1:11434/v1"')).toBe(true)
    expect(isOllama('model = "gemma4:128k"')).toBe(true)
    expect(countChecks(JSON.stringify([{ name: 'a', bucket: 'pass' }, { name: 'b', bucket: 'fail' }, { name: 'c', bucket: 'pending' }])))
      .toEqual({ pass: 1, fail: 1, pending: 1, failing: ['b'] })
  })

  test('Codex: Ollama config is refused, the model must be luna, one pass per PR', async ($, on) => {
    const { ran } = engine(on, { config: 'openai_base_url = "http://127.0.0.1:11434/v1"\n' })
    await start($)
    const r: any = await $.tool.call({ tool: 'Bash', command: LUNA_REVIEW } as any)
    expect(r.deny).toMatch(/points at Ollama/)
    expect(ran).toEqual([])
  })

  test('Codex: wrong model refused, first luna pass runs, second refused', async ($, on) => {
    const { ran } = engine(on)
    await start($)
    const wrong: any = await $.tool.call({ tool: 'Bash', command: 'codex review --base main' } as any)
    expect(wrong.deny).toMatch(/gpt-5\.6-luna only/)
    await $.tool.call({ tool: 'Bash', command: LUNA_REVIEW } as any)
    const again: any = await $.tool.call({ tool: 'Bash', command: LUNA_REVIEW } as any)
    expect(again.deny).toMatch(/one pass per PR/)
    expect(ran).toEqual([LUNA_REVIEW])
  })

  test('Codex: one pass per PR, counted for the PR where the review runs', async ($, on) => {
    const dirs: Record<string, Dir> = {
      '/code/mods': { repo: '/code/mods', branch: 'main' },
      '/code/mods/wt/a': { repo: '/code/mods', branch: 'fix-a', pr: 7 },
      '/code/mods/wt/b': { repo: '/code/mods', branch: 'fix-b', pr: 8 },
      '/code/mods/wt/c': { repo: '/code/mods', branch: 'fix-c' },
      '/code/mods/wt/d': { repo: '/code/mods', branch: '' },
      '/code/mods/wt/e': { repo: '/code/mods', branch: '' },
      '/code/other': { repo: '/code/other', branch: 'main' },
    }
    const { ran, store } = engine(on, { cwd: '/code/mods', dirs })
    await start($)
    const review = (cd: string) => $.tool.call({ tool: 'Bash', command: `${cd}${LUNA_REVIEW}` } as any) as Promise<any>
    // Two worktrees, two PRs: both run
    expect((await review('cd /code/mods/wt/a && ')).deny).toBeUndefined()
    expect((await review('cd wt/b; ')).deny).toBeUndefined()
    // The same PR again: refused, from any folder and any spelling of the path
    expect((await review('cd /code/mods/wt/a && ')).deny).toMatch(/one pass per PR/)
    expect((await review('cd wt && cd ./a/../a && ')).deny).toMatch(/one pass per PR/)
    expect((await review('(cd "/code/mods/wt/b" && ')).deny).toMatch(/one pass per PR/)
    // No PR yet: counted for the branch
    expect((await review('cd wt/c && ')).deny).toBeUndefined()
    expect((await review('cd /code/mods/wt/c && ')).deny).toMatch(/one pass per PR/)
    // Detached HEAD, no PR: counted per folder, so two such worktrees do not share a count
    expect((await review('cd wt/d && ')).deny).toBeUndefined()
    expect((await review('cd wt/e && ')).deny).toBeUndefined()
    // Inside bash -c, and after many cds
    expect((await review(`bash -lc 'cd wt/a && ${LUNA_REVIEW.replace(/'/g, '')}' #`)).deny).toMatch(/one pass per PR/)
    expect((await review(`${'cd wt && cd .. && '.repeat(10)}cd wt/b && `)).deny).toMatch(/one pass per PR/)
    expect([...store.keys()].filter(k => k.startsWith('codex:')).sort()).toEqual([
      'codex:/code/mods@/code/mods/wt/d',
      'codex:/code/mods@/code/mods/wt/e',
      'codex:/code/mods@fix-c',
      'codex:https://github.com/code/mods/pull/7',
      'codex:https://github.com/code/mods/pull/8',
    ])
    expect(ran.length).toBe(5)
  })

  test('merge: a leading cd checks the PR, CI and Codex count of that folder', async ($, on) => {
    const dirs: Record<string, Dir> = {
      '/code/other': { repo: '/code/other', branch: 'main' },
      '/code/mods/wt/a': { repo: '/code/mods', branch: 'fix-a', pr: 7 },
    }
    const { ran } = engine(on, { cwd: '/code/other', dirs })
    await start($)
    const held: any = await $.tool.call({ tool: 'Bash', command: 'cd /code/mods/wt/a && gh pr merge --squash' } as any)
    expect(held.deny).toMatch(/^merge-gate: held the merge of PR #7: Codex has not reviewed it/)
    await $.tool.call({ tool: 'Bash', command: `cd /code/mods/wt/a && ${LUNA_REVIEW}` } as any)
    await $.tool.call({ tool: 'Bash', command: 'cd /code/mods/wt/a && gh pr merge --squash' } as any)
    expect(ran).toEqual([`cd /code/mods/wt/a && ${LUNA_REVIEW}`, 'cd /code/mods/wt/a && gh pr merge --squash'])
  })

  test('Codex: a session started in another repo counts the review for the repo it cds into', async ($, on) => {
    const dirs: Record<string, Dir> = {
      '/code/other': { repo: '/code/other', branch: 'main' },
      '/code/mods/wt/a': { repo: '/code/mods', branch: 'fix-a', pr: 7 },
      '/code/mods/wt/b': { repo: '/code/mods', branch: 'fix-b', pr: 8 },
    }
    const { ran, store } = engine(on, { cwd: '/code/other', dirs })
    await start($)
    const review = (dir: string) => $.tool.call({ tool: 'Bash', command: `cd ${dir} && ${LUNA_REVIEW}` } as any) as Promise<any>
    expect((await review('../mods/wt/a')).deny).toBeUndefined()
    expect((await review('/code/mods/wt/b')).deny).toBeUndefined()
    expect((await review('/code/mods/wt/a')).deny).toMatch(/one pass per PR/)
    expect([...store.keys()].filter(k => k.startsWith('codex:')).sort()).toEqual(['codex:https://github.com/code/mods/pull/7', 'codex:https://github.com/code/mods/pull/8'])
    expect(ran.length).toBe(2)
  })

  test('cdTargets and resolveDir find where a command runs', () => {
    expect(cdTargets('codex review')).toEqual([])
    expect(cdTargets('cd a && cd "b c"; cd \'d\'\ncodex review')).toEqual(['a', 'b c', 'd'])
    expect(cdTargets('(cd x\\ y && codex review)')).toEqual(['x y'])
    expect(cdTargets('ls && cd a && codex review')).toEqual([])
    expect(cdTargets('cd a || codex review')).toEqual([])
    expect(cdTargets(`cd a && bash -lc 'cd b && codex review'`)).toEqual(['a', 'b'])
    expect(cdTargets('eval "cd \\"x y\\"; codex review"')).toEqual(['x y'])
    expect(resolveDir('/r', 'a/../b/./c', '/h')).toBe('/r/b/c')
    expect(resolveDir('/r/x', '/abs', '/h')).toBe('/abs')
    expect(resolveDir('/r', '~/w', '/h')).toBe('/h/w')
    expect(resolveDir('/r', '$WT', '/h')).toBeNull()
    expect(resolveDir('/r', '-', '/h')).toBeNull()
    expect(resolveDir('/r', '~bob/x', '/h')).toBeNull()
  })

  test('codex exec is never run', async ($, on) => {
    const { ran } = engine(on)
    const r: any = await $.tool.call({ tool: 'Bash', command: 'codex exec "fix it"' } as any)
    expect(r.deny).toMatch(/review only/)
    expect(ran).toEqual([])
  })

  test('bare and prArgs read the command as the shell does', () => {
    expect(bare(`grep -n "codex exec" x && echo 'gh pr merge'`)).toBe(`grep -n "" x && echo ''`)
    expect(bare('ls # codex exec\npwd')).toBe('ls \npwd')
    expect(bare("cat <<'EOF' > a.md\ncodex exec x\nEOF\nls")).toBe('cat  > a.md\n\nls')
    expect(bare('out="$(codex exec x)"')).toBe('out="(codex exec x)"')
    expect(prArgs('gh pr merge 42 --squash')).toEqual({ kind: 'pr', pr: '42' })
    expect(prArgs('gh pr merge --squash 7 && ls')).toEqual({ kind: 'pr', pr: '7' })
    expect(prArgs('gh -R o/r pr merge --squash')).toEqual({ kind: 'pr', repo: 'o/r' })
    expect(prArgs(bare('gh pr merge "42" --squash'))).toEqual({ kind: 'pr', pr: '42' })
    expect(prArgs('gh pr merge --squash')).toEqual({ kind: 'pr' })
    expect(prArgs('gh pr merge --squash && echo done')).toEqual({ kind: 'pr' })
    expect(prArgs('gh pr merge --squash 2>&1 | tee log')).toEqual({ kind: 'pr' })
    expect(prArgs('gh pr merge >out 42')).toEqual({ kind: 'pr', pr: '42' })
    expect(prArgs('gh pr merge 2>&1 --squash fix-x > log; ls')).toEqual({ kind: 'pr', pr: 'fix-x' })
    expect(prArgs('gh pr merge --auto -d fix-x|cat')).toEqual({ kind: 'pr', pr: 'fix-x' })
    expect(prArgs(bare('gh pr merge -t "Ship it" --body-file notes.md https://github.com/o/r/pull/9; ls'))).toEqual({ kind: 'pr', pr: 'https://github.com/o/r/pull/9' })
    expect(prArgs('gh pr merge 9 --repo=o/r')).toEqual({ kind: 'pr', pr: '9', repo: 'o/r' })
    expect(prArgs('(gh pr -R o/r merge 9)')).toEqual({ kind: 'pr', pr: '9', repo: 'o/r' })
    expect(prArgs('gh -Ro/r pr merge 9')).toEqual({ kind: 'pr', pr: '9', repo: 'o/r' })
    expect(prArgs('gh pr merge -dRo/r 9')).toEqual({ kind: 'pr', pr: '9', repo: 'o/r' })
    expect(prArgs('gh pr merge -dR o/r 9')).toEqual({ kind: 'pr', pr: '9', repo: 'o/r' })
    expect(prArgs('gh pr merge -R=o/r 9')).toEqual({ kind: 'pr', pr: '9', repo: 'o/r' })
    expect(prArgs(bare('gh pr merge -sb "Done" -tShip 9'))).toEqual({ kind: 'pr', pr: '9' })
    expect(prArgs('gh pr merge -- 9')).toEqual({ kind: 'pr', pr: '9' })
    expect(prArgs('gh pr merge --squash \\\n  42')).toEqual({ kind: 'pr', pr: '42' })
    expect(prArgs('gh pr merge -A a@b.c --match-head-commit abc123 9 -R o/r')).toEqual({ kind: 'pr', pr: '9', repo: 'o/r' })
    expect(bare('cat <<EOF && ls\nbody\nEOF')).toBe('cat  && ls\n')
  })

  test('prArgs: GH_REPO, $( ) in a value, xargs and quoted names', () => {
    const read = (command: string) => prArgs(bare(command))
    // GH_REPO before gh names the repo; -R still wins, as in gh
    expect(read('GH_REPO=o/r gh pr merge 42 --squash')).toEqual({ kind: 'pr', pr: '42', repo: 'o/r' })
    expect(read('env GH_REPO=o/r gh pr merge 42')).toEqual({ kind: 'pr', pr: '42', repo: 'o/r' })
    expect(read('GH_REPO="o/r" gh pr merge 42 -R x/y')).toEqual({ kind: 'pr', pr: '42', repo: 'x/y' })
    // Set earlier in the command, set to something unknown, or GH_HOST: can't tell
    for (const command of ['export GH_REPO=o/r; gh pr merge 42', 'GH_REPO=o/r; gh pr merge 42', 'GH_REPO=$R gh pr merge 42', 'GH_HOST=ghe.io gh pr merge 42', 'unset GH_REPO && gh pr merge 42', 'GH_REPO=o/r env -i gh pr merge 42', 'GH_REPO=o/r sudo gh pr merge 42']) {
      expect([command, read(command)]).toEqual([command, UNKNOWN])
    }
    // A value with $( ), a heredoc or a backtick in it is one word, and the PR after it is read
    expect(read(`gh pr merge --squash --body "$(cat <<'EOF'\nShip it\nEOF\n)" 42`)).toEqual({ kind: 'pr', pr: '42' })
    expect(read('gh pr merge --squash -t "$(git log -1 --format=%s)" 42')).toEqual({ kind: 'pr', pr: '42' })
    expect(read('gh pr merge -b "$(echo "a; b) c")" 42 && ls')).toEqual({ kind: 'pr', pr: '42' })
    expect(read('gh pr merge -t `git log -1` 42')).toEqual({ kind: 'pr', pr: '42' })
    expect(read('echo `gh pr merge 42` 7')).toEqual({ kind: 'pr', pr: '42' })
    expect(read('gh pr merge --body-file <(echo x) 42')).toEqual({ kind: 'pr', pr: '42' })
    expect(read('gh pr merge fix-x>log')).toEqual({ kind: 'pr', pr: 'fix-x' })
    // Run by xargs, find or parallel: the PR comes from outside the gh command
    for (const command of ['echo 42 | xargs gh pr merge --squash', 'xargs -I{} gh pr merge {}', 'ls | xargs -n1 gh pr merge', ...EXTERNAL_PR]) {
      expect([command, read(command)]).toEqual([command, UNKNOWN])
    }
    // A folder or branch named like one is not one
    for (const command of ['cd find && gh pr merge 1', 'git checkout parallel && gh pr merge 1']) expect([command, read(command)]).toEqual([command, { kind: 'pr', pr: '1' }])
    expect(read('GIT_DIR=/tmp/find gh pr merge 1')).toEqual({ kind: 'pr', pr: '1' })
    for (const command of ['sudo -E xargs gh pr merge', 'env -i xargs gh pr merge']) expect([command, read(command)]).toEqual([command, UNKNOWN])
    // A quoted name is read as gh reads it
    expect(read('gh pr merge "fix-x" --squash')).toEqual({ kind: 'pr', pr: 'fix-x' })
    expect(read(`gh pr merge 'https://github.com/o/r/pull/9'`)).toEqual({ kind: 'pr', pr: 'https://github.com/o/r/pull/9' })
    expect(read('gh pr merge 42 -R "o/r"')).toEqual({ kind: 'pr', pr: '42', repo: 'o/r' })
    expect(read('gh pr merge "$PR"')).toEqual({ kind: 'pr', pr: '""' }) // a variable: gh pr view can't find it, so held
    expect(commandWords('a "b c" (d e) `f g`; h')).toEqual(['a', '"b c"', '(d e)', '`f g`'])
    expect(commandWords('a 2>&1 > log b &> x c')).toEqual(['a', 'b', 'c'])
    expect(commandWords('a "(b c" d')).toBeNull() // left open: can't tell
  })

  test('merge: a PR named by GH_REPO is checked; one from xargs, an export or an open quote is held', async ($, on) => {
    const dirs: Record<string, Dir> = { '/repo': { repo: '/repo', branch: 'main' } }
    const theirs = 'https://github.com/o/r/pull/42'
    const { ran } = engine(on, { dirs, prs: { '42 -R o/r': theirs, '42': 'https://github.com/repo/pull/42' }, checks: [{ name: 'lint', bucket: 'fail' }] })
    await start($)
    for (const command of ['GH_REPO=o/r gh pr merge 42', 'env GH_REPO=o/r gh pr merge --squash 42']) {
      const r: any = await $.tool.call({ tool: 'Bash', command } as any)
      expect([command, r.deny]).toEqual([command, 'merge-gate: held the merge of PR #42: CI has 1 failing (lint); Codex has not reviewed it. Finish those first (failed CI: /gate rerun).'])
    }
    const held = [
      'export GH_REPO=o/r; gh pr merge 42',
      'echo 42 | xargs gh pr merge --squash',
      'xargs -I{} gh pr merge {} < prs.txt',
      `gh pr merge --squash --body "$(cat <<'EOF'\nShip it\nEOF\n)" --repo o/r`,
    ]
    for (const command of held) {
      const r: any = await $.tool.call({ tool: 'Bash', command } as any)
      expect([command, /^merge-gate: could not find the PR/.test(r.deny ?? '')]).toEqual([command, true])
    }
    expect(ran).toEqual([])
  })

  test('merge: path wrappers are detected and external PR sources are held', async ($, on) => {
    const dirs: Record<string, Dir> = { '/repo': { repo: '/repo', branch: 'main' } }
    const theirs = 'https://github.com/o/r/pull/1'
    const { ran } = engine(on, { dirs, prs: { '1': 'https://github.com/repo/pull/1', '1 -R o/r': theirs }, checks: [{ name: 'lint', bucket: 'fail' }] })
    await start($)

    const missed: string[] = []
    for (const command of ['/usr/bin/env GH_REPO=o/r gh pr merge 1', '/usr/bin/sudo gh pr merge 1', './timeout 5 gh pr merge 1', 'GIT_DIR=/tmp/find gh pr merge 1', '\\env gh pr merge 1', '\\sudo \\env GH_REPO=o/r gh pr merge 1', 'cd find && gh pr merge 1', 'git checkout parallel && gh pr merge 1']) {
      const r: any = await $.tool.call({ tool: 'Bash', command } as any)
      if (!/^merge-gate: held the merge of PR #1:/.test(r.deny ?? '')) missed.push(command)
    }

    for (const command of EXTERNAL_PR) {
      const r: any = await $.tool.call({ tool: 'Bash', command } as any)
      if (!/^merge-gate: could not find the PR/.test(r.deny ?? '')) missed.push(command)
    }
    expect(missed).toEqual([])
    expect(ran).toEqual([])
  })

  test('merge: quotes or a backslash in a word, env -S, more wrappers, fd -x and gh api merges are held', async ($, on) => {
    const dirs: Record<string, Dir> = { '/repo': { repo: '/repo', branch: 'main' } }
    const theirs = 'https://github.com/o/r/pull/1'
    const { ran } = engine(on, { dirs, prs: { '1': 'https://github.com/repo/pull/1', '1 -R o/r': theirs }, checks: [{ name: 'lint', bucket: 'fail' }] })
    await start($)
    const missed: string[] = []
    const named = [
      // read as bash reads the word: empty quotes and backslashes go
      'g\\h pr merge 1',
      "''gh pr merge 1",
      'g""h p\'\'r merge 1',
      '\\/usr/bin/g\\h pr merge 1',
      // env -S and --split-string run the string they are given
      "env -S 'gh pr merge 1'",
      'env -S "gh pr merge 1"',
      "/usr/bin/env -iS 'gh pr merge 1'",
      "env --split-string='gh pr merge 1'",
      "env --split-string 'gh pr merge 1'",
      // more wrappers; flock takes a lock file first
      'doas gh pr merge 1',
      'doas -u bob gh pr merge 1',
      'setsid gh pr merge 1',
      'ionice -c 3 gh pr merge 1',
      'chronic gh pr merge 1',
      'watch -n 5 gh pr merge 1',
      'flock /tmp/l gh pr merge 1',
      'flock -n /tmp/l gh pr merge 1',
      '/usr/bin/flock /tmp/l nice gh pr merge 1',
      // gh api: a PUT on a PR's merge endpoint is a merge of that PR
      'gh api repos/o/r/pulls/1/merge -X PUT',
      'gh api -X PUT /repos/o/r/pulls/1/merge',
      'gh api --method PUT repos/o/r/pulls/1/merge -f merge_method=squash',
      'gh api --method=put repos/o/r/pulls/1/merge',
      'gh api -XPUT repos/{owner}/{repo}/pulls/1/merge',
      'ls; sudo gh api -iX PUT repos/o/r/pulls/1/merge',
      "gh api 'repos/o/r/pulls/1/merge' -X 'PUT'",
    ]
    for (const command of named) {
      const r: any = await $.tool.call({ tool: 'Bash', command } as any)
      if (!/^merge-gate: held the merge of PR #1:/.test(r.deny ?? '')) missed.push(command)
    }
    const unknown = [
      "x''args gh pr merge",
      'xa""rgs gh pr merge',
      'x\\args gh pr merge',
      '/usr/bin/\\xargs gh pr merge',
      'find . -exe\\c gh pr merge 1 \\;',
      "find . -exec'' gh pr merge 1 \\;",
      'busybox xargs gh pr merge',
      'fd -x gh pr merge',
      'fd . --exec gh pr merge {}',
      'fd -X gh pr merge',
      'fd --exec-batch gh pr merge',
      'gh api repos/o/r/pulls/$N/merge -X PUT',
      'gh api -X PUT "$ENDPOINT"',
      'echo repos/o/r/pulls/1/merge | xargs gh api -X PUT',
      'xargs -I{} gh api -X PUT repos/o/r/pulls/{}/merge',
      'gh api --hostname ghe.io -X PUT repos/o/r/pulls/1/merge',
      'gh api -X PUT https://ghe.io/api/v3/repos/o/r/pulls/1/merge',
    ]
    for (const command of unknown) {
      const r: any = await $.tool.call({ tool: 'Bash', command } as any)
      if (!/^merge-gate: could not find the PR/.test(r.deny ?? '')) missed.push(command)
    }
    expect(missed).toEqual([])
    expect(ran).toEqual([])
    // Not a merge: these run
    const pass = [
      'gh api repos/o/r/pulls/1',
      'gh api repos/o/r/pulls/1/merge',
      'gh api -X PUT repos/o/r/topics -f names[]=x',
      'gh api -X POST repos/o/r/pulls/1/merge',
      'xargs gh api repos/o/r/issues',
      'fd -x wc -l',
      "echo '' gh pr merge 1",
    ]
    for (const command of pass) {
      const r: any = await $.tool.call({ tool: 'Bash', command } as any)
      expect({ command, deny: r.deny }).toEqual({ command, deny: undefined })
    }
    expect(ran).toEqual(pass)
  })

  test('merge: a backslash-newline, doas, flock and env options, watch, and every merge in a command', async ($, on) => {
    const dirs: Record<string, Dir> = { '/repo': { repo: '/repo', branch: 'main' } }
    const theirs = 'https://github.com/o/r/pull/1'
    const { ran } = engine(on, { dirs, prs: { '1': 'https://github.com/repo/pull/1', '1 -R o/r': theirs }, checks: [{ name: 'lint', bucket: 'fail' }] })
    await start($)
    const missed: string[] = []
    const named = [
      // bash joins a backslash-newline: the command goes on
      'gh \\\npr merge 1',
      'gh pr \\\nmerge 1',
      'gh pr mer\\\nge 1',
      "bash -c 'gh \\\npr merge 1'",
      // flock's options (and their values) come before its lock file
      'flock -w 5 f gh pr merge 1',
      'flock --wait 5 f gh pr merge 1',
      'flock -E 3 -w 5 /tmp/l gh pr merge 1',
      'flock --timeout=5 f gh pr merge 1',
      // env -S after other options, bash -c after an option's value
      "env -u X -S 'gh pr merge 1'",
      "env -C /tmp -S 'gh pr merge 1'",
      "env --unset X --split-string 'gh pr merge 1'",
      "env -u X --split-string='gh pr merge 1'",
      "bash -o pipefail -c 'gh pr merge 1'",
      `/${'a'.repeat(100)}/bash -c 'gh pr merge 1'`,
      // watch, eval and flock -c run their words as a command
      "watch 'gh pr merge 1'",
      "watch -n 5 'gh pr merge 1'",
      "watch -n 5 gh 'pr merge 1'",
      "eval gh 'pr merge 1'",
      "flock f -c 'gh pr merge 1'",
      "flock -w 5 f --command 'gh pr merge 1'",
      // the same PR twice is one PR
      'gh pr merge 1 || gh pr merge 1 --admin',
    ]
    for (const command of named) {
      const r: any = await $.tool.call({ tool: 'Bash', command } as any)
      if (!/^merge-gate: held the merge of PR #1:/.test(r.deny ?? '')) missed.push(command)
    }
    const unknown = ['printf 1 | xargs \\\n gh pr merge', 'fd -x \\\n gh pr merge', 'GH_REPO=o/r doas gh pr merge 1', 'GH_REPO=o/r /usr/bin/doas -u bob gh pr merge 1']
    for (const command of unknown) {
      const r: any = await $.tool.call({ tool: 'Bash', command } as any)
      if (!/^merge-gate: could not find the PR/.test(r.deny ?? '')) missed.push(command)
    }
    const many = [
      'gh pr merge 1 && gh pr merge 2 -R x/y',
      'gh api -X PUT repos/o/r/pulls/2/merge && gh api -X PUT repos/o/r/pulls/3/merge',
      'gh pr merge 1; gh api -X PUT repos/o/r/pulls/2/merge',
      'gh pr merge 1\ngh pr merge 2',
      'gh pr merge && gh pr merge 1',
    ]
    for (const command of many) {
      const r: any = await $.tool.call({ tool: 'Bash', command } as any)
      if (!/^merge-gate: this command merges more than one PR/.test(r.deny ?? '')) missed.push(command)
    }
    expect(missed).toEqual([])
    expect(ran).toEqual([])
    // Not a merge: these run
    const pass = ["watch -n 5 'git status'", "flock f -c 'make build'", "env -u X -S 'ls -l'", "echo 'gh \\\npr merge 1'", 'echo gh \\\n pr merge 1']
    for (const command of pass) {
      const r: any = await $.tool.call({ tool: 'Bash', command } as any)
      expect({ command, deny: r.deny }).toEqual({ command, deny: undefined })
    }
    expect(ran).toEqual(pass)
  })

  test('prArgs reads every merge, and a backslash-newline as bash does', () => {
    const read = (command: string) => prArgs(bare(command))
    expect(read('gh \\\npr merge 1')).toEqual({ kind: 'pr', pr: '1' })
    expect(read('gh pr merge 1 && gh pr merge 2 -R x/y')).toEqual(MANY)
    expect(read('gh pr merge 1 -R o/r; gh api -X PUT repos/o/r/pulls/1/merge')).toEqual({ kind: 'pr', pr: '1', repo: 'o/r' })
    expect(read('gh pr merge 1; xargs gh pr merge')).toEqual(UNKNOWN)
    expect(read('GH_REPO=o/r doas gh pr merge 1')).toEqual(UNKNOWN)
    expect(bare('a \\\nb')).toBe('a b')
    expect(bare("echo 'a \\\nb'")).toBe("echo ''")
    expect(commandWords('a \\\n b')).toEqual(['a', 'b'])
  })

  test('prArgs reads a word as bash does and gh api merges', () => {
    const read = (command: string) => prArgs(bare(command))
    expect(bare("x''args a\"\"b \\x '' \"\" \\; \\\\y")).toBe("xargs ab x '' \"\" \\; \\\\y")
    expect(read('ls')).toEqual(NONE)
    expect(read('gh api repos/o/r/pulls/1')).toEqual(NONE)
    expect(read('gh pr merge 1')).toEqual({ kind: 'pr', pr: '1' })
    expect(read('cd find && gh pr merge 1')).toEqual({ kind: 'pr', pr: '1' })
    expect(read('gh pr merge "$PR"1')).toEqual({ kind: 'pr', pr: '""1' })
    expect(read('gh api -X PUT repos/o/r/pulls/7/merge')).toEqual({ kind: 'pr', pr: '7', repo: 'o/r' })
    expect(read('gh api -X PUT repos/{owner}/{repo}/pulls/7/merge')).toEqual({ kind: 'pr', pr: '7' })
    expect(read('GH_REPO=o/r gh api -X PUT repos/{owner}/{repo}/pulls/7/merge')).toEqual({ kind: 'pr', pr: '7', repo: 'o/r' })
    expect(read('gh api repos/o/r/pulls/1; gh api -X PUT repos/x/y/pulls/2/merge')).toEqual({ kind: 'pr', pr: '2', repo: 'x/y' })
    expect(read('find . -exec gh api -X PUT repos/o/r/pulls/1/merge \\;')).toEqual(UNKNOWN)
  })

  test('path wrappers keep every guarded tool detectable', async ($, on) => {
    const { ran } = engine(on)
    const missed: string[] = []
    for (const [command, deny] of [
      ['/usr/bin/sudo codex exec "fix it"', /review only/],
      ['/usr/bin/env codex review --base main', /gpt-5\.6-luna only/],
      ['./timeout 5 gh pr merge 42', /held the merge of PR #42/],
    ] as [string, RegExp][]) {
      const r: any = await $.tool.call({ tool: 'Bash', command } as any)
      if (!deny.test(r.deny ?? '')) missed.push(command)
    }
    expect(missed).toEqual([])
    expect(ran).toEqual([])
  })

  test('a long command is still read quickly', async ($, on) => {
    engine(on)
    for (const command of ['; x=1'.repeat(20_000), `;${'\n'.repeat(30_000)}`, '-a '.repeat(20_000), `find ${'x'.repeat(200_000)} -exec gh pr merge {} \\;`, `find ${'a '.repeat(20_000)}-exec gh pr merge {} \\;`, `find . ${'-name a '.repeat(20_000)}-exec gh pr merge {} \\;`, `${'-exec '.repeat(20_000)}gh pr merge 1`, '\\env '.repeat(20_000),
      "x''".repeat(30_000), '\\x'.repeat(50_000), `${'-x '.repeat(20_000)}gh pr merge 1`, 'flock a '.repeat(20_000), 'flock -w 5 a '.repeat(20_000), `flock ${'-w 5 '.repeat(25_000)}x gh pr merge 1`, 'busybox '.repeat(20_000),
      'gh api -X PUT '.repeat(10_000), `gh api ${'-X PUT '.repeat(20_000)}repos/o/r/pulls/1/merge`, `env -S ${"'a' ".repeat(20_000)}`, `${'env -S '.repeat(20_000)}'x'`]) {
      const t = Date.now()
      await $.tool.call({ tool: 'Bash', command } as any)
      expect(Date.now() - t).toBeLessThan(1000)
    }
  })

  test('reading takes time in step with the length: twice as long, about twice the time', async ($, on) => {
    engine(on)
    // each doubled is 200-300 KB, where reading again from the start at each quote or gh took seconds
    const grow: [string, (n: number) => string][] = [
      ['env -S, many quotes', n => `env -S ${"'a' ".repeat(n)}`],
      ['quotes in one long command', n => "a 'b' ".repeat(n)],
      ['double quotes holding quotes', n => `"a 'b' "`.repeat(n)],
      ['quotes, a ; every 4000 characters', n => `${"a 'b' ".repeat(660)};`.repeat(Math.ceil(n / 660))],
      ['gh api in backticks', n => '`gh api x`'.repeat(n)],
      ['gh api;', n => 'gh api x;'.repeat(n)],
      ['gh api merges', n => 'gh api -X PUT repos/o/r/pulls/1/merge;'.repeat(Math.ceil(n / 4))],
      ['gh api after -x', n => '-x gh api '.repeat(n)],
      ['env options chained', n => `env ${"-a env -c 'x' ".repeat(Math.ceil(n / 2))}`],
      ['unclosed heredocs', n => 'cat <<EOF\n'.repeat(n)],
      ['backslash-newlines', n => 'gh \\\n'.repeat(n)],
    ]
    const time = (command: string) => {
      const t = performance.now()
      prArgs(bare(command))
      return performance.now() - t
    }
    const slow: string[] = []
    for (const [name, make] of grow) {
      const once = time(make(15_000))
      const twice = time(make(30_000))
      if (twice > 1000 || twice > 3 * once + 25) slow.push(`${name}: ${once.toFixed(0)} ms, then ${twice.toFixed(0)} ms`)
      const t = Date.now()
      await $.tool.call({ tool: 'Bash', command: make(30_000) } as any)
      if (Date.now() - t > 1000) slow.push(`${name}: ${Date.now() - t} ms through the hook`)
    }
    expect(slow).toEqual([])
  })

  test('codex exec, codex review and gh pr merge are caught where the shell runs them', async ($, on) => {
    const { ran } = engine(on, { checks: [{ name: 'lint', bucket: 'fail' }], answer: 'Hold' })
    await start($)
    const forms = (cmd: string) => [
      cmd,
      `cd repo && ${cmd}`,
      `FOO=1 ${cmd}`,
      `npx ${cmd}`,
      `sudo ${cmd}`,
      `ls; ${cmd}`,
      `false || ${cmd}`,
      `ls\n${cmd}`,
      `(${cmd})`,
      `out="$(${cmd})"`,
      `echo \`${cmd}\``,
      `/usr/local/bin/${cmd}`,
      `\\${cmd}`,
      `timeout 900 ${cmd}`,
      `nohup ${cmd} &`,
      `command ${cmd}`,
      `xargs -n 1 ${cmd}`,
      `sudo -u bob ${cmd}`,
      `{ ${cmd}; }`,
      `if ${cmd}; then :; fi`,
      `bash -lc '${cmd}'`,
      `eval '${cmd}'`,
      `cat <<EOF | ${cmd}\nbody\nEOF`,
      `bash <<'EOF'\n${cmd}\nEOF`,
      `echo $'a\\'b'; ${cmd}`,
    ]
    const cases: [string, RegExp][] = [
      ...forms('codex exec "fix it"').map(c => [c, /review only/] as [string, RegExp]),
      ['codex -c k=v exec x', /review only/],
      ['codex --model o3 exec x', /review only/],
      ['codex --full-auto exec x', /review only/],
      ...forms('codex review --base main').map(c => [c, /gpt-5\.6-luna only/] as [string, RegExp]),
      ['codex -c k=v review --base main', /gpt-5\.6-luna only/],
      ...forms('gh pr merge 42 --squash').map(c => [c, c.startsWith('xargs') ? /could not find the PR/ : /held the merge of PR #42/] as [string, RegExp]),
      ['gh -R owner/repo pr merge 42', /held the merge/],
      ['gh pr merge --squash 42', /held the merge of PR #42/],
    ]
    for (const [command, deny] of cases) {
      const r: any = await $.tool.call({ tool: 'Bash', command } as any)
      expect([command, deny.test(r.deny ?? '')]).toEqual([command, true])
    }
    expect(ran).toEqual([])
  })

  test('mentions in quotes, heredocs, patterns, messages and comments pass', async ($, on) => {
    const { ran } = engine(on, { checks: [{ name: 'lint', bucket: 'fail' }], answer: 'Hold' })
    await start($)
    const mentions = (cmd: string) => [
      `grep -rn "${cmd}" .`,
      `rg '${cmd}' docs`,
      `git commit -m "Never run ${cmd}"`,
      `git commit -m "$(cat <<'EOF'\nUse ${cmd} with care\nEOF\n)"`,
      `cat <<'EOF' > notes.md\n${cmd}\nEOF`,
      `ls # ${cmd}`,
      `# ${cmd}\nls`,
      `echo ${cmd}`,
      `echo "it's ${cmd}"`,
      `FOO='${cmd}' ls`,
    ]
    const commands = [...mentions('codex exec x'), ...mentions('codex review --base main'), ...mentions('gh pr merge 42')]
    for (const command of commands) {
      const r: any = await $.tool.call({ tool: 'Bash', command } as any)
      expect({ command, deny: r.deny }).toEqual({ command, deny: undefined })
    }
    expect(ran).toEqual(commands)
  })

  test('merge: a PR named by URL, branch or -R is the one checked, not the branch the session is on', async ($, on) => {
    const dirs: Record<string, Dir> = { '/repo': { repo: '/repo', branch: 'main' } } // main has no PR of its own
    const theirs = 'https://github.com/o/r/pull/42'
    const prs = { [theirs]: theirs, 'fix-x': theirs, '42 -R o/r': theirs }
    const { ran } = engine(on, { dirs, prs, checks: [{ name: 'lint', bucket: 'fail' }] })
    await start($)
    const named = [
      'gh pr merge https://github.com/o/r/pull/42 --squash',
      'gh pr merge --squash fix-x',
      'gh pr merge -d --body "Done" fix-x',
      'gh -R o/r pr merge 42',
      'gh pr merge 42 --repo o/r',
      'gh pr merge --repo=o/r --squash 42',
      'gh -Ro/r pr merge 42',
      'gh pr merge -dR o/r 42',
    ]
    for (const command of named) {
      const r: any = await $.tool.call({ tool: 'Bash', command } as any)
      expect([command, r.deny]).toEqual([command, 'merge-gate: held the merge of PR #42: CI has 1 failing (lint); Codex has not reviewed it. Finish those first (failed CI: /gate rerun).'])
    }
    // A PR merge-gate cannot look up (a variable, a quoted name, a typo) is held, not merged unchecked
    for (const command of ['gh pr merge "$PR" --squash', 'gh pr merge $PR', 'gh pr merge no-such-branch', 'gh -R "o/r" pr merge', 'gh pr merge --repo="$REPO"']) {
      const r: any = await $.tool.call({ tool: 'Bash', command } as any)
      expect([command, /^merge-gate: could not find the PR/.test(r.deny ?? '')]).toEqual([command, true])
    }
    // No PR named and none for this branch: gh answers that itself, as before
    await $.tool.call({ tool: 'Bash', command: 'gh pr merge --squash' } as any)
    expect(ran).toEqual(['gh pr merge --squash'])
  })

  test('merge: a Codex review counts for its own PR, not a PR of the same number in another repo', async ($, on) => {
    const dirs: Record<string, Dir> = {
      '/repo': { repo: '/repo', branch: 'fix-a', pr: 42 }, // this repo's PR #42
      '/code/r': { repo: '/o/r', branch: 'fix-x', pr: 42 }, // a checkout of o/r, on its PR #42
    }
    const ours = 'https://github.com/repo/pull/42'
    const theirs = 'https://github.com/o/r/pull/42'
    const prs = { '42': ours, [ours]: ours, '42 -R o/r': theirs, [theirs]: theirs }
    const { ran } = engine(on, { dirs, prs, checks: [] }) // CI green everywhere
    await start($)
    await $.tool.call({ tool: 'Bash', command: LUNA_REVIEW } as any) // reviews #42 here
    for (const command of ['gh -R o/r pr merge 42', `gh pr merge ${theirs}`]) {
      const r: any = await $.tool.call({ tool: 'Bash', command } as any)
      expect([command, r.deny]).toEqual([command, 'merge-gate: held the merge of PR #42: Codex has not reviewed it. Finish those first.'])
    }
    await $.tool.call({ tool: 'Bash', command: 'gh pr merge 42' } as any)
    await $.tool.call({ tool: 'Bash', command: `gh pr merge ${ours}` } as any)
    // A review run in a checkout of o/r counts for o/r's PR, however the merge names it
    await $.tool.call({ tool: 'Bash', command: `cd /code/r && ${LUNA_REVIEW}` } as any)
    await $.tool.call({ tool: 'Bash', command: 'gh -R o/r pr merge 42' } as any)
    expect(ran).toEqual([LUNA_REVIEW, 'gh pr merge 42', `gh pr merge ${ours}`, `cd /code/r && ${LUNA_REVIEW}`, 'gh -R o/r pr merge 42'])
  })

  test('merge is held when CI fails and Codex has not run', async ($, on) => {
    const { ran } = engine(on, { checks: [{ name: 'lint', bucket: 'fail' }], answer: 'Hold' })
    await start($)
    const r: any = await $.tool.call({ tool: 'Bash', command: 'gh pr merge 42 --squash' } as any)
    expect(r.deny).toMatch(/1 failing \(lint\); Codex has not reviewed it/)
    expect(ran).toEqual([])
  })

  test('merge goes through when CI is green and Codex ran', async ($, on) => {
    const { ran } = engine(on)
    await start($)
    await $.tool.call({ tool: 'Bash', command: LUNA_REVIEW } as any)
    await $.tool.call({ tool: 'Bash', command: 'gh pr merge 42 --squash' } as any)
    expect(ran).toEqual([LUNA_REVIEW, 'gh pr merge 42 --squash'])
  })

  test('the band shows the PR and stacks over what was there; /gate explains', async ($, on) => {
    engine(on, { checks: [{ name: 'test', bucket: 'pass' }, { name: 'lint', bucket: 'fail' }] })
    await start($)
    const r = await $.command.run({ command: 'gate', args: '' } as any)
    expect(r.text).toMatch(/PR #42: Add mods/)
    expect(r.text).toMatch(/Not ready to merge/)
    const ui = await $.ui.mount({ plugin: 'merge-gate', surface: 'terminal', ...BAND } as any)
    expect(await ui.find({ type: 'Text', text: / ⛙ PR #42 / })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /CI ✗ 1 failing/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /Codex 0\/1/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /band below/ })).toBeDefined()
    // the line sits on top: what other mods draw stays below it
    const root: any = await ui.drawn()
    expect(root.props.key).toBe('bands')
    expect(root.children.map((c: any) => c.props?.key)).toEqual(['band:merge-gate', undefined])
    await ui.unmount()
  })

  test('follows the band order file', async ($, on) => {
    // another band mod drew its column beneath
    const beneath = {
      type: 'Box',
      props: { key: 'bands', flexDirection: 'column' },
      children: [{ type: 'Box', props: { key: 'band:where-am-i' }, children: [{ type: 'Text', children: ['here'] }] }],
    }
    engine(on, { checks: [{ name: 'test', bucket: 'pass' }], bands: '{"order":["where-am-i","merge-gate"]}', beneath })
    await start($)
    const ui = await $.ui.mount({ plugin: 'merge-gate', surface: 'terminal', ...BAND } as any)
    const root: any = await ui.drawn()
    expect(root.children.map((c: any) => c.props.key)).toEqual(['band:where-am-i', 'band:merge-gate'])
    await ui.unmount()
  })
})
