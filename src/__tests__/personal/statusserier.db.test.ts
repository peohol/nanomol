/**
 * Gjentakende medarbeiderstatuser på serveren (#701, A2,
 * docs/personal-aktiviteter.md §2.3 og §9.3–9.4, docs/personal-database.md,
 * «Gjentakende statuser»): forekomstene som vanlige registreringer til
 * horisonten, konfliktene som velges bort, kilden som eneste uttrykkelige
 * tilknytning, «Bare denne dagen» og angringen av den, «Denne og alle fremtidige»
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
import { endreFra, forsteForekomst, heleFra, kanGjentas, serieendringFra, SERIEHORISONT_DAGER, type Seriedel, type Serieunntak } from '@delt/personal/statusserier'
import type { RuleSet } from '@delt/personal/types'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { avsluttMedlemskap, opprettFagmiljo, opprettMedlem, type Person } from '../hjelp/persongalleri'
import { opprettBruker } from '../hjelp/testdatabase'
import { arbeidsdag } from './arbeidsdager'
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
const ENDRE = 'select public.personal_endre_statusserie($1, $2, $3, $4, $5, $6, $7)'
const GJENOPPRETT = 'select public.personal_gjenopprett_serieforekomst($1, $2, $3, $4)'
const DEKNING = 'select public.personal_seriedekning($1)'

/**
 * Også på fridager, så en helligdag aldri gir et annet utfall enn regelen sier (docs/testing.md,
 * «Datoene i testene»); at en gjentakelse ellers hopper over fridagene, prøves i `gjentakelser.fridager.db.test.ts`.
 */
const ukentlig = (ukedager: number[], slutt: Gjentakelse['slutt'] = { type: 'aldri' }, intervall = 1): Gjentakelse => ({ frekvens: 'uke', intervall, ukedager, fridager: true, slutt })
const del = (fra: string, regel: Gjentakelse, innhold: Partial<Seriedel> = {}): Seriedel => ({ fra, anker: fra, status: S_ID.homeOffice, regel, ...innhold })
const json = (v: unknown) => (v === null || v === undefined ? null : JSON.stringify(v))

interface Valg {
  kilde?: { dato: string; revisjon?: number; frigi?: boolean } | null
  utelat?: string[] | null
  /** Unntakene fra i dag serien skal ha, med dato og art (angre og gjør om). */
  unntak?: { dato: string; art: string }[] | null
}
const lagreArgs = (medarbeider: string, deler: Seriedel[], v: Valg = {}) => [p.S, medarbeider, JSON.stringify(deler), json(v.kilde), json(v.utelat)]
const endreArgs = (s: Pick<Serie, 'id' | 'revisjon'>, deler: Seriedel[], v: Valg = {}) => [p.S, s.id, s.revisjon, JSON.stringify(deler), json(v.kilde), json(v.utelat), json(v.unntak)]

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
/** Unntakene slik angre og gjør om sender dem. */
const valgte = (s: Serie) => s.unntak.map(({ dato, art }) => ({ dato, art }))
const historikk = async (sid: string) =>
  (await p.somServer((tx) => tx.query<{ n: number }>('select count(*)::int as n from personal.statusseriehistorikk where serie_id = $1', [sid]))).rows[0]!.n
/** Hendelsene i revisjonssporet, eldst først. */
const hendelser = async (sid: string) =>
  (
    await p.somServer((tx) =>
      tx.query<{ hendelse: string; dato: string | null }>(
        `select hendelse, to_char(dato, 'YYYY-MM-DD') as dato from personal.statusseriehistorikk where serie_id = $1 order by revisjon`,
        [sid],
      ),
    )
  ).rows.map((r) => (r.dato ? `${r.hendelse} ${r.dato}` : r.hendelse))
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

