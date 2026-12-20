/**
 * Feilene fra Personals kall mot databasen, slik brukeren får se dem (#1110,
 * A4-01): et nettbrudd og en utløpt innlogging gir norsk tekst, aldri
 * nettleserens eller data-API-ets egen («TypeError: Failed to fetch», «JWT
 * expired»), og databasens egne meldinger vises som før.
 */
import { describe, expect, it } from 'vitest'
import { UVENTET_FEIL } from '../../auth/databasefeil'
import { tilAktivitetsfeil } from '../../personal/aktiviteter/api'
import { FinnesIkke, tilPersonalfeil } from '../../personal/grunnlag'
import { Kalenderfeil, tilKalenderfeil } from '../../personal/kalender/api'
import { Brutt, KALLBRUDD, feiltekst, kallbrudd, lagringsfeiltekst, lesbarKallfeil } from '../../personal/kallfeil'

/** Slik klientbiblioteket gjengir at kallet ikke kom fram, i de tre nettleserne. */
const NETTBRUDD = [
  { message: 'TypeError: Failed to fetch', details: 'TypeError: Failed to fetch\n    at syntetisk', hint: '', code: '' },
  { message: 'TypeError: NetworkError when attempting to fetch resource.', details: '', hint: '', code: '' },
  { message: 'TypeError: Load failed', details: '', hint: '', code: '' },
  { message: 'AbortError: The operation was aborted.', details: '', hint: '', code: '' },
  { message: 'Failed to fetch' },
]
/** Slik data-API-et svarer (401) når tilgangstokenet er utløpt eller ugyldig. */
const UTLOGGET = [
  { code: 'PGRST301', message: 'JWT expired' },
  { code: 'PGRST303', message: 'JWT expired' },
  { code: 'PGRST302', message: 'Anonymous access is disabled' },
  { message: 'JWT expired' },
]
/** Kodene Personals funksjoner i databasen gir meldingene sine med. */
const DATABASEKODER = ['22023', '42501', 'PT409', 'PT412', 'PT428', '23514', '23P01', '23503', 'P0001', '55000', '25001']
const TEKNISK = /TypeError|fetch|JWT|NetworkError|AbortError|Load failed/i

const oversettere = { tilKalenderfeil, tilAktivitetsfeil, tilPersonalfeil, lesbarKallfeil }

describe('feilene fra Personals kall', () => {
  it.each(Object.entries(oversettere))('%s: nettbrudd og utløpt innlogging gir norsk tekst uten tekniske ord', (_navn, oversett) => {
    for (const feil of NETTBRUDD) {
      const e = oversett(feil)
      expect(e).toBeInstanceOf(Brutt)
      expect((e as Brutt).brudd).toBe('nett')
      expect(e.message).toBe(KALLBRUDD.nett.generelt)
      expect(lagringsfeiltekst(e)).toBe(KALLBRUDD.nett.lagring)
    }
    for (const feil of UTLOGGET) {
      const e = oversett(feil)
      expect((e as Brutt).brudd).toBe('utlogget')
      expect(e.message).toBe(KALLBRUDD.utlogget.generelt)
      expect(lagringsfeiltekst(e)).toBe(KALLBRUDD.utlogget.lagring)
    }
    for (const tekst of Object.values(KALLBRUDD).flatMap((t) => [t.generelt, t.lagring])) expect(tekst).not.toMatch(TEKNISK)
  })

  it('et brudd er ingen konflikt og ingen avvisning, så ingenting hentes på nytt eller låses for det', () => {
    for (const feil of [...NETTBRUDD, ...UTLOGGET]) {
      expect(tilKalenderfeil(feil)).not.toBeInstanceOf(Kalenderfeil)
      expect(tilPersonalfeil(feil)).not.toBeInstanceOf(FinnesIkke)
    }
  })

  it('databasens meldinger vises som før, med konflikten, antallet udekkede og koden', () => {
    for (const code of DATABASEKODER) {
      const melding = 'Vakt 1 er tildelt flere enn bemanningen tillater.'
      expect(kallbrudd({ code, message: melding })).toBeNull()
      expect(feiltekst({ code, message: melding })).toBe(melding)
      const e = tilKalenderfeil({ code, message: melding, details: '{"udekket": 2}' }) as Kalenderfeil
      expect(e).toBeInstanceOf(Kalenderfeil)
      expect([e.message, e.konflikt, e.udekket, e.kode]).toEqual([melding, code === 'PT409', code === 'PT428' ? 2 : undefined, code])
      expect(lagringsfeiltekst(e)).toBe(melding)
      expect(tilAktivitetsfeil({ code, message: melding }).message).toBe(melding)
    }
    expect(tilKalenderfeil({ code: 'P0002', message: 'Finnes ikke.' })).toBeInstanceOf(FinnesIkke)
    expect(tilAktivitetsfeil({ code: 'P0002', message: 'Finnes ikke.' }).message).toBe('Aktivitetene er ikke lenger tilgjengelige.')
    expect(tilPersonalfeil({ code: '42501', message: 'Ingen tilgang.' })).toBeInstanceOf(FinnesIkke)
  })

  it('det som ikke er skrevet for brukeren, gir den generelle meldingen med koden: Postgres’ egne meldinger og data-API-ets', () => {
    expect(feiltekst({ code: '42703', message: 'column "x" does not exist' })).toBe(`${UVENTET_FEIL} Teknisk feil: 42703 column "x" does not exist`)
    // Stor forbokstav er ikke nok når koden ikke er databasens.
    const api = { code: 'PGRST202', message: 'Could not find the function public.syntetisk in the schema cache' }
    expect(kallbrudd(api)).toBeNull()
    expect(feiltekst(api)).toBe(`${UVENTET_FEIL} Teknisk feil: PGRST202 ${api.message}`)
    expect(tilKalenderfeil(api).message).toBe(feiltekst(api))
  })
})
