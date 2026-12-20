/**
 * Periodeendringen lagret samlet på serveren (#862, #860 del B og B1, A-PER-06):
 * `public.personal_endre_perioder` med planen fra `@delt/personal/periodeplan`
 * gjort om til kallet i klienten (`src/personal/perioder/periodelagring.ts`).
 * Eksempelet A/B/C (overtakelse bare med uttrykkelig bekreftelse, også på
 * serveren), en egen annen status bare med «Erstatt», en kollega uten rett,
 * en celle endret av en annen imens (ingenting lagres), en ny serie (Ferie),
 * kladden og ett steg som angres og gjøres om. Til slutt helgedagene som
 * mister festet, og den samme lagringen sendt to ganger (#1109).
 *
 * I Sandkasse (S, `personal` og `personal-gjentakelser` på i testen) er
 * adminB vaktplanansvarlig og vanligB kollega («Vis som» Alma Berg). Bare
 * syntetiske kontoer og medarbeidere.
 */
import { STATUS_IDS as S_ID, withMultipleStatuses } from '@delt/personal/catalog'
import { addDays } from '@delt/personal/dates'
import { kladdTilstand, type Kladd } from '@delt/personal/kladd'
import { delerFraDager, kanLagres, planleggPeriode, type Periodegrunnlag, type Periodeoperasjon, type Periodeplan, type Periodevalg } from '@delt/personal/periodeplan'
import type { Statusserie } from '@delt/personal/statusserier'
import type { CalendarEntry, PlannerState, Role } from '@delt/personal/types'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { Kalenderfeil } from '../../personal/kalender/api'
import type { Celleversjon } from '../../personal/kalender/data'
import { erstatning, lesKladdsvar } from '../../personal/kalender/kladdmodell'
import { lagreStatusserie, lesStatusserie } from '../../personal/gjentakelse/statusserieapi'
import { angresteg, endrePerioder, periodekall, type Periodekall } from '../../personal/perioder/periodelagring'
import type { Person } from '../hjelp/persongalleri'
import { ukefordeler } from './arbeidsdager'
import { ALT_PUBLISERT, byggPersonaldatabase, grunnlag, kalender, nyOppsettversjon, PILOT, publiserKladden, settPublisertTil, tilstand, type Oppforing, type Personaldatabase } from './database'

const t = vi.hoisted(() => ({ p: null as null | import('./database').Personaldatabase, bruker: 'adminB' as string }))

// Klienten kaller funksjonene i testdatabasen som den innloggede, med navngitte argumenter som PostgREST.
vi.mock('../../auth/klient', () => ({
  klient: () => ({ rpc: async (funksjon: string, argumenter: Record<string, unknown>) => (await import('./database')).rpcSom(t.p!, t.bruker)(funksjon, argumenter) }),
}))

let p: Personaldatabase
let iDag: string
const ider = new Map<string, string>()
const id = (navn: string) => ider.get(navn)!
const A = () => id('Alma Berg')
const B = () => id('Maja Holte')
const C = () => id('Jonas Vik')

/**
 * En mandag minst `n` dager frem (eller tilbake) der uka og den neste er uten helligdager. Ulike forskyvninger får
 * aldri uker som overlapper (`ukefordeler`), så prøvene ikke møter hverandres registreringer.
 */
const { mandag } = ukefordeler(() => iDag)
const uke = (man: string) => Array.from({ length: 5 }, (_, i) => addDays(man, i)) as [string, string, string, string, string]

const sett = (medarbeider: string, dato: string, status: string | null, revisjon: number | null = null) =>
  p.kall('adminB', 'select public.personal_endre_kalender($1, $2)', [p.S, JSON.stringify([{ medarbeider, dato, revisjon, status }])])
const celler = async (fra: string, til: string) => (await kalender(p, 'arkitektB', fra, til)).oppforinger
const celle = async (medarbeider: string, dato: string): Promise<Oppforing | undefined> => (await celler(dato, dato)).find((o) => o.medarbeider === medarbeider)
const serier = async (medarbeider: string) => (await p.kall<unknown[]>('arkitektB', 'select public.personal_statusserier($1)', [p.S])).flatMap((s) => lesStatusserie(s) ?? []).filter((s) => s.medarbeider === medarbeider)

/** Kalenderen slik personen ser den i tidsrommet, med revisjonene, kladden for vaktplanansvarlige og seriene. */
async function se(person: Person, fra: string, til: string, rolle: Role) {
  const g = await grunnlag(p, person)
  const rader = (await kalender(p, person, fra, til)).oppforinger
  const state: PlannerState = tilstand(g, rader)
  const versjoner = new Map<string, Celleversjon>(
    rader.map((o) => [o.id, { revisjon: o.revisjon, ...(o.fritak_revisjon !== undefined ? { fritakRevisjon: o.fritak_revisjon } : {}) }]),
  )
  const kladd: Kladd | null = rolle === 'planner' ? lesKladdsvar(await p.kall(person, 'select public.personal_kladd($1)', [p.S])).kladd : null
  const alle: Statusserie[] = (await p.kall<unknown[]>(person, 'select public.personal_statusserier($1)', [p.S])).flatMap((s) => lesStatusserie(s) ?? [])
  const meg = rolle === 'planner' ? null : A()
  const versjon = (e: CalendarEntry) => versjoner.get(e.id)
  const g2: Periodegrunnlag = {
    // Vaktplanansvarlige ser kladden lagt over den publiserte planen.
    state: kladd ? kladdTilstand(state, kladd, iDag).state : state,
    role: rolle,
    meg,
    today: iDag,
    serier: alle,
    revisjon: (e) => versjon(e)?.revisjon,
    ...(rolle === 'planner' ? { lag: { operativ: state, kladd } } : {}),
  }
  return {
    state,
    grunnlag: g2,
    plan: (op: Periodeoperasjon, valg?: Periodevalg) => planleggPeriode(g2, op, valg),
    kall: (pl: Periodeplan) => periodekall(pl.endring, { versjon, erstatter: erstatning(state, (e) => versjon(e)?.revisjon, () => new Error('Ikke hentet.')) }),
  }
}

const RPC = 'select public.personal_endre_perioder($1, $2, $3)'
const kode = async (person: Person, kall: Periodekall, valg: Periodevalg | null) => (await p.feil(person, RPC, [p.S, JSON.stringify(kall), valg && JSON.stringify(valg)]))?.code ?? null
/** Lagrer som klienten gjør det, og gir steget som angrer. */
async function lagre(person: Person, plan: Periodeplan) {
  t.bruker = person
  const kall = (await se(person, plan.resultat.fra, plan.resultat.til ?? plan.resultat.fra, 'planner')).kall(plan)
  const svar = await endrePerioder(p.S, kall, plan.valg)
  return angresteg(p.S, plan.endring, plan.valg, kall, svar, iDag)
}

