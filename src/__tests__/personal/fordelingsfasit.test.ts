/**
 * Fasitene for fordelingen gjennom serverendepunktet og databasen (P4c, #633,
 * docs/personal-akseptmatrise.md A-FAS-01–04 og 07): det samme tallet som
 * domenets tester (`allocation.test.ts`) når grunnlaget leses fra databasen,
 * forslaget lages på serveren og legges i kladden. Prøver at rollevekten fra
 * stillingen, stillingen slik den var hver dag (#602), tidligere vakter,
 * vaktandelen, vaktfritaket og låste vakter kommer med fra databasen.
 *
 * Hver fasit gjelder bare medarbeiderne den nevner: de andre har ingen
 * kvalifikasjoner i testen. Tallene for forventet antall leses fra forslaget
 * slik en lokal administrator (med fritaksmyndighet) får det; vaktplanansvarlig
 * får det samme planresultatet uten dem (A-FAS-07). Bare syntetiske
 * medarbeidere og kontoer.
 */
import { STATUS_IDS as S_ID } from '@delt/personal/catalog'
import { addDays, holidaysForYear, weekdayIndex } from '@delt/personal/dates'
import type { FairnessRow } from '@delt/personal/allocation'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { lesKladdsvar } from '../../personal/kalender/kladdmodell'
import { SERIEHORISONT_DAGER } from '@delt/personal/statusserier'
import { behandleFordeling } from '../../personal/fordeling/endepunkt'
import type { Person } from '../hjelp/persongalleri'
import { ALT_PUBLISERT, byggPersonaldatabase, fordelingsoppsett, grunnlag, kalender, PILOT, publiserKladden, settPublisertTil, syntetiskFagmiljo, testtoken, type Personaldatabase } from './database'

let p: Personaldatabase
let iDag: string
const ider = new Map<string, string>()
const id = (navn: string) => ider.get(navn)!
const navnPa = (m: string) => [...ider].find(([, v]) => v === m)?.[0] ?? m
/** Kvalifikasjonene slik Sandkasse har dem, så hver test kan begynne med dem. */
let kvalifikasjoner: { medarbeider_id: string; status_id: string; fra: string }[] = []

const V1 = S_ID.duty1
const V2 = S_ID.duty2
const ENDRE = 'select public.personal_endre_kalender($1, $2)'

interface Svar {
  status: number
  svar: { kladd?: unknown; forslag?: { fairness: FairnessRow[] | null; uncovered: unknown[] }; feil?: string }
}

/** Forslaget som `person`, som har sett kladden slik den er nå. */
async function forslag(
  person: Person | string,
  fra: string,
  til: string,
  ekstra: Record<string, unknown> = {},
  fagmiljo = p.S,
  forKall?: (funksjon: string) => Promise<void>,
): Promise<Svar> {
  const forventetRevisjon =
    (await p.somServer((tx) => tx.query<{ r: string }>('select revisjon::text as r from personal.kladder where fagmiljo_id = $1', [fagmiljo]))).rows[0]?.r ?? null
  const r = await behandleFordeling(
    new Request('http://lokal/api/personal-fordeling', {
      method: 'POST',
      headers: { authorization: `Bearer ${testtoken(person)}` },
      body: JSON.stringify({ fagmiljo, fra, til, modus: 'new', forventetRevisjon: forventetRevisjon && Number(forventetRevisjon), ...ekstra }),
    }),
    {},
    fordelingsoppsett(p, forKall),
  )
  return { status: r.status, svar: (await r.json()) as Svar['svar'] }
}

/** Ett tall i vaktbelastningen: antall og forventet (avrundet; `null` uten fritaksmyndighet). */
type Belastningstall = [antall: number, forventet: number | null]
interface Belastningsrad {
  personId: string
  before: { count: number; expected: number | null }
  change?: { added: number; removed: number }
  after?: { count: number; expected: number | null }
}

/** Vaktbelastningen `fra`–`til` gjennom endepunktet som `person`: svaret som tekst, og før og etter per medarbeider (navnet) for vakttypen. */
async function belastning(person: Person | string, fra: string, til: string, statusId = V1) {
  const r = await behandleFordeling(
    new Request('http://lokal/api/personal-fordeling', {
      method: 'POST',
      headers: { authorization: `Bearer ${testtoken(person)}` },
      body: JSON.stringify({ fagmiljo: p.S, handling: 'belastning', fra, til }),
    }),
    {},
    fordelingsoppsett(p),
  )
  const tekst = await r.text()
  expect(r.status, tekst).toBe(200)
  const svar = JSON.parse(tekst) as { belastning: { types: { statusId: string; rows: Belastningsrad[] }[] } }
  const tall = (x: { count: number; expected: number | null }): Belastningstall => [x.count, x.expected === null ? null : round(x.expected)]
  const rader = svar.belastning.types.find((t) => t.statusId === statusId)?.rows ?? []
  return {
    tekst,
    for: Object.fromEntries(rader.map((r) => [navnPa(r.personId), tall(r.before)])),
    etter: Object.fromEntries(rader.flatMap((r) => (r.after ? [[navnPa(r.personId), tall(r.after)]] : []))),
    endring: Object.fromEntries(rader.flatMap((r) => (r.change === undefined ? [] : [[navnPa(r.personId), r.change.added - r.change.removed]]))),
  }
}

