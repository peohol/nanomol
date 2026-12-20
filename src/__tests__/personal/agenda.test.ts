/**
 * Den personlige agendaen (#1007, `src/personal/agenda/agenda.ts`) mot en
 * fasit skrevet for hånd: hva «Ukens aktiviteter» og «Min plan» viser for en
 * syntetisk medarbeider (Kari, `f1`) i uke 51 2026 (mandag 14. til søndag 20.
 * desember), med onsdag 16. desember som i dag.
 *
 * - Innholdet: egne vakter og alle egne statuser (også fravær), og bare de
 *   felles aktivitetene som gjelder Kari; ikke kollegers registreringer eller
 *   en aktivitet som bare er synlig for alle.
 * - Ingen dobbeltføring: en status fra en aktivitet som står, står ikke;
 *   koblingen avgjør, ikke navnet.
 * - Overskriften: merknaden for en status, statustypen for en vakt (merknaden
 *   under), tittelen for en aktivitet.
 * - Perioder står én gang, og en påbegynt periode står i dag.
 * - Begrensningen per dag, «Tidligere i uken», «Neste vakt» og «Bare vakter».
 */
import { describe, expect, it } from 'vitest'
import { STATUS_IDS as S } from '@delt/personal/catalog'
import type { Aktivitetsforekomst } from '@delt/personal/aktiviteter'
import type { CalendarEntry, PlannerState } from '@delt/personal/types'
import { agendaposter, nesteVakt, plassering, sammenfoldet, slutttekst, ukeagenda, uketittel, ukespenn, type Agendapost, type Forlopsoppslag } from '../../personal/agenda/agenda'
import { makeState } from './fixtures'

const I_DAG = '2026-12-16'
const UKE = { fra: '2026-12-14', til: '2026-12-20' }
const MOTE = { nokkel: 'mote', navn: 'Møter', ikon: 'kaffe', aktiv: true }
const SOSIALT = { nokkel: 'sosialt', navn: 'Sosialt', ikon: 'heart', aktiv: true }

let n = 0
const reg = (personId: string, date: string, statusId: string, extra: Partial<CalendarEntry> = {}): CalendarEntry => ({ id: `e${++n}`, personId, date, statusId, ruleVersion: 1, ...extra })

const akt = (id: string, dato: string, extra: Partial<Aktivitetsforekomst> = {}): Aktivitetsforekomst => ({
  id,
  dato,
  sluttdato: dato,
  fra: null,
  til: null,
  tittel: `Aktivitet ${id}`,
  beskrivelse: null,
  kategori: MOTE,
  gjentas: false,
  endret: false,
  omfang: { type: 'fagmiljo', id: 'q', navn: 'Q' } as Aktivitetsforekomst['omfang'],
  kan_endre: false,
  gjelder_meg: true,
  ...extra,
})

const tilstand = (entries: CalendarEntry[]): PlannerState => ({ ...makeState(), entries })

/** Det en oppføring viser: dagen, slaget, overskriften, underteksten og tiden. */
const vist = (poster: readonly Agendapost[]) => poster.map((p) => [p.dag, p.slag, p.overskrift, p.undertekst, p.tid ? `${p.tid.start}-${p.tid.end}` : null])