beforeAll(async () => {
  p = await byggPersonaldatabase()
  t.p = p
  await settPublisertTil(p, ALT_PUBLISERT)
  for (const f of ['personal', 'personal-gjentakelser'])
    await p.kall('systemarkitekt', `select public.sett_funksjonsbryter($1, $2, 'på', 'I testen')`, [f, p.S])
  await p.kall('arkitektB', 'select public.personal_sett_vaktplanansvarlig($1, $2, true)', [p.S, p.id('adminB')])
  const g = await grunnlag(p, 'arkitektB')
  iDag = g.i_dag
  for (const m of g.medarbeidere) ider.set(m.navn, m.id)
  await p.kall('vanligB', 'select public.personal_vis_som($1, null, $2)', [p.S, A()])
}, 120_000)

afterAll(async () => {
  await p.db.close()
})

describe('overtakelse av andres vakter (B1, eksempelet A/B/C)', () => {
  it('tar vaktene fra B og C bare med uttrykkelig bekreftelse, også på serveren, og angres og gjøres om som ett steg', async () => {
    const [man, tir, ons, tor, fre] = uke(mandag(14))
    await sett(A(), man, S_ID.duty1)
    await sett(B(), tir, S_ID.duty1)
    await sett(C(), ons, S_ID.duty1)
    await sett(B(), tor, S_ID.duty1)
    const v = await se('adminB', man, fre, 'planner')
    const op: Periodeoperasjon = { art: 'kanter', periode: { medarbeider: A(), status: S_ID.duty1, fra: man, til: man }, fra: man, til: fre }
    const uten = v.plan(op)
    expect(uten.trengerValg).toEqual(['overtakelse'])
    expect(uten.overtakelser.map((o) => [o.dato, o.fra])).toEqual([
      [tir, B()],
      [ons, C()],
      [tor, B()],
    ])
    const plan = v.plan(op, { overtakelse: 'bekreft' })
    expect(kanLagres(plan)).toBe(true)
    const kall = v.kall(plan)
    expect(kall.overtakelser).toHaveLength(3)

    // Serveren tar ingen vakt uten bekreftelsen, og ikke en vakt som ikke står som overtakelse.
    expect(await kode('adminB', kall, null)).toBe('42501')
    expect(await kode('adminB', kall, { overtakelse: 'behold' })).toBe('42501')
    expect(await kode('adminB', { ...kall, overtakelser: kall.overtakelser.slice(1) }, { overtakelse: 'bekreft' })).toBe('42501')
    // En kollega har ikke rett til andres celler, heller ikke med bekreftelsen.
    expect(await kode('vanligB', kall, { overtakelse: 'bekreft' })).toBe('42501')
    expect((await celle(B(), tir))?.status).toBe(S_ID.duty1)

    const angre = await lagre('adminB', plan)
    const etter = await celler(man, fre)
    expect(uke(man).map((d) => etter.filter((o) => o.dato === d).map((o) => [o.medarbeider, o.status]))).toEqual(uke(man).map(() => [[A(), S_ID.duty1]]))

    // Angre: B og C har vaktene sine igjen, A bare mandag.
    const igjen = await angre()
    const for_ = await celler(man, fre)
    expect(for_.map((o) => [o.dato, o.medarbeider]).sort()).toEqual(
      [
        [man, A()],
        [tir, B()],
        [ons, C()],
        [tor, B()],
      ].sort(),
    )
    // Gjør om: som lagringen, med bekreftelsen brukeren ga.
    const atter = await igjen.motsteg()
    expect((await celler(man, fre)).every((o) => o.medarbeider === A())).toBe(true)
    // Og angre igjen.
    await atter.motsteg()
    expect((await celle(C(), ons))?.status).toBe(S_ID.duty1)
  })

  it('lagrer ingenting når en celle er endret av en annen siden planen ble regnet', async () => {
    const [man, tir, ons] = uke(mandag(28))
    await sett(A(), man, S_ID.duty1)
    await sett(B(), tir, S_ID.duty1)
    const v = await se('adminB', man, ons, 'planner')
    const plan = v.plan({ art: 'kanter', periode: { medarbeider: A(), status: S_ID.duty1, fra: man, til: man }, fra: man, til: ons }, { overtakelse: 'bekreft' })
    // En annen endrer Bs vakt imens.
    await sett(B(), tir, S_ID.duty2, (await celle(B(), tir))!.revisjon)
    t.bruker = 'adminB'
    const feil = await endrePerioder(p.S, v.kall(plan), plan.valg).catch((e: unknown) => e)
    expect(feil).toBeInstanceOf(Kalenderfeil)
    expect((feil as Kalenderfeil).konflikt).toBe(true)
    expect((await celle(A(), ons))).toBeUndefined()
    expect((await celle(B(), tir))?.status).toBe(S_ID.duty2)
  })
})

describe('egne andre statuser', () => {
  it('erstattes bare med «Erstatt»', async () => {
    const [man, tir] = uke(mandag(42))
    await sett(A(), tir, S_ID.homeOffice)
    const kall: Periodekall = {
      medarbeider: A(),
      status: S_ID.duty1,
      celler: [
        { medarbeider: A(), dato: man, revisjon: null, status: S_ID.duty1, tid: null, merknad: null },
        { medarbeider: A(), dato: tir, revisjon: (await celle(A(), tir))!.revisjon, status: S_ID.duty1, tid: null, merknad: null },
      ],
      kladd_ut: [],
      kladd_inn: [],
      kladd: [],
      serier: [],
      overtakelser: [],
    }
    expect(await kode('adminB', kall, null)).toBe('22023')
    expect(await kode('adminB', kall, { andre: 'behold' })).toBe('22023')
    // En annen status enn periodens hos medarbeideren selv er ikke en del av endringen.
    expect(await kode('adminB', { ...kall, celler: [{ ...kall.celler[0]!, status: S_ID.duty2 }] }, null)).toBe('22023')
    expect(await kode('adminB', kall, { andre: 'erstatt' })).toBeNull()
    expect((await celle(A(), tir))?.status).toBe(S_ID.duty1)
  })
})

