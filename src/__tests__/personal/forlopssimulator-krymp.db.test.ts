/**
 * Forløpssimulatoren: krymper et lagret spor (`spor-<frø>.json` i utdatamappen) til
 * det minste forløpet som bryter den samme egenskapen. Kjører bare når
 * `FORLOP_KRYMP=<frø>` er satt:
 *
 *   FORLOP_KRYMP=11 npx vitest run src/__tests__/personal/forlopssimulator-krymp.db.test.ts
 *
 * Resultatet skrives til `krympet-<frø>.json` samme sted (`forlopssimulator/utdata.ts`).
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { afterAll, it, vi } from 'vitest'
import { krymp } from './forlopssimulator/krymper'
import type { Hendelse } from './forlopssimulator/typer'
import { krympetfil, sporfil, utfil } from './forlopssimulator/utdata'

afterAll(() => {
  vi.useRealTimers()
})

const fro = process.env.FORLOP_KRYMP
it.skipIf(!fro)('krymper sporet', async () => {
  const fil = sporfil(fro!)
  if (!existsSync(fil)) throw new Error(`Fant ikke ${fil}`)
  const spor = JSON.parse(readFileSync(fil, 'utf8')) as { start?: string; brudd: { egenskap: string } | null; hendelser: Hendelse[] }
  if (!spor.brudd) throw new Error('Sporet har ikke noe brudd.')
  const linjer: string[] = []
  const k = await krymp(spor.hendelser, spor.brudd.egenskap, { start: spor.start }, Number(process.env.FORLOP_KRYMP_MAKS ?? 300), (t, hendelser) => {
    // Skrives underveis, så et avbrutt arbeid ikke er tapt.
    linjer.push(t)
    writeFileSync(utfil(`krymp-logg-${fro}.txt`), linjer.join('\n'))
    writeFileSync(krympetfil(fro!), JSON.stringify({ egenskap: spor.brudd!.egenskap, start: spor.start, uferdig: true, hendelser }, null, 1))
  })
  writeFileSync(krympetfil(fro!), JSON.stringify({ egenskap: spor.brudd.egenskap, start: spor.start, avspillinger: k.avspillinger, brudd: k.resultat.brudd, hendelser: k.hendelser, steg: k.resultat.steg }, null, 1))
}, 3_600_000)