describe('agendaposter: innholdet', () => {
  it('egne vakter og statuser (også fravær og hjemmekontor), ikke kollegers', () => {
    const state = tilstand([
      reg('f1', '2026-12-14', S.homeOffice),
      reg('f1', '2026-12-15', S.duty2, { note: 'Møte 13:00–14:00' }),
      reg('f1', '2026-12-16', S.training, { note: 'Innføring i LC-MS/MS' }),
      reg('f1', '2026-12-17', S.meeting, { note: 'Metodeutvalget', time: { start: 13 * 60, end: 14 * 60 } }),
      reg('f1', '2026-12-18', S.meeting),
      reg('f1', '2026-12-19', S.away),
      reg('f2', '2026-12-16', S.duty1),
      reg('f1', '2026-12-21', S.duty1),
    ])
    const poster = agendaposter({ state, meg: 'f1', today: I_DAG, forekomster: [] }, UKE)
    expect(vist(poster)).toEqual([
      ['2026-12-14', 'status', 'Hjemmekontor', null, null],
      ['2026-12-15', 'vakt', 'Vakt 2', 'Møte 13:00–14:00', null],
      ['2026-12-16', 'status', 'Innføring i LC-MS/MS', null, null],
      ['2026-12-17', 'status', 'Metodeutvalget', null, '780-840'],
      ['2026-12-18', 'status', 'Møte', null, null],
      ['2026-12-19', 'status', 'Borte', null, null],
    ])
    // Statustypen er der for detaljene, også når merknaden er overskriften.
    expect(poster.map((p) => (p.slag === 'aktivitet' ? null : p.status.name))).toEqual(['Hjemmekontor', 'Vakt 2', 'Opplæring', 'Møte', 'Møte', 'Borte'])
  })

  it('aktivitetene som gjelder meg, ikke dem som bare er synlige for alle', () => {
    const forekomster = [akt('r1:2026-12-16', '2026-12-16', { tittel: 'Fagmøte', fra: 9 * 60, til: 10 * 60 }), akt('r2:2026-12-17', '2026-12-17', { tittel: 'Julebord', gjelder_meg: false, synlig: true })]
    const poster = agendaposter({ state: tilstand([]), meg: 'f1', today: I_DAG, forekomster }, UKE)
    expect(vist(poster)).toEqual([['2026-12-16', 'aktivitet', 'Fagmøte', null, '540-600']])
  })

  it('uten egen medarbeider: bare aktivitetene', () => {
    const state = tilstand([reg('f1', '2026-12-16', S.duty1)])
    expect(vist(agendaposter({ state, meg: null, today: I_DAG, forekomster: [akt('r1:2026-12-16', '2026-12-16')] }, UKE)).map((x) => x[1])).toEqual(['aktivitet'])
  })
})

