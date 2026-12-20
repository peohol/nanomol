/**
 * Forløpssimulatoren: realistiske, langvarige hendelsesforløp mot personalkalenderens
 * ekte database, med egenskapene kontrollert etter hvert steg. Simulatoren og
 * bruksanvisningen står i `forlopssimulator/simulator.ts`.
 *
 * - **Rask variant (alltid):** noen få faste frø, under ett minutt.
 *     npx vitest run src/__tests__/personal/forlopssimulator.db.test.ts
 * - **Tung kjøring:** `FORLOP_KORTE=<antall korte forløp>` (hvert
 *   `FORLOP_STEG`, standard 150), `FORLOP_LANGE=<antall lange>` (hvert
 *   `FORLOP_LANGE_STEG`, standard 3000, med tidssprang så de går gjennom
 *   sommeren, jula, årsskiftet og skuddårsdagen 2028), fra frøet
 *   `FORLOP_FRA` (standard 1000). Ett forløp om gangen.
 *     FORLOP_KORTE=300 FORLOP_LANGE=3 npx vitest run src/__tests__/personal/forlopssimulator.db.test.ts
 * - **Tidligere funn:** `FORLOP_TIDLIGERE=1` spiller av frøene som har funnet
 *   noe før (`TIDLIGERE` under), ca. fire minutter. Kjøres når simulatoren
 *   eller det den prøver, er endret.
 * - **Ett frø på nytt:** `FORLOP_FRO=<frø>` (med `FORLOP_STEG`, og
 *   `FORLOP_START=<ISO-tidspunkt>`, `FORLOP_TIDSSPRANG` når forløpet hadde det).
 *
 * Resultatene (ett JSON-objekt per forløp) legges til i `forlop.jsonl`, og
 * sporet til et forløp med brudd i `spor-<frø>.json` (krympes med
 * `forlopssimulator-krymp.db.test.ts`), i mappen `forlopssimulator/utdata.ts`
 * peker på (systemets mappe for midlertidige filer, eller `FORLOP_UT`).
 */
import { appendFileSync, writeFileSync } from 'node:fs'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { medLesekontroller } from './forlopssimulator/lesemodeller'
import { kjorForlop, oppsummer, type Valg } from './forlopssimulator/simulator'
import type { Forlopsresultat } from './forlopssimulator/typer'
import { sporfil, utfil } from './forlopssimulator/utdata'

medLesekontroller()

afterAll(() => {
  vi.useRealTimers()
})

/** Startdatoene de korte forløpene veksler mellom: vanlige uker, før påske (28.3.2027), 17. mai, sommeren, jula og årsskiftet, og skuddårsdagen 2028. */
export const STARTER = [
  '2027-01-04T07:00:00.000Z', '2027-03-15T07:00:00.000Z', '2027-05-10T06:00:00.000Z', '2027-06-14T06:00:00.000Z', '2027-07-12T06:00:00.000Z',
  '2027-10-18T06:00:00.000Z', '2027-12-13T07:00:00.000Z', '2027-12-27T07:00:00.000Z', '2028-02-21T07:00:00.000Z', '2028-03-27T06:00:00.000Z',
]

/**
 * Frøene simulatoren har stoppet på før (revisjonen #1072, rapport A3, og #1113). Feilene i systemet er rettet (blant
 * annet #1109 og #1145), og simulatorens egne kontroller der det var de som tok feil. Alle skal gå uten brudd.
 */
const TIDLIGERE = [1016, 1028, 2002, 2006, 2008, 2009, 2011, 2012, 2018]

const tall = (navn: string, standard: number) => (process.env[navn] ? Number(process.env[navn]) : standard)

