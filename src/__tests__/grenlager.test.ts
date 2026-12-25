/**
 * Lageret agentklienten har for `les` (`src/kuratorprotokoll/grenlager.ts`,
 * #1280). At statusen fra databasen faktisk stemmer med svaret fra `les`, og
 * endrer seg når grenen gjør det, prøves i `kurateringsgrener.test.ts`.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Agentklient } from '../kuratorprotokoll/agentklient'
import { LENGST_MS, UTEN_SPORSMAL_MS, medGrenlager, uendret } from '../kuratorprotokoll/grenlager'

type Json = Record<string, unknown>
const GREN = '11111111-1111-4111-8111-111111111111'
const ANNEN = '22222222-2222-4222-8222-222222222222'

let mappe: string
let klokke: number
let tilstand: Json
let kall: string[]
let stopp: string | null

/** Databasen med én tilstand for alle grenene; `les` svarer også med hvilket kall det var. */
const server: Agentklient = {
  async kall<T>(handling: string, data: Json = {}) {
    kall.push(handling)
    if (stopp === handling) throw new Error('Syntetisk brudd')
    if (handling === 'les') return { ...tilstand, id: data.gren, tilstandNr: kall.length } as T
    if (handling === 'status') return { ...tilstand, id: data.gren, oppdatert_kl: 'nå' } as T
    return { ok: true } as T
  },
}
const klient = (eier = 'kurator@a') => medGrenlager(server, { mappe, eier, naa: () => klokke })

beforeEach(() => {
  mappe = join(mkdtempSync(join(tmpdir(), 'grenlager-')), 'lager')
  klokke = 1_000_000
  kall = []
  stopp = null
  tilstand = { endring: 5, status: 'arbeid', revisjon: 2, runde: 1, blindfase: false, konflikt: false, aktivitet: { kl: 'a', tekst: 'b' } }
})

