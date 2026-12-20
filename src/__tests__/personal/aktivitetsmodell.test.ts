/**
 * Det redigeringen av de felles aktivitetene bygger på (#701, B2/B3,
 * `src/personal/aktiviteter/modell.ts`): utkastene, valgene i «Bare denne dagen /
 * Denne og alle fremtidige / Hele gjentakelsen» og det som sendes for hvert valg.
 * Bare syntetiske data.
 */
import { describe, expect, it } from 'vitest'
import { segmentforekomster, STANDARDKATEGORIER, type Aktivitetsserie, type Fridagsregel } from '@delt/personal/aktiviteter'
import { defaultRuleSet } from '@delt/personal/catalog'
import { hopperOver } from '@delt/personal/gjentakelse'
import { calendarDayKind } from '@delt/personal/people'
import {
  dagerMellom,
  effektivDato,
  forekomsterI,
  kanFolgeSerien,
  klokkeslett,
  malgruppetekst,
  minutter,
  nyttUtkast,
  omfangForEndring,
  omfangForSletting,
  omfangsgrense,
  sluttdato,
  tilLagring,
  utkastFraSerie,
} from '../../personal/aktiviteter/modell'

const I_DAG = '2026-12-09' // en onsdag
const mote = STANDARDKATEGORIER[0]!
const sosialt = STANDARDKATEGORIER[1]!

/** En ukentlig serie på onsdager fra 2. desember, fire ganger. */
const serie = (s: Partial<Aktivitetsserie> = {}): Aktivitetsserie => ({
  id: 's1',
  rot: 'r1',
  revisjon: 3,
  omfang: { type: 'fagmiljo', id: 'f', navn: 'Fagmiljø Q' },
  kategori: mote,
  tittel: 'Fagmøte',
  beskrivelse: null,
  start: '2026-12-02',
  gyldig_fra: null,
  slutt: null,
  dager: 1,
  fra: 540,
  til: 600,
  regel: { frekvens: 'uke', intervall: 1, ukedager: [3], slutt: { type: 'antall', antall: 4 } },
  malgruppe: { type: 'alle' },
  eier: { id: 'k1' },
  opprettet_av: { id: 'k1' },
  opprettet_kl: '2026-12-01T10:00:00Z',
  endret_kl: '2026-12-01T10:00:00Z',
  unntak: [],
  opprinnelig: null,
  ...s,
})

/** Forekomsten fra `dato` flyttet til `ny` for seg (`endret`). */
const flyttet = (dato: string, ny: string) => ({
  dato,
  art: 'endret' as const,
  ny_dato: ny,
  dager: 1,
  fra: 540,
  til: 600,
  kategori: mote,
  tittel: 'Flyttet',
  beskrivelse: null,
  malgruppe: { type: 'alle' as const },
})

describe('utkastene', () => {
  it('lager en ny aktivitet i den første aktive kategorien, hele dagen (§10.3), for alle og uten gjentakelse', () => {
    expect(nyttUtkast(I_DAG, [{ ...mote, aktiv: false }, sosialt])).toEqual({
      kategori: 'sosialt',
      tittel: '',
      beskrivelse: null,
      start: I_DAG,
      dager: 1,
      fra: null,
      til: null,
      regel: null,
      malgruppe: { type: 'alle' },
    })
  })

  it('åpner en forekomst med seriens felt, og med det et endret unntak overstyrer', () => {
    const s = serie({
      unntak: [
        {
          dato: '2026-12-16',
          art: 'endret',
          ny_dato: '2026-12-17',
          dager: 2,
          fra: null,
          til: null,
          kategori: sosialt,
          tittel: 'Julelunsj',
          beskrivelse: 'Syntetisk',
          malgruppe: { type: 'personer', personer: ['m1'] },
        },
      ],
    })
    expect(utkastFraSerie(s, '2026-12-09')).toMatchObject({ start: '2026-12-09', tittel: 'Fagmøte', kategori: 'mote', fra: 540 })
    expect(utkastFraSerie(s, '2026-12-16')).toMatchObject({
      start: '2026-12-17',
      dager: 2,
      fra: null,
      til: null,
      tittel: 'Julelunsj',
      kategori: 'sosialt',
      beskrivelse: 'Syntetisk',
      malgruppe: { type: 'personer', personer: ['m1'] },
      regel: s.regel,
    })
  })
})

