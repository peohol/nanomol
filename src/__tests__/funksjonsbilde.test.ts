/**
 * Øyeblikksbildet av databasefunksjonene i `supabase/funksjoner/` stemmer med
 * migrasjonene (#1116, docs/migrasjoner.md, «Øyeblikksbildet av
 * funksjonene»): en PR som endrer en funksjon, viser endringen der, og bildet
 * kan ikke komme ut av takt uten at denne testen feiler.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BILDEKOMMANDO, BILDEMAPPE, funksjonsbilde } from '../drift/funksjonsbilde'
import { grunnlagsdatabase, nyDatabase } from './hjelp/testdatabase'

const ROT = resolve(__dirname, '../..')

/** Den første linjen der de to tekstene skiller seg, for meldingen. */
function forsteForskjell(a: string, b: string): string {
  const x = a.split('\n')
  const y = b.split('\n')
  for (let i = 0; i < Math.max(x.length, y.length); i++)
    if (x[i] !== y[i]) return `linje ${i + 1}: «${(x[i] ?? '(slutt)').slice(0, 120)}» ≠ «${(y[i] ?? '(slutt)').slice(0, 120)}»`
  return 'ingen'
}

describe('øyeblikksbildet av databasefunksjonene', () => {
  it(`stemmer med migrasjonene (ellers: ${BILDEKOMMANDO})`, async () => {
    const db = await nyDatabase()
    const grunnlag = await grunnlagsdatabase()
    try {
      const bilde = await funksjonsbilde(db, grunnlag)
      const mappe = resolve(ROT, BILDEMAPPE)
      const iRepoet = readdirSync(mappe).filter((f) => f.endsWith('.sql'))
      const avvik: string[] = []
      for (const fil of iRepoet) if (!bilde.has(fil)) avvik.push(`${fil} har ingen funksjoner lenger`)
      for (const [fil, innhold] of bilde) {
        if (!iRepoet.includes(fil)) {
          avvik.push(`${fil} mangler`)
          continue
        }
        const lagret = readFileSync(resolve(mappe, fil), 'utf8')
        if (lagret !== innhold) avvik.push(`${fil} er utdatert, ${forsteForskjell(lagret, innhold)}`)
      }
      expect(avvik, `${BILDEMAPPE} stemmer ikke med migrasjonene. Kjør \`${BILDEKOMMANDO}\` og ta med endringen.`).toEqual([])
    } finally {
      await Promise.all([db.close(), grunnlag.close()])
    }
  })

  it('har hver funksjon én gang, med skjemaet foran navnet', async () => {
    const db = await nyDatabase()
    const grunnlag = await grunnlagsdatabase()
    try {
      for (const [fil, innhold] of await funksjonsbilde(db, grunnlag)) {
        const skjema = fil.replace(/\.sql$/, '')
        const hoder = innhold.match(/^CREATE OR REPLACE (FUNCTION|PROCEDURE) .*$/gm) ?? []
        expect(hoder.length, fil).toBeGreaterThan(0)
        expect(hoder.filter((h) => !h.includes(` ${skjema}.`)), fil).toEqual([])
        expect(new Set(hoder).size, fil).toBe(hoder.length)
      }
    } finally {
      await Promise.all([db.close(), grunnlag.close()])
    }
  })
})
