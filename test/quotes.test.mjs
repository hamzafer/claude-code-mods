// The git guards read quotes the same way: each ships hooks/quotes.ts, a copy of shared/quotes.ts.
// Run from the repo root: node --test test/*.test.mjs
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const canonical = readFileSync(join(root, 'shared/quotes.ts'), 'utf8')
const copyOf = mod => join(root, 'mods', mod, 'hooks/quotes.ts')
const guards = ['rulebook-guard', 'secret-guard']

test('every git guard has a copy of the quote reader', () => {
  const missing = guards.filter(mod => !existsSync(copyOf(mod)))
  assert.deepEqual(missing, [], `git guards without hooks/quotes.ts (copy shared/quotes.ts): ${missing.join(', ')}`)
})

test('every copy of the quote reader matches shared/quotes.ts', () => {
  for (const mod of readdirSync(join(root, 'mods')).filter(mod => existsSync(copyOf(mod)))) {
    assert.ok(readFileSync(copyOf(mod), 'utf8') === canonical, `mods/${mod}/hooks/quotes.ts differs from shared/quotes.ts: copy it over again`)
  }
})
