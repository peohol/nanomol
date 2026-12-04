/**
 * Gjentakende medarbeiderstatuser på serveren (#701, A2,
 * docs/personal-aktiviteter.md §2.3 og §9.3–9.4, docs/personal-database.md,
 * «Gjentakende statuser»): forekomstene som vanlige registreringer til
 * horisonten, konfliktene som velges bort, kilden som eneste uttrykkelige
 * tilknytning, «Bare denne» og angringen av den, «Denne og alle fremtidige»
 * over flere deler med takten og antallet bevart, stopp fra en eldre del,
 * utelatte datoer, fritaket og låsen, horisonten og dekningen, funksjonen av,
 * kladden, medlemskapet og en ferdig serie.
 *
 * I Sandkasse (S, `personal` og `personal-gjentakelser` på i testen) er
 * arkitektB lokal administrator (med fritaksmyndighet) og adminB
 * vaktplanansvarlig (uten); vanligB er kollega og, med «Vis som», den
 * syntetiske medarbeideren Alma Berg. Hver prøve har sin egen medarbeider.
 * Bare syntetiske kontoer og medarbeidere.
 */
import { STATUS_IDS as S_ID } from '@delt/personal/catalog'
import { addDays } from '@delt/personal/dates'
import type { Gjentakelse } from '@delt/personal/gjentakelse'
import { kanGjentas, SERIEHORISONT_DAGER, type Seriedel } from '@delt/personal/statusserier'
import type { RuleSet } from '@delt/personal/types'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { avsluttMedlemskap, opprettFagmiljo, opprettMedlem, type Person } from '../hjelp/persongalleri'
import { opprettBruker } from '../hjelp/testdatabase'
import { ALT_PUBLISERT, byggPersonaldatabase, grunnlag, kalender, PILOT, settPublisertTil, type Oppforing, type Personaldatabase } from './database'

let p: Personaldatabase
let iDag: string
let horisont: string
const ider = new Map<string, string>()
const id = (navn: string) => ider.get(navn)!

interface Serie {
  id: string
  medarbeider: string
  revisjon: number
  siste?: string
  deler: Seriedel[]
  unntak: { dato: string; art: string; grunn?: string }[]
}
type Rad = Oppforing & { serie?: string }

const LAGRE = 'select public.personal_lagre_statusserie($1, $2, $3, $4, $5)'
const ENDRE = 'select public.personal_endre_statusserie($1, $2, $3, $4, $5, $6)'
const DEKNING = 'select public.personal_seriedekning($1)'

const ukentlig = (ukedager: number[], slutt: Gjentakelse['slutt'] = { type: 'aldri' }, intervall = 1): Gjentakelse => ({ frekvens: 'uke', intervall, ukedager, slutt })
const del = (fra: string, regel: Gjentakelse, innhold: Partial<Seriedel> = {}): Seriedel => ({ fra, anker: fra, status: S_ID.homeOffice, regel, ...innhold })
const json = (v: unknown) => (v === null || v === undefined ? null : JSON.stringify(v))

interface Valg {
  kilde?: { dato: string; revisjon?: number } | null
  utelat?: string[] | null
}
const lagreArgs = (medarbeider: string, deler: Seriedel[], v: Valg = {}) => [p.S, medarbeider, JSON.stringify(deler), json(v.kilde), json(v.utelat)]
const endreArgs = (s: Pick<Serie, 'id' | 'revisjon'>, deler: Seriedel[], v: Valg = {}) => [p.S, s.id, s.revisjon, JSON.stringify(deler), json(v.kilde), json(v.utelat)]

const lagre = async (person: Person | string, medarbeider: string, deler: Seriedel[], v: Valg = {}) =>
  (await p.kall<{ serie: Serie }>(person, LAGRE, lagreArgs(medarbeider, deler, v))).serie
const endre = async (person: Person | string, s: Pick<Serie, 'id' | 'revisjon'>, deler: Seriedel[], v: Valg = {}) =>
  (await p.kall<{ serie: Serie }>(person, ENDRE, endreArgs(s, deler, v))).serie

/** Lagrer med de opptatte datoene valgt bort (helger og helligdager for en daglig eller månedlig serie). */
async function lagreUtenKonflikter(person: Person | string, medarbeider: string, deler: Seriedel[]) {
  const f = await p.feil(person, LAGRE, lagreArgs(medarbeider, deler))
  if (!f) return (await serier('arkitektB')).filter((s) => s.medarbeider === medarbeider).at(-1)!
  expect(f.code, f.message).toBe('22023')
  return lagre(person, medarbeider, deler, { utelat: konflikterFra(f.detail).map((k) => k.dato) })
}
const konflikterFra = (detalj: string | undefined) => (JSON.parse(detalj ?? '{}') as { konflikter: { dato: string; grunn: string }[] }).konflikter

