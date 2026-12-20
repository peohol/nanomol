/**
 * Flere statuser per medarbeider per dag, etappe E (#1028, docs/personal-database.md
 * «Endringshistorikken og gjenopprettingen»): endringsloggen fører registreringens ID,
 * historikken følger hver registrering for seg (`sporFor`), opphavet gjelder én
 * registrering, gjenopprettingen endrer bare registreringen den gjelder, og den samlede
 * oversikten viser hver registrering for seg. Sandkasse med kombinasjonene for OUS
 * Klinisk farmakologi; bare syntetiske medarbeidere.
 */
import { STATUS_IDS as S_ID, withCombinations } from '@delt/personal/catalog'
import { addDays, weekdayIndex } from '@delt/personal/dates'
import { brodager } from '@delt/personal/forlop'
import { gjenoppretting, lesHistorikk, oversikt, sporFor, sporOmNyere, type Gjenopprettingsomfang, type Versjon } from '@delt/personal/historikk'
import { kladdTilstand, type Kladd } from '@delt/personal/kladd'
import { canCombine } from '@delt/personal/kombinasjoner'
import { kanLagres, planenErUendret, planleggPeriode, type Periodegrunnlag, type Periodeoperasjon, type Periodeplan, type Periodevalg } from '@delt/personal/periodeplan'
import { rulesForDate } from '@delt/personal/rules'
import type { Statusserie } from '@delt/personal/statusserier'
import type { CalendarEntry, PlannerState } from '@delt/personal/types'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Celleversjon } from '../../personal/kalender/data'
import { erstatning, lesKladdsvar } from '../../personal/kalender/kladdmodell'
import { lesStatusserie } from '../../personal/gjentakelse/statusserieapi'
import { hentEndringshistorikk, hentRegistreringshistorikk } from '../../personal/historikk/api'
import { gjenopprettPerioder, periodekall } from '../../personal/perioder/periodelagring'
import { dagfordeler } from './arbeidsdager'
import { ALT_PUBLISERT, byggPersonaldatabase, grunnlag, kalender, nyOppsettversjon, PILOT, settPublisertTil, tilstand, type Oppforing, type Personaldatabase } from './database'

const t = vi.hoisted(() => ({ p: null as null | import('./database').Personaldatabase }))

vi.mock('../../auth/klient', () => ({
  klient: () => ({ rpc: async (funksjon: string, argumenter: Record<string, unknown>) => (await import('./database')).rpcSom(t.p!, 'adminB')(funksjon, argumenter) }),
}))

let p: Personaldatabase
let iDag: string
const ider = new Map<string, string>()
const id = (navn: string) => ider.get(navn)!
const dag = dagfordeler(() => iDag)

const ENDRE = 'select public.personal_endre_kalender($1, $2)'
/** Legger til en registrering (registreringsformen uten `oppforing`). */
const legg = (m: string, dato: string, status: string, merknad?: string) =>
  p.kall('adminB', ENDRE, [p.S, JSON.stringify([{ medarbeider: m, dato, oppforing: null, revisjon: null, status, ...(merknad ? { merknad } : {}) }])])
/** Endrer én registrering (registreringsformen). */
const endre = (o: Oppforing, status: string | null, merknad?: string) =>
  p.kall('adminB', ENDRE, [p.S, JSON.stringify([{ medarbeider: o.medarbeider, dato: o.dato, oppforing: o.id, revisjon: o.revisjon, status, ...(merknad ? { merknad } : {}) }])])
const dagen = async (m: string, d: string) => (await kalender(p, 'arkitektB', d, d)).oppforinger.filter((o) => o.medarbeider === m)
const med = async (m: string, d: string, status: string, merknad?: string) =>
  (await dagen(m, d)).find((o) => o.status === status && (merknad === undefined || o.merknad === merknad))!
const kortDag = async (m: string, d: string) =>
  (await dagen(m, d)).map((o) => `${o.status}${o.merknad ? ` [${o.merknad}]` : ''}`).sort()

/** Kalenderen slik vaktplanansvarlig ser den, som i endringshistorikk.db.test.ts. */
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