/** Avtrykket av grunnlaget for et forslag i tidsrommet, og seriedekningen i det (som tjenesterollen for `bruker`). */
async function avtrykk(fra: string, til: string, f = p.S, bruker = p.id('adminB')) {
  const r = await p.somServer((tx) =>
    tx.query<{ g: { avtrykk: string; forslagsgrunnlag: { seriedekning?: string } } }>('select public.personal_fordelingsgrunnlag($1, $2, $3, $4) as g', [f, bruker, fra, til]),
  )
  const g = r.rows[0]!.g
  return { a: g.avtrykk, seriedekning: g.forslagsgrunnlag.seriedekning }
}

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
  it('«Bare denne dagen»: en forekomst som endres eller slettes i kalenderen, løsrives med ny serierevisjon, og knyttes bare uttrykkelig til igjen', async () => {
    const noor = id('Noor Aasen')
    const start = addDays(iDag, 1)
    const s = await lagre('adminB', noor, [del(start, ukentlig([3]))])
    const [, d1, d2] = await forekomster(noor, s.id)
    const celle = async (d: string) => (await rader(noor, d, d)).get(d)!
    await sett('adminB', noor, d1!, S_ID.research, (await celle(d1!)).revisjon)
    const etterEndring = (await serien(s.id))!
    expect(unntak(etterEndring)).toEqual([[d1, 'endret']])
    expect(etterEndring.revisjon).toBeGreaterThan(s.revisjon)
    expect((await celle(d1!)).serie).toBeUndefined()
    // Seriens innhold igjen i en vanlig endring: cellen står som en vanlig registrering, og unntaket står.
    await sett('adminB', noor, d1!, S_ID.homeOffice, (await celle(d1!)).revisjon)
    expect((await celle(d1!)).serie).toBeUndefined()
    expect(unntak(await serien(s.id))).toEqual([[d1, 'endret']])
    // Slettet, og en ny, lik registrering: heller ikke den blir en forekomst av seg selv.
    await sett('adminB', noor, d2!, null, (await celle(d2!)).revisjon)
    await sett('adminB', noor, d2!, S_ID.homeOffice)
    expect((await celle(d2!)).serie).toBeUndefined()
    expect(unntak(await serien(s.id))).toEqual([
      [d1, 'endret'],
      [d2, 'slettet'],
    ])
    // Angre av «Bare denne dagen» knytter den til igjen, uttrykkelig og med revisjonen cellen fikk.
    const r1 = await celle(d1!)
    expect(await svar('adminB', GJENOPPRETT, [p.S, s.id, d1, r1.revisjon - 1])).toMatch(/^PT409 /)
    expect(await svar('vanligB', GJENOPPRETT, [p.S, s.id, d1, r1.revisjon])).toBe('42501 Du kan bare endre dine egne statuser.')
    const svaret = await p.kall<{ oppforinger: { dato: string; oppforing: Rad }[]; serie: Serie }>('adminB', GJENOPPRETT, [p.S, s.id, d1, r1.revisjon])
    expect(svaret.oppforinger.map((o) => [o.dato, o.oppforing.serie, o.oppforing.id])).toEqual([[d1, s.id, r1.id]])
    expect(unntak(svaret.serie)).toEqual([[d2, 'slettet']])
    // Et annet innhold, eller en dato som ikke er et slikt unntak, knyttes ikke til.
    await sett('adminB', noor, d2!, S_ID.research, (await celle(d2!)).revisjon)
    expect(await svar('adminB', GJENOPPRETT, [p.S, s.id, d2, (await celle(d2!)).revisjon])).toBe('22023 Datoen kan ikke knyttes til gjentakelsen igjen.')
    expect(await svar('adminB', GJENOPPRETT, [p.S, s.id, d1, (await celle(d1!)).revisjon])).toBe('22023 Datoen kan ikke knyttes til gjentakelsen igjen.')
    // Hver revisjon har sin rad i revisjonssporet, og seriens revisjon er den siste.
    expect(await hendelser(s.id)).toEqual(['endring', `unntak ${d1}`, `unntak ${d2}`, `gjenopprettet ${d1}`])
    const naa = (await serien(s.id))!
    expect(naa.revisjon).toBe(svaret.serie.revisjon)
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
    // Den siste datoen er den siste forekomsten før d[3], ikke dagen før (#774).
    expect(s.siste).toBe(d[2])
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

describe('angre og gjør om', () => {
  it('opprett fra en celle → angre → gjør om: kilden står som før, og blir forekomsten igjen', async () => {
    const live = id('Live Rønning')
    const start = neste(addDays(iDag, 120), 2)
    await sett('adminB', live, start, S_ID.research, null, { merknad: 'Kilde' })
    const celle = (await rader(live, start, start)).get(start)!
    const deler = [del(start, ukentlig([2], { type: 'antall', antall: 3 }), { status: S_ID.research, merknad: 'Kilde' })]
    const s = await lagre('adminB', live, deler, { kilde: { dato: start, revisjon: celle.revisjon } })
    const alle = await forekomster(live, s.id)
    expect(alle).toHaveLength(3)
    // Angre: den forrige listen (ingen) og de forrige unntakene (ingen), og kilden gis tilbake (#752). Den står
    // som den vanlige registreringen den var, ikke slettet.
    const angret = await endre('adminB', s, [], { unntak: [], kilde: { dato: start, frigi: true } })
    expect(await forekomster(live, s.id)).toEqual([])
    const etterAngre = (await rader(live, start, addDays(start, 30))).get(start)!
    expect(etterAngre).toMatchObject({ id: celle.id, status: S_ID.research, merknad: 'Kilde' })
    expect(etterAngre.serie).toBeUndefined()
    // Gjør om, uten kilde: serien kjenner sin egen kilde, så ingen konflikt.
    const gjort = await endre('adminB', angret, deler, { unntak: [] })
    expect(await forekomster(live, s.id)).toEqual(alle)
    expect((await rader(live, start, start)).get(start)).toMatchObject({ id: celle.id, serie: s.id })
    expect(unntak(gjort)).toEqual([])
    // En sletting av hele serien er noe annet: den fjerner også den første forekomsten (#752).
    await endre('adminB', gjort, [])
    expect((await rader(live, start, start)).get(start)).toBeUndefined()
  })

  it('en endring med konflikter → angre → gjør om: unntakene blir som før og etter, med art og grunn, uten nye konflikter', async () => {
    const tobias = id('Tobias Lunde')
    const start = neste(addDays(iDag, 200), 1)
    const lagret = await lagre('adminB', tobias, [del(start, ukentlig([1], { type: 'antall', antall: 4 }))])
    const alle = await forekomster(tobias, lagret.id)
    // Den siste mandagen er slettet i kalenderen («Bare denne dagen»): et unntak som står gjennom alt.
    const slettet = alle[3]!
    await sett('adminB', tobias, slettet, null, (await rader(tobias, slettet, slettet)).get(slettet)!.revisjon)
    const s = (await serien(lagret.id))!
    const mandager = await forekomster(tobias, s.id)
    // En ny regel (mandag og onsdag) møter en opptatt onsdag.
    const onsdag = addDays(mandager[1]!, 2)
    await sett('adminB', tobias, onsdag, S_ID.vacation)
    const ny = [del(start, ukentlig([1, 3], { type: 'antall', antall: 8 }))]
    const f = await p.feil('adminB', ENDRE, endreArgs(s, ny))
    expect(konflikterFra(f?.detail).map((k) => k.dato)).toEqual([onsdag])
    const etter = await endre('adminB', s, ny, { utelat: [onsdag] })
    expect(unntak(etter)).toEqual([[onsdag, 'utelatt'], [slettet, 'slettet']].sort())
    const grunn = etter.unntak.find((u) => u.dato === onsdag)?.grunn
    expect(grunn).toMatch(/Ferie/)
    // Angre med den forrige listen og de forrige unntakene: som før, og ingen utelatt onsdag står igjen.
    const angret = await endre('adminB', etter, s.deler, { unntak: valgte(s) })
    expect(unntak(angret)).toEqual([[slettet, 'slettet']])
    expect(await forekomster(tobias, s.id)).toEqual(mandager)
    // Gjør om med listen og unntakene etter: onsdagen er valgt bort igjen, med den samme grunnen, uten konflikt.
    const gjort = await endre('adminB', angret, ny, { unntak: valgte(etter) })
    expect(gjort.unntak).toEqual(etter.unntak)
    expect((await rader(tobias, onsdag, onsdag)).get(onsdag)).toMatchObject({ status: S_ID.vacation })
    expect((await rader(tobias, slettet, slettet)).get(slettet)).toBeUndefined()
    expect(await hendelser(s.id)).toEqual(['endring', `unntak ${slettet}`, 'endring', 'endring', 'endring'])
    await endre('adminB', gjort, [])
  })


  it('en låst forekomst serien løsrev, knyttes til igjen når endringen angres', async () => {
    const henrik = id('Henrik Dahl')
    const start = neste(addDays(iDag, 250), 4)
    const s = await lagre('adminB', henrik, [del(start, ukentlig([4], { type: 'antall', antall: 3 }), { status: S_ID.away })])
    const [, d1] = await forekomster(henrik, s.id)
    await p.somServer((tx) => tx.query('update personal.oppforinger set laast = true where medarbeider_id = $1 and dato = $2', [henrik, d1]))
    const etter = await endre('adminB', (await serien(s.id))!, [del(start, ukentlig([4], { type: 'antall', antall: 3 }), { status: S_ID.away, merknad: 'Ny' })])
    expect(unntak(etter)).toEqual([[d1, 'endret']])
    const angret = await endre('adminB', etter, s.deler, { unntak: [] })
    expect(unntak(angret)).toEqual([])
    const r = (await rader(henrik, d1!, d1!)).get(d1!)!
    expect(r).toMatchObject({ serie: s.id, laast: true })
    // Gjør om: den samme raden løsrives igjen, med arten og uten ny merknad.
    const gjort = await endre('adminB', angret, etter.deler, { unntak: valgte(etter) })
    expect(gjort.unntak).toEqual(etter.unntak)
    const loesrevet = (await rader(henrik, d1!, d1!)).get(d1!)!
    expect(loesrevet).toMatchObject({ id: r.id, laast: true })
    expect([loesrevet.serie, loesrevet.merknad]).toEqual([undefined, undefined])
    const igjen = await endre('adminB', gjort, s.deler, { unntak: [] })
    const knyttet = (await rader(henrik, d1!, d1!)).get(d1!)!
    expect(knyttet).toMatchObject({ id: r.id, serie: s.id })
    // Planleggeren tar av låsen og gir et fritak uten å endre innholdet: serien får ingen ny revisjon.
    await p.somServer((tx) => tx.query('update personal.oppforinger set laast = false where medarbeider_id = $1 and dato = $2', [henrik, d1]))
    const ulaast = (await rader(henrik, d1!, d1!, 'arkitektB')).get(d1!)!
    await p.kall('arkitektB', 'select public.personal_sett_fritak($1, $2, $3, true, $4, $5)', [p.S, henrik, d1, ulaast.revisjon, ulaast.fritak_revisjon])
    expect((await serien(s.id))!.revisjon).toBe(igjen.revisjon)
    // Gjør om igjen: den ulåste raden med fritaket løsrives og står, og unntaket peker på den.
    const gjortIgjen = await endre('adminB', igjen, etter.deler, { unntak: valgte(etter) })
    expect(gjortIgjen.unntak).toEqual(etter.unntak)
    const staar = (await rader(henrik, d1!, d1!, 'arkitektB')).get(d1!)!
    expect(staar).toMatchObject({ id: r.id, fritak: true })
    expect([staar.laast, staar.serie, staar.merknad]).toEqual([undefined, undefined, undefined])
    const pekerPaa = await p.somServer((tx) => tx.query<{ oppforing: string }>('select oppforing from personal.statusserieunntak where serie_id = $1 and dato = $2', [s.id, d1]))
    expect(pekerPaa.rows.map((x) => x.oppforing)).toEqual([r.id])
    // Angre knytter den til igjen; en endring av cellen før neste gjør om gir serien ny revisjon, så gjør om avvises og cellen står.
    const tredje = await endre('adminB', gjortIgjen, s.deler, { unntak: [] })
    const igjenKnyttet = (await rader(henrik, d1!, d1!)).get(d1!)!
    expect(igjenKnyttet).toMatchObject({ id: r.id, serie: s.id })
    await sett('adminB', henrik, d1!, S_ID.away, igjenKnyttet.revisjon, { merknad: 'Senere' })
    expect(await svar('adminB', ENDRE, endreArgs(tredje, etter.deler, { unntak: valgte(etter) }))).toMatch(/^PT409 /)
    expect((await rader(henrik, d1!, d1!)).get(d1!)).toMatchObject({ id: r.id, merknad: 'Senere' })
    await endre('adminB', (await serien(s.id))!, [])
    await sett('adminB', henrik, d1!, null, (await rader(henrik, d1!, d1!)).get(d1!)!.revisjon)
  })

  it('angre og gjør om gir et hoppet over-unntak tilbake som det var, både ved fortsatt konflikt og når cellen er blitt ledig', async () => {
    const live = id('Live Rønning')
    const regel = ukentlig([5])
    const start = neste(addDays(horisont, -60), 5)
    const lagret = await lagre('adminB', live, [del(start, regel)])
    // Utvidelsen møter en opptatt fredag og hopper over den.
    const grense = await tilbake(lagret.id, 20)
    const d = (await datoer(start, regel, addDays(grense, 1), horisont))[0]!
    await sett('adminB', live, d, S_ID.vacation)
    await utvid()
    const s = (await serien(lagret.id))!
    expect(unntak(s)).toEqual([[d, 'hoppet_over']])
    const grunn = s.unntak[0]!.grunn
    expect(grunn).toMatch(/Ferie/)
    // En vanlig endring vurderer datoen på nytt: konflikt, og brukeren velger den bort.
    const ny = [del(start, regel, { merknad: 'Ny' })]
    expect(konflikterFra((await p.feil('adminB', ENDRE, endreArgs(s, ny)))?.detail).map((k) => k.dato)).toEqual([d])
    const etter = await endre('adminB', s, ny, { utelat: [d] })
    expect(unntak(etter)).toEqual([[d, 'utelatt']])
    // Angre: hoppet over igjen, med den samme grunnen; gjør om: utelatt igjen.
    const angret = await endre('adminB', etter, s.deler, { unntak: valgte(s) })
    expect(angret.unntak).toEqual(s.unntak)
    const gjort = await endre('adminB', angret, ny, { unntak: valgte(etter) })
    expect(gjort.unntak).toEqual(etter.unntak)
    // Cellen blir ledig; angre gir fortsatt unntaket tilbake, og ingen forekomst skrives der.
    await sett('adminB', live, d, null, (await rader(live, d, d)).get(d)!.revisjon)
    const angretIgjen = await endre('adminB', gjort, s.deler, { unntak: valgte(s) })
    expect(angretIgjen.unntak).toEqual(s.unntak)
    expect((await rader(live, d, d)).get(d)).toBeUndefined()
    // En vanlig endring etterpå vurderer datoen på nytt og skriver forekomsten.
    const vanlig = await endre('adminB', angretIgjen, ny)
    expect(unntak(vanlig)).toEqual([])
    expect((await rader(live, d, d)).get(d)).toMatchObject({ serie: s.id, merknad: 'Ny' })
    await endre('adminB', vanlig, [])
  })
})

describe('den første forekomsten (#752)', () => {
  /** Ny serie fra en celle med statusen (og merknaden), som når brukeren gjør en status gjentakende. */
  async function fraCelle(medarbeider: string, start: string, regel: Gjentakelse, innhold: Partial<Seriedel> = {}) {
    await sett('adminB', medarbeider, start, innhold.status ?? S_ID.homeOffice, null, innhold.merknad ? { merknad: innhold.merknad } : {})
    const celle = (await rader(medarbeider, start, start)).get(start)!
    const s = await lagre('adminB', medarbeider, [del(start, regel, innhold)], { kilde: { dato: start, revisjon: celle.revisjon } })
    expect((await rader(medarbeider, start, start)).get(start)).toMatchObject({ id: celle.id, serie: s.id })
    return { s, celle }
  }
  /** Slik klienten sletter: «Denne og alle fremtidige» fra datoen, eller «Hele gjentakelsen» fra den første datoen fra i dag. */
  const slettFra = (person: Person | string, s: Serie, fra: string) => endre(person, s, endreFra(s.deler, fra, null))
  const slettHele = (person: Person | string, s: Serie) => slettFra(person, s, heleFra(s, iDag))

  it('«Hele gjentakelsen» sletter også den første forekomsten, fra den og fra en senere; «Denne og alle fremtidige» lar de tidligere stå', async () => {
    const ingrid = id('Ingrid Falk')
    const start = neste(addDays(iDag, 20), 2)
    const { s, celle } = await fraCelle(ingrid, start, ukentlig([2], { type: 'antall', antall: 4 }), { merknad: 'Fast' })
    const alle = await forekomster(ingrid, s.id)
    expect(alle).toHaveLength(4)
    // Denne og alle fremtidige fra den tredje: de to første står, den første fortsatt som forekomst.
    const kortere = await slettFra('adminB', s, alle[2]!)
    expect(await forekomster(ingrid, s.id)).toEqual(alle.slice(0, 2))
    expect((await rader(ingrid, start, start)).get(start)).toMatchObject({ id: celle.id, serie: s.id, merknad: 'Fast' })
    // Hele gjentakelsen, åpnet fra den andre forekomsten: også den første fjernes, og ingen unntak står igjen.
    const tom = await slettHele('adminB', kortere)
    expect(await rader(ingrid, start, addDays(start, 30))).toEqual(new Map())
    expect(unntak(tom)).toEqual([])
    expect(tom.deler).toEqual([])
    // Rett fra den første: det samme.
    const neste_ = neste(addDays(iDag, 50), 2)
    const andre = await fraCelle(ingrid, neste_, ukentlig([2], { type: 'antall', antall: 2 }))
    await slettHele('adminB', andre.s)
    expect(await rader(ingrid, neste_, addDays(neste_, 14))).toEqual(new Map())
  })

  it('en ny serie må ta med datoen den lages fra: en regel som hopper over den, avvises, og cellen står', async () => {
    const ingrid = id('Ingrid Falk')
    const onsdag = neste(addDays(iDag, 230), 3)
    await sett('adminB', ingrid, onsdag, S_ID.homeOffice)
    const celle = (await rader(ingrid, onsdag, onsdag)).get(onsdag)!
    const for_ = (await serier('arkitektB')).length
    const args = lagreArgs(ingrid, [del(onsdag, ukentlig([2]))], { kilde: { dato: onsdag, revisjon: celle.revisjon } })
    expect(await svar('adminB', LAGRE, args)).toBe('22023 Gjentakelsen må ta med datoen den lages fra.')
    expect((await serier('arkitektB')).length).toBe(for_)
    expect([...(await rader(ingrid, onsdag, addDays(onsdag, 14))).values()]).toEqual([celle])
    await sett('adminB', ingrid, onsdag, null, celle.revisjon)
  })

  it('«Gjentas ikke» for hele serien når den første datoen er slettet: den første faktiske forekomsten står, unntaket også', async () => {
    const ingrid = id('Ingrid Falk')
    const start = neste(addDays(iDag, 260), 2)
    const { s } = await fraCelle(ingrid, start, ukentlig([2], { type: 'antall', antall: 4 }))
    const alle = await forekomster(ingrid, s.id)
    await sett('adminB', ingrid, start, null, (await rader(ingrid, start, start)).get(start)!.revisjon)
    const uten = (await serien(s.id))!
    expect(unntak(uten)).toEqual([[start, 'slettet']])
    // Klienten regner fra den første datoen som faktisk har en forekomst, som teksten i valget.
    const forste = forsteForekomst(uten, iDag)!
    expect([forste, heleFra(uten, iDag)]).toEqual([alle[1], start])
    const stoppet = await endre('adminB', uten, endreFra(uten.deler, addDays(forste, 1), null))
    expect(await forekomster(ingrid, s.id)).toEqual([alle[1]])
    expect(unntak(stoppet)).toEqual([[start, 'slettet']])
    await slettFra('adminB', stoppet, forste)
  })

  it('en første dato som ble hoppet over og siden er blitt ledig, kommer ikke tilbake ved sletting eller stopp av hele serien, eller ved stopp fra en senere dato', async () => {
    const ingrid = id('Ingrid Falk')
    /** En serie der den første datoen ble hoppet over (som ved utvidelsen), og så er blitt ledig. */
    async function medHoppetOver(start: string) {
      const s = await lagre('adminB', ingrid, [del(start, ukentlig([2], { type: 'antall', antall: 4 }))])
      await p.somServer(async (tx) => {
        await tx.query(`select set_config('personal.serieoperasjon', 'ja', true)`)
        await tx.query('delete from personal.oppforinger where serie = $1 and dato = $2::date', [s.id, start])
        await tx.query(`insert into personal.statusserieunntak (serie_id, dato, art, grunn) values ($1, $2::date, 'hoppet_over', 'Opptatt da')`, [s.id, start])
      })
      const serie = (await serien(s.id))!
      expect(unntak(serie)).toEqual([[start, 'hoppet_over']])
      return { serie, alle: await forekomster(ingrid, s.id) }
    }
    const kommando = (serie: Serie, a: Omit<Parameters<typeof serieendringFra>[1], 'iDag'>) => {
      const e = serieendringFra({ deler: serie.deler, unntak: serie.unntak as Serieunntak[] }, { ...a, iDag })
      return endre('adminB', serie, e.deler, { unntak: e.unntak })
    }
    // Sletting av hele serien: ingenting står igjen, og ingen ny status på den ledige datoen.
    const a = neste(addDays(iDag, 285), 2)
    const en = await medHoppetOver(a)
    expect(en.alle[0]).toBe(addDays(a, 7))
    const slettet = await kommando(en.serie, { omfang: 'hele', dato: en.alle[1]!, handling: 'slette' })
    expect(await rader(ingrid, a, addDays(a, 35))).toEqual(new Map())
    expect(unntak(slettet)).toEqual([])
    // «Gjentas ikke» for hele serien: bare den første faktiske forekomsten står.
    const b = neste(addDays(iDag, 310), 2)
    const to = await medHoppetOver(b)
    await kommando(to.serie, { omfang: 'hele', dato: to.alle[1]!, handling: 'endre', regel: null })
    expect([...(await rader(ingrid, b, addDays(b, 35))).keys()]).toEqual([addDays(b, 7)])
    // Stopp fra en senere dato: den som ble hoppet over, står som hoppet over.
    const c = neste(addDays(iDag, 335), 2)
    const tre = await medHoppetOver(c)
    const stoppet = await kommando(tre.serie, { omfang: 'fremtidige', dato: tre.alle[1]!, handling: 'endre', regel: null })
    expect([...(await rader(ingrid, c, addDays(c, 35))).keys()]).toEqual(tre.alle.slice(0, 2))
    expect(unntak(stoppet)).toEqual([[c, 'hoppet_over']])
    for (const x of [to.serie, stoppet]) await slettHele('adminB', (await serien(x.id))!)
  })

  it('en endring av hele serien endrer den første forekomsten der den står; merknaden alene lar status, takten og antallet stå', async () => {
    const ingrid = id('Ingrid Falk')
    const start = neste(addDays(iDag, 80), 3)
    const regel = ukentlig([3], { type: 'antall', antall: 3 }, 2)
    const { s, celle } = await fraCelle(ingrid, start, regel, { status: S_ID.research })
    const alle = await forekomster(ingrid, s.id)
    const merknad = await endre('adminB', s, endreFra(s.deler, heleFra(s, iDag), { endring: { merknad: 'Prosjekt' } }))
    expect(merknad.deler).toEqual([{ ...s.deler[0], merknad: 'Prosjekt' }])
    expect(await forekomster(ingrid, s.id)).toEqual(alle)
    const forste = (await rader(ingrid, start, start)).get(start)!
    expect(forste).toMatchObject({ id: celle.id, serie: s.id, status: S_ID.research, merknad: 'Prosjekt' })
    // Merknaden fjernes igjen for hele serien, også i den første.
    const uten = await endre('adminB', merknad, endreFra(merknad.deler, heleFra(merknad, iDag), { endring: { merknad: null } }))
    expect(uten.deler).toEqual(s.deler)
    expect((await rader(ingrid, start, start)).get(start)?.merknad).toBeUndefined()
    // Klokkeslett alene, fra den andre: den første står uten klokkeslett.
    const kl = await endre('adminB', uten, endreFra(uten.deler, alle[1]!, { endring: { tid: { start: 480, end: 720 } } }))
    expect(kl.deler.map((d) => [d.fra, d.tid ?? null, d.anker])).toEqual([
      [start, null, start],
      [alle[1], { start: 480, end: 720 }, start],
    ])
    expect((await rader(ingrid, alle[1]!, alle[1]!)).get(alle[1]!)).toMatchObject({ tid: { start: 480, end: 720 }, status: S_ID.research })
    expect((await rader(ingrid, start, start)).get(start)).toMatchObject({ id: celle.id, serie: s.id })
    await slettHele('adminB', kl)
  })

  it('en løsrevet, låst eller tidligere første forekomst står når hele serien slettes', async () => {
    const ingrid = id('Ingrid Falk')
    // Løsrevet: endret for seg i kalenderen («Bare denne dagen»). Den står for seg selv og tas ikke inn igjen.
    const a = neste(addDays(iDag, 110), 4)
    const en = await fraCelle(ingrid, a, ukentlig([4], { type: 'antall', antall: 2 }))
    await sett('adminB', ingrid, a, S_ID.homeOffice, en.celle.revisjon + 1, { merknad: 'Egen' })
    const loesrevet = (await serien(en.s.id))!
    expect(unntak(loesrevet)).toEqual([[a, 'endret']])
    await slettHele('adminB', loesrevet)
    const staar = (await rader(ingrid, a, addDays(a, 14))).get(a)!
    expect(staar).toMatchObject({ id: en.celle.id, merknad: 'Egen' })
    expect(staar.serie).toBeUndefined()
    expect([...(await rader(ingrid, addDays(a, 1), addDays(a, 14))).keys()]).toEqual([])
    await sett('adminB', ingrid, a, null, staar.revisjon)
    // Låst: løsrives og står, som enhver låst forekomst.
    const b = neste(addDays(iDag, 140), 4)
    const to = await fraCelle(ingrid, b, ukentlig([4], { type: 'antall', antall: 2 }))
    await p.somServer((tx) => tx.query('update personal.oppforinger set laast = true where id = $1', [to.celle.id]))
    await slettHele('adminB', to.s)
    expect((await rader(ingrid, b, b)).get(b)).toMatchObject({ id: to.celle.id, laast: true })
    expect((await rader(ingrid, b, b)).get(b)?.serie).toBeUndefined()
    await p.somServer((tx) => tx.query('update personal.oppforinger set laast = false where id = $1', [to.celle.id]))
    await sett('adminB', ingrid, b, null, (await rader(ingrid, b, b)).get(b)!.revisjon)
    // Tidligere: en første forekomst før i dag er historikk og endres ikke av serien.
    const c = neste(addDays(iDag, 170), 4)
    const tre = await lagre('adminB', ingrid, [del(c, ukentlig([4], { type: 'antall', antall: 2 }))])
    const forbi = addDays(iDag, -7)
    const gammel = await p.somServer(async (tx) => {
      await tx.query(`select set_config('personal.serieoperasjon', 'ja', true)`)
      const r = await tx.query<{ id: string }>(
        `insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, laast, regelversjon, serie)
         values ($1, $2, $3::date, $4, false, (personal.oppsett_for($1, $3::date)).versjon, $5) returning id`,
        [p.S, ingrid, forbi, S_ID.homeOffice, tre.id],
      )
      await tx.query('update personal.statusserier set kilde = $2 where id = $1', [tre.id, r.rows[0]!.id])
      return r.rows[0]!.id
    })
    await slettHele('adminB', tre)
    expect((await rader(ingrid, forbi, forbi)).get(forbi)).toMatchObject({ id: gammel, serie: tre.id })
    expect(await rader(ingrid, c, addDays(c, 14))).toEqual(new Map())
  })

  it('angre av opprettelsen gir enkeltstatusen tilbake, også etter at en sletting av hele serien er angret; gjør om tar den igjen', async () => {
    const ingrid = id('Ingrid Falk')
    const start = neste(addDays(iDag, 200), 5)
    const { s } = await fraCelle(ingrid, start, ukentlig([5], { type: 'antall', antall: 3 }), { status: S_ID.research, merknad: 'Fra før' })
    const alle = await forekomster(ingrid, s.id)
    // Hele gjentakelsen slettes, også den første; angre slettingen gir alle datoene tilbake.
    const slettet = await slettHele('adminB', s)
    expect(await forekomster(ingrid, s.id)).toEqual([])
    const angret = await endre('adminB', slettet, s.deler, { unntak: valgte(s) })
    expect(await forekomster(ingrid, s.id)).toEqual(alle)
    // Angre opprettelsen: den første står som vanlig registrering med innholdet, de andre fjernes.
    const tilbake_ = await endre('adminB', angret, [], { unntak: [], kilde: { dato: start, frigi: true } })
    const enkel = (await rader(ingrid, start, start)).get(start)!
    expect(enkel).toMatchObject({ status: S_ID.research, merknad: 'Fra før' })
    expect(enkel.serie).toBeUndefined()
    expect([...(await rader(ingrid, addDays(start, 1), addDays(start, 21))).keys()]).toEqual([])
    // Gjør om: serien tar den samme raden igjen uten konflikt.
    const gjort = await endre('adminB', tilbake_, s.deler, { unntak: [] })
    expect((await rader(ingrid, start, start)).get(start)).toMatchObject({ id: enkel.id, serie: s.id })
    expect(await forekomster(ingrid, s.id)).toEqual(alle)
    // Kilden har en fast form: `frigi` er bare `true`.
    for (const kilde of [{ dato: start, frigi: false }, { dato: start, frigi: 'ja' }, { dato: start, gi: true }])
      expect(await svar('adminB', ENDRE, endreArgs(gjort, gjort.deler, { kilde: kilde as Valg['kilde'] }))).toBe('22023 Gjentakelsen har feil form.')
    // Kollegaen kan verken slette eller gi tilbake en annens første forekomst.
    expect(await svar('vanligB', ENDRE, endreArgs(gjort, [], { kilde: { dato: start, frigi: true } }))).toBe('42501 Du kan bare endre dine egne statuser.')
    for (const person of ['vanligA', 'adminA'] as const) expect(await svar(person, ENDRE, endreArgs(gjort, []))).toMatch(/^P0002 /)
    expect((await rader(ingrid, start, start)).get(start)).toMatchObject({ id: enkel.id, serie: s.id })
    await slettHele('adminB', gjort)
  })

  it('kollegaen sletter sin egen serie med den første forekomsten, og angre av opprettelsen gir den tilbake', async () => {
    const alma = id('Alma Berg')
    const start = neste(addDays(iDag, 230), 1)
    await sett('vanligB', alma, start, S_ID.homeOffice)
    const celle = (await rader(alma, start, start, 'vanligB')).get(start)!
    const s = await lagre('vanligB', alma, [del(start, ukentlig([1], { type: 'antall', antall: 2 }))], { kilde: { dato: start, revisjon: celle.revisjon } })
    const tom = await endre('vanligB', s, [], { unntak: [], kilde: { dato: start, frigi: true } })
    expect((await rader(alma, start, start, 'vanligB')).get(start)).toMatchObject({ id: celle.id, status: S_ID.homeOffice })
    const igjen = await endre('vanligB', tom, s.deler, { unntak: [] })
    await slettHele('vanligB', igjen)
    expect(await rader(alma, start, addDays(start, 7), 'vanligB')).toEqual(new Map())
  })
})

describe('historikken og medarbeideren', () => {
  it('en eldre del med en status som ikke lenger kan gjentas, hindrer ikke at serien endres eller stoppes', async () => {
    const maja = id('Maja Holte')
    const start = addDays(horisont, 10)
    const s = await lagre('adminB', maja, [del(start, ukentlig([5]))])
    // Som om serien hadde to deler før i dag med en status som senere er tatt ut av oppsettet; den
    // andre (hvert år, ingen dato de neste ukene) løper over i dag.
    const arlig: Gjentakelse = { frekvens: 'ar', intervall: 1, slutt: { type: 'aldri' } }
    await p.somServer((tx) =>
      tx.query(
        `insert into personal.statusseriedeler (serie_id, fra, til, anker, status_id, regel) values
           ($1, $2::date, $3::date, $2::date, 'utgatt-status', $5::jsonb),
           ($1, $4::date, $6::date, $4::date, 'utgatt-status', $5::jsonb)`,
        [s.id, addDays(iDag, -60), addDays(iDag, -31), addDays(iDag, -30), JSON.stringify(arlig), addDays(start, -1)],
      ),
    )
    const naa = (await serien(s.id))!
    expect(naa.deler.map((d) => d.status)).toEqual(['utgatt-status', 'utgatt-status', S_ID.homeOffice])
    // Stopp fra en uke frem: den løpende delen med den gamle statusen kortes av, uten å prøves mot oppsettet.
    const stopp = addDays(iDag, 7)
    const ny = await endre('adminB', naa, [naa.deler[0]!, { ...naa.deler[1]!, til: stopp }])
    expect(ny.deler.map((d) => [d.status, d.til])).toEqual([
      ['utgatt-status', addDays(iDag, -31)],
      ['utgatt-status', stopp],
    ])
    // En ny del med den gamle statusen avvises.
    expect(await svar('adminB', ENDRE, endreArgs(ny, [...ny.deler, del(addDays(stopp, 7), ukentlig([5]), { status: 'utgatt-status' })]))).toBe('22023 Ukjent status.')
    await endre('adminB', ny, [])
  })

  it('ryddingen fjerner utløpte deler og revisjoner, også fra listene som står, og serien har den samme revisjonen', async () => {
    const maja = id('Maja Holte')
    const start = addDays(horisont, 30)
    const s = await lagre('adminB', maja, [del(start, ukentlig([4]))])
    // En del som sluttet for 40 dager siden, med en merknad, og to revisjoner fra før.
    await p.somServer((tx) =>
      tx.query(`insert into personal.statusseriedeler (serie_id, fra, til, anker, status_id, merknad, regel) values ($1, $2::date, $3::date, $2::date, $4, 'Gammel', $5::jsonb)`, [
        s.id,
        addDays(iDag, -60),
        addDays(iDag, -40),
        S_ID.homeOffice,
        JSON.stringify(ukentlig([4])),
      ]),
    )
    const midt = await endre('adminB', (await serien(s.id))!, [...(await serien(s.id))!.deler.slice(0, 1), del(start, ukentlig([4]), { merknad: 'Ny' })])
    await p.somServer((tx) => tx.query(`update personal.statusseriehistorikk set kl = now() - interval '50 days' where serie_id = $1`, [s.id]))
    const siste = await endre('adminB', midt, [midt.deler[0]!, del(start, ukentlig([4]), { merknad: 'Nyere' })])
    expect(await historikk(s.id)).toBe(3)
    await p.somServer((tx) => tx.query('select personal.rydd_statusserier($1::date)', [addDays(iDag, -30)]))
    const etter = (await serien(s.id))!
    expect(etter.revisjon).toBe(siste.revisjon)
    expect(etter.deler.map((d) => d.merknad)).toEqual(['Nyere'])
    expect(await historikk(s.id)).toBe(1)
    const spor = (await p.somServer((tx) => tx.query<{ deler: Seriedel[] }>('select deler from personal.statusseriehistorikk where serie_id = $1', [s.id]))).rows
    expect(JSON.stringify(spor)).not.toMatch(/Gammel/)
    // Serien kan endres som før, mot den samme revisjonen.
    const videre = await endre('adminB', etter, [del(start, ukentlig([4]))])
    expect(videre.revisjon).toBe(etter.revisjon + 1)
    await endre('adminB', videre, [])
  })

  it('ryddingen har en egen grense for revisjonssporet: loggene går ut før delene (12 og 24 måneder)', async () => {
    const maja = id('Maja Holte')
    const start = addDays(horisont, 40)
    const s = await lagre('adminB', maja, [del(start, ukentlig([3]))])
    await p.somServer((tx) =>
      tx.query(`insert into personal.statusseriedeler (serie_id, fra, til, anker, status_id, merknad, regel) values ($1, $2::date, $3::date, $2::date, $4, 'Står', $5::jsonb)`, [
        s.id,
        addDays(iDag, -60),
        addDays(iDag, -40),
        S_ID.homeOffice,
        JSON.stringify(ukentlig([3])),
      ]),
    )
    const midt = await endre('adminB', (await serien(s.id))!, [...(await serien(s.id))!.deler.slice(0, 1), del(start, ukentlig([3]), { merknad: 'Ny' })])
    await p.somServer((tx) => tx.query(`update personal.statusseriehistorikk set kl = now() - interval '50 days' where serie_id = $1`, [s.id]))
    const siste = await endre('adminB', midt, [midt.deler[0]!, del(start, ukentlig([3]), { merknad: 'Nyere' })])
    expect(await historikk(s.id)).toBe(3)
    // Delene og unntakene fra de siste 90 dagene står; sporet eldre enn 45 dager går.
    await p.somServer((tx) => tx.query(`select personal.rydd_statusserier($1::date, now() - interval '45 days')`, [addDays(iDag, -90)]))
    const etter = (await serien(s.id))!
    expect(etter.revisjon).toBe(siste.revisjon)
    expect(await historikk(s.id)).toBe(1)
    const deler = (await p.somServer((tx) => tx.query<{ merknad: string | null }>('select merknad from personal.statusseriedeler where serie_id = $1 order by fra', [s.id]))).rows
    expect(deler.map((d) => d.merknad)).toEqual(['Står', 'Nyere'])
    // Uten logggrensen gjelder datogrensen for begge, som før.
    await p.somServer((tx) => tx.query('select personal.rydd_statusserier($1::date)', [addDays(iDag, -90)]))
    expect(await historikk(s.id)).toBe(1)
    await endre('adminB', etter, [])
  })

  it('den neste datoen, også for en serie hvert tredje år, og «Hele gjentakelsen» begynner der', async () => {
    const emil = id('Emil Østby')
    // En arbeidsdag Emil ikke alt har en registrering (fra en tidligere prøve), uansett ukedag i dag (#774).
    const opptatt = await rader(emil, addDays(iDag, 1), addDays(iDag, 60))
    let start = arbeidsdag(iDag, 1)
    while (opptatt.has(start)) start = arbeidsdag(start, 1)
    const regel: Gjentakelse = { frekvens: 'ar', intervall: 3, slutt: { type: 'aldri' } }
    const s = await lagre('adminB', emil, [del(start, regel)])
    expect(await forekomster(emil, s.id)).toEqual([start])
    expect(s.deler).toEqual([del(start, regel)])
    await endre('adminB', s, [])
  })
})

describe('forslaget og dørklokken', () => {
  const klokke = (person: Person | string) =>
    p.kall<{ n: number }[]>(person, `select coalesce(jsonb_agg(jsonb_build_object('n', 1)), '[]'::jsonb) from public.personal_klokker where fagmiljo_id = $1 and slag = 'serier'`, [p.S])

  it('grunnlaget har dekningen, så et forslag er foreldet når den havner innenfor tidsrommet; uten funksjonen er avtrykket som før', async () => {
    const fra = addDays(iDag, 300)
    const for_ = await avtrykk(fra, horisont)
    expect(for_.seriedekning).toBe(horisont)
    const innenfor = await avtrykk(iDag, addDays(iDag, 30))
    expect(innenfor.seriedekning).toBe(addDays(iDag, 30))
    // En serie står bare 20 dager kortere (pg_cron har ikke kjørt): avtrykket for tidsrommet endres, ikke for det innenfor.
    const jonas = id('Jonas Vik')
    const s = (await serier('arkitektB')).find((x) => x.medarbeider === jonas)!
    await tilbake(s.id, 20)
    const etter = await avtrykk(fra, horisont)
    expect(etter.seriedekning).toBe(addDays(horisont, -20))
    expect(etter.a).not.toBe(for_.a)
    expect((await avtrykk(iDag, addDays(iDag, 30))).a).toBe(innenfor.a)
    expect(await utvid()).toBeGreaterThanOrEqual(1)
    expect((await avtrykk(fra, horisont)).seriedekning).toBe(horisont)
    try {
      await bryter('personal-gjentakelser', 'av')
      expect((await avtrykk(fra, horisont)).seriedekning).toBeUndefined()
    } finally {
      await bryter('personal-gjentakelser', 'på')
    }
  })

  it('dørklokken ringer for seriene også uten endrede celler, bare for dem som har funksjonen', async () => {
    const ida = id('Ida Strand')
    await p.somServer((tx) => tx.query(`delete from public.personal_klokker where fagmiljo_id = $1 and slag = 'serier'`, [p.S]))
    const s = await lagre('adminB', ida, [del(addDays(horisont, 40), ukentlig([3]))])
    expect(await klokke('adminB')).toHaveLength(1)
    expect(await klokke('vanligB')).toHaveLength(1)
    try {
      await bryter('personal-gjentakelser', 'utprøving')
      expect(await klokke('adminB')).toHaveLength(0)
    } finally {
      await bryter('personal-gjentakelser', 'på')
    }
    await endre('adminB', s, [])
  })
})

describe('fritaket og låsen', () => {
  it('en serieendring gir det samme synlige resultatet med og uten skjult fritak, som en vanlig endring av cellen', async () => {
    const fredrik = id('Fredrik Solvik')
    const start = addDays(iDag, 1)
    const regel = ukentlig([2])
    let s = await lagre('adminB', fredrik, [del(start, regel, { status: S_ID.away })])
    const [, med, laast, uten] = await forekomster(fredrik, s.id)
    const r1 = (await rader(fredrik, med!, med!)).get(med!)!
    await p.kall('arkitektB', 'select public.personal_sett_fritak($1, $2, $3, true, $4, $5)', [p.S, fredrik, med, r1.revisjon, r1.fritak_revisjon])
    await p.somServer((tx) => tx.query('update personal.oppforinger set laast = true where medarbeider_id = $1 and dato = $2', [fredrik, laast]))
    // Det vaktplanansvarlig (uten fritaksmyndighet) ser av de to forekomstene, uten dato, id og revisjon.
    const synlig = async () => {
      const r = await rader(fredrik, iDag, horisont, 'adminB')
      const vis = (d: string) => {
        const o = r.get(d)
        if (!o) return null
        const { dato: _d, id: _i, revisjon: _r, ...resten } = o
        return resten
      }
      return [vis(med!), vis(uten!)]
    }
    const [forMed, forUten] = await synlig()
    expect(forMed).toEqual(forUten)

    // Ny merknad for hele serien: den samme statusen endres der den står, og fritaket står.
    s = await endre('adminB', (await serien(s.id))!, [del(start, regel, { status: S_ID.away, merknad: 'Ny' })])
    const [a1, a2] = await synlig()
    expect(a1).toEqual(a2)
    expect(a1).toMatchObject({ status: S_ID.away, merknad: 'Ny', serie: s.id })
    expect((await rader(fredrik, med!, med!)).get(med!)).toMatchObject({ id: r1.id, fritak: true, merknad: 'Ny' })
    // Den låste løsrives og står som den var.
    expect((await rader(fredrik, laast!, laast!)).get(laast!)).toMatchObject({ status: S_ID.away, laast: true })
    expect((await rader(fredrik, laast!, laast!)).get(laast!)?.merknad).toBeUndefined()
    expect(unntak(s)).toEqual([[laast, 'endret']])

    // Ny status for hele serien: begge får den, som en ny registrering uten fritak.
    s = await endre('adminB', s, [del(start, regel, { status: S_ID.homeOffice })])
    const [b1, b2] = await synlig()
    expect(b1).toEqual(b2)
    expect(b1).toMatchObject({ status: S_ID.homeOffice, serie: s.id })
    expect((await rader(fredrik, med!, med!)).get(med!)).toMatchObject({ fritak: false })
    expect(JSON.stringify(await serier('adminB'))).not.toMatch(/fritak/i)

    // Stoppet: begge er borte, den låste står.
    await endre('adminB', s, [])
    expect(await synlig()).toEqual([null, null])
    expect([...(await rader(fredrik)).keys()]).toEqual([laast])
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

describe('et oppsett som er endret siden serien ble laget', () => {
  /** En ny versjon av oppsettet (fra den samme datoen) med reglene endret av `endre`, som i et syntetisk oppsett. */
  const nyVersjon = (endre: string, args: unknown[] = []) =>
    p.somServer((tx) =>
      tx.query(
        `insert into personal.oppsett (fagmiljo_id, versjon, gjelder_fra, tidssone, arbeidsaar_start, skjul_helg, regler)
         select o.fagmiljo_id, o.versjon + 1, o.gjelder_fra, o.tidssone, o.arbeidsaar_start, o.skjul_helg, ${endre}
         from personal.oppsett o where o.fagmiljo_id = $1 order by o.versjon desc limit 1`,
        [p.S, ...args],
      ),
    )
  /** Statusen blir en bemannet oppgave (fordeles); den returnerte funksjonen gir reglene tilbake i en ny versjon. */
  async function blirVakt(status: string) {
    const [{ regler }] = (
      await p.somServer((tx) => tx.query<{ regler: unknown }>('select regler from personal.oppsett where fagmiljo_id = $1 order by versjon desc limit 1', [p.S]))
    ).rows as [{ regler: unknown }]
    await nyVersjon(
      `jsonb_set(
         jsonb_set(o.regler, '{staffing}', (o.regler -> 'staffing') || jsonb_build_array(jsonb_set(o.regler #> '{staffing,0}', '{statusId}', to_jsonb($2::text)))),
         '{statuses}',
         (select jsonb_agg(case when x ->> 'id' = $2 then x || '{"present": true}' else x end) from jsonb_array_elements(o.regler -> 'statuses') x))`,
      [status],
    )
    return () => nyVersjon('$2::jsonb', [JSON.stringify(regler)])
  }

  it('en forekomst med en status som nå fordeles (en vakt), endres eller fjernes aldri av serien, for kollegaen eller planleggeren', async () => {
    const alma = id('Alma Berg')
    const noor = id('Noor Aasen')
    const start = neste(addDays(iDag, 60), 3)
    const regel = ukentlig([3], { type: 'antall', antall: 3 })
    const egen = await lagre('vanligB', alma, [del(start, regel, { status: S_ID.research })])
    // Noor har alt en ukentlig onsdagsserie (over): torsdager her.
    const annen = await lagre('adminB', noor, [del(neste(start, 4), ukentlig([4], { type: 'antall', antall: 3 }), { status: S_ID.research })])
    const almasDatoer = await forekomster(alma, egen.id)
    const noorsDatoer = await forekomster(noor, annen.id)
    const tilbake = await blirVakt(S_ID.research)
    try {
      // En del som fortsetter med statusen, er en ny del og avvises: den kan ikke lenger gjentas.
      expect(await svar('vanligB', ENDRE, endreArgs((await serien(egen.id))!, [del(start, regel, { status: S_ID.research, merknad: 'Ny' })]))).toBe(
        '22023 Vakter og andre bemannede oppgaver kan ikke gjentas.',
      )
      // Kollegaen gir hele serien en annen status: forekomstene er nå vakter og står som de var, løsrevet.
      const ny = await endre('vanligB', (await serien(egen.id))!, [del(start, regel)])
      expect(unntak(ny)).toEqual(almasDatoer.map((d) => [d, 'endret']))
      expect(ny.unntak.every((u) => /vakt/.test(u.grunn ?? ''))).toBe(true)
      const almas = await rader(alma, almasDatoer[0]!, almasDatoer.at(-1)!)
      expect([...almas.values()].map((r) => [r.status, r.merknad, r.serie])).toEqual(almasDatoer.map(() => [S_ID.research, undefined, undefined]))
      // Planleggeren stopper en annens serie: vaktene står.
      await endre('adminB', (await serien(annen.id))!, [])
      const noors = await rader(noor, noorsDatoer[0]!, noorsDatoer.at(-1)!)
      expect(noorsDatoer.map((d) => [noors.get(d)?.status, noors.get(d)?.serie])).toEqual(noorsDatoer.map(() => [S_ID.research, undefined]))
    } finally {
      await tilbake()
    }
    // Ryddet: vaktene er vanlige registreringer nå.
    for (const [m, datoer] of [[alma, almasDatoer], [noor, noorsDatoer]] as const)
      for (const d of datoer) await sett('adminB', m, d, null, (await rader(m, d, d)).get(d)!.revisjon)
    await endre('vanligB', (await serien(egen.id))!, [])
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

    // Uten serier: ingen grense, og grunnlaget sier at tidsrommet er dekket. En ny serie som begynner forbi
    // horisonten, skriver ingen celle, men gjør et forslag forbi horisonten foreldet.
    const lenger = addDays(horisont, 60)
    const tomt = await avtrykk(iDag, lenger, R, adminR)
    expect(tomt.seriedekning).toBe(lenger)
    const { serie: fjern } = await p.kall<{ serie: Serie }>(adminR, LAGRE, [R, m, JSON.stringify([del(addDays(horisont, 20), ukentlig([3]))]), null, null])
    const medForbi = await avtrykk(iDag, lenger, R, adminR)
    expect(medForbi.seriedekning).toBe(horisont)
    expect(medForbi.a).not.toBe(tomt.a)
    await p.kall(adminR, ENDRE, [R, fjern.id, fjern.revisjon, '[]', null, null, null])

    const { serie: s } = await p.kall<{ serie: Serie }>(adminR, LAGRE, [R, m, JSON.stringify([del(addDays(iDag, 1), ukentlig([3]), { merknad: 'Fast' })]), null, null])
    expect(await etterIDag()).toBeGreaterThan(40)
    await avsluttMedlemskap(p.db, kollega, R)
    expect(await etterIDag()).toBe(0)
    // Heller ikke en ny serie som begynner forbi horisonten.
    const forbi = JSON.stringify([del(addDays(horisont, 30), ukentlig([3]))])
    expect(await svar(adminR, LAGRE, [R, m, forbi, null, null])).toBe('22023 Medarbeideren er ikke med i planleggingen fremover.')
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