describe('lageret for leste grener', () => {
  it('henter en gren én gang, bruker svaret straks etterpå uten å spørre, og senere bare når statusen er den samme', async () => {
    const k = klient()
    const forste = await k.kall('les', { gren: GREN })
    klokke += UTEN_SPORSMAL_MS
    // Et nytt kall fra kommandolinjen er en ny klient med det samme lageret.
    expect(await klient().kall('les', { gren: GREN })).toEqual(forste)
    expect(kall).toEqual(['les'])
    klokke += 1
    expect(await k.kall('les', { gren: GREN })).toEqual(forste)
    expect(kall).toEqual(['les', 'status'])
    // Statusen har nettopp bekreftet svaret, så det neste halve minuttet spørres det ikke igjen.
    expect(await k.kall('les', { gren: GREN })).toEqual(forste)
    expect(kall).toEqual(['les', 'status'])
    klokke += UTEN_SPORSMAL_MS + 1
    tilstand.endring = 6
    expect(await k.kall('les', { gren: GREN })).not.toEqual(forste)
    expect(kall).toEqual(['les', 'status', 'status', 'les'])
  })

  it('bruker aldri et gammelt svar, og heller ikke når statusen mangler det som viser om grenen er uendret', async () => {
    const k = klient()
    await k.kall('les', { gren: GREN })
    klokke += LENGST_MS + 1
    await k.kall('les', { gren: GREN })
    expect(kall).toEqual(['les', 'les'])
    // Databasen før feltet kom.
    delete tilstand.konflikt
    klokke += UTEN_SPORSMAL_MS + 1
    await k.kall('les', { gren: GREN })
    expect(kall).toEqual(['les', 'les', 'status', 'les'])
  })

  it('holder grenene, revisjonene og rollene fra hverandre', async () => {
    await klient().kall('les', { gren: GREN })
    await klient().kall('les', { gren: ANNEN })
    await klient().kall('les', { gren: GREN, revisjon: 1 })
    await klient('kontrollor@a').kall('les', { gren: GREN })
    await klient('kurator@b').kall('les', { gren: GREN })
    expect(kall).toEqual(Array(5).fill('les'))
    await klient().kall('les', { revisjon: 1, gren: GREN })
    expect(kall).toHaveLength(5)
  })

  it('glemmer grenen når agenten gjør noe med den, også når svaret går tapt, men ikke når den bare leser', async () => {
    const k = klient()
    await k.kall('les', { gren: GREN })
    await k.kall('les', { gren: GREN, revisjon: 1 })
    await k.kall('les', { gren: ANNEN })
    for (const handling of ['status', 'kommentarer', 'les_dokument', 'oversikt']) await k.kall(handling, { gren: GREN })
    kall = []
    klokke += 1
    await k.kall('les', { gren: GREN })
    expect(kall).toEqual(['status'])
    stopp = 'skriv'
    await expect(k.kall('skriv', { gren: GREN })).rejects.toThrow('Syntetisk brudd')
    kall = []
    await k.kall('les', { gren: GREN })
    await k.kall('les', { gren: GREN, revisjon: 1 })
    await k.kall('les', { gren: ANNEN })
    expect(kall).toEqual(['les', 'les', 'status'])
  })

  it.each([
    ['status', { gren: GREN }],
    ['oversikt', {}],
    ['kommentarer', { gren: GREN }],
    ['les_dokument', { gren: GREN, art: 'selvtest' }],
    ['fagsider', undefined],
  ])('gir aldri den gamle teksten etter at %s kan ha vist en nyere tilstand', async (handling, data) => {
    await klient().kall('les', { gren: GREN })
    klokke += 1000
    tilstand.endring = 6
    tilstand.revisjon = 3
    await klient().kall(handling, data)
    klokke += 1000
    expect(await klient().kall('les', { gren: GREN })).toMatchObject({ endring: 6, revisjon: 3 })
    // Den nye teksten kan brukes videre uten å spørre.
    kall = []
    klokke += 1000
    expect(await klient().kall('les', { gren: GREN })).toMatchObject({ endring: 6 })
    expect(kall).toEqual([])
  })

  it('kaster det andre `les` av grenen når et nytt viser at den er endret, men ikke ellers', async () => {
    await klient().kall('les', { gren: GREN })
    await klient().kall('les', { gren: GREN, revisjon: 1 })
    await klient().kall('les', { gren: GREN })
    expect(kall).toEqual(['les', 'les'])
    tilstand.endring = 6
    await klient().kall('les', { gren: GREN, revisjon: 2 })
    expect(await klient().kall('les', { gren: GREN })).toMatchObject({ endring: 6 })
    expect(kall).toEqual(['les', 'les', 'les', 'les'])
  })

  it('spør bare én gang etter en annen lesing når grenen er uendret, og en annen rolles lesing teller ikke', async () => {
    await klient().kall('les', { gren: GREN })
    await klient('kontrollor@a').kall('status', { gren: GREN })
    kall = []
    await klient().kall('les', { gren: GREN })
    expect(kall).toEqual([])
    await klient().kall('oversikt')
    klokke += 1
    await klient().kall('les', { gren: GREN })
    await klient().kall('les', { gren: GREN })
    expect(kall).toEqual(['oversikt', 'status'])
  })

  it('bruker ikke uten å spørre et svar som var underveis mens grenen ble endret', async () => {
    let slipp!: () => void
    const vent = new Promise<void>((r) => (slipp = r))
    const treg = medGrenlager(
      {
        async kall<T>(handling: string, data?: Json) {
          const svar = await server.kall<T>(handling, data)
          await vent
          return svar
        },
      },
      { mappe, eier: 'kurator@a', naa: () => klokke },
    )
    const underveis = treg.kall('les', { gren: GREN })
    klokke += 1000
    tilstand.endring = 6
    await klient().kall('skriv', { gren: GREN })
    slipp()
    await underveis
    klokke += 1000
    expect(await klient().kall('les', { gren: GREN })).toMatchObject({ endring: 6 })
  })

  it('kaster svarene når merket ikke lar seg sette', async () => {
    await klient().kall('les', { gren: GREN })
    // En mappe med noe i kan ikke byttes ut med en fil.
    await klient().kall('oversikt')
    const merke = readdirSync(mappe).find((f) => f.endsWith('.merke'))!
    rmSync(join(mappe, merke))
    mkdirSync(join(mappe, merke, 'noe'), { recursive: true })
    tilstand.endring = 6
    await klient().kall('oversikt')
    expect(await klient().kall('les', { gren: GREN })).toMatchObject({ endring: 6 })
  })

  it('lar ikke for gamle svar bli liggende', async () => {
    await klient().kall('les', { gren: GREN })
    const [gammel] = readdirSync(mappe)
    const forLengeSiden = new Date(Date.now() - LENGST_MS - 60_000)
    utimesSync(join(mappe, gammel!), forLengeSiden, forLengeSiden)
    await klient().kall('les', { gren: ANNEN })
    expect(readdirSync(mappe)).toHaveLength(1)
    expect(readdirSync(mappe)).not.toContain(gammel)
  })

  it('lagrer bare for brukeren selv, og henter grenen som før når lageret ikke virker', async () => {
    const k = klient()
    await k.kall('les', { gren: GREN })
    const filer = readdirSync(mappe)
    expect(filer).toHaveLength(1)
    expect(statSync(mappe).mode & 0o777).toBe(0o700)
    expect(statSync(join(mappe, filer[0]!)).mode & 0o777).toBe(0o600)
    writeFileSync(join(mappe, filer[0]!), 'ikke json')
    await k.kall('les', { gren: GREN })
    expect(kall).toEqual(['les', 'les'])

    const opptatt = join(mappe, 'en-fil')
    writeFileSync(opptatt, '')
    const uten = medGrenlager(server, { mappe: join(opptatt, 'under'), eier: 'x', naa: () => klokke })
    await uten.kall('les', { gren: GREN })
    await uten.kall('les', { gren: GREN })
    expect(kall).toHaveLength(4)
    expect(existsSync(join(opptatt, 'under'))).toBe(false)
  })

  it('lagrer ikke en feil, og et kall uten gren går rett gjennom', async () => {
    const k = klient()
    stopp = 'les'
    await expect(k.kall('les', { gren: GREN })).rejects.toThrow('Syntetisk brudd')
    stopp = null
    await k.kall('les', { gren: GREN })
    await k.kall('les')
    await k.kall('oversikt')
    expect(kall).toEqual(['les', 'les', 'les', 'oversikt'])
  })
})

describe('sammenligningen med statusen', () => {
  it('ser hvert kjennetegn, også når et felt kommer til eller blir borte, men ikke rekkefølgen på feltene', () => {
    const svar = { ...tilstand, id: GREN }
    expect(uendret(svar, tilstand)).toBe(true)
    expect(uendret(svar, { ...tilstand, aktivitet: { tekst: 'b', kl: 'a' } })).toBe(true)
    for (const [felt, verdi] of Object.entries({ endring: 6, status: 'retting', revisjon: 3, runde: 2, blindfase: true, konflikt: true, aktivitet: { kl: 'c', tekst: 'b' } })) {
      expect(uendret(svar, { ...tilstand, [felt]: verdi }), felt).toBe(false)
    }
    expect(uendret(svar, { ...tilstand, aktivitet: undefined })).toBe(false)
    const { aktivitet: _, ...uten } = tilstand
    expect(uendret(uten, tilstand)).toBe(false)
    expect(uendret(uten, { ...uten, aktivitet: null })).toBe(true)
  })
})
