import { describe, expect, it } from 'vitest'
import { STATUS_IDS as S } from '@delt/personal/catalog'
import type { CalendarEntry, PlannerState } from '@delt/personal/types'
import { byttekalender, byttevarsling, fristUnderveis, VARSELSLAKK } from '@delt/personal/byttevarsling'
import { sluttfrist, vaktstart } from '@delt/personal/vaktforesporsler'
import { byttemal, nesteSteg, nyttBytte, type Foresporselgrunnlag, type Lagretforesporsel } from '../../personal/foresporsler/motor'
import { makeState } from './fixtures'

/**
 * Vaktbytte med en kollega som har fri (#1258, docs/personal.md §6.7 «Bytte
 * med en som har fri»): når kollegaen varsles, svarfristen, de fire
 * tilgjengelige arbeidstimene og prioriteringen mellom flere som venter.
 * Fasitene er regnet for hånd, med lokal tid i Europe/Oslo. Eksemplene i
 * bestillingen (13.1): mandag 4. januar 2027, og den tidligste vakten mandag
 * 18. januar kl. 08, så sluttfristen er fredag 15. januar kl. 12.
 */

const T = 3_600_000
const oslo = (iso: string, offset: '+01:00' | '+02:00' = '+01:00') => Date.parse(`${iso}${offset}`)
let n = 0
const rad = (personId: string, date: string, statusId: string, tid?: [number, number]): CalendarEntry => ({
  id: `r${(n += 1)}`,
  personId,
  date,
  statusId,
  ruleVersion: 1,
  ...(tid ? { time: { start: tid[0] * 60, end: tid[1] * 60 } } : {}),
})
const kalender = (entries: CalendarEntry[]): PlannerState => ({ ...makeState(), entries, publishedThrough: '2027-12-31' })
const ferie = (dager: number[], maned = '2027-01', person = 'f1') => dager.map((d) => rad(person, `${maned}-${String(d).padStart(2, '0')}`, S.vacation))

const NAA = oslo('2027-01-04T10:00:00')
const VAKT = '2027-01-18'
/** Varslingen av f1 når den tidligste vakten er `vakt`. */
function varsling(entries: CalendarEntry[], { naa = NAA, vakt = VAKT, planlagt }: { naa?: number; vakt?: string; planlagt?: number | null } = {}) {
  const s = kalender(entries)
  const iDag = new Date(naa).toISOString().slice(0, 10)
  return byttevarsling(byttekalender(s, naa, vakt, iDag), 'f1', vaktstart(s, vakt), sluttfrist(s, vakt, iDag), planlagt)
}

describe('eksemplene i bestillingen: vakten mandag 18. januar, sluttfrist fredag 15. januar kl. 12', () => {
  it.each([
    ['tirsdag 5.', [4], '2027-01-05T08:00:00', '2027-01-07T08:00:00', 16, false],
    ['mandag 11.', [4, 5, 6, 7, 8], '2027-01-11T08:00:00', '2027-01-12T08:00:00', 8, false],
    ['torsdag 14.', [4, 5, 6, 7, 8, 11, 12, 13], '2027-01-14T08:00:00', '2027-01-15T08:00:00', 8, false],
    ['fredag 15. kl. 08', [4, 5, 6, 7, 8, 11, 12, 13, 14], '2027-01-15T08:00:00', '2027-01-15T12:00:00', 4, true],
  ])('tilbake %s: varsles da, med fristen regnet derfra', (_, dager, kl, frist, timer, begrenset) => {
    expect(varsling(ferie(dager))).toEqual({ kl: oslo(kl), straks: false, frist: oslo(frist), tilgjengelig: timer * T, begrenset })
  })
  it.each([
    ['fredag 15. kl. 09 (tre timer)', [...ferie([4, 5, 6, 7, 8, 11, 12, 13, 14]), rad('f1', '2027-01-15', S.away, [0, 9])]],
    ['fredag 15. kl. 12', [...ferie([4, 5, 6, 7, 8, 11, 12, 13, 14]), rad('f1', '2027-01-15', S.away, [0, 12])]],
    ['mandag 18.', ferie([4, 5, 6, 7, 8, 11, 12, 13, 14, 15])],
  ])('tilbake %s: ikke nok tid', (_, entries) => {
    expect(varsling(entries)).toBeNull()
  })
})