describe('agendaposter: ingen dobbeltføring', () => {
  const fagmote = akt('r1:2026-12-16', '2026-12-16', { tittel: 'Fagmøte', status: S.meeting })

  it('en status fra en aktivitet som står, står ikke', () => {
    const state = tilstand([reg('f1', '2026-12-16', S.meeting, { note: 'Fagmøte', activity: 'r1:2026-12-16' })])
    expect(vist(agendaposter({ state, meg: 'f1', today: I_DAG, forekomster: [fagmote] }, UKE))).toEqual([['2026-12-16', 'aktivitet', 'Fagmøte', null, null]])
  })

  it('står ikke aktiviteten (aktivitetene mangler), står statusen', () => {
    const state = tilstand([reg('f1', '2026-12-16', S.meeting, { note: 'Fagmøte', activity: 'r1:2026-12-16' })])
    expect(vist(agendaposter({ state, meg: 'f1', today: I_DAG, forekomster: [] }, UKE))).toEqual([['2026-12-16', 'status', 'Fagmøte', null, null]])
  })

  it('en egen status med samme navn (en overstyring uten koblingen) står ved siden av aktiviteten', () => {
    const state = tilstand([reg('f1', '2026-12-16', S.meeting, { note: 'Fagmøte' })])
    expect(vist(agendaposter({ state, meg: 'f1', today: I_DAG, forekomster: [fagmote] }, UKE)).map((x) => x[1])).toEqual(['status', 'aktivitet'])
  })

  it('et svar på vaktvalget, eller ny tid og merknad, på møtet fra aktiviteten er ikke et nytt møte (#1106)', () => {
    for (const egen of [reg('f1', '2026-12-16', S.meetingDuty, { note: 'Fagmøte' }), reg('f1', '2026-12-16', S.meeting, { note: 'Fagmøte, rom 4', time: { start: 600, end: 660 } })]) {
      const state = tilstand([{ ...egen, overrides: 'r1:2026-12-16' }])
      expect(vist(agendaposter({ state, meg: 'f1', today: I_DAG, forekomster: [fagmote] }, UKE))).toEqual([['2026-12-16', 'aktivitet', 'Fagmøte', null, null]])
      // Står ikke aktiviteten, står registreringen.
      expect(vist(agendaposter({ state, meg: 'f1', today: I_DAG, forekomster: [] }, UKE)).map((x) => x[1])).toEqual(['status'])
    }
  })

  it('en overstyring med en annen status står ved siden av aktiviteten (#1106)', () => {
    const state = tilstand([reg('f1', '2026-12-16', S.homeOffice, { overrides: 'r1:2026-12-16' })])
    expect(vist(agendaposter({ state, meg: 'f1', today: I_DAG, forekomster: [fagmote] }, UKE)).map((x) => [x[1], x[2]])).toEqual([
      ['status', 'Hjemmekontor'],
      ['aktivitet', 'Fagmøte'],
    ])
    // En aktivitet uten status, eller en annen forekomst, skjuler ingenting.
    const uten = akt('r1:2026-12-16', '2026-12-16', { tittel: 'Fagmøte' })
    const svar = tilstand([reg('f1', '2026-12-16', S.meetingDuty, { note: 'Fagmøte', overrides: 'r1:2026-12-09' })])
    expect(agendaposter({ state: svar, meg: 'f1', today: I_DAG, forekomster: [fagmote] }, UKE)).toHaveLength(2)
    expect(agendaposter({ state: tilstand([reg('f1', '2026-12-16', S.meetingDuty, { overrides: 'r1:2026-12-16' })]), meg: 'f1', today: I_DAG, forekomster: [uten] }, UKE)).toHaveLength(2)
  })

  it('flyttes forekomsten til en annen dag, står overstyringen igjen som en egen status (#1106)', () => {
    // Forekomsten 16. er flyttet til 17. med «bare denne» (samme id, ny dato); svaret 16. gjelder fortsatt.
    const flyttet = akt('r1:2026-12-16', '2026-12-17', { tittel: 'Fagmøte', status: S.meeting })
    const state = tilstand([reg('f1', '2026-12-16', S.meetingDuty, { note: 'Fagmøte', overrides: 'r1:2026-12-16' })])
    expect(vist(agendaposter({ state, meg: 'f1', today: I_DAG, forekomster: [flyttet] }, UKE)).map((x) => [x[0], x[1]])).toEqual([
      ['2026-12-16', 'status'],
      ['2026-12-17', 'aktivitet'],
    ])
    // En overstyring på en av dagene i en flerdagersaktivitet skjules fortsatt.
    const kurs = akt('r1:2026-12-15', '2026-12-15', { tittel: 'Fagmøte', status: S.meeting, sluttdato: '2026-12-17' })
    const dagTo = tilstand([reg('f1', '2026-12-16', S.meetingDuty, { note: 'Fagmøte', overrides: 'r1:2026-12-15' })])
    expect(vist(agendaposter({ state: dagTo, meg: 'f1', today: I_DAG, forekomster: [kurs] }, UKE)).map((x) => x[1])).toEqual(['aktivitet'])
  })

  it('en status fra en annen forekomst i serien (flyttet) skjules bare av sin egen forekomst', () => {
    // Forekomsten 16. er flyttet til 17. (samme id, ny dato); statusen 17. hører til den.
    const flyttet = akt('r1:2026-12-16', '2026-12-17', { tittel: 'Fagmøte', endret: true, gjentas: true })
    const state = tilstand([reg('f1', '2026-12-17', S.meeting, { note: 'Fagmøte', activity: 'r1:2026-12-16' }), reg('f1', '2026-12-18', S.meeting, { note: 'Fagmøte', activity: 'r1:2026-12-18' })])
    expect(vist(agendaposter({ state, meg: 'f1', today: I_DAG, forekomster: [flyttet] }, UKE))).toEqual([
      ['2026-12-17', 'aktivitet', 'Fagmøte', null, null],
      ['2026-12-18', 'status', 'Fagmøte', null, null],
    ])
  })
})