/** Historikken for registreringen `oppforing` på datoen, slik vinduet leser den. */
async function historikk(m: string, dato: string, oppforing?: string) {
  const data = await hentRegistreringshistorikk(p.S, m, dato, dato)
  const s = await se(addDays(iDag, -25), addDays(iDag, 120))
  const fridag = brodager(s.state.rules, (d) => rulesForDate(s.state, d, iDag))
  const h = lesHistorikk(sporFor(data, { dato, oppforing }, (a, b, d) => canCombine(rulesForDate(s.state, d, iDag), a, b)), { fridag })
  return { data, h, versjoner: h.versjoner(dato) }
}

/** Versjonene kort, nyest først: «status [merknad]» eller «ingen». */
const kort = (versjoner: readonly Versjon[]) =>
  versjoner.map((v) => (v.registrering ? `${v.registrering.status}${v.registrering.dager[0]?.merknad ? ` [${v.registrering.dager[0].merknad}]` : ''}` : 'ingen'))

/**
 * Gjenoppretter versjon `k` av registreringen, slik forhåndsvisningen og lagringen gjør det. Uten `andre` skal
 * forhåndsvisningen ikke spørre om noe; med `andre` skal den spørre om de nyere registreringene (`sporOmNyere`),
 * og svaret er valget.
 */
async function gjenopprett(m: string, dato: string, oppforing: string, k: number, omfang: Gjenopprettingsomfang = 'dag', andre?: 'behold' | 'erstatt') {
  const { h, versjoner } = await historikk(m, dato, oppforing)
  const f = gjenoppretting(h, versjoner, k, omfang, dato, iDag)
  const s = await se(addDays(iDag, -25), addDays(iDag, 120))
  const basis = s.plan(f.operasjon!, f.valg)
  expect(sporOmNyere(f, basis)).toBe(!!andre)
  const plan = andre ? s.plan(f.operasjon!, { ...f.valg, andre }) : basis
  expect(plan.sperret).toEqual([])
  expect(plan.trengerValg).toEqual([])
  expect(kanLagres(plan)).toBe(true)
  await gjenopprettPerioder(p.S, s.kall(plan), f.merke)
  return { f, plan, basis }
}

beforeAll(async () => {
  p = await byggPersonaldatabase()
  t.p = p
  await settPublisertTil(p, ALT_PUBLISERT)
  for (const f of ['personal', 'personal-gjentakelser'])
    await p.kall('systemarkitekt', `select public.sett_funksjonsbryter($1, $2, 'på', 'I testen')`, [f, p.S])
  await p.kall('arkitektB', 'select public.personal_sett_vaktplanansvarlig($1, $2, true)', [p.S, p.id('adminB')])
  await nyOppsettversjon(p, () => withCombinations(structuredClone(PILOT)) as unknown as Record<string, unknown>)
  const g = await grunnlag(p, 'arkitektB')
  iDag = g.i_dag
  for (const m of g.medarbeidere) ider.set(m.navn, m.id)
}, 120_000)

afterAll(async () => {
  await p.db.close()
})

describe('endringsloggen og opphavet per registrering', () => {
  it('fører registreringens ID, og opphavet gjelder registreringen (uten ID: den som vises først)', async () => {
    const M = id('Maja Holte')
    const d = dag(5)
    await legg(M, d, S_ID.homeOffice)
    await legg(M, d, S_ID.meeting, 'Rom 1')
    const hjemme = await med(M, d, S_ID.homeOffice)
    const mote = await med(M, d, S_ID.meeting)
    const logg = await p.somServer(async (tx) =>
      (await tx.query<{ oppforing_id: string; status: string }>(`select oppforing_id, etter ->> 'status' as status from personal.endringer where medarbeider_id = $1 and dato = $2 order by id`, [M, d])).rows,
    )
    expect(logg).toEqual([
      { oppforing_id: hjemme.id, status: S_ID.homeOffice },
      { oppforing_id: mote.id, status: S_ID.meeting },
    ])
    // Møtet endres senere: opphavet til møtet har endringen, Hjemmekontor har den ikke.
    await endre(mote, S_ID.meeting, 'Rom 2')
    const OPPHAV = 'select public.personal_statusopphav($1, $2, $3, $4)'
    const forMote = await p.kall<{ lagt_inn?: unknown; endret?: unknown }>('adminB', OPPHAV, [p.S, M, d, mote.id])
    const forHjemme = await p.kall<{ lagt_inn?: unknown; endret?: unknown }>('adminB', OPPHAV, [p.S, M, d, hjemme.id])
    expect(forMote.lagt_inn).toBeTruthy()
    expect(forMote.endret).toBeTruthy()
    expect(forHjemme.lagt_inn).toBeTruthy()
    expect(forHjemme.endret).toBeUndefined()
    // Den gamle formen (eldre app) svarer for den som vises først: Hjemmekontor går foran Møte.
    expect(await p.kall('adminB', 'select public.personal_statusopphav($1, $2, $3)', [p.S, M, d])).toEqual(forHjemme)
  })
})

