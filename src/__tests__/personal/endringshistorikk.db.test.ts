/**
 * Endringshistorikken og gjenopprettingen mot databasen (#957,
 * docs/personal-database.md «Endringshistorikken og gjenopprettingen»):
 * ekte endringer gjennom de vanlige funksjonene, historikken lest med
 * `public.personal_registreringshistorikk` og `public.personal_endringshistorikk`,
 * versjonene og gjenopprettingen regnet i `@delt/personal/historikk`, planen i
 * `@delt/personal/periodeplan`, og lagringen med `public.personal_gjenopprett`
 * slik klienten gjør det. Fasiten er kalenderen etterpå: dagene, statusene,
 * merknadene og seriene, satt opp for hånd i hver prøve.
 *
 * I Sandkasse (S, `personal` og `personal-gjentakelser` på i testen) er
 * arkitektB lokal administrator, adminB vaktplanansvarlig og vanligB kollega
 * («Vis som» Alma Berg). Bare syntetiske kontoer og medarbeidere.
 */
import { STATUS_IDS as S_ID } from '@delt/personal/catalog'
import { addDays, eachDay } from '@delt/personal/dates'
import { arbeidsdager, arbeidsdagFra, ukefordeler } from './arbeidsdager'
import { brodager } from '@delt/personal/forlop'
import { aktuelleOmfang, gjenoppretting, gjenopprettingsomfang, hendelser, lesHistorikk, oversikt, type Gjenopprettingsforslag, type Gjenopprettingsomfang, type Versjon } from '@delt/personal/historikk'
import { kladdTilstand, type Kladd } from '@delt/personal/kladd'
import type { Gjentakelse } from '@delt/personal/gjentakelse'
import { kanLagres, planenErUendret, planleggPeriode, type Periodegrunnlag, type Periodeoperasjon, type Periodeplan, type Periodereferanse, type Periodevalg } from '@delt/personal/periodeplan'
import { rulesForDate } from '@delt/personal/rules'
import { endreFra, type Seriedel, type Statusserie } from '@delt/personal/statusserier'
import type { CalendarEntry, PlannerState } from '@delt/personal/types'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Celleversjon } from '../../personal/kalender/data'
import { erstatning, lesKladdsvar } from '../../personal/kalender/kladdmodell'
import { endreStatusserie, lagreStatusserie, lesStatusserie } from '../../personal/gjentakelse/statusserieapi'
import { hentEndringshistorikk, hentRegistreringshistorikk } from '../../personal/historikk/api'
import { angrestegFor, endreAlle, gjenopprettingsdeler, gjenopprettPerioder, periodekall } from '../../personal/perioder/periodelagring'
import { opprettMedlem, type Person } from '../hjelp/persongalleri'
import { feilFra, opprettBruker } from '../hjelp/testdatabase'
import { ALT_PUBLISERT, byggPersonaldatabase, grunnlag, kalender, nyOppsettversjon, settPublisertTil, syntetiskFagmiljo, tilstand, type Oppforing, type Personaldatabase } from './database'

const t = vi.hoisted(() => ({ p: null as null | import('./database').Personaldatabase, bruker: 'adminB' as string }))

// Klienten kaller funksjonene i testdatabasen som den innloggede, med navngitte argumenter som PostgREST.
vi.mock('../../auth/klient', () => ({
  klient: () => ({ rpc: async (funksjon: string, argumenter: Record<string, unknown>) => (await import('./database')).rpcSom(t.p!, t.bruker)(funksjon, argumenter) }),
}))

let p: Personaldatabase
let iDag: string
/** Uka med den forkortede perioden, som oversikten filtrerer på. */
let forkortet: string
const ider = new Map<string, string>()
const id = (navn: string) => ider.get(navn)!
const A = () => id('Alma Berg')
const B = () => id('Maja Holte')
const C = () => id('Jonas Vik')
const D = () => id('Noor Aasen')
const E = () => id('Sanna Myhre')
const F = () => id('Tobias Lunde')
const G = () => id('Ingrid Falk')
const H = () => id('Emil Østby')

/** Ukene hver medarbeider har fått, og hvor mange prøver som har bedt om uker (så hvert kall får en egen forskyvning). */
const ukene = new Map<string, { fordeler: ReturnType<typeof ukefordeler>; kall: number }>()
const ukerFor = (medarbeider: string) => {
  if (!ukene.has(medarbeider)) ukene.set(medarbeider, { fordeler: ukefordeler(() => iDag), kall: 0 })
  return ukene.get(medarbeider)!
}
/**
 * En mandag medarbeideren ikke har fått i en tidligere prøve, minst tre uker frem, der de `uker` ukene og uka etter
 * er uten helligdager. Hver prøve får sine egne uker, så de ikke påvirker hverandre hvilken dato de enn kjøres.
 */
function mandag(medarbeider: string, uker = 1): string {
  const u = ukerFor(medarbeider)
  return u.fordeler.mandag(21 + u.kall++, uker + 1)
}
const uke = (man: string) => Array.from({ length: 5 }, (_, i) => addDays(man, i)) as [string, string, string, string, string]

const celler = async (fra: string, til: string) => (await kalender(p, 'arkitektB', fra, til)).oppforinger
const celle = async (medarbeider: string, dato: string): Promise<Oppforing | undefined> => (await celler(dato, dato)).find((o) => o.medarbeider === medarbeider)
/** Setter cellen som `person`, fra revisjonen den har nå. */
async function sett(medarbeider: string, dato: string, status: string | null, ekstra: Record<string, unknown> = {}, person: Person = 'adminB') {
  const revisjon = (await celle(medarbeider, dato))?.revisjon ?? null
  await p.kall(person, 'select public.personal_endre_kalender($1, $2)', [p.S, JSON.stringify([{ medarbeider, dato, revisjon, status, ...ekstra }])])
}
const serier = async (medarbeider: string) => (await p.kall<unknown[]>('arkitektB', 'select public.personal_statusserier($1)', [p.S])).flatMap((s) => lesStatusserie(s) ?? []).filter((s) => s.medarbeider === medarbeider)
/** Medarbeiderens serie som har en del fra datoen. */
const serieFra = async (medarbeider: string, fra: string) => (await serier(medarbeider)).find((s) => s.deler.some((d) => d.fra === fra))
/** Seriene som gjelder noe av tidsrommet. */
const serierI = async (medarbeider: string, fra: string, til: string) =>
  (await serier(medarbeider)).filter((s) => (!s.siste || s.siste >= fra) && s.deler.some((d) => d.fra <= til && (!d.til || d.til >= fra)))
const unntakAv = (s: Statusserie) => s.unntak.map(({ dato, art }) => ({ dato, art }))
/** Tre arbeidsdager på rad uten helligdager, minst `n` dager før i dag (og innenfor det kalenderen i prøvene henter). */
function treDagerFor(n: number): [string, string, string] {
  for (let d = addDays(iDag, -n); ; d = addDays(d, -1)) {
    const tre = [addDays(d, -2), addDays(d, -1), d] as [string, string, string]
    if (tre.every((x) => arbeidsdagFra(x) === x)) return tre
  }
}
const antallGjenopprettinger = () => p.somServer(async (tx) => Number((await tx.query<{ n: number }>('select count(*)::int as n from personal.gjenopprettinger')).rows[0]!.n))
/** Medarbeiderens dager i tidsrommet som «dato status [merknad]», til fasiten. */
const dager = async (medarbeider: string, fra: string, til: string) =>
  (await celler(fra, til))
    .filter((o) => o.medarbeider === medarbeider)
    .sort((a, b) => a.dato.localeCompare(b.dato))
    .map((o) => `${o.dato} ${o.status}${o.merknad ? ` [${o.merknad}]` : ''}`)

/** Tidsrommet prøvene henter kalenderen for: året fra i dag, eller ukene rundt en dato lenger frem (kalenderen leser høyst 400 dager). */
const vindu = (dato: string): [string, string] => (dato > addDays(iDag, 365) ? [addDays(dato, -30), addDays(dato, 30)] : [addDays(iDag, -25), addDays(iDag, 370)])

/** Kalenderen slik personen ser den rundt datoen (kladden lagt over for vaktplanansvarlige), med revisjonene og seriene. */
async function se(person: Person, fra: string, til: string) {
  const g = await grunnlag(p, person)
  const rader = (await kalender(p, person, fra, til)).oppforinger
  const state: PlannerState = tilstand(g, rader)
  const versjoner = new Map<string, Celleversjon>(rader.map((o) => [o.id, { revisjon: o.revisjon, ...(o.fritak_revisjon !== undefined ? { fritakRevisjon: o.fritak_revisjon } : {}) }]))
  const planlegger = g.rolle === 'planner'
  const kladd: Kladd | null = planlegger ? lesKladdsvar(await p.kall(person, 'select public.personal_kladd($1)', [p.S])).kladd : null
  const alle: Statusserie[] = (await p.kall<unknown[]>(person, 'select public.personal_statusserier($1)', [p.S])).flatMap((s) => lesStatusserie(s) ?? [])
  const versjon = (e: CalendarEntry) => versjoner.get(e.id)
  const g2: Periodegrunnlag = {
    state: kladd ? kladdTilstand(state, kladd, iDag).state : state,
    role: g.rolle as Periodegrunnlag['role'],
    meg: null,
    today: iDag,
    serier: alle,
    revisjon: (e) => versjon(e)?.revisjon,
    ...(planlegger ? { lag: { operativ: state, kladd } } : {}),
  }
  return {
    state,
    plan: (op: Periodeoperasjon, valg?: Periodevalg) => planleggPeriode(g2, op, valg),
    kall: (pl: Periodeplan) =>
      pl.endringer.map((e) => ({
        endring: periodekall(e, { versjon, erstatter: erstatning(state, (e) => versjon(e)?.revisjon, () => new Error('Ikke hentet.')) }),
        valg: pl.valg,
        ...(e.tomme?.length ? { tomme: e.tomme } : {}),
      })),
  }
}