describe('agendaposter: perioder', () => {
  // Ferie mandag 14. til fredag 18. (forløpet fra databasen).
  const ferie: Forlopsoppslag = (id, dato) => (id === 'f1' && dato >= '2026-12-14' && dato <= '2026-12-18' ? { status: S.vacation, fra: '2026-12-14', til: '2026-12-18' } : undefined)
  const dager = ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18']

  it('én gang, i dag når den har begynt, med slutten under', () => {
    const state = tilstand(dager.map((x) => reg('f1', x, S.vacation)))
    expect(vist(agendaposter({ state, meg: 'f1', today: I_DAG, forekomster: [], forlop: ferie }, UKE))).toEqual([['2026-12-16', 'status', 'Ferie', 'Til og med fredag 18. des.', null]])
  })

  it('en dag tatt ut av perioden står ikke som en del av den, heller ikke når den er i dag (#1109, A2V-06)', () => {
    // Borte mandag–onsdag, tirsdagen tatt ut: forløpet går over unntaket, men agendaen viser dagene medarbeideren har.
    const borte: Forlopsoppslag = (_id, dato) => (dato >= '2026-12-14' && dato <= '2026-12-16' ? { status: S.away, fra: '2026-12-14', til: '2026-12-16', unntak: ['2026-12-15'] } : undefined)
    const state = { ...makeState(), entries: ['2026-12-14', '2026-12-16'].map((d) => reg('f1', d, S.away)) }
    const poster = agendaposter({ state, meg: 'f1', today: '2026-12-15', forekomster: [], forlop: borte }, UKE)
    expect(vist(poster)).toEqual([
      ['2026-12-14', 'status', 'Borte', null, null],
      ['2026-12-16', 'status', 'Borte', null, null],
    ])
    expect(ukeagenda(poster, UKE, '2026-12-15').dager.flatMap((d) => (d.dag === '2026-12-15' ? d.poster : []))).toEqual([])
  })

  it('en periode over en helg med en dag tatt ut etter helgen: delen før slutter på fredagen (A2V-06)', () => {
    // Ferie torsdag 10.–onsdag 16., mandag 14. tatt ut; helgen har ingen registrering lenger.
    const ferieMedHull: Forlopsoppslag = (_id, dato) => (dato >= '2026-12-10' && dato <= '2026-12-16' ? { status: S.vacation, fra: '2026-12-10', til: '2026-12-16', unntak: ['2026-12-14'] } : undefined)
    const state = { ...makeState(), entries: ['2026-12-10', '2026-12-11', '2026-12-15', '2026-12-16'].map((d) => reg('f1', d, S.vacation)) }
    const rom = { fra: '2026-12-07', til: '2026-12-20' }
    expect(vist(agendaposter({ state, meg: 'f1', today: '2026-12-08', forekomster: [], forlop: ferieMedHull }, rom))).toEqual([
      ['2026-12-10', 'status', 'Ferie', 'Til og med fredag 11. des.', null],
      ['2026-12-15', 'status', 'Ferie', 'Til og med onsdag 16. des.', null],
    ])
  })

  it('i en annen uke den første dagen som vises; en periode på ubestemt tid «Inntil videre»', () => {
    const apen: Forlopsoppslag = (_id, dato) => (dato >= '2026-12-10' ? { status: S.homeOffice, fra: '2026-12-10', til: '2027-01-31', apen: true } : undefined)
    const state = tilstand(['2026-12-21', '2026-12-22'].map((x) => reg('f1', x, S.homeOffice)))
    const neste = ukespenn('2026-12-21')
    expect(vist(agendaposter({ state, meg: 'f1', today: I_DAG, forekomster: [], forlop: apen }, neste))).toEqual([['2026-12-21', 'status', 'Hjemmekontor', 'Inntil videre', null]])
  })

  it('en periode over årsskiftet sier året', () => {
    const jul: Forlopsoppslag = (_id, dato) => (dato >= '2026-12-28' && dato <= '2027-01-04' ? { status: S.vacation, fra: '2026-12-28', til: '2027-01-04' } : undefined)
    const state = tilstand([reg('f1', '2026-12-28', S.vacation)])
    expect(vist(agendaposter({ state, meg: 'f1', today: I_DAG, forekomster: [], forlop: jul }, ukespenn('2026-12-28')))[0]![3]).toBe('Til og med mandag 4. jan. 2027')
  })

  it('selvstendige aktiviteter og vakter i perioden står for seg', () => {
    const state = tilstand([...dager.filter((x) => x !== '2026-12-17').map((x) => reg('f1', x, S.vacation)), reg('f1', '2026-12-17', S.duty1)])
    const forlop: Forlopsoppslag = (id, dato) => (dato === '2026-12-17' ? undefined : ferie(id, dato))
    const poster = agendaposter({ state, meg: 'f1', today: I_DAG, forekomster: [akt('r9:2026-12-17', '2026-12-17', { tittel: 'Julelunsj', kategori: SOSIALT })], forlop }, UKE)
    expect(vist(poster).map((x) => [x[0], x[2]])).toEqual([
      ['2026-12-16', 'Ferie'],
      ['2026-12-17', 'Vakt 1'],
      ['2026-12-17', 'Julelunsj'],
    ])
  })

  it('ulike merknader i perioden: statustypen som overskrift, merknadene i detaljene', () => {
    const forlop: Forlopsoppslag = (_id, dato) =>
      dato >= '2026-12-14' && dato <= '2026-12-17'
        ? {
            status: S.training,
            fra: '2026-12-14',
            til: '2026-12-17',
            opplysninger: {
              merknader: [
                { verdi: 'Kurs A', spenn: [{ fra: '2026-12-14', til: '2026-12-15' }] },
                { verdi: 'Kurs B', spenn: [{ fra: '2026-12-16', til: '2026-12-17' }] },
              ],
              tider: [],
            },
          }
        : undefined
    const state = tilstand(['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17'].map((x) => reg('f1', x, S.training, { note: x < '2026-12-16' ? 'Kurs A' : 'Kurs B' })))
    const [p] = agendaposter({ state, meg: 'f1', today: I_DAG, forekomster: [], forlop }, UKE)
    expect(p!.overskrift).toBe('Opplæring')
    expect(p!.slag !== 'aktivitet' && p!.merknad).toBe('14.–15. des.: Kurs A · 16.–17. des.: Kurs B')
  })

  it('den samme merknaden hele perioden er overskriften', () => {
    const forlop: Forlopsoppslag = (_id, dato) =>
      dato >= '2026-12-14' && dato <= '2026-12-15'
        ? { status: S.training, fra: '2026-12-14', til: '2026-12-15', opplysninger: { merknader: [{ verdi: 'Kurs A', spenn: [{ fra: '2026-12-14', til: '2026-12-15' }] }], tider: [] } }
        : undefined
    const state = tilstand(['2026-12-14', '2026-12-15'].map((x) => reg('f1', x, S.training, { note: 'Kurs A' })))
    expect(vist(agendaposter({ state, meg: 'f1', today: I_DAG, forekomster: [], forlop }, UKE))).toEqual([['2026-12-14', 'status', 'Kurs A', 'Til og med tirsdag 15. des.', null]])
  })

  it('vakter samles aldri til en periode', () => {
    const forlop: Forlopsoppslag = (_id, dato) => (dato >= '2026-12-16' && dato <= '2026-12-17' ? { status: S.duty1, fra: '2026-12-16', til: '2026-12-17' } : undefined)
    const state = tilstand([reg('f1', '2026-12-16', S.duty1), reg('f1', '2026-12-17', S.duty1)])
    expect(vist(agendaposter({ state, meg: 'f1', today: I_DAG, forekomster: [], forlop }, UKE)).map((x) => x[0])).toEqual(['2026-12-16', '2026-12-17'])
  })

  it('en aktivitet over flere dager står én gang; en gjentakende serie forekomst for forekomst', () => {
    const forekomster = [
      akt('r1:2026-12-14', '2026-12-14', { sluttdato: '2026-12-18', tittel: 'Seminar', fra: 9 * 60, til: 15 * 60 }),
      akt('r2:2026-12-16', '2026-12-16', { tittel: 'Lunsj', gjentas: true }),
      akt('r2:2026-12-17', '2026-12-17', { tittel: 'Lunsj', gjentas: true }),
    ]
    expect(vist(agendaposter({ state: tilstand([]), meg: 'f1', today: I_DAG, forekomster }, UKE))).toEqual([
      ['2026-12-16', 'aktivitet', 'Lunsj', null, null],
      ['2026-12-16', 'aktivitet', 'Seminar', 'Til og med fredag 18. des.', null],
      ['2026-12-17', 'aktivitet', 'Lunsj', null, null],
    ])
  })
})

