/**
 * Flere statuser per medarbeider per dag, etappe D (#1028, docs/personal-database.md
 * «Perioder, gjentakelser og aktiviteter med flere statuser samme dag»): perioder
 * lagret med `public.personal_endre_perioder` ved siden av statuser de kan kombineres
 * med, gjentakende statuser (`personal.skriv_statusserie`), sammenslåingen av
 * perioder (Møte og Undervisning slås aldri sammen), statusene fra felles aktiviteter
 * ved siden av egne statuser. Kalenderabonnementet prøves i
 * kalenderabonnement.db.test.ts. Hvert periodesteg angres og gjøres om. Sandkasse med kombinasjonene for OUS Klinisk farmakologi; bare
 * syntetiske medarbeidere.
 */
import { STATUS_IDS as S_ID, withCombinations } from '@delt/personal/catalog'
import { addDays, weekdayIndex } from '@delt/personal/dates'
import { kladdTilstand, type Kladd } from '@delt/personal/kladd'
import { kanLagres, planleggPeriode, type Periodegrunnlag, type Periodeoperasjon, type Periodeplan, type Periodevalg } from '@delt/personal/periodeplan'
import type { Statusserie } from '@delt/personal/statusserier'
import type { CalendarEntry, PlannerState } from '@delt/personal/types'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Celleversjon } from '../../personal/kalender/data'
import { erstatning, lesKladdsvar } from '../../personal/kalender/kladdmodell'
import { lesStatusserie } from '../../personal/gjentakelse/statusserieapi'
import { angrestegFor, endreAlle, periodekall } from '../../personal/perioder/periodelagring'
import { ukefordeler } from './arbeidsdager'
import { ALT_PUBLISERT, byggPersonaldatabase, grunnlag, kalender, nyOppsettversjon, PILOT, settPublisertTil, tilstand, type Personaldatabase } from './database'

const t = vi.hoisted(() => ({ p: null as null | import('./database').Personaldatabase }))

vi.mock('../../auth/klient', () => ({
  klient: () => ({ rpc: async (funksjon: string, argumenter: Record<string, unknown>) => (await import('./database')).rpcSom(t.p!, 'adminB')(funksjon, argumenter) }),
}))

let p: Personaldatabase
let iDag: string
const ider = new Map<string, string>()
const id = (navn: string) => ider.get(navn)!
const A = () => id('Alma Berg')
const B = () => id('Maja Holte')
const J = () => id('Jonas Vik')
const V = () => id('Sanna Myhre')

const ukene = ukefordeler(() => iDag)
const mandag = ukene.mandag
const uke = (man: string) => Array.from({ length: 5 }, (_, i) => addDays(man, i)) as [string, string, string, string, string]

const ENDRE = 'select public.personal_endre_kalender($1, $2)'
/** Legger til registreringer (registreringsformen uten `oppforing`). */
const legg = (m: string, ...dager: [string, string, string?][]) =>
  p.kall('adminB', ENDRE, [p.S, JSON.stringify(dager.map(([dato, status, merknad]) => ({ medarbeider: m, dato, oppforing: null, revisjon: null, status, ...(merknad ? { merknad } : {}) })))])
/** Statusene (sortert) medarbeideren har hver av datoene. */
async function dagene(m: string, ...datoer: string[]): Promise<string[][]> {
  const rader = (await kalender(p, 'arkitektB', datoer[0]!, datoer[datoer.length - 1]!)).oppforinger.filter((o) => o.medarbeider === m)
  return datoer.map((d) => rader.filter((o) => o.dato === d).map((o) => o.status).sort())
}
const sortert = (...s: string[]) => [...s].sort()
const serier = async (m: string) => (await p.kall<unknown[]>('arkitektB', 'select public.personal_statusserier($1)', [p.S])).flatMap((s) => lesStatusserie(s) ?? []).filter((s) => s.medarbeider === m)

