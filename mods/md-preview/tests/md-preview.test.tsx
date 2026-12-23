import { describe, expect, mock, test } from 'claude-code/testing'

import { changedChunks, chunks, inline, parse, sanitize, toHtml, toLines, withMarks, MARK } from '../hooks/md'
import { absolute, fileUrl, markers, page } from '../hooks/page'
import { githubRepo, MD_FILE } from '../hooks/register'

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const PANE = { component: 'Pane', requestId: 'md-preview', props: { title: 'Markdown', isFocused: true, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } }

type Opts = { chrome?: boolean; gh?: 'ok' | 'fail' | 'missing'; term?: string; remote?: string; shFails?: boolean; lsFails?: boolean; os?: string; openWriteFails?: boolean; ignored?: string[]; env?: Record<string, string>; repo?: string }

// Stands for the engine beneath the mod: a small disk, gh, git and Chrome.
function engine(on: any, opts: Opts = {}) {
  const disk: Record<string, string> = {
    '/repo/README.md': '# Title\n\nOld paragraph.\n\n- one\n- two\n',
    '/repo/docs/guide.md': '# Guide\n\nRead me.\n',
    '/repo/src/app.ts': 'export {}\n',
    '/repo/opt/a.md': '# Plan\n\nOption A text.\n',
    '/repo/opt/b.md': '# Plan\n\nOption B text.\n',
  }
  const runs: { argv: string[]; stdin?: string; timeoutMs?: number }[] = []
  const toasts: string[] = []
  const writes: Record<string, string> = {}
  let isOpen = false
  on('session.start', (_$: any, e: any) => ({ sessionId: 's', cwd: e.cwd }))
  on('command.register', () => ({ value: undefined }))
  const mocked = mock.clock(on)
  // Background drawings chain several awaits per step: advance in small slices with a real
  // pause between them, so a slow CI machine sees the same order as a fast one.
  const clock = {
    ...mocked,
    advance: async (ms: number) => {
      for (let left = ms; left > 0; left -= 100) {
        await mocked.advance(Math.min(100, left))
        await new Promise(r => (globalThis as any).setTimeout(r, 5))
      }
    },
  }
  on('turn.start', (_$: any, e: any) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: 'ok' }))
  on('tool.call', (_$: any, e: any) => {
    const file = e.file_path?.replace(/\\/g, '/') // one file, however its path is spelled
    if (e.tool === 'Write') disk[file] = e.content
    if (e.tool === 'Edit') disk[file] = (disk[file] ?? '').replace(e.old_string, e.new_string)
    return { result: {}, text: 'ok' }
  })
  // As Windows does, either slash names the file; the test engine may also put a folder before a drive path.
  const onDisk = (path: string) => {
    const slashed = path.replace(/\\/g, '/')
    return slashed.slice(Math.max(0, slashed.lastIndexOf('C:/')))
  }
  on('fs.read', (_$: any, e: any) => {
    if (disk[onDisk(e.path)] === undefined) throw new Error(`ENOENT ${e.path}`)
    return { value: disk[onDisk(e.path)] }
  })
  on('fs.write', (_$: any, e: any) => {
    if (opts.openWriteFails && /\/open-\d+\.html$/.test(e.path)) throw new Error(`EACCES ${e.path}`)
    return (writes[e.path] = e.text), { value: undefined }
  })
  on('fs.exists', (_$: any, e: any) => ({ value: e.path === CHROME ? opts.chrome !== false : e.path === '/usr/bin/open' ? true : disk[onDisk(e.path)] !== undefined }))
  on('env.get', (_$: any, e: any) => ({ value: (opts.env ?? ({ TERM_PROGRAM: opts.term ?? 'ghostty', TMPDIR: '/tmp/', HOME: '/home/me' } as Record<string, string>))[e.name] }))
  on('process.run', (_$: any, e: any) => {
    runs.push({ argv: [...e.argv], stdin: e.init?.stdin, timeoutMs: e.init?.timeoutMs })
    const cmd = e.argv[0]
    if (cmd === 'git' && e.argv[1] === 'ls-files') {
      if (opts.lsFails) throw new Error('timed out')
      const repo = opts.repo ?? '/repo/'
      const md = Object.keys(disk).filter(f => f.startsWith(repo) && /\.(md|mdx|markdown)$/.test(f)).map(f => f.slice(repo.length))
      const sep = e.argv.includes('-z') ? '\0' : '\n'
      return { value: { exitCode: 0, stdout: md.join(sep) + sep, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    }
    if (cmd === 'git' && e.argv.includes('check-ignore')) return { value: { exitCode: opts.ignored?.includes(e.argv.at(-1)) ? 0 : 1, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    if (cmd === 'mktemp') return { value: { exitCode: 0, stdout: `${e.argv[2].replace(/X+$/, 'a1B2c3D4')}\n`, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    if (cmd === 'uname') return { value: { exitCode: 0, stdout: `${opts.os ?? 'Darwin'}\n`, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    if (cmd === 'git') return { value: { exitCode: 0, stdout: opts.remote ?? 'origin\tgit@github.com:someone/docs-repo.git (fetch)\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    if (cmd === 'gh') {
      if (opts.gh === 'missing') throw new Error('gh: not found')
      const ok = (opts.gh ?? 'ok') === 'ok'
      return { value: { exitCode: ok ? 0 : 1, stdout: ok ? '<h1 dir="auto">From GitHub</h1>' : '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    }
    if (cmd === 'sh' && opts.shFails) throw new Error('timed out')
    return { value: { exitCode: 0, stdout: '300 2\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('ui.toast', (_$: any, e: any) => (toasts.push(e.text), { value: undefined }))
  on('ui.open', () => ((isOpen = true), { value: { isPlaced: true } }))
  on('ui.close', () => ((isOpen = false), { value: undefined }))
  on('ui.panes', () => ({ value: isOpen ? [{ id: 'md-preview', title: 'Markdown', isShown: true, isFocused: true, isPlaced: true }] : [] }))
  return { disk, runs, toasts, writes, clock }
}

const settle = async () => {}
// Background drawings finish on their own schedule: step the clock in small slices until `done`,
// rather than one fixed wait a slow CI machine can miss.
async function until(clock: any, done: () => boolean) {
  for (let i = 0; i < 50 && !done(); i++) {
    await clock.advance(100)
    await new Promise(r => (globalThis as any).setTimeout(r, 10))
  }
}
async function start($: any) {
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/repo' } as any)
  await $.turn.start({ text: 'update the docs', turnId: 't1' } as any)
}
const mount = ($: any, surface = 'terminal') => $.ui.mount({ plugin: 'md-preview', surface, ...PANE } as any)

describe('md-preview', () => {
  test('on Windows, /md takes relative, drive and ~ paths', async ($, on) => {
    const { disk } = engine(on, { env: { USERPROFILE: 'C:\\Users\\me', HOME: '/c/Users/other' } })
    disk['C:/Users/me/repo/docs/guide.md'] = '# Guide\n'
    disk['C:/Users/me/repo/README.md'] = '# Title\n'
    disk['C:/Users/me/notes.md'] = '# Notes\n'
    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: 'C:\\Users\\me\\repo' } as any)
    const md = async (args: string) => (await $.command.run({ command: 'md', args } as any)).text
    expect(await md('docs\\nope.md')).toBe('no file at C:/Users/me/repo/docs/nope.md')
    expect(await md('~\\nope.md')).toBe('no file at C:/Users/me/nope.md')
    expect(await md('C:\\x\\nope.md')).toBe('no file at C:/x/nope.md')
    expect(await md('README.md')).toMatch(/^README\.md\. /)
    expect(await md('docs\\guide.md')).toMatch(/^guide\.md\. /)
    expect(await md('C:\\Users\\me\\repo\\docs\\guide.md')).toMatch(/^guide\.md\. /)
    expect(await md('C:/Users/me/repo/README.md')).toMatch(/^README\.md\. /)
    expect(await md('~/notes.md')).toMatch(/^notes\.md\. /)
    expect(await md('..\\..\\..\\..\\..\\Users\\me\\notes.md')).toMatch(/^notes\.md\. /)
    expect(await md('compare README.md docs\\guide.md')).toMatch(/README\.md \| guide\.md side by side/)
  })

  test('on Windows, a Write/Edit path and the shell snapshot name a file the same way', async ($, on) => {
    const { disk, toasts } = engine(on, { repo: 'C:/Users/me/repo/' })
    disk['C:/Users/me/repo/README.md'] = '# Title\n\nOld paragraph.\n'
    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: 'C:\\Users\\me\\repo' } as any)
    await $.turn.start({ text: 'update the docs', turnId: 't1' } as any)
    await $.tool.call({ tool: 'Bash', command: 'ls' } as any) // takes the snapshot
    await $.tool.call({ tool: 'Edit', file_path: 'C:\\Users\\me\\repo\\README.md', old_string: 'Old', new_string: 'New' } as any)
    await $.turn.complete({ reason: 'answer', answer: 'ok', durationMs: 1 } as any)
    expect(toasts).toEqual(['README.md changed · /md to preview'])
  })

  test('on Windows, /md open sends nothing to GitHub', async ($, on) => {
    const { disk, runs } = engine(on, { repo: 'C:/Users/me/repo/', os: 'MINGW64_NT' })
    disk['C:/Users/me/repo/README.md'] = '# Title\n'
    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: 'C:\\Users\\me\\repo' } as any)
    await $.command.run({ command: 'md', args: 'README.md' } as any)
    await $.command.run({ command: 'md', args: 'open' } as any)
    expect(runs.some(r => r.argv[0] === 'xdg-open')).toBe(true) // the page was built
    expect(runs.some(r => r.argv[0] === 'gh')).toBe(false)
  })

  test('without a drive letter, ~ is HOME even when USERPROFILE is set (WSL)', async ($, on) => {
    engine(on, { env: { HOME: '/home/me', USERPROFILE: 'C:\\Users\\me' } })
    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/repo' } as any)
    expect((await $.command.run({ command: 'md', args: '~/nope.md' } as any)).text).toBe('no file at /home/me/nope.md')
  })

  test('catches Markdown a shell command writes, and new files', async ($, on) => {
    const { disk, toasts } = engine(on)
    await start($)
    await $.tool.call({ tool: 'Bash', command: 'cat > README.md <<EOF ...' } as any) // snapshot before the first shell command
    disk['/repo/README.md'] = '# Title\n\nWritten by a shell.\n'
    disk['/repo/NOTES.md'] = '# Notes\n'
    await $.turn.complete({ reason: 'answer', answer: 'ok', durationMs: 1 } as any)
    await settle()
    expect(toasts).toContain('README.md changed · /md to preview')
    expect(toasts).toContain('NOTES.md changed · /md to preview')
    expect(toasts).toHaveLength(2) // untouched docs/guide.md and opt/*.md stay quiet
    const r = await $.command.run({ command: 'md', args: 'README.md' } as any)
    expect(JSON.stringify(r)).not.toContain('no Markdown edits')
  })

  test('a new file is caught even when the repo had no Markdown yet', async ($, on) => {
    const { disk, toasts } = engine(on)
    for (const f of Object.keys(disk)) if (/\.md$/.test(f)) delete disk[f]
    await start($)
    await $.tool.call({ tool: 'Bash', command: 'echo hi > README.md' } as any)
    disk['/repo/README.md'] = '# Hi\n'
    await $.turn.complete({ reason: 'answer', answer: 'ok', durationMs: 1 } as any)
    await settle()
    expect(toasts).toEqual(['README.md changed · /md to preview'])
  })

  test('no shell command, no snapshot: outside edits during the turn are not reported', async ($, on) => {
    const { disk, toasts, runs } = engine(on)
    await start($)
    disk['/repo/README.md'] = '# Edited in your editor\n'
    await $.turn.complete({ reason: 'answer', answer: 'ok', durationMs: 1 } as any)
    await settle()
    expect(toasts).toEqual([])
    expect(runs.some(r => r.argv.includes('ls-files'))).toBe(false)
  })

  test('the snapshot has a time limit, and a failed one is not retried in the same turn (#120)', async ($, on) => {
    const { runs } = engine(on, { lsFails: true })
    const lists = () => runs.filter(r => r.argv.includes('ls-files'))
    await start($)
    await $.tool.call({ tool: 'Bash', command: 'ls' } as any)
    await $.tool.call({ tool: 'Bash', command: 'ls docs' } as any)
    expect(lists()).toHaveLength(1)
    expect(lists()[0]?.timeoutMs).toBeGreaterThan(0)
    await $.turn.complete({ reason: 'answer', answer: 'ok', durationMs: 1 } as any)
    await settle()
    expect(lists()).toHaveLength(1) // no listing at turn end either
    await $.turn.start({ text: 'again', turnId: 't2' } as any)
    await $.tool.call({ tool: 'Bash', command: 'ls' } as any)
    expect(lists()).toHaveLength(2) // a new turn tries again
  })

  test('a Write/Edit change is not reported twice at turn end', async ($, on) => {
    const { toasts } = engine(on)
    await start($)
    await $.tool.call({ tool: 'Bash', command: 'ls' } as any)
    await $.tool.call({ tool: 'Edit', file_path: '/repo/README.md', old_string: 'Old paragraph.', new_string: 'New paragraph.' } as any)
    await $.turn.complete({ reason: 'answer', answer: 'ok', durationMs: 1 } as any)
    await settle()
    expect(toasts).toEqual(['README.md changed · /md to preview'])
  })

  test('a subagent starting mid-turn keeps the main turn tracking', async ($, on) => {
    const { toasts } = engine(on)
    await start($)
    await $.tool.call({ tool: 'Bash', command: 'ls' } as any)
    await $.tool.call({ tool: 'Edit', file_path: '/repo/README.md', old_string: 'Old paragraph.', new_string: 'New paragraph.' } as any)
    await $.turn.start({ text: 'sub', turnId: 't1-sub', agentId: 'a1' } as any)
    await $.turn.complete({ reason: 'answer', answer: 'ok', durationMs: 1 } as any)
    await settle()
    expect(toasts).toEqual(['README.md changed · /md to preview'])
  })

  test('tracks Markdown edits, ignores code files, toasts once per file per turn', async ($, on) => {
    const { toasts } = engine(on)
    await start($)
    await $.tool.call({ tool: 'Edit', file_path: '/repo/README.md', old_string: 'Old paragraph.', new_string: 'New paragraph.' } as any)
    await $.tool.call({ tool: 'Edit', file_path: '/repo/README.md', old_string: 'one', new_string: 'uno' } as any)
    await $.tool.call({ tool: 'Write', file_path: '/repo/src/app.ts', content: 'export const a = 1\n' } as any)
    await settle()
    expect(toasts).toEqual(['README.md changed · /md to preview'])
    await $.tool.call({ tool: 'Write', file_path: '/repo/docs/guide.md', content: '# Guide\n\nNew.\n' } as any)
    await settle()
    expect(toasts).toHaveLength(2)
    await $.turn.start({ text: 'again', turnId: 't2' } as any) // a new turn toasts again
    await $.tool.call({ tool: 'Edit', file_path: '/repo/README.md', old_string: 'two', new_string: 'dos' } as any)
    await settle()
    expect(toasts).toHaveLength(3)
    // A subagent's edit is not the main agent's.
    await $.tool.call({ tool: 'Edit', file_path: '/repo/docs/guide.md', old_string: 'New', new_string: 'Newer', agentId: 'ag1' } as any)
    await settle()
    expect(toasts).toHaveLength(3)
  })

  test('/md opens on the latest file; GitHub renders it; n/p switch files', async ($, on) => {
    const { runs, writes, clock } = engine(on)
    await start($)
    const empty = await $.command.run({ command: 'md', args: '' } as any)
    expect(empty.text).toMatch(/no Markdown edits yet/)
    await $.tool.call({ tool: 'Edit', file_path: '/repo/README.md', old_string: 'Old paragraph.', new_string: 'New paragraph.' } as any)
    await $.tool.call({ tool: 'Write', file_path: '/repo/docs/guide.md', content: '# Guide\n\nNew.\n' } as any)
    await settle()
    const r = await $.command.run({ command: 'md', args: '' } as any)
    expect(r.text).toMatch(/guide\.md/) // the most recent
    const pane = await mount($)
    expect(await pane.find({ type: 'Text', text: /Rendering/ })).toBeDefined() // the text view while Chrome draws
    expect(await pane.find({ type: 'Text', text: /Read me|New\./ })).toBeDefined()
    await clock.advance(400)
    const gh = runs.find(x => x.argv[0] === 'gh')
    expect(gh?.argv).toEqual(['gh', 'api', '-X', 'POST', '/markdown', '--input', '-'])
    expect(JSON.parse(gh?.stdin ?? '{}')).toMatchObject({ mode: 'markdown', context: 'someone/docs-repo' })
    expect(runs.some(x => x.argv[0] === 'sh' && x.argv.includes(CHROME))).toBe(true)
    const html = Object.entries(writes).find(([p]) => p.endsWith('.html'))?.[1] ?? ''
    expect(html).toContain('From GitHub')
    expect(html).toContain('Content-Security-Policy')
    await pane.unmount()
    const drawn = await mount($)
    const images = await drawn.findAll({ type: 'Image' })
    expect(images).toHaveLength(2) // 300 rows: one part of 250, one of 50
    expect(await drawn.find({ type: 'Text', text: /GitHub/ })).toBeDefined()
    await drawn.press({ key: 'next' })
    expect(await drawn.find({ type: 'Text', text: /README\.md/ })).toBeDefined()
    await drawn.press({ key: 'prev' })
    expect(await drawn.find({ type: 'Text', text: /guide\.md/ })).toBeDefined()
    await drawn.unmount()
  })

  test('falls back to the built-in renderer when gh fails, and outside GitHub repos', async ($, on) => {
    const { runs, writes, clock } = engine(on, { gh: 'fail' })
    await start($)
    await $.tool.call({ tool: 'Edit', file_path: '/repo/README.md', old_string: 'Old paragraph.', new_string: 'New **bold** paragraph.' } as any)
    await settle()
    await $.command.run({ command: 'md', args: '' } as any)
    const pane = await mount($)
    await clock.advance(400)
    const html = Object.entries(writes).find(([p]) => p.endsWith('.html'))?.[1] ?? ''
    expect(html).toContain('<strong>bold</strong>')
    expect(html).toContain('<div class="md-mark"></div>') // the changed paragraph is marked
    expect(runs.filter(x => x.argv[0] === 'gh')).toHaveLength(1)
    await pane.unmount()
    const drawn = await mount($)
    expect(await drawn.find({ type: 'Text', text: /built-in/ })).toBeDefined()
    await drawn.unmount()
  })

  test('no GitHub remote: nothing is sent to gh', async ($, on) => {
    const { runs, clock } = engine(on, { remote: 'origin\tgit@gitlab.com:a/b.git (fetch)\n' })
    await start($)
    await $.command.run({ command: 'md', args: 'README.md' } as any)
    const pane = await mount($)
    await clock.advance(400)
    expect(runs.some(x => x.argv[0] === 'gh')).toBe(false)
    expect(runs.some(x => x.argv[0] === 'sh')).toBe(true)
    await pane.unmount()
  })

  test('a file git ignores is not sent to gh: the built-in renderer draws it', async ($, on) => {
    const { runs, clock } = engine(on, { ignored: ['/repo/README.md'] })
    await start($)
    await $.command.run({ command: 'md', args: 'README.md' } as any)
    const pane = await mount($)
    await clock.advance(400)
    expect(runs.some(x => x.argv[0] === 'gh')).toBe(false)
    expect(runs.find(x => x.argv.includes('check-ignore'))?.argv).toEqual(['git', '-c', 'core.fsmonitor=false', '-C', '/repo', 'check-ignore', '-q', '--', '/repo/README.md'])
    expect(runs.some(x => x.argv[0] === 'sh')).toBe(true)
    await pane.unmount()
    const drawn = await mount($)
    expect(await drawn.find({ type: 'Text', text: /built-in/ })).toBeDefined()
    await drawn.unmount()
  })

  test('githubRenderer off: nothing is sent to gh', { options: { githubRenderer: false } }, async ($, on) => {
    const { runs, clock } = engine(on)
    await start($)
    await $.command.run({ command: 'md', args: 'README.md' } as any)
    const pane = await mount($)
    await clock.advance(400)
    expect(runs.some(x => x.argv[0] === 'gh')).toBe(false)
    expect(runs.some(x => x.argv[0] === 'sh')).toBe(true)
    await pane.unmount()
  })

  test('pages and the Chrome profile go to a folder of its own, made by mktemp once', async ($, on) => {
    const { runs, clock } = engine(on)
    await start($)
    await $.command.run({ command: 'md', args: 'README.md' } as any)
    const pane = await mount($)
    await clock.advance(400)
    await $.command.run({ command: 'md', args: 'open' } as any)
    const mk = runs.filter(x => x.argv[0] === 'mktemp')
    expect(mk).toHaveLength(1)
    expect(mk[0]?.argv).toEqual(['mktemp', '-d', '/tmp/md-preview.XXXXXXXX'])
    expect(runs.find(x => x.argv[0] === 'sh')?.argv[7]).toBe('/tmp/md-preview.a1B2c3D4/chrome')
    await pane.unmount()
  })

  test('/md <path> opens a given file; a bad path says so', async ($, on) => {
    engine(on)
    await start($)
    expect((await $.command.run({ command: 'md', args: 'nope.md' } as any)).text).toMatch(/no file at \/repo\/nope\.md/)
    expect((await $.command.run({ command: 'md', args: 'src/app.ts' } as any)).text).toMatch(/give a \.md/)
    expect((await $.command.run({ command: 'md', args: './docs/../docs/guide.md' } as any)).text).toMatch(/guide\.md/)
  })

  test('text view when there is no Chrome, with changed blocks marked', async ($, on) => {
    const { runs, clock } = engine(on, { chrome: false })
    await start($)
    await $.tool.call({ tool: 'Edit', file_path: '/repo/README.md', old_string: 'Old paragraph.', new_string: 'A [link](https://example.com) here.' } as any)
    await settle()
    await $.command.run({ command: 'md', args: '' } as any)
    const pane = await mount($)
    await clock.advance(400)
    await pane.unmount()
    const drawn = await mount($)
    expect(await drawn.find({ type: 'Text', text: /needs Google Chrome/ })).toBeDefined()
    expect(await drawn.find({ type: 'Text', text: /\(https:\/\/example\.com\)/ })).toBeDefined()
    expect(await drawn.find({ type: 'Text', text: '▌' })).toBeDefined()
    expect(await drawn.find({ type: 'Image' })).toBeUndefined()
    expect(runs.some(x => x.argv[0] === 'sh')).toBe(false)
    await drawn.unmount()
  })

  test('text view in a terminal without pictures, and on desktop', async ($, on) => {
    const { runs, clock } = engine(on, { term: 'Apple_Terminal' })
    await start($)
    await $.command.run({ command: 'md', args: 'README.md' } as any)
    for (const surface of ['terminal', 'desktop'] as const) {
      const pane = await mount($, surface)
      await clock.advance(400)
      expect(await pane.find({ type: 'Text', text: /Title/ })).toBeDefined()
      expect(await pane.find({ type: 'Text', text: /• / })).toBeDefined()
      await pane.unmount()
    }
    expect(runs.some(x => x.argv[0] === 'sh')).toBe(false)
  })

  test('re-renders when the shown file changes again', async ($, on) => {
    const { runs, writes, clock, toasts } = engine(on, { gh: 'missing' })
    await start($)
    await $.command.run({ command: 'md', args: 'README.md' } as any)
    const pane = await mount($)
    await clock.advance(400)
    const before = runs.filter(x => x.argv[0] === 'sh').length
    expect(before).toBe(1)
    await $.tool.call({ tool: 'Edit', file_path: '/repo/README.md', old_string: 'Old paragraph.', new_string: 'Fresh words.' } as any)
    await settle()
    await clock.advance(400)
    expect(runs.filter(x => x.argv[0] === 'sh').length).toBe(2)
    expect(Object.values(writes).some(t => t.includes('Fresh words.'))).toBe(true)
    expect(toasts).toHaveLength(0) // it is on screen: no toast
    await pane.press({ key: 'again' })
    await clock.advance(400)
    expect(runs.filter(x => x.argv[0] === 'sh').length).toBe(3)
    await pane.unmount()
  })

  test('an edited file is drawn ahead, so /md opens on the page without drawing again', async ($, on) => {
    const { runs, writes, clock } = engine(on)
    await start($)
    const sh = () => runs.filter(x => x.argv[0] === 'sh').length
    const gh = () => runs.filter(x => x.argv[0] === 'gh').length
    await $.tool.call({ tool: 'Edit', file_path: '/repo/README.md', old_string: 'Old paragraph.', new_string: 'Drawn ahead.' } as any)
    await clock.advance(400)
    await $.tool.call({ tool: 'Edit', file_path: '/repo/README.md', old_string: 'one', new_string: 'uno' } as any)
    await clock.advance(400)
    expect(sh()).toBe(0) // nothing is drawn while the turn goes on
    expect(gh()).toBe(0)
    await $.turn.complete({ reason: 'answer', answer: 'ok', durationMs: 1 } as any)
    await clock.advance(400)
    expect(sh()).toBe(1) // one drawing, of the text the turn left
    expect(gh()).toBe(1)
    const sent = JSON.parse(runs.find(x => x.argv[0] === 'gh')?.stdin ?? '{}').text ?? ''
    expect(sent).toContain('Drawn ahead.')
    expect(sent).toContain('uno')
    expect(Object.keys(writes).filter(p => p.endsWith('.html'))).toHaveLength(1)
    await $.command.run({ command: 'md', args: '' } as any)
    const pane = await mount($)
    expect(await pane.findAll({ type: 'Image' })).toHaveLength(2) // the page, at once
    expect(await pane.find({ type: 'Text', text: /Rendering/ })).toBeUndefined()
    await clock.advance(400)
    expect(sh()).toBe(1) // no new drawing for the same content
    expect(gh()).toBe(1)
    await pane.unmount()
  })

  test('n/p back to a file reuses its drawing; a changed file is drawn again', async ($, on) => {
    const { runs, writes, clock } = engine(on, { gh: 'missing' })
    await start($)
    await $.tool.call({ tool: 'Write', file_path: '/repo/docs/guide.md', content: '# Guide\n\nNew.\n' } as any)
    await $.turn.complete({ reason: 'answer', answer: 'ok', durationMs: 1 } as any)
    await $.command.run({ command: 'md', args: 'README.md' } as any)
    const pane = await mount($)
    const sh = () => runs.filter(x => x.argv[0] === 'sh').length
    // The pane's drawing and the one ahead run one after another in the background: wait for both,
    // in small steps, rather than a fixed time a slow CI machine can miss.
    await until(clock, () => sh() >= 2)
    const drawn = sh() // README for the pane, guide.md ahead
    expect(drawn).toBe(2)
    await pane.press({ key: 'next' })
    await clock.advance(400)
    await pane.press({ key: 'prev' })
    await clock.advance(400)
    await pane.press({ key: 'next' })
    await clock.advance(400)
    expect(sh()).toBe(drawn) // back and forth: no Chrome
    expect(await pane.findAll({ type: 'Image' })).toHaveLength(2)
    await pane.press({ key: 'close' })
    await pane.unmount()
    // Changed while the pane is closed: drawn again, ahead, with the new text, once the turn ends.
    await $.turn.start({ text: 'more', turnId: 't2' } as any)
    await $.tool.call({ tool: 'Edit', file_path: '/repo/docs/guide.md', old_string: 'New.', new_string: 'Newer.' } as any)
    await clock.advance(400)
    expect(sh()).toBe(drawn)
    await $.turn.complete({ reason: 'answer', answer: 'ok', durationMs: 1 } as any)
    await clock.advance(400)
    expect(sh()).toBe(drawn + 1)
    expect(Object.values(writes).some(t => t.includes('Newer.'))).toBe(true)
    await $.command.run({ command: 'md', args: '' } as any)
    const again = await mount($)
    await clock.advance(400)
    expect(sh()).toBe(drawn + 1)
    expect(await again.findAll({ type: 'Image' })).toHaveLength(2)
    await again.unmount()
  })

  test('gh signed out: the built-in drawing is still found after the one-minute wait', async ($, on) => {
    const { runs, clock } = engine(on, { gh: 'fail' })
    await start($)
    await $.command.run({ command: 'md', args: 'README.md' } as any)
    const pane = await mount($)
    await until(clock, () => runs.some(x => x.argv[0] === 'sh'))
    await clock.advance(400) // and no second drawing follows
    expect(runs.filter(x => x.argv[0] === 'sh')).toHaveLength(1)
    expect(runs.filter(x => x.argv[0] === 'gh')).toHaveLength(1)
    await pane.press({ key: 'close' })
    await pane.unmount()
    await clock.advance(61_000) // past the wait after gh failed
    await $.command.run({ command: 'md', args: 'README.md' } as any)
    const again = await mount($)
    await clock.advance(400)
    expect(runs.filter(x => x.argv[0] === 'sh')).toHaveLength(1) // the kept built-in drawing
    expect(runs.filter(x => x.argv[0] === 'gh')).toHaveLength(1)
    expect(await again.find({ type: 'Text', text: /built-in/ })).toBeDefined()
    await again.unmount()
  })

  test('b shows the file before the last edit next to it, stacked when narrow', async ($, on) => {
    const { writes, clock } = engine(on, { gh: 'missing' })
    await start($)
    await $.tool.call({ tool: 'Edit', file_path: '/repo/README.md', old_string: 'Old paragraph.', new_string: 'Fresh paragraph.' } as any)
    await $.command.run({ command: 'md', args: '' } as any)
    const wide = await $.ui.mount({ plugin: 'md-preview', surface: 'terminal', ...PANE, props: { ...PANE.props, bodyColumns: 160 } } as any)
    await clock.advance(400)
    await wide.press({ key: 'before' })
    await clock.advance(400)
    const last = () => Object.entries(writes).filter(([p]) => p.endsWith('.html')).map(([, t]) => t).find(t => t.includes('Before')) ?? ''
    expect(last()).toContain('<div class="label">Before</div>')
    expect(last()).toContain('<div class="label">After</div>')
    expect(last()).toContain('Old paragraph.') // the text before the edit
    expect(last()).toContain('Fresh paragraph.')
    expect(last()).toContain('grid-template-columns') // side by side
    await wide.unmount()
    const narrow = await mount($) // 100 columns: stacked
    await clock.advance(400)
    const stacked = Object.values(writes).filter(t => t.includes('Before'))
    expect(stacked.some(t => !t.includes('grid-template-columns'))).toBe(true)
    expect(await narrow.find({ type: 'Text', text: /before \| after/ })).toBeDefined()
    await narrow.press({ key: 'view' }) // the text view shows both, labeled
    expect(await narrow.find({ type: 'Text', text: /── Before ──/ })).toBeDefined()
    expect(await narrow.find({ type: 'Text', text: /── After ──/ })).toBeDefined()
    await narrow.unmount()
  })

  test('/md compare takes quoted paths with spaces (#119)', async ($, on) => {
    const { disk } = engine(on, { gh: 'missing' })
    disk['/repo/opt/option c.md'] = '# Plan\n\nOption C text.\n'
    await start($)
    const r = await $.command.run({ command: 'md', args: `compare "opt/option c.md" 'opt/b.md'` } as any)
    expect(r.text).toMatch(/option c\.md \| b\.md side by side/)
    expect((await $.command.run({ command: 'md', args: 'compare "opt/option c.md"' } as any)).text).toMatch(/compare <fileA> <fileB>/)
  })

  test('/md compare <a> <b> renders two files side by side under their names', async ($, on) => {
    const { writes, clock } = engine(on, { gh: 'missing' })
    await start($)
    expect((await $.command.run({ command: 'md', args: 'compare opt/a.md' } as any)).text).toMatch(/compare <fileA> <fileB>/)
    expect((await $.command.run({ command: 'md', args: 'compare opt/a.md opt/zz.md' } as any)).text).toMatch(/no file at/)
    const r = await $.command.run({ command: 'md', args: 'compare opt/a.md opt/b.md' } as any)
    expect(r.text).toMatch(/a\.md \| b\.md side by side/)
    const pane = await $.ui.mount({ plugin: 'md-preview', surface: 'terminal', ...PANE, props: { ...PANE.props, bodyColumns: 160 } } as any)
    await clock.advance(400)
    const html = Object.values(writes).find(t => t.includes('Option A')) ?? ''
    expect(html).toContain('<div class="label">a.md</div>')
    expect(html).toContain('<div class="label">b.md</div>')
    expect(html).toContain('Option B text.')
    expect(html).toContain('<div class="md-mark"></div>\n<p>Option B text.</p>') // what B has that A does not
    await pane.unmount()
  })

  test('o and /md open open the page in the browser from a temp file', async ($, on) => {
    const { runs, writes } = engine(on, { gh: 'missing' })
    await start($)
    expect((await $.command.run({ command: 'md', args: 'open' } as any)).text).toMatch(/^nothing to open yet/)
    await $.tool.call({ tool: 'Edit', file_path: '/repo/README.md', old_string: 'Old paragraph.', new_string: 'New paragraph.' } as any)
    const r = await $.command.run({ command: 'md', args: 'open' } as any)
    expect(r.text).toMatch(/^opened README\.md in the browser/)
    const open = runs.find(x => x.argv[0] === 'open')
    expect(open?.argv[1]).toMatch(/^\/tmp\/md-preview\.a1B2c3D4\/open-\d+\.html$/)
    const page = writes[open?.argv[1] ?? ''] ?? ''
    expect(page).toContain('New paragraph.')
    expect(page).toContain('<style>') // self-contained
    expect(page).toContain('margin:0 auto')
    await $.command.run({ command: 'md', args: '' } as any)
    const pane = await mount($)
    await pane.press({ key: 'open' })
    expect(runs.filter(x => x.argv[0] === 'open')).toHaveLength(2)
    await pane.unmount()
  })

  test('/md open uses xdg-open off macOS, even when /usr/bin/open exists (#118)', async ($, on) => {
    const linux = engine(on, { gh: 'missing', os: 'Linux' }) // fs.exists says /usr/bin/open is there
    await start($)
    await $.tool.call({ tool: 'Edit', file_path: '/repo/README.md', old_string: 'Old paragraph.', new_string: 'New paragraph.' } as any)
    expect((await $.command.run({ command: 'md', args: 'open' } as any)).text).toMatch(/^opened README\.md/)
    expect(linux.runs.some(x => x.argv[0] === 'xdg-open')).toBe(true)
    expect(linux.runs.some(x => x.argv[0] === 'open')).toBe(false)
  })

  test('/md open says so when the page cannot be written (#118)', async ($, on) => {
    const { runs } = engine(on, { gh: 'missing', openWriteFails: true })
    await start($)
    await $.tool.call({ tool: 'Edit', file_path: '/repo/README.md', old_string: 'Old paragraph.', new_string: 'New paragraph.' } as any)
    expect((await $.command.run({ command: 'md', args: 'open' } as any)).text).toMatch(/^could not write the page to \/tmp\/md-preview\.a1B2c3D4\/open-\d+\.html$/)
    expect(runs.some(x => x.argv[0] === 'open' || x.argv[0] === 'xdg-open')).toBe(false)
  })

  test('review fixes: one Chrome at a time, no retry loop, the first text of the turn, big files', async ($, on) => {
    const { runs, clock, disk } = engine(on, { gh: 'missing' })
    await start($)
    await $.command.run({ command: 'md', args: 'README.md' } as any)
    const pane = await mount($)
    await $.command.run({ command: 'md', args: 'README.md' } as any) // asks again while the first waits
    await clock.advance(400)
    await clock.advance(400)
    expect(runs.filter(x => x.argv[0] === 'sh')).toHaveLength(1) // one draw for one state
    const sh = runs.find(x => x.argv[0] === 'sh')
    expect(sh?.argv[5]).toMatch(/^file:\/\/\/tmp\/md-preview\.a1B2c3D4\/page-\d\.html$/) // a URL, not a bare path
    // Two edits in one turn: b compares with the text before the first.
    await $.tool.call({ tool: 'Edit', file_path: '/repo/README.md', old_string: 'Old paragraph.', new_string: 'Step one.' } as any)
    await $.tool.call({ tool: 'Edit', file_path: '/repo/README.md', old_string: 'Step one.', new_string: 'Step two.' } as any)
    await clock.advance(400)
    await pane.press({ key: 'view' })
    await pane.press({ key: 'before' })
    expect(await pane.find({ type: 'Text', text: /Old paragraph\./ })).toBeDefined()
    expect(await pane.find({ type: 'Text', text: /Step two\./ })).toBeDefined()
    await pane.unmount()
    // Over GitHub's size limit: the built-in renderer, and gh is not asked.
    disk['/repo/big.md'] = `# Big\n\n${'word '.repeat(90_000)}\n`
    const ghBefore = runs.filter(x => x.argv[0] === 'gh').length
    await $.command.run({ command: 'md', args: 'big.md' } as any)
    const big = await mount($)
    await big.press({ key: 'view' })
    await clock.advance(400)
    expect(runs.filter(x => x.argv[0] === 'gh').length).toBe(ghBefore)
    await big.unmount()
  })

  test('a draw that throws is not retried on every redraw', async ($, on) => {
    const { runs, clock } = engine(on, { gh: 'missing', shFails: true })
    await start($)
    await $.command.run({ command: 'md', args: 'README.md' } as any)
    const pane = await mount($)
    for (let k = 0; k < 4; k++) await clock.advance(400)
    await pane.unmount()
    const again = await mount($)
    await clock.advance(400)
    expect(runs.filter(x => x.argv[0] === 'sh')).toHaveLength(1)
    expect(await again.find({ type: 'Text', text: /Could not draw the page/ })).toBeDefined()
    await again.press({ key: 'again' }) // r tries once more
    await clock.advance(400)
    expect(runs.filter(x => x.argv[0] === 'sh')).toHaveLength(2)
    await again.unmount()
  })

  test('entity-encoded schemes are decoded before the test, as the browser decodes them', () => {
    expect(toHtml(parse('[x](&#106;avascript:alert(1))'))).toContain('<a href="#">x</a>')
    expect(sanitize('<a href="&#x6A;avascript&colon;x">a</a> <a href="&#106avascript:x">b</a> <a href="java&Tab;script:x">c</a>')).not.toMatch(/href="[^#]/)
    expect(sanitize('<a href="https://x.dev/?a=1&amp;b=2">ok</a>')).toBe('<a href="https://x.dev/?a=1&amp;b=2">ok</a>')
  })

  test('handlers go after a / or a quote too, and a > inside quotes does not end the tag', () => {
    expect(sanitize('<svg/onload=alert(1)>')).toBe('<svg>')
    expect(sanitize('<img src="x"onerror=alert(1)>')).toBe('<img src="x">')
    expect(sanitize('<img title="a>b" onerror=alert(1)>')).toBe('<img title="a>b">')
    // a quote in an unquoted value is just a character: it does not hide the handler after it
    expect(sanitize("<img src=x alt=it's onerror=alert(1)> don't")).toBe(`<img src="x" alt="it's"> don't`)
    expect(sanitize('<img src=x title=a"b onerror=alert(1)>text <a href="y">')).toBe('<img src="x" title="a&quot;b">text <a href="y">')
    // href= inside another value is text, the real href is still checked
    expect(sanitize('<a title="x href=" href="javascript:alert(1)">a</a>')).toBe('<a title="x href=" href="#">a</a>')
    // nothing the browser reads as a comment or as text hides a tag from the scrub
    for (const evil of [
      '<!-- <a title=" --> <img src=x onerror=alert(1)> "> -->',
      '<?x <a title="?><img src=x onerror=alert(1)>">',
      '</1 <a title="><img src=x onerror=alert(1)>">',
      '<textarea><a title="</textarea><img src=x onerror=alert(1)>">',
      '<noscript><a title="</noscript><img src=x onerror=alert(1)>">',
      '<svg><![CDATA[<a title="]]><img src=x onerror=alert(1)>">]]>',
      '<scr<set>ipt>alert(1)</scr<set>ipt>',
      '<svg><anim<set>ate attributeName=href values=javascript:alert(1)>',
      '<ifr<set>ame srcdoc="<script>alert(1)</script>">',
      `</a x='<b title="'><img src=x onerror=alert(1)>">`,
      `</a x="<b title='"><img src=x onerror=alert(1)>'>`,
    ]) expect(sanitize(evil).replace(/="[^"]*"/g, '=""')).not.toMatch(/onerror|<script|<animate|<iframe|srcdoc/i) // values are always re-quoted: outside them is what runs
    expect(sanitize('<p>a</p><!-- a note --><p>b</p>')).toBe('<p>a</p><p>b</p>')
    expect(sanitize('<p>a</p >')).toBe('<p>a</p>')
    const nested = `${'<se'.repeat(20000)}t>${'t>'.repeat(20000)}`
    const at = Date.now()
    expect(sanitize(nested)).not.toMatch(/<se/) // nested removals stop early, as text
    expect(Date.now() - at).toBeLessThan(2000)
    // SVG animation can't set a link to javascript:
    expect(sanitize('<svg><a><animate attributeName=href values=javascript:alert(1) /><text>x</text></a></svg>')).not.toMatch(/javascript/)
    expect(sanitize('<p title="say onclick=hi">k</p>')).toBe('<p title="say onclick=hi">k</p>') // text in a value stays
  })

  test('the built-in renderer is safe and handles real READMEs', () => {
    const bad = toHtml(parse('a <b>x</b> <script>alert(1)</script> [x](javascript:alert(1)) <img src=x onerror="alert(1)">\n\n<iframe src="https://e.com"></iframe>'))
    expect(bad).not.toMatch(/<script|onerror|javascript:|<iframe/i)
    expect(bad).toContain('<b>x</b>')
    expect(sanitize('<a href="JaVaScRiPt:x" onclick=go()>y</a>')).toBe('<a href="#">y</a>')
    // A void tag in prose takes only itself, not the rest of the page (#116).
    const prose = toHtml(parse('Add <meta charset="utf-8"> to the head.\n\nNext paragraph.'))
    expect(prose).not.toMatch(/<meta/i)
    expect(prose).toContain('to the head.')
    expect(prose).toContain('Next paragraph.')
    expect(sanitize('a <link rel="x"> b <base href="/"> c')).toBe('a  b  c')
    expect(sanitize('x <script>alert(1) y')).toBe('x ') // an unclosed script still takes the rest
    // A void tag that never closes takes the rest, so the page's own markup can't close it (#116).
    expect(sanitize('<div>\n<meta http-equiv=refresh content="0;url=https://example.com"\nx')).toBe('<div>\n')
    expect(sanitize('a <base href="x')).toBe('a ')
    expect(sanitize('<link rel=x href=y\nstill same block')).toBe('')
    const p0 = page([{ html: '<p>x</p>', dir: '/r' }], { title: 't', width: 900 })
    const nonce = p0.match(/'nonce-([0-9a-f]+)'/)?.[1] ?? ''
    expect(nonce).toHaveLength(24)
    expect(p0).toContain(`<script nonce="${nonce}">`) // only the page's own script runs
    expect(p0).toContain("default-src 'none'")
    expect(toHtml(parse('[wiki](https://en.wikipedia.org/wiki/Foo_(bar))'))).toContain('<a href="https://en.wikipedia.org/wiki/Foo_(bar)">wiki</a>')
    expect(toHtml(parse('AT&amp;T &copy; 1 & 2'))).toContain('AT&amp;T &copy; 1 &amp; 2')
    expect(toHtml(parse('`\\d+\\.` and `a\\*b`'))).toContain('<code>\\d+\\.</code> and <code>a\\*b</code>')
    const refs = toHtml(parse('See [docs][1] and [Home][].\n\n[1]: https://x.dev/docs\n[home]: https://x.dev'))
    expect(refs).toContain('<a href="https://x.dev/docs">docs</a>')
    expect(refs).toContain('<a href="https://x.dev">Home</a>')
    expect(refs).not.toContain('[1]:')
    expect(toHtml(parse('para\n\n    indented code\n    more'))).toContain('<pre><code>indented code\nmore</code></pre>')
    expect(toHtml(parse('<kbd>Ctrl</kbd> is **bold**'))).toContain('<strong>bold</strong>')
    expect(toHtml(parse('<!-- a\n\nb -->\n\ntext'))).toContain('<p>text</p>')
    expect(toHtml(parse('<!-- a\n\nb -->\n\ntext'))).not.toContain('<p>b')
    // A changed item in a loose list marks the list, and the list stays one.
    const marked = toHtml(parse(withMarks('- a\n\n- b changed\n\n- c\n', [1])))
    expect(marked.match(/<ul>/g)).toHaveLength(1)
    expect(marked.startsWith('<div class="md-mark"></div>')).toBe(true)
  })

  test('relative paths change inside tags only', () => {
    const out = absolute(`<p><img src='a.png'> <img srcset="x.png 1x, https://c.dev/y.png 2x"></p><pre>&lt;a href="foo.html"&gt; href="bar.html"</pre>`, '/r/my #1 docs')
    expect(out).toContain('src="file:///r/my%20%231%20docs/a.png"')
    expect(out).toContain('srcset="file:///r/my%20%231%20docs/x.png 1x, https://c.dev/y.png 2x"')
    expect(out).toContain('href="bar.html"') // text, not an attribute
    expect(fileUrl('/tmp/a b#c.html')).toBe('file:///tmp/a%20b%23c.html')
  })

  test('the built-in renderer', () => {
    const html = toHtml(
      parse(
        [
          '# Hello *world*',
          '',
          'Some `code <b>` and **bold** and [a link](https://x.dev/a_b_c) and ![logo](img/logo.png).',
          '',
          '- one',
          '- [x] done',
          '  - nested',
          '',
          '1. first',
          '2. second',
          '',
          '> quoted **text**',
          '',
          '```ts',
          'const a = 1 < 2',
          '```',
          '',
          '| Name | Count |',
          '| :--- | ---: |',
          '| a \\| b | 2 |',
          '',
          '<p align="center"><img src="x.png"></p>',
          '',
          'Setext',
          '======',
          '',
          '---',
          '',
          'Visit https://example.com today.',
        ].join('\n'),
      ),
    )
    expect(html).toContain('<h1 id="hello-world">Hello <em>world</em></h1>')
    expect(html).toContain('<code>code &lt;b&gt;</code>')
    expect(html).toContain('<strong>bold</strong>')
    expect(html).toContain('<a href="https://x.dev/a_b_c">a link</a>') // underscores in URLs stay
    expect(html).toContain('<img src="img/logo.png" alt="logo">')
    expect(html).toContain('<li class="task-list-item"><input type="checkbox" class="task-list-item-checkbox" disabled checked> done')
    expect(html).toContain('<ul>\n<li>nested</li>\n</ul>')
    expect(html).toContain('<ol>\n<li>first</li>\n<li>second</li>\n</ol>')
    expect(html).toContain('<blockquote>\n<p>quoted <strong>text</strong></p>\n</blockquote>')
    expect(html).toContain('<pre><code class="language-ts">const a = 1 &lt; 2</code></pre>')
    expect(html).toContain('<th align="left">Name</th><th align="right">Count</th>')
    expect(html).toContain('<td align="left">a | b</td>')
    expect(html).toContain('<p align="center"><img src="x.png"></p>') // inline HTML passes through
    expect(html).toContain('<h1 id="setext">Setext</h1>')
    expect(html).toContain('<hr>')
    expect(html).toContain('<a href="https://example.com">https://example.com</a> today.')
    expect(inline('a <kbd>Ctrl</kbd> & b')).toBe('a <kbd>Ctrl</kbd> &amp; b')
    expect(inline('2 * 3 * 4')).toBe('2 * 3 * 4')
    expect(inline('snake_case_name')).toBe('snake_case_name')
  })

  test('headings, table rules and _emphasis_ stay linear on long lines, with the same output (#117)', () => {
    expect(toHtml(parse('## Title ##'))).toContain('<h2 id="title">Title</h2>')
    expect(toHtml(parse('# C# #'))).toContain('>C#</h1>') // a # inside the text stays
    expect(toHtml(parse('#   ###'))).toContain('>###</h1>')
    expect(toHtml(parse('| a | b |\n  |  ---  |  :-:  |  \n| 1 | 2 |'))).toContain('<table>')
    expect(inline('_one_ and _two_ and _private_name_')).toBe('<em>one</em> and <em>two</em> and <em>private_name</em>')
    expect(inline('a _b c_d e_ f')).toBe('a <em>b c_d e</em> f')
    // Each took seconds at this size before (the old patterns were quadratic): now milliseconds.
    const t0 = Date.now()
    parse(`# a${' '.repeat(20000)}b\n\n| x |\n${' '.repeat(20000)}x`)
    inline(' _a_b'.repeat(20000))
    expect(Date.now() - t0 < 500).toBe(true)
  })

  test('changed blocks, marks and the text lines', () => {
    const before = '# T\n\nPara one.\n\n```\ncode\n\nmore\n```\n\nPara two.\n'
    const after = '# T\n\nPara one, edited.\n\n```\ncode\n\nmore\n```\n\nPara two.\n'
    expect(chunks(after)).toHaveLength(4) // the fence keeps its blank line
    expect(changedChunks(before, after)).toEqual([1])
    expect(changedChunks(null, after)).toEqual([]) // a new file: nothing marked
    const marked = withMarks(after, [1])
    expect(marked).toContain(`${MARK}\n\nPara one, edited.`)
    expect(toHtml(parse(marked))).toContain('<div class="md-mark"></div>\n<p>Para one, edited.</p>')
    expect(markers(`<p dir="auto">${MARK}</p>`)).toBe('<div class="md-mark"></div>')
    const lines = toLines(parse(marked))
    const edited = lines.find(l => l.segs.some(s => s.text.includes('edited')))
    expect(edited?.mark).toBe(true)
    expect(lines.find(l => l.segs.some(s => s.text === 'Para two.'))?.mark).toBeUndefined()
    const one = page([{ html: '<p><img src="img/a.png"> <a href="#x">x</a> <a href="https://g.com">g</a> <img src="/abs.png"></p>', dir: '/a b' }], { title: 'R', width: 900 })
    expect(one).toContain('src="file:///a%20b/img/a.png"') // local images load from the file's folder
    expect(one).toContain('href="#x"')
    expect(one).toContain('href="https://g.com"')
    expect(one).toContain('src="file:///abs.png"')
    expect(one).toContain('body{width:900px}')
    const two = page([{ label: 'Before', html: '<p>a</p>', dir: '/r' }, { label: 'After', html: '<p>b</p>', dir: '/r' }], { title: 'R', width: 0 })
    expect(two).toContain('grid-template-columns:repeat(2,minmax(0,1fr))')
    expect(two).toContain('<div class="label">Before</div>')
    expect(two).toContain('margin:0 auto') // the browser's page: centered, any width
    expect(page([{ html: 'a', dir: '/' }, { html: 'b', dir: '/' }], { title: 'R', width: 500, stacked: true })).not.toContain('grid-template-columns')
  })

  test('helpers', () => {
    expect(githubRepo('origin\tgit@github.com:hamzafer/claude-code-mods.git (fetch)')).toBe('hamzafer/claude-code-mods')
    expect(githubRepo('origin\thttps://github.com/a/b (fetch)')).toBe('a/b')
    expect(githubRepo('origin\tgit@gitlab.com:a/b.git (fetch)')).toBeNull()
    expect(githubRepo('origin\thttps://evil.com/github.com/x/y (fetch)')).toBeNull()
    expect(githubRepo('mirror\tgit@gitlab.com:a/b.git (fetch)\norigin\tssh://git@github.com/c/d.git (fetch)')).toBe('c/d')
    expect(MD_FILE.test('README.md') && MD_FILE.test('x.MDX') && MD_FILE.test('a.markdown')).toBe(true)
    expect(MD_FILE.test('a.ts')).toBe(false)
  })
})
