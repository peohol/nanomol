import { describe, expect, it } from 'vitest'
import { STATUS_IDS as S, withRequestShielding, defaultRuleSet, SHIELDED_FROM_REQUESTS, withMultipleStatuses } from '@delt/personal/catalog'
import type { CalendarEntry, PlannerState, RuleSet } from '@delt/personal/types'
import {
  fristtekst,
  kandidatfrist,
  kanTaVakten,
  lokaltTidspunkt,
  nyligvekt,
  skjermet,
  sluttfrist,
  svarinnen,
  svarmulighet,
  svartid,
  tidligsteUtsending,
  vaktstart,
  velgKandidat,
  vurderBytte,
  type Kandidatgrunnlag,
} from '@delt/personal/vaktforesporsler'
import { makeState } from './fixtures'

/**
 * Vaktforespørslene (docs/personal.md §6.7): fristene, skjermingen, kandidatene
 * og byttet. Fasitene er regnet for hånd fra reglene, med lokal tid i
 * Europe/Oslo (vinter UTC+1, sommer UTC+2) og syntetiske medarbeidere.
 * Januar 2027: fredag 8., mandag 11., fredag 15. Påsken 2027: skjærtorsdag
 * 25. mars, langfredag 26., 2. påskedag 29.; sommertid fra søndag 28. mars.
 */

const T = 3_600_000
const D = 24 * T
/** Et lokalt tidspunkt i Oslo som UTC-tid i ISO-form, slik fasiten skrives. */
const oslo = (iso: string, offset: '+01:00' | '+02:00' = '+01:00') => Date.parse(`${iso}${offset}`)
const lokal = (s: PlannerState, dato: string, hh: number, mm = 0) => lokaltTidspunkt(s.unit.timeZone, dato, hh * 60 + mm)

const vakt = (id: string, personId: string, date: string, statusId: string = S.duty1): CalendarEntry => ({ id, personId, date, statusId, ruleVersion: 1 })
const status = (id: string, personId: string, date: string, statusId: string, extra: Partial<CalendarEntry> = {}): CalendarEntry => ({ id, personId, date, statusId, ruleVersion: 1, ...extra })

/** Kalenderen publisert langt frem, med de oppgitte registreringene. */
function kalender(entries: CalendarEntry[], endre: (s: PlannerState) => PlannerState = (s) => s): PlannerState {
  return endre({ ...makeState(), entries, publishedThrough: '2027-12-31' })
}

describe('lokal tid', () => {
  it('regner om fra Oslo-tid, også over sommertid', () => {
    const s = makeState()
    expect(lokal(s, '2027-01-08', 12)).toBe(Date.parse('2027-01-08T11:00:00Z'))
    expect(lokal(s, '2027-07-01', 8)).toBe(Date.parse('2027-07-01T06:00:00Z'))
    expect(vaktstart(s, '2027-01-14')).toBe(oslo('2027-01-14T08:00:00'))
  })
})

describe('svartiden (grensene entydige)', () => {
  it.each([
    [14 * D + 1, 72, 'dogn'],
    [14 * D, 48, 'dogn'],
    [7 * D + 1, 48, 'dogn'],
    [7 * D, 24, 'dogn'],
    [3 * D + 1, 24, 'dogn'],
    [3 * D, 6, 'arbeidstid'],
    [D, 6, 'arbeidstid'],
  ])('%d ms til vakten gir %d timer på klokken %s', (tilVakt, timer, klokke) => {
    expect(svartid(tilVakt)).toEqual({ timer, klokke })
  })
  it('under 24 timer: ingen (kontakt vaktplanansvarlig)', () => {
    expect(svartid(D - 1)).toBeNull()
  })
})

describe('sluttfristen', () => {
  const s = makeState()
  it('er 24 timer før vakten når det er arbeidstid nok etter den', () => {
    // Tirsdag 12. januar kl. 08: mandag 08:00, med hele mandagen igjen.
    expect(sluttfrist(s, '2027-01-12')).toBe(oslo('2027-01-11T08:00:00'))
  })
  it('flyttes til fredag kl. 12 for en vakt mandag (fire arbeidstimer igjen)', () => {
    expect(sluttfrist(s, '2027-01-11')).toBe(oslo('2027-01-08T12:00:00'))
  })
  it('hopper over påsken: vakten onsdag etter 2. påskedag har sluttfrist tirsdag kl. 08', () => {
    expect(sluttfrist(s, '2027-03-31')).toBe(oslo('2027-03-30T08:00:00', '+02:00'))
  })
  it('vakten tirsdag etter påske: 24 timer før er 2. påskedag, så onsdag før påske kl. 12', () => {
    expect(sluttfrist(s, '2027-03-30')).toBe(oslo('2027-03-24T12:00:00'))
  })
})