/** Som superbruker uten utløserne, for oppsett testen ikke kan lage gjennom kommandoene (tidligere dager og historikk). */
const utenUtlosere = (sql: string, parametre: unknown[] = []) =>
  p.somServer(async (tx) => {
    await tx.query(`set local session_replication_role = replica`)
    await tx.query(sql, parametre)
  })

/** Bare disse medarbeiderne i Sandkasse er kvalifisert, for disse vaktene, fra før tidsrommet. */
async function bare(kvalifiserte: [string, string[]][]) {
  await utenUtlosere(`delete from personal.kvalifikasjoner k using personal.medarbeidere m where m.id = k.medarbeider_id and m.fagmiljo_id = $1`, [p.S])
  for (const [navn, statuser] of kvalifiserte)
    for (const s of statuser) await utenUtlosere(`insert into personal.kvalifikasjoner (medarbeider_id, status_id, fra) values ($1, $2, '2026-01-01')`, [id(navn), s])
}

/** `n` arbeidsdager (hverdager uten helligdag) fra og med `fra`, eller før `fra` med `bakover`. */
function arbeidsdager(fra: string, n: number, bakover = false): string[] {
  const ut: string[] = []
  for (let d = fra; ut.length < n; d = addDays(d, bakover ? -1 : 1)) if (weekdayIndex(d) < 5 && !holidaysForYear(Number(d.slice(0, 4))).has(d)) ut.push(d)
  return bakover ? ut.reverse() : ut
}

/** Vaktene i kladden etter forslaget, per medarbeider (navnet) og vakttype. */
function vakter(s: Svar, statusId: string): Record<string, number> {
  const ut: Record<string, number> = {}
  for (const c of lesKladdsvar(s.svar.kladd).kladd?.celler ?? []) if (c.ny?.statusId === statusId) ut[navnPa(c.personId)] = (ut[navnPa(c.personId)] ?? 0) + 1
  return ut
}

/** Forventet antall i perioden og over tidshorisonten per medarbeider, for vakttypen. */
function forventet(s: Svar, statusId: string): Record<string, { periode: number; samlet: number; antall: number }> {
  const ut: Record<string, { periode: number; samlet: number; antall: number }> = {}
  for (const r of s.svar.forslag?.fairness ?? [])
    if (r.statusId === statusId) ut[navnPa(r.personId)] = { periode: round(r.target), samlet: round(r.historyTarget), antall: r.count }
  return ut
}
const round = (x: number) => Math.round(x * 1000) / 1000

beforeAll(async () => {
  p = await byggPersonaldatabase()
  await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal', $1, 'på', 'Testmiljø i testen')`, [p.S])
  await p.kall('arkitektB', 'select public.personal_sett_vaktplanansvarlig($1, $2, true)', [p.S, p.id('adminB')])
  const g = await grunnlag(p, 'arkitektB')
  iDag = g.i_dag
  for (const m of g.medarbeidere) ider.set(m.navn, m.id)
  kvalifikasjoner = await p.somServer(
    async (tx) =>
      (
        await tx.query<{ medarbeider_id: string; status_id: string; fra: string }>(
          `select k.medarbeider_id, k.status_id, k.fra::text from personal.kvalifikasjoner k join personal.medarbeidere m on m.id = k.medarbeider_id where m.fagmiljo_id = $1`,
          [p.S],
        )
      ).rows,
  )
}, 120_000)

afterAll(async () => {
  await p.db.close()
})

beforeEach(async () => {
  await p.somServer(async (tx) => {
    await tx.query('delete from personal.kladder where fagmiljo_id = $1', [p.S])
    await tx.query('delete from personal.publiseringsceller c using personal.publiseringer x where x.id = c.publisering_id and x.fagmiljo_id = $1', [p.S])
    await tx.query('delete from personal.publiseringer where fagmiljo_id = $1', [p.S])
    await tx.query('delete from personal.vaktplaner where fagmiljo_id = $1', [p.S])
  })
  await utenUtlosere('delete from personal.oppforinger where fagmiljo_id = $1', [p.S])
  await utenUtlosere(`delete from personal.vaktandeler v using personal.medarbeidere m where m.id = v.medarbeider_id and m.fagmiljo_id = $1`, [p.S])
  await utenUtlosere(`delete from personal.kvalifikasjoner k using personal.medarbeidere m where m.id = k.medarbeider_id and m.fagmiljo_id = $1`, [p.S])
  for (const k of kvalifikasjoner)
    await utenUtlosere('insert into personal.kvalifikasjoner (medarbeider_id, status_id, fra) values ($1, $2, $3)', [k.medarbeider_id, k.status_id, k.fra])
})

