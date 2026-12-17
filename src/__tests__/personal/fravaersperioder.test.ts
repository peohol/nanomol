/**
 * Fraværsperiodene og de sammenhengende statusene i domenet (#843,
 * docs/personal-aktiviteter.md §14, personal-design.md §2 «Sammenhengende
 * statuser»): forløpene og pillene alle visningene bruker, tekstene for
 * slutten, hvilke serier som er perioder, avslutningen, og når en ny
 * gjentakelse blir gjort om til en periode. Det samme på serveren prøves i
 * `perioder.db.test.ts`.
 */
import { describe, expect, it } from 'vitest'
import { defaultRuleSet, STATUS_IDS as S, workCalendarOf } from '@delt/personal/catalog'
import { validateRules } from '@delt/personal/commands'
import { addDays } from '@delt/personal/dates'
import { brodager, datospenn, flereDager, forlopRundt, fortsetterEtter, fravaerendeAlle, kortDato, piller, relativDag, setning, sluttekst } from '@delt/personal/forlop'
import {
  avslutningstekst,
  avsluttPeriode,
  blokkenPaa,
  endrePeriodeFra,
  gjentakelsesfeilForPeriode,
  iPerioden,
  kanVaerePeriode,
  kanGjentaPeriode,
  PERIODEMELDING,
  PERIODEREGEL,
  periodedeler,
  periodefeil,
  periodeFraRegel,
  periodensFridager,
  periodetekst,
  somPeriode,
  type Fravaersperiode,
} from '@delt/personal/fravaersperioder'
import type { Gjentakelse } from '@delt/personal/gjentakelse'
import { ubestemtTid } from '@delt/personal/perioder'
import type { Seriedel } from '@delt/personal/statusserier'
import { periodenesBrodager, periodeRegler } from '@delt/personal/rules'
import type { IsoDate, PlannerState } from '@delt/personal/types'
import { makeState } from './fixtures'

const I_DAG = '2026-12-09' // onsdag
const rules = defaultRuleSet()
const brorules = { ...rules, periodsBridgeDaysOff: true }

