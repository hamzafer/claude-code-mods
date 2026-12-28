// How the countdown is drawn. `plain` is the text line alone; every other theme adds a fuse that burns down,
// and all but `minimal` a picture that shows the time left: calm, then worried, then shaking in the last seconds.
import { canvas, put, rowsOf } from './canvas'
import type { Canvas, Row } from './canvas'

export const THEMES = ['plain', 'bomb', 'dynamite', 'digital', 'hourglass', 'minimal'] as const
export type Theme = (typeof THEMES)[number]
export type Mood = 'calm' | 'worried' | 'panic'
// Seconds left of the total; secondsLeft is null when the hold waits forever, which stays calm and never burns.
export type Countdown = { secondsLeft: number | null; total: number }

// The theme option as a theme; anything unknown is the plain text line.
export const themeFrom = (value: unknown): Theme => THEMES.find(theme => theme === value) ?? 'plain'

export function moodFor({ secondsLeft }: Countdown): Mood {
  if (secondsLeft === null || secondsLeft > 20) return 'calm'
  return secondsLeft > 5 ? 'worried' : 'panic'
}

// The share of the wait that is left, 1 down to 0.
function shareLeft({ secondsLeft, total }: Countdown): number {
  if (secondsLeft === null || total <= 0) return 1
  return Math.max(0, Math.min(total, secondsLeft)) / total
}

// Two frames, swapped each second.
const frameOf = ({ secondsLeft }: Countdown): 0 | 1 => ((secondsLeft ?? 0) % 2 === 0 ? 0 : 1)
// In the last seconds the picture moves one column every other second.
const shakeOf = (at: Countdown) => (moodFor(at) === 'panic' ? frameOf(at) : 0)

const FUSE_MAX = 5
const SPARK = [['\\|/', '-*-', '/|\\'], ['.|.', '-+-', "'|'"]] as const
const BIG_SPARK = [['\\ | /', '--*--'], ['. | .', '--+--']] as const

// The bent fuse from row 1, column x, as long as the time left, with the spark at its end (sparkRows tall).
function putFuse(on: Canvas, x: number, at: Countdown, sparkRows: number) {
  const frame = frameOf(at)
  const length = Math.max(1, Math.round(shareLeft(at) * FUSE_MAX))
  const end = x + 1 + length
  put(on, 1, x, '.' + '-'.repeat(length), 'fuse')
  SPARK[frame].slice(0, sparkRows).forEach((line, y) => put(on, y, end, line, 'spark'))
  if (moodFor(at) === 'worried') put(on, frame ? 0 : sparkRows - 1, end + 4, frame ? '.' : "'", 'flame')
}

const putBigSpark = (on: Canvas, x: number, at: Countdown) =>
  BIG_SPARK[frameOf(at)].forEach((line, y) => put(on, y, x, line, 'spark'))

function bomb(at: Countdown): Row[] {
  const dx = shakeOf(at)
  const on = canvas(8, 18)
  put(on, 3, 3 + dx, '.d#####b.')
  put(on, 4, 2 + dx, 'd@@#######b')
  put(on, 5, 2 + dx, '#@#########')
  put(on, 6, 2 + dx, 'q#########p')
  put(on, 7, 3 + dx, "'q#####p'")
  put(on, 4, 3 + dx, '@@', 'shine')
  put(on, 5, 3 + dx, '@', 'shine')
  put(on, 2, 6 + dx, '_|_')
  if (moodFor(at) !== 'panic') {
    putFuse(on, 7, at, 3)
    return rowsOf(on)
  }
  // The fuse is gone: the spark sits on the neck, with flames either side.
  const [left, right] = frameOf(at) ? [')', '('] : ['(', ')']
  putBigSpark(on, 5 + dx, at)
  put(on, 1, 3 + dx, left, 'flame')
  put(on, 1, 11 + dx, right, 'flame')
  put(on, 2, 4 + dx, right, 'flame')
  put(on, 2, 10 + dx, left, 'flame')
  return rowsOf(on)
}

function dynamite(at: Countdown): Row[] {
  const dx = shakeOf(at)
  const on = canvas(7, 16)
  put(on, 2, 1 + dx, ' ___ ___ ___')
  put(on, 3, 1 + dx, '|   |   |   |')
  put(on, 4, 1 + dx, '|=T=|=N=|=T=|')
  put(on, 5, 1 + dx, '|   |   |   |')
  put(on, 6, 1 + dx, '|___|___|___|')
  ;[...'TNT'].forEach((letter, i) => put(on, 4, 3 + i * 4 + dx, letter, 'shine'))
  put(on, 2, 3 + dx, '|', 'fuse')
  if (moodFor(at) !== 'panic') {
    putFuse(on, 3, at, 2)
    return rowsOf(on)
  }
  const [low, high] = frameOf(at) ? ['(', ')'] : [')', '(']
  putBigSpark(on, 1 + dx, at)
  put(on, 1, 7 + dx, low, 'flame')
  put(on, 0, 8 + dx, high, 'flame')
  return rowsOf(on)
}