describe('historikken og gjenopprettingen per registrering', () => {
  it('følger hver registrering for seg, og gjenoppretter én uten å røre den andre', async () => {
    const M = id('Jonas Vik')
    const d = dag(9)
    await legg(M, d, S_ID.homeOffice)
    await legg(M, d, S_ID.meeting, 'Rom 1')
    await endre(await med(M, d, S_ID.meeting), S_ID.meeting, 'Rom 2')
    const hjemme = await med(M, d, S_ID.homeOffice)
    await endre(hjemme, S_ID.research)
    const mote = await med(M, d, S_ID.meeting)
    const forskning = await med(M, d, S_ID.research)

    expect(kort((await historikk(M, d, mote.id)).versjoner)).toEqual([`${S_ID.meeting} [Rom 2]`, `${S_ID.meeting} [Rom 1]`, 'ingen'])
    expect(kort((await historikk(M, d, forskning.id)).versjoner)).toEqual([S_ID.research, S_ID.homeOffice, 'ingen'])

    // Møtet får merknaden tilbake; Forskning står.
    await gjenopprett(M, d, mote.id, 1)
    expect(await kortDag(M, d)).toEqual([`${S_ID.meeting} [Rom 1]`, S_ID.research].sort())
    expect((await med(M, d, S_ID.meeting)).id).toBe(mote.id)

    // Forskning blir Hjemmekontor igjen; møtet står.
    await gjenopprett(M, d, forskning.id, 1)
    expect(await kortDag(M, d)).toEqual([`${S_ID.meeting} [Rom 1]`, S_ID.homeOffice].sort())
    expect(kort((await historikk(M, d, (await med(M, d, S_ID.homeOffice)).id)).versjoner).slice(0, 3)).toEqual([S_ID.homeOffice, S_ID.research, S_ID.homeOffice])
  })

  it('skiller to møter samme dag, og gjenoppretter merknaden på det ene', async () => {
    const M = id('Alma Berg')
    const d = dag(13)
    await legg(M, d, S_ID.meeting, 'Morgen')
    await legg(M, d, S_ID.meeting, 'Kveld')
    const morgen = await med(M, d, S_ID.meeting, 'Morgen')
    await endre(morgen, S_ID.meeting, 'Formiddag')
    expect(kort((await historikk(M, d, morgen.id)).versjoner)).toEqual([`${S_ID.meeting} [Formiddag]`, `${S_ID.meeting} [Morgen]`, 'ingen'])
    const kveld = await med(M, d, S_ID.meeting, 'Kveld')
    expect(kort((await historikk(M, d, kveld.id)).versjoner)).toEqual([`${S_ID.meeting} [Kveld]`, 'ingen'])
    await gjenopprett(M, d, morgen.id, 1)
    expect(await kortDag(M, d)).toEqual([`${S_ID.meeting} [Kveld]`, `${S_ID.meeting} [Morgen]`])
  })

  it('en Ferie som erstattet to registreringer følger den ene, og gjenopprettingen tar Ferie ut', async () => {
    const M = id('Noor Aasen')
    const d = dag(17)
    await legg(M, d, S_ID.homeOffice)
    await legg(M, d, S_ID.research)
    const s = await se(d, d)
    const plan = s.plan({ art: 'sett', medarbeider: M, status: S_ID.vacation, fra: d, til: d }, { andre: 'erstatt' })
    expect(kanLagres(plan)).toBe(true)
    await (await import('../../personal/perioder/periodelagring')).endreAlle(p.S, s.kall(plan))
    const ferie = await med(M, d, S_ID.vacation)
    const v = (await historikk(M, d, ferie.id)).versjoner
    // Ferie fortsetter Hjemmekontor (den første den erstattet); Forskning er sitt eget spor.
    expect(kort(v)).toEqual([S_ID.vacation, S_ID.homeOffice, 'ingen'])
    await gjenopprett(M, d, ferie.id, 1)
    expect(await kortDag(M, d)).toEqual([S_ID.homeOffice])
  })
})