describe('flytting av en serieperiode over sin gamle plass (#884)', () => {
  const tilfeller = [
    { hva: 'ulike merknader', status: S_ID.vacation, uke: 84, innhold: (d: string, tir: string) => ({ merknad: d === tir ? 'Hytta' : 'Sommer' }) },
    { hva: 'ulike klokkeslett', status: S_ID.homeOffice, uke: 98, innhold: (d: string, tir: string) => ({ tid: d === tir ? { start: 480, end: 720 } : { start: 600, end: 900 } }) },
  ]
  it.each(tilfeller)('flytter innholdet dag for dag med $hva, og angre og gjør om virker', async ({ status, uke: n, innhold }) => {
    const [man, tir, ons, tor, fre] = uke(mandag(n))
    t.bruker = 'adminB'
    await lagreStatusserie(p.S, A(), delerFraDager(status, man, tor, (d) => innhold(d, tir)))
    const [s] = (await serier(A())).filter((x) => x.deler[0]?.status === status && x.deler[0].fra === man)
    expect(s?.deler.length).toBeGreaterThan(1)
    const for_ = (await celler(man, fre)).filter((o) => o.medarbeider === A())
    const v = await se('adminB', man, fre, 'planner')
    const plan = v.plan({ art: 'flytt', periode: { medarbeider: A(), status, fra: man, til: tor, serie: s!.id }, nyFra: tir })
    expect(plan.sperret).toEqual([])
    // Seriens egne forekomster endres bare gjennom serien.
    expect(plan.endring.celler).toEqual([])
    const angre = await lagre('adminB', plan)
    const rad = (o: Oppforing) => [o.dato, o.merknad ?? null, o.tid ?? null]
    const etter = (await celler(man, fre)).filter((o) => o.medarbeider === A())
    const kilde = new Map(for_.map((o) => [o.dato, o]))
    expect(etter.map(rad)).toEqual([[tir, man], [ons, tir], [tor, ons], [fre, tor]].map(([ny, gml]) => [ny, kilde.get(gml!)!.merknad ?? null, kilde.get(gml!)!.tid ?? null]))

    const igjen = await angre()
    expect((await celler(man, fre)).filter((o) => o.medarbeider === A()).map(rad)).toEqual(for_.map(rad))
    await igjen.motsteg()
    expect((await celler(man, fre)).filter((o) => o.medarbeider === A()).map(rad)).toEqual(etter.map(rad))
  })
})

describe('en periode som serie', () => {
  it('lagrer Ferie i en uke som én serie, og angre fjerner den og gir den andre statusen tilbake', async () => {
    const [man, tir, , , fre] = uke(mandag(56))
    await sett(A(), tir, S_ID.homeOffice)
    const v = await se('adminB', man, fre, 'planner')
    const plan = v.plan({ art: 'sett', medarbeider: A(), status: S_ID.vacation, fra: man, til: fre }, { andre: 'erstatt' })
    expect(kanLagres(plan)).toBe(true)
    expect(plan.endring.serier.map((s) => s.art)).toEqual(['ny'])
    // Serien tar datoen med den andre statusen: også det krever «Erstatt» på serveren.
    for (const valg of [null, { andre: 'behold' as const }]) expect(await kode('adminB', v.kall(plan), valg)).toBe('22023')
    expect((await celle(A(), tir))?.status).toBe(S_ID.homeOffice)
    const angre = await lagre('adminB', plan)
    const s = (await serier(A())).find((x) => x.deler[0]?.fra === man)
    expect(s?.deler).toHaveLength(1)
    const rader = await celler(man, fre)
    expect(rader.filter((o) => o.medarbeider === A()).map((o) => o.status)).toEqual(uke(man).map(() => S_ID.vacation))

    const igjen = await angre()
    const etterAngre = (await celler(man, fre)).filter((o) => o.medarbeider === A())
    expect(etterAngre.map((o) => [o.dato, o.status])).toEqual([[tir, S_ID.homeOffice]])

    await igjen.motsteg()
    expect((await celler(man, fre)).filter((o) => o.medarbeider === A()).map((o) => o.status)).toEqual(uke(man).map(() => S_ID.vacation))
  })

  it('en serieperiode som får starten flyttet bakover, skriver de nye dagene før den gamle starten (#863/#864)', async () => {
    const M = id('Noor Aasen')
    const [man, tir, ons, tor] = uke(mandag(84))
    const til = addDays(ons, 9)
    const ny = (await se('adminB', ons, til, 'planner')).plan({ art: 'sett', medarbeider: M, status: S_ID.vacation, fra: ons, til })
    expect(ny.sperret).toEqual([])
    expect(kanLagres(ny)).toBe(true)
    await lagre('adminB', ny)
    const [s] = await serier(M)
    expect(s?.deler[0]?.fra).toBe(ons)
    const v = await se('adminB', man, tor, 'planner')
    const plan = v.plan({ art: 'kanter', periode: { medarbeider: M, status: S_ID.vacation, fra: ons, til, serie: s!.id }, fra: man, til })
    expect(kanLagres(plan)).toBe(true)
    await lagre('adminB', plan)
    const [etter] = await serier(M)
    expect(etter?.deler[0]?.fra).toBe(man)
    expect((await celler(man, tor)).filter((o) => o.medarbeider === M).map((o) => [o.dato, o.status])).toEqual([man, tir, ons, tor].map((d) => [d, S_ID.vacation]))
  })

  it('beholder merknaden og klokkeslettet per dag med et valg, og avviser ulike merknader uten valg på serveren (tillegg 2)', async () => {
    const C_ = C()
    const [man, tir, ons, , fre] = uke(mandag(84))
    const kalenderen = (endringer: object[]) => p.kall('adminB', 'select public.personal_endre_kalender($1, $2)', [p.S, JSON.stringify(endringer)])
    await kalenderen([
      { medarbeider: C_, dato: tir, revisjon: null, status: S_ID.vacation, merknad: 'Hytta' },
      { medarbeider: C_, dato: ons, revisjon: null, status: S_ID.vacation, tid: { start: 600, end: 720 } },
    ])
    const v = await se('adminB', man, fre, 'planner')
    const op: Periodeoperasjon = { art: 'sett', medarbeider: C_, status: S_ID.vacation, fra: man, til: fre, merknad: 'Sommer', tid: { start: 480, end: 900 } }
    const uten = v.plan(op)
    expect(uten.trengerValg).toEqual(['tid', 'merknad'])
    expect(uten.merknadskonflikter).toEqual([{ dato: tir, eksisterende: 'Hytta', ny: 'Sommer' }])
    const plan = v.plan(op, { tid: 'eksisterende', merknad: 'eksisterende' })
    expect(kanLagres(plan)).toBe(true)
    // Serveren slår aldri sammen og velger aldri selv: uten valgene avvises lagringen.
    expect(await kode('adminB', v.kall(plan), null)).toBe('22023')
    expect(await kode('adminB', v.kall(plan), { tid: 'eksisterende' })).toBe('22023')
    await lagre('adminB', plan)
    const rader = new Map((await celler(man, fre)).filter((o) => o.medarbeider === C_).map((o) => [o.dato, o]))
    expect(rader.get(tir)).toMatchObject({ merknad: 'Hytta', tid: { start: 480, end: 900 } })
    expect(rader.get(ons)).toMatchObject({ merknad: 'Sommer', tid: { start: 600, end: 720 } })
    expect(rader.get(man)).toMatchObject({ merknad: 'Sommer', tid: { start: 480, end: 900 } })
    expect(new Set([...rader.values()].map((o) => (o as Oppforing & { serie?: string }).serie)).size).toBe(1)
  })

  it('en serie hos en annen medarbeider kan ikke endres gjennom perioden', async () => {
    const [s] = await serier(A())
    expect(s).toBeDefined()
    const kall: Periodekall = {
      medarbeider: B(),
      status: S_ID.vacation,
      celler: [],
      kladd_ut: [],
      kladd_inn: [],
      kladd: [],
      serier: [{ art: 'endre', serie: s!.id, revisjon: s!.revisjon, deler: [], unntak: null, utelat: [] }],
      overtakelser: [],
    }
    expect(await kode('adminB', kall, null)).toBe('42501')
  })
})

