/**
 * En periodestatus som én status (#900, del C av #897) lagret på serveren:
 * en annen status for hele perioden (`kanter` med `status`, `bytter` og
 * `fase` i `public.personal_endre_perioder`) i alle fire lagene (celler og
 * serier før og etter), med merknadene og unntakene bevart, og flere
 * periodeendringer som ett steg (`public.personal_endre_perioder_flere`,
 * flervalget). Hvert steg angres og gjøres om.
 *
 * I Sandkasse (S, `personal` og `personal-gjentakelser` på i testen) er adminB
 * vaktplanansvarlig. Bare syntetiske kontoer og medarbeidere.
 */
import { STATUS_IDS as S_ID } from '@delt/personal/catalog'
import { addDays, holidaysForYear, weekdayIndex } from '@delt/personal/dates'
import { kladdTilstand, type Kladd } from '@delt/personal/kladd'
import { kanLagres, planleggPeriode, type Periodegrunnlag, type Periodeoperasjon, type Periodeplan, type Periodevalg } from '@delt/personal/periodeplan'
import { entryAt } from '@delt/personal/rules'
import type { Gjentakelse } from '@delt/personal/gjentakelse'
import type { Statusserie } from '@delt/personal/statusserier'
import type { CalendarEntry, PlannerState } from '@delt/personal/types'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Celleversjon } from '../../personal/kalender/data'
import { lesKladdsvar } from '../../personal/kalender/kladdmodell'
import { endreStatusserie, lagreStatusserie, lesStatusserie } from '../../personal/gjentakelse/statusserieapi'
import { angrestegFor, endreAlle, periodekall } from '../../personal/perioder/periodelagring'
import { fjerneoperasjoner, type Utvalgsdel } from '../../personal/perioder/utvalg'
import { ukefordeler } from './arbeidsdager'
import { ALT_PUBLISERT, byggPersonaldatabase, grunnlag, kalender, settPublisertTil, tilstand, type Oppforing, type Personaldatabase } from './database'

const t = vi.hoisted(() => ({ p: null as null | import('./database').Personaldatabase, bruker: 'adminB' as string }))

vi.mock('../../auth/klient', () => ({
  klient: () => ({ rpc: async (funksjon: string, argumenter: Record<string, unknown>) => (await import('./database')).rpcSom(t.p!, t.bruker)(funksjon, argumenter) }),
}))

let p: Personaldatabase
let iDag: string
const ider = new Map<string, string>()
const id = (navn: string) => ider.get(navn)!
const A = () => id('Alma Berg')
const B = () => id('Maja Holte')
const J = () => id('Jonas Vik')

/**
 * En mandag minst `n` dager frem der de `uker` neste ukene (standard to) er uten helligdager. Ulike forskyvninger
 * får aldri uker som overlapper (`ukefordeler`), så prøvene ikke møter hverandres registreringer.
 */
const ukene = ukefordeler(() => iDag)
const mandag = ukene.mandag
const uke = (man: string) => Array.from({ length: 5 }, (_, i) => addDays(man, i)) as [string, string, string, string, string]

const endre = (endringer: object[]) => p.kall('adminB', 'select public.personal_endre_kalender($1, $2)', [p.S, JSON.stringify(endringer)])
const celler = async (fra: string, til: string, m: string) => (await kalender(p, 'arkitektB', fra, til)).oppforinger.filter((o) => o.medarbeider === m)
const rad = (o: Oppforing) => [o.dato, o.status, o.merknad ?? null]
const serier = async (m: string) => (await p.kall<unknown[]>('arkitektB', 'select public.personal_statusserier($1)', [p.S])).flatMap((s) => lesStatusserie(s) ?? []).filter((s) => s.medarbeider === m)