describe('en dag gjenopprettes når den har fått andre registreringer (#1107)', () => {
  it('spør før en nyere registrering som ikke kan stå sammen med statusen, erstattes; «Behold» lar dagen stå', async () => {
    const M = id('Maja Holte')
    const d = dag(61)
    await legg(M, d, S_ID.training)
    await endre(await med(M, d, S_ID.training), S_ID.homeOffice)
    await legg(M, d, S_ID.research)
    const hjemme = await med(M, d, S_ID.homeOffice)
    const { h, versjoner } = await historikk(M, d, hjemme.id)
    expect(kort(versjoner)).toEqual([S_ID.homeOffice, S_ID.training, 'ingen'])
    const f = gjenoppretting(h, versjoner, 1, 'dag', d, iDag)
    expect([f.naa?.status, f.maal?.status]).toEqual([S_ID.homeOffice, S_ID.training])
    const s = await se(addDays(iDag, -25), addDays(iDag, 120))
    // Forhåndsvisningen: Forskning står som en nyere registrering, og vinduet spør.
    const basis = s.plan(f.operasjon!, f.valg)
    expect(basis.andre.map((a) => [a.dato, a.status])).toEqual([[d, S_ID.research]])
    expect(sporOmNyere(f, basis)).toBe(true)
    // «Behold» (forhåndsvalgt i vinduet): ingenting å gjenopprette.
    expect(planenErUendret(s.plan(f.operasjon!, { ...f.valg, andre: 'behold' }))).toBe(true)
    expect(await kortDag(M, d)).toEqual([S_ID.research, S_ID.homeOffice].sort())

    // «Erstatt» er et aktivt valg: da går Forskning ut, og Opplæring står.
    await gjenopprett(M, d, hjemme.id, 1, 'dag', 'erstatt')
    expect(await kortDag(M, d)).toEqual([S_ID.training])
  })

  it('en slettet Ferie på en dag som siden har fått Hjemmekontor og et møte: møtet nevnes og fjernes bare etter valget', async () => {
    const M = id('Jonas Vik')
    const d = dag(65)
    await legg(M, d, S_ID.vacation)
    const ferie = await med(M, d, S_ID.vacation)
    await endre(ferie, null)
    await legg(M, d, S_ID.homeOffice)
    await legg(M, d, S_ID.meeting, 'Fagmøte')
    const { h, versjoner } = await historikk(M, d, ferie.id)
    const k = kort(versjoner).indexOf(S_ID.vacation)
    expect(k).toBeGreaterThan(0)
    const f = gjenoppretting(h, versjoner, k, 'dag', d, iDag)
    const s = await se(addDays(iDag, -25), addDays(iDag, 120))
    const basis = s.plan(f.operasjon!, f.valg)
    expect(basis.andre.map((a) => a.status)).toContain(S_ID.meeting)
    expect(sporOmNyere(f, basis)).toBe(true)
    expect(planenErUendret(s.plan(f.operasjon!, { ...f.valg, andre: 'behold' }))).toBe(true)
    expect(await kortDag(M, d)).toEqual([S_ID.homeOffice, `${S_ID.meeting} [Fagmøte]`].sort())
    await gjenopprett(M, d, ferie.id, k, 'dag', 'erstatt')
    expect(await kortDag(M, d)).toEqual([S_ID.vacation])
  })

  it('statuser som kan stå sammen med den gjenopprettede, står urørt uten spørsmål; en dag med én registrering er som før', async () => {
    const M = id('Jonas Vik')
    const d = dag(67)
    await legg(M, d, S_ID.homeOffice, 'Formiddag')
    await endre(await med(M, d, S_ID.homeOffice), S_ID.homeOffice, 'Hele dagen')
    await legg(M, d, S_ID.meeting, 'Fagmøte')
    const hjemme = await med(M, d, S_ID.homeOffice)
    const { f, basis } = await gjenopprett(M, d, hjemme.id, 1)
    expect([f.andreSpor, basis.andre]).toEqual([true, []])
    expect(await kortDag(M, d)).toEqual([`${S_ID.homeOffice} [Formiddag]`, `${S_ID.meeting} [Fagmøte]`].sort())

    // Én registrering på dagen, med en annen status nå: den er registreringen selv, og erstattes uten spørsmål.
    const e = dag(69)
    await legg(M, e, S_ID.training)
    await endre(await med(M, e, S_ID.training), S_ID.homeOffice)
    const naa = await med(M, e, S_ID.homeOffice)
    const enkel = await gjenopprett(M, e, naa.id, 1)
    expect(enkel.f.andreSpor).toBeUndefined()
    expect(await kortDag(M, e)).toEqual([S_ID.training])
  })
})