describe('vaktplanansvarlige også før i dag (#945)', () => {
  it('lager en periode som har vært, flytter den tidligere dag for dag, og angre gir den tilbake', async () => {
    const M = id('Noor Aasen')
    const [man, tir, ons] = uke(mandag(-35))
    const ny = (await se('adminB', man, ons, 'planner')).plan({ art: 'sett', medarbeider: M, status: S_ID.vacation, fra: man, til: ons })
    expect([ny.sperret, ny.endring.serier]).toEqual([[], []])
    await lagre('adminB', ny)
    const dager = async (fra: string, til: string) => (await celler(fra, til)).filter((o) => o.medarbeider === M).map((o) => [o.dato, o.status])
    expect(await dager(man, ons)).toEqual([man, tir, ons].map((d) => [d, S_ID.vacation]))
    // Databasen kan ha gjort dagene til en serieperiode; flyttingen går dag for dag uansett.
    const s = (await serier(M)).find((x) => x.deler.some((d) => d.fra === man))
    const forst = addDays(man, -7)
    const v = await se('adminB', forst, ons, 'planner')
    const plan = v.plan({ art: 'flytt', periode: { medarbeider: M, status: S_ID.vacation, fra: man, til: ons, ...(s ? { serie: s.id } : {}) }, nyFra: forst })
    expect(plan.sperret).toEqual([])
    expect(kanLagres(plan)).toBe(true)
    // Lagret som klienten gjør det, med kalenderen over både de gamle og de nye dagene.
    t.bruker = 'adminB'
    const kall = v.kall(plan)
    const angre = angresteg(p.S, plan.endring, plan.valg, kall, await endrePerioder(p.S, kall, plan.valg), iDag)
    expect(await dager(forst, ons)).toEqual([forst, addDays(tir, -7), addDays(ons, -7)].map((d) => [d, S_ID.vacation]))
    await angre()
    expect(await dager(forst, ons)).toEqual([man, tir, ons].map((d) => [d, S_ID.vacation]))
  })
})

describe('kladden', () => {
  it('legger vakter etter det publiserte i kladden, og tar en vakt i kladden bare med bekreftelse', async () => {
    const [man, tir, ons] = uke(mandag(70))
    await settPublisertTil(p, addDays(man, -1))
    try {
      // B har tirsdag i kladden.
      await p.kall('adminB', 'select public.personal_endre_kladd($1, $2)', [
        p.S,
        JSON.stringify([{ medarbeider: B(), dato: tir, revisjon: null, erstatter_revisjon: null, status: S_ID.duty1, tid: null, merknad: null }]),
      ])
      const v = await se('adminB', man, ons, 'planner')
      const plan = v.plan({ art: 'sett', medarbeider: A(), status: S_ID.duty1, fra: man, til: ons }, { overtakelse: 'bekreft' })
      expect(plan.overtakelser.map((o) => [o.dato, o.fra, o.kladd])).toEqual([[tir, B(), true]])
      const kall = v.kall(plan)
      expect(kall.celler).toEqual([])
      expect(kall.kladd.length).toBeGreaterThan(0)
      expect(await kode('adminB', kall, null)).toBe('42501')
      const angre = await lagre('adminB', plan)
      const kladd = () => p.kall<{ kladd: { celler: { medarbeider: string; dato: string; ny: { status?: string } | null }[] } }>('adminB', 'select public.personal_kladd($1)', [p.S])
      const nye = (await kladd()).kladd.celler.filter((c) => c.dato >= man && c.dato <= ons)
      expect(nye.filter((c) => c.ny?.status === S_ID.duty1).map((c) => [c.medarbeider, c.dato]).sort()).toEqual(
        [
          [A(), man],
          [A(), tir],
          [A(), ons],
        ].sort(),
      )
      // Ingenting i den publiserte planen.
      expect((await celler(man, ons)).filter((o) => o.medarbeider === A())).toEqual([])
      await angre()
      const tilbake = (await kladd()).kladd.celler.filter((c) => c.dato >= man && c.dato <= ons && c.ny)
      expect(tilbake.map((c) => [c.medarbeider, c.dato])).toEqual([[B(), tir]])
    } finally {
      await settPublisertTil(p, ALT_PUBLISERT)
    }
  })
})

describe('en periode inntil videre (#863/#864)', () => {
  it('får starten flyttet bakover og skriver de nye dagene før den gamle starten', async () => {
    // Borte på ubestemt tid i Sandkasse, som migrasjonen gir OUS Klinisk farmakologi (sist i fila: oppsettet gjelder fra i dag).
    await p.somServer(async (tx) => {
      const { rows } = await tx.query<{ regler: { statuses: { id: string }[] } }>('select regler from personal.oppsett where fagmiljo_id = $1 order by versjon desc limit 1', [p.S])
      const regler = { ...rows[0]!.regler, statuses: rows[0]!.regler.statuses.map((s) => (s.id === S_ID.away ? { ...s, indefinite: true } : s)) }
      await tx.query(
        `insert into personal.oppsett (fagmiljo_id, versjon, gjelder_fra, tidssone, arbeidsaar_start, skjul_helg, regler)
         select fagmiljo_id, versjon + 1, greatest(personal.i_dag(fagmiljo_id), gjelder_fra), tidssone, arbeidsaar_start, skjul_helg, $2
         from personal.oppsett where fagmiljo_id = $1 order by versjon desc limit 1`,
        [p.S, JSON.stringify(regler)],
      )
    })
    const M = id('Noor Aasen')
    const [man, tir, ons, tor] = uke(mandag(112))
    const ny = (await se('adminB', ons, tor, 'planner')).plan({ art: 'sett', medarbeider: M, status: S_ID.away, fra: ons })
    expect(ny.sperret).toEqual([])
    await lagre('adminB', ny)
    const borte = async () => (await serier(M)).find((x) => x.deler[0]?.status === S_ID.away)
    const s = await borte()
    expect([s?.deler[0]?.fra, s?.deler.at(-1)?.til]).toEqual([ons, undefined])
    const plan = (await se('adminB', man, tor, 'planner')).plan({ art: 'kanter', periode: { medarbeider: M, status: S_ID.away, fra: ons, serie: s!.id }, fra: man })
    expect(kanLagres(plan)).toBe(true)
    await lagre('adminB', plan)
    const etter = await borte()
    expect([etter?.deler[0]?.fra, etter?.deler.at(-1)?.til]).toEqual([man, undefined])
    expect((await celler(man, tor)).filter((o) => o.medarbeider === M).map((o) => [o.dato, o.status])).toEqual([man, tir, ons, tor].map((d) => [d, S_ID.away]))
  })
})