describe('når kollegaen varsles', () => {
  it('med en gang når hen er tilgjengelig, med den ordinære fristen', () => {
    // 14 døgn minus to timer til vakten: 48 timer.
    expect(varsling([])).toEqual({ kl: NAA, straks: true, frist: oslo('2027-01-06T10:00:00'), tilgjengelig: 16 * T, begrenset: false })
  })
  it('samme dag når fraværet slutter i løpet av arbeidsdagen', () => {
    expect(varsling([rad('f1', '2027-01-04', S.away, [8, 12])])).toMatchObject({ kl: oslo('2027-01-04T12:00:00'), straks: false, begrenset: false })
  })
  it('etter begge når to statuser samme dag skjermer hver sin del', () => {
    expect(varsling([rad('f1', '2027-01-04', S.away, [8, 12]), rad('f1', '2027-01-04', S.timeOff, [12, 14])])).toMatchObject({ kl: oslo('2027-01-04T14:00:00') })
  })
  it('først på neste arbeidsdag når det er helg midt i ferien', () => {
    const lordag = oslo('2027-01-09T11:00:00')
    expect(varsling(ferie([8, 11]), { naa: lordag })).toMatchObject({ kl: oslo('2027-01-12T08:00:00'), straks: false })
  })
  it('en forespørsel til en tilgjengelig kollega i helgen går med en gang, som før', () => {
    expect(varsling([], { naa: oslo('2027-01-09T11:00:00') })).toMatchObject({ straks: true, frist: oslo('2027-01-13T08:00:00') })
  })
  it('hopper over helligdagene etter ferien: tilbake etter påske', () => {
    // Ferie til og med onsdag 24. mars; skjærtorsdag 25., langfredag 26. og 2. påskedag 29. er fri. Sommertid fra 28. mars.
    const v = varsling(ferie([22, 23, 24], '2027-03'), { naa: oslo('2027-03-22T10:00:00'), vakt: '2027-04-19' })
    expect(v).toMatchObject({ kl: oslo('2027-03-30T08:00:00', '+02:00'), frist: oslo('2027-04-02T08:00:00', '+02:00'), tilgjengelig: 24 * T })
  })
  it('etter ferien når den begynner så snart at den ordinære fristen gir under fire timer', () => {
    // Torsdag kl. 14: to timer igjen før en uke ferie. 24-timersfristen gir to timer, så varselet venter til hen er tilbake.
    const v = varsling(ferie([8, 11, 12, 13]), { naa: oslo('2027-01-07T14:00:00') })
    expect(v).toEqual({ kl: oslo('2027-01-14T08:00:00'), straks: false, frist: oslo('2027-01-15T08:00:00'), tilgjengelig: 8 * T, begrenset: false })
  })
  it('fristen forlenges til fire tilgjengelige timer når ingen ordinær frist gir det', () => {
    // Bare to timer hver dag fra tirsdag til fredag; vakten fredag 15. (sluttfrist torsdag kl. 08 er 24 timer før).
    const korte = [11, 12, 13, 14, 15].map((d) => rad('f1', `2027-01-${d}`, S.away, [10, 24]))
    const v = varsling(korte, { naa: oslo('2027-01-11T11:00:00'), vakt: '2027-01-15' })
    // Tirsdag kl. 08: 6 arbeidstimer gir to tilgjengelige timer; 4 er nådd onsdag kl. 10.
    expect(v).toEqual({ kl: oslo('2027-01-12T08:00:00'), straks: false, frist: oslo('2027-01-13T10:00:00'), tilgjengelig: 4 * T, begrenset: true })
  })
  it('fire timer delt på to dager er nok, og rett under er det ikke', () => {
    const delt = (minutter: number) => [
      rad('f1', '2027-01-13', S.vacation),
      { ...rad('f1', '2027-01-14', S.away), time: { start: 0, end: 14 * 60 + minutter } },
      { ...rad('f1', '2027-01-15', S.away), time: { start: 10 * 60, end: 24 * 60 } },
    ]
    const naa = oslo('2027-01-13T10:00:00')
    // Torsdag 14–16 og fredag 08–10.
    expect(varsling(delt(0), { naa })).toMatchObject({ kl: oslo('2027-01-14T14:00:00'), tilgjengelig: 4 * T, begrenset: true })
    expect(varsling(delt(1), { naa })).toBeNull()
  })
  it('opplyser om begrenset tid når planlagt fri tar mer enn halve svartiden, men ikke for en enkelt time', () => {
    // 48 timer fra mandag kl. 10: 16 arbeidstimer. Fri tirsdag og onsdag til kl. 10: seks igjen.
    expect(varsling([...ferie([5]), rad('f1', '2027-01-06', S.away, [8, 10])])).toMatchObject({ straks: true, tilgjengelig: 6 * T, begrenset: true })
    expect(varsling([rad('f1', '2027-01-05', S.away, [9, 10])])).toMatchObject({ straks: true, tilgjengelig: 15 * T, begrenset: false })
  })
  it('regner i lokal tid over overgangen til vintertid', () => {
    // Vintertid fra søndag 31. oktober 2027. Ferie til og med fredag 29.; vakten mandag 8. november.
    const v = varsling(ferie([25, 26, 27, 28, 29], '2027-10'), { naa: oslo('2027-10-25T10:00:00', '+02:00'), vakt: '2027-11-08' })
    expect(v).toMatchObject({ kl: oslo('2027-11-01T08:00:00'), frist: oslo('2027-11-02T08:00:00') })
  })
  it('hjemmekontor og forskning skjermer ikke', () => {
    expect(varsling([rad('f1', '2027-01-04', S.homeOffice), rad('f1', '2027-01-05', S.research)])).toMatchObject({ straks: true, begrenset: false })
  })
})