describe('svarfristen per kandidat', () => {
  const s = makeState()
  const frist = (naa: number, dato: string) => kandidatfrist(s, naa, vaktstart(s, dato), sluttfrist(s, dato))

  it('72 timer sendt fredag kl. 12 utløper onsdag kl. 12 (helgen står stille)', () => {
    const f = frist(oslo('2027-01-08T12:00:00'), '2027-02-15')
    expect(f).toMatchObject({ frist: oslo('2027-01-13T12:00:00'), svartid: { timer: 72 }, kortet: false })
  })
  it('72 timer over påsken og overgangen til sommertid', () => {
    const f = frist(oslo('2027-03-24T12:00:00'), '2027-05-03')
    // Onsdag 12–24 (12), tirsdag 30. (36), onsdag 31. (60), torsdag 1. april kl. 12 (72).
    expect(f?.frist).toBe(oslo('2027-04-01T12:00:00', '+02:00'))
  })
  it('72 timer over overgangen til vintertid', () => {
    const f = frist(oslo('2027-10-29T12:00:00', '+02:00'), '2027-12-06')
    expect(f?.frist).toBe(oslo('2027-11-03T12:00:00'))
  })
  it('sendt lørdag: klokken begynner mandag kl. 08', () => {
    const f = frist(oslo('2027-01-09T10:00:00'), '2027-02-15')
    expect(f).toMatchObject({ start: oslo('2027-01-11T08:00:00'), frist: oslo('2027-01-14T08:00:00') })
  })
  it('seks arbeidstimer sendt sent om kvelden utløper dagen etter kl. 14', () => {
    const f = frist(oslo('2027-01-12T22:00:00'), '2027-01-15')
    expect(f).toMatchObject({ start: oslo('2027-01-13T08:00:00'), frist: oslo('2027-01-13T14:00:00'), svartid: { timer: 6, klokke: 'arbeidstid' } })
  })
  it('24 timer sendt fredag kl. 15 utløper mandag kl. 15', () => {
    const f = frist(oslo('2027-01-08T15:00:00'), '2027-01-13')
    expect(f).toMatchObject({ frist: oslo('2027-01-11T15:00:00'), svartid: { timer: 24, klokke: 'dogn' }, kortet: false })
  })
  it('seks arbeidstimer over natten kortes til sluttfristen når halvparten er igjen', () => {
    // Mandag kl. 13, vakt onsdag: mandag 13–16 og tirsdag 08–11 ville gitt tirsdag kl. 11, sluttfristen er tirsdag kl. 08;
    // tre av seks arbeidstimer er igjen, akkurat halvparten.
    const f = frist(oslo('2027-01-11T13:00:00'), '2027-01-13')
    expect(f).toMatchObject({ frist: oslo('2027-01-12T08:00:00'), kortet: true, svartid: { timer: 6, klokke: 'arbeidstid' } })
    expect(frist(oslo('2027-01-11T13:01:00'), '2027-01-13')).toBeNull()
  })
  it('kortes ned til sluttfristen når det er minst halvparten igjen', () => {
    // Fredag kl. 14, vakt tirsdag: 24 timer ville gått til mandag kl. 14, sluttfristen er mandag kl. 08;
    // fredag 14–24 og mandag 00–08 er 18 timer, mer enn 12.
    const f = frist(oslo('2027-01-08T14:00:00'), '2027-01-12')
    expect(f).toMatchObject({ frist: oslo('2027-01-11T08:00:00'), kortet: true, svartid: { timer: 24 } })
  })
  it('for sent når mindre enn halvparten er igjen før sluttfristen', () => {
    // Fredag kl. 10, vakt mandag: sluttfristen er fredag kl. 12, bare to av seks arbeidstimer.
    expect(frist(oslo('2027-01-08T10:00:00'), '2027-01-11')).toBeNull()
    // Akkurat tre arbeidstimer igjen er nok.
    expect(frist(oslo('2027-01-08T09:00:00'), '2027-01-11')).toMatchObject({ frist: oslo('2027-01-08T12:00:00'), kortet: true })
  })
  it('for sent under 24 timer før vakten og etter sluttfristen', () => {
    expect(frist(oslo('2027-01-13T09:00:00'), '2027-01-14')).toBeNull()
    expect(frist(oslo('2027-01-11T08:00:00'), '2027-01-12')).toBeNull()
  })
})