// Sist i fila: periodene går over fridagene herfra, som i piloten.
describe('en uttrykkelig periode over helgen (#951)', () => {
  beforeAll(() => nyOppsettversjon(p, (r) => ({ ...r, periodsBridgeDaysOff: true })))

  it('lager Opplæring fredag–mandag før i dag dag for dag som én periode over helgen, og angre og gjør om gir det samme', async () => {
    const M = id('Ida Strand')
    const man = mandag(-63)
    const [fre, nesteMan] = [addDays(man, 4), addDays(man, 7)]
    const v = await se('adminB', man, addDays(man, 13), 'planner')
    const plan = v.plan({ art: 'sett', medarbeider: M, status: S_ID.training, fra: fre, til: nesteMan })
    // Dag for dag (før i dag), uten helgen (Opplæring gjelder arbeidsdager), og med perioden som uttrykkelig.
    expect([plan.sperret, plan.endring.serier, plan.resultat.datoer]).toEqual([[], [], [fre, nesteMan]])
    expect(plan.endring.uttrykkelig).toEqual([{ status: S_ID.training, fra: fre, til: nesteMan }])
    const kall = v.kall(plan)
    // Serveren tar bare imot periodens egen status.
    expect(await kode('adminB', { ...kall, uttrykkelig: [{ status: S_ID.vacation, fra: fre, til: nesteMan }] }, plan.valg)).toBe('22023')
    t.bruker = 'adminB'
    const angre = angresteg(p.S, plan.endring, plan.valg, kall, await endrePerioder(p.S, kall, plan.valg), iDag)
    // Én serieperiode fredag–mandag med helgen hoppet over, og ett forløp.
    const enPeriode = async () => {
      const dager = (await celler(fre, nesteMan)).filter((o) => o.medarbeider === M)
      expect(dager.map((o) => o.dato)).toEqual([fre, nesteMan])
      const serie = (dager[0] as Oppforing & { serie?: string }).serie
      expect(serie).toBeTruthy()
      expect(dager.map((o) => (o as Oppforing & { serie?: string }).serie)).toEqual([serie, serie])
      const forlop = (await p.kall<{ medarbeider: string; fra: string; til: string }[]>('adminB', 'select public.personal_forlop($1, $2, $3)', [p.S, fre, fre])).filter((f) => f.medarbeider === M)
      expect(forlop.map((f) => [f.fra, f.til])).toEqual([[fre, nesteMan]])
    }
    await enPeriode()
    const gjorOm = await angre()
    expect((await celler(fre, nesteMan)).filter((o) => o.medarbeider === M)).toEqual([])
    await gjorOm.motsteg()
    await enPeriode()

    // De samme to dagene registrert hver for seg er to enkeltdager.
    const andre = addDays(man, 14)
    await sett(M, addDays(andre, 4), S_ID.training)
    await sett(M, addDays(andre, 7), S_ID.training)
    expect((await celler(addDays(andre, 4), addDays(andre, 7))).filter((o) => o.medarbeider === M).map((o) => o.serie ?? null)).toEqual([null, null])
  })

  it('lar Vakt 1 lagret som periode fredag–mandag stå som én periode etter lagringen, angre og gjør om, uten serie', async () => {
    const M = A()
    const man = mandag(70)
    const [fre, nesteMan] = [addDays(man, 4), addDays(man, 7)]
    const v = await se('adminB', man, addDays(man, 13), 'planner')
    const plan = v.plan({ art: 'sett', medarbeider: M, status: S_ID.duty1, fra: fre, til: nesteMan })
    expect([plan.endring.serier, plan.resultat.datoer, plan.endring.uttrykkelig]).toEqual([[], [fre, nesteMan], [{ status: S_ID.duty1, fra: fre, til: nesteMan }]])
    const lagret = async () =>
      (await p.somServer((tx) => tx.query<{ fra: string; til: string }>(`select fra::text, til::text from personal.uttrykkelige_perioder where medarbeider_id = $1`, [M]))).rows
    const forlop = async () =>
      (await p.kall<{ medarbeider: string; fra: string; til: string; uttrykkelig?: unknown }[]>('adminB', 'select public.personal_forlop($1, $2, $3)', [p.S, man, addDays(man, 13)]))
        .filter((f) => f.medarbeider === M)
        .map((f) => [f.fra, f.til, f.uttrykkelig ?? null])
    const enPeriode = async () => {
      expect((await celler(fre, nesteMan)).filter((o) => o.medarbeider === M).map((o) => [o.dato, o.status, o.serie ?? null])).toEqual([
        [fre, S_ID.duty1, null],
        [nesteMan, S_ID.duty1, null],
      ])
      expect(await lagret()).toEqual([{ fra: fre, til: nesteMan }])
      expect(await forlop()).toEqual([[fre, nesteMan, [{ fra: fre, til: nesteMan }]]])
    }
    const angre = await lagre('adminB', plan)
    await enPeriode()
    // Angre fjerner vaktene, og med dem den uttrykkelige perioden; gjør om gir den tilbake.
    const gjorOm = await angre()
    expect(await lagret()).toEqual([])
    await gjorOm.motsteg()
    await enPeriode()
    // Fjernes én av dagene, står perioden til den siste er borte (som en serie).
    await sett(M, fre, null, (await celle(M, fre))!.revisjon)
    expect(await lagret()).toEqual([{ fra: fre, til: nesteMan }])
    await sett(M, nesteMan, null, (await celle(M, nesteMan))!.revisjon)
    expect(await lagret()).toEqual([])
    // De samme dagene registrert hver for seg er to enkeltdager.
    await sett(M, fre, S_ID.duty1)
    await sett(M, nesteMan, S_ID.duty1)
    expect(await forlop()).toEqual([
      [fre, fre, null],
      [nesteMan, nesteMan, null],
    ])
  })

  /** Forkaster kladden prøvene over har latt stå, så bare den nye publiseres. */
  const forkastKladden = async () => {
    const { kladd } = await p.kall<{ kladd: { revisjon: number } | null }>('adminB', 'select public.personal_kladd($1)', [p.S])
    if (kladd) await p.kall('adminB', 'select public.personal_avbryt_kladd($1, $2)', [p.S, kladd.revisjon])
  }

  it('lar Vakt 1 fredag–mandag i kladden (etter det publiserte) være én periode i kladden og etter publiseringen', async () => {
    const M = C()
    const man = mandag(112)
    const [fre, nesteMan] = [addDays(man, 4), addDays(man, 7)]
    await forkastKladden()
    await settPublisertTil(p, addDays(man, -1))
    try {
      const v = await se('adminB', man, addDays(man, 13), 'planner')
      const plan = v.plan({ art: 'sett', medarbeider: M, status: S_ID.duty1, fra: fre, til: nesteMan })
      expect([plan.endring.celler, plan.endring.uttrykkelig]).toEqual([[], [{ status: S_ID.duty1, fra: fre, til: nesteMan }]])
      await lagre('adminB', plan)
      const rad = [{ medarbeider: M, status: S_ID.duty1, fra: fre, til: nesteMan }]
      // Bare i kladden: perioden står og gis til kladdvisningen.
      const kladd = () =>
        p.kall<{ kladd: { celler: { medarbeider: string; dato: string }[] } | null; uttrykkelige: unknown[] }>('adminB', 'select public.personal_kladd($1)', [p.S])
      expect((await kladd()).kladd!.celler.filter((c) => c.medarbeider === M).map((c) => c.dato)).toEqual([fre, nesteMan])
      expect((await kladd()).uttrykkelige).toEqual(rad)
      expect((await celler(fre, nesteMan)).filter((o) => o.medarbeider === M)).toEqual([])
      // Publisert: én periode i kalenderen, og ikke lenger noe i kladden.
      const publisert = await publiserKladden(p)
      expect(publisert instanceof Error ? `${publisert.message} ${(publisert as { detail?: string }).detail}` : null).toBeNull()
      expect((await kladd()).uttrykkelige).toEqual([])
      const forlop = (await p.kall<{ medarbeider: string; fra: string; til: string; uttrykkelig?: unknown }[]>('adminB', 'select public.personal_forlop($1, $2, $3)', [p.S, man, addDays(man, 13)]))
        .filter((f) => f.medarbeider === M)
        .map((f) => [f.fra, f.til, f.uttrykkelig])
      expect(forlop).toEqual([[fre, nesteMan, [{ fra: fre, til: nesteMan }]]])
    } finally {
      await settPublisertTil(p, ALT_PUBLISERT)
    }
  })

  it('rydder en uttrykkelig periode i kladden når kladden forkastes', async () => {
    const M = C()
    const man = mandag(140)
    const [fre, nesteMan] = [addDays(man, 4), addDays(man, 7)]
    await settPublisertTil(p, addDays(man, -1))
    try {
      const v = await se('adminB', man, addDays(man, 13), 'planner')
      await lagre('adminB', v.plan({ art: 'sett', medarbeider: M, status: S_ID.duty1, fra: fre, til: nesteMan }))
      const rader = async () => (await p.somServer((tx) => tx.query(`select 1 from personal.uttrykkelige_perioder where medarbeider_id = $1 and fra = $2`, [M, fre]))).rows.length
      expect(await rader()).toBe(1)
      await forkastKladden()
      expect(await rader()).toBe(0)
    } finally {
      await settPublisertTil(p, ALT_PUBLISERT)
    }
  })
})

