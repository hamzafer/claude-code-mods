// What the Bash and PowerShell readers share: what they find, and the checks both make.
import type { HeldCommand } from '../types'

// fromPipe: the paths come down a pipeline (`Get-ChildItem | Remove-Item -Recurse`), so none are named.
export type Risk = { risk: HeldCommand['risk']; cwd?: string; targets?: string[]; hasQuotes?: boolean; fromPipe?: boolean }

export const MIGRATION =
  /\b(prisma\s+(migrate|db\s+push)|supabase\s+(db\s+(reset|push)|migration\s+up)|drizzle-kit\s+(push|migrate)|knex\s+migrate|sequelize(-cli)?\s+db:migrate|rails\s+db:(migrate|reset|drop)|alembic\s+(upgrade|downgrade)|typeorm\s+migration:run)\b/

// Whether a git command's words force a push: -f (also among short flags, -fu), --force, --force-with-lease
// (or a prefix git accepts, --force-w), or a +refspec. --force-if-includes alone forces nothing.
export function isForcePush(words: string[]) {
  const at = words.indexOf('push')
  if (at === -1) return false
  return words.slice(at + 1).some(w => shortFlags(w).includes('f') || w === '--force' || /^--force-w[a-z-]*(=|$)/.test(w) || w.startsWith('+'))
}

// The letters of a short-flag word (-fu is f and u). git push's -o takes a value, so -ofoo is -o foo.
function shortFlags(word: string) {
  return /^-[^-]/.test(word) ? word.slice(1).split('o')[0]! : ''
}
