// Reads a Bash command as the shell does: what it runs, where a command starts, which folder it runs in.
// No engine calls here, so it can be tested and reused on its own.

// at() reads bare()'s output, where a word is already spelled as bash reads it (\env, x''args: env, xargs).
// A command counts only where the shell starts one: at the start, after ; & | ( { or a backtick,
// on a new line, or after an option that runs a command on each file found: find's -exec, -execdir,
// -ok or -okdir (whatever find's expression before it), fd's -x, -X, --exec or --exec-batch.
// Before it may come VAR=x, wrappers (sudo, env, npx, timeout 900, nohup, xargs, flock -w 5 <file>...),
// shell keywords (if, then, !...), options and numbers; between the tool and its subcommand, global
// options (codex -c k=v exec, gh -R o/r pr merge).
// Words are bounded by [^\s;&|()] and the prefix is capped at 8 words, so a match is found in time
// linear in the command's length.

// Commands that run gh with the PR as their own input, so merge-gate can't tell which PR it is.
export const PR_FROM_INPUT = ['xargs', 'parallel'] // wrappers: xargs gh pr merge
export const EXEC_ACTIONS = ['-exec', '-execdir', '-ok', '-okdir', '-x', '-X', '--exec', '--exec-batch'] // find . -exec gh pr merge {} \;, fd -x gh pr merge
const START = String.raw`(?:^|[\n;&|({\x60]|(?<!\S)(?:${EXEC_ACTIONS.join('|')})(?=[ \t]))[ \t]*`
const WORD = String.raw`[^\s;&|()\x60]`
const PATH = String.raw`(?:${WORD}*/)?`
const WRAPPERS = `sudo|doas|env|eval|npx|bunx|pnpx|time|timeout|nohup|nice|ionice|setsid|chronic|watch|busybox|flock|caffeinate|stdbuf|${PR_FROM_INPUT.join('|')}|command|builtin|exec|if|elif|while|until|then|do|else|!`
// flock takes a lock file before the command, after up to 6 options: flock -w 5 <file> gh pr merge
const FLOCK = String.raw`${PATH}flock(?:[ \t]+-${WORD}+(?:[ \t]+\d[\w.]*)?){0,6}[ \t]+[^\s;&|()\x60-]${WORD}*`
const PREFIX = String.raw`(?:(?:\w+=${WORD}*|${PATH}(?:${WRAPPERS})(?![\w-])|${FLOCK}|-${WORD}+(?:[ \t]+[^\s;&|()\x60-]${WORD}*)?|\d[\w.]*)[ \t]+){0,8}`
const OPTS = String.raw`(?:\s+-\S+(?:\s+[^\s;&|)\x60-]\S*)?)*`

// A regex source for `tool sub...` where the shell runs it (see above).
export const at = (tool: string, ...sub: string[]) =>
  String.raw`${START}${PREFIX}${PATH}${tool}${sub.map(s => OPTS + String.raw`\s+` + s).join('')}(?![\w-])`