/**
 * #1109 (revisjonen #1072: A2S-04, A3-01 og A3-02). Står sist, fordi oppsettet byttes til pilotens med flere statuser
 * samme dag (Møte og Undervisning kan stå flere ganger) og perioder over fridager.
 */
describe('helgedager uten feste og den samme lagringen sendt to ganger (#1109)', () => {
  beforeAll(() => nyOppsettversjon(p, () => ({ ...withMultipleStatuses(structuredClone(PILOT)), periodsBridgeDaysOff: true }) as unknown as Record<string, unknown>))

  const M = () => id('Tobias Lunde')
  /** Torsdag–onsdag over en helg: torsdag, fredag, lørdag, søndag, mandag, tirsdag og onsdag. */
  const overHelgen = (man: string) => [3, 4, 5, 6, 7, 8, 9].map((n) => addDays(man, n)) as [string, string, string, string, string, string, string]
  const rader = async (fra: string, til: string, medarbeider = M()) =>
    (await celler(fra, til))
      .filter((o) => o.medarbeider === medarbeider)
      .map((o) => `${o.dato} ${o.status}`)
      .sort()
  const forlop = async (fra: string, til: string) =>
    (await p.kall<{ medarbeider: string; status: string; fra: string; til: string; serie?: string }[]>('adminB', 'select public.personal_forlop($1, $2, $3)', [p.S, fra, til]))
      .filter((f) => f.medarbeider === M())
      .sort((a, b) => a.fra.localeCompare(b.fra))
  const perioder = async (fra: string, til: string) => (await forlop(fra, til)).map((f) => `${f.status} ${f.fra}–${f.til}`)
  /** Normaliseringen kjørt en gang til: 0 når periodene alt står på normalformen. */
  const urolig = async (fra: string, til: string) =>
    (await p.somServer((tx) => tx.query<{ n: number }>('select personal.normaliser_perioder($1, $2, $3::date, $4::date) as n', [p.S, M(), fra, til]))).rows[0]!.n
  const ferie = (...datoer: string[]) => datoer.map((d) => `${d} ${S_ID.vacation}`)
  const leggTil = async (...datoer: string[]) => {
    for (const d of datoer) await sett(M(), d, S_ID.vacation)
  }
  const taUt = async (...datoer: string[]) => {
    for (const d of datoer) await sett(M(), d, null, (await celle(M(), d))!.revisjon)
  }
  /** Planlegger og lagrer som appen, mot kalenderen rundt datoene. */
  async function utfor(fra: string, til: string, op: Periodeoperasjon, valg: Periodevalg = {}) {
    const v = await se('adminB', addDays(fra, -14), addDays(til, 14), 'planner')
    const plan = v.plan(op, valg)
    expect([plan.sperret, plan.trengerValg]).toEqual([[], []])
    t.bruker = 'adminB'
    await endrePerioder(p.S, v.kall(plan), plan.valg)
    return plan
  }
  const perioden = async (dag: string) => {
    const f = (await forlop(addDays(dag, -14), addDays(dag, 14))).find((x) => x.status === S_ID.vacation && x.fra <= dag && x.til >= dag)!
    return { medarbeider: M(), status: f.status, fra: f.fra, til: f.til, ...(f.serie ? { serie: f.serie } : {}) }
  }

  it('gir de samme registreringene som før når mandag og tirsdag legges til etter torsdag–fredag og tas ut igjen', async () => {
    const [tor, fre, lor, son, man, tir] = overHelgen(mandag(154))
    await leggTil(tor, fre)
    const bare = [await rader(tor, tir), await perioder(tor, tir)]
    expect(bare).toEqual([ferie(tor, fre), [`${S_ID.vacation} ${tor}–${fre}`]])
    // To arbeidsdager på hver side av helgen: én periode, og helgen hører med.
    await leggTil(man, tir)
    expect([await rader(tor, tir), await perioder(tor, tir)]).toEqual([ferie(tor, fre, lor, son, man, tir), [`${S_ID.vacation} ${tor}–${tir}`]])
    await taUt(tir, man)
    expect([await rader(tor, tir), await perioder(tor, tir)]).toEqual(bare)
    expect(await urolig(addDays(tor, -7), addDays(tir, 7))).toBe(0)
  })

  it('tar helgen ut når mandagen tas ut midt i perioden, og gir den tilbake når mandagen kommer tilbake', async () => {
    const [tor, fre, lor, son, man, tir, ons] = overHelgen(mandag(168))
    await leggTil(tor, fre, man, tir, ons)
    const hel = [await rader(tor, ons), await perioder(tor, ons)]
    expect(hel).toEqual([ferie(tor, fre, lor, son, man, tir, ons), [`${S_ID.vacation} ${tor}–${ons}`]])
    await taUt(man)
    // Ingen har ferie bare lørdag og søndag: helgen har ikke lenger en arbeidsdag med ferie etter seg.
    expect(await rader(tor, ons)).toEqual(ferie(tor, fre, tir, ons))
    expect(await urolig(addDays(tor, -7), addDays(ons, 7))).toBe(0)
    await leggTil(man)
    expect([await rader(tor, ons), await perioder(tor, ons)]).toEqual(hel)
    // Uten arbeidsdagene foran helgen heller: bare tirsdag og onsdag står.
    await taUt(man, tor, fre)
    expect(await rader(tor, ons)).toEqual(ferie(tir, ons))
    expect(await urolig(addDays(tor, -7), addDays(ons, 7))).toBe(0)
  })

  it('lar perioden slutte fredag når slutten fjernes fra mandag i dialogen, og tar helgen med når en dag fjernes midt i', async () => {
    const [tor, fre, , , man, tir, ons] = overHelgen(mandag(182))
    await utfor(tor, ons, { art: 'sett', medarbeider: M(), status: S_ID.vacation, fra: tor, til: ons })
    expect(await perioder(tor, ons)).toEqual([`${S_ID.vacation} ${tor}–${ons}`])
    // Midt i: mandagen fjernes, og helgen foran den går med.
    await utfor(tor, ons, { art: 'fjern', periode: await perioden(man), fra: man, til: man })
    expect(await rader(tor, ons)).toEqual(ferie(tor, fre, tir, ons))
    // Slutten: perioden fjernes fra tirsdag, og det som står igjen, slutter fredag (ikke på mandagen som alt er tatt ut).
    const plan = await utfor(tor, ons, { art: 'fjern', periode: await perioden(tir), fra: tir })
    expect(plan.resultat).toMatchObject({ fra: tor, til: fre })
    expect([await rader(tor, ons), await perioder(tor, ons)]).toEqual([ferie(tor, fre), [`${S_ID.vacation} ${tor}–${fre}`]])

    // Halen av en hel periode fra mandag: kuttet trekkes tilbake over helgen, så perioden slutter fredag.
    const [tor2, fre2, , , man2, , ons2] = overHelgen(mandag(196))
    await utfor(tor2, ons2, { art: 'sett', medarbeider: M(), status: S_ID.vacation, fra: tor2, til: ons2 })
    const hale = await utfor(tor2, ons2, { art: 'fjern', periode: await perioden(man2), fra: man2 })
    expect(hale.resultat).toMatchObject({ fra: tor2, til: fre2 })
    expect([await rader(tor2, ons2), await perioder(tor2, ons2)]).toEqual([ferie(tor2, fre2), [`${S_ID.vacation} ${tor2}–${fre2}`]])
    expect(await urolig(addDays(tor2, -7), addDays(ons2, 7))).toBe(0)
  })

  it('planen lover de samme dagene som blir lagret når en annen status beholdes ved siden av helgen (forløpssimulatoren, frø 1002 og 1004)', async () => {
    // Ferie mandag–onsdag, så forlenget til tirsdag uka etter. Torsdag og fredag har Hjemmekontor, som beholdes:
    // helgen har ingen arbeidsdag å stå inntil på den siden, og hører ikke til perioden.
    const a = mandag(259)
    const [man, ons, tor, fre, lor, son, man2, tir2] = [0, 2, 3, 4, 5, 6, 7, 8].map((n) => addDays(a, n)) as [string, string, string, string, string, string, string, string]
    await utfor(man, ons, { art: 'sett', medarbeider: M(), status: S_ID.vacation, fra: man, til: ons })
    await sett(M(), tor, S_ID.homeOffice)
    await sett(M(), fre, S_ID.homeOffice)
    const forlenget = await utfor(man, tir2, { art: 'kanter', periode: await perioden(man), fra: man, til: tir2 }, { andre: 'behold' })
    const lagret = (await rader(man, tir2)).filter((r) => r.endsWith(` ${S_ID.vacation}`))
    expect(lagret).toEqual(ferie(man, addDays(man, 1), ons, man2, tir2))
    expect(ferie(...forlenget.resultat.datoer)).toEqual(lagret)
    expect(forlenget.resultat.dager).toBe(5)
    expect(await rader(lor, son)).toEqual([])

    // En ny periode torsdag–lørdag der torsdag og fredag beholder Hjemmekontor: lørdagen alene blir ikke stående.
    const b = mandag(273)
    const [tor3, fre3, lor3] = [3, 4, 5].map((n) => addDays(b, n)) as [string, string, string]
    await sett(M(), tor3, S_ID.homeOffice)
    await sett(M(), fre3, S_ID.homeOffice)
    const ny = await utfor(tor3, lor3, { art: 'sett', medarbeider: M(), status: S_ID.vacation, fra: tor3, til: lor3 }, { andre: 'behold' })
    expect((await rader(tor3, lor3)).filter((r) => r.endsWith(` ${S_ID.vacation}`))).toEqual(ferie(...ny.resultat.datoer))
    expect(ny.resultat.datoer).toEqual([])
  })

  it('planen lover ikke helgen foran en dag som fjernes midt i perioden', async () => {
    const [tor, fre, , , man, tir, ons] = overHelgen(mandag(287))
    await utfor(tor, ons, { art: 'sett', medarbeider: M(), status: S_ID.vacation, fra: tor, til: ons })
    const plan = await utfor(tor, ons, { art: 'fjern', periode: await perioden(man), fra: man, til: man })
    expect(plan.resultat.datoer).toEqual([tor, fre, tir, ons])
    expect(await rader(tor, ons)).toEqual(ferie(...plan.resultat.datoer))
  })

  it('lar en periode brukeren selv lar slutte i helgen, stå med helgedagene', async () => {
    const [, fre, lor, son] = overHelgen(mandag(210))
    await utfor(fre, son, { art: 'sett', medarbeider: M(), status: S_ID.vacation, fra: fre, til: son })
    expect(await rader(fre, addDays(son, 2))).toEqual(ferie(fre, lor, son))
    expect(await urolig(addDays(fre, -7), addDays(son, 7))).toBe(0)
    expect(await rader(fre, addDays(son, 2))).toEqual(ferie(fre, lor, son))
  })

  it('gir én registrering når det samme møtet legges til to ganger, og to når noe skiller dem', async () => {
    const dag = mandag(224)
    const mote = { medarbeider: M(), dato: dag, oppforing: null, revisjon: null, status: S_ID.meeting, tid: { start: 600, end: 660 }, merknad: 'Rom 1' }
    const send = (e: typeof mote) => p.kall('adminB', 'select public.personal_endre_kalender($1, $2)', [p.S, JSON.stringify([e])])
    await send(mote)
    // Den samme kommandoen én gang til (dobbeltklikk, eller et nytt forsøk etter et svar som ikke kom frem).
    await send(mote)
    expect(await rader(dag, dag)).toEqual([`${dag} ${S_ID.meeting}`])
    // Et annet rom eller klokkeslett er et annet møte.
    await send({ ...mote, merknad: 'Rom 2' })
    await send({ ...mote, tid: { start: 780, end: 840 } })
    expect(await rader(dag, dag)).toHaveLength(3)
  })

  it('gir én periode når den samme perioden lagres to ganger, også på ubestemt tid', async () => {
    const man = mandag(238)
    const fre = addDays(man, 4)
    const v = await se('adminB', addDays(man, -14), addDays(fre, 14), 'planner')
    const plan = v.plan({ art: 'sett', medarbeider: M(), status: S_ID.teaching, fra: man, til: fre })
    expect(plan.sperret).toEqual([])
    const kall = v.kall(plan)
    t.bruker = 'adminB'
    await endrePerioder(p.S, kall, plan.valg)
    await endrePerioder(p.S, kall, plan.valg)
    expect(await rader(man, fre)).toEqual(uke(man).map((d) => `${d} ${S_ID.teaching}`))
    expect((await serier(M())).filter((s) => s.deler.some((d) => d.status === S_ID.teaching && d.fra === man))).toHaveLength(1)

    // Borte inntil videre: den andre lagringen etterlater ikke en serie til, som ellers ville skrevet statusen tilbake
    // etter at perioden var avsluttet.
    const N = id('Sanna Myhre')
    const fra = mandag(252)
    const w = await se('adminB', addDays(fra, -14), addDays(fra, 14), 'planner')
    const borte = w.plan({ art: 'sett', medarbeider: N, status: S_ID.away, fra })
    expect(borte.sperret).toEqual([])
    const kall2 = w.kall(borte)
    await endrePerioder(p.S, kall2, borte.valg)
    await endrePerioder(p.S, kall2, borte.valg)
    expect((await serier(N)).filter((s) => s.deler.some((d) => d.status === S_ID.away && !d.til))).toHaveLength(1)
  })
})