/** Kalenderen slik vaktplanansvarlig ser den, som i periodebytte.db.test.ts. */
async function se(fra: string, til: string) {
  const g = await grunnlag(p, 'adminB')
  const rader = (await kalender(p, 'adminB', fra, til)).oppforinger
  const state: PlannerState = tilstand(g, rader)
  const versjoner = new Map<string, Celleversjon>(rader.map((o) => [o.id, { revisjon: o.revisjon }]))
  const kladd: Kladd | null = lesKladdsvar(await p.kall('adminB', 'select public.personal_kladd($1)', [p.S])).kladd
  const alle: Statusserie[] = (await p.kall<unknown[]>('adminB', 'select public.personal_statusserier($1)', [p.S])).flatMap((s) => lesStatusserie(s) ?? [])
  const versjon = (e: CalendarEntry) => versjoner.get(e.id)
  const g2: Periodegrunnlag = {
    state: kladd ? kladdTilstand(state, kladd, iDag).state : state,
    role: 'planner',
    meg: null,
    today: iDag,
    serier: alle,
    revisjon: (e) => versjon(e)?.revisjon,
    lag: { operativ: state, kladd },
  }
  const kilde = { versjon, erstatter: erstatning(state, (e) => versjon(e)?.revisjon, () => new Error('Ikke hentet.')) }
  return {
    plan: (op: Periodeoperasjon, valg?: Periodevalg) => planleggPeriode(g2, op, valg),
    /** Lagrer som klienten (med valgene fra planen, eller `valg`), og gir steget som angrer. */
    lagre: async (plan: Periodeplan, valg: Periodevalg = plan.valg) => {
      const kall = plan.endringer.map((e) => periodekall(e, kilde))
      const svar = await endreAlle(p.S, kall.map((k) => ({ endring: k, valg })))
      return angrestegFor(p.S, plan.endringer.map((e, i) => ({ e, valg, kall: kall[i]!, svar: svar[i]! })), iDag)
    },
  }
}

beforeAll(async () => {
  p = await byggPersonaldatabase()
  t.p = p
  await settPublisertTil(p, ALT_PUBLISERT)
  for (const f of ['personal', 'personal-gjentakelser', 'personal-aktiviteter']) {
    await p.somServer((tx) =>
      tx.query(`insert into public.funksjonsgodkjenninger (funksjon, fagmiljo_id, grunnlag) values ($1, $2, 'Syntetisk godkjenning i testen') on conflict do nothing`, [f, p.S]),
    )
    await p.kall('systemarkitekt', `select public.sett_funksjonsbryter($1, $2, 'på', 'I testen')`, [f, p.S])
  }
  await p.kall('arkitektB', 'select public.personal_sett_vaktplanansvarlig($1, $2, true)', [p.S, p.id('adminB')])
  await nyOppsettversjon(p, () => withCombinations(structuredClone(PILOT)) as unknown as Record<string, unknown>)
  const g = await grunnlag(p, 'arkitektB')
  iDag = g.i_dag
  for (const m of g.medarbeidere) ider.set(m.navn, m.id)
}, 120_000)

afterAll(async () => {
  await p.db.close()
})