describe('forløpene', () => {
  const kalender: Record<IsoDate, string> = {
    '2026-12-07': S.away,
    '2026-12-08': S.away,
    '2026-12-09': S.away,
    '2026-12-10': S.homeOffice,
    '2026-12-11': S.away,
  }
  const kjent = { status: (d: IsoDate) => kalender[d], fra: '2026-12-07', til: '2026-12-13' }

  it('finner de påfølgende dagene med den samme statusen, og et unntak avslutter forløpet', () => {
    expect(forlopRundt(kjent, '2026-12-08')).toEqual({ status: S.away, fra: '2026-12-07', til: '2026-12-09' })
    expect(forlopRundt(kjent, '2026-12-11')).toEqual({ status: S.away, fra: '2026-12-11', til: '2026-12-11' })
    expect(forlopRundt(kjent, '2026-12-12')).toBeUndefined()
    expect(flereDager(forlopRundt(kjent, '2026-12-08'))).toBe(true)
    expect(flereDager(forlopRundt(kjent, '2026-12-11'))).toBe(false)
    // Slutten sies bare når forløpet fortsetter etter dagen som vises (#1021).
    expect(fortsetterEtter(forlopRundt(kjent, '2026-12-08'), '2026-12-08')).toBe(true)
    expect(fortsetterEtter(forlopRundt(kjent, '2026-12-09'), '2026-12-09')).toBe(false)
    expect(fortsetterEtter(forlopRundt(kjent, '2026-12-11'), '2026-12-11')).toBe(false)
    expect(fortsetterEtter({ til: '2026-12-09', apen: true }, '2026-12-09')).toBe(true)
    expect(fortsetterEtter(undefined, '2026-12-09')).toBe(false)
  })

  it('går videre utenfor utsnittet med databasens forløp, også på ubestemt tid', () => {
    const ferie = { status: (d: IsoDate) => (d >= '2026-12-12' ? S.vacation : undefined), fra: '2026-12-07', til: '2026-12-13' }
    expect(forlopRundt(ferie, '2026-12-13', [{ status: S.vacation, fra: '2026-12-12', til: '2027-01-05' }])).toEqual({ status: S.vacation, fra: '2026-12-12', til: '2027-01-05' })
    expect(forlopRundt(ferie, '2026-12-12', [{ status: S.vacation, fra: '2026-12-01', til: '2027-01-05', apen: true }])).toEqual({
      status: S.vacation,
      fra: '2026-12-12',
      til: '2027-01-05',
      apen: true,
    })
    // En annen status i databasens forløp forlenger ingenting.
    expect(forlopRundt(ferie, '2026-12-13', [{ status: S.away, fra: '2026-12-12', til: '2027-01-05' }])?.til).toBe('2026-12-13')
  })

  it('pillene er tilstøtende celler med den samme nøkkelen, minst to', () => {
    expect(piller(['a', 'a', undefined, 'b', 'b', 'b', 'a'], (x) => x)).toEqual([
      { start: 0, lengde: 2 },
      { start: 3, lengde: 3 },
    ])
    expect(piller(['a'], (x) => x)).toEqual([])
    expect(piller([undefined, undefined], (x) => x)).toEqual([])
  })

  it('#849: går over tomme fridager der periodene går over fridagene, men ikke over en registrering eller en arbeidsdag', () => {
    const bro = { ...rules, periodsBridgeDaysOff: true }
    // Lørdag 12. og søndag 13. des. er brodager bare med regelen; mandag aldri.
    expect(['2026-12-12', '2026-12-13', '2026-12-14'].map(brodager(bro, () => bro))).toEqual([true, true, false])
    expect(brodager(rules, () => rules)('2026-12-12')).toBe(false)
    const opplaering: Record<IsoDate, string> = { '2026-12-10': S.training, '2026-12-11': S.training, '2026-12-14': S.training, '2026-12-15': S.training }
    const k = { status: (d: IsoDate) => opplaering[d], fra: '2026-12-07', til: '2026-12-20', bro: brodager(bro, () => bro) }
    expect(forlopRundt(k, '2026-12-11')).toEqual({ status: S.training, fra: '2026-12-10', til: '2026-12-15' })
    expect(forlopRundt({ ...k, bro: undefined }, '2026-12-11')).toEqual({ status: S.training, fra: '2026-12-10', til: '2026-12-11' })
    expect(forlopRundt({ ...k, status: (d) => (d === '2026-12-12' ? S.homeOffice : opplaering[d]) }, '2026-12-11')?.til).toBe('2026-12-11')
    // Bare tomme brodager mot kanten: databasens forløp gir resten.
    const kant = { ...k, til: '2026-12-13' }
    expect(forlopRundt(kant, '2026-12-11', [{ status: S.training, fra: '2026-12-10', til: '2026-12-18' }])?.til).toBe('2026-12-18')
    // Pillene: en tom brodag mellom to celler med den samme nøkkelen bryter ikke; ved kanten er den ikke med.
    const celler = ['a', 'a', 'fri', 'fri', 'a', 'fri', undefined, 'a', 'fri'] as const
    expect(piller(celler, (x) => (x === 'a' ? x : undefined), (x) => x === 'fri')).toEqual([{ start: 0, lengde: 5 }])
  })

  it('#989: periodene følger de samme reglene før og etter i dag: oppsettet som gjelder nå, og fridagene etter datoen', () => {
    // Oppsettet som gjaldt til 9. des. hadde verken `periodsBridgeDaysOff` eller helligdagene; det som gjelder nå, har begge.
    const for_ = { ...rules, version: 1, effectiveFrom: '2026-01-01', workCalendar: { ...workCalendarOf(rules), holidayCalendar: 'none' as const } }
    const na = { ...brorules, version: 2, effectiveFrom: '2026-12-09' }
    const state: PlannerState = { ...makeState(), rules: na, ruleVersions: [for_], ruleVersionSeq: 2 }
    const bro = periodenesBrodager(state, I_DAG)
    // Helgen i november (før versjonen) og i januar (etter i dag) går periodene over likt; mandagen aldri.
    expect(['2026-11-07', '2026-11-08', '2026-11-09'].map(bro)).toEqual([true, true, false])
    expect(['2027-01-09', '2027-01-10', '2027-01-11'].map(bro)).toEqual([true, true, false])
    // Hvilke dager som er fridager, følger arbeidskalenderen for datoen: 1. mai 2026 var ingen helligdag da, 17. mai 2027 er det.
    expect([bro('2026-05-01'), bro('2027-05-17')]).toEqual([false, true])
    // Tre uker med Opplæring i november er ett forløp over helgene, som tre uker i januar.
    const forlop = (fra: IsoDate) => {
      const uker = new Set(Array.from({ length: 19 }, (_, i) => addDays(fra, i)).filter((d) => !bro(d)))
      return forlopRundt({ status: (d) => (uker.has(d) ? S.training : undefined), fra: addDays(fra, -7), til: addDays(fra, 28), bro }, addDays(fra, 9))
    }
    expect(forlop('2026-11-02')).toEqual({ status: S.training, fra: '2026-11-02', til: '2026-11-20' })
    expect(forlop('2027-01-04')).toEqual({ status: S.training, fra: '2027-01-04', til: '2027-01-22' })
    // Det periodene ellers følger (hvilke statuser som kan være perioder, serieperiodene), er oppsettet som gjelder nå.
    expect(periodeRegler(state)).toBe(na)
  })

  it('«Borte hele uken» krever fravær alle arbeidsdagene, og ikke bare ønsker', () => {
    const dager = ['2026-12-07', '2026-12-08']
    expect(fravaerendeAlle(dager, () => 'fravaer')).toBe(true)
    expect(fravaerendeAlle(dager, (d) => (d === dager[0] ? 'onske' : 'fravaer'))).toBe(true)
    expect(fravaerendeAlle(dager, () => 'onske')).toBe(false)
    expect(fravaerendeAlle(dager, (d) => (d === dager[0] ? undefined : 'fravaer'))).toBe(false)
    expect(fravaerendeAlle([], () => 'fravaer')).toBe(false)
  })
})