describe('en dag ved siden av en gjentakelse (#1107, simulatoren i #1072)', () => {
  it('en egen dag rett etter en gjentakelse hver tredje dag hører ikke til gjentakelsen: «ingen registrering» fjerner den', async () => {
    const M = id('Emil Østby')
    // Tirsdag, fredag og mandag er forekomstene; tirsdagen etter får den samme statusen for seg.
    const tir = [0, 1, 2, 3, 4, 5, 6].map((i) => addDays(dag(75), i)).find((d) => weekdayIndex(d) === 1)!
    const [fre, man, neste] = [3, 6, 7].map((i) => addDays(tir, i)) as [string, string, string]
    const deler = [{ fra: tir, anker: tir, status: S_ID.homeOffice, regel: { frekvens: 'dag', intervall: 3, slutt: { type: 'antall', antall: 3 } } }]
    await p.kall('adminB', 'select public.personal_lagre_statusserie($1, $2, $3, null, null)', [p.S, M, JSON.stringify(deler)])
    await legg(M, neste, S_ID.homeOffice)
    const egen = await med(M, neste, S_ID.homeOffice)
    expect(egen.serie).toBeUndefined()
    const { h, versjoner } = await historikk(M, neste, egen.id)
    expect(kort(versjoner)).toEqual([S_ID.homeOffice, 'ingen'])
    // Dagen er ikke en forekomst (regelen gir hver tredje dag, tre ganger), og er ikke en del av gjentakelsen.
    expect(h.registrering(neste, versjoner[0]!.i)?.gjentakelse).toBeUndefined()
    await gjenopprett(M, neste, egen.id, 1)
    expect(await kortDag(M, neste)).toEqual([])
    // Forekomstene står, og gjentakelsen har ikke fått et unntak for en dato den aldri ga.
    expect(await Promise.all([tir, fre, man].map((d) => kortDag(M, d)))).toEqual([[S_ID.homeOffice], [S_ID.homeOffice], [S_ID.homeOffice]])
    const serien = async () => (await p.kall<unknown[]>('adminB', 'select public.personal_statusserier($1)', [p.S])).flatMap((x) => lesStatusserie(x) ?? []).find((x) => x.medarbeider === M && x.deler[0]?.fra === tir)!
    expect((await serien()).unntak).toEqual([])

    // En forekomst som gjenopprettes til «ingen registrering», blir et unntak i gjentakelsen, og de andre står.
    const forekomst = await med(M, fre, S_ID.homeOffice)
    const v = (await historikk(M, fre, forekomst.id)).versjoner
    expect(kort(v).at(-1)).toBe('ingen')
    await gjenopprett(M, fre, forekomst.id, v.length - 1, 'forekomst')
    expect(await Promise.all([tir, fre, man].map((d) => kortDag(M, d)))).toEqual([[S_ID.homeOffice], [], [S_ID.homeOffice]])
    expect((await serien()).unntak.map((u) => [u.dato, u.art])).toEqual([[fre, 'slettet']])
  })
})