describe('rekkefølgen og «Bare vakter»', () => {
  it('hele dagen først (vakt, status, aktivitet), så etter klokkeslettet', () => {
    const state = tilstand([reg('f1', '2026-12-16', S.duty1), reg('f2', '2026-12-16', S.duty2)])
    const forekomster = [akt('r1:2026-12-16', '2026-12-16', { tittel: 'Sent', fra: 14 * 60, til: 15 * 60 }), akt('r2:2026-12-16', '2026-12-16', { tittel: 'Tidlig', fra: 8 * 60, til: 9 * 60 }), akt('r3:2026-12-16', '2026-12-16', { tittel: 'Heldag' })]
    expect(vist(agendaposter({ state, meg: 'f1', today: I_DAG, forekomster }, UKE)).map((x) => x[2])).toEqual(['Vakt 1', 'Heldag', 'Tidlig', 'Sent'])
  })

  it('«Bare vakter»: vakter og fremhevede oppgaver, ingen statuser eller aktiviteter', () => {
    const state = tilstand([reg('f1', '2026-12-15', S.referent), reg('f1', '2026-12-16', S.duty1), reg('f1', '2026-12-17', S.vacation), reg('f1', '2026-12-18', S.meeting)])
    const poster = agendaposter({ state, meg: 'f1', today: I_DAG, forekomster: [akt('r1:2026-12-16', '2026-12-16')] }, { ...UKE, bareVakter: true })
    expect(vist(poster).map((x) => x[2])).toEqual(['Referent', 'Vakt 1'])
  })
})

