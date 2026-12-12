/**
 * De endrede filene kontrollomfanget vurderes ut fra (`docs/testing.md`): alt
 * mellom grunnen (felles stamfar med `HEAD`) og arbeidskopien, også filer som
 * ikke er lagt til i Git ennå. Uten omdøpinger, så en flyttet fil teller under
 * begge navnene. Navnene leses NUL-separert (`-z`), så Git aldri setter
 * filnavn med æ, ø, å eller mellomrom i anførselstegn.
 */
import { execFileSync } from 'node:child_process'

export function endredeFiler(rot: string, grunn: string): string[] {
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: rot, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] })
  const navn = (tekst: string) => tekst.split('\0').filter(Boolean)
  const stamfar = git('merge-base', grunn, 'HEAD').trim()
  return [
    ...new Set([
      ...navn(git('diff', '-z', '--name-only', '--no-renames', stamfar)),
      ...navn(git('ls-files', '-z', '--others', '--exclude-standard')),
    ]),
  ].sort()
}