/** Kalenderen slik vaktplanansvarlig ser den, med revisjonene, kladden og seriene. */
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
  const kilde = { versjon, erstatter: (c: { erstatterRevisjon?: number | null; personId: string; date: string }) => c.erstatterRevisjon ?? (entryAt(state, c.personId, c.date) ? versjon(entryAt(state, c.personId, c.date)!)!.revisjon : null) }
  return {
    state,
    serier: alle,
    kilde,
    plan: (op: Periodeoperasjon, valg?: Periodevalg) => planleggPeriode(g2, op, valg),
    /** Lagrer som klienten gjør det (én endring eller flere samlet), og gir steget som angrer. */
    lagre: async (plan: Periodeplan) => {
      const kall = plan.endringer.map((e) => periodekall(e, kilde))
      const svar = await endreAlle(p.S, kall.map((k) => ({ endring: k, valg: plan.valg })))
      return angrestegFor(p.S, plan.endringer.map((e, i) => ({ e, valg: plan.valg, kall: kall[i]!, svar: svar[i]! })), iDag)
    },
  }
}

/** Serieperioden medarbeideren har som starter `fra`. */
const serieFra = async (m: string, fra: string) => (await serier(m)).find((s) => s.deler[0]?.fra === fra && s.deler.length)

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
}, 120_000)

afterAll(async () => {
  await p.db.close()
})