/** `kode melding` for feilen, eller `lagret`. */
async function svar(person: Person | string, sql: string, args: unknown[]): Promise<string> {
  const f = await p.feil(person, sql, args)
  return f ? `${f.code} ${f.message}` : 'lagret'
}
const serier = (person: Person | string) => p.kall<Serie[]>(person, 'select public.personal_statusserier($1)', [p.S])
const serien = async (sid: string) => (await serier('arkitektB')).find((s) => s.id === sid)

/** Registreringene for medarbeideren i tidsrommet, etter dato (som `person`). */
async function rader(medarbeider: string, fra = iDag, til = horisont, person: Person | string = 'arkitektB'): Promise<Map<string, Rad>> {
  const ut = new Map<string, Rad>()
  for (let d = fra; d <= til; d = addDays(d, 120)) {
    const slutt = addDays(d, 119) < til ? addDays(d, 119) : til
    for (const o of (await kalender(p, person, d, slutt)).oppforinger) if (o.medarbeider === medarbeider) ut.set(o.dato, o)
  }
  return ut
}
/** Datoene som er forekomster av serien. */
const forekomster = async (medarbeider: string, sid: string, fra = iDag, til = horisont) =>
  [...(await rader(medarbeider, fra, til))].filter(([, o]) => o.serie === sid).map(([d]) => d)
const datoer = (anker: string, regel: Gjentakelse, fra: string, til: string) =>
  p.db
    .query<{ d: string }>(`select to_char(d, 'YYYY-MM-DD') as d from personal.gjentakelse_datoer($1::date, $2::jsonb, $3::date, $4::date) d`, [anker, JSON.stringify(regel), fra, til])
    .then((r) => r.rows.map((x) => x.d))