describe('et bytte som venter', () => {
  const fredag = ferie([4, 5, 6, 7, 8, 11, 12, 13, 14])
  const planlagt = oslo('2027-01-15T08:00:00')
  it('varsles bare i arbeidstiden: ikke om natten eller i helgen etter ferien', () => {
    expect(varsling(ferie([4]), { naa: oslo('2027-01-05T02:00:00'), planlagt: oslo('2027-01-05T08:00:00') })).toMatchObject({ straks: false, kl: oslo('2027-01-05T08:00:00') })
  })
  it('fristen regnes fra da varselet faktisk kommer', () => {
    const v = varsling(ferie([4, 5, 6, 7, 8]), { naa: oslo('2027-01-11T09:30:00'), planlagt: oslo('2027-01-11T08:00:00') })
    expect(v).toMatchObject({ straks: true, frist: oslo('2027-01-12T09:30:00') })
  })
  it('en kjøring noen minutter etter tidspunktet stopper ikke den som har nøyaktig fire timer', () => {
    expect(varsling(fredag, { naa: planlagt + 4 * 60_000, planlagt })).toMatchObject({ straks: true, frist: oslo('2027-01-15T12:00:00') })
    expect(varsling(fredag, { naa: planlagt + VARSELSLAKK + 60_000, planlagt })).toBeNull()
  })
})

describe('fristen når kollegaen får fri etter å ha blitt varslet', () => {
  const spurt = oslo('2027-01-11T08:00:00')
  const frist = oslo('2027-01-12T08:00:00')
  const slutt = oslo('2027-01-15T12:00:00')
  const ny = (entries: CalendarEntry[], naa = oslo('2027-01-11T12:30:00')) => fristUnderveis(byttekalender(kalender(entries), naa, VAKT, '2027-01-11', { fra: spurt }), 'f1', spurt, frist, slutt)
  it('står når hen alt har hatt fire arbeidstimer', () => {
    expect(ny([rad('f1', '2027-01-11', S.away, [12, 24]), ...ferie([12, 13, 14, 15])])).toBe(frist)
  })
  it('forlenges til hen har hatt fire timer, og kortes aldri', () => {
    // Syk fra mandag kl. 10 og hele tirsdagen: to timer hatt, to til onsdag kl. 10.
    expect(ny([rad('f1', '2027-01-11', S.away, [10, 24]), ...ferie([12])])).toBe(oslo('2027-01-13T10:00:00'))
  })
  it('avsluttes når det ikke er fire timer før sluttfristen', () => {
    expect(ny([rad('f1', '2027-01-11', S.away, [10, 24]), ...ferie([12, 13, 14, 15])])).toBeNull()
  })
})