describe('en annen status for hele perioden', () => {
  it('serie til serie: Ferie blir Forskning, merknaden per dag og unntaket står, og steget angres og gjøres om', async () => {
    const [man, tir, ons, tor, fre] = uke(mandag(21))
    const ny = (await se(man, fre)).plan({ art: 'sett', medarbeider: A(), status: S_ID.vacation, fra: man, til: fre })
    expect(kanLagres(ny)).toBe(true)
    await (await se(man, fre)).lagre(ny)
    const s = (await serieFra(A(), man))!
    // Onsdag får en egen merknad, torsdag en annen status (et unntak i serien).
    const rader = await celler(man, fre, A())
    const r = (d: string) => rader.find((o) => o.dato === d)!
    await endre([
      { medarbeider: A(), dato: ons, revisjon: r(ons).revisjon, status: S_ID.vacation, merknad: 'Hytta' },
      { medarbeider: A(), dato: tor, revisjon: r(tor).revisjon, status: S_ID.homeOffice },
    ])
    const for_ = (await celler(man, fre, A())).map(rad)
    expect(for_).toEqual([
      [man, S_ID.vacation, null],
      [tir, S_ID.vacation, null],
      [ons, S_ID.vacation, 'Hytta'],
      [tor, S_ID.homeOffice, null],
      [fre, S_ID.vacation, null],
    ])
    const v = await se(man, fre)
    const serie = v.serier.find((x) => x.medarbeider === A() && x.deler.some((d) => d.fra <= man && (!d.til || d.til >= man)))!
    expect(serie.id).toBe(s.id)
    const plan = v.plan({ art: 'kanter', periode: { medarbeider: A(), status: S_ID.vacation, fra: man, til: fre, serie: serie.id }, fra: man, til: fre, status: S_ID.research })
    expect(plan.sperret).toEqual([])
    expect(plan.trengerValg).toEqual([])
    expect(plan.andre).toEqual([])
    expect(plan.endring.bytter).toEqual({ status: S_ID.vacation, fra: man, til: fre })
    expect(plan.endring.serier.map((x) => [x.art, x.art === 'endre' ? !!x.forst : false])).toEqual([
      ['endre', true],
      ['ny', false],
    ])
    const angre = await v.lagre(plan)
    const etter = (await celler(man, fre, A())).map(rad)
    expect(etter).toEqual(for_.map(([d, st, m]) => [d, st === S_ID.vacation ? S_ID.research : st, m]))

    const igjen = await angre()
    expect((await celler(man, fre, A())).map(rad)).toEqual(for_)
    await igjen.motsteg()
    expect((await celler(man, fre, A())).map(rad)).toEqual(etter)
  })

  it('celler til celler: Vakt 1 blir Vakt 2 dag for dag, uten valget «Erstatt», som serveren ellers krever', async () => {
    const [man, tir, ons] = uke(mandag(28))
    await endre([man, tir, ons].map((d) => ({ medarbeider: J(), dato: d, revisjon: null, status: S_ID.duty1, ...(d === tir ? { merknad: 'Bytte' } : {}) })))
    const for_ = (await celler(man, ons, J())).map(rad)
    const v = await se(man, ons)
    const plan = v.plan({ art: 'kanter', periode: { medarbeider: J(), status: S_ID.duty1, fra: man, til: ons }, fra: man, til: ons, status: S_ID.duty2 })
    expect(plan.sperret).toEqual([])
    expect(plan.trengerValg).toEqual([])
    expect(plan.endring.serier).toEqual([])
    // Uten bytte er den gamle statusen en annen status som bare erstattes med «Erstatt».
    const { bytter: _b, ...uten } = plan.endring
    const kode = await p.feil('adminB', 'select public.personal_endre_perioder($1, $2, $3)', [
      p.S,
      JSON.stringify(periodekall(uten, v.kilde)),
      null,
    ])
    expect(kode?.code).toBe('22023')
    // Et bytte gjelder bare den gamle statusen i tidsrommet det oppgir.
    const utenfor = await p.feil('adminB', 'select public.personal_endre_perioder($1, $2, $3)', [
      p.S,
      JSON.stringify(periodekall({ ...plan.endring, bytter: { status: S_ID.duty1, fra: tir, til: ons } }, v.kilde)),
      null,
    ])
    expect(utenfor?.code).toBe('22023')
    const angre = await v.lagre(plan)
    const etter = (await celler(man, ons, J())).map(rad)
    expect(etter).toEqual(for_.map(([d, , m]) => [d, S_ID.duty2, m]))
    const igjen = await angre()
    expect((await celler(man, ons, J())).map(rad)).toEqual(for_)
    await igjen.motsteg()
    expect((await celler(man, ons, J())).map(rad)).toEqual(etter)
  })

  it('celler til serie: Vakt 1 blir Ferie som én serie, og angre gir vaktene tilbake', async () => {
    const [man, tir, ons] = uke(mandag(35))
    await endre([man, tir, ons].map((d) => ({ medarbeider: J(), dato: d, revisjon: null, status: S_ID.duty1 })))
    const for_ = (await celler(man, ons, J())).map(rad)
    const v = await se(man, ons)
    const plan = v.plan({ art: 'kanter', periode: { medarbeider: J(), status: S_ID.duty1, fra: man, til: ons }, fra: man, til: ons, status: S_ID.vacation })
    expect(plan.sperret).toEqual([])
    expect(plan.endring.serier.map((x) => x.art)).toEqual(['ny'])
    // Vaktene blir udekket.
    expect(plan.udekket.length).toBeGreaterThan(0)
    const angre = await v.lagre(plan)
    expect((await celler(man, ons, J())).map((o) => [o.dato, o.status, !!o.serie])).toEqual([man, tir, ons].map((d) => [d, S_ID.vacation, true]))
    const igjen = await angre()
    expect((await celler(man, ons, J())).map(rad)).toEqual(for_)
    await igjen.motsteg()
    expect((await celler(man, ons, J())).map((o) => o.status)).toEqual([S_ID.vacation, S_ID.vacation, S_ID.vacation])
  })

  it('serie til celler: Ferie blir Vakt 1 dag for dag etter at serien er frigitt, og angre gir serien tilbake', async () => {
    const [man, tir, ons] = uke(mandag(42))
    await (await se(man, ons)).lagre((await se(man, ons)).plan({ art: 'sett', medarbeider: J(), status: S_ID.vacation, fra: man, til: ons }))
    const s = (await serieFra(J(), man))!
    const for_ = (await celler(man, ons, J())).map(rad)
    const v = await se(man, ons)
    const plan = v.plan({ art: 'kanter', periode: { medarbeider: J(), status: S_ID.vacation, fra: man, til: ons, serie: s.id }, fra: man, til: ons, status: S_ID.duty1 })
    expect(plan.sperret).toEqual([])
    expect(plan.endring.serier.map((x) => [x.art, x.art === 'endre' && x.forst])).toEqual([['endre', true]])
    expect(plan.endring.celler.every((c) => !c.for && c.etter?.statusId === S_ID.duty1)).toBe(true)
    const angre = await v.lagre(plan)
    expect((await celler(man, ons, J())).map((o) => [o.dato, o.status, !!o.serie])).toEqual([man, tir, ons].map((d) => [d, S_ID.duty1, false]))
    const igjen = await angre()
    expect((await celler(man, ons, J())).map(rad)).toEqual(for_)
    await igjen.motsteg()
    expect((await celler(man, ons, J())).map((o) => o.status)).toEqual([S_ID.duty1, S_ID.duty1, S_ID.duty1])
  })
})