describe('tekstene', () => {
  it('kort dato med år bare når det er et annet år', () => {
    expect(kortDato('2026-12-14', I_DAG)).toBe('14. des.')
    expect(kortDato('2027-01-05', I_DAG)).toBe('5. jan. 2027')
    expect(kortDato('2026-03-01', I_DAG)).toBe('1. mars')
    expect(datospenn('2026-12-10', '2026-12-20', I_DAG)).toBe('10.–20. des.')
    expect(datospenn('2026-11-28', '2026-12-03', I_DAG)).toBe('28. nov.–3. des.')
    expect(datospenn('2026-12-20', '2027-01-05', I_DAG)).toBe('20. des.–5. jan. 2027')
  })

  it('relative dager på forsiden: i dag, i morgen, ukedagen, neste uke, ellers datoen', () => {
    expect(relativDag(I_DAG, I_DAG)).toBe('i dag')
    expect(relativDag('2026-12-10', I_DAG)).toBe('i morgen')
    expect(relativDag('2026-12-11', I_DAG)).toBe('fredag')
    expect(relativDag('2026-12-15', I_DAG)).toBe('tirsdag neste uke')
    expect(relativDag('2026-12-23', I_DAG)).toBe('23. des.')
  })

  it('slutten: t.o.m. eller inntil videre, med stor forbokstav i pillene', () => {
    expect(sluttekst({ til: '2026-12-14' }, I_DAG)).toBe('t.o.m. 14. des.')
    expect(sluttekst({ til: '2026-12-11' }, I_DAG, { relativ: true })).toBe('t.o.m. fredag')
    expect(sluttekst({ til: '2027-01-05' }, I_DAG, { stor: true })).toBe('T.o.m. 5. jan. 2027')
    expect(sluttekst({ til: '2026-12-14', apen: true }, I_DAG, { stor: true })).toBe('Inntil videre')
  })
})

