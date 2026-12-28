// A small ASCII canvas for the countdown themes. Every cell carries a role (spark, fuse, sand...), so the
// drawing decides what a part is and the window decides its color. ASCII only: wider glyphs drift in some fonts.

export type Role = 'shell' | 'shine' | 'spark' | 'fuse' | 'flame' | 'ash' | 'digit' | 'sand'
export type Segment = { text: string; role: Role }
export type Row = Segment[]
export type Canvas = { char: string; role: Role }[][]

export const canvas = (rows: number, width: number): Canvas =>
  Array.from({ length: rows }, () => Array.from({ length: width }, () => ({ char: ' ', role: 'shell' as Role })))

// Writes text at a row and column. Spaces leave what is under them; anything off the canvas is dropped.
export function put(on: Canvas, y: number, x: number, text: string, role: Role = 'shell') {
  ;[...text].forEach((char, i) => {
    const cell = on[y]?.[x + i]
    if (!cell || char === ' ') return
    cell.char = char
    cell.role = role
  })
}

// The canvas as rows of segments: neighbors with the same role become one.
export const rowsOf = (from: Canvas): Row[] =>
  from.map(cells => {
    const row: Row = []
    for (const { char, role } of cells) {
      const last = row[row.length - 1]
      if (last && last.role === role) last.text += char
      else row.push({ text: char, role })
    }
    return row
  })

// A row without its roles.
export const plain = (row: Row) => row.map(segment => segment.text).join('')

export const widthOf = (rows: Row[]) => (rows[0] ? plain(rows[0]).length : 0)