describe('skjermingen', () => {
  it('Ferie, Avspasering og Borte skjermer; Ønske om fri, Hjemmekontor, Forskning og Undervisning gjør det ikke', () => {
    const regler = defaultRuleSet()
    const skjermer = regler.statuses.filter((x) => x.shieldsFromRequests).map((x) => x.id).sort()
    expect(skjermer).toEqual([S.timeOff, S.away, S.vacation].sort())
    expect(SHIELDED_FROM_REQUESTS).toEqual([S.away, S.vacation, S.timeOff])
  })
  it('migrasjonens tillegg gir valget til et lagret oppsett uten det, og endrer ikke et som har det', () => {
    const uten: Pick<RuleSet, 'statuses'> = { statuses: defaultRuleSet().statuses.map(({ shieldsFromRequests: _s, ...x }) => x) }
    expect(withRequestShielding(uten).statuses.filter((x) => x.shieldsFromRequests).map((x) => x.id).sort()).toEqual([S.timeOff, S.away, S.vacation].sort())
    const med = defaultRuleSet()
    expect(withRequestShielding(med)).toBe(med)
  })
  it('gjelder hele dagen, eller bare klokkeslettet', () => {
    const s = kalender([status('a', 'f1', '2027-01-13', S.vacation), status('b', 'f1', '2027-01-14', S.away, { time: { start: 8 * 60, end: 12 * 60 } }), status('c', 'f1', '2027-01-15', S.homeOffice)])
    expect(skjermet(s, 'f1', '2027-01-12', '2027-01-15')).toEqual([
      { fra: oslo('2027-01-13T00:00:00'), til: oslo('2027-01-14T00:00:00') },
      { fra: oslo('2027-01-14T08:00:00'), til: oslo('2027-01-14T12:00:00') },
    ])
  })
  it('én skjermende status av flere samme dag skjermer', () => {
    const s = kalender([status('a', 'f1', '2027-01-13', S.meeting), status('b', 'f1', '2027-01-13', S.timeOff)])
    expect(skjermet(s, 'f1', '2027-01-13', '2027-01-13')).toEqual([{ fra: oslo('2027-01-13T00:00:00'), til: oslo('2027-01-14T00:00:00') }])
  })

  describe('reell mulighet til å svare', () => {
    // Sendt fredag kl. 14 med 72 timer: frist onsdag kl. 14; fredag 10 + mandag 24 + tirsdag 24 + onsdag 14 = 72 timer.
    const naa = oslo('2027-01-08T14:00:00')
    const mulighet = (entries: CalendarEntry[], underveis = false) => {
      const s = kalender(entries)
      const f = kandidatfrist(s, naa, vaktstart(s, '2027-02-15'), sluttfrist(s, '2027-02-15'))!
      return svarmulighet(s, 'f1', f, { underveis })
    }
    it('ferie når forespørselen sendes: ikke rimelig, selv om hen er tilbake før fristen', () => {
      expect(mulighet([status('a', 'f1', '2027-01-08', S.vacation)])).toMatchObject({ skjermetVedStart: true, rimelig: false })
    })
    it('ferie fra mandag: bare fredag ettermiddag igjen (10 av 72 timer)', () => {
      const ferie = ['2027-01-11', '2027-01-12', '2027-01-13'].map((d, i) => status(`f${i}`, 'f1', d, S.vacation))
      expect(mulighet(ferie)).toMatchObject({ tilgjengelig: 10 * T, svartid: 72 * T, rimelig: false })
    })
    it('ferie bare fristdagen: 58 av 72 timer, rimelig', () => {
      expect(mulighet([status('a', 'f1', '2027-01-13', S.vacation)])).toMatchObject({ tilgjengelig: 58 * T, rimelig: true })
    })
    it('nøyaktig halvparten er nok', () => {
      // Mandag og halve tirsdag borte: 10 + 0 + 12 + 14 = 36 av 72.
      expect(mulighet([status('a', 'f1', '2027-01-11', S.away), status('b', 'f1', '2027-01-12', S.away, { time: { start: 0, end: 12 * 60 } })])).toMatchObject({ tilgjengelig: 36 * T, rimelig: true })
    })
    it('hjemmekontor og forskning skjermer ikke', () => {
      expect(mulighet([status('a', 'f1', '2027-01-08', S.homeOffice), status('b', 'f1', '2027-01-11', S.research)])).toMatchObject({ tilgjengelig: 72 * T, rimelig: true })
    })
    it('ferie registrert etter utsending: halvparten avgjør, ikke dagen i dag', () => {
      const ferie = ['2027-01-12', '2027-01-13'].map((d, i) => status(`f${i}`, 'f1', d, S.vacation))
      expect(mulighet(ferie, true)).toMatchObject({ tilgjengelig: 34 * T, rimelig: false })
      expect(mulighet([status('a', 'f1', '2027-01-08', S.vacation)], true)).toMatchObject({ tilgjengelig: 62 * T, rimelig: true })
    })
    it('en ferie over helgen og helligdager teller ikke fridagene', () => {
      // Påsken: sendt onsdag 24. mars kl. 12; frist torsdag 1. april kl. 12. Ferie skjærtorsdag–2. påskedag
      // dekker bare fridager, så hele svartiden er igjen.
      const s = kalender(['2027-03-25', '2027-03-26', '2027-03-27', '2027-03-28', '2027-03-29'].map((d, i) => status(`p${i}`, 'f1', d, S.vacation)))
      const f = kandidatfrist(s, oslo('2027-03-24T12:00:00'), vaktstart(s, '2027-05-03'), sluttfrist(s, '2027-05-03'))!
      expect(svarmulighet(s, 'f1', f)).toMatchObject({ tilgjengelig: 72 * T, rimelig: true })
    })
  })

  it('tidligste utsending til en kollega med ferie er arbeidsdagen etter ferien kl. 08', () => {
    const ferie = ['2027-01-11', '2027-01-12', '2027-01-13', '2027-01-14', '2027-01-15'].map((d, i) => status(`f${i}`, 'f1', d, S.vacation))
    const s = kalender(ferie)
    const naa = oslo('2027-01-11T09:00:00')
    expect(tidligsteUtsending(s, 'f1', naa, vaktstart(s, '2027-03-01'), sluttfrist(s, '2027-03-01'))).toBe(oslo('2027-01-18T08:00:00'))
  })
  it('ingen tidligste utsending når ferien varer til det er for sent', () => {
    const ferie = ['2027-01-11', '2027-01-12', '2027-01-13', '2027-01-14', '2027-01-15'].map((d, i) => status(`f${i}`, 'f1', d, S.vacation))
    const s = kalender(ferie)
    expect(tidligsteUtsending(s, 'f1', oslo('2027-01-11T09:00:00'), vaktstart(s, '2027-01-18'), sluttfrist(s, '2027-01-18'))).toBeNull()
  })
})

