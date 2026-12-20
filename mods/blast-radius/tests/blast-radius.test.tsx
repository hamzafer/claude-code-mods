import { describe, expect, mock, test } from 'claude-code/testing'

import { classify } from '../hooks/bash'
import { classifyPowerShell } from '../hooks/powershell'
import { resetBandOrder, resetHostTools, timeoutFrom } from '../hooks/register'

const PANE = { component: 'Pane', requestId: 'blast-radius', props: { title: 'Blast Radius', isFocused: true, bodyColumns: 100, placement: 'dock' } }

// Stands for the engine beneath the mod: tools run, a 9-file build folder, panes that open, a terminal that draws.
// Its clock is the test's: pass one from mock.clock to move it, or the engine makes its own.
function engine(on: any, ran: string[], { surfaces = ['terminal'], opened = [] as unknown[], clock = undefined as unknown, isPlaced = true, previews = [] as string[][], scripts = [] as string[] } = {}) {
  resetBandOrder()
  resetHostTools() // no OS=Windows_NT below: bash and sleep from PATH, wherever the tests run
  if (!clock) mock.clock(on)
  on('env.get', (_$: any, e: any) => ({ value: e.name === 'HOME' ? '/home/me' : undefined }))
  on('session.surfaces', () => ({ value: surfaces }))
  on('tool.call', (_$: any, e: any) => {
    ran.push(e.command)
    return { result: {}, text: 'ok' }
  })
  on('process.run', async (_$: any, e: any) => {
    const argv: string[] = e.argv
    if (argv[0] === 'bash') previews.push(argv.slice(4)) // the targets the preview looks at
    if (argv[0] === 'bash') scripts.push(argv[2]!)
    if (argv[0] === 'sleep') await new Promise(done => (globalThis as any).setTimeout(done, 5)) // a real wait, so the hold loop yields
    const stdout = argv[0] === 'bash'
      ? ['S 1126', ...Array.from({ length: 9 }, (_, i) => `F build/chunk-${i}.js`)].join('\n')
      : ''
    return { value: { exitCode: 0, stdout, stderr: '' } }
  })
  on('ui.open', (_$: any, e: any) => {
    opened.push(e)
    return { value: { isPlaced } }
  })
  on('ui.close', () => ({ value: undefined }))
}

// Mounts the pane until it shows text matching `text` (the hold loop runs on its own).
async function paneShowing($: any, text: RegExp) {
  for (let i = 0; i < 50; i++) {
    const ui = await $.ui.mount({ plugin: 'blast-radius', surface: 'terminal', ...PANE })
    if (await ui.find({ type: 'Text', text })) return ui
    await ui.unmount()
    await new Promise(done => (globalThis as any).setTimeout(done, 5))
  }
  throw new Error(`the pane never showed ${text}`)
}

async function heldPane($: any) {
  for (let i = 0; i < 50; i++) {
    const ui = await $.ui.mount({ plugin: 'blast-radius', surface: 'terminal', ...PANE })
    if (await ui.find({ type: 'Text', text: /held a command/ })) return ui
    await ui.unmount()
  }
  throw new Error('nothing was held')
}