describe('perioder ved siden av andre statuser', () => {
  it('en Forskning-periode over Hjemmekontor står ved siden av den, uten valg, og angres og gjøres om', async () => {
    const [man, tir, ons, tor, fre] = uke(mandag(14))
    await legg(A(), [tir, S_ID.homeOffice])
    const plan = (await se(man, fre)).plan({ art: 'sett', medarbeider: A(), status: S_ID.research, fra: man, til: fre })
    expect(plan.andre).toEqual([])
    expect(plan.trengerValg).toEqual([])
    expect(kanLagres(plan)).toBe(true)
    const angre = await (await se(man, fre)).lagre(plan)
    const etter = [[S_ID.research], sortert(S_ID.homeOffice, S_ID.research), [S_ID.research], [S_ID.research], [S_ID.research]]
    expect(await dagene(A(), man, tir, ons, tor, fre)).toEqual(etter)
    const igjen = await angre()
    expect(await dagene(A(), man, tir, ons, tor, fre)).toEqual([[], [S_ID.homeOffice], [], [], []])
    await igjen.motsteg()
    expect(await dagene(A(), man, tir, ons, tor, fre)).toEqual(etter)
  })

  it('en Ferie-periode viser alle registreringene den tar ut, krever valget på serveren, og angre gir begge tilbake', async () => {
    const [man, tir, ons, tor, fre] = uke(mandag(28))
    await legg(B(), [tir, S_ID.homeOffice], [tir, S_ID.meetingDuty, 'Rom 3'])
    const v = await se(man, fre)
    const uten = v.plan({ art: 'sett', medarbeider: B(), status: S_ID.vacation, fra: man, til: fre })
    expect(uten.trengerValg).toEqual(['andre'])
    expect(uten.andre.map((a) => [a.dato, a.status]).sort()).toEqual([
      [tir, S_ID.homeOffice],
      [tir, S_ID.meetingDuty],
    ].sort())
    const plan = v.plan({ art: 'sett', medarbeider: B(), status: S_ID.vacation, fra: man, til: fre }, { andre: 'erstatt' })
    expect(kanLagres(plan)).toBe(true)
    // Serveren tar ikke ut andre statuser uten valget, heller ikke fra en eldre app som ikke spør.
    await expect(v.lagre(plan, {})).rejects.toThrow(/uttrykkelig valg/)
    expect(await dagene(B(), man, tir)).toEqual([[], sortert(S_ID.homeOffice, S_ID.meetingDuty)])

    const angre = await v.lagre(plan)
    expect(await dagene(B(), man, tir, ons, tor, fre)).toEqual([[S_ID.vacation], [S_ID.vacation], [S_ID.vacation], [S_ID.vacation], [S_ID.vacation]])
    await angre()
    expect(await dagene(B(), man, tir, ons, tor, fre)).toEqual([[], sortert(S_ID.homeOffice, S_ID.meetingDuty), [], [], []])
    const moter = (await kalender(p, 'arkitektB', tir, tir)).oppforinger.filter((o) => o.medarbeider === B() && o.status === S_ID.meetingDuty)
    expect(moter.map((o) => o.merknad)).toEqual(['Rom 3'])
  })

  it('en Møte-periode over et møte med en annen merknad legges ved siden av det, som forhåndsvisningen (Codex, #1032)', async () => {
    const [man, tir, ons] = uke(mandag(112))
    await legg(V(), [tir, S_ID.meeting, 'Styre'])
    const plan = (await se(man, ons)).plan({ art: 'sett', medarbeider: V(), status: S_ID.meeting, fra: man, til: ons, merknad: 'Kurs' })
    expect([plan.trengerValg, kanLagres(plan)]).toEqual([[], true])
    await (await se(man, ons)).lagre(plan)
    expect(await dagene(V(), man, tir, ons)).toEqual([[S_ID.meeting], [S_ID.meeting, S_ID.meeting], [S_ID.meeting]])
    const tirsdag = (await kalender(p, 'arkitektB', tir, tir)).oppforinger.filter((o) => o.medarbeider === V())
    expect(tirsdag.map((o) => o.merknad).sort()).toEqual(['Kurs', 'Styre'])
  })

  it('en vakt i flere dager står ved siden av Møte (Ja), og møtet blir stående når steget angres', async () => {
    const [man, tir, ons] = uke(mandag(42))
    await legg(V(), [tir, S_ID.meetingDuty])
    const plan = (await se(man, ons)).plan({ art: 'sett', medarbeider: V(), status: S_ID.duty1, fra: man, til: ons })
    expect(plan.andre).toEqual([])
    expect(kanLagres(plan)).toBe(true)
    const angre = await (await se(man, ons)).lagre(plan)
    expect(await dagene(V(), man, tir, ons)).toEqual([[S_ID.duty1], sortert(S_ID.duty1, S_ID.meetingDuty), [S_ID.duty1]])
    await angre()
    expect(await dagene(V(), man, tir, ons)).toEqual([[], [S_ID.meetingDuty], []])
  })
})