describe('rollevektene fra stillingen (A-FAS-01)', () => {
  it('to LIS og to overleger, 12 plasser av hver: 4/4/2/2 vakt 1 og omvendt for vakt 2', async () => {
    await bare([
      ['Alma Berg', [V1, V2]],
      ['Jonas Vik', [V1, V2]],
      ['Maja Holte', [V1, V2]],
      ['Fredrik Solvik', [V1, V2]],
    ])
    const dager = arbeidsdager(addDays(iDag, 7), 12)
    const s = await forslag('arkitektB', dager[0]!, dager.at(-1)!)
    expect(s.status).toBe(200)
    expect((s.svar.forslag!.uncovered as { statusId: string }[]).filter((u) => u.statusId === V1)).toEqual([])
    expect(vakter(s, V1)).toEqual({ 'Alma Berg': 4, 'Jonas Vik': 4, 'Maja Holte': 2, 'Fredrik Solvik': 2 })
    expect(vakter(s, V2)).toEqual({ 'Alma Berg': 2, 'Jonas Vik': 2, 'Maja Holte': 4, 'Fredrik Solvik': 4 })
  })

  it('en låst vakt i publisert plan står, også når hele perioden fordeles på nytt med tillatelse', async () => {
    await bare([
      ['Alma Berg', [V1, V2]],
      ['Jonas Vik', [V1, V2]],
      ['Maja Holte', [V1, V2]],
      ['Fredrik Solvik', [V1, V2]],
    ])
    const dager = arbeidsdager(addDays(iDag, 7), 12)
    await settPublisertTil(p, dager.at(-1)!)
    // Fredrik (overlege) har en låst vakt 1 den første dagen, som en LIS ellers ville fått.
    await p.kall('adminB', ENDRE, [p.S, JSON.stringify([{ medarbeider: id('Fredrik Solvik'), dato: dager[0], revisjon: null, status: V1, laast: true }])])
    const s = await forslag('arkitektB', dager[0]!, dager.at(-1)!, { tillatPublisert: true })
    expect(s.status).toBe(200)
    const k = lesKladdsvar(s.svar.kladd).kladd!
    expect(k.celler.filter((c) => c.date === dager[0] && (c.personId === id('Fredrik Solvik') || c.ny?.statusId === V1))).toEqual([])
    expect((await kalender(p, 'arkitektB', dager[0]!, dager[0]!)).oppforinger).toMatchObject([{ medarbeider: id('Fredrik Solvik'), status: V1 }])
    // Antallet i perioden teller den låste vakten, og alle plassene er dekket.
    expect(forventet(s, V1)['Fredrik Solvik']!.antall).toBeGreaterThanOrEqual(1)
    expect((s.svar.forslag!.uncovered as { statusId: string }[]).filter((u) => u.statusId === V1)).toEqual([])
  })
})

describe('tidligere vakter (A-FAS-02)', () => {
  it('12 og 8 tidligere (forventet 10 og 10) gir 3 og 7 nye, 15 og 15 samlet', async () => {
    await bare([
      ['Alma Berg', [V1]],
      ['Jonas Vik', [V1]],
    ])
    const tidligere = arbeidsdager(addDays(iDag, -1), 20, true)
    for (const [k, d] of tidligere.entries())
      await utenUtlosere(
        `insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, regelversjon) values ($1, $2, $3, $4, (personal.oppsett_for($1, $3)).versjon)`,
        [p.S, id(k < 12 ? 'Alma Berg' : 'Jonas Vik'), d, V1],
      )
    const dager = arbeidsdager(addDays(iDag, 7), 10)
    const s = await forslag('arkitektB', dager[0]!, dager.at(-1)!)
    expect(s.status).toBe(200)
    expect(vakter(s, V1)).toEqual({ 'Alma Berg': 3, 'Jonas Vik': 7 })
    expect(forventet(s, V1)).toMatchObject({ 'Alma Berg': { samlet: 15 }, 'Jonas Vik': { samlet: 15 } })
  })
})

describe('vaktandelen (A-FAS-03)', () => {
  it('100, 60 og 100 % med ledige dager 100, 60 og 60 %, 52 vakter: forventet 20, 12 og 20', async () => {
    await bare([
      ['Alma Berg', [V1]],
      ['Jonas Vik', [V1]],
      ['Sanna Myhre', [V1]],
    ])
    const dager = arbeidsdager(addDays(iDag, 7), 52)
    await utenUtlosere(`insert into personal.vaktandeler (medarbeider_id, plan) values ($1, $2)`, [
      id('Jonas Vik'),
      JSON.stringify({ ordinary: [{ from: iDag, percent: 60 }], temporary: [] }),
    ])
    // Jonas er Borte uten fritak 40 % av dagene (ordinær deltidsfri), Sanna har forskning 40 % av dagene.
    const statuser = dager.flatMap((d, k) => [
      ...(k % 5 < 2 ? [{ medarbeider: id('Jonas Vik'), dato: d, revisjon: null, status: S_ID.away }] : []),
      ...(k % 5 >= 3 ? [{ medarbeider: id('Sanna Myhre'), dato: d, revisjon: null, status: S_ID.research }] : []),
    ])
    await p.kall('adminB', ENDRE, [p.S, JSON.stringify(statuser)])
    const s = await forslag('arkitektB', dager[0]!, dager.at(-1)!)
    expect(s.status).toBe(200)
    const f = forventet(s, V1)
    expect([f['Alma Berg']!.periode, f['Jonas Vik']!.periode, f['Sanna Myhre']!.periode]).toEqual([20, 12, 20])
    expect(Object.values(vakter(s, V1)).reduce((a, b) => a + b, 0)).toBe(52)
    // Det samme forventede antallet i vaktbelastningen etter publisering, over perioden.
    const b = await belastning('arkitektB', dager[0]!, dager.at(-1)!)
    expect(['Alma Berg', 'Jonas Vik', 'Sanna Myhre'].map((n) => b.etter[n]![1])).toEqual([20, 12, 20])
  }, 60_000)
})

