import { describe, expect, mock, test } from 'claude-code/testing'

import { plain, widthOf } from '../hooks/canvas'
import type { Role, Row } from '../hooks/canvas'
import { resetBandOrder, resetHostTools } from '../hooks/register'
import { THEMES, fuseRow, moodFor, picture, themeFrom } from '../hooks/themes'
import type { Theme } from '../hooks/themes'
import { layoutFor } from '../hooks/window'

const at = (secondsLeft: number | null, total = 60) => ({ secondsLeft, total })
const text = (rows: Row[]) => rows.map(plain).join('\n')
const cells = (rows: Row[], role: Role) => rows.flat().filter(s => s.role === role).reduce((n, s) => n + s.text.length, 0)

describe('countdown themes', () => {
  test('reads the theme option, plain when unset or unknown', () => {
    for (const theme of THEMES) expect(themeFrom(theme)).toBe(theme)
    for (const value of [undefined, '', 'Bomb', 'laser', 1]) expect(themeFrom(value)).toBe('plain')
  })

  test('gets worried at 20 s and panics at 5 s; waiting forever stays calm', () => {
    expect([null, 21, 20, 6, 5, 0].map(s => moodFor(at(s)))).toEqual(['calm', 'calm', 'worried', 'worried', 'panic', 'panic'])
  })

  test('every picture is ASCII and keeps its size for the whole countdown', () => {
    for (const theme of THEMES) {
      for (const size of ['full', 'small'] as const) {
        const first = picture(theme, size, at(60))
        for (const s of [null, ...Array.from({ length: 61 }, (_, i) => i)]) {
          const rows = picture(theme, size, at(s))
          expect(rows).toHaveLength(first.length)
          for (const row of rows) {
            expect(plain(row)).toMatch(/^[\x20-\x7e]+$/)
            expect(plain(row)).toHaveLength(widthOf(first))
          }
        }
      }
    }
  })

  test('plain and minimal have no picture, digital has no small one', () => {
    for (const theme of ['plain', 'minimal'] as const) expect(picture(theme, 'full', at(30))).toEqual([])
    for (const theme of ['plain', 'minimal', 'digital'] as const) expect(picture(theme, 'small', at(30))).toEqual([])
  })

  test('the bomb and dynamite fuses burn down, then the picture shakes', () => {
    for (const theme of ['bomb', 'dynamite'] as const) {
      const fuse = (s: number | null) => cells(picture(theme, 'full', at(s)), 'fuse')
      expect(fuse(60)).toBeGreaterThan(fuse(30))
      expect(fuse(30)).toBeGreaterThan(fuse(6))
      expect(fuse(null)).toBe(fuse(60))
      const lastRow = (s: number) => plain(picture(theme, 'full', at(s)).at(-1)!)
      expect(lastRow(3).search(/\S/)).toBe(lastRow(4).search(/\S/) + 1)
      expect(lastRow(31).search(/\S/)).toBe(lastRow(30).search(/\S/))
    }
  })

  test('digital shows the seconds, 99 at most, -- when waiting forever', () => {
    expect(text(picture('digital', 'full', at(45)))).toBe(
      [
        '.----------------. ',
        '| ##  ##  ###### | ',
        '| ##  ##  ##     | ',
        '| ######  ###### | ',
        '|     ##      ## | ',
        '|     ##  ###### | ',
        "'----------------' ",
      ].join('\n'),
    )
    expect(text(picture('digital', 'full', at(251, 300)))).toBe(text(picture('digital', 'full', at(99, 300))))
    expect(cells(picture('digital', 'full', at(null)), 'digit')).toBe(12)
  })

  test('the hourglass moves its sand and never loses a grain', () => {
    for (let s = 0; s <= 60; s++) {
      const falling = s > 0 && s < 60 ? 1 : 0
      expect(cells(picture('hourglass', 'full', at(s)), 'sand')).toBe(9 + falling)
    }
    expect(cells(picture('hourglass', 'full', at(60)).slice(5), 'sand')).toBe(0)
    expect(cells(picture('hourglass', 'full', at(0)).slice(0, 4), 'sand')).toBe(0)
  })

  test('the fuse row burns left to ash at a fixed width, and never burns when waiting forever', () => {
    expect(plain(fuseRow(at(60), 20))).toBe('@' + '~'.repeat(20) + '*')
    expect(plain(fuseRow(at(30), 20))).toBe('@' + '~'.repeat(10) + '*' + '.'.repeat(10))
    expect(plain(fuseRow(at(0), 20))).toBe('@x' + '.'.repeat(20))
    expect(plain(fuseRow(at(null), 20))).toBe('@' + '~'.repeat(20) + ' ')
  })

  test('a narrow pane gets the small picture, then stacks it, then drops it', () => {
    const layout = (columns: number, theme: Theme = 'bomb', isBand = false) => {
      const { art, isStacked } = layoutFor(theme, at(60), columns, isBand)
      return [art.length, isStacked]
    }
    expect(layout(100)).toEqual([8, false])
    expect(layout(60)).toEqual([4, false])
    expect(layout(46)).toEqual([4, true])
    expect(layout(12)).toEqual([4, true])
    expect(layout(100, 'bomb', true)).toEqual([4, false]) // the band above the prompt has no room for the full one
    expect(layout(100, 'digital', true)).toEqual([0, true])
  })
})