describe('gjentakende statuser', () => {
  const LAGRE = 'select public.personal_lagre_statusserie($1, $2, $3, null, null)'
  const ukentlig = (fra: string, antall: number, status: string) =>
    JSON.stringify([{ fra, anker: fra, status, regel: { frekvens: 'uke', intervall: 1, ukedager: [weekdayIndex(fra) + 1], slutt: { type: 'antall', antall } } }])

  it('legges ved siden av statuser de kan kombineres med, og stopper ved dem de ikke kan', async () => {
    const man = mandag(56, 3)
    const [, tir] = uke(man)
    const tir2 = addDays(tir, 7)
    await legg(J(), [tir, S_ID.homeOffice], [tir2, S_ID.meetingDuty])
    await p.kall('adminB', LAGRE, [p.S, J(), ukentlig(tir, 2, S_ID.research)])
    expect(await dagene(J(), tir, tir2)).toEqual([sortert(S_ID.homeOffice, S_ID.research), sortert(S_ID.meetingDuty, S_ID.research)])

    // Et nytt Møte hver uke ved siden av møtet som står (Møte kan forekomme flere ganger samme dag).
    await p.kall('adminB', LAGRE, [p.S, J(), ukentlig(tir2, 1, S_ID.meeting)])
    expect(await dagene(J(), tir2)).toEqual([sortert(S_ID.meeting, S_ID.meetingDuty, S_ID.research)])

    // Ferie kan ikke kombineres med noe: dagene med andre statuser er konflikter.
    const f = await p.feil('adminB', LAGRE, [p.S, J(), ukentlig(tir, 2, S_ID.vacation)])
    expect(f?.code).toBe('22023')
    expect(f?.detail).toContain('Dagen har alt en registrering')
  })

  describe('«Bare denne» angres på en dag med flere statuser (#1107)', () => {
    const KNYTT = 'select public.personal_gjenopprett_serieforekomst($1, $2, $3, $4)'
    type Rad = Awaited<ReturnType<typeof kalender>>['oppforinger'][number]
    const dagens = async (m: string, dato: string): Promise<Rad[]> => (await kalender(p, 'adminB', dato, dato)).oppforinger.filter((o) => o.medarbeider === m)
    const en = (rader: Rad[], status: string) => rader.find((o) => o.status === status)!
    const endre = (o: Rad, ekstra: Record<string, unknown> = {}) =>
      p.kall('adminB', ENDRE, [p.S, JSON.stringify([{ medarbeider: o.medarbeider, dato: o.dato, oppforing: o.id, revisjon: o.revisjon, status: o.status, ...ekstra }])])

    /**
     * En forekomst av en ukentlig Forskning endres for seg (en merknad løsriver den), får innholdet tilbake og
     * knyttes til serien igjen, på en dag der medarbeideren også har Hjemmekontor. `forst`: hvilken som ble lagt inn først.
     */
    async function angreBareDenne(m: string, tir: string, forst: 'hjemmekontor' | 'serien') {
      if (forst === 'hjemmekontor') await legg(m, [tir, S_ID.homeOffice])
      const { serie } = await p.kall<{ serie: { id: string } }>('adminB', LAGRE, [p.S, m, ukentlig(tir, 2, S_ID.research)])
      if (forst === 'serien') await legg(m, [tir, S_ID.homeOffice])
      expect(en(await dagens(m, tir), S_ID.research).serie).toBe(serie.id)
      await endre(en(await dagens(m, tir), S_ID.research), { merknad: 'Lab' })
      expect(en(await dagens(m, tir), S_ID.research).serie).toBeUndefined()
      await endre(en(await dagens(m, tir), S_ID.research))
      const for_ = await dagens(m, tir)
      return { serie: serie.id, forskning: en(for_, S_ID.research), hjemme: en(for_, S_ID.homeOffice) }
    }

    it.each(['hjemmekontor', 'serien'] as const)('forekomsten knyttes til serien igjen, og den andre statusen står urørt (%s lagt inn først)', async (forst) => {
      const tir = addDays(mandag(forst === 'hjemmekontor' ? 140 : 154), 1)
      const { serie, forskning, hjemme } = await angreBareDenne(V(), tir, forst)
      type Svar = { oppforinger: { oppforing: Rad; alle: Rad[] }[] }
      const svar = await p.kall<Svar>('adminB', KNYTT, [p.S, serie, tir, forskning.revisjon])
      const etter = await dagens(V(), tir)
      expect(en(etter, S_ID.research)).toMatchObject({ id: forskning.id, serie })
      // Feil rad endres aldri.
      expect(en(etter, S_ID.homeOffice)).toEqual(hjemme)
      // Svaret har hele dagen, så appen ikke mister den andre statusen.
      expect(svar.oppforinger[0]!.oppforing).toMatchObject({ id: forskning.id, serie })
      expect(svar.oppforinger[0]!.alle.map((o) => o.status).sort()).toEqual(sortert(S_ID.homeOffice, S_ID.research))
      // Unntaket er borte: en endring av serien gjelder dagen igjen.
      expect((await serier(V())).find((s) => s.id === serie)?.unntak ?? []).toEqual([])
    })

    it('avviser fortsatt en foreldet revisjon, en annen status sin revisjon og en dag som ikke har seriens innhold', async () => {
      const tir = addDays(mandag(168), 1)
      const { serie, forskning, hjemme } = await angreBareDenne(V(), tir, 'serien')
      expect((await p.feil('adminB', KNYTT, [p.S, serie, tir, forskning.revisjon - 1]))?.code).toBe('PT409')
      expect((await p.feil('adminB', KNYTT, [p.S, serie, tir, hjemme.revisjon]))?.code).toBe('PT409')
      // Med en merknad har forekomsten ikke seriens innhold: den står for seg.
      await endre(forskning, { merknad: 'Lab' })
      const med = en(await dagens(V(), tir), S_ID.research)
      expect(await p.feil('adminB', KNYTT, [p.S, serie, tir, med.revisjon])).toMatchObject({ code: '22023', message: 'Datoen kan ikke knyttes til gjentakelsen igjen.' })
      expect(en(await dagens(V(), tir), S_ID.homeOffice)).toEqual(hjemme)
    })
  })

  it('slår sammen dager med Hjemmekontor til én periode, men aldri møter', async () => {
    const [man, tir, ons] = uke(mandag(70))
    await legg(A(), [man, S_ID.homeOffice], [tir, S_ID.homeOffice], [ons, S_ID.homeOffice], [man, S_ID.meeting], [tir, S_ID.meeting], [ons, S_ID.meeting])
    await p.somServer((tx) => tx.query('select personal.normaliser_perioder($1, $2, $3, $4)', [p.S, A(), man, ons]))
    const rader = (await kalender(p, 'arkitektB', man, ons)).oppforinger.filter((o) => o.medarbeider === A())
    const hjemme = rader.filter((o) => o.status === S_ID.homeOffice)
    const moter = rader.filter((o) => o.status === S_ID.meeting)
    expect(new Set(hjemme.map((o) => o.serie)).size).toBe(1)
    expect(hjemme[0]!.serie).toBeTruthy()
    expect(moter.every((o) => !o.serie)).toBe(true)
    expect((await serier(A())).filter((s) => s.deler.some((d) => d.status === S_ID.meeting))).toEqual([])

    // Forløpene: Hjemmekontor er ett, hvert møte sitt eget, også to møter samme dag (kontroll av #1032).
    await legg(A(), [tir, S_ID.meeting, 'Styre'])
    type F = { medarbeider: string; status: string; fra: string; til: string }
    const forlop = (await p.kall<F[]>('arkitektB', 'select public.personal_forlop($1, $2, $3)', [p.S, man, ons])).filter((f) => f.medarbeider === A())
    expect(forlop.filter((f) => f.status === S_ID.homeOffice).map((f) => [f.fra, f.til])).toEqual([[man, ons]])
    expect(forlop.filter((f) => f.status === S_ID.meeting).map((f) => [f.fra, f.til]).sort()).toEqual([[man, man], [tir, tir], [tir, tir], [ons, ons]])
  })
})