describe('periodene', () => {
  const daglig = (x: Partial<Gjentakelse> = {}): Gjentakelse => ({ ...PERIODEREGEL, ...x })
  const del = (fra: IsoDate, x: Partial<Seriedel> = {}): Seriedel => ({ fra, anker: fra, status: S.vacation, regel: PERIODEREGEL, ...x })

  it('#860: hver status som kan gjentas, lagres som serieperiode; bare Borte kan gjelde på ubestemt tid', () => {
    expect([S.away, S.vacation, S.wishOff, S.training, S.research, S.homeOffice].every((x) => kanVaerePeriode(rules, x))).toBe(true)
    // En vakt er også en periode, men som vanlige registreringer dag for dag (ingen serie).
    expect(kanVaerePeriode(rules, S.duty1)).toBe(false)
    expect(rules.statuses.filter((x) => ubestemtTid(rules, x.id)).map((x) => x.id)).toEqual([S.away])
  })

  it('oppsettet avviser ubestemt tid for en status som bemannes, og et ukjent valg', () => {
    expect(validateRules(rules)).toEqual([])
    const feil = { ...rules, statuses: rules.statuses.map((s) => (s.id === S.duty1 ? { ...s, indefinite: true } : s)) }
    expect(validateRules(feil)).toEqual(['«Vakt 1» kan ikke gjelde på ubestemt tid: bare statuser som kan gjentas.'])
    const ukjent = { ...rules, statuses: rules.statuses.map((s) => (s.id === S.away ? { ...s, indefinite: 'kanskje' as never } : s)) }
    expect(validateRules(ukjent)).toEqual(['«Borte» har ukjent valg for ubestemt tid.'])
  })

  it('#849: en periode med en status som gjelder arbeidsdager, hopper over helgen og helligdagene; fravær hopper ikke over noe', () => {
    const person = { id: 'p1', name: 'Person p1', categoryId: 'lis', qualifications: [], active: true }
    // Fra torsdag 31. des. til onsdag 6. jan.: nyttårsdagen, helgen.
    const p: Fravaersperiode = { status: S.training, fra: '2026-12-31', til: '2027-01-06' }
    const fridager = (x: Fravaersperiode, fra: IsoDate, til: IsoDate) => periodensFridager(periodedeler(x), person, () => rules, fra, til)
    expect(fridager(p, '2026-12-09', '2027-12-31')).toEqual(['2027-01-01', '2027-01-02', '2027-01-03'])
    expect(fridager(p, '2026-12-09', '2027-01-01')).toEqual(['2027-01-01'])
    expect(fridager(p, '2027-01-02', '2027-12-31')).toEqual(['2027-01-02', '2027-01-03'])
    expect(fridager({ ...p, status: S.vacation }, '2026-12-09', '2027-12-31')).toEqual([])
  })

  it('en serie er en periode når hver del er daglig med det samme innholdet og uten hull', () => {
    expect(somPeriode({ deler: periodedeler({ status: S.vacation, fra: '2026-12-10', til: '2026-12-20' }) }, rules)).toEqual({
      status: S.vacation,
      fra: '2026-12-10',
      til: '2026-12-20',
    })
    // Splittet ved «Denne og alle fremtidige» uten endring: fortsatt én periode.
    expect(somPeriode({ deler: [del('2026-12-10', { til: '2026-12-14' }), del('2026-12-15', { til: '2026-12-20' })] }, rules)?.til).toBe('2026-12-20')
    // Ulik merknad, et hull, ukentlig og en status som ikke kan være periode: ingen periode.
    expect(somPeriode({ deler: [del('2026-12-10', { til: '2026-12-14' }), del('2026-12-15', { merknad: 'Sydentur' })] }, rules)).toBeNull()
    expect(somPeriode({ deler: [del('2026-12-10', { til: '2026-12-14' }), del('2026-12-16')] }, rules)).toBeNull()
    expect(somPeriode({ deler: [del('2026-12-10', { regel: { frekvens: 'uke', intervall: 1, ukedager: [1, 2, 3, 4, 5], slutt: { type: 'aldri' } } })] }, rules)).toBeNull()
    expect(somPeriode({ deler: [del('2026-12-10', { status: S.homeOffice })] }, rules)).toBeNull()
    // Daglig med regelens egen sluttdato.
    expect(somPeriode({ deler: [del('2026-12-10', { regel: daglig({ slutt: { type: 'dato', dato: '2026-12-12' } }) })] }, rules)?.til).toBe('2026-12-12')
    // Uten slutt: Borte er en periode på ubestemt tid, Ferie og Ønske om fri forblir vanlige gjentakelser (som `periodeFraRegel`).
    expect(somPeriode({ deler: [del('2026-12-10', { status: S.away })] }, rules)).toEqual({ status: S.away, fra: '2026-12-10' })
    expect(somPeriode({ deler: [del('2026-12-10')] }, rules)).toBeNull()
    expect(somPeriode({ deler: [del('2026-12-10', { status: S.wishOff })] }, rules)).toBeNull()
  })

  it('valideringen: fra i dag, til-dato for Ferie, ikke før fra-datoen eller i dag', () => {
    expect(periodefeil(false, { fra: '2026-12-08', til: '2026-12-10' }, I_DAG)).toBe(PERIODEMELDING.start)
    expect(periodefeil(false, { fra: '2026-12-08', til: '2026-12-10' }, I_DAG, true)).toBeNull()
    expect(periodefeil(false, { fra: I_DAG }, I_DAG)).toBe(PERIODEMELDING.tilMangler)
    expect(periodefeil(true, { fra: I_DAG }, I_DAG)).toBeNull()
    expect(periodefeil(true, { fra: '2026-12-12', til: '2026-12-11' }, I_DAG)).toBe(PERIODEMELDING.tilForFra)
    expect(periodefeil(false, { fra: '2026-12-01', til: '2026-12-08' }, I_DAG, true)).toBe(PERIODEMELDING.tilForIDag)
    // Vaktplanansvarlige (#945): en periode med slutt kan ligge før i dag; på ubestemt tid begynner den fortsatt fra i dag.
    expect(periodefeil(false, { fra: '2026-12-01', til: '2026-12-03' }, I_DAG, false, true)).toBeNull()
    expect(periodefeil(false, { fra: '2026-12-03', til: '2026-12-01' }, I_DAG, false, true)).toBe(PERIODEMELDING.tilForFra)
    expect(periodefeil(true, { fra: '2026-12-01' }, I_DAG, false, true)).toBe(PERIODEMELDING.start)
  })

  it('avslutningen slutter dagen før, og sletter alt fra i dag på den første dagen', () => {
    const s = { deler: periodedeler({ status: S.vacation, fra: '2026-12-10', til: '2026-12-20' }), unntak: [{ dato: '2026-12-12', art: 'endret' as const }, { dato: '2026-12-18', art: 'slettet' as const }] }
    const p = { fra: '2026-12-10' }
    const a = avsluttPeriode(s, p, '2026-12-15', I_DAG)
    expect(a).toEqual({ deler: [{ ...s.deler[0], til: '2026-12-14' }], unntak: [{ dato: '2026-12-12', art: 'endret' }], slettes: false })
    expect(avsluttPeriode(s, p, '2026-12-10', I_DAG)).toEqual({ deler: [], unntak: [], slettes: true })
    expect(avslutningstekst({ fra: '2026-12-10', til: '2026-12-20' }, 'Ferie', '2026-12-15', I_DAG)).toBe('Perioden blir Ferie 10.–14. des.')
    expect(avslutningstekst({ fra: '2026-12-10', til: '2026-12-20' }, 'Ferie', '2026-12-10', I_DAG)).toBe('Perioden Ferie 10.–20. des. slettes.')
    expect(periodetekst({ fra: '2026-12-10' }, 'Borte', I_DAG)).toBe('Borte fra 10. des., ubestemt tid')
  })
})