describe('en dag tas ut av en periode som har unntak (#1107, simulatoren i #1072)', () => {
  it('«ingen registrering» for én dag i perioden rører ikke statusene og vaktene som står på de andre dagene', async () => {
    const M = id('Emil Østby')
    // Mandag til fredag Borte, med Forskning på tirsdagen og Vakt 1 på onsdagen etterpå (unntak i perioden).
    const man = [0, 1, 2, 3, 4, 5, 6].map((i) => addDays(dag(89), i)).find((d) => weekdayIndex(d) === 0)!
    const [tir, ons, tor, fre] = [1, 2, 3, 4].map((i) => addDays(man, i)) as [string, string, string, string]
    const { endreAlle } = await import('../../personal/perioder/periodelagring')
    const sett = async (status: string, fra: string, til: string) => {
      const s = await se(man, fre)
      const plan = s.plan({ art: 'sett', medarbeider: M, status, fra, til }, { andre: 'erstatt', overtakelse: 'bekreft' })
      expect(kanLagres(plan)).toBe(true)
      await endreAlle(p.S, s.kall(plan))
    }
    await sett(S_ID.away, man, fre)
    await sett(S_ID.research, tir, tir)
    await sett(S_ID.duty1, ons, ons)
    const uken = () => Promise.all([man, tir, ons, tor, fre].map((d) => kortDag(M, d)))
    expect(await uken()).toEqual([[S_ID.away], [S_ID.research], [S_ID.duty1], [S_ID.away], [S_ID.away]])

    const borte = await med(M, tor, S_ID.away)
    expect(borte.serie).toBeDefined()
    const { h, versjoner } = await historikk(M, tor, borte.id)
    // Perioden er endret to ganger siden (unntakene); den eldste versjonen er dagen uten registrering.
    const k = versjoner.length - 1
    expect(kort(versjoner).at(-1)).toBe('ingen')
    const f = gjenoppretting(h, versjoner, k, 'dag', tor, iDag)
    // Forslaget erstatter ingenting: de andre dagene står, uten spørsmål.
    expect(f.valg).toEqual({ andre: 'behold' })
    const { plan } = await gjenopprett(M, tor, borte.id, k)
    expect(plan.endringer.flatMap((e) => e.celler).filter((c) => c.date !== tor)).toEqual([])
    expect(await uken()).toEqual([[S_ID.away], [S_ID.research], [S_ID.duty1], [], [S_ID.away]])
  })
})

