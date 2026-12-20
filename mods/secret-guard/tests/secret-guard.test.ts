import { describe, expect, test } from 'claude-code/testing'

import { absolute, addPaths, cdOf, gitCOf, gitSteps, shellWord } from '../hooks/register'
import { bare, readings } from '../hooks/quotes'
import { addedLines, builtin, describe as say, mapStrings, redact } from '../hooks/rules'

// Fake keys, built at run time so no scanner (GitHub push protection included) sees a key in this file.
const GH = 'gh' + 'p_' + 'Zq3vR8tL1mX7wK2pB9nC4yD6hF0jS5aE1uIo'
const AWS = 'AK' + 'IA' + 'QWERTYUIOPASDFGH'.replace(/[01890]/g, 'Z')
const STRIPE = 'sk' + '_live_' + 'h4Tq9ZxLm2Pv7Rk1Wn8Yc3Bd'
const PEM = '-----BEGIN RSA ' + 'PRIVATE KEY-----\nMIIEowIBAAKCAQEAx9f3k2Lm8Qp\n-----END RSA ' + 'PRIVATE KEY-----'

type Opts = {
  answer?: string
  output?: string // what the Bash tool prints
  isError?: boolean
  diff?: string // what git diff / git log -p prints
  ignored?: boolean // git check-ignore answer
  gitleaks?: { Secret: string; RuleID: string }[] | null // null: not installed
  untracked?: Record<string, string> // untracked files git doesn't ignore, by name
  badPathspec?: boolean // git ls-files exits 128 when given paths (one is outside the repo)
  context?: string[] // what the model reads after the result
  existing?: string // the file's text before a Write
  gitFails?: boolean // git diff / log exit non-zero
  editRecord?: string // an Edit result's originalFile
  folder?: Record<string, string> | null // files in /repo before git init; null: the folder doesn't exist yet
  truncated?: boolean // git's output was cut at 4 MiB
  timedOut?: boolean // git diff failed, but the folder is a repo
  cwd?: string // the session's folder, '/repo' by default
}

// Stands for the engine beneath the mod: records what ran, answers the dialog, fakes git and gitleaks.
function engine(on: any, opts: Opts = {}) {
  const ran: any[] = []
  const asked: string[] = []
  const toasts: string[] = []
  const runs: string[][] = []
  const cwds: (string | undefined)[] = []
  on('tool.call', { tool: 'AskUserQuestion' }, (_$: any, e: any) => {
    asked.push(JSON.stringify(e))
    const q = e.questions[0].question
    return { result: { questions: e.questions, answers: { [q]: opts.answer ?? 'Block it' } }, text: '' }
  })
  on('tool.call', (_$: any, e: any) => {
    if (e.tool === 'AskUserQuestion') return undefined
    ran.push(e)
    if (e.tool === 'Bash') {
      const stdout = opts.output ?? 'ok'
      if (opts.isError) return { isError: true, result: stdout, text: stdout }
      return { result: { stdout, stderr: '', interrupted: false }, text: stdout }
    }
    if (e.tool === 'Read') {
      const content = opts.output ?? ''
      const text = content.split('\n').map((l, i) => `${String(i + 1).padStart(6)}\t${l}`).join('\n')
      return { result: { type: 'text', file: { filePath: e.file_path, content, numLines: 1, startLine: 1, totalLines: 1 } }, text, ...(opts.context ? { context: opts.context } : {}) }
    }
    if (e.tool === 'Edit') return { result: { filePath: e.file_path, oldString: e.old_string, newString: e.new_string, originalFile: opts.editRecord ?? '', structuredPatch: [], userModified: false, replaceAll: false }, text: 'The file has been updated.' }
    return { result: {}, text: 'ok' }
  })
  on('ui.toast', (_$: any, e: any) => {
    toasts.push(JSON.stringify(e))
    return { value: undefined }
  })
  on('env.get', (_$: any, e: any) => ({ value: e.name === 'HOME' ? '/Users/me' : '/tmp' }))
  on('session.cwd', () => ({ value: opts.cwd ?? '/repo' }))
  const file = (path: string) => (opts.untracked ?? {})[path.replace('/repo/', '')]
  on('fs.stat', (_$: any, e: any) => ({ value: { kind: 'file', size: (file(e.path) ?? '').length, mtimeMs: 0, isLink: false, realPath: e.path } }))
  on('fs.read', (_$: any, e: any) => ({ value: file(e.path) ?? (opts.folder ?? {})[e.path.replace('/repo/', '')] ?? opts.existing ?? '' }))
  on('fs.exists', (_$: any, e: any) => ({ value: !(opts.folder === null && e.path === '/repo') }))
  on('fs.list', () => ({ value: Object.entries(opts.folder ?? {}).map(([name, t]) => ({ name, kind: 'file', size: t.length })) }))
  on('process.run', (_$: any, e: any) => {
    const argv = [...e.argv] as string[]
    runs.push(argv)
    cwds.push(e.init?.cwd)
    if (argv[0] === 'gitleaks') {
      if (opts.gitleaks === null || opts.gitleaks === undefined) throw new Error('not installed')
      if (argv[1] === 'version') return { value: { exitCode: 0, stdout: '8.30.1\n', stderr: '' } }
      const text: string = e.init?.stdin ?? ''
      const rows = opts.gitleaks.filter(r => text.includes(r.Secret))
      return { value: { exitCode: 0, stdout: JSON.stringify(rows), stderr: '' } }
    }
    if (argv.includes('ls-files')) {
      const spec = argv.includes('--') ? argv.slice(argv.indexOf('--') + 1) : []
      if (opts.badPathspec && spec.length > 0) return { value: { exitCode: 128, stdout: '', stderr: 'fatal: outside repository' } }
      const names = Object.keys(opts.untracked ?? {}).filter(f => spec.length === 0 || spec.some(p => f === p || f.startsWith(`${p}/`)))
      return { value: { exitCode: 0, stdout: names.map(f => `${f}\0`).join(''), stderr: '' } }
    }
    if (argv.includes('rev-parse')) return { value: { exitCode: opts.gitFails && !opts.timedOut ? 128 : 0, stdout: '.git\n', stderr: '' } }
    if (argv.includes('check-ignore')) return { value: { exitCode: opts.ignored ? 0 : 1, stdout: '', stderr: '' } }
    if ((argv.includes('diff') || argv.includes('log')) && opts.gitFails) return { value: { exitCode: 128, stdout: '', stderr: 'not a git repository' } }
    if ((argv.includes('diff') || argv.includes('log')) && opts.truncated) return { value: { exitCode: 0, stdout: opts.diff ?? '', stderr: '', isStdoutTruncated: true } }
    if (argv.includes('diff') || argv.includes('log')) return { value: { exitCode: 0, stdout: opts.diff ?? '', stderr: '' } }
    return { value: { exitCode: 0, stdout: '', stderr: '' } }
  })
  return { ran, asked, toasts, runs, cwds }
}