/** Neste dato fra og med `dato` med ukedagen (1 = mandag). */
function neste(dato: string, ukedag: number): string {
  let d = dato
  while (((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7) + 1 !== ukedag) d = addDays(d, 1)
  return d
}
const sett = (person: Person | string, medarbeider: string, dato: string, status: string | null, revisjon: number | null = null, ekstra: object = {}) =>
  p.kall(person, 'select public.personal_endre_kalender($1, $2)', [p.S, JSON.stringify([{ medarbeider, dato, revisjon, status, ...ekstra }])])
const unntak = (s: Serie | undefined) => (s?.unntak ?? []).map((u) => [u.dato, u.art])
const historikk = async (sid: string) =>
  (await p.somServer((tx) => tx.query<{ n: number }>('select count(*)::int as n from personal.statusseriehistorikk where serie_id = $1', [sid]))).rows[0]!.n
const utvid = async () => (await p.somServer((tx) => tx.query<{ n: number }>('select personal.utvid_statusserier($1) as n', [p.S]))).rows[0]!.n
const bryter = (funksjon: string, tilstand: string) =>
  p.kall('systemarkitekt', `select public.sett_funksjonsbryter($1, $2, $3, 'I testen')`, [funksjon, p.S, tilstand])
/** Som om horisonten var `dager` kortere da serien ble skrevet (pg_cron har ikke kjørt). */
const tilbake = (sid: string, dager: number) =>
  p.somServer(async (tx) => {
    const grense = addDays(horisont, -dager)
    await tx.query(`select set_config('personal.serieoperasjon', 'ja', true)`)
    await tx.query('delete from personal.oppforinger where serie = $1 and dato > $2', [sid, grense])
    await tx.query('update personal.statusserier set materialisert_til = $2 where id = $1', [sid, grense])
    return grense
  })

beforeAll(async () => {
  p = await byggPersonaldatabase()
  await settPublisertTil(p, ALT_PUBLISERT)
  for (const f of ['personal', 'personal-gjentakelser']) await bryter(f, 'på')
  await p.kall('arkitektB', 'select public.personal_sett_vaktplanansvarlig($1, $2, true)', [p.S, p.id('adminB')])
  const g = await grunnlag(p, 'arkitektB')
  iDag = g.i_dag
  horisont = (await p.somServer((tx) => tx.query<{ h: string }>('select personal.seriehorisont($1)::text as h', [p.S]))).rows[0]!.h
  for (const m of g.medarbeidere) ider.set(m.navn, m.id)
  await p.kall('vanligB', 'select public.personal_vis_som($1, null, $2)', [p.S, id('Alma Berg')])
}, 120_000)

afterAll(async () => {
  await p.db.close()
})

describe('en ny serie', () => {
  it('skriver forekomstene som vanlige registreringer fra start til horisonten, og ikke lenger, med revisjonssporet', async () => {
    const jonas = id('Jonas Vik')
    const start = addDays(iDag, 1)
    const regel = ukentlig([2])
    const s = await lagre('adminB', jonas, [del(start, regel)])
    expect(s).toMatchObject({ medarbeider: jonas, deler: [{ fra: start, anker: start, status: S_ID.homeOffice, regel }], unntak: [] })
    expect(s.siste).toBeUndefined()
    expect(await forekomster(jonas, s.id)).toEqual(await datoer(start, regel, start, horisont))
    expect(await forekomster(jonas, s.id, addDays(horisont, 1), addDays(horisont, 30))).toEqual([])
    expect(await historikk(s.id)).toBe(1)
    expect(await utvid()).toBe(0)
  })

  it('avviser en annens serie for kollegaen, vakter, en start før i dag, en ugyldig regel og overlappende deler, uten å endre noe', async () => {
    const jonas = id('Jonas Vik')
    const start = addDays(iDag, 3)
    const for_ = (await serier('arkitektB')).length
    const feil: [string, Person | string, unknown[]][] = [
      ['42501 Du kan bare endre dine egne statuser.', 'vanligB', lagreArgs(jonas, [del(start, ukentlig([2]))])],
      ['22023 Vakter og andre bemannede oppgaver kan ikke gjentas.', 'adminB', lagreArgs(jonas, [del(start, ukentlig([2]), { status: S_ID.duty1 })])],
      ['22023 En gjentakelse kan bare begynne i dag eller senere.', 'adminB', lagreArgs(jonas, [del(addDays(iDag, -1), ukentlig([2]))])],
      ['22023 Intervallet må være et helt tall fra 1 til 99.', 'adminB', lagreArgs(jonas, [del(start, { ...ukentlig([2]), intervall: 0 })])],
      ['22023 Delene i gjentakelsen overlapper.', 'adminB', lagreArgs(jonas, [del(start, ukentlig([2])), del(addDays(start, 7), ukentlig([3]))])],
      ['22023 Gjentakelsen har feil form.', 'adminB', lagreArgs(jonas, [{ ...del(start, ukentlig([2])), anker: addDays(start, 1) }])],
      ['22023 Gjentakelsen har feil form.', 'adminB', lagreArgs(jonas, [])],
    ]
    for (const [forventet, person, args] of feil) expect(await svar(person, LAGRE, args), forventet).toBe(forventet)
    expect((await serier('arkitektB')).length).toBe(for_)
  })

  it('en registrering som står, blir aldri en forekomst uten et uttrykkelig valg; konfliktene velges bort og står', async () => {
    const emil = id('Emil Østby')
    const start = addDays(iDag, 1)
    const regel = ukentlig([3])
    const [, x, y] = await datoer(start, regel, start, addDays(start, 30))
    await sett('adminB', emil, x!, S_ID.homeOffice)
    await sett('adminB', emil, y!, S_ID.vacation)
    const for_ = await rader(emil, x!, y!)
    const f = await p.feil('adminB', LAGRE, lagreArgs(emil, [del(start, regel)]))
    expect(f?.code).toBe('22023')
    expect(konflikterFra(f?.detail)).toEqual([
      { dato: x, grunn: 'Dagen har alt en registrering (Hjemmekontor).' },
      { dato: y, grunn: 'Dagen har alt en registrering (Ferie).' },
    ])
    expect((await serier('arkitektB')).filter((s) => s.medarbeider === emil)).toEqual([])
    const s = await lagre('adminB', emil, [del(start, regel)], { utelat: [x!, y!] })
    expect(unntak(s)).toEqual([
      [x, 'utelatt'],
      [y, 'utelatt'],
    ])
    // Det som sto der, står uendret og utenfor serien.
    expect(await rader(emil, x!, y!)).toEqual(for_)
  })

  it('cellen brukeren startet fra, blir forekomsten bare med revisjonen som ble sett og det samme innholdet', async () => {
    const emil = id('Emil Østby')
    const start = neste(addDays(iDag, 60), 2)
    await sett('adminB', emil, start, S_ID.homeOffice, null, { merknad: 'Fast' })
    const celle = (await rader(emil, start, start)).get(start)!
    const deler = [del(start, ukentlig([2], { type: 'antall', antall: 3 }), { merknad: 'Fast' })]
    expect(await svar('adminB', LAGRE, lagreArgs(emil, deler, { kilde: { dato: start, revisjon: celle.revisjon - 1 } }))).toMatch(/^PT409 /)
    // Uten kilden, eller med et annet innhold, er cellen en konflikt.
    expect(konflikterFra((await p.feil('adminB', LAGRE, lagreArgs(emil, deler)))?.detail).map((k) => k.dato)).toEqual([start])
    const annet = [del(start, ukentlig([2], { type: 'antall', antall: 3 }))]
    expect(konflikterFra((await p.feil('adminB', LAGRE, lagreArgs(emil, annet, { kilde: { dato: start, revisjon: celle.revisjon } })))?.detail).map((k) => k.dato)).toEqual([start])
    const s = await lagre('adminB', emil, deler, { kilde: { dato: start, revisjon: celle.revisjon } })
    const etter = (await rader(emil, start, start)).get(start)!
    expect(etter).toMatchObject({ id: celle.id, serie: s.id, merknad: 'Fast' })
    expect(etter.revisjon).toBeGreaterThan(celle.revisjon)
    expect(s.siste).toBe((await datoer(start, deler[0]!.regel, start, addDays(start, 30))).at(-1))
  })
})

describe('endringer i serien', () => {
  it('«Bare denne»: en forekomst som endres eller slettes i kalenderen, løsrives med ny serierevisjon, og knyttes til igjen når innholdet kommer tilbake', async () => {
    const noor = id('Noor Aasen')
    const start = addDays(iDag, 1)
    const s = await lagre('adminB', noor, [del(start, ukentlig([3]))])
    const [, d1, d2] = await forekomster(noor, s.id)
    const r1 = (await rader(noor, d1!, d1!)).get(d1!)!
    await sett('adminB', noor, d1!, S_ID.research, r1.revisjon)
    const etterEndring = (await serien(s.id))!
    expect(unntak(etterEndring)).toEqual([[d1, 'endret']])
    expect(etterEndring.revisjon).toBeGreaterThan(s.revisjon)
    expect((await rader(noor, d1!, d1!)).get(d1!)?.serie).toBeUndefined()
    // Tilbake til seriens innhold (som en angring): forekomsten igjen.
    await sett('adminB', noor, d1!, S_ID.homeOffice, (await rader(noor, d1!, d1!)).get(d1!)!.revisjon)
    expect((await rader(noor, d1!, d1!)).get(d1!)?.serie).toBe(s.id)
    expect(unntak(await serien(s.id))).toEqual([])
    // Slettet, og lagt inn igjen.
    await sett('adminB', noor, d2!, null, (await rader(noor, d2!, d2!)).get(d2!)!.revisjon)
    expect(unntak(await serien(s.id))).toEqual([[d2, 'slettet']])
    await sett('adminB', noor, d2!, S_ID.homeOffice)
    expect((await rader(noor, d2!, d2!)).get(d2!)?.serie).toBe(s.id)
    expect(unntak(await serien(s.id))).toEqual([])
  })

  it('avviser en eldre revisjon uten å endre noe', async () => {
    const noor = id('Noor Aasen')
    const s = (await serier('arkitektB')).find((x) => x.medarbeider === noor)!
    const for_ = await forekomster(noor, s.id)
    expect(await svar('adminB', ENDRE, endreArgs({ id: s.id, revisjon: s.revisjon - 1 }, []))).toMatch(/^PT409 /)
    expect(await forekomster(noor, s.id)).toEqual(for_)
  })

  it('«Denne og alle fremtidige» med ny status: datoene før står, og takten (annenhver uke) og antallet står', async () => {
    const ida = id('Ida Strand')
    const start = neste(addDays(iDag, 1), 2)
    const regel = ukentlig([2], { type: 'antall', antall: 10 }, 2)
    const s = await lagre('adminB', ida, [del(start, regel)])
    const alle = await forekomster(ida, s.id)
    expect(alle).toHaveLength(10)
    const fra = alle[3]!
    const ny = await endre('adminB', s, [
      { ...del(start, regel), til: addDays(fra, -1) },
      { ...del(start, regel, { status: S_ID.research }), fra },
    ])
    expect(ny.deler).toHaveLength(2)
    expect(ny.siste).toBe(alle[9])
    const r = await rader(ida)
    expect([...r].filter(([, o]) => o.serie === s.id).map(([d, o]) => [d, o.status])).toEqual(alle.map((d, i) => [d, i < 3 ? S_ID.homeOffice : S_ID.research]))
    expect(await historikk(s.id)).toBe(2)
  })

  it('endring og stopp fra en eldre del gjelder også de senere delene, uten overlapp', async () => {
    const tobias = id('Tobias Lunde')
    const start = addDays(iDag, 1)
    const regel = ukentlig([2, 3])
    let s = await lagre('adminB', tobias, [del(start, regel)])
    const d = await forekomster(tobias, s.id)
    // To delinger: fra d[6] Forskning, fra d[10] Undervisning.
    s = await endre('adminB', s, [
      { ...del(start, regel), til: addDays(d[6]!, -1) },
      { ...del(start, regel, { status: S_ID.research }), fra: d[6]! },
    ])
    s = await endre('adminB', s, [
      { ...del(start, regel), til: addDays(d[6]!, -1) },
      { ...del(start, regel, { status: S_ID.research }), fra: d[6]!, til: addDays(d[10]!, -1) },
      { ...del(start, regel, { status: S_ID.teaching }), fra: d[10]! },
    ])
    expect(s.deler.map((x) => [x.fra, x.status])).toEqual([
      [start, S_ID.homeOffice],
      [d[6], S_ID.research],
      [d[10], S_ID.teaching],
    ])
    // Stopp fra d[3], i den eldste delen: ingenting fra d[3], heller ikke i de senere delene.
    s = await endre('adminB', s, [{ ...del(start, regel), til: addDays(d[3]!, -1) }])
    expect(s.deler).toEqual([{ ...del(start, regel), til: addDays(d[3]!, -1) }])
    expect(await forekomster(tobias, s.id)).toEqual(d.slice(0, 3))
    expect((await rader(tobias, d[3]!)).size).toBe(0)
    // Endre fra d[1] med ny status: én del til, ingen overlapp, slutter der serien sluttet.
    s = await endre('adminB', s, [
      { ...del(start, regel), til: addDays(d[1]!, -1) },
      { ...del(start, regel, { status: S_ID.timeOff }), fra: d[1]!, til: addDays(d[3]!, -1) },
    ])
    expect(s.siste).toBe(addDays(d[3]!, -1))
    expect([...(await rader(tobias))].map(([x, o]) => [x, o.status])).toEqual([
      [d[0], S_ID.homeOffice],
      [d[1], S_ID.timeOff],
      [d[2], S_ID.timeOff],
    ])
  })

  it('utelatte datoer står etter en endring, og det som sto der, røres ikke', async () => {
    const live = id('Live Rønning')
    const start = addDays(iDag, 1)
    const regel = ukentlig([3])
    const [, , x] = await datoer(start, regel, start, addDays(start, 30))
    await sett('adminB', live, x!, S_ID.vacation)
    const s = await lagre('adminB', live, [del(start, regel)], { utelat: [x!] })
    const ny = await endre('adminB', s, [del(start, regel, { merknad: 'Ny' })])
    expect(unntak(ny)).toEqual([[x, 'utelatt']])
    expect((await rader(live, x!, x!)).get(x!)).toMatchObject({ status: S_ID.vacation })
    expect((await rader(live, x!, x!)).get(x!)?.serie).toBeUndefined()
  })

  it('den 15. hver måned står den 15. når innholdet endres uten ny regel', async () => {
    const maja = id('Maja Holte')
    let start = addDays(iDag, 1)
    while (start.slice(8) !== '15') start = addDays(start, 1)
    const regel: Gjentakelse = { frekvens: 'maned', intervall: 1, manedsvalg: 'dato', slutt: { type: 'aldri' } }
    const s = await lagreUtenKonflikter('adminB', maja, [del(start, regel)])
    const alle = await forekomster(maja, s.id)
    expect(alle.length).toBeGreaterThan(5)
    const fra = alle[3]!
    await endre('adminB', s, [
      { ...del(start, regel), til: addDays(fra, -1) },
      { ...del(start, regel, { merknad: 'Endret' }), fra },
    ])
    const etter = await rader(maja)
    expect([...etter].filter(([, o]) => o.serie === s.id).every(([d]) => d.endsWith('-15'))).toBe(true)
    expect([...etter].filter(([d, o]) => o.serie === s.id && d >= fra).every(([, o]) => o.merknad === 'Endret')).toBe(true)
  })
})

describe('fritaket og låsen', () => {
  it('en forekomst med fritak eller lås slettes eller endres aldri av en serieendring, og ingenting nevner fritaket', async () => {
    const fredrik = id('Fredrik Solvik')
    const start = addDays(iDag, 1)
    const regel = ukentlig([2])
    const s = await lagre('adminB', fredrik, [del(start, regel, { status: S_ID.away })])
    const [d0, d1, d2] = await forekomster(fredrik, s.id)
    const r1 = (await rader(fredrik, d1!, d1!)).get(d1!)!
    await p.kall('arkitektB', 'select public.personal_sett_fritak($1, $2, $3, true, $4, $5)', [p.S, fredrik, d1, r1.revisjon, r1.fritak_revisjon])
    await p.somServer((tx) => tx.query('update personal.oppforinger set laast = true where medarbeider_id = $1 and dato = $2', [fredrik, d2]))
    // Vaktplanansvarlig (uten fritaksmyndighet) endrer hele serien til Hjemmekontor.
    const tekst = await svar('adminB', ENDRE, endreArgs((await serien(s.id))!, [del(start, regel, { status: S_ID.homeOffice })]))
    expect(tekst).toBe('lagret')
    const ny = (await serien(s.id))!
    expect(JSON.stringify(ny)).not.toMatch(/fritak/i)
    const r = await rader(fredrik)
    expect(r.get(d0!)).toMatchObject({ status: S_ID.homeOffice, serie: s.id })
    expect(r.get(d1!)).toMatchObject({ status: S_ID.away, fritak: true })
    expect(r.get(d1!)?.serie).toBeUndefined()
    expect(r.get(d2!)).toMatchObject({ status: S_ID.away, laast: true })
    expect(unntak(ny).filter(([d]) => d === d1 || d === d2)).toEqual([
      [d1, 'endret'],
      [d2, 'endret'],
    ])
    // Stopp hele serien: de to står fortsatt.
    await endre('adminB', ny, [])
    const etter = await rader(fredrik)
    expect([...etter.keys()]).toEqual([d1, d2])
    expect(etter.get(d1!)).toMatchObject({ fritak: true })
  })

  it('en forekomst som allerede stemmer, står med samme rad, revisjon og fritak når regelen endres', async () => {
    const henrik = id('Henrik Dahl')
    const start = neste(addDays(iDag, 1), 2)
    const s = await lagre('adminB', henrik, [del(start, ukentlig([2]), { status: S_ID.away })])
    const [, d1] = await forekomster(henrik, s.id)
    const r1 = (await rader(henrik, d1!, d1!)).get(d1!)!
    await p.kall('arkitektB', 'select public.personal_sett_fritak($1, $2, $3, true, $4, $5)', [p.S, henrik, d1, r1.revisjon, r1.fritak_revisjon])
    const for_ = (await rader(henrik, d1!, d1!)).get(d1!)!
    const ny = await endre('adminB', (await serien(s.id))!, [del(start, ukentlig([2, 4]), { status: S_ID.away })])
    const etter = (await rader(henrik, d1!, d1!)).get(d1!)!
    expect(etter).toEqual(for_)
    expect(etter.serie).toBe(s.id)
    expect((await forekomster(henrik, s.id)).length).toBeGreaterThan(80)
    await endre('adminB', ny, [])
  })
})

describe('horisonten og dekningen', () => {
  it('skriver forekomstene som kommer innenfor, og hopper over en opptatt dato uten å skrive over den, med ny serierevisjon', async () => {
    const sanna = id('Sanna Myhre')
    const s = await lagre('adminB', sanna, [del(addDays(iDag, 1), ukentlig([3]))])
    const alle = await forekomster(sanna, s.id)
    const grense = await tilbake(s.id, 100)
    const opptatt = alle.find((d) => d > grense)!
    await sett('adminB', sanna, opptatt, S_ID.vacation)
    const rev = (await serien(s.id))!.revisjon
    expect(await utvid()).toBeGreaterThanOrEqual(1)
    const etter = await rader(sanna)
    expect([...etter.keys()]).toEqual(alle)
    expect(etter.get(opptatt)).toMatchObject({ status: S_ID.vacation })
    expect(etter.get(opptatt)?.serie).toBeUndefined()
    const ny = (await serien(s.id))!
    expect(ny.unntak).toEqual([{ dato: opptatt, art: 'hoppet_over', grunn: 'Dagen har alt en registrering (Ferie).' }])
    expect(ny.revisjon).toBeGreaterThan(rev)
    // En ny kjøring endrer ingenting.
    expect(await utvid()).toBe(0)
  })

  it('er den samme i TypeScript og på serveren', () => {
    expect(horisont).toBe(addDays(iDag, SERIEHORISONT_DAGER))
  })

  it('dekningen flyttes frem før fordelingen uten å vente på pg_cron, også etter et døgnskifte; uten funksjonen er den null og ingenting skrives', async () => {
    const jonas = id('Jonas Vik')
    const s = (await serier('arkitektB')).find((x) => x.medarbeider === jonas)!
    const for_ = await forekomster(jonas, s.id)
    // Som etter et døgnskifte uten pg_cron: den siste dagen mangler.
    const grense = await tilbake(s.id, 30)
    expect((await p.kall<{ dekning: string | null }>('adminB', DEKNING, [p.S])).dekning).toBe(horisont)
    expect(await forekomster(jonas, s.id)).toEqual(for_)
    expect(await svar('vanligB', DEKNING, [p.S])).toMatch(/^42501 /)
    // Funksjonen av: ingen utvidelse og ingen grense for fordelingen.
    await tilbake(s.id, 30)
    try {
      await bryter('personal-gjentakelser', 'av')
      expect(await p.kall('adminB', DEKNING, [p.S])).toEqual({ dekning: null })
      expect(await utvid()).toBe(0)
      expect(await forekomster(jonas, s.id, addDays(grense, 1))).toEqual([])
    } finally {
      await bryter('personal-gjentakelser', 'på')
    }
    expect(await utvid()).toBeGreaterThanOrEqual(1)
    expect(await forekomster(jonas, s.id)).toEqual(for_)
  })

  it('kalendersvaret viser serien bare for den som har funksjonen', async () => {
    const jonas = id('Jonas Vik')
    const s = (await serier('arkitektB')).find((x) => x.medarbeider === jonas)!
    const dag = (await forekomster(jonas, s.id))[0]!
    try {
      await bryter('personal-gjentakelser', 'utprøving')
      expect((await rader(jonas, dag, dag, 'arkitektB')).get(dag)?.serie).toBe(s.id)
      const kollega = (await rader(jonas, dag, dag, 'vanligB')).get(dag)!
      expect(kollega).toMatchObject({ status: S_ID.homeOffice })
      expect(kollega.serie).toBeUndefined()
    } finally {
      await bryter('personal-gjentakelser', 'på')
    }
  })
})

describe('kladden', () => {
  it('en serie på en dag med kladdevakt gir konflikt i kladden uten å røpe den, og publiseringen avvises', async () => {
    const alma = id('Alma Berg')
    const start = neste(addDays(iDag, 14), 3)
    await settPublisertTil(p, iDag)
    try {
      await p.kall('adminB', 'select public.personal_endre_kladd($1, $2)', [
        p.S,
        JSON.stringify([{ medarbeider: alma, dato: start, revisjon: null, erstatter_revisjon: null, status: S_ID.duty1 }]),
      ])
      // Kollegaen (Alma, med «Vis som») lager sin egen serie: statusen går foran kladden.
      const s = await lagre('vanligB', alma, [del(start, ukentlig([3], { type: 'antall', antall: 2 }), { status: S_ID.research })])
      expect(JSON.stringify(s)).not.toMatch(/kladd|vakt/i)
      const k = await p.kall<{ kladd: { revisjon: number; celler: { medarbeider: string; konflikt: boolean }[] } }>('adminB', 'select public.personal_kladd($1)', [p.S])
      expect(k.kladd.celler.map((c) => [c.medarbeider, c.konflikt])).toEqual([[alma, true]])
      expect(await svar('adminB', 'select public.personal_publiser_kladd($1, $2, $3)', [p.S, k.kladd.revisjon, 0])).toMatch(/^22023 1 vakt i kladden er i konflikt/)
      await p.kall('adminB', 'select public.personal_avbryt_kladd($1, $2)', [p.S, k.kladd.revisjon])
      await endre('vanligB', s, [])
    } finally {
      await settPublisertTil(p, ALT_PUBLISERT)
    }
  })
})

describe('kollegaen', () => {
  it('lager og stopper bare egne serier, og ingen ny forekomst etter egne sperrer', async () => {
    const alma = id('Alma Berg')
    const start = neste(addDays(iDag, 40), 2)
    const s = await lagre('vanligB', alma, [del(start, ukentlig([2], { type: 'antall', antall: 3 }))])
    expect(await forekomster(alma, s.id)).toHaveLength(3)
    const annen = (await serier('arkitektB')).find((x) => x.medarbeider === id('Jonas Vik'))!
    expect(await svar('vanligB', ENDRE, endreArgs(annen, []))).toBe('42501 Du kan bare endre dine egne statuser.')
    expect((await serier('vanligB')).every((x) => x.medarbeider === alma)).toBe(true)
    await endre('vanligB', s, [])
    expect(await forekomster(alma, s.id)).toEqual([])
  })
})

describe('medlemskapet og en ferdig serie', () => {
  it('et avsluttet medlemskap avslutter seriene samme dag, og en ny innmelding gjenopptar dem ikke', async () => {
    // Bare medarbeidere med konto har medlemskap, og bare utenfor testmiljøene:
    // et eget syntetisk fagmiljø R med en syntetisk godkjenning i testdatabasen.
    const ny = (brukernavn: string, fornavn: string) => opprettBruker(p.db, { brukernavn, fornavn, etternavn: 'Testesen', rolle: 'user' })
    const adminR = await ny('test.serieadminr', 'Ada')
    const R = await opprettFagmiljo(p.db, { nokkel: 'test-serier-r', navn: 'Fagmiljø R', administrator: adminR })
    const kollega = await ny('test.seriekollegar', 'Kari')
    await opprettMedlem(p.db, kollega, R, { primaer: true })
    for (const f of ['personal', 'personal-gjentakelser']) {
      await p.somServer((tx) =>
        tx.query(`insert into public.funksjonsgodkjenninger (funksjon, fagmiljo_id, grunnlag) values ($1, $2, 'Syntetisk godkjenning i testen')`, [f, R]),
      )
      await p.kall('systemarkitekt', `select public.sett_funksjonsbryter($1, $2, 'på', 'I testen')`, [f, R])
    }
    await p.kall(adminR, 'select public.personal_lagre_oppsett($1, $2, null)', [
      R,
      JSON.stringify({ enhet: { timeZone: 'Europe/Oslo', workYearStartMonth: 1, hideWeekendsByDefault: false }, regler: PILOT }),
    ])
    const server = <T,>(sql: string, args: unknown[]) => p.somServer(async (tx) => (await tx.query<T>(sql, args)).rows)
    const m = (await server<{ id: string }>('select id from personal.medarbeidere where fagmiljo_id = $1 and bruker_id = $2', [R, kollega]))[0]!.id
    const etterIDag = async () =>
      (await server<{ n: number }>('select count(*)::int as n from personal.oppforinger where medarbeider_id = $1 and dato > $2', [m, iDag]))[0]!.n

    const { serie: s } = await p.kall<{ serie: Serie }>(adminR, LAGRE, [R, m, JSON.stringify([del(addDays(iDag, 1), ukentlig([3]), { merknad: 'Fast' })]), null, null])
    expect(await etterIDag()).toBeGreaterThan(40)
    await avsluttMedlemskap(p.db, kollega, R)
    expect(await etterIDag()).toBe(0)
    expect((await p.kall<Serie[]>(adminR, 'select public.personal_statusserier($1)', [R])).map((x) => x.id)).toEqual([])
    // Serien skulle begynne i morgen: ingen del står igjen, og den er ferdig.
    expect(await server('select til::text from personal.statusseriedeler where serie_id = $1', [s.id])).toEqual([])
    expect(await server("select siste < $2::date as ferdig from personal.statusserier where id = $1", [s.id, iDag])).toEqual([{ ferdig: true }])
    expect(await server('select * from personal.statusserieunntak where serie_id = $1', [s.id])).toEqual([])
    // Ny innmelding: medarbeideren er aktiv igjen, men serien er avsluttet og utvides ikke.
    await opprettMedlem(p.db, kollega, R, { primaer: true })
    expect(await server('select count(*)::int as n from personal.medarbeiderperioder where medarbeider_id = $1 and til is null', [m])).toEqual([{ n: 1 }])
    await p.somServer((tx) => tx.query('select personal.utvid_statusserier($1)', [R]))
    expect(await etterIDag()).toBe(0)
  })

  it('en serie med sluttdato har den siste datoen, er ute av listen når den er passert, og utvides ikke', async () => {
    const emil = id('Emil Østby')
    const start = neste(addDays(iDag, 100), 4)
    const regel = ukentlig([4], { type: 'dato', dato: addDays(start, 20) })
    const s = await lagre('adminB', emil, [del(start, regel)])
    expect(s.siste).toBe(addDays(start, 14))
    await p.somServer((tx) => tx.query('update personal.statusserier set siste = $2 where id = $1', [s.id, addDays(iDag, -1)]))
    expect(await serien(s.id)).toBeUndefined()
    await tilbake(s.id, 400)
    expect(await utvid()).toBe(0)
  })
})

describe('skjermingen', () => {
  it('gir «Finnes ikke» når funksjonen er av, og ved utprøving bare systemarkitektene', async () => {
    const args = lagreArgs(id('Alma Berg'), [del(addDays(iDag, 3), ukentlig([2]))])
    try {
      await bryter('personal-gjentakelser', 'utprøving')
      for (const person of ['vanligB', 'adminB'] as const) {
        expect(await svar(person, LAGRE, args), person).toBe('P0002 Finnes ikke.')
        expect(await svar(person, 'select public.personal_statusserier($1)', [p.S]), person).toBe('P0002 Finnes ikke.')
      }
      expect(await svar('arkitektB', 'select public.personal_statusserier($1)', [p.S])).toBe('lagret')
      await bryter('personal-gjentakelser', 'av')
      expect(await svar('arkitektB', 'select public.personal_statusserier($1)', [p.S])).toBe('P0002 Finnes ikke.')
    } finally {
      await bryter('personal-gjentakelser', 'på')
    }
    // Utenfor fagmiljøet: som for kalenderen ellers.
    for (const person of ['vanligA', 'adminA'] as const) expect(await svar(person, LAGRE, args), person).toMatch(/^P0002 /)
    expect(await svar('utenMedlemskap', LAGRE, args)).toMatch(/^42501 /)
  })
})

describe('reglene for hva som kan gjentas', () => {
  it('er de samme i TypeScript og på serveren for hver status i oppsettet', async () => {
    const g = await grunnlag(p, 'arkitektB')
    const regler = g.regelsett.at(-1)! as unknown as RuleSet
    const { rows } = await p.db.query<{ id: string; kan: boolean }>(
      `select s ->> 'id' as id, personal.kan_gjentas($1::jsonb, s ->> 'id') as kan from jsonb_array_elements($1::jsonb -> 'statuses') s`,
      [JSON.stringify(regler)],
    )
    expect(rows.length).toBeGreaterThan(5)
    for (const r of rows) expect(r.kan, r.id).toBe(kanGjentas(regler, r.id))
    expect(rows.find((r) => r.id === S_ID.duty1)?.kan).toBe(false)
    expect(rows.find((r) => r.id === S_ID.homeOffice)?.kan).toBe(true)
  })
})