// Whether a quoted string that comes next in the command being written runs as shell code:
//   - right after bash -c (options and their values first), env -S / --split-string, or flock ... -c;
//   - anywhere after eval, watch or parallel, which join their words into a command (watch -n 5 '...').
// The command is read as it is written, a character at a time, and forgotten at ; & | or a newline
// (not \; nor the & of 2>&1 or &>). Only what the check needs is kept as it goes, so each quote is
// told apart at once, however long the command line or its words are.
const SH = /(?:^|[/({\x60])(?:ba|z|da|k)?sh$/
const ENV = /(?:^|[/({\x60])env$/
const JOINER = /(?:^|[/({\x60])(?:eval|watch|parallel)$/
const FLOCK_NAME = /(?:^|[/({\x60])flock$/
// After a runner's name: `free` when an option may come next (just after the name or an option's
// value), `option` when the last word was an option, so its value or another option may come.
type Chain = { free: boolean; option: boolean }
const NO_CHAIN: Chain = { free: false, option: false }
const open = (c: Chain) => c.free || c.option

// A word, kept short: its first 64 characters, its last 16 and its length.
class Word {
  head = ''
  tail = ''
  size = 0
  plain = true // every character after the first is a word character (\w)
  add(text: string) {
    if (this.head.length < 64) this.head = (this.head + text).slice(0, 64)
    this.tail = (text.length < 16 ? this.tail + text : text).slice(-16)
    this.plain &&= /^\w*$/.test(this.size === 0 ? text.slice(1) : text)
    this.size += text.length
  }
  // The word ends in a name: the whole word, or what comes after / ( { or a backtick (names are short).
  named = (name: RegExp) => name.test(this.size <= 64 ? this.head : this.tail)
  is = (text: string) => this.size === text.length && this.head === text
  flag = (letter: string) => this.head[0] === '-' && this.plain && this.size > 1 && this.tail.endsWith(letter) // -c, -xc, -iS
  option = () => this.head[0] === '-'
}

const WORD_RUN = /[^\s;|&]+/y
function commandTail() {
  let word = new Word() // the word being written
  let last: Word | undefined // the last whole word
  let sh = NO_CHAIN // bash -x -o pipefail ... up to the last whole word
  let env = NO_CHAIN
  let before = { sh, env } // the same, up to the word before it
  let joins = false // eval, watch or parallel came earlier
  let flock = false
  let prev = ''
  let amp = false // a & that ends the command, unless > comes next (&>)
  const chain = (was: Chain, name: RegExp): Chain =>
    word.named(name) ? { free: true, option: false } : word.option() ? { free: false, option: open(was) } : { free: was.option, option: false }
  const end = () => {
    word = new Word()
    last = undefined
    sh = env = NO_CHAIN
    before = { sh, env }
    joins = flock = false
  }
  const endWord = () => {
    if (word.size === 0) return
    before = { sh, env }
    sh = chain(sh, SH)
    env = chain(env, ENV)
    joins ||= word.named(JOINER)
    flock ||= word.named(FLOCK_NAME)
    last = word
    word = new Word()
  }
  return {
    add(piece: string) {
      for (let k = 0; k < piece.length; ) {
        const c = piece[k] ?? ''
        if (amp) {
          amp = false
          if (c === '>') word.add('&')
          else end()
        }
        if (c === '&' && prev !== '\\' && prev !== '<' && prev !== '>') amp = true
        else if ((c === ';' || c === '|' || c === '\n') && prev !== '\\') end()
        else if (/\s/.test(c)) endWord()
        else {
          WORD_RUN.lastIndex = k // the rest of the word at once
          const run = WORD_RUN.exec(piece)?.[0] || c
          word.add(run)
          prev = run[run.length - 1] ?? ''
          k += run.length
          continue
        }
        prev = c
        k++
      }
    },
    // 'command' for a string run as a command of its own, 'words' for one joined into this command.
    runsNext(): 'command' | 'words' | null {
      if (amp) return null // a new command starts with the quote
      const command =
        word.size > 0
          ? ((word.flag('S') || word.is('--split-string=')) && open(env)) || (word.is('--command=') && flock)
          : last !== undefined &&
            ((last.flag('c') && (open(before.sh) || flock)) || ((last.flag('S') || last.is('--split-string')) && open(before.env)) || (last.is('--command') && flock))
      return command ? 'command' : joins ? 'words' : null
    },
  }
}

// Heredoc bodies go, except one fed to a shell (bash <<EOF), which is code; the rest of the opener
// line (cat <<EOF | codex ...) is kept. The lines that could end a heredoc are listed once, so a
// command with many openers is still read in linear time.
const OPENER = /<<-?[ \t]*(['"]?)(\w+)\1/g
const END_LINE = /\n[ \t]*(\w+)[ \t]*(?=\n|$)/g
const SHELL_HEREDOC = /(?:^|[\s;&|({`])(?:ba|z|da|k)?sh(?:\s+-\S+)*\s*$/
function dropHeredocs(command: string): string {
  if (!command.includes('<<')) return command
  const ends = new Map<string, { at: number; end: number }[]>()
  for (const m of command.matchAll(END_LINE)) {
    const at = m.index ?? 0
    const list = ends.get(m[1]) ?? []
    list.push({ at, end: at + m[0].length })
    ends.set(m[1], list)
  }
  const passed = new Map<string, number>() // how far each tag's list has been passed
  const opener = new RegExp(OPENER)
  let out = ''
  let last = 0
  let lineEnd = -1
  for (let m = opener.exec(command); m; m = opener.exec(command)) {
    const at = m.index
    if (lineEnd < at) lineEnd = command.indexOf('\n', at)
    if (lineEnd < 0) break // no line after it: no body
    const list = ends.get(m[2]) ?? []
    let k = passed.get(m[2]) ?? 0
    while (k < list.length && (list[k]?.at ?? 0) <= lineEnd) k++
    passed.set(m[2], k)
    const close = list[k]
    if (!close) continue // never closed: left as it is
    const tail = command.slice(at + m[0].length, lineEnd)
    const body = command.slice(lineEnd + 1, close.at)
    const toShell = SHELL_HEREDOC.test(command.slice(command.lastIndexOf('\n', at - 1) + 1, at))
    out += command.slice(last, at) + (toShell ? `${tail}\n${body}\n` : `${tail}\n`)
    last = close.end
    opener.lastIndex = close.end
  }
  return out + command.slice(last)
}

// The command as the shell reads it: heredoc bodies, quoted text and # comments blanked, so text
// that merely mentions a command (a grep pattern, a commit message, a note) is not taken for one.
// What the shell does run is kept: $( ) and backticks inside double quotes, the string given to
// bash -c, eval or watch, a heredoc fed to a shell, and a quoted word that could name a PR or repo
// ("42", "fix-x", "o/r", a URL). A word is spelled as bash reads it: empty quotes inside it and
// backslashes before a plain character go (x''args, x\args: xargs), a backslash-newline joins the
// lines (gh \<newline> pr merge: gh pr merge); an empty word ('') stays.
const PLAIN_RUN = /[^$'"\\#()\x60]+/y
const QUOTED_RUN = /[^"\\$\x60]+/y
export function bare(command: string): string {
  const text = dropHeredocs(command)
  let i = 0

  // A quoted string the shell runs as a command, or a quoted PR-like word: what to keep of it, if anything.
  // A string joined into the command (eval gh 'pr merge 1') is kept both ways: as words of this
  // command, and as a command of its own, as which it may also run (eval 'gh pr merge 1').
  const keep = (runs: 'command' | 'words' | null, inner: string) => {
    if (runs === null) return /^[\w./:@+-]+$/.test(inner) ? inner : null
    const code = bare(inner)
    return runs === 'command' ? `(${code})` : `${code} (${code})`
  }
  // Empty quotes at i (two characters) inside a word, where bash reads them as nothing.
  const wordChar = (c = ' ') => /[^\s;&|()<>\x60]/.test(c)
  const inWord = () => wordChar(text[i - 1]) || wordChar(text[i + 2])

  // Plain shell, up to `stop` (the ) or backtick that closes a substitution) or the end.
  const plain = (stop?: string): string => {
    let out = ''
    let depth = 0
    const tail = commandTail()
    const emit = (piece: string) => {
      out += piece
      tail.add(piece)
    }
    while (i < text.length) {
      PLAIN_RUN.lastIndex = i // characters with nothing to do: all at once
      const run = PLAIN_RUN.exec(text)?.[0]
      if (run) {
        emit(run)
        i += run.length
        continue
      }
      const c = text[i]
      if (c === stop && (stop !== ')' || depth === 0)) {
        i++
        return out
      }
      if (c === '$' && text[i + 1] === "'") {
        let end = i + 2 // $'...' takes backslash escapes, \' among them
        while (end < text.length && text[end] !== "'") end += text[end] === '\\' ? 2 : 1
        emit("''")
        i = end + 1
      } else if ((c === "'" || c === '"') && text[i + 1] === c && inWord()) {
        i += 2
      } else if (c === "'") {
        const end = text.indexOf("'", i + 1) < 0 ? text.length : text.indexOf("'", i + 1)
        emit(keep(tail.runsNext(), text.slice(i + 1, end)) ?? "''")
        i = end + 1
      } else if (c === '"') {
        let end = i + 1
        while (end < text.length && text[end] !== '"') end += text[end] === '\\' ? 2 : 1
        const kept = keep(tail.runsNext(), text.slice(i + 1, end).replace(/\\([\s\S])/g, (_m, x: string) => (x === '\n' ? '' : x)))
        i++
        if (kept === null) emit(`"${quoted()}"`)
        else {
          emit(kept)
          i = end + 1
        }
      } else if (c === '\\') {
        const next = text[i + 1] ?? ''
        emit(next === '\n' ? '' : /[\w./:@+,=%^~-]/.test(next) ? next : text.slice(i, i + 2)) // \<newline> joins; \x is x; \; \| \$ stay escaped
        i += 2
      } else if (c === '#' && (i === 0 || /[\s;&|()`]/.test(text[i - 1]))) {
        const end = text.indexOf('\n', i)
        i = end < 0 ? text.length : end
      } else {
        if (c === '(') depth++
        if (c === ')') depth--
        emit(c)
        i++
      }
    }
    return out
  }

  // Inside double quotes: the text is dropped, the substitutions are kept.
  const quoted = (): string => {
    let out = ''
    while (i < text.length) {
      QUOTED_RUN.lastIndex = i
      i += QUOTED_RUN.exec(text)?.[0].length ?? 0
      const c = text[i]
      if (c === undefined) break
      if (c === '"') {
        i++
        return out
      }
      if (c === '\\') {
        i += 2
      } else if (c === '$' && text[i + 1] === '(') {
        i += 2
        out += `(${plain(')')})`
      } else if (c === '`') {
        i++
        out += `\`${plain('`')}\``
      } else {
        i++
      }
    }
    return out
  }

  return plain()
}

// The words of a command from `from`, up to where it ends: ; & | a newline, or the ) or backtick
// that closes what it runs in. A quoted string, $( ) or backtick stays one word, as the shell reads
// it, and a backslash-newline joins the lines. Redirections and their targets are dropped.
// Null when a quote or ( is left open, or when the reading would pass `budget.left` characters
// (shared by every read of one command line, so reading all its gh commands stays linear).
const REDIRECT = /^(?:\d*[<>](?!\()|&>)/
const TOP_RUN = /[^\s\\;|&()<>"'\x60]+/y
const INNER_RUN = /[^\\"'()\x60]+/y // >log, 2>&1, &>x; not <( ), which is a word
export type Reading = { from?: number; inBacktick?: boolean; budget?: { left: number } }
export function commandWords(text: string, { from = 0, inBacktick = false, budget = { left: Infinity } }: Reading = {}): string[] | null {
  const words: string[] = []
  const open: string[] = [] // the quotes, ( and backticks the reader is inside
  let word = ''
  let target = false // the next word is where a redirection goes
  const flush = () => {
    if (!word) return
    if (target) target = false
    else if (REDIRECT.test(word)) target = /^(?:\d*|&)[<>]+&?$/.test(word)
    else words.push(word)
    word = ''
  }
  for (let i = from; i < text.length; i++) {
    const top = open[open.length - 1]
    const runs = top === undefined ? TOP_RUN : INNER_RUN // characters with nothing to do: all at once
    runs.lastIndex = i
    const run = runs.exec(text)?.[0] ?? ''
    word += run
    i += run.length
    budget.left -= run.length + 1
    if (budget.left < 0) return null
    if (i >= text.length) break
    const c = text[i]
    if (c === '\\' && top !== "'") {
      if (text[i + 1] !== '\n') word += text.slice(i, i + 2)
      i++
      continue
    }
    if (top === undefined) {
      if (c === ')' || (c === '\x60' && inBacktick) || /[;|\n]/.test(c) || (c === '&' && text[i + 1] !== '>' && !/[<>]$/.test(word))) break
      if (/\s/.test(c)) {
        flush()
        continue
      }
      if ((c === '<' || c === '>') && !/^(?:\d*|&)$/.test(word) && !REDIRECT.test(word)) flush() // fix-x>log: the word ends here
    }
    if (c === (top === '(' ? ')' : top)) open.pop()
    else if (top !== "'" && /["'(\x60]/.test(c)) open.push(c)
    word += c
  }
  flush()
  return open.length ? null : words
}

// The folders a command moves to before it runs the rest: each leading `cd X &&` or `cd X;`
// (also inside a leading `(` or `{`), quoted or not, then the same inside a leading
// `bash -c '...'` or `eval '...'`. Paths are returned as written, in order.
const LEAD_CD = /^[\s({]*cd[ \t]+(?:'([^']*)'|"((?:[^"\\]|\\.)*)"|((?:[^\s;&|()'"`\\]|\\.)+))[ \t]*(?:&&|;|\n)/
const LEAD_RUNNER = /^[\s({]*(?:(?:ba|z|da|k)?sh\s+(?:-\S+\s+)*-\w*c|eval)\s+(?:'([^']*)'|"((?:[^"\\]|\\.)*)")/
export function cdTargets(command: string): string[] {
  const dirs: string[] = []
  let rest = command
  for (;;) {
    const m = LEAD_CD.exec(rest)
    if (!m) break
    dirs.push(m[1] ?? m[2]?.replace(/\\(.)/g, '$1') ?? m[3].replace(/\\(.)/g, '$1'))
    rest = rest.slice(m[0].length)
  }
  const inner = LEAD_RUNNER.exec(rest)
  if (inner) dirs.push(...cdTargets(inner[1] ?? inner[2].replace(/\\(.)/g, '$1')))
  return dirs
}

// `to` resolved against the folder `from` (absolute), with `~` as `home`. Null when only the
// shell knows: a variable or glob, `cd -` or another option, `~user`.
export function resolveDir(from: string, to: string, home: string): string | null {
  if (/[$`*?]/.test(to) || to.startsWith('-') || /^~[^/]/.test(to)) return null
  const path = to === '~' || to.startsWith('~/') ? home + to.slice(1) : to.startsWith('/') ? to : `${from}/${to}`
  const parts: string[] = []
  for (const p of path.split('/')) {
    if (p === '' || p === '.') continue
    if (p === '..') parts.pop()
    else parts.push(p)
  }
  return `/${parts.join('/')}`
}
