/**
 * «Én sannhet for bjella» som kontroll (#1077). `public.uleste_varsler()`
 * teller varslene uten å bygge lista (`public.mine_varsler()`), så de to er to
 * uttrykk for samme utvalg. Denne prøven krever at de er enige: tallet per
 * kategori skal være antallet uleste i lista, for hver bruker, og en bruker
 * lista avviser, skal tellingen avvise likt.
 *
 * Varselprøvene kjører den etter hver test (`afterEach`), så hvert forløp som
 * lager, leser, skjuler eller fjerner varsler, også prøver tellingen.
 */
import type { PGlite } from '@electric-sql/pglite'
import { expect } from 'vitest'
import { som } from './testdatabase'

type Utfall = { svar: unknown } | { feil: string | undefined }

const utfall = (db: PGlite, bruker: string, sql: string): Promise<Utfall> =>
  som(db, bruker, async (tx) => ({ svar: (await tx.query<{ svar: unknown }>(sql)).rows[0]!.svar })).catch((e: { code?: string }) => ({
    feil: e.code,
  }))

/** Antallet uleste per kategori i lista, slik tellingen skal gi det. */
function tellUleste(liste: { varsler: { kategori: string; lest_kl: string | null }[] }): Record<string, number> {
  const antall: Record<string, number> = {}
  for (const v of liste.varsler) if (v.lest_kl === null) antall[v.kategori] = (antall[v.kategori] ?? 0) + 1
  return antall
}

/** Krever at tellingen og lista er enige for hver bruker i databasen. Brukernavnet står i feilmeldingen. */
export async function forventVarselparitet(db: PGlite): Promise<void> {
  const brukere = (await db.query<{ navn: string; id: string }>('select username as navn, id from public.profiles order by 1')).rows
  for (const { navn, id: bruker } of brukere) {
    const liste = await utfall(db, bruker, 'select public.mine_varsler() as svar')
    const telling = await utfall(db, bruker, 'select public.uleste_varsler() as svar')
    if ('feil' in liste) {
      expect(telling, `${navn}: tellingen skal avvises som lista`).toEqual(liste)
    } else {
      expect(telling, `${navn}: tellingen skal være lik antallet uleste i lista`).toEqual({
        svar: tellUleste(liste.svar as Parameters<typeof tellUleste>[0]),
      })
    }
  }
}