describe('kandidatene til en overtakelse', () => {
  // f1 gir bort Vakt 1 fredag 19. februar 2027. f1, f4 og f5 er kvalifisert for Vakt 1; f2 og f3 er ikke det.
  const dato = '2027-02-19'
  const naa = oslo('2027-01-08T12:00:00')
  const gi = vakt('v', 'f1', dato)
  const grunnlag = (s: PlannerState, extra: Partial<Kandidatgrunnlag> = {}): Kandidatgrunnlag => ({
    state: s,
    vakt: gi,
    naa,
    foresporsel: 'r1',
    spurt: new Set(),
    mottatt: new Map(),
    kanSvare: () => true,
    ...extra,
  })
  /** Like medarbeidere: f4 og f5 som LIS, så rollevektene er like. */
  const likt = (s: PlannerState): PlannerState => ({ ...s, people: s.people.map((p) => (p.id === 'f5' ? { ...p, categoryId: 'lis' } : p)) })

  it('bare de kvalifiserte uten status som hindrer vakten, og aldri den som gir den bort', () => {
    const v = velgKandidat(grunnlag(kalender([gi], likt)))
    expect(v.aktuelle.map((k) => k.personId).sort()).toEqual(['f4', 'f5'])
    expect(v.valgt).not.toBeNull()
  })
  /** Kombinasjonene som i OUS KF (#1028): Møte kan stå sammen med vaktene. */
  const kombinert = (s: PlannerState): PlannerState => ({ ...likt(s), rules: withMultipleStatuses(s.rules) })
  it('ferie, vaktandel 0 % og et møte med svaret «Nei» utelukker; et møte med «Ja» gjør det ikke', () => {
    const s = kalender([gi, status('m', 'f4', dato, S.meetingDuty), status('x', 'f5', dato, S.vacation)], kombinert)
    expect(velgKandidat(grunnlag(s)).aktuelle.map((k) => k.personId)).toEqual(['f4'])
    const s2 = kalender([gi, status('m', 'f4', dato, S.meeting)], (x) => ({ ...likt(x), dutyShares: { f5: { ordinary: [{ from: '2026-01-01', percent: 0 }], temporary: [] } } }))
    expect(velgKandidat(grunnlag(s2)).aktuelle).toEqual([])
  })
  it('ingen status forsvinner: et møte med «Ja» som ikke kan stå sammen med vakten, gjør medarbeideren uaktuell', () => {
    // Uten kombinasjonene ville fordelingen erstattet møtet med en merknad (#878); en forespørsel gjør aldri det.
    const s = kalender([gi, status('m', 'f4', dato, S.meetingDuty)], likt)
    expect(velgKandidat(grunnlag(s)).aktuelle.map((k) => k.personId)).toEqual(['f5'])
  })
  it('den som spørres, kan ta vakten mens den som gir den bort, fortsatt har den (plassen regnes ikke som opptatt)', () => {
    const s = kalender([gi], likt)
    expect(kanTaVakten(s, gi, 'f4', '2027-01-08')).toBe(true)
    expect(kanTaVakten(kalender([gi, status('x', 'f4', dato, S.vacation)], likt), gi, 'f4', '2027-01-08')).toBe(false)
    expect(kanTaVakten(s, gi, 'f2', '2027-01-08')).toBe(false)
  })
  it('den som er spurt før, og den som ikke kan svare, er ikke med', () => {
    const s = kalender([gi], likt)
    expect(velgKandidat(grunnlag(s, { spurt: new Set(['f4']) })).aktuelle.map((k) => k.personId)).toEqual(['f5'])
    expect(velgKandidat(grunnlag(s, { kanSvare: (id) => id !== 'f5' })).aktuelle.map((k) => k.personId)).toEqual(['f4'])
  })
  it('den som ligger etter i den historiske utjevningen, spørres først', () => {
    // Siste 20 arbeidsdager før perioden: f4 har 4 vakt 1, f5 har 8 og f1 har 8.
    const dager = Array.from({ length: 20 }, (_, i) => i).map((i) => {
      const d = new Date(Date.UTC(2026, 11, 1 + i))
      return d.toISOString().slice(0, 10)
    })
    const hist = dager.map((d, i) => vakt(`h${i}`, i < 4 ? 'f4' : i < 12 ? 'f5' : 'f1', d))
    const v = velgKandidat(grunnlag(kalender([gi, ...hist], likt)))
    expect(v.aktuelle[0]!.personId).toBe('f4')
    expect(v.valgt?.personId).toBe('f4')
  })
  it('nylig mottatte forespørsler gir en avtagende vekt: en halv vakt i dag, ingenting etter 30 dager', () => {
    expect(nyligvekt(20, [naa], naa)).toBe(20)
    expect(nyligvekt(20, [naa - 15 * D], naa)).toBe(10)
    expect(nyligvekt(20, [naa - 30 * D, naa - 40 * D], naa)).toBe(0)
    const s = kalender([gi], likt)
    const uten = velgKandidat(grunnlag(s))
    const forst = uten.aktuelle[0]!.personId
    const annen = forst === 'f4' ? 'f5' : 'f4'
    // Ellers like: to ferske forespørsler til den første gjør at den andre spørres.
    const med = velgKandidat(grunnlag(s, { mottatt: new Map([[forst, [naa - T, naa - 2 * T]]]) }))
    expect(med.valgt?.personId).toBe(annen)
    expect(med.aktuelle.find((k) => k.personId === forst)?.nylig).toBeCloseTo(40 - 20 * (3 / 720), 6)
  })
  it('vekten utelukker ingen: med bare én aktuell spørres hen uansett', () => {
    const s = kalender([gi], likt)
    const v = velgKandidat(grunnlag(s, { spurt: new Set(['f5']), mottatt: new Map([['f4', Array(10).fill(naa)]]) }))
    expect(v.valgt?.personId).toBe('f4')
  })
  it('den som har ferie nå, hoppes over uten å regnes som spurt, og den neste spørres', () => {
    const s = kalender([gi, status('fe', 'f4', '2027-01-08', S.vacation)], likt)
    const v = velgKandidat(grunnlag(s, { mottatt: new Map([['f5', [naa, naa, naa]]]) }))
    expect(v.aktuelle[0]!.personId).toBe('f4')
    expect(v.skjermet).toEqual(['f4'])
    expect(v.valgt?.personId).toBe('f5')
  })
  it('alle aktuelle skjermet: ingen spørres nå, men prosessen kan vente', () => {
    const s = kalender([gi, status('a', 'f4', '2027-01-08', S.vacation), status('b', 'f5', '2027-01-08', S.away)], likt)
    const v = velgKandidat(grunnlag(s))
    expect(v.valgt).toBeNull()
    expect(v.skjermet.sort()).toEqual(['f4', 'f5'])
    expect(v.frist).not.toBeNull()
  })
  it('for sent: ingen frist og ingen spørres', () => {
    const s = kalender([vakt('v', 'f1', '2027-01-11')], likt)
    const v = velgKandidat(grunnlag(s, { vakt: vakt('v', 'f1', '2027-01-11'), naa: oslo('2027-01-08T10:00:00') }))
    expect(v.frist).toBeNull()
    expect(v.valgt).toBeNull()
  })
  it('er deterministisk', () => {
    const s = kalender([gi], likt)
    expect(velgKandidat(grunnlag(s))).toEqual(velgKandidat(grunnlag(s)))
  })
})

