/**
 * Det modulen for benzoylekgonin i urin gjør med inndataene før profilene
 * vurderes (docs/benzoylekgonin-urin.md): feltene, kvotienten, datoene,
 * korreksjonen for måleusikkerheten, skjemaet tatt vare på over en
 * oppdatering, og kontrollen av modellen. Vurderingen med de fem profilene
 * prøves i `beUrinProfiler.test.ts`.
 */
import { describe, expect, it } from 'vitest'
import { lesBeUrinModellsvar, tilBeUrinModell, validerBeUrinProfilmodell, type BeUrinProfilmodell } from '../beUrinModell'
import {
  erGyldigDato,
  feltfeil,
  korrigertRatio,
  kvotient,
  lesBeUrinInndata,
  lesBevartBeUrinInndata,
  logSd,
  tomBeUrinInndata,
  type BeUrinInndata,
  type BeUrinLesteInndata,
  type BeUrinProve,
} from '../beUrinMotor'
import { PROFILMODELL, godkjentProfilmodell } from './hjelp/beUrinTestmodell'

const MODELL = godkjentProfilmodell()

const prove = (benzoylekgonin: number | string, dato: string, kreatinin: number | string = 1): BeUrinProve => ({
  benzoylekgonin: String(benzoylekgonin),
  kreatinin: String(kreatinin),
  dato,
})

function inndata(
  forrige: BeUrinProve,
  denne: BeUrinProve,
  margin = 0.5,
  tillegg: Partial<BeUrinInndata> = {},
): BeUrinInndata {
  return { ...tomBeUrinInndata(MODELL), forrige, denne, sikkerhetsmargin: margin, ...tillegg }
}

const les = (inn: BeUrinInndata) => lesBeUrinInndata(inn, MODELL)

function lest(r: BeUrinLesteInndata) {
  if (r.type !== 'lest') throw new Error(`Ventet prøvene, fikk: ${r.feil.join(' ')}`)
  return r
}

/** Det som er galt utover feltene; tom når skjemaet bare ikke er ferdig utfylt. */
function mangler(r: BeUrinLesteInndata): string[] {
  if (r.type !== 'mangler') throw new Error('Ventet mangler')
  return r.feil
}

describe('Q og datoene', () => {
  it('regnes som kvotientfaktor · BE / kreatinin, med komma eller punktum', () => {
    expect(kvotient(prove('12,5', '2026-01-01', '2.5'), MODELL)).toBe(5)
    expect(kvotient(prove('12,5', '2026-01-01', '2.5'), godkjentProfilmodell({ kvotientfaktor: 2 }))).toBe(10)
    expect(kvotient(prove('0', '2026-01-01'), MODELL)).toBeNull()
    expect(kvotient(prove('3', '2026-01-01', '0'), MODELL)).toBeNull()
  })

  it('teller kalenderdøgn også over sommertid og vintertid', () => {
    for (const [fra, til] of [
      ['2026-03-28', '2026-03-30'],
      ['2026-10-24', '2026-10-26'],
    ]) {
      expect(lest(les(inndata(prove(10, fra!), prove(5, til!)))).dager).toBe(2)
    }
  })

  it('godtar bare ekte datoer', () => {
    expect(erGyldigDato('2026-02-28')).toBe(true)
    expect(erGyldigDato('2028-02-29')).toBe(true)
    for (const d of ['2026-02-30', '2026-13-01', '26-01-01', 'i går', '']) expect(erGyldigDato(d)).toBe(false)
  })
})

describe('det som mangler eller er ugyldig', () => {
  const gyldig = () => inndata(prove(10, '2026-01-01'), prove(5, '2026-01-04'))

  it('gir ingen prøver, og ingen liste over det som mangler, før alt er fylt inn', () => {
    expect(mangler(les(tomBeUrinInndata(MODELL)))).toEqual([])
    expect(mangler(les({ ...gyldig(), denne: prove(5, '') }))).toEqual([])
  })

  it('vurderer ikke benzoylekgonin 0 eller ikke kvantifisert, og imputerer ingenting', () => {
    for (const verdi of ['0', '0,0', '-1']) {
      const inn = { ...gyldig(), forrige: prove(verdi, '2026-01-01') }
      expect(mangler(les(inn))).toEqual([])
      expect(feltfeil(inn.forrige, 'benzoylekgonin')).toBe('Må være kvantifisert og over 0.')
    }
  })

  it('sier kort ved feltet hva som er galt, og ingenting om et tomt eller gyldig felt', () => {
    const p = (benzoylekgonin: string, kreatinin: string, dato: string): BeUrinProve => ({ benzoylekgonin, kreatinin, dato })
    expect(feltfeil(p('', '', ''), 'benzoylekgonin')).toBeNull()
    expect(feltfeil(p(' ', '', ''), 'kreatinin')).toBeNull()
    expect(feltfeil(p('', '', ''), 'dato')).toBeNull()
    expect(feltfeil(p('1,5', '0.2', '2026-01-01'), 'benzoylekgonin')).toBeNull()
    expect(feltfeil(p('1,5', '0.2', '2026-01-01'), 'kreatinin')).toBeNull()
    expect(feltfeil(p('1,5', '0.2', '2026-01-01'), 'dato')).toBeNull()
    expect(feltfeil(p('abc', '', ''), 'benzoylekgonin')).toBe('Må være et tall.')
    expect(feltfeil(p('', '0', ''), 'kreatinin')).toBe('Må være over 0.')
    expect(feltfeil(p('', 'x', ''), 'kreatinin')).toBe('Må være et tall.')
    expect(feltfeil(p('', '', '2026-02-30'), 'dato')).toBe('Ugyldig dato.')
  })

  it('krever kreatinin over 0, gyldige datoer og riktig rekkefølge', () => {
    expect(mangler(les({ ...gyldig(), denne: prove(5, '2026-01-04', 0) }))).toEqual([])
    expect(mangler(les({ ...gyldig(), denne: prove(5, '2026-02-30') }))).toEqual([])
    expect(mangler(les({ ...gyldig(), denne: prove(5, '2025-12-31') }))).toEqual([
      'Denne prøven kan ikke være tatt før forrige prøve.',
    ])
  })

  it('avviser en margin modellen ikke har', () => {
    expect(mangler(les({ ...gyldig(), sikkerhetsmargin: 0.95 }))).toEqual([
      'Sikkerhetsmarginen finnes ikke i modellen. Velg en av marginene som tilbys.',
    ])
  })

  it('gir ingen prøver når Q ikke er et endelig tall', () => {
    const enorm = '9'.repeat(400)
    expect(mangler(les({ ...gyldig(), forrige: prove(enorm, '2026-01-01') }))).toEqual([
      'Kvotienten for forrige prøve lar seg ikke regne ut.',
    ])
  })
})