describe('en periode som gjentas, med flere deler (#905, kontrollen)', () => {
  it('bare statusen byttet fra den første blokken: alle blokkene får den nye statusen, merknaden i den senere delen står, og angre gir alt tilbake', async () => {
    const man = mandag(91, 5)
    const slutt = addDays(man, 32)
    const blokker = [0, 14, 28].map((n) => addDays(man, n))
    const dager = blokker.flatMap((b) => uke(b))
    const ny = (await se(man, slutt)).plan({ art: 'sett', medarbeider: J(), status: S_ID.vacation, fra: man, til: addDays(man, 4), gjentas: { uker: 2, til: slutt } })
    expect(ny.sperret).toEqual([])
    await (await se(man, slutt)).lagre(ny)
    // «Denne og alle fremtidige» fra den tredje blokken: en ny del med merknaden.
    const s = (await serieFra(J(), man))!
    const [d1] = s.deler
    t.bruker = 'adminB'
    await endreStatusserie(p.S, s, [{ ...d1!, til: addDays(blokker[2]!, -1) }, { ...d1!, fra: blokker[2]!, merknad: 'Hytta' }])
    const for_ = (await celler(man, slutt, J())).map(rad)
    expect(for_).toEqual(dager.map((d) => [d, S_ID.vacation, d >= blokker[2]! ? 'Hytta' : null]))

    const v = await se(man, slutt)
    const serie = v.serier.find((x) => x.medarbeider === J() && x.deler[0]?.fra === man)!
    expect(serie.deler).toHaveLength(2)
    const plan = v.plan({
      art: 'kanter',
      periode: { medarbeider: J(), status: S_ID.vacation, fra: man, til: addDays(man, 4), serie: serie.id, blokk: man },
      fra: man,
      til: addDays(man, 4),
      gjentas: { uker: 2, til: addDays(blokker[2]!, -1) },
      status: S_ID.research,
    })
    expect(plan.sperret).toEqual([])
    const angre = await v.lagre(plan)
    expect((await celler(man, slutt, J())).map(rad)).toEqual(for_.map(([d, , m]) => [d, S_ID.research, m]))
    await angre()
    expect((await celler(man, slutt, J())).map(rad)).toEqual(for_)
  })
  it('statusen byttet og gjentakelsen forlenget inn i den senere delen: delen frigis med resten uten «Erstatt», og angre gir alt tilbake', async () => {
    // Etter den forrige prøvens uker (mandag(91, 5) hopper over vårens helligdager).
    const man = mandag(196, 5)
    const slutt = addDays(man, 32)
    const blokker = [0, 14, 28].map((n) => addDays(man, n))
    const ny = (await se(man, slutt)).plan({ art: 'sett', medarbeider: J(), status: S_ID.vacation, fra: man, til: addDays(man, 4), gjentas: { uker: 2, til: slutt } })
    await (await se(man, slutt)).lagre(ny)
    const s = (await serieFra(J(), man))!
    const [d1] = s.deler
    t.bruker = 'adminB'
    await endreStatusserie(p.S, s, [{ ...d1!, til: addDays(blokker[2]!, -1) }, { ...d1!, fra: blokker[2]!, merknad: 'Hytta' }])
    const for_ = (await celler(man, slutt, J())).map(rad)

    const v = await se(man, slutt)
    const serie = v.serier.find((x) => x.medarbeider === J() && x.deler[0]?.fra === man)!
    expect(serie.deler).toHaveLength(2)
    // Den nye gjentakelsen slutter midt i den senere delen (etter den tredje blokkens tirsdag).
    const nySlutt = addDays(blokker[2]!, 1)
    const plan = v.plan({
      art: 'kanter',
      periode: { medarbeider: J(), status: S_ID.vacation, fra: man, til: addDays(man, 4), serie: serie.id, blokk: man },
      fra: man,
      til: addDays(man, 4),
      gjentas: { uker: 2, til: nySlutt },
      status: S_ID.research,
    })
    expect(plan.sperret).toEqual([])
    expect(plan.andre).toEqual([])
    expect(plan.trengerValg).toEqual([])
    const angre = await v.lagre(plan)
    // Forskning ut den nye gjentakelsen, Ferie med merknaden resten av den senere delen.
    expect((await celler(man, slutt, J())).map(rad)).toEqual(for_.map(([d, st, m]) => [d, d! <= nySlutt ? S_ID.research : st, m]))
    await angre()
    expect((await celler(man, slutt, J())).map(rad)).toEqual(for_)
  })
})