describe('bytte', () => {
  const a = vakt('a', 'f1', '2027-02-18')
  const b = vakt('b', 'f4', '2027-02-23')
  const today = '2027-01-08'

  it('to like, publiserte vakter kan byttes', () => {
    expect(vurderBytte(kalender([a, b]), a, b, today)).toEqual({ feil: [], advarsler: [], advarslerMotpart: [] })
  })
  it('ulike vakttyper, samme person, samme dag og upubliserte vakter kan ikke byttes', () => {
    expect(vurderBytte(kalender([a, vakt('c', 'f4', '2027-02-23', S.duty2)]), a, vakt('c', 'f4', '2027-02-23', S.duty2), today).feil).toEqual(['Bare vakt 1 kan byttes med vakt 1.'])
    expect(vurderBytte(kalender([a]), a, a, today).feil).toEqual(['Velg en annens vakt.'])
    expect(vurderBytte(kalender([a, b], (s) => ({ ...s, publishedThrough: '2027-02-20' })), a, b, today).feil).toEqual(['Den andre vakten kan ikke byttes.'])
  })
  it('Referent kan ikke byttes', () => {
    const r1 = vakt('r1', 'f1', '2027-02-18', S.referent)
    expect(vurderBytte(kalender([r1]), r1, vakt('r2', 'f4', '2027-02-25', S.referent), today).feil).toEqual(['Bare ordinære vakter kan gis bort eller byttes.'])
  })
  it('kollegaens hindring røper ikke kvalifikasjoner eller fritak', () => {
    // f2 er ikke kvalifisert for Vakt 1 (vakten står likevel der, satt av en planlegger).
    const b2 = vakt('b2', 'f2', '2027-02-23')
    const v = vurderBytte(kalender([a, b2]), a, b2, today)
    expect(v.feil).toEqual(['Ola Testmann kan ikke ta vakt 1 torsdag 18. februar 2027 etter vaktplanens regler.'])
    expect(v.feil.join(' ')).not.toMatch(/kvalifi|fritak/i)
  })
  it('egen hindring navngis', () => {
    const v = vurderBytte(kalender([a, b, status('f', 'f1', '2027-02-23', S.vacation)]), a, b, today)
    expect(v.feil).toHaveLength(1)
    expect(v.feil[0]).toMatch(/^Du kan ikke ha vakt 1 tirsdag 23\. februar 2027: har ferie samme dag\.$/)
  })
  it('et bytte som ville tatt bort en status, er ikke mulig', () => {
    // f4 har et møte med «Ja» tirsdag 23. uten kombinasjonene: vakten kunne bare kommet i stedet for møtet.
    const v = vurderBytte(kalender([a, b, status('m', 'f4', a.date, S.meetingDuty)]), a, b, today)
    expect(v.feil).toEqual(['Per Hansen kan ikke ta vakt 1 torsdag 18. februar 2027 etter vaktplanens regler.'])
  })
  it('vakter to arbeidsdager på rad etter byttet er advarsler, ikke hindringer; fredag og mandag er på rad', () => {
    // f1 har også Vakt 2 mandag 22. februar; byttet gir f1 Vakt 1 fredag 19.: fredag og mandag på rad.
    const a2 = vakt('a', 'f1', '2027-02-17')
    const b2 = vakt('b', 'f4', '2027-02-19')
    const v = vurderBytte(kalender([a2, b2, vakt('x', 'f1', '2027-02-22', S.duty2)]), a2, b2, today)
    expect(v.feil).toEqual([])
    expect(v.advarsler).toEqual(['Du får vakt to arbeidsdager på rad: fredag 19. februar og mandag 22. februar.'])
    expect(v.advarslerMotpart).toEqual([])
  })
})