describe('blast-radius', () => {
  test('classifies only the risky commands', () => {
    expect(classify('rm -rf build')?.risk).toBe('delete')
    expect(classify('cd web && rm -r dist')).toEqual({ risk: 'delete', cwd: 'web', targets: ['dist'] })
    expect(classify('git push --force origin main')?.risk).toBe('force-push')
    expect(classify('git push -f')?.risk).toBe('force-push')
    expect(classify('npx prisma migrate deploy')?.risk).toBe('migration')
    expect(classify('rm file.txt')).toBeNull()
    expect(classify('git push origin main')).toBeNull()
    expect(classify('ls -la && echo rm -rf')).toBeNull()
  })

  test('reads force pushes in combined short flags, and not --force-if-includes alone', () => {
    for (const read of [classify, classifyPowerShell]) {
      expect(read('git push -fu origin main')?.risk).toBe('force-push')
      expect(read('git push -uf origin main')?.risk).toBe('force-push')
      expect(read('git push --force-with-lease origin main')?.risk).toBe('force-push')
      expect(read('git push --force-with-lease --force-if-includes')?.risk).toBe('force-push')
      expect(read('git push origin +main')?.risk).toBe('force-push')
      expect(read('git push --force-if-includes origin main')).toBeNull()
      expect(read('git push -u origin main')).toBeNull()
      expect(read('git push -ofast origin main')).toBeNull() // -o takes a value: this f is in it, not a flag
    }
  })

  test('Cancel refuses the command with the reason', async ($, on) => {
    const ran: string[] = []
    engine(on, ran)
    const call = $.tool.call({ tool: 'Bash', command: 'rm -rf build' } as any)
    const ui = await heldPane($)
    expect(await ui.find({ type: 'Text', text: /delete 9 files \(1\.1 MB\)/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /build\/chunk-0\.js/ })).toBeDefined()
    await ui.press({ key: 'cancel' })
    const r: any = await call
    expect(r.deny).toMatch(/^blast-radius: the user pressed Cancel on this command\. It would have: delete 9 files/)
    expect(ran).toEqual([])
    await ui.unmount()
  })

  test('Proceed runs the command as written', async ($, on) => {
    const ran: string[] = []
    engine(on, ran)
    const call = $.tool.call({ tool: 'Bash', command: 'rm -rf build' } as any)
    const ui = await heldPane($)
    await ui.press({ key: 'proceed' })
    await call
    expect(ran).toEqual(['rm -rf build'])
    await ui.unmount()
  })

  test('lists files from the folder being deleted', async ($, on) => {
    on('tool.call', () => ({ result: {}, text: 'ok' }) as any)
    on('process.run', async (_$: any, e: any) => {
      if (e.argv[0] === 'sleep') await new Promise(done => (globalThis as any).setTimeout(done, 5))
      const stdout = e.argv[0] === 'bash' ? 'S 4\nF /tmp/deep/demo/build/chunk-1.js' : ''
      return { value: { exitCode: 0, stdout, stderr: '' } } as any
    })
    on('ui.open', () => ({ value: { isPlaced: true } }) as any)
    on('ui.close', () => ({ value: undefined }) as any)
    on('session.surfaces', () => ({ value: ['terminal'] }) as any)
    mock.clock(on)
    const call = $.tool.call({ tool: 'Bash', command: 'rm -rf /tmp/deep/demo/build' } as any)
    const ui = await heldPane($)
    expect(await ui.find({ type: 'Text', text: /^  build\/chunk-1\.js$/ })).toBeDefined()
    await ui.press({ key: 'cancel' })
    await call
    await ui.unmount()
  })

  test('a file named like a flag (-delete) is never read as one by the preview', async ($, on) => {
    const ran: string[] = []
    const scripts: string[] = []
    engine(on, ran, { scripts })
    const call = $.tool.call({ tool: 'Bash', command: 'rm -rf *' } as any)
    const ui = await heldPane($)
    expect(scripts).toHaveLength(1)
    expect(scripts[0]).toContain('case $p in -*) p=./$p ;; esac') // before du and find see it
    expect(scripts[0]).toContain('du -sk -- "$p"')
    expect(scripts[0]!.indexOf('p=./$p')).toBeLessThan(scripts[0]!.indexOf('find "$p"'))
    await ui.press({ key: 'cancel' })
    await call
    await ui.unmount()
  })

  test('a path with a shell variable says it cannot preview, never "nothing"', async ($, on) => {
    const ran: string[] = []
    const previews: string[][] = []
    engine(on, ran, { previews })
    const call = $.tool.call({ tool: 'Bash', command: 'rm -rf $S/build' } as any)
    const ui = await heldPane($)
    expect(await ui.find({ type: 'Text', text: /can't preview: a path uses a shell variable, check by hand/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /\$S\/build/ })).toBeDefined()
    expect(previews).toEqual([]) // nothing measured, so no false "nothing"
    await ui.press({ key: 'cancel' })
    const r: any = await call
    expect(r.deny).toMatch(/can't preview/)
    await ui.unmount()
  })

  test('~ and $HOME are expanded before the preview', async ($, on) => {
    const ran: string[] = []
    const previews: string[][] = []
    engine(on, ran, { previews })
    const call = $.tool.call({ tool: 'Bash', command: 'rm -rf ~/build $HOME/cache' } as any)
    const ui = await heldPane($)
    expect(previews[0]).toEqual(['/home/me/build', '/home/me/cache'])
    await ui.press({ key: 'cancel' })
    await call
    await ui.unmount()
  })

  test("a quoted '~' is not previewed as the home folder", async ($, on) => {
    const ran: string[] = []
    const previews: string[][] = []
    engine(on, ran, { previews })
    const call = $.tool.call({ tool: 'Bash', command: "rm -rf '~' \"$HOME/x\"" } as any)
    const ui = await heldPane($)
    expect(await ui.find({ type: 'Text', text: /can't preview: 2 paths use a shell variable/ })).toBeDefined()
    expect(previews).toEqual([])
    await ui.press({ key: 'cancel' })
    await call
    await ui.unmount()
  })

  test('a safe command is never held', async ($, on) => {
    const ran: string[] = []
    engine(on, ran)
    await $.tool.call({ tool: 'Bash', command: 'ls -la' } as any)
    expect(ran).toEqual(['ls -la'])
  })

  test('reads timeoutSeconds as whole seconds, 60 when unset or wrong', () => {
    expect(timeoutFrom(undefined)).toBe(60)
    expect(timeoutFrom(30)).toBe(30)
    expect(timeoutFrom('120')).toBe(120)
    expect(timeoutFrom(0)).toBe(0)
    expect(timeoutFrom(0.4)).toBe(1)
    expect(timeoutFrom(-5)).toBe(60)
    expect(timeoutFrom('soon')).toBe(60)
  })

  test('nobody pressing within 60 s cancels with the reason', async ($, on) => {
    const clock = mock.clock(on, { now: 1_000_000 })
    const ran: string[] = []
    engine(on, ran, { clock })
    const call = $.tool.call({ tool: 'Bash', command: 'rm -rf build' } as any)
    const ui = await paneShowing($, /auto-cancels in 60 s/)
    await ui.unmount()
    await clock.advance(18_000)
    const later = await paneShowing($, /auto-cancels in 42 s/)
    await later.unmount()
    await clock.advance(42_000)
    const r: any = await call
    expect(r.deny).toMatch(/nobody answered within 60 s, so it was cancelled\. It would have: delete 9 files \(1\.1 MB\)\. Don't retry it on your own: ask the user to run it/)
    expect(ran).toEqual([])
  })

  test('a shorter timeoutSeconds cancels sooner', { options: { timeoutSeconds: 30 } }, async ($, on) => {
    const clock = mock.clock(on)
    const ran: string[] = []
    engine(on, ran, { clock })
    const call = $.tool.call({ tool: 'Bash', command: 'git push --force' } as any)
    const ui = await paneShowing($, /auto-cancels in 30 s/)
    await ui.unmount()
    await clock.advance(30_000)
    const r: any = await call
    expect(r.deny).toMatch(/nobody answered within 30 s/)
    expect(ran).toEqual([])
  })

  for (const key of ['cancel', 'proceed'] as const) {
    test(`pressing ${key} before the timeout still decides`, async ($, on) => {
      const clock = mock.clock(on)
      const ran: string[] = []
      engine(on, ran, { clock })
      const call = $.tool.call({ tool: 'Bash', command: 'rm -rf build' } as any)
      const first = await paneShowing($, /auto-cancels in 60 s/)
      await first.unmount()
      await clock.advance(50_000)
      const ui = await paneShowing($, /auto-cancels in 10 s/)
      await ui.press({ key })
      const r: any = await call
      if (key === 'cancel') {
        expect(r.deny).toMatch(/the user pressed Cancel/)
        expect(ran).toEqual([])
      } else {
        expect(ran).toEqual(['rm -rf build'])
      }
      await ui.unmount()
    })
  }

  test('timeoutSeconds 0 waits for a press, with no countdown', { options: { timeoutSeconds: 0 } }, async ($, on) => {
    const clock = mock.clock(on)
    const ran: string[] = []
    engine(on, ran, { clock })
    let isSettled = false
    const call = $.tool.call({ tool: 'Bash', command: 'rm -rf build' } as any).then((r: any) => {
      isSettled = true
      return r
    })
    const ui = await heldPane($)
    expect(await ui.find({ type: 'Text', text: /auto-cancels/ })).toBeUndefined()
    await ui.unmount()
    await clock.advance(10 * 60_000)
    await new Promise(done => (globalThis as any).setTimeout(done, 50))
    expect(isSettled).toBe(false)
    const again = await heldPane($)
    await again.press({ key: 'proceed' })
    await call
    expect(ran).toEqual(['rm -rf build'])
    await again.unmount()
  })

  test('a session with no screen cancels at once', async ($, on) => {
    const ran: string[] = []
    const opened: unknown[] = []
    engine(on, ran, { surfaces: [], opened })
    const r: any = await $.tool.call({ tool: 'Bash', command: 'rm -rf build' } as any)
    expect(r.deny).toMatch(/no screen, so nobody can answer\. It would have: delete 9 files/)
    expect(ran).toEqual([])
    expect(opened).toEqual([])
  })

  test('the countdown shows in the band when the pane cannot open', async ($, on) => {
    const clock = mock.clock(on)
    const ran: string[] = []
    engine(on, ran, { clock, isPlaced: false })
    const call = $.tool.call({ tool: 'Bash', command: 'rm -rf build' } as any)
    await clock.advance(52_000)
    let band: any
    for (let i = 0; i < 50 && !band; i++) {
      const ui = await $.ui.mount({ plugin: 'blast-radius', surface: 'terminal', component: 'AbovePrompt', props: { bodyColumns: 100 } } as any)
      if (await ui.find({ type: 'Text', text: /auto-cancels in 8 s/ })) band = ui
      else {
        await ui.unmount()
        await new Promise(done => (globalThis as any).setTimeout(done, 5))
      }
    }
    expect(band).toBeDefined()
    // the held command takes the whole band, keyed so the band order can place it
    const root: any = await band.drawn()
    expect(root.props.key).toBe('bands')
    expect(root.children.map((c: any) => c.props.key)).toEqual(['band:blast-radius'])
    await clock.advance(8_000)
    const r: any = await call
    expect(r.deny).toMatch(/nobody answered within 60 s/)
    expect(ran).toEqual([])
    await band.unmount()
  })

  test('a second held command gets its own full wait', async ($, on) => {
    const clock = mock.clock(on)
    const ran: string[] = []
    engine(on, ran, { clock })
    const first = $.tool.call({ tool: 'Bash', command: 'rm -rf build', tool_use_id: 'one' } as any)
    const second = $.tool.call({ tool: 'Bash', command: 'git push --force', tool_use_id: 'two' } as any)
    const ui = await paneShowing($, /rm -rf build/)
    await ui.unmount()
    await clock.advance(60_000)
    expect(((await first) as any).deny).toMatch(/nobody answered within 60 s/)
    const next = await paneShowing($, /auto-cancels in 60 s/)
    expect(await next.find({ type: 'Text', text: /git push --force/ })).toBeDefined()
    await next.press({ key: 'proceed' })
    await second
    expect(ran).toEqual(['git push --force'])
    await next.unmount()
  })

  test('a path with spaces stays one path in the preview', async ($, on) => {
    const ran: string[] = []
    const previews: string[][] = []
    const scripts: string[] = []
    engine(on, ran, { previews, scripts })
    const call = $.tool.call({ tool: 'Bash', command: 'rm -rf "my build"' } as any)
    const ui = await heldPane($)
    expect(previews).toEqual([['my build']])
    expect(scripts[0]).toMatch(/^IFS=\$'\\n'; /) // unquoted $p splits on newlines only, so `my build` stays one word
    await ui.press({ key: 'cancel' })
    await call
    await ui.unmount()
  })

  test('a relative path that matches nothing says where it looked', async ($, on) => {
    resetBandOrder()
    resetHostTools()
    mock.clock(on)
    on('env.get', () => ({ value: undefined }) as any)
    on('session.surfaces', () => ({ value: [] }) as any)
    on('tool.call', () => ({ result: {}, text: 'ok' }) as any)
    on('process.run', () => ({ value: { exitCode: 0, stdout: '', stderr: '' } }) as any)
    const r: any = await $.tool.call({ tool: 'Bash', command: 'rm -r missing' } as any)
    expect(r.deny).toMatch(/delete nothing that exists right now \(relative paths checked from the session folder\)/)
  })
})

// Off Windows the engine reads a Windows path against the folder the tests run in (<cwd>/C:\...),
// so the fs.exists mocks below match on the end of the path.
describe('blast-radius on Windows and in PowerShell', () => {
  test('classifies PowerShell deletes, force pushes and migrations', () => {
    const del = classifyPowerShell('Remove-Item -Recurse -Force C:\\tmp\\build')
    expect(del?.risk).toBe('delete')
    expect(del?.targets).toEqual(['C:/tmp/build'])
    expect(classifyPowerShell('rm -r dist')?.targets).toEqual(['dist'])
    expect(classifyPowerShell('ri -rec -Path a,b -Exclude keep.txt')?.targets).toEqual(['a', 'b'])
    expect(classifyPowerShell('Remove-Item -Recurse out -ErrorAction SilentlyContinue')?.targets).toEqual(['out'])
    const quoted = classifyPowerShell('Remove-Item -LiteralPath:"C:\\x y" -Recurse')
    expect(quoted?.targets).toEqual(['C:/x y'])
    expect(quoted?.hasQuotes).toBe(true) // a quoted '$HOME' is literal in PowerShell: reported, not expanded
    const cd = classifyPowerShell('Set-Location D:\\work; Remove-Item -Recurse out')
    expect(cd?.cwd).toBe('D:/work')
    expect(cd?.targets).toEqual(['out'])
    expect(classifyPowerShell('Get-ChildItem *.tmp | Remove-Item -Recurse')?.fromPipe).toBe(true)
    expect(classifyPowerShell('git push --force origin main')?.risk).toBe('force-push')
    expect(classifyPowerShell('npx prisma migrate deploy')?.risk).toBe('migration')
    expect(classifyPowerShell('Remove-Item file.txt')).toBeNull()
    expect(classifyPowerShell('Get-ChildItem -Recurse')).toBeNull()
    expect(classifyPowerShell('git push origin main')).toBeNull()
  })

  test('a Bash rm -r previews with Git Bash and waits with its sleep.exe, ~ from USERPROFILE', async ($, on) => {
    const ran: string[] = []
    const argv0: string[] = []
    const previews: string[][] = []
    resetBandOrder()
    resetHostTools()
    mock.clock(on)
    on('env.get', (_$: any, e: any) => ({ value: ({ OS: 'Windows_NT', ProgramFiles: 'C:\\Program Files', USERPROFILE: 'C:\\Users\\me' } as any)[e.name] }) as any)
    on('fs.exists', (_$: any, e: any) => ({ value: ['C:\\Program Files\\Git\\bin\\bash.exe', 'C:\\Program Files\\Git\\usr\\bin\\sleep.exe'].some(p => e.path.endsWith(p)) }) as any)
    on('session.surfaces', () => ({ value: ['desktop'] }) as any)
    on('tool.call', (_$: any, e: any) => {
      ran.push(e.command)
      return { result: {}, text: 'ok' } as any
    })
    on('process.run', async (_$: any, e: any) => {
      const argv: string[] = e.argv
      argv0.push(argv[0]!)
      if (argv[0]!.endsWith('sleep.exe')) await new Promise(done => (globalThis as any).setTimeout(done, 5))
      if (argv[0]!.endsWith('bash.exe')) previews.push(argv.slice(4))
      return { value: { exitCode: 0, stdout: argv[0]!.endsWith('bash.exe') ? 'S 4\nF C:/Users/me/tmp/x.txt' : '', stderr: '' } } as any
    })
    on('ui.open', () => ({ value: { isPlaced: true } }) as any)
    on('ui.close', () => ({ value: undefined }) as any)
    const call = $.tool.call({ tool: 'Bash', command: 'rm -rf ~/tmp' } as any)
    const ui = await heldPane($)
    expect(await ui.find({ type: 'Text', text: /delete 1 file \(4 KB\)/ })).toBeDefined()
    expect(previews).toEqual([['C:/Users/me/tmp']])
    expect(argv0).toContain('C:\\Program Files\\Git\\bin\\bash.exe')
    expect(argv0).toContain('C:\\Program Files\\Git\\usr\\bin\\sleep.exe')
    expect(argv0).not.toContain('bash') // never PATH's bash, which may be WSL's
    expect(argv0).not.toContain('sleep')
    await ui.press({ key: 'proceed' })
    await call
    expect(ran).toEqual(['rm -rf ~/tmp'])
    await ui.unmount()
  })

  test('a PowerShell Remove-Item -Recurse is held and previewed with the Git Bash Claude Code is set to', async ($, on) => {
    const ran: string[] = []
    const argv0: string[] = []
    const previews: string[][] = []
    resetBandOrder()
    resetHostTools()
    mock.clock(on)
    on('env.get', (_$: any, e: any) => ({ value: ({ OS: 'Windows_NT', CLAUDE_CODE_GIT_BASH_PATH: 'D:\\tools\\Git\\bin\\bash.exe' } as any)[e.name] }) as any)
    on('fs.exists', (_$: any, e: any) => ({ value: ['D:\\tools\\Git\\bin\\bash.exe', 'D:\\tools\\Git\\usr\\bin\\sleep.exe'].some(p => e.path.endsWith(p)) }) as any)
    on('session.surfaces', () => ({ value: ['desktop'] }) as any)
    on('tool.call', (_$: any, e: any) => {
      ran.push(e.command)
      return { result: {}, text: 'ok' } as any
    })
    on('process.run', async (_$: any, e: any) => {
      const argv: string[] = e.argv
      argv0.push(argv[0]!)
      if (argv[0]!.endsWith('sleep.exe')) await new Promise(done => (globalThis as any).setTimeout(done, 5))
      if (argv[0]!.endsWith('bash.exe')) previews.push(argv.slice(4))
      const stdout = argv[0]!.endsWith('bash.exe') ? 'S 8\nF C:/tmp/build/a.js\nF C:/tmp/build/b.js' : ''
      return { value: { exitCode: 0, stdout, stderr: '' } } as any
    })
    on('ui.open', () => ({ value: { isPlaced: true } }) as any)
    on('ui.close', () => ({ value: undefined }) as any)
    await $.tool.call({ tool: 'PowerShell', command: 'Get-ChildItem -Recurse' } as any) // not risky: runs untouched
    const call = $.tool.call({ tool: 'PowerShell', command: 'Remove-Item -Recurse -Force C:\\tmp\\build' } as any)
    const ui = await heldPane($)
    expect(await ui.find({ type: 'Text', text: /delete 2 files \(8 KB\)/ })).toBeDefined()
    expect(previews).toEqual([['C:/tmp/build']])
    expect(argv0).toContain('D:\\tools\\Git\\bin\\bash.exe')
    expect(argv0).toContain('D:\\tools\\Git\\usr\\bin\\sleep.exe')
    await ui.press({ key: 'cancel' })
    const r: any = await call
    expect(r.deny).toMatch(/pressed Cancel/)
    expect(ran).toEqual(['Get-ChildItem -Recurse'])
    await ui.unmount()
  })

  test('without Git Bash, or with paths from a pipeline, it says it cannot preview, never "nothing"', async ($, on) => {
    resetBandOrder()
    resetHostTools()
    mock.clock(on)
    on('env.get', (_$: any, e: any) => ({ value: e.name === 'OS' ? 'Windows_NT' : undefined }) as any)
    on('fs.exists', () => ({ value: false }) as any)
    on('session.surfaces', () => ({ value: [] }) as any)
    on('tool.call', () => ({ result: {}, text: 'ok' }) as any)
    on('process.run', () => ({ value: { exitCode: 0, stdout: '', stderr: '' } }) as any)
    const noGit: any = await $.tool.call({ tool: 'PowerShell', command: 'Remove-Item -Recurse build' } as any)
    expect(noGit.deny).toMatch(/can't preview: Git Bash not found/)
    const piped: any = await $.tool.call({ tool: 'PowerShell', command: 'Get-ChildItem *.tmp | Remove-Item -Recurse' } as any)
    expect(piped.deny).toMatch(/can't preview: the paths come from a pipeline/)
  })

  test('on Windows git runs by its full path, never by a bare name the working folder could answer', async ($, on) => {
    const argv0: string[] = []
    resetBandOrder()
    resetHostTools()
    mock.clock(on)
    on('env.get', (_$: any, e: any) => ({ value: ({ OS: 'Windows_NT', ProgramFiles: 'C:\\Program Files' } as any)[e.name] }) as any)
    on('fs.exists', (_$: any, e: any) => ({ value: e.path.endsWith('C:\\Program Files\\Git\\cmd\\git.exe') }) as any)
    on('session.surfaces', () => ({ value: [] }) as any)
    on('tool.call', () => ({ result: {}, text: 'ok' }) as any)
    on('process.run', (_$: any, e: any) => {
      argv0.push(e.argv[0])
      return { value: { exitCode: 0, stdout: 'abc123 a commit', stderr: '' } } as any
    })
    const r: any = await $.tool.call({ tool: 'PowerShell', command: 'cd C:\\evil; git push -f' } as any)
    expect(r.deny).toMatch(/1 remote commit lost/)
    expect(argv0.length).toBeGreaterThan(0)
    expect(argv0.every(a => a.endsWith('C:\\Program Files\\Git\\cmd\\git.exe'))).toBe(true)
  })

  test('on Windows without Git, a force push says it cannot preview and runs no git', async ($, on) => {
    const argv0: string[] = []
    resetBandOrder()
    resetHostTools()
    mock.clock(on)
    on('env.get', (_$: any, e: any) => ({ value: e.name === 'OS' ? 'Windows_NT' : undefined }) as any)
    on('fs.exists', () => ({ value: false }) as any)
    on('session.surfaces', () => ({ value: [] }) as any)
    on('tool.call', () => ({ result: {}, text: 'ok' }) as any)
    on('process.run', (_$: any, e: any) => {
      argv0.push(e.argv[0])
      return { value: { exitCode: 0, stdout: '', stderr: '' } } as any
    })
    const push: any = await $.tool.call({ tool: 'PowerShell', command: 'git push --force' } as any)
    expect(push.deny).toMatch(/can't preview: Git not found/)
    const migrate: any = await $.tool.call({ tool: 'Bash', command: 'npx prisma migrate deploy' } as any)
    expect(migrate.deny).toMatch(/change the database schema/)
    expect(argv0).toEqual([])
  })

  test('reads PowerShell call operators, groups, assignments, line breaks and any case', () => {
    const targets = (command: string) => classifyPowerShell(command)?.targets
    expect(targets('& Remove-Item -Recurse x')).toEqual(['x'])
    expect(targets('. ri -r x')).toEqual(['x'])
    expect(targets("& 'Remove-Item' -Recurse x")).toEqual(['x'])
    expect(targets('Microsoft.PowerShell.Management\\Remove-Item -Recurse x')).toEqual(['x'])
    expect(targets('REMOVE-ITEM -RECURSE x')).toEqual(['x'])
    expect(targets('foreach ($d in $dirs) { Remove-Item -Recurse $d }')).toEqual(['$d'])
    expect(targets('if (Test-Path x) { Remove-Item -Recurse x }')).toEqual(['x'])
    expect(targets('Get-ChildItem | ForEach-Object { Remove-Item -Recurse $_.FullName }')).toEqual(['$_.FullName'])
    expect(targets('(Remove-Item -Recurse x)')).toEqual(['x'])
    expect(targets('$null = Remove-Item -Recurse x')).toEqual(['x'])
    expect(targets('Remove-Item `\n  -Recurse `\n  x')).toEqual(['x'])
    expect(targets('Remove-Item -Recurse:1 x')).toEqual(['x'])
    expect(targets('Remove-Item -r:1 x')).toEqual(['x'])
    expect(targets('Remove-Item -Recurse: $true x')).toEqual(['x'])
    expect(classifyPowerShell('Remove-Item -Recurse:$false x')).toBeNull()
    expect(classifyPowerShell('Git push -f')?.risk).toBe('force-push')
    expect(classifyPowerShell('GIT.exe push --force')?.risk).toBe('force-push')
    expect(classifyPowerShell('& "C:\\Program Files\\Git\\cmd\\git.exe" push -f')?.risk).toBe('force-push')
  })

  test('reads escaped and doubled quotes inside PowerShell strings', () => {
    const targets = (command: string) => classifyPowerShell(command)?.targets
    expect(targets('Write-Host "say `"hi`""; Remove-Item foo -Recurse')).toEqual(['foo'])
    expect(targets('Write-Host "say `"hi"; Remove-Item foo -Recurse')).toEqual(['foo'])
    expect(targets('Write-Host "say ""hi"""; Remove-Item foo -Recurse')).toEqual(['foo'])
    expect(targets("Write-Host 'it''s'; Remove-Item foo -Recurse")).toEqual(['foo'])
    expect(targets('Remove-Item -Recurse "a `"b`" c"')).toEqual(['a "b" c'])
    expect(targets("Remove-Item -Recurse 'a `b'")).toEqual(['a `b']) // no escapes in single quotes
    expect(classifyPowerShell('Write-Host "rm -r foo; Remove-Item -Recurse x"')).toBeNull()
  })

  test('skips PowerShell comments, and a quote in one opens no string', () => {
    const targets = (command: string) => classifyPowerShell(command)?.targets
    expect(targets("Write-Host hi # don't\nRemove-Item -Recurse x")).toEqual(['x'])
    expect(targets("<# it's #> Remove-Item -Recurse x")).toEqual(['x'])
    expect(targets("<# it's\n#>\nRemove-Item -Recurse x")).toEqual(['x'])
    expect(classifyPowerShell('Remove-Item x # -Recurse')).toBeNull() // runs without -Recurse
    expect(classifyPowerShell('# Remove-Item -Recurse x')).toBeNull()
    expect(targets('Remove-Item -Recurse a#b')).toEqual(['a#b']) // # inside a word is not a comment
  })

  test('reads a PowerShell here-string as one string, up to the line that closes it', () => {
    const targets = (command: string) => classifyPowerShell(command)?.targets
    expect(targets('$x = @"\nhe said "hi\n"@\nRemove-Item -Recurse x')).toEqual(['x'])
    expect(targets("$x = @'\nit's\n'@\nRemove-Item -Recurse x")).toEqual(['x'])
    expect(classifyPowerShell("$x = @'\nRemove-Item -Recurse x\n'@")).toBeNull()
  })

  test('reads a PowerShell here-string glued to the text before it', () => {
    const targets = (command: string) => classifyPowerShell(command)?.targets
    expect(targets('$x=@"\nhe said "hi\n"@\nRemove-Item -Recurse x')).toEqual(['x'])
    expect(targets("$x=@'\nit's\n'@\nRemove-Item -Recurse x")).toEqual(['x'])
    expect(targets("$x+=@'\nit's\n'@\nRemove-Item -Recurse x")).toEqual(['x'])
    expect(targets("Write-Host a,@'\nit's\n'@\nRemove-Item -Recurse x")).toEqual(['x'])
    expect(targets("Write-Host (@'\nit's\n'@)\nRemove-Item -Recurse x")).toEqual(['x'])
    expect(targets('[string]@"\nhe said "hi\n"@\nRemove-Item -Recurse x')).toEqual(['x'])
    expect(targets("$x=[string]@'\nit's\n'@\nRemove-Item -Recurse x")).toEqual(['x'])
    expect(targets("Write-Host -Object:@'\nit's\n'@\nRemove-Item -Recurse x")).toEqual(['x'])
    expect(classifyPowerShell("Write-Host -Object:@'\nRemove-Item -Recurse x\n'@")).toBeNull()
    expect(classifyPowerShell('$x=@"\nRemove-Item -Recurse x\n"@')).toBeNull()
    expect(classifyPowerShell("$x=@'\nRemove-Item -Recurse x\n'@")).toBeNull()
  })

  test('reads typographic quotes as the plain quotes PowerShell takes them for', () => {
    const targets = (command: string) => classifyPowerShell(command)?.targets
    expect(targets("Write-Host 'x’; Remove-Item -Recurse x")).toEqual(['x'])
    expect(targets('Write-Host “a”; Remove-Item -Recurse x')).toEqual(['x'])
    expect(targets('Remove-Item -Recurse ‘a b’')).toEqual(['a b'])
  })

  test('reads $( ) in a PowerShell string as commands, its quotes leaving the string open', () => {
    const targets = (command: string) => classifyPowerShell(command)?.targets
    expect(targets(`Write-Host "$('"')"; Remove-Item -Recurse x`)).toEqual(['x'])
    expect(targets('Write-Host "$(")")"; Remove-Item -Recurse x')).toEqual(['x'])
    expect(targets('Write-Host "$(Remove-Item foo -Recurse)"')).toEqual(['foo'])
  })

  test('holds a delete fed by a recursive Get-ChildItem, and says the paths come from a pipeline', () => {
    for (const command of ['Get-ChildItem -Recurse foo | Remove-Item -Force', 'ls -r foo | rm', 'gci -r | ri', 'gci -Rec | Where-Object { $_.x } | del', 'dir -Depth 2 | Remove-Item']) {
      expect(classifyPowerShell(command)).toEqual({ risk: 'delete', targets: [], fromPipe: true })
    }
    expect(classifyPowerShell('gci -r | Measure-Object')).toBeNull()
    expect(classifyPowerShell('gci foo | Remove-Item')).toBeNull()
    expect(classifyPowerShell('gci -Recurse:$false foo | Remove-Item')).toBeNull()
    expect(classifyPowerShell('gci -r foo; Remove-Item bar')).toBeNull() // another statement, not fed by it
  })

  test('splits PowerShell paths on unquoted commas only, and drops redirections', () => {
    const targets = (command: string) => classifyPowerShell(command)?.targets
    expect(targets('Remove-Item -LiteralPath "a,b" -Recurse')).toEqual(['a,b'])
    expect(targets("Remove-Item -Recurse a, 'b,c' ,d")).toEqual(['a', 'b,c', 'd'])
    expect(targets('Remove-Item -Path:a,"b c" -Recurse')).toEqual(['a', 'b c'])
    expect(targets('Remove-Item -Recurse x 2>$null')).toEqual(['x'])
    expect(targets('Remove-Item -Recurse x *>&1')).toEqual(['x'])
    expect(targets('Remove-Item -Recurse x > log')).toEqual(['x'])
    expect(targets('Remove-Item -Recurse x >>log.txt 2>&1')).toEqual(['x'])
    expect(targets('Remove-Item -Recurse -Filter *.log')).toEqual([])
  })

  test('a PowerShell delete that names no path says it cannot preview, never "nothing"', async ($, on) => {
    const ran: string[] = []
    engine(on, ran, { surfaces: [] })
    const r: any = await $.tool.call({ tool: 'PowerShell', command: 'Remove-Item -Recurse -Filter *.log 2>$null' } as any)
    expect(r.deny).toMatch(/can't preview: the command names no path/)
    expect(r.deny).not.toMatch(/delete nothing/)
    expect(ran).toEqual([])
  })

  test('a hold that fails cancels the command instead of letting it run', async ($, on) => {
    const ran: string[] = []
    resetBandOrder()
    resetHostTools()
    mock.clock(on)
    on('env.get', () => ({ value: undefined }) as any)
    on('session.surfaces', () => ({ value: ['terminal'] }) as any)
    on('tool.call', (_$: any, e: any) => {
      ran.push(e.command)
      return { result: {}, text: 'ok' } as any
    })
    on('process.run', () => ({ value: { exitCode: 0, stdout: '', stderr: '' } }) as any)
    on('ui.open', () => {
      throw new Error('no pane today')
    })
    const r: any = await $.tool.call({ tool: 'PowerShell', command: 'Remove-Item -Recurse build' } as any)
    expect(r.deny).toMatch(/could not hold this command/)
    expect(ran).toEqual([])
  })

  test(
    'without Git on Windows, PowerShell waits, so a hold outlasts the hook time limit',
    { timeoutMs: 30_000 },
    async ($, on) => {
      const ran: string[] = []
      const argv0: string[] = []
      resetBandOrder()
      resetHostTools()
      mock.clock(on)
      on('env.get', (_$: any, e: any) => ({ value: ({ OS: 'Windows_NT', SystemRoot: 'C:\\Windows' } as any)[e.name] }) as any)
      on('fs.exists', (_$: any, e: any) => ({ value: e.path.endsWith('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe') }) as any)
      on('session.surfaces', () => ({ value: ['desktop'] }) as any)
      on('tool.call', (_$: any, e: any) => {
        ran.push(e.command)
        return { result: {}, text: 'ok' } as any
      })
      on('process.run', async (_$: any, e: any) => {
        argv0.push(e.argv[0])
        await new Promise(done => (globalThis as any).setTimeout(done, 5))
        return { value: { exitCode: 0, stdout: '', stderr: '' } } as any
      })
      on('ui.open', () => ({ value: { isPlaced: true } }) as any)
      on('ui.close', () => ({ value: undefined }) as any)
      const call = $.tool.call({ tool: 'PowerShell', command: 'Remove-Item -Recurse build' } as any)
      const ui = await heldPane($)
      // Past the hook's 10 s of its own time: a $.clock wait would have spent it and let the command run unheld.
      await new Promise(done => (globalThis as any).setTimeout(done, 11_000))
      expect(ran).toEqual([])
      expect(argv0).toContain('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
      expect(argv0).not.toContain('bash')
      expect(argv0).not.toContain('sleep')
      await ui.unmount()
      const again = await heldPane($)
      expect(await again.find({ type: 'Text', text: /can't preview: Git Bash not found/ })).toBeDefined()
      await again.press({ key: 'proceed' })
      const r: any = await call
      expect(r.deny).toBeUndefined()
      expect(ran).toEqual(['Remove-Item -Recurse build'])
      await again.unmount()
    },
  )
})
