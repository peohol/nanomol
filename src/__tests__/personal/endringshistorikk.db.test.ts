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
import { addDays, holidaysForYear, weekdayIndex } from '@delt/personal/dates'
import { brodager } from '@delt/personal/forlop'
import { gjenoppretting, gjenopprettingsomfang, hendelser, lesHistorikk, oversikt, type Gjenopprettingsforslag, type Gjenopprettingsomfang, type Versjon } from '@delt/personal/historikk'
import { kladdTilstand, type Kladd } from '@delt/personal/kladd'
import { kanLagres, planleggPeriode, type Periodegrunnlag, type Periodeoperasjon, type Periodeplan, type Periodevalg } from '@delt/personal/periodeplan'
import { entryAt, rulesForDate } from '@delt/personal/rules'
import type { Statusserie } from '@delt/personal/statusserier'
import type { CalendarEntry, PlannerState } from '@delt/personal/types'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Celleversjon } from '../../personal/kalender/data'
import { lesKladdsvar } from '../../personal/kalender/kladdmodell'
import { endreStatusserie, lagreStatusserie, lesStatusserie } from '../../personal/gjentakelse/statusserieapi'
import { gjenopprettPerioder, hentEndringshistorikk, hentRegistreringshistorikk } from '../../personal/historikk/api'
import { endreAlle, periodekall } from '../../personal/perioder/periodelagring'
import type { Person } from '../hjelp/persongalleri'
import { ALT_PUBLISERT, byggPersonaldatabase, grunnlag, kalender, settPublisertTil, tilstand, type Oppforing, type Personaldatabase } from './database'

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

/** En mandag minst `n` dager frem der uka og de to neste er uten helligdager. */
function mandag(n: number): string {
  let d = addDays(iDag, n)
  for (;;) {
    while (weekdayIndex(d) !== 0) d = addDays(d, 1)
    if (!Array.from({ length: 21 }, (_, i) => addDays(d, i)).some((x) => holidaysForYear(Number(x.slice(0, 4))).has(x))) return d
    d = addDays(d, 7)
  }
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
/** Medarbeiderens dager i tidsrommet som «dato status [merknad]», til fasiten. */
const dager = async (medarbeider: string, fra: string, til: string) =>
  (await celler(fra, til))
    .filter((o) => o.medarbeider === medarbeider)
    .sort((a, b) => a.dato.localeCompare(b.dato))
    .map((o) => `${o.dato} ${o.status}${o.merknad ? ` [${o.merknad}]` : ''}`)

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
        endring: periodekall(e, { versjon, erstatter: (c) => c.erstatterRevisjon ?? (entryAt(state, c.personId, c.date) ? versjon(entryAt(state, c.personId, c.date)!)!.revisjon : null) }),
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
  const s = await se(person, addDays(iDag, -25), addDays(iDag, 370))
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
  const s = await se(person, addDays(iDag, -25), addDays(iDag, 370))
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
    const [man, tir] = uke(mandag(21))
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
    const [, , ons] = uke(mandag(21))
    await sett(B(), ons, S_ID.homeOffice, { merknad: 'Hjemme' })
    await sett(B(), ons, null)
    const { versjoner } = await historikk(B(), ons)
    expect(kort(versjoner)).toEqual(['ingen', `hjemmekontor ${ons}–${ons}`, 'ingen'])
    await gjenopprett(B(), ons, 1, 'dag')
    expect(await dager(B(), ons, ons)).toEqual([`${ons} hjemmekontor [Hjemme]`])
  })

  it('gjenoppretter en dag før i dag for den som kan endre bakover', async () => {
    let dag = addDays(iDag, -9)
    while (weekdayIndex(dag) >= 5 || holidaysForYear(Number(dag.slice(0, 4))).has(dag)) dag = addDays(dag, -1)
    await sett(C(), dag, S_ID.homeOffice)
    await sett(C(), dag, S_ID.timeOff)
    await gjenopprett(C(), dag, 1, 'dag')
    expect(await dager(C(), dag, dag)).toEqual([`${dag} hjemmekontor`])
  })
})

describe('perioder (#957 §6)', () => {
  it('gjenoppretter en forkortet periode som én sammenhengende periode i den samme serien', async () => {
    const [man, tir, ons, tor, fre] = uke(mandag(35))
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
    const [man, tir, ons, tor, fre] = uke(mandag(49))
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
    const [man, tir, ons, tor, fre] = uke(mandag(63))
    await endre({ art: 'sett', medarbeider: A(), status: S_ID.vacation, fra: man, til: fre })
    const [serie] = (await serier(A())).filter((s) => s.deler[0]!.fra === man)
    await endre({ art: 'fjern', periode: { medarbeider: A(), status: S_ID.vacation, fra: man, til: fre, serie: serie!.id } })
    await sett(A(), ons, S_ID.teaching)
    await sett(A(), tor, S_ID.homeOffice)
    await sett(A(), tor, null)
    await gjenopprett(A(), man, 1, 'periode', { andre: 'erstatt' })
    expect(await dager(A(), man, fre)).toEqual([man, tir, ons, tor, fre].map((d) => `${d} ferie`))
  })

  it('setter en flyttet periode tilbake der den sto, uten at den blir stående begge steder', async () => {
    const [man, tir, , tor, fre] = uke(mandag(77))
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

describe('tilgang og skjerming (#957 §9)', () => {
  it('gir bare lokale administratorer og vaktplanansvarlige historikken og gjenopprettingen', async () => {
    const man = mandag(21)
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
    expect(new Set(hendelsene.map((x) => x.medarbeider))).toEqual(new Set([A(), B(), C()]))
    expect(hendelsene.some((x) => x.hva === 'gjenopprettet')).toBe(true)

    const bare = await hentEndringshistorikk(p.S, { ...sok, medarbeidere: [C()] })
    expect(new Set(bare.rader.map((r) => r.medarbeider))).toEqual(new Set([C()]))
    const man = mandag(35)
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