describe('valgene for en serie (§9.3)', () => {
  it('gir «Bare denne dagen» og «Denne og alle fremtidige» før i dag, bare «Hele» for en enkelt aktivitet og alle tre ellers (§13)', () => {
    const s = serie()
    expect(omfangForSletting(s, '2026-12-02', I_DAG)).toEqual(['bare_denne', 'fremtidige'])
    expect(omfangForSletting(serie({ regel: null, start: '2026-12-02' }), '2026-12-02', I_DAG)).toEqual(['hele'])
    expect(omfangForSletting(s, '2026-12-16', I_DAG)).toEqual(['bare_denne', 'fremtidige', 'hele'])
    expect(omfangForSletting(serie({ regel: null, start: '2026-12-16' }), '2026-12-16', I_DAG)).toEqual(['hele'])
  })

  it('regner etter datoen forekomsten faktisk har, også en som er flyttet fra før i dag eller står for seg selv', () => {
    const s = serie({ unntak: [flyttet('2026-12-02', '2026-12-10'), flyttet('2026-12-16', '2026-12-08')] })
    expect(effektivDato(s, '2026-12-02')).toBe('2026-12-10')
    expect(omfangForSletting(s, '2026-12-02', I_DAG)).toEqual(['bare_denne', 'fremtidige', 'hele'])
    expect(omfangForSletting(s, '2026-12-16', I_DAG)).toEqual(['bare_denne', 'fremtidige'])
    const utlost = serie({ regel: null, start: '2026-12-11', opprinnelig: '2026-12-02' })
    expect(effektivDato(utlost, '2026-12-02')).toBe('2026-12-11')
    expect(utkastFraSerie(utlost, '2026-12-02').start).toBe('2026-12-11')
    expect(omfangForSletting(utlost, '2026-12-02', I_DAG)).toEqual(['hele'])
    // Å følge serien igjen gjelder en forekomst med et unntak, også før i dag (§13).
    expect(kanFolgeSerien(s, '2026-12-02')).toBe(true)
    expect(kanFolgeSerien(s, '2026-12-16')).toBe(true)
    expect(kanFolgeSerien(serie({ unntak: [flyttet('2026-12-16', '2026-12-17')] }), '2026-12-16')).toBe(true)
    expect(kanFolgeSerien(s, '2026-12-23')).toBe(false)
    // En brukt identitet (`utlost`) regnes ikke ut og kan ikke følge serien igjen.
    const brukt = serie({ unntak: [{ ...flyttet('2026-12-16', '2026-12-16'), art: 'utlost', ny_dato: null, dager: null, fra: null, til: null, kategori: null, tittel: null, malgruppe: null }] })
    expect(kanFolgeSerien(brukt, '2026-12-16')).toBe(false)
    expect(forekomsterI(brukt, '2026-12-09', '2026-12-23').map((f) => f.opprinnelig)).toEqual(['2026-12-09', '2026-12-23'])
  })

  it('viser ikke forekomstene på fridagene gjentakelsen hopper over; en som er flyttet for seg, står (#1159)', () => {
    const regler = defaultRuleSet()
    const hopper: Fridagsregel = (regel, d) => hopperOver(regel, calendarDayKind(d, regler))
    // Hver fredag fra 18. desember 2026: første juledag og første nyttårsdag er fredager.
    const fredager = serie({ start: '2026-12-18', regel: { frekvens: 'uke', intervall: 1, ukedager: [5], slutt: { type: 'aldri' } } })
    const datoer = (s: Aktivitetsserie, h?: Fridagsregel) => forekomsterI(s, '2026-12-18', '2027-01-08', h).map((f) => f.dato)
    expect(datoer(fredager)).toEqual(['2026-12-18', '2026-12-25', '2027-01-01', '2027-01-08'])
    expect(datoer(fredager, hopper)).toEqual(['2026-12-18', '2027-01-08'])
    expect(datoer({ ...fredager, regel: { ...fredager.regel!, fridager: true } }, hopper)).toEqual(['2026-12-18', '2026-12-25', '2027-01-01', '2027-01-08'])
    const medFlyttet = { ...fredager, unntak: [flyttet('2026-12-25', '2026-12-28')] }
    expect(datoer(medFlyttet, hopper)).toEqual(['2026-12-18', '2026-12-28', '2027-01-08'])
    // Det samme som kalenderen viser (`segmentforekomster`, som `personal.aktivitetsforekomster`).
    for (const s of [fredager, medFlyttet]) expect(segmentforekomster(s, '2026-12-18', '2027-01-08', hopper).map((f) => f.dato)).toEqual(datoer(s, hopper))
  })

  it('sier hvor langt valgene gjelder når en senere del har en annen eier', () => {
    expect(omfangsgrense(serie())).toBeNull()
    expect(omfangsgrense(serie({ grense: '2026-12-23' }))).toBe('2026-12-22')
  })

  it('tar bort «Bare denne dagen» når gjentakelsen er endret', () => {
    const s = serie()
    const u = utkastFraSerie(s, '2026-12-16')
    expect(omfangForEndring(s, '2026-12-16', u, I_DAG)).toEqual(['bare_denne', 'fremtidige', 'hele'])
    expect(omfangForEndring(s, '2026-12-16', { ...u, regel: { ...s.regel!, slutt: { type: 'antall', antall: 6 } } }, I_DAG)).toEqual(['fremtidige', 'hele'])
  })
})