describe('sikkerhetsmarginen', () => {
  it('korrigerer med exp(z · √(2·(CV_BE² + CV_kreatinin²)))', () => {
    expect(logSd(MODELL)).toBeCloseTo(Math.sqrt(2 * (0.2 ** 2 + 0.05 ** 2)), 15)
    expect(korrigertRatio(MODELL, 0.8, 0.5)).toBe(0.8)
    expect(korrigertRatio(MODELL, 0.8, 0.9)).toBeCloseTo(0.8 * Math.exp(-1.2815515655446008 * logSd(MODELL)), 15)
    expect(korrigertRatio(MODELL, 0.8, 0.99)).toBeCloseTo(0.8 * Math.exp(-2.3263478740408408 * logSd(MODELL)), 15)
  })
})

describe('skjemaet tatt vare på over en oppdatering', () => {
  const tidligere = [prove(9, '2026-01-09')]
  const fylt = inndata(prove(10, '2026-01-10'), prove(8, '2026-01-11'))

  it('tar ikke med tidligere prøver som var slått av før #576', () => {
    expect(lesBevartBeUrinInndata({ ...fylt, samletVurdering: false, tidligere })).toEqual({ ...fylt, tidligere: [] })
  })

  it('beholder tidligere prøver som var slått på, og skjemaer fra etter #576', () => {
    expect(lesBevartBeUrinInndata({ ...fylt, samletVurdering: true, tidligere })).toEqual({ ...fylt, tidligere })
    expect(lesBevartBeUrinInndata({ ...fylt, tidligere })).toEqual({ ...fylt, tidligere })
  })

  it('godtar ikke noe som ikke er et skjema', () => {
    for (const lagret of [null, 'x', [], { ...fylt, tidligere: 'x' }]) expect(lesBevartBeUrinInndata(lagret)).toBeUndefined()
  })
})

describe('modellen', () => {
  it('godtar den syntetiske testmodellen', () => {
    expect(validerBeUrinProfilmodell(PROFILMODELL)).toEqual([])
  })

  it.each<[string, Partial<BeUrinProfilmodell>, string]>([
    ['CV 0', { maleusikkerhet: { cv_benzoylekgonin: 0, cv_kreatinin: 0.05 } }, 'CV for benzoylekgonin må ligge mellom 0 og 1.'],
    ['CV 1', { maleusikkerhet: { cv_benzoylekgonin: 0.1, cv_kreatinin: 1 } }, 'CV for kreatinin må ligge mellom 0 og 1.'],
    ['feil z', { sikkerhetsmarginer: [{ margin: 0.5, z: 0 }, { margin: 0.9, z: -1.2 }] }, 'z-verdien for 90 % stemmer ikke med marginen.'],
    ['standard utenfor', { standard_sikkerhetsmargin: 0.95 }, 'Standardmarginen må være en av sikkerhetsmarginene.'],
    ['kvotientfaktor 0', { kvotientfaktor: 0 }, 'Kvotientfaktoren må være et tall større enn 0.'],
    ['enhet med mellomrom rundt', { enheter: { benzoylekgonin: ' B', kreatinin: 'K', kvotient: 'Q' } }, 'Enheten for benzoylekgonin er ugyldig.'],
    ['enhet som ikke er tekst', { enheter: { benzoylekgonin: 'B', kreatinin: 1, kvotient: 'Q' } as unknown as BeUrinProfilmodell['enheter'] }, 'Enheten for kreatinin er ugyldig.'],
    ['uten versjon', { versjon: ' ' }, 'Modellen mangler versjon.'],
  ])('avviser %s', (_, endring, feil) => {
    expect(validerBeUrinProfilmodell({ ...PROFILMODELL, ...endring })).toContain(feil)
  })

  it('tåler et svar med feil form uten å kaste', () => {
    for (const modell of ['tekst', 3, [], { form: 2, profiler: 'x' }, { ...PROFILMODELL, sikkerhetsmarginer: null }]) {
      const r = tilBeUrinModell(modell)
      expect(r?.ok).toBe(false)
    }
    expect(tilBeUrinModell(null)).toBeNull()
    expect(() => lesBeUrinModellsvar('x')).toThrow()
    expect(() => lesBeUrinModellsvar({ fagmiljo: null })).toThrow()
    expect(lesBeUrinModellsvar({ fagmiljo: null, modell: null })).toEqual({ fagmiljo: null, modell: null })
  })
})