/** Lagrer en vanlig periodeendring som `person`, slik klienten gjør det. */
async function endre(op: Periodeoperasjon, valg: Periodevalg = {}, person: Person = 'adminB') {
  t.bruker = person
  const s = await se(person, addDays(iDag, -25), addDays(iDag, 370))
  const plan = s.plan(op, valg)
  expect(plan.sperret).toEqual([])
  expect(kanLagres(plan)).toBe(true)
  await endreAlle(p.S, s.kall(plan))
  return plan
}

/** Historikken for medarbeiderens registrering på datoen, slik `person` får den. */
async function historikk(medarbeider: string, dato: string, person: Person = 'adminB') {
  t.bruker = person
  const data = await hentRegistreringshistorikk(p.S, medarbeider, dato, dato)
  const s = await se(person, ...vindu(dato))
  const fridag = brodager(s.state.rules, (d) => rulesForDate(s.state, d, iDag))
  const h = lesHistorikk(data, { fridag })
  return { data, h, versjoner: h.versjoner(dato) }
}

/** Versjonene kort: «status fra–til» (eller «ingen»), nyest først. */
const kort = (versjoner: readonly Versjon[]) =>
  versjoner.map((v) => (v.registrering ? `${v.registrering.status} ${v.registrering.fra}–${v.registrering.apen ? '' : v.registrering.til}${v.registrering.gjentakelse ? ' (gjentas)' : ''}` : 'ingen'))

/** Planen for gjenopprettingen av versjon `k` med omfanget, slik forhåndsvisningen regner den. */
async function forslag(medarbeider: string, dato: string, k: number, omfang: Gjenopprettingsomfang, valg: Periodevalg = {}, person: Person = 'adminB') {
  const { h, versjoner } = await historikk(medarbeider, dato, person)
  const f = gjenoppretting(h, versjoner, k, omfang, dato, iDag)
  const s = await se(person, ...vindu(dato))
  const plan = f.operasjon ? s.plan(f.operasjon, { ...f.valg, ...valg }) : null
  return { f, plan, kall: plan ? s.kall(plan) : [] }
}

