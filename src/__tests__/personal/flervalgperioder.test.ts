/**
 * Flervalget som logiske statuser (#900, del C av #897): en periode er én
 * status, en delvis valgt periode fjerner bare de valgte dagene med mindre hele
 * perioden velges uttrykkelig, og hele perioder kan få en annen status.
 * Syntetiske medarbeidere (f1, f4) og datoer.
 */
import { describe, expect, it } from 'vitest'
import './hjelp'
import { added, d, makeState } from './fixtures'
import { STATUS_IDS as S } from '@delt/personal/catalog'
import { addDays, eachDay, isWeekend } from '@delt/personal/dates'
import type { Forlop } from '@delt/personal/forlop'
import { periodedeler, type Fravaersperiode } from '@delt/personal/fravaersperioder'
import type { Statusserie } from '@delt/personal/statusserier'
import type { IsoDate, PlannerState } from '@delt/personal/types'
import { bytteoperasjoner, fjerneoperasjoner, grupperUtvalg, valgteTidsrom, type Utvalgsgrunnlag } from '../../personal/perioder/utvalg'

const I_DAG = '2026-11-24'
const MAN = '2026-11-30'
const TIR = '2026-12-01'
const ONS = '2026-12-02'
const TOR = '2026-12-03'
const FRE = '2026-12-04'
const UKA = [MAN, TIR, ONS, TOR, FRE]

type Lop = Omit<Forlop, 'medarbeider'> & { personId: string }

/** En serie for f1 med forekomstene skrevet som registreringer, og forløpet den gir. */
function serieperiode(p: Fravaersperiode, dager: readonly IsoDate[], start: PlannerState = makeState()) {
  const serie: Statusserie = { id: 's1', medarbeider: 'f1', revisjon: 3, deler: periodedeler(p), unntak: [] }
  const state: PlannerState = {
    ...start,
    entries: [...start.entries, ...dager.map((dag) => ({ id: `v${dag}`, personId: 'f1', date: dag, statusId: p.status, ruleVersion: start.rules.version, series: 's1' }))],
  }
  return { serie, state }
}

function grunnlag(state: PlannerState, lop: Lop[], ekstra: Partial<Utvalgsgrunnlag> = {}): Utvalgsgrunnlag {
  return {
    state,
    today: I_DAG,
    forlop: (personId, dato) => lop.find((l) => l.personId === personId && l.fra <= dato && (l.apen || dato <= l.til)),
    serier: [],
    hentet: () => true,
    vises: () => true,
    ...ekstra,
  }
}
const celler = (personId: string, dager: readonly IsoDate[]) => dager.map((date) => ({ personId, date }))
const lop = (personId: string, status: string, fra: IsoDate, til: IsoDate, apen = false): Lop => ({ personId, status, fra, til, apen })

describe('en periode er én status i flervalget', () => {
  const { serie, state } = serieperiode({ status: S.vacation, fra: MAN, til: FRE }, UKA)
  const g = grunnlag(state, [lop('f1', S.vacation, MAN, FRE)], { serier: [serie] })

  it('en hel periode teller som én, og fjernes som perioden', () => {
    const deler = grupperUtvalg(g, celler('f1', UKA))
    expect(deler).toHaveLength(1)
    expect(deler[0]).toMatchObject({ status: S.vacation, hel: true, valgte: UKA, periode: { ref: { fra: MAN, til: FRE, serie: 's1' }, blokk: false, apen: false } })
    const { operasjoner, tidligere } = fjerneoperasjoner(deler, () => 'valgte', I_DAG)
    expect(operasjoner).toEqual([{ art: 'fjern', periode: deler[0]!.periode!.ref, fra: MAN }])
    expect(tidligere).toEqual([])
  })

  it('en delvis valgt periode fjerner bare de valgte dagene, med mindre hele perioden velges', () => {
    const deler = grupperUtvalg(g, celler('f1', [TIR, ONS]))
    expect(deler).toHaveLength(1)
    expect(deler[0]!.hel).toBe(false)
    expect(deler[0]!.periode!.dager).toEqual(UKA)
    expect(fjerneoperasjoner(deler, () => 'valgte', I_DAG).operasjoner).toEqual([{ art: 'fjern', periode: deler[0]!.periode!.ref, fra: TIR, til: ONS }])
    expect(fjerneoperasjoner(deler, () => 'hele', I_DAG).operasjoner).toEqual([{ art: 'fjern', periode: deler[0]!.periode!.ref, fra: MAN }])
  })

  it('to tidsrom i samme periode blir to fjerninger i én operasjon, og en delvis periode får ikke ny status', () => {
    const deler = grupperUtvalg(g, celler('f1', [MAN, ONS, TOR]))
    expect(valgteTidsrom(deler[0]!)).toEqual([
      { fra: MAN, til: MAN },
      { fra: ONS, til: TOR },
    ])
    expect(fjerneoperasjoner(deler, () => 'valgte', I_DAG).operasjoner.map((o) => o.art === 'fjern' && [o.fra, o.til])).toEqual([
      [MAN, MAN],
      [ONS, TOR],
    ])
    expect(bytteoperasjoner(deler, S.away)).toBeNull()
  })

  it('hele perioder kan få en annen status, med samme datoer', () => {
    const deler = grupperUtvalg(g, celler('f1', UKA))
    expect(bytteoperasjoner(deler, S.away)).toEqual([{ art: 'kanter', periode: deler[0]!.periode!.ref, fra: MAN, til: FRE, status: S.away }])
    // Samme status: ingenting å endre.
    expect(bytteoperasjoner(deler, S.vacation)).toEqual([])
  })

  it('dager som har vært, står i en serie: hele perioden fjernes fra i dag', () => {
    const deler = grupperUtvalg({ ...g, today: ONS }, celler('f1', UKA))
    const { operasjoner, tidligere } = fjerneoperasjoner(deler, () => 'valgte', ONS)
    expect(operasjoner).toEqual([{ art: 'fjern', periode: deler[0]!.periode!.ref, fra: ONS }])
    expect(tidligere.map((t) => t.datoer)).toEqual([[MAN, TIR]])
  })
})