describe('det som sendes for valget', () => {
  const s = serie()
  const vist = utkastFraSerie(s, '2026-12-16')

  it('sender forekomsten uten gjentakelse for «Bare denne dagen»', () => {
    expect(tilLagring({ ...vist, tittel: 'Endret' }, 'bare_denne')).toMatchObject({ start: '2026-12-16', regel: null, tittel: 'Endret' })
  })

  it('sender skjemaet som det står for de andre valgene, med datoen forekomsten faktisk har (databasen sammenligner med den)', () => {
    expect(tilLagring({ ...vist, tittel: 'Endret' }, 'hele')).toEqual({ ...vist, tittel: 'Endret' })
    const f = serie({ unntak: [flyttet('2026-12-16', '2026-12-18')] })
    const v = utkastFraSerie(f, '2026-12-16')
    expect(v.start).toBe('2026-12-18')
    expect(tilLagring({ ...v, tittel: 'Ny' }, 'fremtidige')).toMatchObject({ start: '2026-12-18', regel: f.regel, tittel: 'Ny' })
  })
})

describe('feltene', () => {
  it('regner dager og sluttdato begge veier, og klokkeslett', () => {
    expect(dagerMellom('2026-12-30', '2027-01-02')).toBe(4)
    expect(dagerMellom('2026-12-30', '2026-12-29')).toBe(1)
    expect(sluttdato({ start: '2026-12-30', dager: 4 })).toBe('2027-01-02')
    expect(minutter('08:05')).toBe(485)
    expect(minutter('24:00')).toBeNull()
    expect(minutter('')).toBeNull()
    expect(klokkeslett(485)).toBe('08:05')
  })

  it('beskriver målgruppen uten navn', () => {
    const stillinger = [
      { id: 'a', name: 'LIS', short: 'LIS' },
      { id: 'b', name: 'Overlege', short: 'OL' },
    ]
    expect(malgruppetekst({ type: 'alle' }, stillinger)).toBe('Alle i fagmiljøet')
    expect(malgruppetekst({ type: 'stillinger', stillinger: ['b', 'a'] }, stillinger)).toBe('Overlege, LIS')
    expect(malgruppetekst({ type: 'personer', personer: ['m1', 'm2'] }, stillinger)).toBe('2 personer')
  })
})
