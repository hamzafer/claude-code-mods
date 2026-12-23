// The status line wrapper /cache-clock setup installs runs the person's own command as Claude Code does.
// Run from the repo root: node --test test/*.test.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const statusline = join(dirname(fileURLToPath(import.meta.url)), '..', 'mods/cache-clock/statusline')

test('cache-clock runs a status line written for the shell Claude Code uses', t => {
  const home = mkdtempSync(join(tmpdir(), 'cache clock é '))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  for (const name of ['cache-clock.mjs', 'render.mjs']) copyFileSync(join(statusline, name), join(home, name))
  writeFileSync(join(home, 'line.txt'), 'my own line\n')
  // ~ is the shell's to expand: sh and Git Bash on either system do, cmd.exe does not.
  writeFileSync(join(home, 'setup-0badcafe.json'), JSON.stringify({ wrapped: 'cat ~/line.txt' }))

  const run = spawnSync(process.execPath, [join(home, 'cache-clock.mjs'), '0badcafe'], {
    input: '{}',
    encoding: 'utf8',
    env: { ...process.env, HOME: home, USERPROFILE: home },
  })
  assert.equal(run.stdout, 'my own line\n', run.stderr)
})