describe('perioder som gjentas (#849, §14.5)', () => {
  // Ferie mandag–fredag annenhver uke fra 14. des. til og med 26. feb.
  const p: Fravaersperiode = { status: S.vacation, fra: '2026-12-14', til: '2026-12-18', gjentas: { uker: 2, til: '2027-02-26' } }
  const regel = { frekvens: 'uke' as const, intervall: 2, ukedager: [1, 2, 3, 4, 5], slutt: { type: 'aldri' as const } }
  const deler = periodedeler(p)

  it('lagres som en ukentlig gjentakelse med blokkens ukedager og slutten i delen, og leses tilbake', () => {
    expect(deler).toEqual([{ fra: '2026-12-14', anker: '2026-12-14', til: '2027-02-26', status: S.vacation, regel }])
    expect(somPeriode({ deler }, rules)).toEqual(p)
    // Den samme gjentakelsen laget med «Gjenta» er også en periode som gjentas; uten slutt bare for Borte.
    expect(somPeriode({ deler: [{ ...deler[0]!, til: undefined }] }, rules)).toBeNull()
    expect(somPeriode({ deler: [{ ...deler[0]!, status: S.away, til: undefined }] }, rules)).toEqual({ status: S.away, fra: '2026-12-14', til: '2026-12-18', gjentas: { uker: 2 } })
    // Ukedager med hull, eller et fast antall: en vanlig gjentakelse.
    expect(somPeriode({ deler: [{ ...deler[0]!, regel: { ...regel, ukedager: [1, 3] } }] }, rules)).toBeNull()
    expect(somPeriode({ deler: [{ ...deler[0]!, regel: { ...regel, slutt: { type: 'antall', antall: 4 } } }] }, rules)).toBeNull()
  })

  it('blokken dagen er i, og dagene i perioden er bare forekomstene', () => {
    expect(blokkenPaa(p, '2026-12-30')).toEqual({ fra: '2026-12-28', til: '2027-01-01' })
    expect(['2026-12-14', '2026-12-18', '2026-12-19', '2026-12-21', '2026-12-28', '2027-03-01'].map((d) => iPerioden({ deler }, d))).toEqual([true, true, false, false, true, false])
  })

  it('kan bare gjentas innenfor én uke, med 1–12 uker imellom, og slutten etter den første blokken', () => {
    expect([kanGjentaPeriode(p), kanGjentaPeriode({ fra: '2026-12-18', til: '2026-12-21' }), kanGjentaPeriode({ fra: '2026-12-14' })]).toEqual([true, false, false])
    expect(gjentakelsesfeilForPeriode(false, { fra: '2026-12-18', til: '2026-12-21' }, { uker: 2 })).toBe(PERIODEMELDING.blokk)
    expect(gjentakelsesfeilForPeriode(true, { fra: '2026-12-14' }, { uker: 2 })).toBe(PERIODEMELDING.tilMangler)
    expect(gjentakelsesfeilForPeriode(false, p, { uker: 13, til: '2027-01-01' })).toBe(PERIODEMELDING.uker)
    expect(gjentakelsesfeilForPeriode(false, p, { uker: 2 })).toBe(PERIODEMELDING.gjentasTil)
    expect(gjentakelsesfeilForPeriode(true, p, { uker: 2 })).toBeNull()
    expect(gjentakelsesfeilForPeriode(false, p, { uker: 2, til: '2026-12-16' })).toBe(PERIODEMELDING.gjentasForTil)
    expect(gjentakelsesfeilForPeriode(false, p, p.gjentas!)).toBeNull()
  })

  it('tekstene sier dagene, takten og slutten', () => {
    expect(periodetekst(p, 'Ferie', I_DAG)).toBe(`Ferie mandag–fredag hver 2. uke fra ${kortDato('2026-12-14', I_DAG)}, t.o.m. ${kortDato('2027-02-26', I_DAG)}`)
    expect(periodetekst({ ...p, til: p.fra, gjentas: { uker: 1 } }, 'Borte', I_DAG)).toBe(`Borte mandag hver uke fra ${kortDato('2026-12-14', I_DAG)}, ubestemt tid`)
    expect(avslutningstekst(p, 'Ferie', '2026-12-28', I_DAG)).toBe(setning(`Ferie gjentas ikke lenger f.o.m. ${kortDato('2026-12-28', I_DAG)}`))
  })

  it('en endring gjelder fra blokken og fremover; det før står', () => {
    // Hver 3. uke, tirsdag–torsdag, fra blokken 28. des.
    const ny = endrePeriodeFra(deler, '2026-12-29', { ...p, fra: '2026-12-29', til: '2026-12-31', gjentas: { uker: 3, til: '2027-03-31' } })
    expect(ny).toEqual([
      { ...deler[0]!, til: '2026-12-28' },
      { fra: '2026-12-29', anker: '2026-12-29', til: '2027-03-31', status: S.vacation, regel: { ...regel, intervall: 3, ukedager: [2, 3, 4] } },
    ])
    // Bare slutten endret: den samme takten fra blokken som er åpnet.
    const slutt = endrePeriodeFra(deler, '2026-12-28', { ...p, fra: '2026-12-28', til: '2027-01-01', gjentas: { uker: 2, til: '2027-01-31' } })
    expect(slutt).toEqual([
      { ...deler[0]!, til: '2026-12-27' },
      { ...deler[0]!, fra: '2026-12-28', anker: '2026-12-28', til: '2027-01-31' },
    ])
    expect(['2026-12-28', '2027-01-04', '2027-01-11', '2027-01-25', '2027-02-08'].map((d) => iPerioden({ deler: slutt }, d))).toEqual([true, false, true, true, false])
  })

  it('en blokk flyttet til en annen uke lagres der den ble valgt, med ny takt derfra (kontrollen av #852)', () => {
    const flyttet = (kutt: string, fra: string, til: string) => ({ deler: endrePeriodeFra(deler, kutt, { ...p, fra, til }) })
    // Blokken 28. des.–1. jan. flyttet en uke frem: 28. des. er tom, 4. jan. er ferie, og takten går fra 4. jan.
    const frem = flyttet('2026-12-28', '2027-01-04', '2027-01-08')
    expect(['2026-12-14', '2026-12-28', '2027-01-01', '2027-01-04', '2027-01-08', '2027-01-11', '2027-01-18'].map((d) => iPerioden(frem, d))).toEqual([true, false, false, true, true, false, true])
    // Flyttet en uke tilbake: 21. des. er ferie, 28. des. er tom, og 14. des. står.
    const tilbake = flyttet('2026-12-21', '2026-12-21', '2026-12-25')
    expect(['2026-12-14', '2026-12-21', '2026-12-25', '2026-12-28', '2027-01-04'].map((d) => iPerioden(tilbake, d))).toEqual([true, true, true, false, true])
    // En pågående blokk (i dag er onsdag 30. des.): endringen gjelder fra i dag, men takten fra blokkens start.
    const pagaende = endrePeriodeFra(deler, '2026-12-30', { ...p, fra: '2026-12-28', til: '2027-01-01', gjentas: { uker: 3, til: '2027-02-26' } })
    expect(pagaende[pagaende.length - 1]).toMatchObject({ fra: '2026-12-30', anker: '2026-12-28', regel: { intervall: 3 } })
    expect(['2026-12-30', '2027-01-01', '2027-01-11', '2027-01-18', '2027-01-22'].map((d) => iPerioden({ deler: pagaende }, d))).toEqual([true, true, false, true, true])
  })

  it('avsluttes fra en blokk, og slettes fra den første som kommer', () => {
    const s = { deler, unntak: [] }
    expect(avsluttPeriode(s, p, '2026-12-28', I_DAG)).toEqual({ deler: [{ ...deler[0]!, til: '2026-12-27' }], unntak: [], slettes: false })
    expect(avsluttPeriode(s, p, '2026-12-14', I_DAG).slettes).toBe(true)
  })
})