function lagre(r: Forlopsresultat, valg: Valg, ms: number): void {
  appendFileSync(
    utfil('forlop.jsonl'),
    JSON.stringify({ fro: r.fro, start: valg.start, antall: valg.antall, tidssprang: valg.tidssprang, steg: r.steg.length, fra: r.steg[0]?.kl, til: r.steg.at(-1)?.kl, brudd: r.brudd, provd: r.provd, utfall: r.utfall, observasjoner: r.observasjoner, registreringer: r.sluttbilde.oppforinger.length, ms: Math.round(ms) }) + '\n',
  )
  if (r.brudd) writeFileSync(sporfil(r.fro), JSON.stringify({ fro: r.fro, start: valg.start, tidssprang: valg.tidssprang, lesHver: valg.lesHver, brudd: r.brudd, hendelser: r.hendelser, steg: r.steg }, null, 1))
}

async function kjor(valg: Valg): Promise<Forlopsresultat> {
  const t0 = performance.now()
  const r = await kjorForlop(valg)
  lagre(r, valg, performance.now() - t0)
  return r
}

const ettFro = process.env.FORLOP_FRO
const korte = tall('FORLOP_KORTE', 0)
const lange = tall('FORLOP_LANGE', 0)
const tidligere = process.env.FORLOP_TIDLIGERE ? TIDLIGERE : []
const tung = korte > 0 || lange > 0 || tidligere.length > 0

describe.skipIf(!!ettFro || tung)('Forløpssimulatoren: den raske varianten (faste frø)', () => {
  // Tre korte forløp fra ulike tider på året; til sammen under ett minutt.
  it.each([
    [7, STARTER[0]!],
    [8, STARTER[4]!],
    [9, STARTER[7]!],
  ])('frø %i fra %s holder alle egenskapene', async (fro, start) => {
    const r = await kjor({ fro, antall: 45, start, lesHver: 15 })
    expect(r.brudd, oppsummer(r)).toBeNull()
  }, 120_000)
})

describe.skipIf(!ettFro)('Forløpssimulatoren: ett frø på nytt', () => {
  it(`frø ${ettFro}`, async () => {
    const lesHver = tall('FORLOP_LES', 10)
    const r = await kjor({ fro: Number(ettFro), antall: tall('FORLOP_STEG', 150), start: process.env.FORLOP_START, lesHver, ...(process.env.FORLOP_TIDSSPRANG ? { tidssprang: Number(process.env.FORLOP_TIDSSPRANG) } : {}) })
    writeFileSync(sporfil(r.fro), JSON.stringify({ fro: r.fro, start: process.env.FORLOP_START, lesHver, brudd: r.brudd, hendelser: r.hendelser, steg: r.steg }, null, 1))
    expect(r.brudd, oppsummer(r)).toBeNull()
  }, 3_600_000)
})

describe.skipIf(!!ettFro || !tung)('Forløpssimulatoren: den tunge kjøringen', () => {
  it(`${tidligere.length} tidligere funn, ${korte} korte og ${lange} lange forløp`, async () => {
    const fra = tall('FORLOP_FRA', 1000)
    const brudd: string[] = []
    for (const fro of [...tidligere, ...Array.from({ length: korte }, (_, i) => fra + i)]) {
      const r = await kjor({ fro, antall: tall('FORLOP_STEG', 150), start: STARTER[fro % STARTER.length]!, lesHver: 10 })
      if (r.brudd) brudd.push(oppsummer(r).slice(0, 600))
    }
    for (let i = 0; i < lange; i++) {
      // Lange forløp: tiden går oftere, så de kommer gjennom et helt arbeidsår (sommeren, jula, årsskiftet, skuddårsdagen 2028).
      const r = await kjor({ fro: fra + 100_000 + i, antall: tall('FORLOP_LANGE_STEG', 3000), start: STARTER[0]!, tidssprang: 0.16, lesHver: 25 })
      if (r.brudd) brudd.push(oppsummer(r).slice(0, 600))
    }
    writeFileSync(utfil('siste-tunge.txt'), brudd.join('\n\n') || 'ingen brudd')
    expect(brudd).toEqual([])
  }, 7_200_000)
})