describe('en periode over en egen publisert vakt (#1159, A4-05)', () => {
  // Kollegaen er Alma («Vis som»), og de andre prøvene har lagt registreringer for henne i ukene sine: disse to
  // prøvene tar hver sin uke der hun ikke har noe mandag–onsdag.
  const egne = ukefordeler(() => iDag, 1)
  async function ledigUke(): Promise<[string, string, string]> {
    for (let n = 14; ; n += 7) {
      const man = egne.mandag(n)
      const dager: [string, string, string] = [man, addDays(man, 1), addDays(man, 2)]
      if (!(await celler(man, dager[2])).some((o) => o.medarbeider === A())) return dager
    }
  }

  it('lagres uten vaktdagen når kollegaen velger det, og vakten står urørt', async () => {
    const [man, tir, ons] = await ledigUke()
    await sett(A(), tir, S_ID.duty1)
    const v = await se('vanligB', addDays(man, -14), addDays(ons, 14), 'reader')
    const op: Periodeoperasjon = { art: 'sett', medarbeider: A(), status: S_ID.wishOff, fra: man, til: ons }
    // Planen navngir dagen og venter på valget; den er ikke lenger en blindvei.
    const plan = v.plan(op)
    expect(plan.sperret).toEqual([])
    expect(plan.egneVakter).toEqual([{ dato: tir, status: S_ID.duty1 }])
    expect(plan.trengerValg).toEqual(['vakter'])
    const uten = v.plan(op, { vakter: 'utelat' })
    expect(kanLagres(uten)).toBe(true)
    t.bruker = 'vanligB'
    await endrePerioder(p.S, v.kall(uten), uten.valg)
    const dager = (await celler(man, ons)).filter((o) => o.medarbeider === A()).map((o) => `${o.dato} ${o.status}`).sort()
    expect(dager).toEqual([`${man} ${S_ID.wishOff}`, `${tir} ${S_ID.duty1}`, `${ons} ${S_ID.wishOff}`])
    // Dagene som ble lagret, er de planen lovet.
    expect(uten.resultat.datoer).toEqual([man, ons])
  })

  it('avvises fortsatt av serveren når vaktdagen sendes med', async () => {
    const [man, tir, ons] = await ledigUke()
    await sett(A(), tir, S_ID.duty1)
    // Planen slik en vaktplanansvarlig ville fått den (vakten erstattes), sendt av kollegaen.
    const v = await se('vanligB', addDays(man, -14), addDays(ons, 14), 'reader')
    const somPlanlegger = planleggPeriode({ ...v.grunnlag, role: 'planner' }, { art: 'sett', medarbeider: A(), status: S_ID.wishOff, fra: man, til: ons }, { andre: 'erstatt' })
    expect(await kode('vanligB', v.kall(somPlanlegger), { andre: 'erstatt' })).toBe('42501')
    expect((await celle(A(), tir))?.status).toBe(S_ID.duty1)
    expect(await celle(A(), man)).toBeUndefined()
  })
})