/** Gjenoppretter versjon `k` som `person`, og gir forslaget og planen som ble lagret. */
async function gjenopprett(medarbeider: string, dato: string, k: number, omfang: Gjenopprettingsomfang, valg: Periodevalg = {}, person: Person = 'adminB'): Promise<{ f: Gjenopprettingsforslag; plan: Periodeplan }> {
  const { f, plan, kall } = await forslag(medarbeider, dato, k, omfang, valg, person)
  expect(plan, 'gjenopprettingen har en operasjon').not.toBeNull()
  expect(plan!.sperret).toEqual([])
  expect(plan!.trengerValg).toEqual([])
  expect(kanLagres(plan!)).toBe(true)
  t.bruker = person
  await gjenopprettPerioder(p.S, kall, f.merke)
  return { f, plan: plan! }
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

describe('enkeltdager (#957 §3 og §5)', () => {
  it('viser versjonene av dagen nyest først, og gjenoppretter én tidligere tilstand uten å røre resten', async () => {
    const [man, tir] = uke(mandag(B()))
    await sett(B(), man, S_ID.homeOffice)
    await sett(B(), tir, S_ID.teaching)
    await sett(B(), man, S_ID.timeOff, { merknad: 'Fra kl. 12' })
    await sett(B(), man, S_ID.research)

    const { versjoner, data } = await historikk(B(), man)
    expect(kort(versjoner)).toEqual([`forskning ${man}–${man}`, `avspasering ${man}–${man}`, `hjemmekontor ${man}–${man}`, 'ingen'])
    expect(versjoner[1]!.registrering!.dager).toEqual([{ dato: man, merknad: 'Fra kl. 12' }])
    // Hvem og når: vaktplanansvarlig, med navnet og rollen.
    const aktor = data.aktorer[versjoner[0]!.handling!.aktor!]!
    expect(aktor).toMatchObject({ rolle: 'planner' })
    expect(aktor.navn).toBeTruthy()
    expect(versjoner[0]!.handling).toMatchObject({ art: 'manuell' })
    expect(gjenopprettingsomfang(versjoner, 1, man, iDag)).toEqual(['dag'])

    await gjenopprett(B(), man, 1, 'dag')
    expect(await dager(B(), man, tir)).toEqual([`${man} avspasering [Fra kl. 12]`, `${tir} undervisning`])

    // Gjenopprettingen står som en egen hendelse med henvisningen til tilstanden som ble valgt.
    const etter = await historikk(B(), man)
    expect(etter.versjoner[0]!.handling).toMatchObject({ art: 'gjenoppretting', gjenoppretting: { omfang: 'dag', fra: man, til: man, tilstand: versjoner[1]!.handling!.kl } })
    expect(hendelser(etter.versjoner)[0]!.ledd).toHaveLength(1)

    // «Ingen registrering» kan også gjenopprettes.
    const siste = etter.versjoner.length - 1
    expect(etter.versjoner[siste]!.registrering).toBeNull()
    await gjenopprett(B(), man, siste, 'dag')
    expect(await dager(B(), man, tir)).toEqual([`${tir} undervisning`])
  })

  it('har historikk også for en tom celle, og gir den registreringen tilbake', async () => {
    const [, , ons] = uke(mandag(B()))
    await sett(B(), ons, S_ID.homeOffice, { merknad: 'Hjemme' })
    await sett(B(), ons, null)
    const { versjoner } = await historikk(B(), ons)
    expect(kort(versjoner)).toEqual(['ingen', `hjemmekontor ${ons}–${ons}`, 'ingen'])
    await gjenopprett(B(), ons, 1, 'dag')
    expect(await dager(B(), ons, ons)).toEqual([`${ons} hjemmekontor [Hjemme]`])
  })

  it('gjenoppretter en dag lenger frem enn ett år, der perioden den hørte til, ikke har dager å skrive ennå (#1109)', async () => {
    // Tre dager på rad står som én periode. Forbi året seriene skrives for, kan ikke perioden skrives om: dagen
    // gjenopprettes for seg, så gjenopprettingen alltid gjør det forhåndsvisningen viser.
    const [for1, dag, etter1] = arbeidsdager(iDag, 420, 3) as [string, string, string]
    for (const d of [for1, dag, etter1]) await sett(G(), d, S_ID.timeOff)
    await sett(G(), dag, S_ID.homeOffice)
    const { plan } = await gjenopprett(G(), dag, 1, 'dag')
    expect(plan.resultat.datoer).toEqual([dag])
    expect(await dager(G(), for1, etter1)).toEqual([for1, dag, etter1].map((d) => `${d} avspasering`))
  })

  it('gjenoppretter en dag før i dag for den som kan endre bakover', async () => {
    const dag = arbeidsdagFra(addDays(iDag, -9), -1)
    await sett(C(), dag, S_ID.homeOffice)
    await sett(C(), dag, S_ID.timeOff)
    await gjenopprett(C(), dag, 1, 'dag')
    expect(await dager(C(), dag, dag)).toEqual([`${dag} hjemmekontor`])
  })
})

describe('perioder (#957 §6)', () => {
  it('gjenoppretter en forkortet periode som én sammenhengende periode i den samme serien', async () => {
    const [man, tir, ons, tor, fre] = uke(mandag(A()))
    forkortet = man
    await endre({ art: 'sett', medarbeider: A(), status: S_ID.vacation, fra: man, til: fre })
    const [serie] = (await serier(A())).filter((s) => s.deler[0]!.fra === man)
    expect(serie).toBeTruthy()
    await endre({ art: 'kanter', periode: { medarbeider: A(), status: S_ID.vacation, fra: man, til: fre, serie: serie!.id }, fra: man, til: ons })
    expect(await dager(A(), man, fre)).toEqual([man, tir, ons].map((d) => `${d} ferie`))

    const { versjoner } = await historikk(A(), tir)
    expect(kort(versjoner)).toEqual([`ferie ${man}–${ons}`, `ferie ${man}–${fre}`, 'ingen'])
    expect(gjenopprettingsomfang(versjoner, 1, tir, iDag)).toEqual(['dag', 'periode'])

    const { f, plan } = await gjenopprett(A(), tir, 1, 'periode')
    expect(f.fjernes).toEqual([])
    expect(plan.gjenoppretting).toMatchObject({ faar: [tor, fre], mister: [], nyere: [] })
    expect(await dager(A(), man, fre)).toEqual([man, tir, ons, tor, fre].map((d) => `${d} ferie`))
    // Den samme serien, ikke en ny ved siden av.
    const etter = (await serier(A())).filter((s) => s.deler.some((d) => d.fra <= fre && (!d.til || d.til >= man)))
    expect(etter.map((s) => s.id)).toEqual([serie!.id])
    expect((await celler(man, fre)).filter((o) => o.medarbeider === A()).every((o) => o.serie === serie!.id)).toBe(true)
  })

  it('samler nyere registreringer i perioden til ett valg, og beholder dem som unntak når det velges', async () => {
    const [man, tir, ons, tor, fre] = uke(mandag(A()))
    await endre({ art: 'sett', medarbeider: A(), status: S_ID.vacation, fra: man, til: fre })
    const [serie] = (await serier(A())).filter((s) => s.deler[0]!.fra === man)
    await endre({ art: 'fjern', periode: { medarbeider: A(), status: S_ID.vacation, fra: man, til: fre, serie: serie!.id } })
    expect(await dager(A(), man, fre)).toEqual([])
    // Etter at perioden ble fjernet: onsdag får en annen status, og torsdag en status som så fjernes igjen.
    await sett(A(), ons, S_ID.teaching)
    await sett(A(), tor, S_ID.homeOffice)
    await sett(A(), tor, null)

    const { versjoner } = await historikk(A(), man)
    expect(kort(versjoner)).toEqual(['ingen', `ferie ${man}–${fre}`, 'ingen'])
    const uten = await forslag(A(), man, 1, 'periode')
    expect(uten.f.nyere).toEqual([tor])
    expect(uten.plan!.andre.map((x) => [x.dato, x.status])).toEqual([[ons, S_ID.teaching]])
    expect(uten.plan!.gjenoppretting!.nyere).toEqual([tor])
    expect(uten.plan!.trengerValg).toEqual(['andre'])
    expect(kanLagres(uten.plan!)).toBe(false)

    await gjenopprett(A(), man, 1, 'periode', { andre: 'behold' })
    expect(await dager(A(), man, fre)).toEqual([`${man} ferie`, `${tir} ferie`, `${ons} undervisning`, `${fre} ferie`])
  })

  it('erstatter de nyere registreringene når det velges', async () => {
    const [man, tir, ons, tor, fre] = uke(mandag(A()))
    await endre({ art: 'sett', medarbeider: A(), status: S_ID.vacation, fra: man, til: fre })
    const [serie] = (await serier(A())).filter((s) => s.deler[0]!.fra === man)
    await endre({ art: 'fjern', periode: { medarbeider: A(), status: S_ID.vacation, fra: man, til: fre, serie: serie!.id } })
    await sett(A(), ons, S_ID.teaching)
    await sett(A(), tor, S_ID.homeOffice)
    await sett(A(), tor, null)
    await gjenopprett(A(), man, 1, 'periode', { andre: 'erstatt' })
    expect(await dager(A(), man, fre)).toEqual([man, tir, ons, tor, fre].map((d) => `${d} ferie`))
  })

  describe('en dag i perioden som er endret for seg etter versjonen (kontrollen av #958)', () => {
    /** Ferie mandag–fredag som forkortes til onsdag; deretter endres tirsdagen for seg av medarbeideren selv. */
    async function forkortetMedEndretTirsdag(ekstra: Record<string, unknown>) {
      const dagene = uke(mandag(A()))
      const [man, tir, ons, , fre] = dagene
      await endre({ art: 'sett', medarbeider: A(), status: S_ID.vacation, fra: man, til: fre })
      const [serie] = (await serier(A())).filter((s) => s.deler[0]!.fra === man)
      await endre({ art: 'kanter', periode: { medarbeider: A(), status: S_ID.vacation, fra: man, til: fre, serie: serie!.id }, fra: man, til: ons })
      await sett(A(), tir, S_ID.vacation, ekstra, 'vanligB')
      const { versjoner } = await historikk(A(), ons)
      expect(kort(versjoner)).toEqual([`ferie ${man}–${ons}`, `ferie ${man}–${ons}`, `ferie ${man}–${fre}`, 'ingen'])
      return { dagene, serie: serie! }
    }

    it('samler en nyere merknad til valget, og «Behold» lar dagen stå med merknaden i den gjenopprettede perioden', async () => {
      const { dagene, serie } = await forkortetMedEndretTirsdag({ merknad: 'Fra kl. 12' })
      const [man, tir, ons, tor, fre] = dagene
      const uten = await forslag(A(), ons, 2, 'periode')
      expect(uten.f.nyere).toEqual([tir])
      expect(uten.plan!.gjenoppretting!.nyere).toEqual([tir])
      expect(uten.plan!.trengerValg).toEqual(['andre'])
      expect(kanLagres(uten.plan!)).toBe(false)

      const { plan } = await gjenopprett(A(), ons, 2, 'periode', { andre: 'behold' })
      expect(plan.gjenoppretting).toMatchObject({ faar: [tor, fre], mister: [], endres: [], nyere: [tir] })
      expect(await dager(A(), man, fre)).toEqual([`${man} ferie`, `${tir} ferie [Fra kl. 12]`, `${ons} ferie`, `${tor} ferie`, `${fre} ferie`])
      // Én periode i den samme serien, også dagen som ble beholdt: serien har den med merknaden.
      const etter = await serierI(A(), man, fre)
      expect(etter.map((s) => s.id)).toEqual([serie.id])
      expect(etter[0]!.deler.map((d) => [d.fra, d.til, d.merknad ?? null])).toEqual([[man, man, null], [tir, tir, 'Fra kl. 12'], [ons, fre, null]])
      expect(unntakAv(etter[0]!)).toEqual([])
      expect((await celler(man, fre)).filter((o) => o.medarbeider === A()).every((o) => o.serie === serie.id)).toBe(true)
      const { versjoner } = await historikk(A(), tir)
      expect(kort(versjoner)[0]).toBe(`ferie ${man}–${fre}`)
    })

    it('gir dagen klokkeslettet og merknaden fra versjonen med «Erstatt»', async () => {
      const { dagene } = await forkortetMedEndretTirsdag({ tid: { start: 720, end: 900 } })
      const [man, tir, ons, tor, fre] = dagene
      expect((await forslag(A(), ons, 2, 'periode')).f.nyere).toEqual([tir])
      const { plan } = await gjenopprett(A(), ons, 2, 'periode', { andre: 'erstatt' })
      expect(plan.gjenoppretting).toMatchObject({ faar: [tor, fre], endres: [tir], nyere: [tir] })
      expect((await celler(man, fre)).filter((o) => o.medarbeider === A()).map((o) => [o.dato, o.status, o.tid ?? null])).toEqual(dagene.map((d) => [d, S_ID.vacation, null]))
    })

    it.each(['erstatt', 'behold'] as const)('verner dagen også etter at gjenopprettingen med «%s» er angret', async (andre) => {
      const { dagene } = await forkortetMedEndretTirsdag({ merknad: 'Fra kl. 12' })
      const [man, tir, ons, , fre] = dagene
      const forkortet = [`${man} ferie`, `${tir} ferie [Fra kl. 12]`, `${ons} ferie`]
      const { f, plan, kall } = await forslag(A(), ons, 2, 'periode', { andre })
      t.bruker = 'adminB'
      const deler = gjenopprettingsdeler(plan!.endringer, kall.map((k) => k.endring), plan!.valg)
      const svar = await gjenopprettPerioder(p.S, deler, f.merke)
      expect(await dager(A(), man, fre)).toHaveLength(5)
      await angrestegFor(p.S, plan!.endringer.map((e, i) => ({ e, valg: plan!.valg, kall: deler[i]!.endring, svar: svar[i]! })), iDag, f.merke)()
      expect(await dager(A(), man, fre)).toEqual(forkortet)

      // Den første versjonen (mandag–fredag uten merknader) velges på nytt: merknaden er fortsatt en nyere endring.
      const { versjoner } = await historikk(A(), ons)
      const k = versjoner.map((v) => v.registrering?.dager.length === 5).lastIndexOf(true)
      expect(versjoner[k]!.registrering!.dager.every((d) => !d.merknad)).toBe(true)
      const igjen = await forslag(A(), ons, k, 'periode')
      expect(igjen.f.nyere).toEqual([tir])
      expect(igjen.plan!.trengerValg).toEqual(['andre'])
    })

    it('lar en dag som er fjernet for seg etter forkortingen, stå tom som unntak med «Behold», og fyller den med «Erstatt»', async () => {
      const [man, tir, ons, tor, fre] = uke(mandag(A()))
      await endre({ art: 'sett', medarbeider: A(), status: S_ID.vacation, fra: man, til: fre })
      const serie = (await serieFra(A(), man))!
      const periode = (til: string): Periodereferanse => ({ medarbeider: A(), status: S_ID.vacation, fra: man, til, serie: serie.id })
      await endre({ art: 'kanter', periode: periode(fre), fra: man, til: tor })
      await endre({ art: 'fjern', periode: periode(tor), fra: tir, til: tir })
      const { versjoner } = await historikk(A(), man)
      expect(kort(versjoner)).toEqual([`ferie ${man}–${tor}`, `ferie ${man}–${tor}`, `ferie ${man}–${fre}`, 'ingen'])
      expect(versjoner[0]!.registrering!.unntak).toEqual([tir])

      const uten = await forslag(A(), man, 2, 'periode')
      expect(uten.f.nyere).toEqual([tir])
      expect(uten.plan!.trengerValg).toEqual(['andre'])
      const behold = await gjenopprett(A(), man, 2, 'periode', { andre: 'behold' })
      expect(behold.plan.gjenoppretting).toMatchObject({ faar: [fre], mister: [], nyere: [tir] })
      expect(await dager(A(), man, fre)).toEqual([man, ons, tor, fre].map((d) => `${d} ferie`))
      const etter = await serierI(A(), man, fre)
      expect(etter.map((x) => x.id)).toEqual([serie.id])
      expect(unntakAv(etter[0]!)).toEqual([{ dato: tir, art: 'slettet' }])

      // Nå er tirsdagen det eneste som skiller fra den første versjonen: da er det den som gjenopprettes, uten valg.
      const igjen = await historikk(A(), man)
      const k = igjen.versjoner.findIndex((v) => v.registrering?.dager.length === 5)
      expect(k).toBeGreaterThan(0)
      const alene = await forslag(A(), man, k, 'periode')
      expect([alene.f.nyere, alene.plan!.trengerValg]).toEqual([[], []])
      await gjenopprett(A(), man, k, 'periode')
      expect(await dager(A(), man, fre)).toEqual([man, tir, ons, tor, fre].map((d) => `${d} ferie`))
    })

    it('gjenoppretter merknaden når den er det eneste som er endret: da er det ingenting annet å beholde den i', async () => {
      const [man, tir, ons, , fre] = uke(mandag(A()))
      await endre({ art: 'sett', medarbeider: A(), status: S_ID.vacation, fra: man, til: fre })
      await sett(A(), tir, S_ID.vacation, { merknad: 'Fra kl. 12' }, 'vanligB')
      const { h, versjoner } = await historikk(A(), ons)
      expect(kort(versjoner)).toEqual([`ferie ${man}–${fre}`, `ferie ${man}–${fre}`, 'ingen'])
      expect(aktuelleOmfang(h, versjoner, 1, ons, iDag)).toEqual(['periode'])
      const uten = await forslag(A(), ons, 1, 'periode')
      expect([uten.f.nyere, uten.plan!.trengerValg]).toEqual([[], []])
      const { plan } = await gjenopprett(A(), ons, 1, 'periode')
      expect(plan.gjenoppretting).toMatchObject({ faar: [], mister: [], endres: [tir] })
      expect(await dager(A(), man, fre)).toEqual(uke(man).map((d) => `${d} ferie`))
    })

    it('verner en nyere merknad også i en periode før i dag, som er lagret dag for dag', async () => {
      const [d1, d2, d3] = treDagerFor(5)
      await p.kall('adminB', 'select public.personal_endre_kalender($1, $2)', [p.S, JSON.stringify([d1, d2, d3].map((dato) => ({ medarbeider: F(), dato, revisjon: null, status: S_ID.vacation })))])
      await sett(F(), d3, null)
      await sett(F(), d1, S_ID.vacation, { merknad: 'Halv dag' })
      const { versjoner } = await historikk(F(), d2)
      expect(kort(versjoner)).toEqual([`ferie ${d1}–${d2}`, `ferie ${d1}–${d2}`, `ferie ${d1}–${d3}`, 'ingen'])
      const uten = await forslag(F(), d2, 2, 'periode')
      expect([uten.f.nyere, uten.plan!.trengerValg]).toEqual([[d1], ['andre']])
      await gjenopprett(F(), d2, 2, 'periode', { andre: 'behold' })
      expect(await dager(F(), d1, d3)).toEqual([`${d1} ferie [Halv dag]`, `${d2} ferie`, `${d3} ferie`])
    })
  })

  it('setter en flyttet periode tilbake der den sto, uten at den blir stående begge steder', async () => {
    const [man, tir, , tor, fre] = uke(mandag(A()))
    await endre({ art: 'sett', medarbeider: A(), status: S_ID.vacation, fra: man, til: tir })
    const [serie] = (await serier(A())).filter((s) => s.deler[0]!.fra === man)
    await endre({ art: 'flytt', periode: { medarbeider: A(), status: S_ID.vacation, fra: man, til: tir, serie: serie!.id }, nyFra: tor })
    expect(await dager(A(), man, fre)).toEqual([`${tor} ferie`, `${fre} ferie`])

    const { versjoner } = await historikk(A(), tor)
    expect(kort(versjoner)).toEqual([`ferie ${tor}–${fre}`, `ferie ${man}–${tir}`, 'ingen'])
    expect(versjoner[0]!.flyttet).toBe(true)
    expect(gjenopprettingsomfang(versjoner, 1, tor, iDag)).toEqual(['periode'])
    const { f } = await gjenopprett(A(), tor, 1, 'periode')
    expect(f.fjernes).toEqual([tor, fre])
    expect(await dager(A(), man, fre)).toEqual([`${man} ferie`, `${tir} ferie`])
  })
})

describe('unntak, annen status og fortid (#957 §6)', () => {
  it('gjenoppretter en fjernet periode med unntaket den hadde, og knytter dagen til perioden når den gjenopprettes for seg', async () => {
    const [man, tir, ons, tor, fre] = uke(mandag(D()))
    await endre({ art: 'sett', medarbeider: D(), status: S_ID.vacation, fra: man, til: fre })
    const periode = async (): Promise<Periodereferanse> => ({ medarbeider: D(), status: S_ID.vacation, fra: man, til: fre, serie: (await serieFra(D(), man))!.id })
    await endre({ art: 'fjern', periode: await periode(), fra: ons, til: ons })
    expect(await dager(D(), man, fre)).toEqual([man, tir, tor, fre].map((d) => `${d} ferie`))
    await endre({ art: 'fjern', periode: await periode() })
    expect(await dager(D(), man, fre)).toEqual([])

    const { versjoner } = await historikk(D(), man)
    expect(kort(versjoner)).toEqual(['ingen', `ferie ${man}–${fre}`, `ferie ${man}–${fre}`, 'ingen'])
    expect(versjoner[1]!.registrering!.unntak).toEqual([ons])
    expect(versjoner[1]!.registrering!.dager.map((d) => d.dato)).toEqual([man, tir, tor, fre])
    expect(versjoner[2]!.registrering!.unntak).toEqual([])

    // Perioden kommer tilbake som én periode, med onsdagen som unntak (ikke to perioder ved siden av hverandre).
    const { plan } = await gjenopprett(D(), man, 1, 'periode')
    expect(plan.gjenoppretting).toMatchObject({ faar: [man, tir, tor, fre], mister: [] })
    expect(await dager(D(), man, fre)).toEqual([man, tir, tor, fre].map((d) => `${d} ferie`))
    const etter = await serierI(D(), man, fre)
    expect(etter.map((s) => s.deler.map((d) => [d.fra, d.til]))).toEqual([[[man, fre]]])
    expect(unntakAv(etter[0]!)).toEqual([{ dato: ons, art: 'slettet' }])
    const igjen = await historikk(D(), man)
    expect(igjen.versjoner[0]!.registrering).toMatchObject({ fra: man, til: fre, unntak: [ons], serie: etter[0]!.id })

    // Onsdagen for seg: «bare denne dagen» gir den statusen tilbake i den samme perioden.
    const dag = await historikk(D(), ons)
    const k = dag.versjoner.findIndex((v) => v.registrering?.dager.some((d) => d.dato === ons))
    expect(k).toBeGreaterThan(0)
    expect(gjenopprettingsomfang(dag.versjoner, k, ons, iDag)).toEqual(['dag', 'periode'])
    await gjenopprett(D(), ons, k, 'dag')
    expect(await dager(D(), man, fre)).toEqual([man, tir, ons, tor, fre].map((d) => `${d} ferie`))
    const tilSlutt = await serierI(D(), man, fre)
    expect(tilSlutt.map((s) => s.id)).toEqual([etter[0]!.id])
    expect(unntakAv(tilSlutt[0]!)).toEqual([])
    expect((await celler(man, fre)).filter((o) => o.medarbeider === D()).every((o) => o.serie === etter[0]!.id)).toBe(true)
  })

  it('gir en periode som fikk en annen status, den gamle statusen tilbake uten at begge står', async () => {
    const [man, tir, ons, tor, fre] = uke(mandag(D()))
    await endre({ art: 'sett', medarbeider: D(), status: S_ID.vacation, fra: man, til: fre })
    const serie = (await serieFra(D(), man))!
    await endre({ art: 'kanter', periode: { medarbeider: D(), status: S_ID.vacation, fra: man, til: fre, serie: serie.id }, fra: man, til: fre, status: S_ID.timeOff })
    expect(await dager(D(), man, fre)).toEqual([man, tir, ons, tor, fre].map((d) => `${d} avspasering`))

    const { versjoner } = await historikk(D(), ons)
    expect(kort(versjoner)).toEqual([`avspasering ${man}–${fre}`, `ferie ${man}–${fre}`, 'ingen'])
    const { f, plan } = await gjenopprett(D(), ons, 1, 'periode')
    expect(f.erstattes).toEqual([man, tir, ons, tor, fre])
    expect(f.fjernes).toEqual([])
    expect(plan.andre).toEqual([])
    expect(await dager(D(), man, fre)).toEqual([man, tir, ons, tor, fre].map((d) => `${d} ferie`))
    // Én periode igjen: ferien. Avspaseringen har ingen dager.
    expect((await serierI(D(), man, fre)).map((s) => s.deler.map((d) => d.status))).toEqual([[S_ID.vacation]])
  })

  it('gjenoppretter en periode før i dag dag for dag, med merknaden hver dag hadde', async () => {
    const [d1, d2, d3] = treDagerFor(12)
    await p.kall('adminB', 'select public.personal_endre_kalender($1, $2)', [
      p.S,
      JSON.stringify([
        { medarbeider: E(), dato: d1, revisjon: null, status: S_ID.vacation },
        { medarbeider: E(), dato: d2, revisjon: null, status: S_ID.vacation, merknad: 'Halv dag' },
        { medarbeider: E(), dato: d3, revisjon: null, status: S_ID.vacation },
      ]),
    ])
    await sett(E(), d2, S_ID.timeOff)

    // Dagen som fikk en annen status, er et unntak i perioden, som i kalenderen.
    const { versjoner } = await historikk(E(), d1)
    expect(kort(versjoner)).toEqual([`ferie ${d1}–${d3}`, `ferie ${d1}–${d3}`, 'ingen'])
    expect(versjoner.map((v) => v.registrering?.dager.map((d) => d.dato))).toEqual([[d1, d3], [d1, d2, d3], undefined])
    expect(versjoner[0]!.registrering!.unntak).toEqual([d2])
    const uten = await forslag(E(), d1, 1, 'periode')
    expect(uten.plan!.andre.map((x) => [x.dato, x.status])).toEqual([[d2, S_ID.timeOff]])
    expect(uten.plan!.trengerValg).toEqual(['andre'])
    await gjenopprett(E(), d1, 1, 'periode', { andre: 'erstatt' })
    expect(await dager(E(), d1, d3)).toEqual([`${d1} ferie`, `${d2} ferie [Halv dag]`, `${d3} ferie`])
  })
})

describe('gjentakende statuser (#957 §7)', () => {
  const ukentlig = (ukedager: number[], til: string): Gjentakelse => ({ frekvens: 'uke', intervall: 1, ukedager, slutt: { type: 'dato', dato: til } })
  const del = (fra: string, regel: Gjentakelse, innhold: Partial<Seriedel> = {}): Seriedel => ({ fra, anker: fra, status: S_ID.homeOffice, regel, ...innhold })
  /** Tirsdagene og torsdagene i ukene fra mandagen. */
  const tirTor = (man: string, uker: number) => Array.from({ length: uker }, (_, i) => [addDays(man, 7 * i + 1), addDays(man, 7 * i + 3)]).flat()

  it('knytter en forekomst som ble fjernet, til gjentakelsen igjen', async () => {
    const man = mandag(F(), 4)
    const slutt = addDays(man, 27)
    t.bruker = 'adminB'
    const serie = (await lagreStatusserie(p.S, F(), [del(man, ukentlig([2, 4], slutt), { merknad: 'Fast dag' })]))!
    const alle = tirTor(man, 4)
    expect(await dager(F(), man, slutt)).toEqual(alle.map((d) => `${d} hjemmekontor [Fast dag]`))
    const borte = alle[2]!
    await sett(F(), borte, null)
    expect(unntakAv((await serieFra(F(), man))!)).toEqual([{ dato: borte, art: 'slettet' }])

    const { versjoner } = await historikk(F(), borte)
    expect(kort(versjoner)).toEqual(['ingen', `hjemmekontor ${borte}–${borte} (gjentas)`, 'ingen'])
    expect(versjoner[1]!.handling).toMatchObject({ art: 'manuell' })
    expect(gjenopprettingsomfang(versjoner, 1, borte, iDag)).toEqual(['forekomst', 'fremtidige', 'gjentakelse'])

    const { f } = await gjenopprett(F(), borte, 1, 'forekomst')
    expect(f.merke).toMatchObject({ omfang: 'forekomst', fra: borte, til: borte })
    expect(await dager(F(), man, slutt)).toEqual(alle.map((d) => `${d} hjemmekontor [Fast dag]`))
    const etter = (await serieFra(F(), man))!
    expect(etter.id).toBe(serie.id)
    expect(unntakAv(etter)).toEqual([])
    expect((await celle(F(), borte))?.serie).toBe(serie.id)
  })

  it('setter «denne og fremtidige» tilbake fra datoen, og lar det som gjaldt før den, stå', async () => {
    const man = mandag(F(), 4)
    const slutt = addDays(man, 27)
    t.bruker = 'adminB'
    const serie = (await lagreStatusserie(p.S, F(), [del(man, ukentlig([2, 4], slutt))]))!
    const alle = tirTor(man, 4)
    // Gjentakelsen stoppes fra den tredje uka.
    const stopp = addDays(man, 14)
    await endreStatusserie(p.S, serie, endreFra(serie.deler, stopp, null))
    expect(await dager(F(), man, slutt)).toEqual(alle.slice(0, 4).map((d) => `${d} hjemmekontor`))

    const dato = alle[4]!
    const { versjoner } = await historikk(F(), dato)
    expect(kort(versjoner)).toEqual(['ingen', `hjemmekontor ${dato}–${dato} (gjentas)`, 'ingen'])
    const { f, plan } = await gjenopprett(F(), dato, 1, 'fremtidige')
    expect(f.merke).toMatchObject({ omfang: 'fremtidige', fra: dato })
    expect(plan.gjenoppretting!.faar).toEqual(alle.slice(4))
    expect(await dager(F(), man, slutt)).toEqual(alle.map((d) => `${d} hjemmekontor`))
    const etter = await serierI(F(), man, slutt)
    expect(etter.map((s) => s.id)).toEqual([serie.id])
    expect((await celler(man, slutt)).filter((o) => o.medarbeider === F()).every((o) => o.serie === serie.id)).toBe(true)
  })

  it('setter hele gjentakelsen tilbake fra i dag når regelen er endret, med unntakene den hadde', async () => {
    const man = mandag(F(), 4)
    const slutt = addDays(man, 27)
    t.bruker = 'adminB'
    let serie = (await lagreStatusserie(p.S, F(), [del(man, ukentlig([2, 4], slutt))]))!
    const alle = tirTor(man, 4)
    // Én forekomst er fjernet for seg, og står som unntak i gjentakelsen.
    await sett(F(), alle[1]!, null)
    serie = (await serieFra(F(), man))!
    // Så legges gjentakelsen om til onsdager.
    await endreStatusserie(p.S, serie, [del(man, ukentlig([3], slutt))])
    const onsdager = Array.from({ length: 4 }, (_, i) => addDays(man, 7 * i + 2))
    expect(await dager(F(), man, slutt)).toEqual(onsdager.map((d) => `${d} hjemmekontor`))

    // Historikken for en forekomst viser også endringene av gjentakelsen den hører til: først uten unntak, så med.
    const dato = alle[4]!
    const { versjoner } = await historikk(F(), dato)
    expect(kort(versjoner)).toEqual(['ingen', `hjemmekontor ${dato}–${dato} (gjentas)`, `hjemmekontor ${dato}–${dato} (gjentas)`, 'ingen'])
    expect(versjoner.map((v) => v.registrering?.gjentakelse?.unntak)).toEqual([undefined, [{ dato: alle[1], art: 'slettet' }], [], undefined])
    expect(gjenopprettingsomfang(versjoner, 1, dato, iDag)).toEqual(['forekomst', 'fremtidige', 'gjentakelse'])
    const { plan } = await gjenopprett(F(), dato, 1, 'gjentakelse')
    const igjen = alle.filter((d) => d !== alle[1])
    expect(plan.gjenoppretting).toMatchObject({ faar: igjen, mister: onsdager })
    expect(await dager(F(), man, slutt)).toEqual(igjen.map((d) => `${d} hjemmekontor`))
    const etter = (await serieFra(F(), man))!
    expect(etter.id).toBe(serie.id)
    expect(unntakAv(etter)).toEqual([{ dato: alle[1], art: 'slettet' }])

    // Og slik den var helt først: forekomsten som ble fjernet for seg, er med igjen.
    const siden = await historikk(F(), dato)
    const forst = siden.versjoner.length - 2
    expect(siden.versjoner[forst]!.registrering!.gjentakelse!.unntak).toEqual([])
    await gjenopprett(F(), dato, forst, 'gjentakelse')
    expect(await dager(F(), man, slutt)).toEqual(alle.map((d) => `${d} hjemmekontor`))
    expect(unntakAv((await serieFra(F(), man))!)).toEqual([])
  })
})

describe('vakter og sikker gjenoppretting (#957 §10)', () => {
  it('tar ikke en vakt tilbake fra en annen uten uttrykkelig bekreftelse, heller ikke på serveren', async () => {
    const [man] = uke(mandag(B()))
    // C får vakten i Bs uke: ingen annen prøve gir C de dagene.
    ukerFor(C()).fordeler.holdAv(eachDay(man, addDays(man, 13)))
    const vakter = async (d: string) => (await celler(d, d)).filter((o) => o.status === S_ID.duty1).map((o) => [o.medarbeider, o.status])
    await sett(B(), man, S_ID.duty1)
    // Vakten går til C: én handling.
    await endre({ art: 'sett', medarbeider: C(), status: S_ID.duty1, fra: man, til: man }, { overtakelse: 'bekreft' })
    expect((await vakter(man))).toEqual([[C(), S_ID.duty1]])

    const { versjoner } = await historikk(B(), man)
    expect(kort(versjoner)).toEqual(['ingen', `vakt1 ${man}–${man}`, 'ingen'])
    expect(versjoner[0]!.handling!.motpart).toEqual({ retning: 'til', medarbeidere: [C()] })
    // Overtakelsen står alltid for seg i historikken.
    expect(hendelser(versjoner).map((h) => h.ledd.length)).toEqual([1, 1])

    const uten = await forslag(B(), man, 1, 'dag')
    expect(uten.plan!.overtakelser.map((o) => [o.dato, o.fra])).toEqual([[man, C()]])
    expect(uten.plan!.trengerValg).toEqual(['overtakelse'])
    expect(kanLagres(uten.plan!)).toBe(false)
    const antall = await antallGjenopprettinger()
    const med = await forslag(B(), man, 1, 'dag', { overtakelse: 'bekreft' })
    const utenBekreftelse = med.kall.map((k) => ({ ...k, valg: { ...k.valg, overtakelse: 'behold' } }))
    expect(await p.feilkode('adminB', 'select public.personal_gjenopprett($1, $2, $3)', [p.S, JSON.stringify(utenBekreftelse), JSON.stringify(med.f.merke)])).toBe('42501')
    expect((await vakter(man))).toEqual([[C(), S_ID.duty1]])
    expect(await antallGjenopprettinger()).toBe(antall)

    await gjenopprett(B(), man, 1, 'dag', { overtakelse: 'bekreft' })
    expect((await vakter(man))).toEqual([[B(), S_ID.duty1]])
    expect(await antallGjenopprettinger()).toBe(antall + 1)
  })

  it('avviser en gjenoppretting uten en tilstand i historikken, for en annen medarbeider, eller mot en kalender som er endret', async () => {
    const [man, tir] = uke(mandag(G()))
    await sett(G(), man, S_ID.homeOffice)
    await sett(G(), man, S_ID.research)
    const { f, kall } = await forslag(G(), man, 1, 'dag')
    const antall = await antallGjenopprettinger()
    const prov = (endringer: unknown, merke: unknown) => p.feilkode('adminB', 'select public.personal_gjenopprett($1, $2, $3)', [p.S, JSON.stringify(endringer), JSON.stringify(merke)])
    // Tidspunktet finnes ikke i historikken for medarbeideren.
    expect(await prov(kall, { ...f.merke, tilstand_kl: '2001-01-01T00:00:00Z' })).toBe('22023')
    // Henvisningen gjelder en annen medarbeider enn endringen.
    expect(await prov(kall, { ...f.merke, medarbeider: H() })).toBe('22023')
    expect(await prov(kall, { ...f.merke, omfang: 'alt' })).toBe('22023')
    // Kalenderen er endret etter forhåndsvisningen: ingenting lagres, og ingen gjenoppretting føres.
    await sett(G(), man, S_ID.teaching)
    expect(await prov(kall, f.merke)).toBe('PT409')
    expect(await dager(G(), man, tir)).toEqual([`${man} undervisning`])
    expect(await antallGjenopprettinger()).toBe(antall)
  })

  it('avviser det samme kallet to ganger uten endringer imellom, og en endring av en arbeidsdag utenfor tidsrommet (A2H-06, #1114)', async () => {
    const [man, tir] = uke(mandag(G()))
    await sett(G(), man, S_ID.homeOffice)
    await sett(G(), man, S_ID.research)
    const { f, kall } = await forslag(G(), man, 1, 'dag')
    const prov = (endringer: unknown, merke: unknown) => p.feilkode('adminB', 'select public.personal_gjenopprett($1, $2, $3)', [p.S, JSON.stringify(endringer), JSON.stringify(merke)])
    // Merket sier mandag, endringen gjelder tirsdag.
    const tirsdag = kall.map((k) => ({ ...k, endring: { ...k.endring, celler: k.endring.celler.map((c) => ({ ...c, dato: tir })) } }))
    expect(await prov(tirsdag, f.merke)).toBe('22023')
    const antall = await antallGjenopprettinger()
    expect(await prov(kall, f.merke)).toBeNull()
    expect(await antallGjenopprettinger()).toBe(antall + 1)
    expect(await prov(kall, f.merke)).toBe('PT409')
    expect(await antallGjenopprettinger()).toBe(antall + 1)

    // En periode som er fjernet, kommer tilbake som en ny serie: kallet har ingen revisjon som stopper det andre gang.
    const [, , , , fre] = uke(mandag(G()))
    await endre({ art: 'sett', medarbeider: G(), status: S_ID.vacation, fra: tir, til: fre })
    await endre({ art: 'fjern', periode: { medarbeider: G(), status: S_ID.vacation, fra: tir, til: fre, serie: (await serieFra(G(), tir))!.id } })
    const ny = await forslag(G(), tir, 1, 'periode')
    expect(ny.kall.flatMap((k) => [...k.endring.celler, ...k.endring.serier.map((x) => x.art)])).toEqual(['ny'])
    expect(await prov(ny.kall, ny.f.merke)).toBeNull()
    expect(await prov(ny.kall, ny.f.merke)).toBe('PT409')
    expect(await antallGjenopprettinger()).toBe(antall + 2)
    expect((await serierI(G(), tir, fre)).length).toBe(1)
  })

  it('setter en flyttet periode før i dag tilbake: merket dekker dagene den flyttes fra (A2H-06, #1114)', async () => {
    const [a, , c] = treDagerFor(12)
    await endre({ art: 'sett', medarbeider: G(), status: S_ID.vacation, fra: a, til: a })
    await endre({ art: 'flytt', periode: { medarbeider: G(), status: S_ID.vacation, fra: a, til: a, serie: (await serieFra(G(), a))?.id }, nyFra: c })
    expect(await dager(G(), a, c)).toEqual([`${c} ferie`])
    const { f } = await gjenopprett(G(), c, 1, 'periode')
    expect(f.fjernes).toEqual([c])
    expect([f.merke.fra, f.merke.til]).toEqual([a, c])
    expect(await dager(G(), a, c)).toEqual([`${a} ferie`])
  })

  it('angres og gjøres om som ett steg, og gjør om fører gjenopprettingen igjen', async () => {
    const [man, tir, ons, tor, fre] = uke(mandag(G()))
    await endre({ art: 'sett', medarbeider: G(), status: S_ID.vacation, fra: man, til: fre })
    const periode = async (): Promise<Periodereferanse> => ({ medarbeider: G(), status: S_ID.vacation, fra: man, til: fre, serie: (await serieFra(G(), man))!.id })
    await endre({ art: 'fjern', periode: await periode(), fra: ons, til: ons })
    await endre({ art: 'fjern', periode: await periode() })
    const { f, plan, kall } = await forslag(G(), man, 1, 'periode')
    expect(kanLagres(plan!)).toBe(true)
    t.bruker = 'adminB'
    const deler = gjenopprettingsdeler(plan!.endringer, kall.map((k) => k.endring), plan!.valg)
    expect(deler.map((d) => d.tomme)).toEqual([[ons]])
    const antall = await antallGjenopprettinger()
    const svar = await gjenopprettPerioder(p.S, deler, f.merke)
    const med = [man, tir, tor, fre].map((d) => `${d} ferie`)
    expect(await dager(G(), man, fre)).toEqual(med)

    const angre = angrestegFor(p.S, plan!.endringer.map((e, i) => ({ e, valg: plan!.valg, kall: deler[i]!.endring, svar: svar[i]! })), iDag, f.merke)
    const angret = await angre()
    expect(await dager(G(), man, fre)).toEqual([])
    expect(await antallGjenopprettinger()).toBe(antall + 1)
    const gjort = await angret.motsteg()
    expect(await dager(G(), man, fre)).toEqual(med)
    expect(unntakAv((await serierI(G(), man, fre))[0]!)).toEqual([{ dato: ons, art: 'slettet' }])
    expect(await antallGjenopprettinger()).toBe(antall + 2)
    await gjort.motsteg()
    expect(await dager(G(), man, fre)).toEqual([])
  })
})

describe('tilgang og skjerming (#957 §9)', () => {
  it('gir bare lokale administratorer og vaktplanansvarlige historikken og gjenopprettingen', async () => {
    const man = addDays(iDag, 21)
    const sok = JSON.stringify({ kl_fra: new Date(Date.now() - 7 * 86_400_000).toISOString(), kl_til: new Date(Date.now() + 86_400_000).toISOString() })
    for (const person of ['vanligB', 'systemarkitekt'] as const) {
      expect(await p.feilkode(person, 'select public.personal_registreringshistorikk($1, $2, $3, $3)', [p.S, B(), man])).toBe('42501')
      expect(await p.feilkode(person, 'select public.personal_endringshistorikk($1, $2)', [p.S, sok])).toBe('42501')
      expect(await p.feilkode(person, 'select public.personal_gjenopprett($1, $2, $3)', [p.S, '[]', '{}'])).toBe('42501')
    }
    for (const person of ['arkitektB', 'adminB'] as const) {
      expect(await p.feilkode(person, 'select public.personal_registreringshistorikk($1, $2, $3, $3)', [p.S, B(), man])).toBeNull()
      expect(await p.feilkode(person, 'select public.personal_endringshistorikk($1, $2)', [p.S, sok])).toBeNull()
    }
  })

  it('gir ingen noe fra et annet fagmiljø, heller ikke en vaktplanansvarlig der', async () => {
    const { id: annet, konto } = await syntetiskFagmiljo(p, { nokkel: 'historikk-annet', navn: 'Historikk annet', administrator: 'Kari', medlemmer: { Kari: 'Kari', Ola: 'Ola' }, planleggere: ['Ola'] })
    const man = addDays(iDag, 21)
    const sok = JSON.stringify({ kl_fra: new Date(Date.now() - 7 * 86_400_000).toISOString(), kl_til: new Date(Date.now() + 86_400_000).toISOString() })
    // De som styrer det andre fagmiljøet, når ikke Sandkasse …
    const stengt = ['42501', 'P0002']
    for (const person of [konto.Kari, konto.Ola]) {
      expect(stengt).toContain(await p.feilkode(person, 'select public.personal_registreringshistorikk($1, $2, $3, $3)', [p.S, B(), man]))
      expect(stengt).toContain(await p.feilkode(person, 'select public.personal_endringshistorikk($1, $2)', [p.S, sok]))
      expect(stengt).toContain(await p.feilkode(person, 'select public.personal_gjenopprett($1, $2, $3)', [p.S, '[]', '{}']))
    }
    // … og de som styrer Sandkasse, når ikke det andre, heller ikke med en medarbeider fra sitt eget.
    for (const person of ['arkitektB', 'adminB'] as const) {
      expect(stengt).toContain(await p.feilkode(person, 'select public.personal_registreringshistorikk($1, $2, $3, $3)', [annet, B(), man]))
      expect(stengt).toContain(await p.feilkode(person, 'select public.personal_endringshistorikk($1, $2)', [annet, sok]))
    }
    // En medarbeider fra et annet fagmiljø finnes ikke i historikken her.
    const egne = await grunnlag(p, konto.Kari, annet)
    const fremmed = egne.medarbeidere[0]!.id
    const svar = await p.feil('adminB', 'select public.personal_registreringshistorikk($1, $2, $3, $3)', [p.S, fremmed, man])
    expect(svar?.code).toBe('22023')
  })

  it('skjermer administrativt vaktfritak: uten myndighet er historikken den samme med og uten fritaket', async () => {
    const [man] = uke(mandag(H()))
    await sett(H(), man, S_ID.away)
    const sok = { kl_fra: new Date(Date.now() - 86_400_000).toISOString(), kl_til: new Date(Date.now() + 86_400_000).toISOString(), medarbeidere: [H()] }
    const som = async (person: Person) => {
      t.bruker = person
      return { registrering: await hentRegistreringshistorikk(p.S, H(), man, man), oversikt: await hentEndringshistorikk(p.S, sok) }
    }
    const forPlanlegger = await som('adminB')
    const c = (await celle(H(), man))!
    await p.kall('arkitektB', 'select public.personal_sett_fritak($1, $2, $3, true, $4, $5)', [p.S, H(), man, c.revisjon, c.fritak_revisjon])

    // Vaktplanansvarlig (uten myndighet over fritaket): nøyaktig det samme svaret som før, og ingen spor av fritaket.
    const etterPlanlegger = await som('adminB')
    expect(etterPlanlegger).toEqual(forPlanlegger)
    expect(JSON.stringify(etterPlanlegger)).not.toContain('fritak')
    expect(oversikt(etterPlanlegger.oversikt)).toHaveLength(1)

    // Lokal administrator ser at fritaket ble gitt, men det er ikke en del av versjonen og gjenopprettes ikke.
    const admin = await som('arkitektB')
    expect(admin.registrering.rader.length).toBe(forPlanlegger.registrering.rader.length + 1)
    expect(admin.registrering.rader.at(-1)!.etter).toMatchObject({ status: S_ID.away, fritak: true })
    const h = await historikk(H(), man, 'arkitektB')
    expect(kort(h.versjoner)).toEqual([`borte ${man}–${man}`, 'ingen'])
    expect(h.versjoner[0]!.registrering!.fritak).toBe(true)

    // Fjernes statusen og gjenopprettes, kommer den tilbake uten fritaket, og forslaget sier det.
    await sett(H(), man, null, {}, 'arkitektB')
    const tilbake = await gjenopprett(H(), man, 1, 'dag', {}, 'arkitektB')
    expect(tilbake.f.utenFritak).toBe(true)
    expect(await celle(H(), man)).toMatchObject({ status: S_ID.away, fritak: false })
    // For vaktplanansvarlig er forslaget det samme, uten merket.
    await sett(H(), man, null, {}, 'arkitektB')
    const planlegger = await forslag(H(), man, 1, 'dag')
    expect(planlegger.f.utenFritak).toBeUndefined()
    expect(JSON.stringify(planlegger.f)).not.toContain('fritak')
    // Tidspunktet da bare fritaket ble endret, finnes ikke i historikken vaktplanansvarlig ser: det kan ikke
    // brukes som henvisning, mens tilstanden fra historikken kan.
    const fritakKl = admin.registrering.rader.at(-1)!.kl
    const medHenvisning = (tilstand_kl: string) =>
      p.feilkode('adminB', 'select public.personal_gjenopprett($1, $2, $3)', [p.S, JSON.stringify(planlegger.kall), JSON.stringify({ ...planlegger.f.merke, tilstand_kl })])
    expect(fritakKl).not.toBe(planlegger.f.merke.tilstand_kl)
    expect(await medHenvisning(fritakKl)).toBe('22023')
    expect(await medHenvisning(planlegger.f.merke.tilstand_kl)).toBeNull()
  })

  it('leser endringsloggen gjennom indeksene (funksjonen som skjermer, legges rett inn i spørringen)', async () => {
    const plan = await p.somServer(async (tx) =>
      (await tx.query<{ 'QUERY PLAN': string }>(`explain select e.id from personal.synlige_endringer('${p.S}'::uuid, false) e where e.medarbeider_id = '${B()}'::uuid and e.dato = current_date`)).rows.map((r) => r['QUERY PLAN']).join('\n'),
    )
    expect(plan).not.toContain('Function Scan')
    expect(plan).toContain('personal.endringer'.split('.')[1])
  })
})

describe('den samlede oversikten (#957 §4)', () => {
  it('gir endringene etter når de ble gjort, med filter på medarbeider og datoene de gjelder', async () => {
    t.bruker = 'adminB'
    const naa = Date.now()
    const sok = { kl_fra: new Date(naa - 7 * 86_400_000).toISOString(), kl_til: new Date(naa + 86_400_000).toISOString() }
    const alt = await hentEndringshistorikk(p.S, sok)
    expect(alt.neste).toBeUndefined()
    const hendelsene = oversikt(alt)
    expect(hendelsene.length).toBeGreaterThan(3)
    expect([...new Set(hendelsene.map((x) => x.medarbeider))]).toEqual(expect.arrayContaining([A(), B(), C()]))
    expect(hendelsene.some((x) => x.hva === 'gjenopprettet')).toBe(true)

    const bare = await hentEndringshistorikk(p.S, { ...sok, medarbeidere: [C()] })
    expect(new Set(bare.rader.map((r) => r.medarbeider))).toEqual(new Set([C()]))
    const man = forkortet
    const uka = await hentEndringshistorikk(p.S, { ...sok, dato_fra: man, dato_til: addDays(man, 4) })
    expect(uka.rader.length).toBeGreaterThan(0)
    expect(uka.rader.every((r) => r.dato >= man && r.dato <= addDays(man, 4))).toBe(true)

    // Sidevis: grensen gir hele handlinger, og `neste` henter resten uten overlapp.
    const forste = await hentEndringshistorikk(p.S, { ...sok, grense: 5 })
    expect(forste.neste).toBeTruthy()
    const resten = await hentEndringshistorikk(p.S, { ...sok, kl_til: forste.neste! })
    expect(new Set([...forste.rader, ...resten.rader].map((r) => r.id)).size).toBe(alt.rader.length)
    expect(forste.rader.length + resten.rader.length).toBe(alt.rader.length)
  })
})

describe('status fra en felles aktivitet (#1154, A-REV-14, §8.7)', () => {
  /** Dagens registreringer for medarbeideren: «status» med «(aktivitet)» når den kommer fra en felles aktivitet. */
  const paaDagen = async (medarbeider: string, dato: string) =>
    (await celler(dato, dato)).filter((o) => o.medarbeider === medarbeider).map((o) => `${o.status}${o.aktivitet ? ' (aktivitet)' : ''}`)
  const loggrader = (medarbeider: string, dato: string) =>
    p.somServer(async (tx) => Number((await tx.query<{ n: number }>('select count(*)::int as n from personal.endringer where medarbeider_id = $1 and dato = $2', [medarbeider, dato])).rows[0]!.n))
  /** En felles aktivitet på dagen som gir medarbeideren statusen. */
  async function fagdag(medarbeider: string, dato: string, status: string = S_ID.away) {
    await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal-aktiviteter', $1, 'på', 'I testen')`, [p.S])
    await p.kall('adminB', 'select public.personal_opprett_aktivitet($1, $2)', [
      p.S,
      JSON.stringify({ kategori: 'mote', tittel: 'Fagdag', beskrivelse: null, start: dato, dager: 1, fra: null, til: null, regel: null, malgruppe: { type: 'personer', personer: [medarbeider], status } }),
    ])
    expect(await paaDagen(medarbeider, dato)).toEqual([`${status} (aktivitet)`])
  }

  it('utelater dagen fra en periode som gjenopprettes, uten å spørre og også med «Erstatt», og sier hvilken dag det gjelder', async () => {
    const [man, tir, ons, tor, fre] = uke(mandag(G()))
    await endre({ art: 'sett', medarbeider: G(), status: S_ID.homeOffice, fra: man, til: fre })
    const serie = (await serieFra(G(), man))!
    await endre({ art: 'fjern', periode: { medarbeider: G(), status: S_ID.homeOffice, fra: man, til: fre, serie: serie.id } })
    await fagdag(G(), ons)
    const { versjoner } = await historikk(G(), tir)
    expect(kort(versjoner)).toEqual(['ingen', `hjemmekontor ${man}–${fre}`, 'ingen'])

    // Bare dagen med aktiviteten skiller: det er ingenting å velge, og planen sier at dagen står.
    for (const valg of [{}, { andre: 'erstatt' as const }, { andre: 'behold' as const }]) {
      const { plan } = await forslag(G(), tir, 1, 'periode', valg)
      expect(plan!.trengerValg, JSON.stringify(valg)).toEqual([])
      expect(plan!.andre, JSON.stringify(valg)).toEqual([])
      expect(plan!.gjenoppretting, JSON.stringify(valg)).toMatchObject({ faar: [man, tir, tor, fre], mister: [], aktivitet: [ons] })
    }
    const foer = await loggrader(G(), ons)

    // Serveren holder regelen også for en plan som er regnet uten den (en eldre klient): den samme perioden som en
    // vanlig periodeendring med «Erstatt» tar ut statusen fra aktiviteten, og sendt som en gjenoppretting avvises den.
    const { f } = await forslag(G(), tir, 1, 'periode')
    const s = await se('adminB', ...vindu(man))
    const utenRegelen = s.plan({ art: 'sett', medarbeider: G(), status: S_ID.homeOffice, fra: man, til: fre }, { andre: 'erstatt' })
    expect(kanLagres(utenRegelen)).toBe(true)
    const antall = await antallGjenopprettinger()
    const feil = await p.feil('adminB', 'select public.personal_gjenopprett($1, $2, $3)', [p.S, JSON.stringify(s.kall(utenRegelen)), JSON.stringify(f.merke)])
    expect(feil).toMatchObject({ code: '22023', message: expect.stringContaining('felles aktivitet') })
    expect(await dager(G(), man, fre)).toEqual([`${ons} borte [Fagdag]`])
    expect(await antallGjenopprettinger()).toBe(antall)

    await gjenopprett(G(), tir, 1, 'periode', { andre: 'erstatt' })
    expect(await dager(G(), man, fre)).toEqual([`${man} hjemmekontor`, `${tir} hjemmekontor`, `${ons} borte [Fagdag]`, `${tor} hjemmekontor`, `${fre} hjemmekontor`])
    expect(await paaDagen(G(), ons)).toEqual([`${S_ID.away} (aktivitet)`])
    // Statusen fra aktiviteten ble ikke tatt ut og lagt inn igjen underveis: dagen har ingen nye rader i loggen.
    expect(await loggrader(G(), ons)).toBe(foer)
  })

  it('spør bare om de andre nyere registreringene; med «Erstatt» erstattes de, og dagen med aktiviteten står', async () => {
    const [man, tir, ons, tor, fre] = uke(mandag(G()))
    await endre({ art: 'sett', medarbeider: G(), status: S_ID.homeOffice, fra: man, til: fre })
    const serie = (await serieFra(G(), man))!
    await endre({ art: 'fjern', periode: { medarbeider: G(), status: S_ID.homeOffice, fra: man, til: fre, serie: serie.id } })
    await fagdag(G(), ons)
    await sett(G(), tor, S_ID.teaching)
    const uten = await forslag(G(), tir, 1, 'periode')
    expect(uten.plan!.trengerValg).toEqual(['andre'])
    expect(uten.plan!.andre.map((x) => [x.dato, x.status])).toEqual([[tor, S_ID.teaching]])
    expect(uten.plan!.gjenoppretting!.aktivitet).toEqual([ons])
    await gjenopprett(G(), tir, 1, 'periode', { andre: 'erstatt' })
    expect(await dager(G(), man, fre)).toEqual([`${man} hjemmekontor`, `${tir} hjemmekontor`, `${ons} borte [Fagdag]`, `${tor} hjemmekontor`, `${fre} hjemmekontor`])
  })

  it('utelater dagen når en forkortet periode forlenges igjen (serien skrives om), og når dagen gjenopprettes for seg', async () => {
    const [man, tir, ons, tor, fre] = uke(mandag(G()))
    await endre({ art: 'sett', medarbeider: G(), status: S_ID.homeOffice, fra: man, til: fre })
    const serie = (await serieFra(G(), man))!
    await endre({ art: 'kanter', periode: { medarbeider: G(), status: S_ID.homeOffice, fra: man, til: fre, serie: serie.id }, fra: man, til: tir })
    await fagdag(G(), ons)
    const { plan } = await forslag(G(), man, 1, 'periode', { andre: 'erstatt' })
    expect(plan!.gjenoppretting).toMatchObject({ faar: [tor, fre], aktivitet: [ons] })
    const foer = await loggrader(G(), ons)
    await gjenopprett(G(), man, 1, 'periode', { andre: 'erstatt' })
    expect(await dager(G(), man, fre)).toEqual([`${man} hjemmekontor`, `${tir} hjemmekontor`, `${ons} borte [Fagdag]`, `${tor} hjemmekontor`, `${fre} hjemmekontor`])
    expect(await loggrader(G(), ons)).toBe(foer)
    expect((await serierI(G(), man, fre)).map((s) => [s.id, unntakAv(s).map((u) => u.dato)])).toEqual([[serie.id, [ons]]])

    // Onsdagen åpnet for seg: den hadde hjemmekontor, og har nå statusen fra aktiviteten. Ingenting kan gjenopprettes,
    // og forhåndsvisningen får vite hvorfor (omfanget står igjen med `fraAktivitet`).
    const h = await historikk(G(), ons)
    const k = h.versjoner.findIndex((v) => v.registrering?.status === S_ID.homeOffice)
    expect(k).toBeGreaterThan(0)
    const dag = gjenoppretting(h.h, h.versjoner, k, 'dag', ons, iDag)
    expect(dag.operasjon).toBeNull()
    expect(dag.fraAktivitet).toBe(true)
    // Perioden rundt står alt som i versjonen på de andre dagene: planen er uendret (ingen serie skrives om bare for
    // å stå som før), og den sier at det er dagen med aktiviteten som skiller.
    expect(aktuelleOmfang(h.h, h.versjoner, k, ons, iDag)).toEqual(['periode'])
    const rundt = await forslag(G(), ons, k, 'periode', { andre: 'erstatt' })
    expect(rundt.plan!.gjenoppretting).toEqual({ faar: [], mister: [], endres: [], nyere: [], aktivitet: [ons] })
    expect(rundt.plan!.sperret).toEqual([])
    expect(planenErUendret(rundt.plan!)).toBe(true)
    expect(kanLagres(rundt.plan!)).toBe(false)
  })

  it('i en vanlig periodeendring lar «Behold som unntak» statusen fra aktiviteten stå (før fylte serien dagen likevel), og «Erstatt» overstyrer den som før', async () => {
    const [man, tir, ons, tor, fre] = uke(mandag(H()))
    await fagdag(H(), ons)
    const s = await se('adminB', ...vindu(man))
    const op: Periodeoperasjon = { art: 'sett', medarbeider: H(), status: S_ID.homeOffice, fra: man, til: fre }
    expect(s.plan(op).trengerValg).toEqual(['andre'])
    expect(s.plan(op).gjenoppretting).toBeUndefined()
    const foer = await loggrader(H(), ons)
    await endre(op, { andre: 'behold' })
    expect(await dager(H(), man, fre)).toEqual([`${man} hjemmekontor`, `${tir} hjemmekontor`, `${ons} borte [Fagdag]`, `${tor} hjemmekontor`, `${fre} hjemmekontor`])
    expect(await paaDagen(H(), ons)).toEqual([`${S_ID.away} (aktivitet)`])
    expect(await loggrader(H(), ons)).toBe(foer)

    const [man2, , ons2, , fre2] = uke(mandag(H()))
    await fagdag(H(), ons2)
    await endre({ art: 'sett', medarbeider: H(), status: S_ID.homeOffice, fra: man2, til: fre2 }, { andre: 'erstatt' })
    expect(await paaDagen(H(), ons2)).toEqual([S_ID.homeOffice])
  })
})

describe('perioder på ubestemt tid (#957 §6)', () => {
  it('gjenoppretter en periode på ubestemt tid som ble avsluttet, og kan fjerne den igjen', async () => {
    // Borte på ubestemt tid i Sandkasse, som i OUS Klinisk farmakologi (sist i fila: oppsettet gjelder fra i dag).
    await nyOppsettversjon(p, (r) => ({ ...r, statuses: (r.statuses as { id: string }[]).map((x) => (x.id === S_ID.away ? { ...x, indefinite: true } : x)) }))
    const man = mandag(D())
    const neste = addDays(man, 7)
    const senere = addDays(man, 70)
    // Testdatabasen oppdaterer ikke statistikken selv (produksjonen gjør det); uten den blir lesingen og endringen av
    // kalenderen trege etter en så stor endring. Derfor etter hver av dem her, så prøven ikke går mot tidsgrensen i CI.
    const oppdaterStatistikken = () => p.somServer((tx) => tx.exec('analyze personal.oppforinger'))
    await endre({ art: 'sett', medarbeider: D(), status: S_ID.away, fra: man })
    await oppdaterStatistikken()
    const serie = (await serieFra(D(), man))!
    expect(serie.deler.at(-1)!.til).toBeUndefined()
    expect((await celle(D(), senere))?.status).toBe(S_ID.away)
    await endre({ art: 'fjern', periode: { medarbeider: D(), status: S_ID.away, fra: man, serie: serie.id }, fra: neste })
    await oppdaterStatistikken()
    expect((await celle(D(), addDays(man, 4)))?.status).toBe(S_ID.away)
    expect(await celle(D(), neste)).toBeUndefined()
    expect(await celle(D(), senere)).toBeUndefined()

    const { versjoner } = await historikk(D(), man)
    expect(versjoner.map((v) => (v.registrering ? [v.registrering.status, v.registrering.fra, !!v.registrering.apen] : null))).toEqual([[S_ID.away, man, false], [S_ID.away, man, true], null])
    expect(versjoner[0]!.registrering!.til < neste).toBe(true)
    expect(gjenopprettingsomfang(versjoner, 1, man, iDag)).toEqual(['dag', 'periode'])

    const { f } = await gjenopprett(D(), man, 1, 'periode')
    await oppdaterStatistikken()
    expect(f.merke).toMatchObject({ omfang: 'periode', fra: man })
    expect(f.merke.til).toBeUndefined()
    expect((await celle(D(), neste))?.status).toBe(S_ID.away)
    expect((await celle(D(), senere))?.status).toBe(S_ID.away)
    const etter = await serierI(D(), man, senere)
    expect(etter.map((s) => s.id)).toEqual([serie.id])
    expect(etter[0]!.deler.at(-1)!.til).toBeUndefined()

    // «Ingen registrering» for hele perioden: den slutter, og ingen dager står igjen.
    const igjen = await historikk(D(), man)
    const tom = igjen.versjoner.length - 1
    expect(igjen.versjoner[tom]!.registrering).toBeNull()
    expect(gjenopprettingsomfang(igjen.versjoner, tom, man, iDag)).toEqual(['dag', 'periode'])
    await gjenopprett(D(), man, tom, 'periode')
    expect(await dager(D(), man, senere)).toEqual([])
  })
})

describe('kontosletting og oppbevaring (#957 §9)', () => {
  it('lar den som har gjenopprettet, slettes som før: gjenopprettingen står uten konto, og raden kan ellers ikke endres', async () => {
    // En egen lokal administrator i Sandkasse, så de andre kontoene står.
    const konto = await opprettBruker(p.db, { brukernavn: 'test.gjenoppretter', fornavn: 'Test', etternavn: 'Gjenoppretter', rolle: 'user' })
    await opprettMedlem(p.db, konto, p.S)
    await p.somServer((tx) => tx.query('insert into public.fagmiljoadministratorer (bruker_id, fagmiljo_id) values ($1, $2)', [konto, p.S]))
    const person = konto as Person
    const [man] = uke(mandag(F()))
    await sett(F(), man, S_ID.homeOffice)
    await sett(F(), man, S_ID.research)
    const foer = await antallGjenopprettinger()
    await gjenopprett(F(), man, 1, 'dag', {}, person)
    const rad = async () => (await p.db.query<{ aktor: string | null; omfang: string; fra: string }>(`select aktor, omfang, fra::text from personal.gjenopprettinger where medarbeider_id = $1 and fra = $2`, [F(), man])).rows
    expect(await rad()).toEqual([{ aktor: konto, omfang: 'dag', fra: man }])

    expect(await feilFra(() => p.somServer((tx) => tx.query('delete from auth.users where id = $1', [konto])))).toBeNull()

    // Bare hvem som gjorde det, er nullet: gjenopprettingen står, og historikken viser den fortsatt som en gjenoppretting.
    expect(await rad()).toEqual([{ aktor: null, omfang: 'dag', fra: man }])
    expect(await antallGjenopprettinger()).toBe(foer + 1)
    const { versjoner } = await historikk(F(), man)
    expect(versjoner[0]!.handling).toMatchObject({ art: 'gjenoppretting', gjenoppretting: { omfang: 'dag', fra: man } })
    expect(versjoner[0]!.handling!.aktor).toBeUndefined()
    expect(await dager(F(), man, man)).toEqual([`${man} hjemmekontor`])
    // Raden kan ikke endres eller fjernes, heller ikke til tomt for en konto som finnes (en ny gjenoppretting av en som står).
    await gjenopprett(F(), man, 1, 'dag')
    for (const sql of ['update personal.gjenopprettinger set aktor = null where aktor is not null', `update personal.gjenopprettinger set omfang = 'periode' where aktor is null`, 'delete from personal.gjenopprettinger']) {
      expect((await feilFra(() => p.somServer((tx) => tx.query(sql))))?.code, sql).toBe('42501')
    }
  })
})