// Holds `rm -rf build` with the engine beneath the mod stubbed, and hands over the window.
async function hold($: any, on: any, component: 'Pane' | 'AbovePrompt', look: (ui: any) => Promise<void>) {
  mock.clock(on)
  resetBandOrder()
  resetHostTools()
  const ran: string[] = []
  on('env.get', (_$: any, e: any) => ({ value: e.name === 'HOME' ? '/home/me' : undefined }))
  on('session.surfaces', () => ({ value: ['terminal'] }))
  on('tool.call', (_$: any, e: any) => {
    ran.push(e.command)
    return { result: {}, text: 'ok' }
  })
  on('process.run', async (_$: any, e: any) => {
    if (e.argv[0] === 'sleep') await new Promise(done => (globalThis as any).setTimeout(done, 5))
    return { value: { exitCode: 0, stdout: e.argv[0] === 'bash' ? 'S 4\nF build/a.js' : '', stderr: '' } }
  })
  on('ui.open', () => ({ value: { isPlaced: component === 'Pane' } }))
  on('ui.close', () => ({ value: undefined }))
  on('ui.render', () => ({ type: 'Text', props: {}, children: [''] })) // the band before anything is held
  const call = $.tool.call({ tool: 'Bash', command: 'rm -rf build' } as any)
  const target = component === 'Pane'
    ? { component, requestId: 'blast-radius', props: { title: 'Blast Radius', isFocused: true, bodyColumns: 100, placement: 'dock' } }
    : { component, props: { bodyColumns: 100 } }
  for (let i = 0; i < 50; i++) {
    const ui = await $.ui.mount({ plugin: 'blast-radius', surface: 'terminal', ...target })
    if (await ui.find({ type: 'Text', text: /held a command/ })) {
      await look(ui)
      await ui.press({ key: 'cancel' })
      const answer: any = await call
      await ui.unmount()
      return { answer, ran }
    }
    await ui.unmount()
    await new Promise(done => (globalThis as any).setTimeout(done, 5))
  }
  throw new Error('nothing was held')
}

describe('the themed window', () => {
  test('plain, the default, draws no picture and no fuse', async ($, on) => {
    await hold($, on, 'Pane', async ui => {
      expect(await ui.find({ type: 'Text', text: /^auto-cancels in 60 s$/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /~~~/ })).toBeUndefined()
      expect(await ui.find({ type: 'Text', text: /q#####p/ })).toBeUndefined()
    })
  })

  test('bomb draws the bomb and the fuse, and Cancel still refuses', { options: { theme: 'bomb' } }, async ($, on) => {
    const { answer, ran } = await hold($, on, 'Pane', async ui => {
      expect(await ui.find({ type: 'Text', text: /q#####p/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /^~{20}$/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /^auto-cancels in 60 s$/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /build\/a\.js/ })).toBeDefined()
      expect(await ui.find({ type: 'Button', key: 'proceed' } as any)).toBeDefined()
    })
    expect(answer.deny).toMatch(/the user pressed Cancel/)
    expect(ran).toEqual([])
  })

  test('waiting forever draws the picture without a fuse row', { options: { theme: 'bomb', timeoutSeconds: 0 } }, async ($, on) => {
    await hold($, on, 'Pane', async ui => {
      expect(await ui.find({ type: 'Text', text: /q#####p/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /~~~|auto-cancels/ })).toBeUndefined()
    })
  })

  test('only a surface with a proportional font is asked for a fixed-width one', { options: { theme: 'bomb' } }, async ($, on) => {
    await hold($, on, 'Pane', async terminal => {
      expect(JSON.stringify(await terminal.drawn())).not.toContain('"mono"') // older Claude Code refuses the prop
    })
  })

  test('the band above the prompt draws the small bomb', { options: { theme: 'dynamite' } }, async ($, on) => {
    await hold($, on, 'AbovePrompt', async ui => {
      expect(await ui.find({ type: 'Text', text: /'--'/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /\|___\|/ })).toBeUndefined()
    })
  })
})