describe('vaktfritaket (A-FAS-04, A-FAS-05, A-FAS-07)', () => {
  /** To like LIS, ti førstevakter på ti arbeidsdager; Alma har `status` de fire første dagene, eventuelt med administrativt fritak. */
  async function toLike(status: string, fritak = false) {
    await bare([
      ['Alma Berg', [V1]],
      ['Jonas Vik', [V1]],
    ])
    const dager = arbeidsdager(addDays(iDag, 7), 10)
    await p.kall('adminB', ENDRE, [p.S, JSON.stringify(dager.slice(0, 4).map((d) => ({ medarbeider: id('Alma Berg'), dato: d, revisjon: null, status })))])
    if (fritak)
      for (const o of (await kalender(p, 'arkitektB', dager[0]!, dager[3]!)).oppforinger)
        await p.kall('arkitektB', 'select public.personal_sett_fritak($1, $2, $3, true, $4, $5)', [p.S, o.medarbeider, o.dato, o.revisjon, o.fritak_revisjon])
    return dager
  }

  for (const [hva, status, fritak] of [
    ['ferie (alltid fritak)', S_ID.vacation, false],
    ['Borte med administrativt fritak', S_ID.away, true],
  ] as const) {
    it(`${hva}: 3 og 7`, async () => {
      const dager = await toLike(status, fritak)
      const s = await forslag('arkitektB', dager[0]!, dager.at(-1)!)
      expect(s.status).toBe(200)
      expect(forventet(s, V1)).toMatchObject({ 'Alma Berg': { periode: 3 }, 'Jonas Vik': { periode: 7 } })
      expect(vakter(s, V1)).toEqual({ 'Alma Berg': 3, 'Jonas Vik': 7 })
      expect((await belastning('arkitektB', dager[0]!, dager.at(-1)!)).etter).toEqual({ 'Alma Berg': [3, 3], 'Jonas Vik': [7, 7] })
    })
  }

  it('den ene opptatt alle dager uten fritak: forventet 5 og 5, faktisk 0 og 10, ingen udekket (A-FAS-06)', async () => {
    await bare([
      ['Alma Berg', [V1]],
      ['Jonas Vik', [V1]],
    ])
    const dager = arbeidsdager(addDays(iDag, 7), 10)
    await p.kall('adminB', ENDRE, [p.S, JSON.stringify(dager.map((d) => ({ medarbeider: id('Alma Berg'), dato: d, revisjon: null, status: S_ID.away })))])
    const s = await forslag('arkitektB', dager[0]!, dager.at(-1)!)
    expect((s.svar.forslag!.uncovered as { statusId: string }[]).filter((u) => u.statusId === V1)).toEqual([])
    expect(vakter(s, V1)).toEqual({ 'Jonas Vik': 10 })
    expect((await belastning('arkitektB', dager[0]!, dager.at(-1)!)).etter).toEqual({ 'Alma Berg': [0, 5], 'Jonas Vik': [10, 5] })
  })

  it('Borte uten fritak: forventet 5 og 5, og vaktplanansvarlig får det samme planresultatet uten tallene', async () => {
    const dager = await toLike(S_ID.away)
    const s = await forslag('arkitektB', dager[0]!, dager.at(-1)!)
    expect(forventet(s, V1)).toMatchObject({ 'Alma Berg': { periode: 5 }, 'Jonas Vik': { periode: 5 } })
    expect(Object.values(vakter(s, V1)).reduce((a, b) => a + b, 0)).toBe(10)
    await p.somServer((tx) => tx.query('delete from personal.kladder where fagmiljo_id = $1', [p.S]))
    const planlegger = await forslag('adminB', dager[0]!, dager.at(-1)!)
    expect(planlegger.svar.forslag!.fairness).toBeNull()
    expect(vakter(planlegger, V1)).toEqual(vakter(s, V1))
  })

  it('én dag, Alma Borte og Jonas med vakten: ½ og ½ uten fritak, 0 og 1 med; det samme svaret for vaktplanansvarlig (A-FAS-07)', async () => {
    await bare([
      ['Alma Berg', [V1]],
      ['Jonas Vik', [V1]],
    ])
    const [dag] = arbeidsdager(addDays(iDag, 7), 1)
    await p.kall('adminB', ENDRE, [p.S, JSON.stringify([{ medarbeider: id('Alma Berg'), dato: dag, revisjon: null, status: S_ID.away }])])
    const ut: unknown[] = []
    for (const fritak of [false, true]) {
      if (fritak) {
        const o = (await kalender(p, 'arkitektB', dag!, dag!)).oppforinger[0]!
        await p.kall('arkitektB', 'select public.personal_sett_fritak($1, $2, $3, true, $4, $5)', [p.S, o.medarbeider, o.dato, o.revisjon, o.fritak_revisjon])
      }
      await p.somServer((tx) => tx.query('delete from personal.kladder where fagmiljo_id = $1', [p.S]))
      const s = await forslag('arkitektB', dag!, dag!)
      // Uten forventet antall og uten mulige dager har Alma ingen rad.
      const e = forventet(s, V1)
      expect([e['Alma Berg']?.periode ?? 0, e['Jonas Vik']?.periode], String(fritak)).toEqual(fritak ? [0, 1] : [0.5, 0.5])
      // Det samme i vaktbelastningen etter publisering; vaktplanansvarlig får det samme svaret uten tallene.
      const b = await belastning('arkitektB', dag!, dag!)
      expect([b.etter['Alma Berg']?.[1] ?? 0, b.etter['Jonas Vik']?.[1]], String(fritak)).toEqual(fritak ? [0, 1] : [0.5, 0.5])
      ut.push((await belastning('adminB', dag!, dag!)).tekst)
      await p.somServer((tx) => tx.query('delete from personal.kladder where fagmiljo_id = $1', [p.S]))
      const planlegger = await forslag('adminB', dag!, dag!)
      expect(vakter(planlegger, V1)).toEqual({ 'Jonas Vik': 1 })
      const { kladd: _k, ...uten } = planlegger.svar
      // Registreringene i forslaget får nye ID-er hver gang.
      ut.push({ ...JSON.parse(JSON.stringify(uten).replace(/"id":"e-[^"]+"/g, '"id":""')), kladd: lesKladdsvar(planlegger.svar.kladd).kladd?.celler.map((c) => [c.personId, c.date, c.ny?.statusId]) })
    }
    expect(ut[2]).toEqual(ut[0])
    expect(ut[3]).toEqual(ut[1])
  })
})

describe('stillingen slik den var hver dag (#602)', () => {
  const stilling = async (navn: string) =>
    (await p.somServer((tx) => tx.query<{ id: string }>(`select id from public.stillinger where lower(navn) = $1`, [navn]))).rows[0]!.id

  /**
   * Et eget fagmiljø der `a` og `b` er kvalifisert for vakt 1 fra før de ti
   * tidligere vaktene, som de har annenhver, med rollevektene `vekter` på
   * vakt 1 og ingen vakt 2, fra i dag eller, med `tidligere`, også de
   * tidligere dagene. Stillingshistorikken til de to settes i testen.
   */
  async function toPaVakt(nokkel: string, navn: [string, string, string], vekter: Record<string, number>, tidligere = false) {
    const [administrator, a, b] = navn
    const f = await syntetiskFagmiljo(p, { nokkel, navn: `Fasit ${nokkel}`, administrator, medlemmer: Object.fromEntries(navn.map((n) => [n, n])) })
    const regler = {
      ...PILOT,
      staffing: PILOT.staffing.map((r) =>
        r.statusId === V1 ? { ...r, categoryWeights: vekter } : { ...r, perWeekday: r.perWeekday.map(() => 0) as typeof r.perWeekday },
      ),
    }
    await p.kall(f.konto[administrator]!, 'select public.personal_lagre_oppsett($1, $2, 1)', [
      f.id,
      JSON.stringify({ enhet: { timeZone: 'Europe/Oslo', workYearStartMonth: 1, hideWeekendsByDefault: false }, regler }),
    ])
    if (tidligere) await utenUtlosere(`update personal.oppsett set gjelder_fra = '2026-01-01' where fagmiljo_id = $1 and versjon = 2`, [f.id])
    const konto = [f.konto[a]!, f.konto[b]!] as const
    const medarbeider = async (k: string) =>
      (await p.somServer((tx) => tx.query<{ id: string }>(`select id from personal.medarbeidere where fagmiljo_id = $1 and bruker_id = $2`, [f.id, k]))).rows[0]!.id
    const ider = [await medarbeider(konto[0]), await medarbeider(konto[1])] as const
    for (const m of ider) {
      await utenUtlosere(`update personal.medarbeiderperioder set fra = '2026-01-01' where medarbeider_id = $1`, [m])
      await utenUtlosere(`insert into personal.kvalifikasjoner (medarbeider_id, status_id, fra) values ($1, $2, '2026-01-01')`, [m, V1])
    }
    await utenUtlosere(`delete from intern.stillingshistorikk where bruker_id = any ($1)`, [[...konto]])
    for (const [k, d] of arbeidsdager(addDays(iDag, -1), 10, true).entries())
      await utenUtlosere(
        `insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, regelversjon) values ($1, $2, $3, $4, (personal.oppsett_for($1, $3)).versjon)`,
        [f.id, ider[k % 2]!, d, V1],
      )
    /** Forventet over tidshorisonten og i perioden for `a` og `b`, med et forslag for de to neste arbeidsdagene. */
    const tall = async () => {
      const dager = arbeidsdager(iDag, 2)
      const s = await forslag(f.konto[administrator]!, dager[0]!, dager[1]!, {}, f.id)
      expect(s.status).toBe(200)
      const rad = (m: string) => s.svar.forslag!.fairness!.find((r) => r.personId === m && r.statusId === V1)!
      return ider.map((m) => [round(rad(m).historyTarget), round(rad(m).target)])
    }
    return { administrator: f.konto[administrator]!, konto, tall }
  }

  it('en LIS som er overlege fra i dag: 10 tidligere vakter med halvparten hver, og to nye med 1/3 og 2/3 (10·½ + 2·⅓ og 10·½ + 2·⅔)', async () => {
    const [lis, overlege] = [await stilling('lis'), await stilling('overlege')]
    // Rollevektene for stillingene, som i Sandkasse (LIS 2 og overlege 1 på vakt 1).
    const { konto, tall } = await toPaVakt('fasit-stilling', ['Ada', 'Kari', 'Per'], { [lis]: 2, [overlege]: 1 })
    // Kari var LIS til i går og er overlege fra i dag.
    await utenUtlosere(`insert into intern.stillingshistorikk (bruker_id, fra, stilling_id, endret_kl) values ($1, null, $3, now()), ($1, $4, $5, now()), ($2, null, $3, now())`, [
      konto[0],
      konto[1],
      lis,
      iDag,
      overlege,
    ])
    expect(await tall()).toEqual([
      [round(5 + 2 / 3), round(2 / 3)],
      [round(5 + 4 / 3), round(4 / 3)],
    ])
  })

  it('en stilling som fjernes fra lista, beholder vekten på tidligere dager: 20/3 og 10/3 før og etter (A-NY-19, personal.md §8.5)', async () => {
    const overlege = await stilling('overlege')
    const kategori = (await p.somServer((tx) => tx.query<{ k: string }>(`select kategori_id as k from public.stillinger where id = $1`, [overlege]))).rows[0]!.k
    const ny = await p.kall<string>('systemarkitekt', `select public.lagre_stilling(null, $1, 'Fasitstilling')`, [kategori])
    // Vektene 2 og 1 gjaldt også de tidligere dagene.
    const { administrator, konto, tall } = await toPaVakt('fasit-fjernet', ['Eva', 'Ola', 'Siri'], { [ny]: 2, [overlege]: 1 }, true)
    // Ola har hatt den nye stillingen hele tiden, Siri overlege.
    await utenUtlosere(`update public.profiles set stilling_id = $2 where id = $1`, [konto[0], ny])
    await utenUtlosere(`insert into intern.stillingshistorikk (bruker_id, fra, stilling_id, endret_kl) values ($1, null, $3, now()), ($2, null, $4, now())`, [
      konto[0],
      konto[1],
      ny,
      overlege,
    ])
    // Ti tidligere vakter med vekt 2 og 1: 10·⅔ og 10·⅓, og to nye med ⅔ og ⅓ hver.
    expect(await tall()).toEqual([
      [round(20 / 3 + 4 / 3), round(4 / 3)],
      [round(10 / 3 + 2 / 3), round(2 / 3)],
    ])
    // Den lokale administratoren gjør Ola til overlege fra i dag, og stillingen fjernes så fra lista (#602): de tidligere dagene står.
    await p.kall(administrator, 'select public.sett_stilling($1, $2)', [konto[0], overlege])
    expect(await p.kall('systemarkitekt', 'select public.fjern_stilling($1)', [ny])).toBe(0)
    expect(await p.somServer(async (tx) => (await tx.query(`select 1 from public.stillinger where id = $1`, [ny])).rows.length)).toBe(0)
    expect(await tall()).toEqual([
      [round(20 / 3 + 1), 1],
      [round(10 / 3 + 1), 1],
    ])
  })
})

describe('vaktbelastningen etter publisering (A-BEL-03, A-PUB-07)', () => {
  /** Alma og Jonas er like; Jonas har den publiserte vakten, og Alma har `status` (eventuelt med fritak). Et forslag for dagen uten endringer, med tillatelse. */
  async function enDag(status: string, fritak: boolean) {
    await bare([
      ['Alma Berg', [V1]],
      ['Jonas Vik', [V1]],
    ])
    const [dag] = arbeidsdager(addDays(iDag, 7), 1)
    // Publisert til og med dagen: publiseringen teller da de udekkede plassene
    // for den ene dagen, ikke for hver dag til ALT_PUBLISERT (det tok over et
    // halvt minutt per test, og over tidsgrensen i GitHub-kontrollen).
    await settPublisertTil(p, dag!)
    await p.kall('adminB', ENDRE, [
      p.S,
      JSON.stringify([
        { medarbeider: id('Alma Berg'), dato: dag, revisjon: null, status },
        { medarbeider: id('Jonas Vik'), dato: dag, revisjon: null, status: V1 },
      ]),
    ])
    const alma = () => kalender(p, 'arkitektB', dag!, dag!).then((k) => k.oppforinger.find((o) => o.medarbeider === id('Alma Berg'))!)
    if (fritak) {
      const o = await alma()
      await p.kall('arkitektB', 'select public.personal_sett_fritak($1, $2, $3, true, $4, $5)', [p.S, o.medarbeider, o.dato, o.revisjon, o.fritak_revisjon])
    }
    const s = await forslag('arkitektB', dag!, dag!, { modus: 'repair', tillatPublisert: true })
    expect(s.status).toBe(200)
    expect(lesKladdsvar(s.svar.kladd).kladd!.celler).toEqual([])
    return { dag: dag!, alma }
  }

  const revisjon = async (dag: string, navn: string) => (await kalender(p, 'arkitektB', dag, dag)).oppforinger.find((o) => o.medarbeider === id(navn))!.revisjon
  /** Kladdens celler som vaktplanansvarlig, gjort samlet. */
  const iKladden = async (dag: string, celler: [navn: string, status: string, merknad?: string][]) =>
    p.kall('adminB', 'select public.personal_endre_kladd($1, $2)', [
      p.S,
      JSON.stringify(
        await Promise.all(
          celler.map(async ([navn, status, merknad]) => ({ medarbeider: id(navn), dato: dag, revisjon: null, erstatter_revisjon: await revisjon(dag, navn), status, ...(merknad ? { merknad } : {}) })),
        ),
      ),
    ])

  it('et forslag uten endringer på en ferdig plan har før og etter like (B19)', async () => {
    const { dag } = await enDag(S_ID.vacation, false)
    const b = await belastning('arkitektB', dag, dag)
    expect(b.for).toEqual({ 'Alma Berg': [0, 0], 'Jonas Vik': [1, 1] })
    expect(b.etter).toEqual(b.for)
    expect(b.endring).toEqual({ 'Alma Berg': 0, 'Jonas Vik': 0 })
  })

  for (const [hva, status, fritak, celler, forventetEtter] of [
    ['et vaktbytte mot ferie', S_ID.vacation, false, [['Alma Berg', V1], ['Jonas Vik', S_ID.vacation]], { 'Alma Berg': [1, 1], 'Jonas Vik': [0, 0] }],
    ['et vaktbytte mot Borte med fritak (fritaket faller bort)', S_ID.away, true, [['Alma Berg', V1], ['Jonas Vik', S_ID.away]], { 'Alma Berg': [1, 0.5], 'Jonas Vik': [0, 0.5] }],
    ['en ny merknad på Borte med fritak (fritaket står)', S_ID.away, true, [['Alma Berg', S_ID.away, 'Ny merknad']], { 'Alma Berg': [0, 0], 'Jonas Vik': [1, 1] }],
    ['en ny merknad på Borte uten fritak', S_ID.away, false, [['Alma Berg', S_ID.away, 'Ny merknad']], { 'Alma Berg': [0, 0.5], 'Jonas Vik': [1, 0.5] }],
  ] as const) {
    it(`${hva}: etter er det samme som den publiserte planen etterpå, over det samme tidsrommet`, async () => {
      const { dag } = await enDag(status, fritak)
      await iKladden(dag, celler as unknown as [string, string, string?][])
      const b = await belastning('arkitektB', dag, dag)
      expect(b.etter).toEqual(forventetEtter)
      expect(await publiserKladden(p)).toMatchObject({ kladd: null })
      expect((await belastning('arkitektB', dag, dag)).for).toEqual(b.etter)
    })
  }

  it('omfordeling uten dobbelttelling: 17 og 13 før, 15 og 15 etter, sum 30 (A-FAS-08)', async () => {
    await bare([
      ['Alma Berg', [V1]],
      ['Jonas Vik', [V1]],
    ])
    const tidligere = arbeidsdager(addDays(iDag, -1), 20, true)
    for (const [k, d] of tidligere.entries())
      await utenUtlosere(
        `insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, regelversjon) values ($1, $2, $3, $4, (personal.oppsett_for($1, $3)).versjon)`,
        [p.S, id(k < 12 ? 'Alma Berg' : 'Jonas Vik'), d, V1],
      )
    const dager = arbeidsdager(addDays(iDag, 7), 10)
    await settPublisertTil(p, ALT_PUBLISERT)
    await p.kall('adminB', ENDRE, [p.S, JSON.stringify(dager.map((d, k) => ({ medarbeider: id(k % 2 ? 'Jonas Vik' : 'Alma Berg'), dato: d, revisjon: null, status: V1 })))])
    const s = await forslag('arkitektB', dager[0]!, dager.at(-1)!, { tillatPublisert: true })
    expect(s.status).toBe(200)
    const b = await belastning('arkitektB', tidligere[0]!, dager.at(-1)!)
    expect(b.for).toEqual({ 'Alma Berg': [17, 15], 'Jonas Vik': [13, 15] })
    // Netto endring: Alma hadde 5 i perioden og får 3, Jonas hadde 5 og får 7.
    expect(b.endring).toEqual({ 'Alma Berg': -2, 'Jonas Vik': 2 })
    expect(b.etter).toEqual({ 'Alma Berg': [15, 15], 'Jonas Vik': [15, 15] })
  })
})

describe('gjentakende statuser i fordelingen (#701, A2)', () => {
  const LAGRE = 'select public.personal_lagre_statusserie($1, $2, $3, $4, $5)'
  const bryter = (tilstand: string) => p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal-gjentakelser', $1, $2, 'I testen')`, [p.S, tilstand])
  /** En uke, mandag–fredag, uten helligdager, fra om en uke. */
  function uke(): string[] {
    for (let man = addDays(iDag, 7 + ((7 - weekdayIndex(addDays(iDag, 7))) % 7)); ; man = addDays(man, 7)) {
      const dager = Array.from({ length: 5 }, (_, i) => addDays(man, i))
      if (arbeidsdager(man, 5).join() === dager.join()) return dager
    }
  }
  /** Alma får `status` onsdagen i uken som en gjentakelse (én gang), med datoene `utelat` valgt bort. */
  const onsdag = (dager: string[], status: string, utelat: string[] | null = null) =>
    p.kall<{ serie: { id: string; unntak: { dato: string; art: string }[] } }>('arkitektB', LAGRE, [
      p.S,
      id('Alma Berg'),
      JSON.stringify([{ fra: dager[0], anker: dager[0], status, regel: { frekvens: 'uke', intervall: 1, ukedager: [3], slutt: { type: 'antall', antall: 1 } } }]),
      null,
      utelat && JSON.stringify(utelat),
    ])

  beforeAll(() => bryter('på'))
  afterAll(() => bryter('av'))
  beforeEach(async () => {
    await bare([
      ['Alma Berg', [V1]],
      ['Jonas Vik', [V1]],
    ])
  })

  it('Forskning hver onsdag (uten fritak): forventet 2,5 og 2,5, og Jonas tar onsdagen', async () => {
    const dager = uke()
    await onsdag(dager, S_ID.research)
    const s = await forslag('arkitektB', dager[0]!, dager[4]!)
    expect(s.status).toBe(200)
    expect(forventet(s, V1)).toMatchObject({ 'Alma Berg': { periode: 2.5 }, 'Jonas Vik': { periode: 2.5 } })
    const k = lesKladdsvar(s.svar.kladd).kladd!
    expect(k.celler.filter((c) => c.date === dager[2] && c.ny?.statusId === V1).map((c) => navnPa(c.personId))).toEqual(['Jonas Vik'])
    expect(Object.values(vakter(s, V1)).reduce((a, b) => a + b, 0)).toBe(5)
  })

  it('Ferie hver onsdag (alltid fritak): Alma 2 og Jonas 3, forventet og faktisk', async () => {
    const dager = uke()
    await onsdag(dager, S_ID.vacation)
    const s = await forslag('arkitektB', dager[0]!, dager[4]!)
    expect(forventet(s, V1)).toMatchObject({ 'Alma Berg': { periode: 2 }, 'Jonas Vik': { periode: 3 } })
    expect(vakter(s, V1)).toEqual({ 'Alma Berg': 2, 'Jonas Vik': 3 })
  })

  it('en serie som lages mens forslaget lages, stopper det: mot dekningen i grunnlaget, og ved lagringen', async () => {
    const horisont = addDays(iDag, SERIEHORISONT_DAGER)
    const fra = addDays(horisont, 10)
    const til = addDays(horisont, 14)
    expect((await p.kall<{ dekning: string | null }>('arkitektB', 'select public.personal_seriedekning($1)', [p.S])).dekning).toBeNull()
    // En serie forbi horisonten: ingen celle i tidsrommet, men dekningen er nå horisonten.
    let laget: { id: string; revisjon: number } | null = null
    const lag = (navn: string) => async (funksjon: string) => {
      if (funksjon !== navn || laget) return
      laget = (
        await p.kall<{ serie: { id: string; revisjon: number } }>('arkitektB', LAGRE, [
          p.S,
          id('Jonas Vik'),
          JSON.stringify([{ fra: addDays(horisont, 1), anker: addDays(horisont, 1), status: S_ID.research, regel: { frekvens: 'uke', intervall: 1, ukedager: [2], slutt: { type: 'aldri' } } }]),
          null,
          null,
        ])
      ).serie
    }
    const stopp = async () => {
      await p.kall('arkitektB', 'select public.personal_endre_statusserie($1, $2, $3, $4, null, null, null)', [p.S, laget!.id, laget!.revisjon, '[]'])
      laget = null
    }
    // Laget etter spørringen om dekningen, før grunnlaget leses: grunnlaget har den nye dekningen.
    const for_ = await forslag('arkitektB', fra, til, {}, p.S, lag('personal_fordelingsgrunnlag'))
    expect(for_.status).toBe(422)
    expect(for_.svar.feil).toMatch(/^Gjentakende statuser står i kalenderen til og med /)
    await stopp()
    // Laget etter at grunnlaget er lest, før lagringen: avtrykket er endret, og ingenting lagres.
    const lagring = await forslag('arkitektB', fra, til, {}, p.S, lag('personal_lagre_forslag'))
    expect(lagring.status, JSON.stringify(lagring.svar)).toBe(409)
    expect((await p.somServer((tx) => tx.query('select 1 from personal.kladder where fagmiljo_id = $1 and forslag is not null', [p.S]))).rows).toEqual([])
    await stopp()
  })

  it('en publisert vakt står: datoen må velges bort, og gjentakelsen tar den ikke', async () => {
    const dager = uke()
    await settPublisertTil(p, dager[4]!)
    await p.kall('adminB', ENDRE, [p.S, JSON.stringify([{ medarbeider: id('Alma Berg'), dato: dager[2], revisjon: null, status: V1 }])])
    expect((await p.feil('arkitektB', LAGRE, [p.S, id('Alma Berg'), JSON.stringify([{ fra: dager[0], anker: dager[0], status: S_ID.vacation, regel: { frekvens: 'uke', intervall: 1, ukedager: [3], slutt: { type: 'antall', antall: 1 } } }]), null, null]))?.code).toBe('22023')
    const { serie } = await onsdag(dager, S_ID.vacation, [dager[2]!])
    expect(serie.unntak).toEqual([expect.objectContaining({ dato: dager[2], art: 'utelatt' })])
    expect((await kalender(p, 'arkitektB', dager[2]!, dager[2]!)).oppforinger).toMatchObject([{ medarbeider: id('Alma Berg'), status: V1 }])
  })
})