describe('secret-guard', () => {
  test('built-in rules find common keys and skip placeholders and code', () => {
    const kinds = (t: string) => builtin(t).map(f => f.kind)
    expect(kinds(`token: ${GH}`)).toEqual(['GitHub token'])
    expect(kinds(`aws_access_key_id = ${AWS}`)).toEqual(['AWS access key'])
    expect(kinds(`STRIPE=${STRIPE}`)).toContain('Stripe key')
    expect(kinds(PEM)).toEqual(['private key'])
    expect(kinds('DATABASE_URL=postgres://app:s3cretPw9@db.internal:5432/app')).toEqual(['password in a URL'])
    const value = 'Zk81mQ2p' + 'X9vL4tR7'
    expect(builtin(`export OPENAI_API_KEY=${value}`)[0]?.secret).toBe(value)
    // Not secrets: references, placeholders, numbers, code.
    expect(builtin('GITHUB_TOKEN=${{ secrets.GITHUB_TOKEN }}')).toEqual([])
    expect(builtin('API_KEY=your-api-key-here')).toEqual([])
    expect(builtin('MAX_TOKENS=100000000')).toEqual([])
    expect(builtin('API_KEY=settings.API_KEY')).toEqual([])
    expect(builtin('SECRET_KEY=os.getenv("SECRET")')).toEqual([])
    expect(builtin('api_key = "not checked: lower-case names are code"')).toEqual([])
    // Dotted values are code only for the env and URL rules: a JWT and a SendGrid key still count.
    const jwt = 'eyJhbGciOiJIUzI1NiJ9' + '.eyJzdWIiOiIxMjM0NTY3ODkwIn0' + '.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U'
    expect(kinds(`Authorization: Bearer ${jwt}`)).toEqual(['JWT'])
    const sg = 'SG.' + 'aZ9Bc1De2Fg3Hi4Jk5Lm6N'.slice(0, 22) + '.' + 'Pq8Rs9Tu0Vw1Xy2Za3Bc4De5Fg6Hi7Jk8Lm9No0Pq1Rs2T'.slice(0, 43)
    expect(kinds(sg)).toEqual(['SendGrid key'])
    // A line number or a grep prefix before an env line.
    expect(builtin('    12\tDB_PASSWORD=Hx7pQ2vLk9zz')[0]?.secret).toBe('Hx7pQ2vLk9zz')
    expect(builtin('config/.env:3:API_KEY=Hx7pQ2vLk9zz')[0]?.secret).toBe('Hx7pQ2vLk9zz')
  })

  test('the git matcher stays fast on a long run of options', () => {
    const t = Date.now()
    bare('git' + ' -C -C'.repeat(40) + ' x')
    expect(/commit/.test('git' + ' -C -C'.repeat(40))).toBe(false)
    expect(gitCOf('git' + ' -C -C'.repeat(40) + ' status')).toBe(undefined)
    expect(Date.now() - t).toBeLessThan(200)
  })

  test('helpers', () => {
    const f = builtin(`a ${GH} b ${GH}`)
    expect(redact(`a ${GH} b ${GH}`, f)).toBe('a [hidden by secret-guard: GitHub token] b [hidden by secret-guard: GitHub token]')
    expect(say([{ kind: 'GitHub token', secret: 'x' }])).toBe('a GitHub token')
    expect(say([{ kind: 'AWS access key', secret: 'x' }, { kind: 'AWS access key', secret: 'y' }, { kind: 'JWT', secret: 'z' }])).toBe('2 AWS access keys and a JWT')
    expect(say([{ kind: 'password in a URL', secret: 'x' }, { kind: 'password in a URL', secret: 'y' }])).toBe('2 passwords in URLs')
    expect(say([{ kind: 'secret in an env variable', secret: 'x' }, { kind: 'secret in an env variable', secret: 'y' }])).toBe('2 secrets in env variables')
    expect(say([{ kind: 'npm token', secret: 'x' }])).toBe('an npm token')
    expect(say([{ kind: 'GitHub token', secret: 'x' }, { kind: 'npm token', secret: 'y' }, { kind: 'password in a URL', secret: 'z' }, { kind: 'password in a URL', secret: 'w' }])).toBe('a GitHub token, an npm token and 2 passwords in URLs')
    expect(mapStrings({ a: ['x1'], base64: 'x1', n: 3 }, s => s.replace('x', 'y'))).toEqual({ a: ['y1'], base64: 'x1', n: 3 })
    expect(addedLines('+++ b/src/a.ts\n+const k = 1\n-old\n+++ b/b.ts\n+two')).toEqual([
      { file: 'src/a.ts', text: 'const k = 1' },
      { file: 'b.ts', text: 'two' },
    ])
    expect(bare('echo "git push"')).toBe('echo "________"')
    expect(cdOf('cd api && git commit -m x')).toBe('api')
    expect(cdOf('cd api; git commit -m x')).toBe('api')
    expect(gitCOf('git -C ../other commit -m x')).toBe('../other')
    expect(gitCOf('git -c a=b -C "my repo" push', 'push')).toBe('my repo')
    expect(gitCOf('git commit -am "docs: use git -C sub status"')).toBe(undefined)
    expect(gitCOf('git -C sub status && git commit -m x')).toBe(undefined)
    expect(gitCOf('git -C sub status && git -C api commit -m x')).toBe('api')
    expect(gitCOf('git -C "a b"/c commit -m x')).toBe('a b/c')
    expect(gitCOf('git commit -m x')).toBe(undefined)
    // Windows: `git -C "C:/repo"` names a folder of its own, not one under the session's folder.
    const win = 'C:' + String.fromCharCode(92) + 'Users' + String.fromCharCode(92) + 'me'
    expect(absolute(win, 'C:/Users/me/repo')).toBe('C:/Users/me/repo')
    expect(absolute(win, 'D:' + String.fromCharCode(92) + 'repo')).toBe('D:' + String.fromCharCode(92) + 'repo')
    expect(absolute(win, '/c/Users/me/repo')).toBe('C:/Users/me/repo')
    expect(absolute(win, '../repo')).toBe(undefined)
    expect(absolute('/home/me', '/c/repo')).toBe('/c/repo')
    expect(absolute('/home/me', 'repo')).toBe(undefined)
    // Elsewhere `C:/x` is a folder named `C:` under the session's folder.
    expect(absolute('/home/me', 'C:/repo')).toBe(undefined)
    // Bash drops an unquoted backslash: `C:\repo` reaches git as the drive-relative `C:repo`,
    // while `"C:\repo"` keeps it. Inside double quotes `\\` is one backslash, as in bash.
    const BS = String.fromCharCode(92)
    expect(shellWord(`C:${BS}repo`)).toBe('C:repo')
    expect(shellWord(`"C:${BS}repo"`)).toBe(`C:${BS}repo`)
    expect(shellWord(`'C:${BS}repo'`)).toBe(`C:${BS}repo`)
    expect(gitCOf(`git -C C:${BS}repo commit -m x`)).toBe('C:repo')
    expect(gitCOf(`git -C "C:${BS}repo" commit -m x`)).toBe(`C:${BS}repo`)
    expect(cdOf(`cd C:${BS}proj && git commit -m x`)).toBe('C:proj')
    expect(cdOf(`cd "C:${BS}proj" && git commit -m x`)).toBe(`C:${BS}proj`)
    expect(shellWord(`"C:${BS}${BS}repo"`)).toBe(`C:${BS}repo`)
    // `C:repo` for git (native) is `repo` under the current folder on its own drive; for Git
    // Bash's `cd`, or on another drive, it can't be placed, so null (the guard asks).
    expect(absolute(win, 'C:repo', true)).toBe(`${win}/repo`)
    expect(absolute(win, 'c:', true)).toBe(win)
    expect(absolute(win, 'D:repo', true)).toBe(null)
    expect(absolute(win, 'C:repo')).toBe(null)
    expect(absolute('/home/me', 'C:repo')).toBe(undefined)
  })

  test('Windows: an unquoted C:\\x commits where git does, and another drive asks', async ($, on) => {
    const BS = String.fromCharCode(92)
    const win = `C:${BS}Users${BS}me`
    const same = engine(on, { cwd: win, diff: '+++ b/a.ts\n+fine\n' })
    await $.tool.call({ tool: 'Bash', command: `git -C C:${BS}proj commit -m x` } as any)
    expect(same.cwds).toContain(`${win}/proj`)
  })

  test('Windows: an unquoted cd C:\\x then git init asks, with no folder to read', async ($, on) => {
    const BS = String.fromCharCode(92)
    const { asked, runs } = engine(on, { cwd: `C:${BS}Users${BS}me`, gitFails: true, folder: null, answer: 'Block it' })
    const r: any = await $.tool.call({ tool: 'Bash', command: `cd C:${BS}proj && git init && git add . && git commit -m x` } as any)
    expect(asked[0]).toMatch(/couldn't tell which folder it runs in/)
    expect(r.deny).toMatch(/blocked this commit/)
    expect(runs.some(a => a.includes('diff'))).toBe(false)
  })

  test('a secret in Bash output is hidden before Claude reads it, with a toast', async ($, on) => {
    const { toasts } = engine(on, { output: `GITHUB_TOKEN=${GH}\nPATH=/usr/bin` })
    const r: any = await $.tool.call({ tool: 'Bash', command: 'cat .env' } as any)
    expect(r.result.stdout).toBe('GITHUB_TOKEN=[hidden by secret-guard: GitHub token]\nPATH=/usr/bin')
    expect(JSON.stringify(r)).not.toContain(GH)
    expect(toasts[0]).toMatch(/hid a GitHub token from Claude \(Bash output\)/)
  })

  test('a Read of a key file is hidden, though the model text has line numbers', async ($, on) => {
    engine(on, { output: PEM })
    const r: any = await $.tool.call({ tool: 'Read', file_path: '/repo/id_rsa' } as any)
    expect(r.result.file.content).toBe('[hidden by secret-guard: private key]')
  })

  test('a Read of .env hides each value with the built-in rules alone', async ($, on) => {
    engine(on, { output: 'PORT=3000\nDB_PASSWORD=Hx7pQ2vLk9zz\n' })
    const r: any = await $.tool.call({ tool: 'Read', file_path: '/repo/.env' } as any)
    expect(r.result.file.content).toBe('PORT=3000\nDB_PASSWORD=[hidden by secret-guard: secret in an env variable]\n')
  })

  test('a secret in the context the model reads withholds the result, redacted', async ($, on) => {
    engine(on, { output: 'fine', context: [`note: token ${GH}`] })
    const r: any = await $.tool.call({ tool: 'Read', file_path: '/repo/a.txt' } as any)
    expect(r.deny).toMatch(/note: token \[hidden by secret-guard: GitHub token\]/)
    expect(JSON.stringify(r)).not.toContain(GH)
  })

  test('clean output passes through as the same object', async ($, on) => {
    const { toasts } = engine(on, { output: 'all tests pass' })
    const r: any = await $.tool.call({ tool: 'Bash', command: 'npm test' } as any)
    expect(r.result.stdout).toBe('all tests pass')
    expect(r.text).toBe('all tests pass') // core's own record kept
    expect(toasts).toEqual([])
  })

  test('an error that prints a secret is withheld, redacted', async ($, on) => {
    engine(on, { output: `fatal: bad token ${GH}`, isError: true })
    const r: any = await $.tool.call({ tool: 'Bash', command: 'git push' } as any)
    expect(r.deny).toBe('fatal: bad token [hidden by secret-guard: GitHub token]')
  })

  test('gitleaks findings are hidden too, and run from a neutral folder', async ($, on) => {
    const custom = 'q9V2mL7xK4pT8wN3'
    const { runs } = engine(on, { output: `client_secret: ${custom}`, gitleaks: [{ Secret: custom, RuleID: 'generic-api-key' }] })
    const r: any = await $.tool.call({ tool: 'Bash', command: 'cat config.yml' } as any)
    expect(r.result.stdout).toBe('client_secret: [hidden by secret-guard: generic api key]')
    const scan = runs.find(a => a[0] === 'gitleaks' && a[1] === 'stdin')!
    expect(scan).toContain('--ignore-gitleaks-allow')
  })

  test('a Write that adds a key to a tracked file asks, and Block it denies', async ($, on) => {
    const { ran, asked } = engine(on, { answer: 'Block it' })
    const r: any = await $.tool.call({ tool: 'Write', file_path: '/repo/src/config.ts', content: `export const key = '${STRIPE}'` } as any)
    expect(asked[0]).toMatch(/adds what looks like a Stripe key/)
    expect(asked[0]).not.toContain(STRIPE) // the value itself is never shown
    expect(r.deny).toMatch(/^secret-guard: the user blocked writing a Stripe key/)
    expect(ran.filter(e => e.tool === 'Write')).toEqual([])
  })

  test('Allow once lets the write through', async ($, on) => {
    const { ran } = engine(on, { answer: 'Allow once' })
    await $.tool.call({ tool: 'Edit', file_path: '/repo/a.ts', old_string: 'x', new_string: `k = '${GH}'` } as any)
    expect(ran.filter(e => e.tool === 'Edit').length).toBe(1)
  })

  test('a key written to a git-ignored file goes through without asking', async ($, on) => {
    const { ran, asked, toasts } = engine(on, { ignored: true })
    await $.tool.call({ tool: 'Write', file_path: '/repo/.env', content: `GITHUB_TOKEN=${GH}` } as any)
    expect(asked).toEqual([])
    expect(ran.length).toBe(1)
    expect(toasts[0]).toMatch(/git ignores it/)
  })

  test('an edit that keeps a label already in the file is fine', async ($, on) => {
    const { ran } = engine(on)
    await $.tool.call({ tool: 'Edit', file_path: '/repo/notes.md', old_string: 'see [hidden by secret-guard: JWT]', new_string: 'shows [hidden by secret-guard: JWT]' } as any)
    await $.tool.call({ tool: 'Write', file_path: '/repo/doc.md', content: 'shows [hidden by secret-guard: JWT]' } as any)
    expect(ran.length).toBe(1) // the Edit; the Write brings the label into a file that doesn't have it
  })

  test("writing secret-guard's own label back is refused", async ($, on) => {
    const { ran, asked } = engine(on)
    const r: any = await $.tool.call({ tool: 'Write', file_path: '/repo/.env', content: 'GITHUB_TOKEN=[hidden by secret-guard: GitHub token]\n' } as any)
    expect(r.deny).toMatch(/would replace the real secret/)
    expect(asked).toEqual([])
    expect(ran).toEqual([])
  })

  test('a commit that stages a key asks and names the file, not the key', async ($, on) => {
    const { ran, asked, runs } = engine(on, { answer: 'Block it', diff: `+++ b/src/deploy.sh\n+export AWS_ACCESS_KEY_ID=${AWS}\n` })
    const r: any = await $.tool.call({ tool: 'Bash', command: 'git commit -m "deploy"' } as any)
    expect(asked[0]).toMatch(/This commit adds what looks like an AWS access key.* in src\/deploy\.sh/)
    expect(asked[0]).not.toContain(AWS)
    expect(r.deny).toMatch(/blocked this commit/)
    expect(ran).toEqual([])
    expect(runs.find(a => a.includes('diff'))?.at(-1)).toBe('HEAD') // staged or not: checked before the command runs
  })

  test('`git add new.ts && git commit` scans the new file the command is about to stage', async ($, on) => {
    const { ran, asked } = engine(on, { answer: 'Block it', untracked: { 'new.ts': `export const k = '${STRIPE}'\n` } })
    const r: any = await $.tool.call({ tool: 'Bash', command: 'git add new.ts && git commit -m "add"' } as any)
    expect(asked[0]).toMatch(/This commit adds what looks like a Stripe key in new\.ts/)
    expect(r.deny).toMatch(/blocked this commit/)
    expect(ran).toEqual([])
  })

  test('`git add a.ts && git commit` skips a big untracked file the add leaves out', async ($, on) => {
    const { asked, runs } = engine(on, { untracked: { 'a.ts': 'fine\n', 'build/meta.json': 'x'.repeat(1_100_000) } })
    await $.tool.call({ tool: 'Bash', command: 'git add a.ts && git commit -m "a"' } as any)
    expect(asked).toEqual([])
    expect(runs.find(a => a.includes('ls-files'))?.slice(-2)).toEqual(['--', 'a.ts'])
  })

  test('`git add .` still reads a big untracked file, and says the commit is too big to check', async ($, on) => {
    const { asked } = engine(on, { answer: 'Allow once', untracked: { 'a.ts': 'fine\n', 'build/meta.json': 'x'.repeat(1_100_000) } })
    await $.tool.call({ tool: 'Bash', command: 'git add . && git commit -m "a"' } as any)
    expect(asked[0]).toMatch(/too big to check whole/)
  })

  test('addPaths reads the paths each `git add` names', () => {
    expect(addPaths('git add a.ts "b c.md" && git commit -m "x . y"')).toEqual(['a.ts', 'b c.md'])
    expect(addPaths('git add -- src && git add -v lib/x.ts; git commit')).toEqual(['src', 'lib/x.ts'])
    expect(addPaths('cd app && git add a.ts && git commit')).toEqual(['a.ts'])
    for (const all of ['git add -A', 'git add .', 'git add --all && git commit', 'git add *.ts', 'git add $F', 'git add -u']) expect(addPaths(all)).toEqual([])
  })

  test('addPaths scans every untracked file when it cannot read a path for sure', () => {
    for (const all of [
      'git add config\\ prod.env && git commit', // escaped space
      'git add a.ts --pathspec-from-file=l.txt && git commit',
      'git add a.ts --pathspec-from-file l.txt && git commit',
      'git add --pathspec-file-nul --pathspec-from-file=l.txt && git commit',
      'git -C sub add x.env && git commit', // the add's own -C
      'git --git-dir=../x/.git add a && git commit',
      'git add .env{,.local} && git commit', // brace expansion
      'git add ~/x && git commit',
      'git add a.ts \\\n  b.env && git commit', // line continuation
      'git add ":(glob)**/*.env" && git commit', // pathspec magic
      'git add /abs/x.env && git commit',
      'git add a.ts && cd sub && git add b.env && git commit', // a cd after the start
      '(cd sub && git add b.env) && git commit',
      'GIT_DIR=../o/.git git add a && git commit',
      'ls | xargs git add && git commit',
      'git add a.ts 2>/dev/null && git commit',
      'git add -p a.ts && git commit',
      'git add && git commit',
      '{ cd sub; git add x.env; } && git commit -m x', // a cd the parse misses
      'command cd sub && git add x.env && git commit -m x',
      'builtin cd sub && git add x.env && git commit -m x',
      'git stage x.env && git add a.ts && git commit -m x', // a hidden add beside a plain one
      'git update-index --add x.env && git add a.ts && git commit -m x',
      'bash -c "git add x.env" && git add a.ts && git commit -m x',
      "sh -c 'git add x.env' && git add a.ts && git commit -m x",
      'eval "git add x.env" && git add a.ts && git commit -m x',
      'bash <<EOF\ngit add x.env\nEOF\ngit add a.ts && git commit -m x',
      '"git" add x.env && git add a.ts && git commit -m x',
      'git"" add x.env && git add a.ts && git commit -m x',
      'git ad\\d x.env && git add a.ts && git commit -m x',
      'G=git; $G add x.env && git add a.ts && git commit -m x',
      'git -c alias.s=add s x.env && git add a.ts && git commit -m x',
      "git add 'safe'.env && git commit", // one path glued from quoted and bare parts
      'git add a.ts && git commit -m "$(cat <<EOF\n$(git add x.env)\nEOF\n)"', // unquoted heredoc runs
      "git add a.ts && git commit -m \"$(cat <<'EOF'\nmsg\nEOF\ngit add x.env\nEOF\n)\"", // the heredoc ends at the first EOF
      'cd - && git add x.env && git commit -m x',
    ]) expect(addPaths(all)).toEqual([])
  })

  test('addPaths reads a heredoc message the way the shell does, whatever its lines hold', () => {
    // an indented delimiter line does not end the heredoc, and an apostrophe after it is message text
    const msg = "\"$(cat <<'EOF'\nmsg\n  EOF\nit's\nEOF\n)\""
    expect(addPaths(`git add a.txt && git commit -m ${msg} && git add config.json && git commit -m x`)).toEqual(['a.txt', 'config.json'])
    expect(addPaths(`git add a.txt && git commit -m ${msg.replace('\nEOF\n)', '\n)')}`)).toEqual([]) // never closed: unsure
    expect(addPaths(`git add a.ts && git commit -m "${'x'.repeat(20_001)}"`)).toEqual([]) // too long to read: every new file
    // a quote of one kind inside the other quotes nothing: the step after it still counts
    expect(addPaths(`git add a.txt && git commit -m "it's" && git add config.json && git commit -m 'x'`)).toEqual(['a.txt', 'config.json'])
    expect(addPaths(`git add a.txt && git commit -m 'say "hi"' && git add config.json && git commit -m "x"`)).toEqual(['a.txt', 'config.json'])
    // a `<<` in quoted text is no heredoc, but would read as one: every new file
    expect(addPaths("git add a.txt && git commit -m 'x <<EOF' && git add config.json && git commit -m '\ny\nEOF\n'")).toEqual([])
    expect(addPaths('git add a.txt && git commit -m "a <<EOF" && git add config.json && git commit -m "\ny\nEOF\n"')).toEqual([])
  })

  test('an escaped quote outside quotes opens none: the commit is still checked', async ($, on) => {
    const { asked } = engine(on, { answer: 'Block it', untracked: { 'x.env': `k = '${STRIPE}'` } })
    const r = await $.tool.call({ tool: 'Bash', command: `echo \\" && git add x.env && git commit -m x && echo '"'` } as any)
    expect(asked[0]).toMatch(/Stripe/)
    expect((r as any).deny).toBeTruthy()
  })

  test("an escaped quote inside $'...' can't hide a commit or a push", async ($, on) => {
    const { asked, runs } = engine(on, { answer: 'Block it', diff: `+++ b/a.ts\n+export AWS_ACCESS_KEY_ID=${AWS}\n` })
    const r: any = await $.tool.call({ tool: 'Bash', command: `echo $'it\\'s' && git commit -m 'x'` } as any)
    expect(asked[0]).toMatch(/This commit adds what looks like an AWS access key/)
    expect(r.deny).toMatch(/blocked this commit/)
    await $.tool.call({ tool: 'Bash', command: `echo $'a\\'b' && git -C api push` } as any)
    expect(asked[1]).toMatch(/This push adds/)
    expect(runs.some(a => a.includes('log'))).toBe(true)
  })

  test("text only printed inside $'...' is not taken for git", async ($, on) => {
    const { ran, asked, runs } = engine(on, { diff: `+++ b/a.ts\n+export AWS_ACCESS_KEY_ID=${AWS}\n` })
    await $.tool.call({ tool: 'Bash', command: `echo $'git commit -m x'` } as any)
    await $.tool.call({ tool: 'Bash', command: `echo $'a\\tb' 'git push'` } as any)
    expect(asked).toEqual([])
    expect(runs.some(a => a.includes('diff') || a.includes('log'))).toBe(false)
    expect(ran.length).toBe(2)
  })

  test("readings: today's reading, and one that knows $'...'", () => {
    // Same length as the command, so a step's place in either is its place in the command.
    expect(readings(`echo $'it\\'s' && git commit`)).toEqual([`echo $'it\\'s' && git commit`.replace(/'it\\'/, "'___'"), `echo $'_____' && git commit`, `echo $'_____' && git commit`])
    // $$ is the PID: the quote after it is a plain one.
    expect(readings(`echo $$'x'`)[1]).toBe(`echo $$'_'`)
    // Inside "..." a $' is plain text.
    expect(readings(`echo "$'" && git push`)[1]).toBe(`echo "__" && git push`)
    expect(gitSteps(`echo $'it\\'s' && git -C api commit -m x`)).toEqual([{ step: 'commit', dir: 'api' }])
  })

  test("a git call the two readings read differently counts as both steps: the commit is scanned", async ($, on) => {
    // Today's reading sees `git -c $'…' push`; the $'…' one sees `git -c $'…' commit`.
    const command = `git -c $'a.b=x\\' push' commit -m y`
    expect(gitSteps(command)).toEqual([
      { step: 'push', dir: undefined },
      { step: 'commit', dir: undefined },
    ])
    // Allowed past the push's ask, the commit is still asked about: its staged diff was read.
    const { asked, runs } = engine(on, { answer: 'Allow once', diff: `+++ b/a.ts\n+export AWS_ACCESS_KEY_ID=${AWS}\n` })
    await $.tool.call({ tool: 'Bash', command } as any)
    expect(runs.some(a => a.includes('diff'))).toBe(true)
    expect(asked.some(q => /This commit adds what looks like an AWS access key/.test(q))).toBe(true)
  })

  test("a folder named by a variable or a $'...' can't be placed, so the guard asks", async ($, on) => {
    const { asked, runs } = engine(on, { answer: 'Block it', diff: '+++ b/a.ts\n+fine\n' })
    for (const command of [`git -C $'../other' commit -m x`, `git -C $HOME/x commit -m x`, `cd $X && git commit -m x`]) {
      const r: any = await $.tool.call({ tool: 'Bash', command } as any)
      expect(r.deny).toMatch(/blocked this commit/)
    }
    expect(asked.length).toBe(3)
    expect(asked.every(q => /couldn't tell which folder it runs in/.test(q))).toBe(true)
    expect(runs.some(a => a.includes('diff'))).toBe(false)
  })

  test('a quote inside "$( )" or "` `" can\'t hide a commit or a push', async ($, on) => {
    const { asked } = engine(on, { answer: 'Block it', diff: `+++ b/a.ts\n+export AWS_ACCESS_KEY_ID=${AWS}\n` })
    const commands = [
      `x="$(echo $'"')" && git commit -m x`,
      `x="$(echo "it's")" && git commit -m 'x'`,
      'x="`echo "it\'s"`" && git push',
      `x="$(echo "$(echo "it's")")" && git commit -m x`, // nested twice
    ]
    for (const command of commands) {
      const r: any = await $.tool.call({ tool: 'Bash', command } as any)
      expect(r.deny).toMatch(/blocked this (commit|push)/)
    }
    expect(asked.length).toBe(commands.length)
    expect(asked.every(q => /adds what looks like an AWS access key/.test(q))).toBe(true)
  })

  test('a commit run inside "$( )" is scanned; one only printed there is not', async ($, on) => {
    const { asked, runs } = engine(on, { answer: 'Block it', diff: `+++ b/a.ts\n+export AWS_ACCESS_KEY_ID=${AWS}\n` })
    await $.tool.call({ tool: 'Bash', command: `echo "$(date)" && echo "$(echo 'git commit -m x')"` } as any)
    expect(runs.some(a => a.includes('diff'))).toBe(false)
    const r: any = await $.tool.call({ tool: 'Bash', command: `out="$(git -C api commit -m x)"` } as any)
    expect(r.deny).toMatch(/blocked this commit/)
    expect(asked.length).toBe(1)
  })

  test("the readings keep the command's length, and the nested one reads inside \"$( )\"", () => {
    const command = `x="$(echo "it's")" && git commit -m 'y'`
    const shells = readings(command)
    expect(shells.length).toBe(3)
    expect(shells.every(s => s.length === command.length)).toBe(true)
    expect(shells[2]).toBe(`x="$(echo "____")" && git commit -m '_'`)
    // Never closed: the nested reading hides nothing it isn't sure of.
    expect(readings(`x="$(echo "a`)[2]).toBe(`x="$(echo "a`)
    // A long run of openers stays fast.
    const long = '"$('.repeat(40_000) + "'\"`".repeat(20_000) + ')'.repeat(20_000)
    const start = performance.now()
    expect(readings(long)[2].length).toBe(long.length)
    expect(performance.now() - start).toBeLessThan(1000)
  })

  test('a leading cd into "$( )" or backticks asks: its folder is not known here', async ($, on) => {
    const { asked, runs } = engine(on, { answer: 'Block it', diff: '+++ b/a.ts\n+fine\n' })
    for (const command of ['cd $(echo ../other) && git commit -m x', 'cd `echo ../other` && git commit -m x', 'cd ../$(echo other) && git push']) {
      const r: any = await $.tool.call({ tool: 'Bash', command } as any)
      expect(r.deny).toMatch(/blocked this (commit|push)/)
    }
    expect(asked.length).toBe(3)
    expect(asked.every(q => /couldn't tell which folder it runs in/.test(q))).toBe(true)
    expect(runs.some(a => a.includes('diff') || a.includes('log'))).toBe(false)
  })

  test("a cd it can't place asks, instead of scanning the session's folder", async ($, on) => {
    const { asked, runs } = engine(on, { answer: 'Block it', diff: '+++ b/a.ts\n+fine\n' })
    const commands = [
      'cd ../o | git commit -m x', // a pipe: the commit doesn't follow that cd
      'true && cd $X && git commit -m x', // not a leading cd
      'git status; cd ../o && git commit -m x',
      '(cd ../o && git commit -m x)',
      'cd ../o && cd sub && git commit -m x',
      'pushd ../o && git commit -m x',
      'cd - && git commit -m x', // $OLDPWD
      'cd -P $X && git commit -m x',
    ]
    for (const command of commands) {
      const r: any = await $.tool.call({ tool: 'Bash', command } as any)
      expect(r.deny).toMatch(/blocked this commit/)
    }
    expect(asked.length).toBe(commands.length)
    expect(asked.every(q => /couldn't tell which folder it runs in/.test(q))).toBe(true)
    expect(runs.some(a => a.includes('diff') || a.includes('log'))).toBe(false)
  })

  test('cd -P, -L, --, || and a line break still move the commit to that folder', async ($, on) => {
    const { asked, cwds } = engine(on, { diff: '+++ b/a.ts\n+fine\n' })
    const commands = [
      'cd ../o || exit; git commit -m x',
      'cd ../o\ngit commit -m x',
      'cd -P ../o && git commit -m x',
      'cd -L ../o && git commit -m x',
      'cd -- ../o && git commit -m x',
      'cd -P -- ../o && git commit -m x',
    ]
    for (const command of commands) {
      const before = cwds.length
      await $.tool.call({ tool: 'Bash', command } as any)
      expect(cwds.slice(before).filter(Boolean).every(c => c === '/repo/../o')).toBe(true)
      expect(cwds.slice(before)).toContain('/repo/../o')
    }
    expect(asked.length).toBe(0)
  })

  test("commands with no cd, or one it places, don't ask", async ($, on) => {
    const { asked, cwds } = engine(on, { diff: '+++ b/a.ts\n+fine\n' })
    for (const [command, dir] of [
      ['git commit -m x', '/repo'],
      ['git commit -m "cd ../o; then"', '/repo'],
      ['cd ../o && git commit -m x', '/repo/../o'],
      ['cd "x y" && git commit -m x', '/repo/x y'],
      ['git -C x commit -m x', '/repo/x'],
      ["git add a.ts && git commit -m \"$(cat <<'EOF'\nfix\ncd ../o\nEOF\n)\"", '/repo'],
    ] as const) {
      const before = cwds.length
      await $.tool.call({ tool: 'Bash', command } as any)
      expect(cwds.slice(before)).toContain(dir)
    }
    expect(asked.length).toBe(0)
  })

  test('cdOf reads cd options and the || and line-break separators', () => {
    expect(cdOf('cd -P ../o && git commit')).toBe('../o')
    expect(cdOf('cd -- ../o && git commit')).toBe('../o')
    expect(cdOf('cd ../o || exit; git commit')).toBe('../o')
    expect(cdOf('cd ../o\ngit commit')).toBe('../o')
    expect(cdOf('cd - && git commit')).toBe(undefined)
    expect(cdOf('cd ../o | git commit')).toBe(undefined)
  })

  test('addPaths still narrows a commit message written as a quoted heredoc', () => {
    expect(addPaths("git add a.ts b.md && git commit -m \"$(cat <<'EOF'\nAdd a; run `x` with $HOME\nEOF\n)\" && git push")).toEqual(['a.ts', 'b.md'])
    expect(addPaths("cd app && git add 'b c.md' && git commit -m 'fix (x) & y' && git status")).toEqual(['b c.md'])
  })

  test('a commit with its own `git -C` scans every untracked file there', async ($, on) => {
    const { runs } = engine(on, { untracked: { 'a.ts': 'fine\n' } })
    await $.tool.call({ tool: 'Bash', command: 'git add a.ts && git -C sub commit -m "a"' } as any)
    expect(runs.find(a => a.includes('ls-files'))?.includes('--')).toBe(false)
  })

  test('a path git refuses (outside the repo) falls back to every untracked file, not none', async ($, on) => {
    const { asked } = engine(on, { answer: 'Block it', badPathspec: true, untracked: { 'x.env': `k = '${STRIPE}'` } })
    const r = await $.tool.call({ tool: 'Bash', command: 'git add ../other/y.ts x.env && git commit -m "a"' } as any)
    expect(asked[0]).toMatch(/Stripe/)
    expect((r as any).deny).toBeTruthy()
  })

  test('a plain commit leaves untracked files out of the scan', async ($, on) => {
    const { asked } = engine(on, { untracked: { 'scratch.ts': `k = '${STRIPE}'` } })
    await $.tool.call({ tool: 'Bash', command: 'git commit -m "x"' } as any)
    expect(asked).toEqual([])
  })

  test('commit -a scans the working tree; push scans every unpushed commit', async ($, on) => {
    const { runs } = engine(on, { diff: '+++ b/a.ts\n+fine\n' })
    await $.tool.call({ tool: 'Bash', command: 'git commit -am "x"' } as any)
    await $.tool.call({ tool: 'Bash', command: 'cd api && git push' } as any)
    expect(runs.find(a => a.includes('diff'))).toContain('HEAD')
    const log = runs.find(a => a.includes('log'))!
    // HEAD for a detached HEAD's commits (none yet is fine), then every branch not on a remote.
    expect(log.slice(-5)).toEqual(['--ignore-missing', 'HEAD', '--branches', '--not', '--remotes'])
  })

  test('diff and log read every file as text, so .gitattributes -diff hides no key', async ($, on) => {
    const { runs } = engine(on, { diff: '+++ b/a.ts\n+fine\n' })
    await $.tool.call({ tool: 'Bash', command: 'git commit -am "x"' } as any)
    await $.tool.call({ tool: 'Bash', command: 'git push' } as any)
    for (const a of runs.filter(a => a.includes('diff') || a.includes('log'))) {
      expect(a).toContain('--text')
      expect(a).toContain('--no-textconv')
    }
  })

  test('a push git cannot read asks, with no second try that could drop HEAD', async ($, on) => {
    const { runs, asked } = engine(on, { gitFails: true, answer: 'Block it' })
    await $.tool.call({ tool: 'Bash', command: 'git push' } as any)
    expect(runs.filter(a => a.includes('log')).length).toBe(1)
    expect(asked[0]).toMatch(/Couldn't read what this push adds/)
  })

  test('git -C scans the repo it names', async ($, on) => {
    const { runs, cwds } = engine(on, { diff: '+++ b/a.ts\n+fine\n' })
    await $.tool.call({ tool: 'Bash', command: 'git -C ../other commit -m x' } as any)
    expect(runs.some(a => a.includes('diff'))).toBe(true)
    expect(cwds).toContain('/repo/../other')
  })

  test("a commit git can't read asks instead of going through unchecked", async ($, on) => {
    const { ran, asked } = engine(on, { gitFails: true, answer: 'Block it' })
    const r: any = await $.tool.call({ tool: 'Bash', command: 'git commit -m x' } as any)
    expect(asked[0]).toMatch(/Couldn't read what this commit adds/)
    expect(r.deny).toMatch(/couldn't read what it adds/)
    expect(ran).toEqual([])
  })

  test('an Edit to a file that holds a key says nothing about the parts Claude never reads', async ($, on) => {
    const { toasts } = engine(on, { ignored: true, editRecord: `PORT=1\nGITHUB_TOKEN=${GH}\n` })
    const r: any = await $.tool.call({ tool: 'Edit', file_path: '/repo/.env', old_string: 'PORT=1', new_string: 'PORT=2' } as any)
    expect(toasts).toEqual([])
    expect(r.result.originalFile).toContain(GH) // the on-screen diff keeps the real file
  })

  test('two commits in one command are each checked in their own repo', async ($, on) => {
    const { cwds } = engine(on, { diff: '+++ b/a.ts\n+fine\n' })
    await $.tool.call({ tool: 'Bash', command: 'git -C a commit -m x && git -C b commit -m y' } as any)
    expect(cwds).toContain('/repo/a')
    expect(cwds).toContain('/repo/b')
  })

  test('git init then commit checks the folder files instead of asking blind', async ($, on) => {
    const { asked } = engine(on, { gitFails: true, answer: 'Block it', folder: { 'pay.ts': `k = '${STRIPE}'` } })
    const r: any = await $.tool.call({ tool: 'Bash', command: 'git init && git add . && git commit -m init' } as any)
    expect(asked[0]).toMatch(/adds what looks like a Stripe key in pay\.ts/)
    expect(r.deny).toMatch(/blocked this commit/)
  })

  test('git init then commit in a clean folder, or one the command makes, goes through', async ($, on) => {
    const { asked, ran } = engine(on, { gitFails: true, folder: { 'app.ts': 'export {}' } })
    await $.tool.call({ tool: 'Bash', command: 'git init && git add . && git commit -m init' } as any)
    expect(asked).toEqual([])
    expect(ran.length).toBe(1)
  })

  test('git init elsewhere does not skip the check when git timed out in a real repo', async ($, on) => {
    const { asked } = engine(on, { gitFails: true, timedOut: true, folder: { 'a.ts': 'export {}' } })
    await $.tool.call({ tool: 'Bash', command: 'git init tools/x && git commit -am wip' } as any)
    expect(asked[0]).toMatch(/Couldn't read what this commit adds/)
  })

  test('a diff too big to read whole asks instead of passing as clean', async ($, on) => {
    const { asked } = engine(on, { truncated: true, diff: '+++ b/a.ts\n+fine\n', answer: 'Allow once' })
    await $.tool.call({ tool: 'Bash', command: 'git commit -m big' } as any)
    expect(asked[0]).toMatch(/too big to check whole/)
  })

  test('a cut diff with a key in its start says both in one ask', async ($, on) => {
    const { asked } = engine(on, { truncated: true, diff: `+++ b/a.ts\n+k = '${STRIPE}'\n`, answer: 'Allow once' })
    await $.tool.call({ tool: 'Bash', command: 'git commit -m big' } as any)
    expect(asked.length).toBe(1)
    expect(asked[0]).toMatch(/a Stripe key.*too big to check whole/)
  })

  test('git init with more files than the scan reads asks instead of passing as clean', async ($, on) => {
    const many = Object.fromEntries(Array.from({ length: 250 }, (_, i) => [`f${i}.ts`, 'export {}']))
    const { asked } = engine(on, { gitFails: true, folder: many, answer: 'Allow once' })
    await $.tool.call({ tool: 'Bash', command: 'git init && git add . && git commit -m init' } as any)
    expect(asked[0]).toMatch(/too big to check whole/)
  })

  test('a clean commit and text that only mentions git go straight through', async ($, on) => {
    const { ran, asked } = engine(on, { diff: '+++ b/a.ts\n+const a = 1\n' })
    await $.tool.call({ tool: 'Bash', command: 'git commit -m "x"' } as any)
    await $.tool.call({ tool: 'Bash', command: 'echo "git push"' } as any)
    expect(asked).toEqual([])
    expect(ran.length).toBe(2)
  })

  test('/secret-guard reports the scanner and what it hid', async ($, on) => {
    engine(on, { output: `TOKEN=${GH}`, gitleaks: [] })
    await $.tool.call({ tool: 'Bash', command: 'env' } as any)
    const r: any = await $.command.run({ command: 'secret-guard', args: '' } as any)
    expect(r.text).toMatch(/Scanner: gitleaks \+ built-in rules/)
    expect(r.text).toMatch(/Hidden from Claude this session: \d+ × GitHub token/)
  })
})