// 3x5 digits; each dot is drawn two columns wide.
const DIGITS: Record<string, string[]> = {
  '0': ['111', '101', '101', '101', '111'],
  '1': ['010', '110', '010', '010', '111'],
  '2': ['111', '001', '111', '100', '111'],
  '3': ['111', '001', '111', '001', '111'],
  '4': ['101', '101', '111', '001', '001'],
  '5': ['111', '100', '111', '001', '111'],
  '6': ['111', '100', '111', '101', '111'],
  '7': ['111', '001', '001', '001', '001'],
  '8': ['111', '101', '111', '101', '111'],
  '9': ['111', '101', '111', '001', '111'],
  '-': ['000', '000', '111', '000', '000'],
}

// The seconds left in big digits: 99 for anything longer, -- when waiting forever.
function digital(at: Countdown): Row[] {
  const dx = shakeOf(at)
  const shown = at.secondsLeft === null ? '--' : String(Math.min(99, at.secondsLeft)).padStart(2, '0')
  const on = canvas(7, 19)
  put(on, 0, dx, '.----------------.')
  for (let y = 1; y <= 5; y++) put(on, y, dx, '|                |')
  put(on, 6, dx, "'----------------'")
  ;[...shown].forEach((digit, n) =>
    DIGITS[digit]!.forEach((dots, y) =>
      [...dots].forEach((dot, x) => {
        if (dot === '1') put(on, 1 + y, 2 + n * 8 + x * 2 + dx, '##', 'digit')
      }),
    ),
  )
  return rowsOf(on)
}

const SAND = 9 // grains in the hourglass: they only move, so the count never changes

function hourglass(at: Countdown): Row[] {
  const dx = shakeOf(at)
  const on = canvas(9, 10)
  const glass = ['.=======.', '|\\     /|', '| \\   / |', '|  \\ /  |', '|   X   |', '|  / \\  |', '| /   \\ |', '|/     \\|', "'======='"]
  glass.forEach((line, y) => put(on, y, dx, line))
  // Fills rows of [row, room] in order, each centered.
  const pour = (grains: number, rows: [number, number][]) => {
    for (const [y, room] of rows) {
      const n = Math.min(room, grains)
      put(on, y, 4 - Math.floor(n / 2) + dx, ':'.repeat(n), 'sand')
      grains -= n
    }
  }
  const top = Math.round(shareLeft(at) * SAND)
  pour(top, [[3, 1], [2, 3], [1, 5]]) // the level drops from the top
  pour(SAND - top, [[7, 5], [6, 3], [5, 1]]) // and piles up from the bottom
  const share = shareLeft(at)
  if (share > 0 && share < 1) put(on, 4, 4 + dx, frameOf(at) ? ':' : '.', 'sand') // a grain falling through the neck
  return rowsOf(on)
}

function smallBomb(at: Countdown): Row[] {
  const mood = moodFor(at)
  const frame = frameOf(at)
  const on = canvas(4, 9)
  put(on, 1, 1, '.d##b.')
  put(on, 2, 1, 'q@###p')
  put(on, 3, 2, "'--'")
  put(on, 2, 2, '@', 'shine')
  if (mood === 'panic') put(on, 0, 2, frame ? '.+.' : '\\*/', 'spark')
  else {
    const fuse = mood === 'worried' ? ',' : ',-'
    put(on, 0, 4, fuse, 'fuse')
    put(on, 0, 4 + fuse.length, frame ? '+' : '*', 'spark')
  }
  return rowsOf(on)
}

type Picture = (at: Countdown) => Row[]
// Each theme's picture, and the small one for where the full one doesn't fit.
const PICTURES: Record<Theme, { full?: Picture; small?: Picture }> = {
  plain: {},
  bomb: { full: bomb, small: smallBomb },
  dynamite: { full: dynamite, small: smallBomb },
  digital: { full: digital },
  hourglass: { full: hourglass, small: smallBomb },
  minimal: {},
}

// The theme's picture; [] when it has none of that size.
export const picture = (theme: Theme, size: 'full' | 'small', at: Countdown): Row[] => PICTURES[theme][size]?.(at) ?? []

// The fuse as one row, always width + 2 columns: what is left (~), the spark (*), then ash (.).
export function fuseRow(at: Countdown, width: number): Row {
  const on = canvas(1, width + 2)
  const left = Math.round(shareLeft(at) * width)
  put(on, 0, 0, '@', 'shine')
  put(on, 0, 1, '~'.repeat(left), 'fuse')
  if (at.secondsLeft !== null) {
    put(on, 0, 1 + left, at.secondsLeft > 0 ? '*' : 'x', 'spark')
    put(on, 0, 2 + left, '.'.repeat(width - left), 'ash')
  }
  return rowsOf(on)[0]!
}