describe('forsidepanelet: begrensningen og uka', () => {
  const egen = (dag: string, i: number): Agendapost => agendaposter({ state: tilstand([reg('f1', dag, S.duty1, { id: `x${i}` })]), meg: 'f1', today: I_DAG, forekomster: [] }, UKE)[0]!
  const aktiviteter = (dag: string, k: number) => agendaposter({ state: tilstand([]), meg: 'f1', today: I_DAG, forekomster: Array.from({ length: k }, (_, i) => akt(`r${i}:${dag}`, dag, { tittel: `A${i}`, fra: (8 + i) * 60, til: (9 + i) * 60 })) }, UKE)

  it('høyst tre står; ellers de to første og «Vis N til»', () => {
    expect(sammenfoldet(aktiviteter('2026-12-17', 3))).toMatchObject({ skjult: 0 })
    const r = sammenfoldet(aktiviteter('2026-12-17', 5))
    expect(r.synlige.map((p) => p.overskrift)).toEqual(['A0', 'A1'])
    expect(r.skjult).toBe(3)
  })

  it('egne registreringer foldes aldri bort, og rekkefølgen står', () => {
    const poster = [...aktiviteter('2026-12-17', 4), egen('2026-12-17', 1)].sort((a, b) => (a.tid?.start ?? -1) - (b.tid?.start ?? -1))
    const r = sammenfoldet(poster)
    expect(r.synlige.map((p) => p.overskrift)).toEqual(['Vakt 1', 'A0'])
    expect(r.skjult).toBe(3)
  })

  it('denne uka: dagene før i dag foldet sammen, i dag alltid (også tom), tomme dager ikke', () => {
    const state = tilstand([reg('f1', '2026-12-14', S.duty1), reg('f1', '2026-12-18', S.homeOffice)])
    const u = ukeagenda(agendaposter({ state, meg: 'f1', today: I_DAG, forekomster: [] }, UKE), UKE, I_DAG)
    expect(u.tidligere.map((d) => d.dag)).toEqual(['2026-12-14'])
    expect(u.dager.map((d) => [d.dag, d.poster.length])).toEqual([
      ['2026-12-16', 0],
      ['2026-12-18', 1],
    ])
  })

  it('en annen uke: alle dagene med noe, ingenting foldet sammen', () => {
    const neste = ukespenn('2026-12-21')
    const state = tilstand([reg('f1', '2026-12-21', S.duty1), reg('f1', '2026-12-23', S.homeOffice)])
    const u = ukeagenda(agendaposter({ state, meg: 'f1', today: I_DAG, forekomster: [] }, neste), neste, I_DAG)
    expect(u.tidligere).toEqual([])
    expect(u.dager.map((d) => d.dag)).toEqual(['2026-12-21', '2026-12-23'])
  })

  it('«Neste vakt» bare når det ikke er flere vakter denne uka', () => {
    const senere = tilstand([reg('f1', '2026-12-14', S.duty1), reg('f1', '2026-12-29', S.duty2), reg('f1', '2027-01-05', S.duty1)])
    expect(nesteVakt(senere, 'f1', I_DAG, UKE.til)).toMatchObject({ dato: '2026-12-29', status: { name: 'Vakt 2' } })
    const iUka = tilstand([reg('f1', '2026-12-18', S.duty1), reg('f1', '2026-12-29', S.duty2)])
    expect(nesteVakt(iUka, 'f1', I_DAG, UKE.til)).toBeNull()
    // Ferie er ingen vakt; uten kjent vakt står ingenting.
    expect(nesteVakt(tilstand([reg('f1', '2026-12-29', S.vacation)]), 'f1', I_DAG, UKE.til)).toBeNull()
  })

  it('ukenavnet, også over årsskiftet', () => {
    expect(uketittel(UKE, I_DAG)).toBe('Uke 51 · 14.–20. des.')
    expect(uketittel(ukespenn('2026-12-31'), I_DAG)).toBe('Uke 53 · 28. des.–3. jan. 2027')
    expect(uketittel(ukespenn('2027-01-06'), I_DAG)).toBe('Uke 1 · 4.–10. jan. 2027')
  })

  it('plasseringen og slutten', () => {
    expect(plassering({ fra: '2026-12-10', til: '2026-12-18' }, UKE, I_DAG)).toBe(I_DAG)
    expect(plassering({ fra: '2026-12-10', til: '2026-12-15' }, UKE, I_DAG)).toBe('2026-12-14')
    expect(plassering({ fra: '2026-12-18', til: '2026-12-25' }, UKE, I_DAG)).toBe('2026-12-18')
    expect(slutttekst('2026-12-18', false, I_DAG)).toBe('Til og med fredag 18. des.')
    expect(slutttekst('2026-12-18', true, I_DAG)).toBe('Inntil videre')
  })
})

