/**
 * En egen kopi av en ferdig oppsatt database for hver test, uten å kopiere
 * når det ikke trengs (`docs/testing.md`, «Testdatabasene»).
 *
 * En kopi tar rundt 0,7 s. Tester som bare leser, eller som ikke bruker
 * databasen i det hele tatt, etterlater kopien akkurat slik den var; da får
 * neste test den samme. Har testen skrevet noe, også i en transaksjon som ble
 * rullet tilbake, lukkes kopien og neste test får en ny. Hver test møter
 * dermed samme database som om den hadde fått sin egen.
 *
 * «Skrevet noe» avgjøres av databasen, ikke av hvordan testen ser ut:
 * - Neste transaksjonsnummer står stille bare når ingen transaksjon har
 *   skrevet (vanlige og midlertidige tabeller, radlåser, `notify`), heller
 *   ikke en som ble rullet tilbake.
 * - Sekvensene sammenlignes for seg; `nextval` alene rulles aldri tilbake.
 * - Det som hører til økten (`set`, forberedte setninger, rådgivende låser,
 *   `listen`), nullstilles med `discard all` før kopien gis videre.
 * Kan tilstanden ikke leses, for eksempel fordi testen lot en transaksjon
 * stå åpen, får neste test en ny kopi.
 *
 * Det som henger på selve databaseobjektet i testen, ser databasen ikke:
 * tilbakekall fra `db.listen` og `db.onNotification` følger kopien til neste
 * test. En test som lytter, melder seg av selv (funksjonen `listen` gir
 * tilbake) eller bruker en egen `basis.clone()`.
 */
import type { PGlite } from '@electric-sql/pglite'
import { oktinnstillinger } from './migrasjonskjoring'

const TILSTAND = /* sql */ `
  select pg_snapshot_xmax(pg_current_snapshot())::text || ':' || coalesce(
    (select md5(string_agg(coalesce(last_value::text, '-'), ',' order by schemaname, sequencename)) from pg_sequences), '') as tilstand`

export interface Testkopier {
  /** Databasen neste test skal bruke: forrige kopi når den står urørt, ellers en ny. */
  neste(): Promise<PGlite>
  /** Lukker kopien som er i bruk. */
  lukk(): Promise<void>
  /** Hvor mange kopier som er laget, og hvor mange ganger en kopi ble brukt om igjen. */
  readonly antall: { kopiert: number; gjenbrukt: number }
}

/**
 * Kopier av `grunnlag()` for testene i en fil: `db = await kopier.neste()` i
 * `beforeEach`, og `await kopier.lukk()` i `afterAll`. Kopiene får de samme
 * øktinnstillingene som grunnlaget (`set extra_float_digits = 0` fra
 * `nyDatabase`), som ellers ikke følger med en kopi.
 */
export function testkopier(grunnlag: () => PGlite): Testkopier {
  let kopi: PGlite | undefined
  let urort = ''
  let innstillinger: [string, string][] | undefined
  const antall = { kopiert: 0, gjenbrukt: 0 }

  const tilstand = async (db: PGlite) => (await db.query<{ tilstand: string }>(TILSTAND)).rows[0]!.tilstand
  const nyOkt = async (db: PGlite) => {
    innstillinger ??= await oktinnstillinger(grunnlag())
    for (const [navn, verdi] of innstillinger) await db.query('select set_config($1, $2, false)', [navn, verdi])
  }
  const erUrort = async (db: PGlite): Promise<boolean> => {
    if (db.closed) return false
    try {
      if ((await tilstand(db)) !== urort) return false
      await db.exec('discard all')
      await nyOkt(db)
      // Nullstillingen skriver selv når økten hadde midlertidige tabeller.
      return (await tilstand(db)) === urort
    } catch {
      return false
    }
  }
  const lukk = async () => {
    const gammel = kopi
    kopi = undefined
    if (gammel && !gammel.closed) await gammel.close().catch(() => undefined)
  }

  return {
    antall,
    lukk,
    async neste() {
      if (kopi && (await erUrort(kopi))) {
        antall.gjenbrukt += 1
        return kopi
      }
      // Én kopi om gangen, så minnet ikke vokser med antallet tester.
      await lukk()
      const ny = (await grunnlag().clone()) as PGlite
      await nyOkt(ny)
      urort = await tilstand(ny)
      antall.kopiert += 1
      kopi = ny
      return ny
    },
  }
}