describe('en ny gjentakelse som er en periode (Peder 9.12)', () => {
  const hverdager = (slutt: Gjentakelse['slutt']): Gjentakelse => ({ frekvens: 'uke', intervall: 1, ukedager: [1, 2, 3, 4, 5], slutt })
  const tilDato = { type: 'dato', dato: '2026-12-24' } as const

  it('hver dag blir en periode til den siste forekomsten, med innholdet', () => {
    expect(periodeFraRegel(rules, I_DAG, { status: S.vacation, merknad: 'Hytta' }, { ...PERIODEREGEL, slutt: tilDato })).toEqual({
      status: S.vacation,
      fra: I_DAG,
      til: '2026-12-24',
      merknad: 'Hytta',
    })
    expect(periodeFraRegel(rules, I_DAG, { status: S.away }, { ...PERIODEREGEL, slutt: { type: 'antall', antall: 3 } })?.til).toBe(addDays(I_DAG, 2))
    // Borte uten slutt: på ubestemt tid. Ferie uten slutt: står som gjentakelse.
    expect(periodeFraRegel(rules, I_DAG, { status: S.away }, PERIODEREGEL)).toEqual({ status: S.away, fra: I_DAG })
    expect(periodeFraRegel(rules, I_DAG, { status: S.vacation }, PERIODEREGEL)).toBeNull()
  })

  it('alle hverdager blir en periode med helgene bare der periodene går over fridagene', () => {
    expect(periodeFraRegel(rules, I_DAG, { status: S.vacation }, hverdager(tilDato))).toBeNull()
    expect(periodeFraRegel(brorules, I_DAG, { status: S.vacation }, hverdager(tilDato))).toEqual({ status: S.vacation, fra: I_DAG, til: '2026-12-24' })
    // Ikke alle arbeidsdagene, annenhver uke, eller en vakt (perioden er da registreringer dag for dag): står som gjentakelse.
    expect(periodeFraRegel(brorules, I_DAG, { status: S.vacation }, { ...hverdager(tilDato), ukedager: [1, 2, 3] })).toBeNull()
    expect(periodeFraRegel(brorules, I_DAG, { status: S.vacation }, { ...hverdager(tilDato), intervall: 2 })).toBeNull()
    expect(periodeFraRegel(brorules, I_DAG, { status: S.duty1 }, { ...PERIODEREGEL, slutt: tilDato })).toBeNull()
  })
})