describe('når en periode regnes som hel', () => {
  it('en skjult helg teller ikke: alle hverdagene valgt er hele perioden', () => {
    const fra = MAN
    const til = addDays(FRE, 7)
    const dager = eachDay(fra, til)
    const { serie, state } = serieperiode({ status: S.vacation, fra, til }, dager)
    const l = [lop('f1', S.vacation, fra, til)]
    const hverdager = dager.filter((x) => !isWeekend(x))
    expect(grupperUtvalg(grunnlag(state, l, { serier: [serie], vises: (x) => !isWeekend(x) }), celler('f1', hverdager))[0]!.hel).toBe(true)
    // Vises helgen, er de samme dagene bare en del av perioden.
    expect(grupperUtvalg(grunnlag(state, l, { serier: [serie] }), celler('f1', hverdager))[0]!.hel).toBe(false)
  })

  it('en periode på ubestemt tid eller utenfor det som er hentet, er aldri hel av en markering', () => {
    const { serie, state } = serieperiode({ status: S.away, fra: MAN }, UKA)
    const apen = grupperUtvalg(grunnlag(state, [lop('f1', S.away, MAN, FRE, true)], { serier: [serie] }), celler('f1', UKA))
    expect(apen[0]).toMatchObject({ hel: false, periode: { apen: true } })
    // «Hele perioden» avslutter den fra starten, uten til.
    expect(fjerneoperasjoner(apen, () => 'hele', I_DAG).operasjoner).toEqual([{ art: 'fjern', periode: apen[0]!.periode!.ref, fra: MAN }])

    const ferie = serieperiode({ status: S.vacation, fra: MAN, til: FRE }, UKA)
    const uhentet = grunnlag(ferie.state, [lop('f1', S.vacation, MAN, FRE)], { serier: [ferie.serie], hentet: () => false })
    expect(grupperUtvalg(uhentet, celler('f1', UKA))[0]!.hel).toBe(false)
  })

  it('en blokk i en periode som gjentas er perioden, og «Hele perioden» utvides aldri til gjentakelsen', () => {
    const neste = addDays(MAN, 14)
    const alle = [...UKA, ...UKA.map((x) => addDays(x, 14))]
    const { serie, state } = serieperiode({ status: S.vacation, fra: MAN, til: FRE, gjentas: { uker: 2, til: addDays(FRE, 14) } }, alle)
    const g = grunnlag(state, [lop('f1', S.vacation, MAN, FRE), lop('f1', S.vacation, neste, addDays(FRE, 14))], { serier: [serie] })
    const hel = grupperUtvalg(g, celler('f1', UKA))
    expect(hel).toHaveLength(1)
    expect(hel[0]).toMatchObject({ hel: true, periode: { blokk: true, ref: { fra: MAN, til: FRE, blokk: MAN } } })
    expect(fjerneoperasjoner(hel, () => 'valgte', I_DAG).operasjoner).toEqual([{ art: 'fjern', periode: hel[0]!.periode!.ref, fra: MAN, til: FRE }])
    // Sett status gjelder aldri gjentakelsen fra flervalget: blokken går dag for dag (#905, kontrollen).
    expect(bytteoperasjoner(hel, S.away)).toBeNull()
    const delvis = grupperUtvalg(g, celler('f1', [TIR]))
    expect(fjerneoperasjoner(delvis, () => 'hele', I_DAG).operasjoner).toEqual([{ art: 'fjern', periode: delvis[0]!.periode!.ref, fra: MAN, til: FRE }])
  })
})

describe('perioder, enkeltdager og tomme celler sammen', () => {
  it('teller de logiske statusene, og en vaktperiode i cellelaget er én status', () => {
    let s = makeState()
    for (const dag of [MAN, TIR, ONS]) s = added(s, d('f1', dag, S.duty1))
    s = added(s, d('f4', TOR, S.duty2))
    const g = grunnlag(s, [lop('f1', S.duty1, MAN, ONS), lop('f4', S.duty2, TOR, TOR)])
    const deler = grupperUtvalg(g, [...celler('f1', [MAN, TIR, ONS]), ...celler('f4', [TOR, FRE])])
    expect(deler.map((x) => [x.medarbeider, x.status, x.valgte.length, x.hel, !!x.periode])).toEqual([
      ['f1', S.duty1, 3, true, true],
      ['f4', S.duty2, 1, true, false],
      ['f4', undefined, 1, true, false],
    ])
    expect(deler[0]!.periode!.ref.serie).toBeUndefined()
    // Ikke bare hele perioder: Sett status går dag for dag som før.
    expect(bytteoperasjoner(deler, S.away)).toBeNull()
    // Den tomme cellen hoppes over; enkeltdagen fjernes som en vanlig registrering.
    expect(fjerneoperasjoner(deler, () => 'valgte', I_DAG).operasjoner).toEqual([
      { art: 'fjern', periode: deler[0]!.periode!.ref, fra: MAN },
      { art: 'fjern', periode: { medarbeider: 'f4', status: S.duty2, fra: TOR, til: TOR }, fra: TOR, til: TOR },
    ])
  })
})
