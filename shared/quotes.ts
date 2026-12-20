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

// Every reading. A step any one shows counts, so each reading after the first only adds steps:
// where it reads a command wrong, the first reading still shows what it hides.
export function readings(command: string): [string, string, string] {
  return [bare(command), blank(command, ANSI_C_QUOTES), nested(command)]
}

// Whether the shell runs something the pattern matches, in any reading.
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

// The reading that knows nesting: inside "…", a $( … ) or `…` starts over until its end, with
// quotes of its own, so `x="$(echo "it's")"` ends where the shell ends it. What runs in there
// stays shown. One pass with a stack, so any input reads in linear time. A quote still open at
// the end (one this misread) hides nothing: the text from it on stays shown.
type Frame = { kind: 'single' | 'ansi' | 'double' | 'subst' | 'tick'; at: number; depth: number; cases: number }

function nested(command: string) {
  const text = command.replace(HEREDOC, m => m.replace(/[^\n]/g, ' '))
  const out = text.split('')
  const stack: Frame[] = []
  const open = (kind: Frame['kind'], at: number) => stack.push({ kind, at, depth: 0, cases: 0 })
  let ticks = 0 // open `…`: a backtick ends the innermost, whatever quotes are open inside it
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    const top = stack.at(-1)
    const kind = top?.kind ?? 'code'
    const quoted = kind === 'single' || kind === 'ansi' || kind === 'double'
    if (c === '\\' && kind !== 'single') {
      // An escaped character opens and ends nothing; inside quotes both are quoted text.
      if (quoted) out[i] = '_'
      if (quoted && i + 1 < text.length) out[i + 1] = '_'
      i++
    } else if (c === '`' && ticks > 0) {
      while (stack.pop()?.kind !== 'tick');
      ticks--
    } else if (c === '`' && (kind === 'double' || !quoted)) {
      open('tick', i)
      ticks++
    } else if (quoted) {
      if (c === (kind === 'double' ? '"' : "'")) stack.pop()
      else if (kind === 'double' && c === '$' && text[i + 1] === '(') open('subst', i++)
      else out[i] = '_'
    } else if (c === '$' && text[i + 1] === '$') i++
    else if (c === '$' && text[i + 1] === "'") open('ansi', i++)
    else if (c === '$' && text[i + 1] === '(') open('subst', i++)
    else if (c === "'") open('single', i)
    else if (c === '"') open('double', i)
    else if (top?.kind === 'subst') {
      // A `case` pattern's `)` (`case $x in a) …`) doesn't end the $( … ): only one after `esac` can.
      if (word(text, i, 'case')) top.cases++
      else if (word(text, i, 'esac') && top.cases > 0) top.cases--
      else if (c === '(') top.depth++
      else if (c === ')' && top.depth > 0) top.depth--
      else if (c === ')' && top.cases === 0) stack.pop()
    }
  }
  const unsure = stack.find(f => f.kind === 'single' || f.kind === 'ansi' || f.kind === 'double')
  return unsure ? out.slice(0, unsure.at).join('') + text.slice(unsure.at) : out.join('')
}

// Whether `name` stands at i as a word of its own.
function word(text: string, i: number, name: string) {
  return text.startsWith(name, i) && !/\w/.test(text[i - 1] ?? '') && !/\w/.test(text[i + name.length] ?? '')
}