describe('svarinnen', () => {
  const OSLO = 'Europe/Oslo'
  const kl = (dato: string, t: number, m = 0) => lokaltTidspunkt(OSLO, dato as never, t * 60 + m)
  it('sier klokkeslettet i dag og i morgen, og ellers omtrent hvor mange dager (Peder 22.12.2026)', () => {
    const naa = kl('2027-01-06', 9)
    expect(svarinnen(OSLO, kl('2027-01-06', 14, 30), naa)).toBe('kl. 14.30')
    expect(svarinnen(OSLO, kl('2027-01-07', 8, 13), naa)).toBe('kl. 08.13 i morgen')
    expect(svarinnen(OSLO, kl('2027-01-07', 23, 59), naa)).toBe('kl. 23.59 i morgen')
    expect(svarinnen(OSLO, kl('2027-01-08', 9), naa)).toBe('ca. 2 dager')
    expect(svarinnen(OSLO, kl('2027-01-09', 22), naa)).toBe('ca. 4 dager')
    // Fra sent på kvelden er overmorgen under 48 timer unna, men aldri «ca. 1 dager».
    expect(svarinnen(OSLO, kl('2027-01-08', 1), kl('2027-01-06', 23))).toBe('ca. 2 dager')
    // Etter midnatt i fagmiljøets tidssone er det en ny dag, selv om det fortsatt er i går i UTC.
    expect(svarinnen(OSLO, kl('2027-01-07', 8), kl('2027-01-07', 0, 30))).toBe('kl. 08.00')
  })
})

