/**
 * Forløpssimulatoren: krymper et lagret spor (`spor-<frø>.json` i utdatamappen) til
 * det minste forløpet som bryter den samme egenskapen, også når bruddet er på
 * en lesekontroll (L1–L7). Sporet krympes bare når `FORLOP_KRYMP=<frø>` er satt:
 *
 *   FORLOP_KRYMP=11 npx vitest run src/__tests__/personal/forlopssimulator-krymp.db.test.ts
 *
 * Resultatet skrives til `krympet-<frø>.json` samme sted (`forlopssimulator/utdata.ts`).
 * Uten variabelen går bare den lille prøven av krymperen selv.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { krymp } from './forlopssimulator/krymper'
import { medLesekontroller } from './forlopssimulator/lesemodeller'
import { registrerLesekontroll, spillAv } from './forlopssimulator/simulator'
import type { Brudd, Hendelse } from './forlopssimulator/typer'
import { krympetfil, sporfil, utfil } from './forlopssimulator/utdata'
import type { Navn } from './forlopssimulator/verden'

medLesekontroller()

afterAll(() => {
  vi.useRealTimers()
})

const fro = process.env.FORLOP_KRYMP
it.skipIf(!fro)('krymper sporet', async () => {
  const fil = sporfil(fro!)
  if (!existsSync(fil)) throw new Error(`Fant ikke ${fil}`)
  const spor = JSON.parse(readFileSync(fil, 'utf8')) as { start?: string; lesHver?: number; brudd: Brudd | null; hendelser: Hendelse[] }
  if (!spor.brudd) throw new Error('Sporet har ikke noe brudd.')
  const linjer: string[] = []
  const k = await krymp(spor.hendelser, spor.brudd, { start: spor.start, lesHver: spor.lesHver }, Number(process.env.FORLOP_KRYMP_MAKS ?? 300), (t, hendelser) => {
    // Skrives underveis, så et avbrutt arbeid ikke er tapt.
    linjer.push(t)
    writeFileSync(utfil(`krymp-logg-${fro}.txt`), linjer.join('\n'))
    writeFileSync(krympetfil(fro!), JSON.stringify({ egenskap: spor.brudd!.egenskap, start: spor.start, uferdig: true, hendelser }, null, 1))
  })
  writeFileSync(krympetfil(fro!), JSON.stringify({ egenskap: spor.brudd.egenskap, start: spor.start, avspillinger: k.avspillinger, brudd: k.resultat.brudd, hendelser: k.hendelser, steg: k.resultat.steg }, null, 1))
}, 3_600_000)

const status = (hvem: Navn, dato: string, status: string): Hendelse => ({ t: 'status', hvem, m: hvem, dato, form: 'legg', status, nr: 0 })
const hjemme = status('kari', '2027-01-13', 'hjemmekontor')

describe.skipIf(!!fro)('krymperen', () => {
  it('finner det minste forløpet, også for et brudd på en lesekontroll', async () => {
    // En lesekontroll bare for prøven: i tredje runde «brytes» den når noen har Hjemmekontor.
    const egenskap = 'LX prøvekontroll for krymperen'
    registrerLesekontroll(egenskap, async (_v, b, _navn, runde) => (runde === 3 && b.oppforinger.some((r) => r.status === 'hjemmekontor') ? [{ egenskap, melding: `runde ${runde}` }] : []))
    const hendelser = [status('ola', '2027-01-12', 'forskning'), hjemme, status('nina', '2027-01-14', 'forskning'), status('tor', '2027-01-15', 'forskning')]
    // Lest etter hvert steg: bruddet kommer i tredje runde, etter den tredje hendelsen.
    const r = await spillAv(hendelser, { lesHver: 1 })
    expect(r.brudd).toMatchObject({ egenskap, runde: 3, steg: 3 })
    const k = await krymp(hendelser, r.brudd!)
    expect(k.hendelser).toEqual([hjemme])
    expect(k.resultat.brudd).toMatchObject({ egenskap, runde: 3 })
  }, 300_000)

  it('gir bruddet igjen når lesingen sto mellom de to i en samtidig hendelse', async () => {
    // «Brytes» bare mens Kari har Hjemmekontor og Nina ennå ikke har Forskning: etter den første av de to samtidige.
    const egenskap = 'LY prøvekontroll for krymperen'
    registrerLesekontroll(egenskap, async (_v, b) => (b.oppforinger.some((r) => r.status === 'hjemmekontor') && !b.oppforinger.some((r) => r.status === 'forskning') ? [{ egenskap, melding: 'mellom de to' }] : []))
    const hendelser: Hendelse[] = [status('ola', '2027-01-12', 'kurs'), { t: 'samtidig', a: hjemme, b: status('nina', '2027-01-14', 'forskning') }]
    const r = await spillAv(hendelser, { lesHver: 2 })
    expect(r.brudd).toMatchObject({ egenskap, runde: 1, steg: 2 })
    // Med bare den avsluttende lesingen er Ninas Forskning lagret, og bruddet uteblir: krymperen leser da som forløpet gjorde.
    expect((await spillAv(hendelser, { lesTilSlutt: 1 })).brudd).toBeNull()
    const k = await krymp(hendelser, r.brudd!, { lesHver: 2 })
    expect(k.resultat.brudd).toMatchObject({ egenskap, runde: 1, steg: 2 })
    expect(k.hendelser).toEqual(hendelser)
  }, 300_000)
})