describe('kontrollfunnene på #1033', () => {
  it('gjenoppretter den tomme versjonen av det ene av to møter fra i dag uten å røre det andre', async () => {
    const M = id('Alma Berg')
    // Begge veier, så rekkefølgen registreringene står i, ikke avgjør.
    for (const [n, bort, igjen] of [[25, 'Kveld', 'Morgen'], [26, 'Morgen', 'Kveld']] as const) {
      const d = dag(n)
      await legg(M, d, S_ID.meeting, 'Morgen')
      await legg(M, d, S_ID.meeting, 'Kveld')
      const o = await med(M, d, S_ID.meeting, bort)
      const v = (await historikk(M, d, o.id)).versjoner
      expect(kort(v)).toEqual([`${S_ID.meeting} [${bort}]`, 'ingen'])
      await gjenopprett(M, d, o.id, 1)
      expect(await kortDag(M, d)).toEqual([`${S_ID.meeting} [${igjen}]`])
    }
  })

  it('knytter forekomsten til sin egen gjentakelse når to gjentakende møter har samme dag', async () => {
    const M = id('Jonas Vik')
    const d = dag(29)
    const LAGRE = 'select public.personal_lagre_statusserie($1, $2, $3, null, null)'
    const ukentlig = (merknad: string) =>
      JSON.stringify([{ fra: d, anker: d, status: S_ID.meeting, merknad, regel: { frekvens: 'uke', intervall: 1, ukedager: [((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7) + 1], slutt: { type: 'antall', antall: 2 } } }])
    await p.kall('adminB', LAGRE, [p.S, M, ukentlig('Morgen')])
    await p.kall('adminB', LAGRE, [p.S, M, ukentlig('Kveld')])
    const morgen = await med(M, d, S_ID.meeting, 'Morgen')
    const kveld = await med(M, d, S_ID.meeting, 'Kveld')
    expect(morgen.serie && kveld.serie && morgen.serie !== kveld.serie).toBe(true)
    for (const o of [morgen, kveld]) {
      const r = (await historikk(M, d, o.id)).versjoner[0]!.registrering!
      expect([r.dager[0]?.merknad, r.serie ?? r.gjentakelse?.serie]).toEqual([o.merknad, o.serie])
    }
  })

  it('gjenoppretter en endret forekomst i en gjentakelse inn i serien uten et ekstra møte, med én og to møteserier', async () => {
    const LAGRE = 'select public.personal_lagre_statusserie($1, $2, $3, null, null)'
    const ukentlig = (d: string, merknad: string) =>
      JSON.stringify([{ fra: d, anker: d, status: S_ID.meeting, merknad, regel: { frekvens: 'uke', intervall: 1, ukedager: [((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7) + 1], slutt: { type: 'antall', antall: 2 } } }])
    // Hver sin medarbeider, så forekomstene uka etter ikke treffer en annen prøves dag.
    const tilfeller = [
      ['Sanna Myhre', 37, false, 'forekomst'],
      ['Maja Holte', 41, true, 'forekomst'],
      ['Noor Aasen', 45, false, 'fremtidige'],
      ['Alma Berg', 49, true, 'gjentakelse'],
    ] as const
    for (const [navn, n, morgen, omfang] of tilfeller) {
      const M = id(navn)
      const d = dag(n)
      if (morgen) await p.kall('adminB', LAGRE, [p.S, M, ukentlig(d, 'Morgen')])
      await p.kall('adminB', LAGRE, [p.S, M, ukentlig(d, 'Kveld')])
      await endre(await med(M, d, S_ID.meeting, 'Kveld'), S_ID.meeting, 'Kveld flyttet')
      const o = await med(M, d, S_ID.meeting, 'Kveld flyttet')
      const v = (await historikk(M, d, o.id)).versjoner
      expect(kort(v).slice(0, 2)).toEqual([`${S_ID.meeting} [Kveld flyttet]`, `${S_ID.meeting} [Kveld]`])
      await gjenopprett(M, d, o.id, 1, omfang)
      expect(await kortDag(M, d)).toEqual([`${S_ID.meeting} [Kveld]`, ...(morgen ? [`${S_ID.meeting} [Morgen]`] : [])])
      expect((await med(M, d, S_ID.meeting, 'Kveld')).serie).toBeTruthy()
    }
  })


  it('åpner en slettet status fra oversikten, og den kan gjenopprettes ved siden av de andre', async () => {
    const M = id('Noor Aasen')
    const d = dag(33)
    await legg(M, d, S_ID.homeOffice)
    await legg(M, d, S_ID.meeting, 'Rom 1')
    const mote = await med(M, d, S_ID.meeting)
    await endre(mote, null)
    const naa = new Date()
    const data = await hentEndringshistorikk(p.S, { kl_fra: new Date(naa.getTime() - 3_600_000).toISOString(), kl_til: new Date(naa.getTime() + 60_000).toISOString(), medarbeidere: [M] })
    // Slettingen for seg, som når den kom lenger enn to minutter etter at statusene ble lagt inn.
    const sist = data.rader.filter((r) => r.medarbeider === M).reduce((x, r) => (r.kl > x ? r.kl : x), '')
    const slettet = oversikt({ ...data, rader: data.rader.filter((r) => r.kl === sist) }).find((x) => x.hva === 'slettet')!
    // Hendelsen bærer registreringen, og historikken for den har møtet.
    expect(slettet.dager[0]!.oppforing).toBe(mote.id)
    const v = (await historikk(M, d, slettet.dager[0]!.oppforing)).versjoner
    expect(kort(v)).toEqual(['ingen', `${S_ID.meeting} [Rom 1]`, 'ingen'])
    await gjenopprett(M, d, mote.id, 1)
    expect(await kortDag(M, d)).toEqual([`${S_ID.meeting} [Rom 1]`, S_ID.homeOffice].sort())
  })
})

describe('den samlede oversikten', () => {
  it('viser hver registrering for seg når en handling ga dagen flere', async () => {
    const M = id('Sanna Myhre')
    const d = dag(21)
    await p.kall('adminB', ENDRE, [
      p.S,
      JSON.stringify([
        { medarbeider: M, dato: d, oppforing: null, revisjon: null, status: S_ID.homeOffice },
        { medarbeider: M, dato: d, oppforing: null, revisjon: null, status: S_ID.meeting },
      ]),
    ])
    const naa = new Date()
    const data = await hentEndringshistorikk(p.S, { kl_fra: new Date(naa.getTime() - 3_600_000).toISOString(), kl_til: new Date(naa.getTime() + 60_000).toISOString(), medarbeidere: [M] })
    const h = oversikt(data).find((x) => x.medarbeider === M)!
    expect(h.hva).toBe('opprettet')
    expect(h.dager.map((x) => x.etter?.status).sort()).toEqual([S_ID.homeOffice, S_ID.meeting].sort())
  })
})

// Sist i filen: beskrivelsen gir fagmiljøet et nytt oppsett som gjelder resten av kjøringen.
describe('en dag tas ut av en periode over helgen (#1107, simulatoren i #1072)', () => {
  beforeAll(async () => {
    await nyOppsettversjon(p, (r) => ({ ...r, periodsBridgeDaysOff: true }))
  })

  it('en dag i en periode som er satt sammen av en lagret periode og en egen dag etter helgen: bare dagen fjernes', async () => {
    const M = id('Emil Østby')
    const man = [0, 1, 2, 3, 4, 5, 6].map((i) => addDays(dag(103), i)).find((d) => weekdayIndex(d) === 0)!
    const [ons, lor, son, nesteMan] = [2, 5, 6, 7].map((i) => addDays(man, i)) as [string, string, string, string]
    // Én handling legger inn uken og mandagen etter: uken blir en lagret periode, og mandagen står for seg (én
    // arbeidsdag etter helgen binder ikke, #951). Historikken viser det som én periode, for handlingen var én.
    const celler = [0, 1, 2, 3, 4, 7].map((i) => ({ medarbeider: M, dato: addDays(man, i), oppforing: null, revisjon: null, status: S_ID.wishOff }))
    await p.kall('adminB', ENDRE, [p.S, JSON.stringify(celler)])
    const rader = async () => (await kalender(p, 'arkitektB', man, nesteMan)).oppforinger.filter((o) => o.medarbeider === M).map((o) => [o.dato, o.id, o.serie ?? null])
    const for_ = await rader()
    expect(for_.map(([d, , serie]) => [d, !!serie])).toEqual([...[0, 1, 2, 3, 4].map((i) => [addDays(man, i), true]), [nesteMan, false]])

    const onsdagen = await med(M, ons, S_ID.wishOff)
    const { h, versjoner } = await historikk(M, ons, onsdagen.id)
    const k = versjoner.length - 1
    expect(kort(versjoner).at(-1)).toBe('ingen')
    const f = gjenoppretting(h, versjoner, k, 'dag', ons, iDag)
    expect([f.naa?.til, f.naa?.serie]).toEqual([nesteMan, undefined])
    await gjenopprett(M, ons, onsdagen.id, k)
    // Bare onsdagen er borte: helgen er ikke skrevet, og mandagen etter er den samme registreringen som før.
    expect(await rader()).toEqual(for_.filter(([d]) => d !== ons))
    expect([await kortDag(M, lor), await kortDag(M, son)]).toEqual([[], []])
  })
})