describe('statuser fra felles aktiviteter', () => {
  const OPPRETT = 'select public.personal_opprett_aktivitet($1, $2)'
  const aktivitet = (start: string, m: string, status: string) =>
    JSON.stringify({ kategori: 'mote', tittel: 'Fagdag', beskrivelse: null, start, dager: 1, fra: null, til: null, regel: null, malgruppe: { type: 'personer', personer: [m], status } })
  const rader = async (m: string, d: string) => (await kalender(p, 'arkitektB', d, d)).oppforinger.filter((o) => o.medarbeider === m)

  it('står ved siden av egne statuser den kan kombineres med, viker for dem den ikke kan, og kommer tilbake', async () => {
    const d = uke(mandag(84))[2]
    await legg(B(), [d, S_ID.research])
    await p.kall('adminB', OPPRETT, [p.S, aktivitet(d, B(), S_ID.homeOffice)])
    expect(await dagene(B(), d)).toEqual([sortert(S_ID.homeOffice, S_ID.research)])
    expect((await rader(B(), d)).find((o) => o.status === S_ID.homeOffice)?.aktivitet).toBeTruthy()

    // Forskning byttes til Ferie: statusen fra aktiviteten viker, og kommer tilbake når Ferie byttes tilbake.
    const forskning = (await rader(B(), d)).find((o) => o.status === S_ID.research)!
    await p.kall('adminB', ENDRE, [p.S, JSON.stringify([{ medarbeider: B(), dato: d, oppforing: forskning.id, revisjon: forskning.revisjon, status: S_ID.vacation }])])
    expect(await dagene(B(), d)).toEqual([[S_ID.vacation]])
    const ferie = (await rader(B(), d))[0]!
    await p.kall('adminB', ENDRE, [p.S, JSON.stringify([{ medarbeider: B(), dato: d, oppforing: ferie.id, revisjon: ferie.revisjon, status: S_ID.research }])])
    expect(await dagene(B(), d)).toEqual([sortert(S_ID.homeOffice, S_ID.research)])

    // En ny Ferie samme dag tar statusen fra aktiviteten ut; når Ferie slettes, kommer den tilbake.
    const igjen = (await rader(B(), d)).find((o) => o.status === S_ID.research)!
    await p.kall('adminB', ENDRE, [p.S, JSON.stringify([{ medarbeider: B(), dato: d, oppforing: igjen.id, revisjon: igjen.revisjon, status: null }])])
    await legg(B(), [d, S_ID.vacation])
    expect(await dagene(B(), d)).toEqual([[S_ID.vacation]])
    const ny = (await rader(B(), d))[0]!
    await p.kall('adminB', ENDRE, [p.S, JSON.stringify([{ medarbeider: B(), dato: d, oppforing: ny.id, revisjon: ny.revisjon, status: null }])])
    expect(await dagene(B(), d)).toEqual([[S_ID.homeOffice]])
  })
  it('flere aktiviteter samme dag gir hver sin status, og en endret eller slettet aktivitet rører bare sin (kontroll av #1032)', async () => {
    const d = uke(mandag(126))[1]
    type Serie = { id: string; revisjon: number }
    const lag = async (tittel: string, status: string, fra: number) =>
      (await p.kall<{ serier: Serie[] }>('adminB', OPPRETT, [p.S, JSON.stringify({ kategori: 'mote', tittel, beskrivelse: null, start: d, dager: 1, fra, til: fra + 60, regel: null, malgruppe: { type: 'personer', personer: [J()], status } })])).serier[0]!
    await lag('Styremøte', S_ID.meeting, 9 * 60)
    const kurs = await lag('Forelesning', S_ID.teaching, 13 * 60)
    const fag = await lag('Fagmøte', S_ID.meeting, 14 * 60)
    const celle = async () => (await rader(J(), d)).map((o) => ({ id: o.id, status: o.status, merknad: o.merknad })).sort((a, b) => (a.merknad ?? '').localeCompare(b.merknad ?? ''))
    const før = await celle()
    expect(før.map((o) => [o.status, o.merknad])).toEqual([
      [S_ID.meeting, 'Fagmøte'],
      [S_ID.teaching, 'Forelesning'],
      [S_ID.meeting, 'Styremøte'],
    ])

    // Undervisningen får nytt navn: bare dens registrering endres, de to møtene står urørt.
    await p.kall('adminB', 'select public.personal_endre_aktivitet($1, $2, $3, $4, null, $5)', [p.S, kurs.id, kurs.revisjon, 'hele',
      JSON.stringify({ kategori: 'mote', tittel: 'Kurs', beskrivelse: null, start: d, dager: 1, fra: 13 * 60, til: 14 * 60, regel: null, malgruppe: { type: 'personer', personer: [J()], status: S_ID.teaching } })])
    const etter = await celle()
    expect(etter.map((o) => [o.status, o.merknad])).toEqual([
      [S_ID.meeting, 'Fagmøte'],
      [S_ID.teaching, 'Kurs'],
      [S_ID.meeting, 'Styremøte'],
    ])
    expect(etter.map((o) => o.id)).toEqual([før[0]!.id, før[1]!.id, før[2]!.id])

    // Fagmøtet slettes: bare dets registrering forsvinner.
    await p.kall('adminB', 'select public.personal_slett_aktivitet($1, $2, $3, $4, $5)', [p.S, fag.id, fag.revisjon, 'hele', null])
    expect((await celle()).map((o) => o.id)).toEqual([før[1]!.id, før[2]!.id])
  })
})
