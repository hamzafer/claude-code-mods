// What the shell runs in a command: heredoc bodies and quoted text blanked, so text that only
// mentions a command (a commit message, a script) is not taken for one. Every reading keeps the
// command's length: heredoc bodies become spaces, quoted text becomes _ inside its quotes, so a
// match's place in a reading is its place in the command.
// The git guards share this file: each copies it to its hooks/quotes.ts, and
// test/quotes.test.mjs checks the copies match.

const HEREDOC = /<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?\n\s*\2\s*(\n|$)/g
// One pass from the left, as the shell reads them: a ' inside "…" quotes nothing,
// and an escaped character (\') opens no quote.
const ESCAPED = String.raw`\\[\s\S]`
const DOUBLE = String.raw`"(?:[^"\\]|\\.)*"`
const SINGLE = String.raw`'[^']*'`
// Bash's $'…': inside it \' is a quote, not its end. `$$` is the PID, so its second $ opens none.
const ANSI_C = String.raw`\$\$|\$'(?:[^'\\]|\\[\s\S])*'`
const QUOTES = new RegExp([ESCAPED, DOUBLE, SINGLE].join('|'), 'g')
// The same, plus $'…', tried before a plain ' so it reads the whole $'…'.
const ANSI_C_QUOTES = new RegExp([ESCAPED, ANSI_C, DOUBLE, SINGLE].join('|'), 'g')

// Today's reading, which knows no $'…'.
export function bare(command: string) {
  return blank(command, QUOTES)
}

// Both readings. A step either one shows counts, so the $'…' reading only adds steps:
// where it reads a command wrong, the first reading still shows what it hides.
export function readings(command: string): [string, string] {
  return [bare(command), blank(command, ANSI_C_QUOTES)]
}

// Whether the shell runs something the pattern matches, in either reading.
export function shows(command: string): (pattern: RegExp) => boolean {
  const shells = readings(command)
  return pattern => shells.some(shell => pattern.test(shell))
}

function blank(command: string, quotes: RegExp) {
  return command
    .replace(HEREDOC, m => m.replace(/[^\n]/g, ' '))
    .replace(quotes, m => {
      if (m[0] === '\\' || m === '$$') return m
      const open = m[0] === '$' ? 2 : 1
      return m.slice(0, open) + '_'.repeat(m.length - open - 1) + m.slice(-1)
    })
}
