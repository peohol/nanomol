/**
 * Referansen kopijobben skiller ut OUSFARs tilpasninger mot: en ren Supabase
 * med nøyaktig de samme versjonene av Postgres, Auth og Storage som
 * produksjonen, startet i Docker på GitHubs maskin uten OUSFARs migrasjoner
 * (`docs/drift-gjenoppretting.md`, «Tilpasningene» og «Kopiene i drift»).
 *
 * Supabase oppdaterer tjenestene i produksjonen selv, så en referanse lagret
 * i repoet ville gått ut på dato og stoppet kopien. Den lages derfor på nytt
 * hver natt: versjonene leses fra produksjonen, og Supabase-CLI-en starter de
 * samme bildene (`supabase/.temp/<tjeneste>-version`, som `supabase link`
 * skriver). Finnes ikke bildet til en versjon, stopper jobben, og den
 * stopper også hvis referansen ikke har versjonene produksjonen har.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SUPABASE_CLI } from '../supabaseCli'
import { OffentligStopp } from './feil'
import { lagReferanse } from './kopi'
import type { Fingeravtrykk } from './tilpasninger'

/** Det referansen ikke trenger: bare databasen, Auth og Storage (med det de selv avhenger av) startes. */
const UTEN = 'studio,imgproxy,edge-runtime,logflare,vector,supavisor,postgres-meta,mailpit,realtime'

/**
 * En versjon slik produksjonen oppgir den (`v2.199.0`, `1.100.0`,
 * `17.6.1.166`, og med et tillegg som bildet har i navnet,
 * `v1.100.1-version.1`, `v1.112.1-node-26.15.1` fra 18.12.2026). Tillegget
 * følger semver: ledd skilt med punktum, av bokstaver, sifre og bindestrek,
 * som begynner med en bokstav eller et siffer. Alt annet stopper før noe startes.
 */
export const gyldigVersjon = (v: string) => /^v?\d+(\.\d+){1,3}(-[0-9A-Za-z][0-9A-Za-z-]*(\.[0-9A-Za-z][0-9A-Za-z-]*)*)?$/.test(v)

export function lagReferanseMedVersjoner(versjoner: { auth: string; storage: string; postgres: string }): Fingeravtrykk {
  for (const [tjeneste, v] of Object.entries(versjoner)) if (!gyldigVersjon(v)) throw new OffentligStopp(`Ukjent versjon for ${tjeneste}: «${v}».`)
  const mappe = mkdtempSync(join(tmpdir(), 'ousfar-referanse-'))
  const cli = (...a: string[]) =>
    execFileSync('npx', [...SUPABASE_CLI, ...a, '--workdir', mappe], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 })
  try {
    cli('init', '--force')
    mkdirSync(join(mappe, 'supabase/.temp'), { recursive: true })
    writeFileSync(join(mappe, 'supabase/.temp/gotrue-version'), versjoner.auth)
    writeFileSync(join(mappe, 'supabase/.temp/storage-version'), versjoner.storage)
    writeFileSync(join(mappe, 'supabase/.temp/postgres-version'), versjoner.postgres.replace(/^v/, ''))
    try {
      cli('start', '-x', UTEN)
    } catch {
      // Utskriften fra CLI-en står ikke i den offentlige loggen; versjonene sier nok til å prøve det samme lokalt.
      throw new OffentligStopp(`En ren Supabase med versjonene ${JSON.stringify(versjoner)} kunne ikke startes; finnes bildene for dem? Prøv lokalt med de samme versjonene.`)
    }
    const status = JSON.parse(cli('status', '-o', 'json')) as { DB_URL: string }
    return lagReferanse(status.DB_URL)
  } finally {
    try {
      cli('stop', '--no-backup')
    } catch {
      /* sto ikke */
    }
    rmSync(mappe, { recursive: true, force: true })
  }
}