describe('motoren', () => {
  const FRI = [4, 5, 6, 7, 8]
  const a = rad('f4', '2027-01-20', S.duty1)
  const c = rad('f5', '2027-01-25', S.duty1)
  const b = rad('f1', '2027-01-27', S.duty1)
  function g(naa: number, entries: CalendarEntry[], extra: Partial<Foresporselgrunnlag> = {}): Foresporselgrunnlag {
    return {
      naa,
      iDag: new Date(naa).toISOString().slice(0, 10),
      meg: 'f4',
      state: kalender(entries),
      oppforinger: entries.map((entry) => ({ entry, versjon: { revisjon: 1, endret: '' } }) as unknown as Foresporselgrunnlag['oppforinger'][number]),
      fra: '2026-01-01',
      til: '2027-12-31',
      foresporsel: null,
      mottatt: new Map(),
      kanSvare: new Set(['f1', 'f4', 'f5']),
      bundne: new Map(),
      ventende: [],
      ...extra,
    }
  }
  const venter = (id: string, x: CalendarEntry, varsles: string): Lagretforesporsel => ({
    id, art: 'bytte', initiativtaker: x.personId, oppforing: x.id, dato: x.date, status: S.duty1, motpart: 'f1', motpartOppforing: b.id, motpartDato: b.date,
    sluttfrist: sluttfrist(kalender([]), x.date), tilstand: 'aktiv', venter: { varsles: oslo(varsles), merke: { varsles, vurderes: varsles } }, mottakere: [],
  })
  const TILBAKE = oslo('2027-01-11T08:00:20')
  const [fa, fc] = [venter('A', a, '2027-01-11T08:00:00'), venter('C', c, '2027-01-11T08:00:00')]
  const bundne = new Map([[a.id, 'A'], [c.id, 'C']])
  const alle = [...ferie(FRI), a, b, c]

  it('lager byttet med når kollegaen varsles og fristen, uten mottaker, og vurderer det hver arbeidsdag', () => {
    const ny = nyttBytte(g(NAA, alle), a.id, b.id)
    expect(ny).toMatchObject({ varsling: { kl: '2027-01-11T07:00:00.000Z', frist: '2027-01-13T07:00:00.000Z' }, vurderes: '2027-01-05T07:00:00.000Z' })
    expect(ny.mottaker).toBeUndefined()
  })
  it('byttemålene sier når kollegaen varsles, og hvorfor det er for kort tid, aldri om fraværet', () => {
    expect(byttemal(g(NAA, alle), a.id).find((m) => m.oppforing === b.id)).toMatchObject({ gyldig: true, varsling: { kl: '2027-01-11T07:00:00.000Z', timer: 16, begrenset: false } })
    const lang = byttemal(g(NAA, [...ferie([4, 5, 6, 7, 8, 11, 12, 13, 14, 15, 18, 19]), a, b]), a.id)
    expect(lang[0]).toMatchObject({ gyldig: false, forKortTid: expect.stringMatching(/^\S+ \S+ vil ikke ha tilstrekkelig tid til å besvare forespørselen før vakten\. Kontakt vaktplanansvarlig/) })
  })
  it('varsler den eldste når flere venter på den samme vakten, også når en yngre vurderes først', () => {
    const s = nesteSteg(g(TILBAKE, alle, { foresporsel: fc, ventende: [fa, fc], bundne }))
    expect(s).toMatchObject({ foresporsel: 'A', steg: { varsle: { svarfrist: new Date(TILBAKE + 48 * T).toISOString(), forbi: [] } } })
  })
  it('en eldre som ikke lenger er gyldig, stopper ikke en yngre', () => {
    // As vakt er tatt bort av vaktplanansvarlig.
    const s = nesteSteg(g(TILBAKE, alle.filter((x) => x !== a), { foresporsel: fc, ventende: [fa, fc], bundne }))
    expect(s).toMatchObject({ foresporsel: 'C', steg: { varsle: { forbi: ['A'] } } })
  })
  it('flytter varselet når fraværet forlenges, og varsler når det blir kortere', () => {
    const forlenget = nesteSteg(g(TILBAKE, [...ferie([...FRI, 11, 12]), a, b], { foresporsel: fa, ventende: [fa], bundne }))
    expect(forlenget?.steg).toMatchObject({ varsling: { kl: '2027-01-13T07:00:00.000Z' } })
    const kortere = nesteSteg(g(oslo('2027-01-06T13:00:00'), [...ferie([4, 5]), a, b], { foresporsel: fa, ventende: [fa], bundne }))
    expect(kortere?.steg.varsle).toMatchObject({ svarfrist: new Date(oslo('2027-01-08T13:00:00')).toISOString() })
  })
  it('avslutter med hvert sitt utfall: ikke nok tid, og en vakt som er borte, bundet eller hos en annen', () => {
    const steg = (entries: CalendarEntry[], extra: Partial<Foresporselgrunnlag> = {}) => nesteSteg(g(TILBAKE, entries, { foresporsel: fa, ventende: [fa], bundne, ...extra }))?.steg
    expect(steg([...ferie([11, 12, 13, 14, 15, 18, 19]), a, b])).toEqual({ avslutt: 'for_sent' })
    expect(steg([a])).toEqual({ avslutt: 'bortfalt' })
    expect(steg([a, { ...b, personId: 'f5' }])).toEqual({ avslutt: 'bortfalt' })
    expect(steg([a, b], { bundne: new Map([...bundne, [b.id, 'X']]) })).toEqual({ avslutt: 'bortfalt' })
    expect(steg([a, b], { kanSvare: new Set(['f4']) })).toEqual({ avslutt: 'bortfalt' })
    // Hindret av initiativtakerens egen dag: byttet går ikke lenger etter reglene.
    expect(steg([a, b, rad('f4', b.date, S.vacation)])).toEqual({ avslutt: 'ugyldig' })
  })
  it('prøvehjelpen regner kollegaen som tilbake nå, også om natten i ferien', () => {
    expect(nesteSteg(g(oslo('2027-01-05T23:00:00'), alle, { foresporsel: fa, ventende: [fa], bundne }), { tilbake: true })?.steg.varsle).toBeTruthy()
  })
})
