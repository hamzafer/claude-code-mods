// The window around a held command when a countdown theme is on: a border, the theme's picture, and a burning fuse.
// Claude Code follows $ only within one file, so the caller passes the elements $.ui.resolve(e) gave it.
import type { EngineInterface, RenderNode } from 'claude-code'

import { widthOf } from './canvas'
import type { Role, Row } from './canvas'
import { fuseRow, moodFor, picture } from './themes'
import type { Countdown, Mood, Theme } from './themes'

type Elements = ReturnType<EngineInterface['ui']['resolve']>

const TEXT_MIN_COLUMNS = 44 // the fuse and "auto-cancels in 60 s" on one line
const FUSE_MAX_WIDTH = 20
const EDGES = 4 // the border and padding

export type Layout = { art: Row[]; isStacked: boolean; textColumns: number }

// Beside the text while it fits, then the small picture, then that one on top of the text.
export function layoutFor(theme: Theme, at: Countdown, columns: number, isBand: boolean): Layout {
  const inner = Math.max(10, columns - EDGES)
  const full = isBand ? [] : picture(theme, 'full', at)
  const small = picture(theme, 'small', at)
  for (const art of [full, small]) {
    const textColumns = inner - widthOf(art) - 2
    if (art.length > 0 && textColumns >= TEXT_MIN_COLUMNS) return { art, isStacked: false, textColumns }
  }
  return { art: widthOf(small) <= inner ? small : [], isStacked: true, textColumns: inner }
}

export function themedWindow({ Box, Text }: Pick<Elements, 'Box' | 'Text'>, surface: string, at: Countdown, { art, isStacked }: Layout, content: RenderNode) {
  return (
    <Box flexDirection="column" borderStyle={moodFor(at) === 'panic' ? 'double' : 'round'} borderColor="error" paddingX={1} overflow="hidden">
      <Box flexDirection={isStacked ? 'column' : 'row'} gap={isStacked ? 1 : 2}>
        {art.length > 0 && (
          <Box {...fixedWidth(surface)} flexDirection="column" flexShrink={0}>
            {art.map(row => paint(Text, row, at))}
          </Box>
        )}
        {content}
      </Box>
    </Box>
  )
}

// A terminal is fixed-width already, and Claude Code older than `mono` refuses a whole window that has it.
const fixedWidth = (surface: string) => (surface === 'terminal' ? {} : { mono: true })

// The fuse and the seconds; nothing when the hold waits forever.
export function fuseLine({ Box, Text }: Pick<Elements, 'Box' | 'Text'>, surface: string, at: Countdown, textColumns: number) {
  if (at.secondsLeft === null) return null
  const words = `auto-cancels in ${at.secondsLeft} s`
  const width = Math.max(6, Math.min(FUSE_MAX_WIDTH, textColumns - words.length - 3))
  const mood = moodFor(at)
  return (
    <Box flexDirection="row" flexWrap="wrap" columnGap={1}>
      <Box {...fixedWidth(surface)}>{paint(Text, fuseRow(at, width), at)}</Box>
      <Text key="countdown" color={mood === 'calm' ? undefined : heat(mood)} dimColor={mood === 'calm'}>
        {words}
      </Text>
    </Box>
  )
}

function paint(Text: Elements['Text'], row: Row, at: Countdown) {
  return (
    <Text>
      {row.map(segment => (
        <Text {...styleOf(segment.role, at)}>{segment.text}</Text>
      ))}
    </Text>
  )
}

const heat = (mood: Mood) => ({ calm: 'inactive', worried: 'warning', panic: 'error' })[mood]

// Sparks and flames swap colors each second; the body heats up from gray to yellow to red.
function styleOf(role: Role, at: Countdown): { color?: string; bold?: boolean; dimColor?: boolean } {
  const mood = moodFor(at)
  const isEven = (at.secondsLeft ?? 0) % 2 === 0
  switch (role) {
    case 'spark':
      return { color: isEven ? 'warning' : 'error', bold: true }
    case 'flame':
      return { color: isEven ? 'error' : 'warning', bold: true }
    case 'fuse':
    case 'sand':
      return { color: 'warning' }
    case 'shine':
      return { bold: true }
    case 'digit':
      return mood === 'calm' ? { bold: true } : { color: heat(mood), bold: true }
    case 'ash':
      return { dimColor: true }
    case 'shell':
      return { color: heat(mood) }
  }
}