describe('fristtekst', () => {
  const OSLO = 'Europe/Oslo'
  it('viser lokal tid i fagmiljøets tidssone', () => {
    expect(fristtekst(OSLO, Date.UTC(2027, 0, 6, 11, 0))).toBe('onsdag 6. januar kl. 12.00')
    expect(fristtekst(OSLO, Date.UTC(2027, 0, 6, 23, 30))).toBe('torsdag 7. januar kl. 00.30')
  })
  it('er riktig på dagene med skifte til og fra sommertid', () => {
    // Søndag 28. mars 2027 hopper klokken fra 02.00 til 03.00; 01.30Z er 03.30 lokalt.
    expect(fristtekst(OSLO, Date.UTC(2027, 2, 28, 1, 30))).toBe('søndag 28. mars kl. 03.30')
    expect(fristtekst(OSLO, Date.UTC(2027, 2, 28, 22, 0))).toBe('mandag 29. mars kl. 00.00')
    // Søndag 31. oktober 2027 går klokken tilbake fra 03.00 til 02.00; 01.30Z er 02.30 lokalt (andre gang).
    expect(fristtekst(OSLO, Date.UTC(2027, 9, 31, 1, 30))).toBe('søndag 31. oktober kl. 02.30')
    expect(fristtekst(OSLO, Date.UTC(2027, 9, 31, 22, 59))).toBe('søndag 31. oktober kl. 23.59')
  })
  it('stemmer med lokaltTidspunkt', () => {
    expect(fristtekst(OSLO, lokaltTidspunkt(OSLO, '2027-07-01', 8 * 60 + 15))).toBe('torsdag 1. juli kl. 08.15')
  })
})