describe('flere periodeendringer som ett steg (flervalget)', () => {
  /** Tre forekomster fra `n` dager frem på hverdager uten helligdager: `steg` dager imellom, eller (0) samme dato hver måned. */
  function forekomster(n: number, steg: number): [string, string, string] {
    const pluss = (d: string, i: number) => {
      if (steg) return addDays(d, i * steg)
      const m = Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7)) - 1 + i
      return `${Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, '0')}${d.slice(7)}`
    }
    for (let d = addDays(iDag, n); ; d = addDays(d, 1)) {
      const dager = [0, 1, 2].map((i) => pluss(d, i))
      if (Number(d.slice(8)) > 28 || !dager.every((x) => weekdayIndex(x) < 5 && !holidaysForYear(Number(x.slice(0, 4))).has(x))) continue
      // Ikke i ukene en annen prøve har fått (medarbeideren er den samme), og ingen får disse dagene etterpå.
      if (!ukene.ledige(dager)) continue
      ukene.holdAv(dager)
      return dager as [string, string, string]
    }
  }
  const enDag: { hva: string; n: number; regel: (start: string) => Gjentakelse; steg: number }[] = [
    { hva: 'samme ukedag hver uke (en periode som gjentas)', n: 63, regel: (start) => ({ frekvens: 'uke', intervall: 1, ukedager: [weekdayIndex(start) + 1], slutt: { type: 'aldri' } }), steg: 7 },
    { hva: 'den samme datoen hver måned (en vanlig gjentakelse)', n: 230, regel: () => ({ frekvens: 'maned', intervall: 1, manedsvalg: 'dato', slutt: { type: 'aldri' } }), steg: 0 },
  ]
  it.each(enDag)('en enkeltdag fra $hva som fjernes, blir et unntak i serien, og angre gir den tilbake som en del av gjentakelsen', async ({ n, regel, steg }) => {
    const dager = forekomster(n, steg)
    const forste = dager[0]
    t.bruker = 'adminB'
    await lagreStatusserie(p.S, J(), [{ fra: forste, anker: forste, regel: regel(forste), status: S_ID.vacation, til: dager[2]! }])
    const s = (await serieFra(J(), forste))!
    const for_ = (await celler(forste, dager[2]!, J())).filter((o) => o.serie === s.id)
    expect(for_.map((o) => o.dato)).toEqual(dager)
    const v = await se(forste, dager[2]!)
    const midt = v.state.entries.find((e) => e.personId === J() && e.date === dager[1])!
    const del: Utvalgsdel = { nokkel: `dag|${J()}|${dager[1]}`, medarbeider: J(), status: S_ID.vacation, valgte: [dager[1]!], entry: midt, hel: true }
    const { operasjoner } = fjerneoperasjoner([del], () => 'valgte', iDag)
    const plan = v.plan({ art: 'flere', operasjoner })
    expect(plan.sperret).toEqual([])
    // Serien får et unntak og står ellers; ingen celler endres utenom serien.
    expect(plan.endring.celler).toEqual([])
    const angre = await v.lagre(plan)
    expect((await celler(forste, dager[2]!, J())).map((o) => o.dato)).toEqual([dager[0], dager[2]])
    expect((await serieFra(J(), forste))!.unntak.map((u) => [u.dato, u.art])).toEqual([[dager[1], 'slettet']])
    await angre()
    const etter = await celler(forste, dager[2]!, J())
    expect(etter.map((o) => [o.dato, o.serie])).toEqual(dager.map((d) => [d, s.id]))
    expect((await serieFra(J(), forste))!.unntak).toEqual([])
  })

  it('fjerner en serieperiode og en vakt hos to medarbeidere i én transaksjon, og angres og gjøres om i ett steg', async () => {
    const [man, , ons, tor] = uke(mandag(49))
    await (await se(man, ons)).lagre((await se(man, ons)).plan({ art: 'sett', medarbeider: A(), status: S_ID.vacation, fra: man, til: ons }))
    await endre([{ medarbeider: B(), dato: tor, revisjon: null, status: S_ID.homeOffice }])
    const s = (await serieFra(A(), man))!
    const forA = (await celler(man, tor, A())).map(rad)
    const forB = (await celler(man, tor, B())).map(rad)
    const v = await se(man, tor)
    const plan = v.plan({
      art: 'flere',
      operasjoner: [
        { art: 'fjern', periode: { medarbeider: A(), status: S_ID.vacation, fra: man, til: ons, serie: s.id } },
        { art: 'fjern', periode: { medarbeider: B(), status: S_ID.homeOffice, fra: tor, til: tor } },
      ],
    })
    expect(plan.sperret).toEqual([])
    expect(plan.endringer).toHaveLength(2)
    expect(plan.deler).toHaveLength(2)
    const angre = await v.lagre(plan)
    expect(await celler(man, tor, A())).toEqual([])
    expect(await celler(man, tor, B())).toEqual([])
    const igjen = await angre()
    expect((await celler(man, tor, A())).map(rad)).toEqual(forA)
    expect((await celler(man, tor, B())).map(rad)).toEqual(forB)
    await igjen.motsteg()
    expect(await celler(man, tor, A())).toEqual([])
    expect(await celler(man, tor, B())).toEqual([])
  })

  it('to dager i samme serieperiode blir én skriving av serien, og feiler én del, lagres ingenting', async () => {
    const [man, tir, ons, tor, fre] = uke(mandag(56))
    await (await se(man, fre)).lagre((await se(man, fre)).plan({ art: 'sett', medarbeider: A(), status: S_ID.vacation, fra: man, til: fre }))
    const s = (await serieFra(A(), man))!
    const ref = { medarbeider: A(), status: S_ID.vacation, fra: man, til: fre, serie: s.id }
    const v = await se(man, fre)
    const plan = v.plan({ art: 'flere', operasjoner: [ { art: 'fjern', periode: ref, fra: tir, til: tir }, { art: 'fjern', periode: ref, fra: tor, til: tor } ] })
    expect(plan.sperret).toEqual([])
    expect(plan.endringer).toHaveLength(1)
    expect(plan.endring.serier).toHaveLength(1)
    // Kalenderen endres av en annen imens (B får en status i samme transaksjon som feiler): ingenting lagres.
    const feil = v.plan({ art: 'flere', operasjoner: [ { art: 'fjern', periode: ref, fra: tir, til: tir }, { art: 'sett', medarbeider: B(), status: S_ID.homeOffice, fra: ons, til: ons } ] })
    await endre([{ medarbeider: B(), dato: ons, revisjon: null, status: S_ID.research }])
    await expect(v.lagre(feil)).rejects.toThrow()
    expect((await celler(man, fre, A())).map((o) => o.status)).toEqual(uke(man).map(() => S_ID.vacation))
    await v.lagre(plan)
    expect((await celler(man, fre, A())).map((o) => o.dato)).toEqual([man, ons, fre])
  })
})
