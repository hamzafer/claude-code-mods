// Reads a PowerShell command: which risky kind it is, if any. Paths come back with forward slashes, as Git Bash reads them.
import { isForcePush, MIGRATION } from './risk'
import type { Risk } from './risk'

const PS_DELETE = new Set(['remove-item', 'rm', 'ri', 'del', 'erase', 'rd', 'rmdir'])
const PS_LIST = new Set(['get-childitem', 'gci', 'ls', 'dir'])
const PS_CD = new Set(['cd', 'set-location', 'sl', 'chdir', 'push-location', 'pushd'])
// Remove-Item parameters, and common ones, whose value is not a path to delete.
const PS_TAKES_VALUE = new Set([
  'erroraction', 'ea', 'warningaction', 'wa', 'informationaction', 'infa', 'progressaction', 'proga',
  'errorvariable', 'ev', 'warningvariable', 'wv', 'informationvariable', 'iv',
  'outvariable', 'ov', 'outbuffer', 'ob', 'pipelinevariable', 'pv',
])
// The same, matched by any prefix PowerShell accepts (-Ex for -Exclude).
const PS_TAKES_VALUE_PREFIX = ['include', 'exclude', 'filter', 'credential', 'stream']

// Remove-Item (or an alias) with -Recurse, or fed by a recursive Get-ChildItem; a force push; a migration.
export function classifyPowerShell(command: string): Risk | null {
  let cwd: string | undefined
  // With quotes, '$HOME' is literal in PowerShell and '~' depends on the parameter: as in classify, report, don't expand.
  const quoted = /['"‘’‚‛“”„]/.test(command) ? { hasQuotes: true } : {}
  const listedRecursively = new Set<number>() // pipelines that start with a recursive listing
  for (const statement of psStatements(command)) {
    const words = psCommand(statement.words)
    const texts = words.map(w => w.join(','))
    const head = commandName(texts[0] ?? '')
    if (PS_CD.has(head)) {
      const to = texts.slice(1).find(w => !w.startsWith('-'))
      if (to) cwd = slash(to)
    }
    if (PS_LIST.has(head) && listsRecursively(words.slice(1))) listedRecursively.add(statement.pipeline)
    if (PS_DELETE.has(head)) {
      const { isRecursive, targets } = removeItemArgs(words.slice(1))
      const paths = targets.filter(Boolean).map(slash)
      const isFromPipe = statement.pipe > 0 && paths.length === 0
      // `gci -r foo | Remove-Item`: every file under foo, though Remove-Item itself doesn't recurse.
      if (isRecursive || (isFromPipe && listedRecursively.has(statement.pipeline))) {
        return { risk: 'delete', cwd, targets: paths, ...quoted, ...(isFromPipe ? { fromPipe: true } : {}) }
      }
    }
    if (head === 'git' && isForcePush(texts)) return { risk: 'force-push', cwd }
    if (MIGRATION.test(texts.join(' '))) return { risk: 'migration', cwd }
  }
  return null
}

// Case doesn't matter, nor a module (Microsoft.PowerShell.Management\Remove-Item), a folder or .exe.
function commandName(text: string) {
  return text.toLowerCase().replace(/^.*[\\/]/, '').replace(/\.exe$/, '')
}

// Whether Remove-Item's arguments recurse, and the paths they name.
function removeItemArgs(args: PsWord[]) {
  let isRecursive = false
  const targets: string[] = []
  for (let i = 0; i < args.length; ) {
    const param = psParam(args, i)
    if (!param) {
      targets.push(...args[i]!)
      i++
      continue
    }
    const { name, value } = param
    i = param.next
    if ('recurse'.startsWith(name)) isRecursive = isOn(value)
    else if (['lp', 'pspath'].includes(name) || 'path'.startsWith(name) || 'literalpath'.startsWith(name)) targets.push(...(value ?? []))
    else if (value === null && (PS_TAKES_VALUE.has(name) || PS_TAKES_VALUE_PREFIX.some(p => name.length >= 2 && p.startsWith(name)))) i++ // skip its value too
  }
  return { isRecursive, targets }
}

// Whether Get-ChildItem's arguments list a whole tree: -Recurse, or -Depth (which implies it).
function listsRecursively(args: PsWord[]) {
  for (let i = 0; i < args.length; ) {
    const param = psParam(args, i)
    if (!param) {
      i++
      continue
    }
    if ('recurse'.startsWith(param.name) && isOn(param.value)) return true
    if (param.name.length >= 2 && 'depth'.startsWith(param.name)) return true
    i = param.next
  }
  return false
}

// The parameter at args[i], if it is one: its name, lowercased, and a value given after a colon,
// -Path:a,b in one word or -Recurse: $true across two. next is the index after it.
function psParam(args: PsWord[], i: number): { name: string; value: PsWord | null; next: number } | null {
  const word = args[i]!
  const match = /^-([a-z]+)(:?)/i.exec(word[0]!)
  if (!match) return null
  const name = match[1]!.toLowerCase()
  if (!match[2]) return { name, value: null, next: i + 1 }
  if (word.length === 1 && word[0] === match[0]) return { name, value: args[i + 1] ?? [''], next: i + 2 }
  return { name, value: [word[0]!.slice(match[0].length), ...word.slice(1)], next: i + 1 }
}

// A switch is on unless set to $false, 0 or $null (-Recurse:$false).
function isOn(value: PsWord | null) {
  return value === null || !/^(\$false|0|\$null)$/i.test(value.join(','))
}

// A word as PowerShell reads it: its pieces between unquoted commas, quotes dropped (`a,"b,c"` is a and b,c).
type PsWord = string[]
// pipe: its place in a pipeline, 0 for the first command. pipeline: which pipeline it is in.
type PsStatement = { words: PsWord[]; pipe: number; pipeline: number }
type Redirect = { redirect: 'to-next' | 'done' }
// A string being read. here: a here-string, @" to a line starting "@. leads: it began its word.
type Quote = { kind: "'" | '"'; here: boolean; leads: boolean }
// The words around a group. resume: the string a $( ) inside it interrupted, read on after the ).
type Frame = { words: (PsWord | Redirect)[]; word: PsWord | null; pipe: number; pipeline: number; resume?: Quote }

// PowerShell reads typographic quotes as their plain kind, opening or closing.
function quoteKind(c: string | undefined): "'" | '"' | null {
  if (c === undefined) return null
  if ("'‘’‚‛".includes(c)) return "'"
  if ('"“”„'.includes(c)) return '"'
  return null
}

// The statements of a PowerShell command, quote-aware. Those inside ( ) and { } come out on their own, the
// group itself standing in its statement as `$(…)`, which the preview can't resolve. Redirections are dropped.
function psStatements(command: string): PsStatement[] {
  const reader = new StatementReader(command)
  while (!reader.isDone()) reader.step()
  return reader.finish()
}

class StatementReader {
  private statements: PsStatement[] = []
  private outer: Frame[] = []
  private words: (PsWord | Redirect)[] = []
  private word: PsWord | null = null
  private pipe = 0
  private pipeline = 0
  private pipelines = 0
  private isListOpen = false // after a comma, the next word continues this one: `a, b`
  private stringEnd = -1 // where a string that began its word ended: `'a'#` starts a comment there
  private i = 0
  private command: string

  constructor(command: string) {
    this.command = command
  }

  isDone() {
    return this.i >= this.command.length
  }

  step() {
    const c = this.command[this.i]!
    const two = this.command.slice(this.i, this.i + 2)
    const kind = quoteKind(c)
    const here = this.startsToken() ? /^@(['"‘’‚‛“”„])[ \t]*\r?\n/.exec(this.command.slice(this.i, this.i + 64)) : null
    if (here) this.quoted({ kind: quoteKind(here[1])!, here: true, leads: true }, '', this.i + here[0].length)
    else if (kind) this.quoted({ kind, here: false, leads: this.word === null }, '', this.i + 1)
    else if (c === '#' && (this.word === null || this.i === this.stringEnd)) this.comment('#', '\n')
    else if (two === '<#') this.comment('<#', '#>')
    else if (c === '`') this.escape()
    else if (two === '&&' || two === '||') this.endStatement(false, 2)
    else if (c === '\n' || c === ';') this.endStatement(false, 1)
    else if (c === '|') this.endStatement(true, 1)
    else if (c === '(' || c === '{') this.openGroup()
    else if (c === ')' || c === '}') this.closeGroup()
    else if (c === '>') this.redirect()
    else if (c === '&') {
      this.endWord()
      this.words.push(['&']) // the call operator, or a trailing `&` that runs it in the background
      this.i++
    } else if (c === ',') this.comma()
    else if (/\s/.test(c)) {
      this.endWord()
      this.i++
    } else {
      this.add(c)
      this.i++
    }
  }

  finish() {
    this.endStatement(false, 0)
    while (this.outer.length > 0) {
      this.restore()
      this.endStatement(false, 0)
    }
    return this.statements
  }

  // A string from i, up to its closing quote, text read so far. In "…", a backtick escapes the next character and
  // $( ) is read as a group, so its commands are read too and its quotes don't end the string. Outside a
  // here-string, a doubled quote is one quote.
  private quoted(quote: Quote, text: string, i: number) {
    const { command } = this
    while (i < command.length) {
      const c = command[i]!
      if (quote.here ? command[i - 1] === '\n' && quoteKind(c) === quote.kind && command[i + 1] === '@' : quoteKind(c) === quote.kind) {
        if (!quote.here && quoteKind(command[i + 1]) === quote.kind) {
          text += c
          i += 2
          continue
        }
        i += quote.here ? 2 : 1
        if (quote.leads) this.stringEnd = i
        break
      }
      if (quote.kind === '"' && c === '`') {
        text += command[i + 1] ?? ''
        i += 2
      } else if (quote.kind === '"' && c === '$' && command[i + 1] === '(') {
        this.add(text)
        this.i = i + 1
        this.openGroup(quote)
        return
      } else {
        text += c
        i++
      }
    }
    this.add(text)
    this.i = i
  }

  // Whether a token can start here: a new word, or one glued to what comes before it:
  // an operator ($x=@", a,@'), a cast ([string]@") or a parameter's colon (-Object:@').
  private startsToken() {
    return this.word === null || /(^|[=+,:\]])$/.test(this.word[this.word.length - 1]!)
  }

  // A comment, `#` to the line break (left to end the statement) or `<#` to `#>`.
  private comment(open: string, close: string) {
    this.endWord()
    const at = this.command.indexOf(close, this.i + open.length)
    this.i = at < 0 ? this.command.length : close === '\n' ? at : at + close.length
  }

  // An escape; before a line break it continues the line.
  private escape() {
    const isBreak = /^`\r?\n/.exec(this.command.slice(this.i, this.i + 3))
    if (isBreak) this.endWord()
    else this.add(this.command[this.i + 1] ?? '')
    this.i += isBreak ? isBreak[0].length : 2
  }

  private openGroup(resume?: Quote) {
    this.outer.push({ words: this.words, word: this.word, pipe: this.pipe, pipeline: this.pipeline, resume })
    this.words = []
    this.word = null
    this.pipe = 0
    this.pipeline = ++this.pipelines
    this.i++
  }

  private closeGroup() {
    this.endStatement(false, 1)
    if (this.outer.length > 0) {
      const { resume } = this.restore()
      this.add('$(…)')
      if (resume) this.quoted(resume, '', this.i)
    }
  }

  private restore() {
    const frame = this.outer.pop()!
    ;({ words: this.words, word: this.word, pipe: this.pipe, pipeline: this.pipeline } = frame)
    return frame
  }

  // 2>$null, *>&1, > log: a stream number before it belongs to the redirection.
  private redirect() {
    const { command } = this
    if (this.word && this.word.length === 1 && /^[\d*]$/.test(this.word[0]!)) this.word = null
    else this.endWord()
    const op = /^>>?(&\d)?/.exec(command.slice(this.i))![0]
    this.i += op.length
    if (op.includes('&') || this.isDone() || /\s/.test(command[this.i]!)) {
      this.words.push({ redirect: op.includes('&') ? 'done' : 'to-next' }) // *>&1 writes to a stream; > log to the next word
    } else {
      while (!this.isDone() && !/[\s;|&(){}]/.test(command[this.i]!)) this.i++ // >log: the file joined to it
      this.words.push({ redirect: 'done' })
    }
  }

  private comma() {
    if (!this.word) {
      const last = this.words[this.words.length - 1]
      this.word = Array.isArray(last) ? (this.words.pop() as PsWord) : ['']
    }
    this.word.push('')
    this.isListOpen = true
    this.i++
  }

  private add(text: string) {
    this.word ??= ['']
    this.word[this.word.length - 1] += text
    this.isListOpen = false
  }

  private endWord() {
    if (this.word && !this.isListOpen) {
      this.words.push(this.word)
      this.word = null
    }
  }

  // Ends a statement `length` characters long; toPipe when a pipe follows, so the next one reads its output.
  private endStatement(toPipe: boolean, length: number) {
    this.isListOpen = false
    this.endWord()
    const kept: PsWord[] = []
    for (let i = 0; i < this.words.length; i++) {
      const w = this.words[i]!
      if (!Array.isArray(w)) i += w.redirect === 'to-next' ? 1 : 0 // > log: drop the file it writes to too
      else kept.push(w)
    }
    if (kept.length > 0) this.statements.push({ words: kept, pipe: this.pipe, pipeline: this.pipeline })
    this.words = []
    this.pipe = toPipe ? this.pipe + 1 : 0
    if (!toPipe) this.pipeline = ++this.pipelines
    this.i += length
  }
}

// The command a statement runs: without the call operator (& or .), an assignment ($null = …) or a trailing &.
function psCommand(words: PsWord[]) {
  let rest = words
  if (rest.length > 2 && /^\$/.test(rest[0]!.join(',')) && /^[+\-*/]?=$/.test(rest[1]!.join(','))) rest = rest.slice(2)
  if (rest[0]?.join(',') === '&' || rest[0]?.join(',') === '.') rest = rest.slice(1)
  return rest.filter((w, i) => i === 0 || w.join(',') !== '&')
}

function slash(path: string) {
  return path.replace(/\\/g, '/')
}