describe('agendaposter: flere statuser samme dag (#1028)', () => {
  it('en periode står én gang, og de andre statusene samme dag står hver for seg', () => {
    const dager = ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18']
    // Forskning hele uka; onsdag også Hjemmekontor og et møte. Forløpet slås opp per status.
    const forlop: Forlopsoppslag = (_id, dato, statusId) => (statusId === S.research && dato >= dager[0]! && dato <= dager[4]! ? { status: S.research, fra: dager[0]!, til: dager[4]! } : undefined)
    const state = tilstand([
      ...dager.map((x) => reg('f1', x, S.research)),
      reg('f1', '2026-12-16', S.homeOffice),
      reg('f1', '2026-12-16', S.meeting, { time: { start: 9 * 60, end: 10 * 60 } }),
    ])
    expect(vist(agendaposter({ state, meg: 'f1', today: I_DAG, forekomster: [], forlop }, UKE))).toEqual([
      ['2026-12-16', 'status', 'Forskning', 'Til og med fredag 18. des.', null],
      ['2026-12-16', 'status', 'Hjemmekontor', null, null],
      ['2026-12-16', 'status', 'Møte', null, '540-600'],
    ])
  })

  it('to møteperioder i hver sin serie som begynner samme dag, står begge', () => {
    const forlop: Forlopsoppslag = (_id, dato, statusId, serie) =>
      statusId === S.meeting && serie && dato >= '2026-12-16' && dato <= '2026-12-17' ? { status: S.meeting, fra: '2026-12-16', til: '2026-12-17' } : undefined
    const state = tilstand(['s1', 's2'].flatMap((serie) => ['2026-12-16', '2026-12-17'].map((x) => reg('f1', x, S.meeting, { series: serie }))))
    const poster = agendaposter({ state, meg: 'f1', today: I_DAG, forekomster: [], forlop }, UKE)
    expect(poster.map((p) => [p.overskrift, p.slag !== 'aktivitet' && p.entry.series])).toEqual([
      ['Møte', 's1'],
      ['Møte', 's2'],
    ])
    expect(new Set(poster.map((p) => p.id)).size).toBe(2)
  })
})
