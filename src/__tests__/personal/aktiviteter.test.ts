/**
 * Felles aktiviteter i databasen (B1, #701, docs/personal-aktiviteter.md §3 og
 * §9.5): modellen, målgruppene, eierskapet, seriene, loggen, dørklokken og
 * skjermingen, prøvd i databasen bygd av migrasjonene med bare syntetiske
 * kontoer og medarbeidere.
 *
 * Fagmiljøet Q er et syntetisk, aktivert fagmiljø (ikke testmiljø) med
 * Personal og aktivitetene på, Ada som lokal administrator, Per som
 * vaktplanansvarlig og Kari, Ola og Lis som kolleger. R er et annet aktivert
 * fagmiljø. Akseptkriteriene A-AKT-01–04 og A-AKT-07, og A-AKT-02/03 negativt.
 */
import { aktivitetsfeil, STANDARDKATEGORIER, type Aktivitetsforekomst, type Aktivitetsinndata, type Aktivitetsserie } from '@delt/personal/aktiviteter'
import { addDays } from '@delt/personal/dates'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { avsluttMedlemskap, opprettMedlem } from '../hjelp/persongalleri'
import { opprettBruker } from '../hjelp/testdatabase'
import { byggPersonaldatabase, migrasjon, syntetiskFagmiljo, type Personaldatabase } from './database'

let p: Personaldatabase
let Q: string
let R: string
let k: Record<'Ada' | 'Per' | 'Kari' | 'Ola' | 'Lis', string>
let r: Record<'Rune' | 'Rita', string>
let iDag: string
/** Medarbeider-ID-ene i Q. */
const m: Record<string, string> = {}
let LIS: string
let OVERLEGE: string

const aktivere = async (fagmiljo: string) => {
  await p.somServer((tx) =>
    tx.query(`insert into public.funksjonsgodkjenninger (funksjon, fagmiljo_id, grunnlag) values ('personal-aktiviteter', $1, 'Syntetisk godkjenning i testen')`, [fagmiljo]),
  )
  await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal-aktiviteter', $1, 'på', 'Syntetisk fagmiljø i testen')`, [fagmiljo])
}

const settAktiviteter = (fagmiljo: string, tilstand: string) =>
  p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal-aktiviteter', $1, $2, 'Test av aktivitetene')`, [fagmiljo, tilstand])

const aktivitet = (a: Partial<Aktivitetsinndata> = {}): Aktivitetsinndata => ({
  kategori: 'mote',
  tittel: 'Fagmøte',
  beskrivelse: null,
  start: addDays(iDag, 1),
  dager: 1,
  fra: 9 * 60,
  til: 10 * 60,
  regel: null,
  malgruppe: { type: 'alle' },
  ...a,
})

/** Svaret på en kommando: radene den innloggede kan administrere, og loggføringen. */
type Svar = { serier: Aktivitetsserie[]; logg: number }
const opprettSvar = (person: string, a: Aktivitetsinndata, fagmiljo = Q) =>
  p.kall<Svar>(person, 'select public.personal_opprett_aktivitet($1, $2)', [fagmiljo, JSON.stringify(a)])
const opprett = (person: string, a: Aktivitetsinndata, fagmiljo = Q) => opprettSvar(person, a, fagmiljo).then((s) => s.serier[0]!)
const mine = (person: string, fra = iDag, til = addDays(iDag, 60), fagmiljo = Q) =>
  p.kall<Aktivitetsforekomst[]>(person, 'select public.personal_aktiviteter($1, $2, $3)', [fagmiljo, fra, til])
const serier = (person: string, fra = iDag, til = addDays(iDag, 60), fagmiljo = Q) =>
  p.kall<{ serier: Aktivitetsserie[]; kan: { administrere_alle: boolean; overfore: boolean } }>(person, 'select public.personal_aktivitetsserier($1, $2, $3)', [
    fagmiljo,
    fra,
    til,
  ])
const endreSvar = (person: string, s: Pick<Aktivitetsserie, 'id' | 'revisjon'>, omfang: string, dato: string | null, a: Aktivitetsinndata) =>
  p.kall<Svar>(person, 'select public.personal_endre_aktivitet($1, $2, $3, $4, $5, $6)', [Q, s.id, s.revisjon, omfang, dato, JSON.stringify(a)])
const endre = (person: string, s: Pick<Aktivitetsserie, 'id' | 'revisjon'>, omfang: string, dato: string | null, a: Aktivitetsinndata) =>
  endreSvar(person, s, omfang, dato, a).then((x) => x.serier)
const endreFeil = (person: string, s: Pick<Aktivitetsserie, 'id' | 'revisjon'>, omfang: string, dato: string | null, a: Aktivitetsinndata) =>
  p.feil(person, 'select public.personal_endre_aktivitet($1, $2, $3, $4, $5, $6)', [Q, s.id, s.revisjon, omfang, dato, JSON.stringify(a)])
const slettSvar = (person: string, s: Pick<Aktivitetsserie, 'id' | 'revisjon'>, omfang: string, dato: string | null) =>
  p.kall<Svar>(person, 'select public.personal_slett_aktivitet($1, $2, $3, $4, $5)', [Q, s.id, s.revisjon, omfang, dato])
const slett = (person: string, s: Pick<Aktivitetsserie, 'id' | 'revisjon'>, omfang: string, dato: string | null) => slettSvar(person, s, omfang, dato).then((x) => x.serier)
const overfor = (person: string, s: Pick<Aktivitetsserie, 'id' | 'revisjon'>, fra: string, eier: string) =>
  p.kall<Svar>(person, 'select public.personal_overfor_aktivitet($1, $2, $3, $4, $5)', [Q, s.id, s.revisjon, fra, eier]).then((x) => x.serier)
const angre = (person: string, logg: number) => p.kall<Svar>(person, 'select public.personal_angre_aktivitet($1, $2)', [Q, logg])
const angreKode = (person: string, logg: number) => p.feilkode(person, 'select public.personal_angre_aktivitet($1, $2)', [Q, logg])
const overforKode = (person: string, s: Pick<Aktivitetsserie, 'id' | 'revisjon'>, fra: string, eier: string) =>
  p.feilkode(person, 'select public.personal_overfor_aktivitet($1, $2, $3, $4, $5)', [Q, s.id, s.revisjon, fra, eier])
type Loggrad = { id: number; handling: string; aktor: { id: string } | null; foer: Aktivitetsserie[] | null; etter: Aktivitetsserie[] }
const logg = (person: string, rot: string) => p.kall<Loggrad[]>(person, 'select public.personal_aktivitetslogg($1, $2)', [Q, rot])

/** Legger inn en serie (eller med `regel` null en enkelt aktivitet) som begynte før i dag, rett i tabellen (ingen kommando gjør det). */
async function tidligereSerie(eier: string, start: string, regel: unknown, a: Partial<Aktivitetsinndata> = {}): Promise<Aktivitetsserie> {
  const id = await p.somServer(async (tx) => {
    const kat = (await tx.query<{ id: string }>(`select personal.kategori_id($1, 'mote') as id`, [Q])).rows[0]!.id
    const { rows } = await tx.query<{ id: string }>(
      `with ny as (select gen_random_uuid() as id)
       insert into personal.aktivitetsserier (id, rot, fagmiljo_id, kategori_id, tittel, start, dager, regel, malgruppe, eier, opprettet_av)
       select ny.id, ny.id, $1, $2, $3, $4, $8, $5, $6, $7, $7 from ny returning id`,
      [Q, kat, a.tittel ?? 'Tidligere serie', start, regel === null ? null : JSON.stringify(regel), JSON.stringify(a.malgruppe ?? { type: 'alle' }), eier, a.dager ?? 1],
    )
    return rows[0]!.id
  })
  return (await serier(k.Ada, addDays(iDag, -60), addDays(iDag, 60))).serier.find((s) => s.id === id)!
}

/** Flytter forekomsten fra `dato` til `ny` rett i tabellen, også når en av datoene er før i dag (ingen kommando gjør det; den ble flyttet før datoen passerte). */
const flyttRett = (serie: string, dato: string, ny: string, tittel: string) =>
  p.somServer(async (tx) => {
    const kat = (await tx.query<{ id: string }>(`select personal.kategori_id($1, 'mote') as id`, [Q])).rows[0]!.id
    await tx.query(
      `insert into personal.aktivitetsunntak (serie_id, dato, art, ny_dato, dager, kategori_id, tittel, malgruppe) values ($1, $2, 'endret', $3, 1, $4, $5, '{"type":"alle"}')`,
      [serie, dato, ny, kat, tittel],
    )
  })

const ukentlig = (ukedager: number[], slutt: unknown = { type: 'aldri' }) => ({ frekvens: 'uke', intervall: 1, ukedager, fridager: true, slutt })
const ukedag = (d: string) => ((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7) + 1
const datoer = (liste: Aktivitetsforekomst[], tittel: string) => liste.filter((f) => f.tittel === tittel).map((f) => f.dato)

/** En ukentlig serie fra i morgen der forekomsten i uke 0 er flyttet fram til uke 3 og forekomsten i uke 4 tilbake til uke 1. */
async function flyttetSerie(eier: string, tittel: string) {
  const start = addDays(iDag, 1)
  const uke = (n: number) => addDays(start, 7 * n)
  let s = await opprett(eier, aktivitet({ tittel, start, regel: ukentlig([ukedag(start)]) as never }))
  s = (await endre(eier, s, 'bare_denne', uke(0), aktivitet({ tittel: `${tittel} fram`, start: addDays(uke(3), 1) })))[0]!
  s = (await endre(eier, s, 'bare_denne', uke(4), aktivitet({ tittel: `${tittel} tilbake`, start: addDays(uke(1), 1) })))[0]!
  return { s: s!, uke }
}
const omraade = (person: string) => mine(person, iDag, addDays(iDag, 70))
/** Forekomst-ID-ene i roten i området, som skal være unike. */
const iderI = (liste: Aktivitetsforekomst[], rot: string) => liste.filter((f) => f.id.startsWith(rot)).map((f) => f.id)

beforeAll(async () => {
  p = await byggPersonaldatabase()
  const q = await syntetiskFagmiljo(p, {
    nokkel: 'akt-q',
    navn: 'Fagmiljø Q',
    administrator: 'Ada',
    medlemmer: { Ada: 'Ada', Per: 'Per', Kari: 'Kari', Ola: 'Ola', Lis: 'Lis' },
    planleggere: ['Per'],
  })
  Q = q.id
  k = q.konto
  const rr = await syntetiskFagmiljo(p, { nokkel: 'akt-r', navn: 'Fagmiljø R', administrator: 'Rune', medlemmer: { Rune: 'Rune', Rita: 'Rita' } })
  R = rr.id
  r = rr.konto
  await aktivere(Q)
  await aktivere(R)
  iDag = (await p.db.query<{ d: string }>('select personal.i_dag($1)::text as d', [Q])).rows[0]!.d
  for (const [navn, konto] of Object.entries(k)) {
    m[navn] = (await p.db.query<{ id: string }>('select id from personal.medarbeidere where fagmiljo_id = $1 and bruker_id = $2', [Q, konto])).rows[0]!.id
  }
  // Medlemmene i Q har vært med et år, så tidligere forekomster angår dem (lagt inn som en eldre tilstand).
  await p.somServer(async (tx) => {
    await tx.query('set local session_replication_role = replica')
    await tx.query(`update personal.medarbeiderperioder set fra = fra - 365 where medarbeider_id in (select id from personal.medarbeidere where fagmiljo_id = $1)`, [Q])
  })
  m.Rita = (await p.db.query<{ id: string }>('select id from personal.medarbeidere where fagmiljo_id = $1 and bruker_id = $2', [R, r.Rita])).rows[0]!.id
  const stilling = async (navn: string) => (await p.db.query<{ id: string }>('select id from public.stillinger where navn = $1', [navn])).rows[0]!.id
  LIS = await stilling('LIS')
  OVERLEGE = await stilling('Overlege')
  // Stillingen styrer vaktene i Q, så den lokale administratoren setter den (B14).
  await p.kall(k.Ada, 'select public.sett_stilling($1, $2)', [k.Lis, LIS])
  await p.kall(k.Ada, 'select public.sett_stilling($1, $2)', [k.Kari, OVERLEGE])
}, 180_000)

afterAll(async () => {
  await p.db.close()
})

describe('kontrollene', () => {
  it('har de samme kategoriene og meldingene i databasen som i domenet', async () => {
    const kat = (await p.db.query<{ k: { nokkel: string; navn: string; ikon: string }[] }>('select personal.standardkategorier() as k')).rows[0]!.k
    expect(kat).toEqual(STANDARDKATEGORIER.map(({ aktiv: _a, ...x }) => x))
    const tilfeller: unknown[] = [
      aktivitet(),
      aktivitet({ tittel: '' }),
      aktivitet({ tittel: '   ' }),
      aktivitet({ tittel: 'x'.repeat(81) }),
      aktivitet({ tittel: 'Møte 010190 12345' }),
      aktivitet({ beskrivelse: 'Ring 01019012345' }),
      aktivitet({ beskrivelse: 'y'.repeat(2001) }),
      aktivitet({ kategori: 'ukjent' }),
      aktivitet({ dager: 0 }),
      aktivitet({ dager: 32 }),
      aktivitet({ fra: 600, til: null }),
      aktivitet({ fra: 600, til: 540 }),
      aktivitet({ fra: 1500, til: 1600 }),
      aktivitet({ dager: 2, fra: 900, til: 600 }),
      aktivitet({ fra: null, til: null }),
      aktivitet({ malgruppe: { type: 'stillinger', stillinger: [] } }),
      aktivitet({ malgruppe: { type: 'personer', personer: [] } }),
      aktivitet({ malgruppe: { type: 'personer', personer: ['ikke-en-id'] } }),
      aktivitet({ malgruppe: { type: 'ingen' } as never }),
      aktivitet({ regel: { frekvens: 'uke', intervall: 1, ukedager: [], slutt: { type: 'aldri' } } as never }),
      aktivitet({ regel: { frekvens: 'dag', intervall: 0, fridager: true, slutt: { type: 'aldri' } } as never }),
      aktivitet({ start: '1999-12-31' }),
      { ...aktivitet(), ekstra: 1 },
      [],
      'tekst',
    ]
    const kategorier = STANDARDKATEGORIER
    for (const a of tilfeller) {
      const iDb = (await p.db.query<{ f: string[] }>('select personal.aktivitetsfeil($1, $2) as f', [Q, JSON.stringify(a)])).rows[0]!.f
      expect(iDb, JSON.stringify(a)).toEqual(aktivitetsfeil(a, kategorier))
    }
  })

  it('avviser ugyldige aktiviteter med 22023, og lagrer ingenting', async () => {
    const for_ = (await serier(k.Ada, addDays(iDag, -400), addDays(iDag, 0))).serier.length
    for (const a of [
      aktivitet({ tittel: '' }),
      aktivitet({ beskrivelse: '010190 12345' }),
      aktivitet({ malgruppe: { type: 'personer', personer: [m.Rita!] } }),
      aktivitet({ malgruppe: { type: 'stillinger', stillinger: ['00000000-0000-4000-8000-000000000001'] } }),
    ]) {
      expect(await p.feilkode(k.Kari, 'select public.personal_opprett_aktivitet($1, $2)', [Q, JSON.stringify(a)]), JSON.stringify(a)).toBe('22023')
    }
    expect((await serier(k.Ada, addDays(iDag, -400), addDays(iDag, 0))).serier.length).toBe(for_)
  })
})

describe('aktivitetene og målgruppene (A-AKT-01, A-AKT-02)', () => {
  it('oppretter heldag, med tid og gjentakende, flere samme dag, uten å røre kalenderen', async () => {
    const oppforinger = async () => (await p.db.query<{ n: number }>('select count(*)::int as n from personal.oppforinger where fagmiljo_id = $1', [Q])).rows[0]!.n
    const for_ = await oppforinger()
    const dag = addDays(iDag, 3)
    await opprett(k.Per, aktivitet({ tittel: 'Julelunsj', kategori: 'sosialt', start: dag, fra: null, til: null, beskrivelse: 'I kantina' }))
    await opprett(k.Per, aktivitet({ tittel: 'Avdelingsmøte', start: dag, fra: 8 * 60, til: 9 * 60 }))
    await opprett(k.Per, aktivitet({ tittel: 'Ukesmøte', start: dag, regel: ukentlig([ukedag(dag)], { type: 'antall', antall: 3 }) as never }))
    const liste = await mine(k.Kari)
    const paDagen = liste.filter((f) => f.dato === dag)
    expect(paDagen.map((f) => f.tittel)).toEqual(['Julelunsj', 'Avdelingsmøte', 'Ukesmøte'])
    expect(paDagen[0]).toMatchObject({ fra: null, til: null, beskrivelse: 'I kantina', kategori: { nokkel: 'sosialt', ikon: 'heart' }, gjentas: false })
    expect(paDagen[0]!.omfang).toEqual({ type: 'fagmiljo', id: Q, navn: 'Fagmiljø Q' })
    expect(datoer(liste, 'Ukesmøte')).toEqual([dag, addDays(dag, 7), addDays(dag, 14)])
    // Kari eier ingen av dem, og får ingen serie-ID eller revisjon.
    expect(paDagen.every((f) => f.kan_endre === false && f.serie === undefined && f.revisjon === undefined)).toBe(true)
    // Ingen virkning på statusene eller vaktfordelingen.
    expect(await oppforinger()).toBe(for_)
    // Forekomst-ID-en er stabil: roten og den opprinnelige datoen.
    const uke = liste.filter((f) => f.tittel === 'Ukesmøte')
    expect(new Set(uke.map((f) => f.id)).size).toBe(3)
    expect(uke[1]!.id).toMatch(new RegExp(`:${addDays(dag, 7)}$`))
  })

  it('gir alle, utvalgte stillinger og utvalgte personer, og bare til dem (A-AKT-02)', async () => {
    const dag = addDays(iDag, 4)
    await opprett(k.Ada, aktivitet({ tittel: 'LIS-undervisning', start: dag, malgruppe: { type: 'stillinger', stillinger: [LIS] } }))
    await opprett(k.Ada, aktivitet({ tittel: 'Overlegemøte', start: dag, malgruppe: { type: 'stillinger', stillinger: [OVERLEGE] } }))
    await opprett(k.Ada, aktivitet({ tittel: 'Prosjektgruppe', start: dag, malgruppe: { type: 'personer', personer: [m.Ola!, m.Per!] } }))
    const titler = async (person: string) => (await mine(person, dag, dag)).map((f) => f.tittel).filter((t) => t !== 'Ukesmøte').sort()
    expect(await titler(k.Lis)).toEqual(['LIS-undervisning'])
    expect(await titler(k.Kari)).toEqual(['Overlegemøte'])
    expect(await titler(k.Ola)).toEqual(['Prosjektgruppe'])
    expect(await titler(k.Per)).toEqual(['Prosjektgruppe'])
    // Den lokale administratoren som opprettet dem, ser dem ikke i sin personlige kalender (A-AKT-03).
    expect(await titler(k.Ada)).toEqual([])
  })

  it('vurderer stillingen per dato, også en fremtidig stillingsendring, uten tilbakevirkning (A-AKT-02)', async () => {
    const start = addDays(iDag, 7)
    await opprett(k.Ada, aktivitet({ tittel: 'Overlegeforum', start, regel: ukentlig([ukedag(start)], { type: 'antall', antall: 4 }) as never, malgruppe: { type: 'stillinger', stillinger: [OVERLEGE] } }))
    // Lis blir overlege fra dag +17 (en datert endring, lagt inn som serveren gjør det).
    await p.somServer(async (tx) => {
      await tx.query('set local session_replication_role = replica')
      await tx.query('insert into intern.stillingshistorikk (bruker_id, fra, stilling_id) values ($1, $2, $3)', [k.Lis, addDays(iDag, 17), OVERLEGE])
    })
    expect(datoer(await mine(k.Lis), 'Overlegeforum')).toEqual([addDays(start, 14), addDays(start, 21)])
    expect(datoer(await mine(k.Kari), 'Overlegeforum')).toEqual([start, addDays(start, 7), addDays(start, 14), addDays(start, 21)])
  })

  it('gir nye medlemmer «alle», og et avsluttet medlem mister tilgangen straks (A-AKT-02)', async () => {
    const ny = await opprettBruker(p.db, { brukernavn: 'test.akt.nina', fornavn: 'Nina', etternavn: 'Testesen', rolle: 'user' })
    await opprettMedlem(p.db, ny, Q, { primaer: true })
    expect((await mine(ny)).some((f) => f.tittel === 'Julelunsj')).toBe(true)
    await avsluttMedlemskap(p.db, ny, Q)
    expect(await p.feilkode(ny, 'select public.personal_aktiviteter($1, $2, $3)', [Q, iDag, iDag])).toBe('42501')
  })

  it('gir ingen utenfor fagmiljøet noe, også ikke dets lokale administrator eller en systemarkitekt (A-AKT-02 negativt)', async () => {
    const kall = [
      ['select public.personal_aktiviteter($1, $2, $3)', [Q, iDag, iDag]],
      ['select public.personal_aktivitetsserier($1, $2, $3)', [Q, iDag, iDag]],
      ['select public.personal_opprett_aktivitet($1, $2)', [Q, JSON.stringify(aktivitet())]],
    ] as const
    for (const person of [r.Rita, r.Rune, 'systemarkitekt', 'adminA', 'vanligA']) {
      for (const [sql, arg] of kall) expect(['42501', 'P0002'], `${person}: ${sql}`).toContain(await p.feilkode(person, sql, [...arg]))
    }
    // Og ikke i R heller, fra Q.
    expect(['42501', 'P0002']).toContain(await p.feilkode(k.Ada, 'select public.personal_aktiviteter($1, $2, $3)', [R, iDag, iDag]))
  })

  it('kan ikke velge personer fra et annet fagmiljø, og en tom målgruppe avvises', async () => {
    expect(await p.feilkode(k.Ada, 'select public.personal_opprett_aktivitet($1, $2)', [Q, JSON.stringify(aktivitet({ malgruppe: { type: 'personer', personer: [m.Rita!] } }))])).toBe('22023')
    expect(await p.feilkode(k.Ada, 'select public.personal_opprett_aktivitet($1, $2)', [Q, JSON.stringify(aktivitet({ malgruppe: { type: 'personer', personer: [] } }))])).toBe('22023')
  })
})

describe('eierskap og rettigheter (A-AKT-03)', () => {
  it('lar eieren administrere egne aktiviteter utenfor målgruppen, og bare eieren og den lokale administratoren', async () => {
    const s = await opprett(k.Kari, aktivitet({ tittel: 'Karis møte for Ola', start: addDays(iDag, 5), malgruppe: { type: 'personer', personer: [m.Ola!] } }))
    expect((await mine(k.Kari)).some((f) => f.tittel === 'Karis møte for Ola')).toBe(false)
    expect((await serier(k.Kari)).serier.map((x) => x.tittel)).toContain('Karis møte for Ola')
    const olas = (await mine(k.Ola)).find((f) => f.tittel === 'Karis møte for Ola')!
    expect(olas.kan_endre).toBe(false)
    // Kollegaen, vaktplanansvarlig og en annen kollega kan ikke endre den.
    for (const person of [k.Ola, k.Per, k.Lis]) {
      expect((await endreFeil(person, s, 'hele', null, aktivitet({ tittel: 'Kapret', start: addDays(iDag, 5) })))?.code, person).toBe('42501')
      expect((await serier(person)).serier.map((x) => x.id)).not.toContain(s.id)
    }
    const etter = await endre(k.Kari, s, 'hele', null, aktivitet({ tittel: 'Karis møte (flyttet)', start: addDays(iDag, 6), malgruppe: { type: 'personer', personer: [m.Ola!] } }))
    expect(etter[0]).toMatchObject({ tittel: 'Karis møte (flyttet)', start: addDays(iDag, 6) })
    expect(etter[0]!.revisjon).toBeGreaterThan(s.revisjon)
    // Den lokale administratoren kan.
    const adas = (await serier(k.Ada)).serier.find((x) => x.id === s.id)!
    expect((await serier(k.Ada)).kan).toEqual({ administrere_alle: true, overfore: true })
    expect((await serier(k.Kari)).kan).toEqual({ administrere_alle: false, overfore: false })
    await slett(k.Ada, adas, 'hele', null)
    expect((await mine(k.Ola)).some((f) => f.tittel.startsWith('Karis møte'))).toBe(false)
  })

  it('avviser en endring fra en eldre revisjon (PT409) og en ukjent aktivitet (P0002)', async () => {
    const s = await opprett(k.Kari, aktivitet({ tittel: 'Revisjonsprøve' }))
    await endre(k.Kari, s, 'hele', null, aktivitet({ tittel: 'Revisjonsprøve 2' }))
    expect((await endreFeil(k.Kari, s, 'hele', null, aktivitet({ tittel: 'Revisjonsprøve 3' })))?.code).toBe('PT409')
    expect((await endreFeil(k.Kari, { id: '00000000-0000-4000-8000-00000000abcd', revisjon: 1 }, 'hele', null, aktivitet()))?.code).toBe('P0002')
  })
})

describe('seriene (§9.3)', () => {
  it('endrer og sletter bare denne, og lar den følge serien igjen', async () => {
    const start = addDays(iDag, 1)
    let s: Aktivitetsserie | undefined = await opprett(k.Ola, aktivitet({ tittel: 'Morgenmøte', start, regel: { frekvens: 'dag', intervall: 1, fridager: true, slutt: { type: 'antall', antall: 5 } } }))
    const andre = addDays(start, 1)
    ;[s] = await endre(k.Ola, s!, 'bare_denne', andre, aktivitet({ tittel: 'Morgenmøte (lang)', start: andre, fra: 8 * 60, til: 11 * 60 }))
    ;[s] = await slett(k.Ola, s!, 'bare_denne', addDays(start, 2))
    const liste = (await mine(k.Ola)).filter((f) => f.tittel.startsWith('Morgenmøte'))
    expect(liste.map((f) => [f.dato, f.tittel, f.endret])).toEqual([
      [start, 'Morgenmøte', false],
      [andre, 'Morgenmøte (lang)', true],
      [addDays(start, 3), 'Morgenmøte', false],
      [addDays(start, 4), 'Morgenmøte', false],
    ])
    // Ingen dublett: den endrede har den opprinnelige ID-en.
    expect(liste[1]!.id).toBe(`${s!.rot}:${andre}`)
    ;[s] = (await p.kall<Svar>(k.Ola, 'select public.personal_gjenopprett_aktivitet($1, $2, $3, $4)', [Q, s!.id, s!.revisjon, addDays(start, 2)])).serier
    expect(datoer(await mine(k.Ola), 'Morgenmøte')).toEqual([start, addDays(start, 2), addDays(start, 3), addDays(start, 4)])
  })

  it('deler serien ved «denne og alle fremtidige» uten å endre antallet eller gi dubletter', async () => {
    const start = addDays(iDag, 2)
    const s = await opprett(k.Ola, aktivitet({ tittel: 'Kurs', start, regel: ukentlig([ukedag(start)], { type: 'antall', antall: 5 }) as never }))
    const tredje = addDays(start, 14)
    const etter = await endre(k.Ola, s, 'fremtidige', tredje, aktivitet({ tittel: 'Kurs (nytt rom)', start: tredje, regel: s.regel }))
    expect(etter).toHaveLength(2)
    expect(etter.every((x) => x.rot === s.rot)).toBe(true)
    expect(etter[0]).toMatchObject({ slutt: addDays(tredje, -1), tittel: 'Kurs' })
    expect(etter[1]).toMatchObject({ gyldig_fra: tredje, start, tittel: 'Kurs (nytt rom)' })
    const liste = (await mine(k.Ola, iDag, addDays(iDag, 90))).filter((f) => f.tittel.startsWith('Kurs'))
    expect(liste.map((f) => [f.dato, f.tittel])).toEqual([
      [start, 'Kurs'],
      [addDays(start, 7), 'Kurs'],
      [tredje, 'Kurs (nytt rom)'],
      [addDays(start, 21), 'Kurs (nytt rom)'],
      [addDays(start, 28), 'Kurs (nytt rom)'],
    ])
    expect(new Set(liste.map((f) => f.id)).size).toBe(5)
    // «Hele gjentakelsen» gjelder fra i dag: en ny dato før i dag avvises (§13).
    expect((await endreFeil(k.Ola, etter[1]!, 'hele', null, aktivitet({ start: addDays(iDag, -1), regel: s.regel })))?.code).toBe('22023')
    // «Denne og alle fremtidige» kan ikke begynne før delen den erstatter.
    expect((await endreFeil(k.Ola, etter[1]!, 'fremtidige', tredje, aktivitet({ start: addDays(tredje, -1), regel: s.regel })))?.code).toBe('22023')
  })

  it('lar «denne og alle fremtidige» fra et eldre segment gjelde de senere, med fasen, antallet og unntakene', async () => {
    const start = addDays(iDag, 1)
    const regel = { frekvens: 'uke', intervall: 2, ukedager: [ukedag(start)], fridager: true, slutt: { type: 'antall', antall: 6 } }
    const uker = (n: number) => addDays(start, 14 * n)
    const s = await opprett(k.Ola, aktivitet({ tittel: 'Fase A', start, regel: regel as never }))
    let [s0, s1] = await endre(k.Ola, s, 'fremtidige', uker(3), aktivitet({ tittel: 'Fase B', start: uker(3), regel: regel as never }))
    // Svaret har hele roten med den nye revisjonen.
    ;[s0, s1] = await slett(k.Ola, s1!, 'bare_denne', uker(4))
    // Samme gjentakelse fra det eldre segmentet: tittelen følger med, unntaket og antallet står.
    ;[s0, s1] = await endre(k.Ola, s0!, 'fremtidige', uker(1), aktivitet({ tittel: 'Fase C', start: uker(1), regel: regel as never }))
    const liste = (await mine(k.Ola, iDag, addDays(iDag, 120))).filter((f) => f.tittel.startsWith('Fase'))
    expect(liste.map((f) => [f.dato, f.tittel])).toEqual([
      [start, 'Fase A'],
      [uker(1), 'Fase C'],
      [uker(2), 'Fase C'],
      [uker(3), 'Fase C'],
      [uker(5), 'Fase C'],
    ])
    expect(new Set(liste.map((f) => f.id)).size).toBe(5)
    const segmenter = (await serier(k.Ola, iDag, addDays(iDag, 120))).serier.filter((x) => x.rot === s.rot)
    expect(segmenter).toHaveLength(3)
    expect(segmenter.every((x) => x.start === start)).toBe(true)
    // En ny gjentakelse fra det eldre segmentet slår de senere sammen med det nye.
    const ny = { frekvens: 'uke', intervall: 1, ukedager: [ukedag(start)], fridager: true, slutt: { type: 'antall', antall: 3 } }
    const [, ...resten] = await endre(k.Ola, s1!, 'fremtidige', uker(1), aktivitet({ tittel: 'Fase D', start: uker(1), regel: ny as never }))
    expect(resten).toHaveLength(1)
    expect(datoer(await mine(k.Ola, iDag, addDays(iDag, 120)), 'Fase D')).toEqual([uker(1), addDays(uker(1), 7), addDays(uker(1), 14)])
    // Slettingen fra det eldste segmentet tar også de senere.
    const forste = (await serier(k.Ola, iDag, addDays(iDag, 120))).serier.find((x) => x.rot === s.rot && x.gyldig_fra === null)!
    const igjen = await slett(k.Ola, forste, 'fremtidige', start)
    expect(igjen).toEqual([])
    expect((await mine(k.Ola, iDag, addDays(iDag, 120))).filter((f) => f.tittel.startsWith('Fase'))).toEqual([])
  })

  it('gjelder bare delen den innloggede kan administrere, og sier hvor langt den går', async () => {
    const start = addDays(iDag, 1)
    const regel = ukentlig([ukedag(start)])
    const s = await opprett(k.Kari, aktivitet({ tittel: 'Eierdel', start, regel: regel as never }))
    await overfor(k.Ada, s, addDays(start, 14), k.Ola)
    const [kari0] = (await serier(k.Kari)).serier.filter((x) => x.rot === s.rot)
    expect(kari0!.grense).toBe(addDays(start, 14))
    // Karis nye gjentakelse fra uke to gjelder hennes del, og Olas står.
    const ny = ukentlig([ukedag(addDays(start, 1))])
    const kari = await endre(k.Kari, kari0!, 'fremtidige', addDays(start, 7), aktivitet({ tittel: 'Karis takt', start: addDays(start, 8), regel: ny as never }))
    expect(kari.map((x) => [x.tittel, x.slutt])).toEqual([
      ['Eierdel', addDays(start, 6)],
      ['Karis takt', addDays(start, 13)],
    ])
    const liste = await mine(k.Kari, iDag, addDays(start, 27))
    expect(datoer(liste, 'Karis takt')).toEqual([addDays(start, 8)])
    expect(datoer(liste, 'Eierdel')).toEqual([start, addDays(start, 14), addDays(start, 21)])
    // «Hele gjentakelsen» fra den senere delen hennes sletter delene hennes fra i dag, ikke Olas.
    expect(await slett(k.Kari, kari[1]!, 'hele', null)).toEqual([])
    expect(datoer(await mine(k.Kari, iDag, addDays(start, 27)), 'Eierdel')).toEqual([addDays(start, 14), addDays(start, 21)])
    expect((await serier(k.Ola)).serier.filter((x) => x.rot === s.rot).map((x) => [x.tittel, x.grense])).toEqual([['Eierdel', null]])
  })

  it('avviser en ny gjentakelse over et bytte av eier for administratoren, og tar ellers hele roten', async () => {
    const start = addDays(iDag, 1)
    const regel = ukentlig([ukedag(start)])
    const s = await opprett(k.Kari, aktivitet({ tittel: 'Eierbytte', start, regel: regel as never }))
    const [k0] = await overfor(k.Ada, s, addDays(start, 14), k.Ola)
    expect(k0!.grense).toBeNull()
    // Den lokale administratoren kan ikke flytte gjentakelsen over byttet, men kan endre teksten.
    const annen = ukentlig([ukedag(addDays(start, 1))])
    expect((await endreFeil(k.Ada, k0!, 'fremtidige', addDays(start, 7), aktivitet({ start: addDays(start, 8), regel: annen as never })))?.code).toBe('22023')
    let etter = await endre(k.Ada, k0!, 'fremtidige', addDays(start, 7), aktivitet({ tittel: 'Felles tekst', start: addDays(start, 7), regel: regel as never }))
    expect(etter.map((x) => [x.eier?.id, x.tittel])).toEqual([
      [k.Kari, 'Eierbytte'],
      [k.Kari, 'Felles tekst'],
      [k.Ola, 'Felles tekst'],
    ])
    // «Hele gjentakelsen» fra det siste segmentet gjelder hele roten fra i dag.
    etter = await endre(k.Ada, etter[2]!, 'hele', null, aktivitet({ tittel: 'Hele', start: addDays(start, 14), regel: regel as never }))
    expect(etter.map((x) => x.tittel)).toEqual(['Hele', 'Hele', 'Hele'])
    expect(datoer(await mine(k.Kari, iDag, addDays(iDag, 30)), 'Hele')).toEqual([start, addDays(start, 7), addDays(start, 14), addDays(start, 21), addDays(start, 28)].filter((d) => d <= addDays(iDag, 30)))
    // Overføringen fra et eldre segment tar med de senere.
    etter = await overfor(k.Ada, etter[0]!, addDays(start, 7), k.Lis)
    expect(etter.map((x) => x.eier?.id)).toEqual([k.Kari, k.Lis, k.Lis])
  })

  it('endrer «hele serien» bare fra i dag: tidligere forekomster står (§9.3)', async () => {
    const start = addDays(iDag, -14)
    const s = await tidligereSerie(k.Ola, start, { frekvens: 'dag', intervall: 7, fridager: true, slutt: { type: 'aldri' } }, { tittel: 'Gammel serie', malgruppe: { type: 'personer', personer: [m.Ola!] } })
    const forste = (await p.db.query<{ d: string }>('select personal.forste_aktivitetsdato(s, $2)::text as d from personal.aktivitetsserier s where id = $1', [s.id, iDag])).rows[0]!.d
    expect(forste).toBe(iDag)
    const etter = await endre(k.Ola, s, 'hele', null, aktivitet({ tittel: 'Ny serie', start: forste, regel: s.regel, malgruppe: { type: 'personer', personer: [m.Ola!] } }))
    expect(etter.map((x) => [x.tittel, x.slutt, x.gyldig_fra])).toEqual([
      ['Gammel serie', addDays(iDag, -1), null],
      ['Ny serie', null, iDag],
    ])
    const liste = await mine(k.Ola, start, addDays(iDag, 7))
    expect(liste.filter((f) => f.tittel === 'Gammel serie').map((f) => f.dato)).toEqual([start, addDays(start, 7)])
    expect(liste.filter((f) => f.tittel === 'Ny serie').map((f) => f.dato)).toEqual([iDag, addDays(iDag, 7)])
    // «Hele gjentakelsen» velges ikke fra en tidligere forekomst (§13).
    expect((await endreFeil(k.Ola, etter[0]!, 'hele', start, aktivitet({ tittel: 'Ny serie', start, regel: s.regel })))?.code).toBe('22023')
    // «Hele gjentakelsen» fra den tidligere delen sletter hele roten fra i dag, og den gamle står.
    expect(await slett(k.Ola, etter[0]!, 'hele', null)).toHaveLength(1)
    expect((await mine(k.Ola, start, addDays(iDag, 30))).filter((f) => f.tittel.endsWith('serie')).map((f) => f.dato)).toEqual([start, addDays(start, 7)])
  })
})

describe('avholdte forekomster (§9.3)', () => {
  it('står når serien slettes fra en dato etter den opprinnelige datoen, eller får en ny gjentakelse', async () => {
    const start = addDays(iDag, -14)
    const regel = { frekvens: 'dag', intervall: 7, fridager: true, slutt: { type: 'aldri' } }
    let s = await tidligereSerie(k.Ola, start, regel, { tittel: 'Avholdtserie' })
    await flyttRett(s.id, addDays(iDag, 7), addDays(iDag, -3), 'Flyttet og avholdt')
    s = (await serier(k.Ola, start, addDays(iDag, 30))).serier.find((x) => x.id === s.id)!
    const [igjen] = await slett(k.Ola, s, 'fremtidige', iDag)
    expect(igjen).toMatchObject({ slutt: addDays(iDag, -1) })
    const liste = await mine(k.Ola, start, addDays(iDag, 30))
    expect(datoer(liste, 'Flyttet og avholdt')).toEqual([addDays(iDag, -3)])
    expect(datoer(liste, 'Avholdtserie')).toEqual([start, addDays(start, 7)])

    let t = await tidligereSerie(k.Ola, start, regel, { tittel: 'Ny regel' })
    await flyttRett(t.id, addDays(iDag, 14), addDays(iDag, -2), 'Også avholdt')
    t = (await serier(k.Ola, start, addDays(iDag, 30))).serier.find((x) => x.id === t.id)!
    await endre(k.Ola, t, 'fremtidige', iDag, aktivitet({ tittel: 'Ny regel', start: iDag, regel: { frekvens: 'dag', intervall: 1, fridager: true, slutt: { type: 'antall', antall: 2 } } as never }))
    expect(datoer(await mine(k.Ola, start, addDays(iDag, 30)), 'Også avholdt')).toEqual([addDays(iDag, -2)])
  })
})

describe('overføring av eierskap (A-AKT-04)', () => {
  it('deler serien ved datoen: tidligere forekomster beholder eieren, den nye eier bare det nye', async () => {
    const start = addDays(iDag, -7)
    const s = await tidligereSerie(k.Kari, start, ukentlig([ukedag(start)]), { tittel: 'Arbeidsmøte' })
    // Et unntak etter datoen følger med til den nye eieren.
    const [s1] = await endre(k.Kari, s, 'bare_denne', addDays(start, 14), aktivitet({ tittel: 'Arbeidsmøte (flyttet)', start: addDays(start, 15) }))
    // Bare den lokale administratoren kan overføre.
    for (const person of [k.Kari, k.Per, k.Ola]) expect(await overforKode(person, s1!, iDag, k.Ola), person).toBe('42501')
    // Ugyldig eier: utenfor fagmiljøet, eller ingen.
    expect(await overforKode(k.Ada, s1!, iDag, r.Rita)).toBe('22023')
    expect(await overforKode(k.Ada, s1!, addDays(iDag, -1), k.Ola)).toBe('22023')
    const etter = await overfor(k.Ada, s1!, iDag, k.Ola)
    expect(etter.map((x) => [x.eier?.id, x.slutt ?? null, x.gyldig_fra])).toEqual([
      [k.Kari, addDays(start, 6), null],
      [k.Ola, null, addDays(start, 7)],
    ])
    expect(etter[1]!.unntak.map((u) => u.dato)).toEqual([addDays(start, 14)])
    expect(etter[0]!.opprettet_av?.id).toBe(k.Kari)
    // Kari kan ikke lenger endre det nye, Ola ikke det gamle.
    expect((await endreFeil(k.Kari, etter[1]!, 'hele', null, aktivitet({ start: addDays(start, 7), regel: s.regel })))?.code).toBe('42501')
    expect((await endreFeil(k.Ola, etter[0]!, 'hele', null, aktivitet({ start, regel: s.regel })))?.code).toBe('42501')
    // Samtidig endring: en eldre revisjon gir PT409.
    expect(await overforKode(k.Ada, s1!, iDag, k.Lis)).toBe('PT409')
    // Loggen viser overføringen for den nye eieren (bare det som angår hans del), administratoren alt, og ikke andre.
    expect((await logg(k.Ola, s.rot)).map((l) => l.handling)).toEqual(['overfort'])
    expect((await logg(k.Ada, s.rot)).map((l) => l.handling)).toEqual(['endret', 'overfort'])
    expect((await logg(k.Ada, s.rot)).at(-1)!.aktor?.id).toBe(k.Ada)
    expect(await p.feilkode(k.Per, 'select public.personal_aktivitetslogg($1, $2)', [Q, s.rot])).toBe('P0002')
  })

  it('lar den lokale administratoren overføre når eieren har sluttet, og avviser en eier som har sluttet', async () => {
    const eks = await opprettBruker(p.db, { brukernavn: 'test.akt.eks', fornavn: 'Eks', etternavn: 'Testesen', rolle: 'user' })
    await opprettMedlem(p.db, eks, Q, { primaer: true })
    const s = await opprett(eks, aktivitet({ tittel: 'Eks sitt møte', start: addDays(iDag, 9) }))
    await avsluttMedlemskap(p.db, eks, Q)
    expect(await overforKode(k.Ada, s, iDag, eks)).toBe('22023')
    const [etter] = await overfor(k.Ada, s, iDag, k.Lis)
    expect(etter!.eier?.id).toBe(k.Lis)
  })
})

describe('svarene og loggen etter myndigheten (§9.5)', () => {
  it('gir eieren bare sine deler av roten, den lokale administratoren alt, og deltakere og vaktplanansvarlig ingen serie', async () => {
    const start = addDays(iDag, 1)
    const regel = ukentlig([ukedag(start)])
    const inn = (tittel: string, dato: string) => aktivitet({ tittel, start: dato, malgruppe: { type: 'personer', personer: [m.Lis!] } })
    const s = await opprett(k.Kari, aktivitet({ tittel: 'Delt rot', start, regel: regel as never, malgruppe: { type: 'personer', personer: [m.Lis!] } }))
    expect((await overfor(k.Ada, s, addDays(start, 14), k.Ola)).map((x) => x.eier?.id)).toEqual([k.Kari, k.Ola])
    const del = async (person: string) =>
      (await serier(person, iDag, addDays(iDag, 60))).serier.filter((x) => x.rot === s.rot).sort((a, b) => (a.gyldig_fra ?? '').localeCompare(b.gyldig_fra ?? ''))
    // Hver eier endrer sin del og får bare den tilbake.
    const kari = await endreSvar(k.Kari, (await del(k.Kari))[0]!, 'bare_denne', start, inn('Karis del', start))
    expect(kari.serier.map((x) => x.eier?.id)).toEqual([k.Kari])
    const ola = await endreSvar(k.Ola, (await del(k.Ola))[0]!, 'bare_denne', addDays(start, 14), inn('Olas del', addDays(start, 14)))
    expect(ola.serier.map((x) => x.eier?.id)).toEqual([k.Ola])
    // Den lokale administratoren får hele roten.
    const ada = await endreSvar(k.Ada, (await del(k.Ada))[0]!, 'bare_denne', addDays(start, 7), inn('Adas endring', addDays(start, 7)))
    expect(ada.serier.map((x) => x.eier?.id)).toEqual([k.Kari, k.Ola])
    // Deltakeren og vaktplanansvarlig ser ingen serie, revisjon eller logg.
    const lis = (await mine(k.Lis)).filter((f) => f.id.startsWith(s.rot))
    expect(lis.length).toBeGreaterThan(2)
    expect(lis.every((f) => !f.kan_endre && !('serie' in f) && !('revisjon' in f))).toBe(true)
    for (const person of [k.Lis, k.Per]) {
      expect(await del(person), person).toEqual([])
      expect(await p.feilkode(person, 'select public.personal_aktivitetslogg($1, $2)', [Q, s.rot]), person).toBe('P0002')
      expect(await angreKode(person, ada.logg), person).toBe('42501')
    }
    // Loggen: hver eier ser bare endringene av sin del, og bildene bare med den.
    const karis = await logg(k.Kari, s.rot)
    expect(karis.map((l) => l.handling)).toEqual(['opprettet', 'overfort', 'endret', 'endret'])
    const olas = await logg(k.Ola, s.rot)
    expect(olas.map((l) => l.handling)).toEqual(['overfort', 'endret'])
    for (const l of [...karis, ...olas]) {
      const eiere = new Set([...(l.foer ?? []), ...l.etter].map((x) => x.eier?.id))
      expect(eiere.size, l.handling).toBe(1)
    }
    expect((await logg(k.Ada, s.rot)).map((l) => l.handling)).toEqual(['opprettet', 'overfort', 'endret', 'endret', 'endret'])
  })
})

describe('flyttede forekomster følger den faktiske datoen (§9.3)', () => {
  it('overfører en flyttet forekomst etter den faktiske datoen, med den samme identiteten', async () => {
    const { s, uke } = await flyttetSerie(k.Kari, 'Flytt O')
    const etter = await overfor(k.Ada, s, uke(2), k.Ola)
    expect(etter.map((x) => [x.eier?.id, x.opprinnelig, x.opprinnelig ? x.start : x.gyldig_fra])).toEqual([
      [k.Kari, null, null],
      [k.Kari, uke(4), addDays(uke(1), 1)],
      [k.Ola, null, uke(2)],
      [k.Ola, uke(0), addDays(uke(3), 1)],
    ])
    const liste = await omraade(k.Kari)
    const fram = liste.find((f) => f.tittel === 'Flytt O fram')!
    const tilbake = liste.find((f) => f.tittel === 'Flytt O tilbake')!
    expect([fram.id, fram.dato]).toEqual([`${s.rot}:${uke(0)}`, addDays(uke(3), 1)])
    expect([tilbake.id, tilbake.dato]).toEqual([`${s.rot}:${uke(4)}`, addDays(uke(1), 1)])
    expect(new Set(iderI(liste, s.rot)).size).toBe(iderI(liste, s.rot).length)
    expect(datoer(liste, 'Flytt O')).toEqual([uke(1), uke(2), uke(3), uke(5), uke(6), uke(7), uke(8), uke(9)].filter((d) => d <= addDays(iDag, 70)))
    // Den nye eieren endrer den som nå er hans, og Kari den som ble igjen.
    expect(fram.kan_endre).toBe(false)
    const olasFram = etter[3]!
    await endre(k.Ola, olasFram, 'hele', null, aktivitet({ tittel: 'Olas fram', start: olasFram.start }))
    const karisTilbake = (await serier(k.Kari)).serier.find((x) => x.opprinnelig === uke(4) && x.rot === s.rot)!
    expect((await endreFeil(k.Ola, karisTilbake, 'hele', null, aktivitet({ start: karisTilbake.start })))?.code).toBe('42501')
    // Den kan ikke følge serien igjen; den står for seg selv.
    const kari0 = (await serier(k.Kari)).serier.find((x) => x.rot === s.rot && !x.opprinnelig)!
    expect(await p.feilkode(k.Kari, 'select public.personal_gjenopprett_aktivitet($1, $2, $3, $4)', [Q, kari0.id, kari0.revisjon, uke(4)])).toBe('22023')
  })

  it('sletter fra en dato etter den faktiske datoen: den flyttet fram går, den flyttet tilbake står', async () => {
    const { s, uke } = await flyttetSerie(k.Ola, 'Flytt S')
    const igjen = await slett(k.Ola, s, 'fremtidige', uke(2))
    expect(igjen.map((x) => [x.opprinnelig, x.slutt])).toEqual([
      [null, addDays(uke(2), -1)],
      [uke(4), null],
    ])
    const liste = await omraade(k.Ola)
    expect(datoer(liste, 'Flytt S fram')).toEqual([])
    expect(datoer(liste, 'Flytt S tilbake')).toEqual([addDays(uke(1), 1)])
    expect(datoer(liste, 'Flytt S')).toEqual([uke(1)])
    // «Hele gjentakelsen» tar også den som står for seg selv.
    expect(await slett(k.Ola, igjen[0]!, 'hele', null)).toEqual([])
    expect((await omraade(k.Ola)).filter((f) => f.id.startsWith(s.rot))).toEqual([])
  })

  it('endrer fra en dato med en ny gjentakelse: den flyttet tilbake står med sitt innhold, den flyttet fram får endringen, ingen dubletter', async () => {
    const { s, uke } = await flyttetSerie(k.Lis, 'Flytt E')
    const ny = { frekvens: 'uke', intervall: 2, ukedager: [ukedag(uke(2))], fridager: true, slutt: { type: 'aldri' } }
    const etter = await endre(k.Lis, s, 'fremtidige', uke(2), aktivitet({ tittel: 'Flytt E ny', start: uke(2), regel: ny as never }))
    expect(etter.map((x) => x.opprinnelig)).toEqual([null, uke(4), null])
    const liste = await omraade(k.Lis)
    expect(datoer(liste, 'Flytt E tilbake')).toEqual([addDays(uke(1), 1)])
    // Den flyttet fram er etter datoen og får det som ble endret (tittelen), men beholder datoen sin.
    expect(datoer(liste, 'Flytt E fram')).toEqual([])
    expect(datoer(liste, 'Flytt E')).toEqual([uke(1)])
    // Uke 4 er forekomsten som ble flyttet tilbake (den samme identiteten), så den kommer ikke to ganger.
    expect(datoer(liste, 'Flytt E ny')).toEqual([uke(2), addDays(uke(3), 1), uke(6), uke(8)].filter((d) => d <= addDays(iDag, 70)))
    const ider = iderI(liste, s.rot)
    expect(new Set(ider).size).toBe(ider.length)
  })

  it('endrer og sletter bare denne etter den faktiske datoen, også når den opprinnelige er før i dag', async () => {
    const start = addDays(iDag, -14)
    let s = await tidligereSerie(k.Ola, start, { frekvens: 'dag', intervall: 7, fridager: true, slutt: { type: 'aldri' } }, { tittel: 'Utsatt' })
    await flyttRett(s.id, addDays(iDag, -7), addDays(iDag, 2), 'Utsatt til senere')
    s = (await serier(k.Ola, start, addDays(iDag, 30))).serier.find((x) => x.id === s.id)!
    s = (await endre(k.Ola, s, 'bare_denne', addDays(iDag, -7), aktivitet({ tittel: 'Utsatt igjen', start: addDays(iDag, 3) })))[0]!
    const f = (await mine(k.Ola, start, addDays(iDag, 7))).find((x) => x.tittel === 'Utsatt igjen')!
    expect([f.id, f.dato]).toEqual([`${s!.rot}:${addDays(iDag, -7)}`, addDays(iDag, 3)])
    // Også til en dato før i dag, og en forekomst som faktisk er før i dag (§13).
    s = (await endre(k.Ola, s!, 'bare_denne', addDays(iDag, -7), aktivitet({ tittel: 'Utsatt til i går', start: addDays(iDag, -1) })))[0]!
    s = (await endre(k.Ola, s!, 'bare_denne', start, aktivitet({ tittel: 'Første rettet', start })))[0]!
    expect((await mine(k.Ola, start, addDays(iDag, 7))).filter((x) => x.id.startsWith(s!.rot)).map((x) => [x.dato, x.tittel])).toEqual([
      [start, 'Første rettet'],
      [addDays(iDag, -1), 'Utsatt til i går'],
      [iDag, 'Utsatt'],
      [addDays(iDag, 7), 'Utsatt'],
    ])
    s = (await slett(k.Ola, s!, 'bare_denne', addDays(iDag, -7)))[0]!
    expect(datoer(await mine(k.Ola, start, addDays(iDag, 7)), 'Utsatt til i går')).toEqual([])
    // Den kan følge serien igjen, også når den opprinnelige datoen er passert.
    s = (await p.kall<Svar>(k.Ola, 'select public.personal_gjenopprett_aktivitet($1, $2, $3, $4)', [Q, s!.id, s!.revisjon, addDays(iDag, -7)])).serier[0]!
    expect(datoer(await mine(k.Ola, start, addDays(iDag, 7)), 'Utsatt')).toEqual([addDays(iDag, -7), iDag, addDays(iDag, 7)])
    // En kollega som ikke eier serien, endrer den heller ikke bakover i tid.
    expect((await endreFeil(k.Kari, s!, 'bare_denne', start, aktivitet({ start })))?.code).toBe('42501')
  })

  it('legger inn, endrer og sletter aktiviteter før i dag, og «denne og alle fremtidige» fra en tidligere dato (§13)', async () => {
    // En enkelt aktivitet i forrige uke, av en kollega.
    const forrige = addDays(iDag, -6)
    const en = await opprett(k.Kari, aktivitet({ tittel: 'Kurs i forrige uke', start: forrige, fra: null, til: null }))
    expect(datoer(await mine(k.Ola, addDays(iDag, -10), iDag), 'Kurs i forrige uke')).toEqual([forrige])
    const flyttet = (await endre(k.Kari, en, 'hele', null, aktivitet({ tittel: 'Kurs i forrige uke', start: addDays(forrige, -1), fra: null, til: null })))[0]!
    expect(datoer(await mine(k.Ola, addDays(iDag, -10), iDag), 'Kurs i forrige uke')).toEqual([addDays(forrige, -1)])
    expect(await slett(k.Kari, flyttet, 'hele', null)).toEqual([])
    expect(datoer(await mine(k.Ola, addDays(iDag, -10), iDag), 'Kurs i forrige uke')).toEqual([])

    // En ukentlig serie som begynte for tre uker siden: «denne og alle fremtidige» fra to uker siden deler den der.
    const start = addDays(iDag, -21)
    const s = await tidligereSerie(k.Kari, start, { frekvens: 'dag', intervall: 7, fridager: true, slutt: { type: 'aldri' } }, { tittel: 'Bakovermøte' })
    const fra = addDays(iDag, -14)
    const etter = await endre(k.Kari, s, 'fremtidige', fra, aktivitet({ tittel: 'Bakovermøte (nytt rom)', start: fra, fra: null, til: null, regel: s.regel as never }))
    expect(etter.map((x) => [x.tittel, x.slutt, x.gyldig_fra])).toEqual([
      ['Bakovermøte', addDays(fra, -1), null],
      ['Bakovermøte (nytt rom)', null, fra],
    ])
    const liste = await mine(k.Kari, start, addDays(iDag, 7))
    expect(datoer(liste, 'Bakovermøte')).toEqual([start])
    expect(datoer(liste, 'Bakovermøte (nytt rom)')).toEqual([fra, addDays(fra, 7), iDag, addDays(iDag, 7)])
    // Sletting fra en tidligere dato tar den og alle etter.
    await slett(k.Kari, etter[1]!, 'fremtidige', addDays(fra, 7))
    expect((await mine(k.Kari, start, addDays(iDag, 7))).filter((f) => f.id.startsWith(s.rot)).map((f) => f.dato)).toEqual([start, fra])
  })

  it('endrer teksten fra en senere del med en annen takt: hver del beholder sin', async () => {
    const start = addDays(iDag, 1)
    const uke = (n: number) => addDays(start, 7 * n)
    const s = await opprett(k.Ola, aktivitet({ tittel: 'Takt', start, regel: ukentlig([ukedag(start)]) as never }))
    const annen = { frekvens: 'uke', intervall: 2, ukedager: [ukedag(start)], fridager: true, slutt: { type: 'aldri' } }
    const [, s1] = await endre(k.Ola, s, 'fremtidige', uke(2), aktivitet({ tittel: 'Takt', start: uke(2), regel: annen as never }))
    // Klienten sender delen den åpnet, med dens første dato fra i dag og dens regel.
    const etter = await endre(k.Ola, s1!, 'hele', null, aktivitet({ tittel: 'Takt ny', start: s1!.start, regel: s1!.regel }))
    expect(etter.map((x) => [x.tittel, x.regel])).toEqual([
      ['Takt ny', s.regel],
      ['Takt ny', annen],
    ])
    expect(datoer(await mine(k.Ola, iDag, addDays(iDag, 56)), 'Takt ny')).toEqual([uke(0), uke(1), uke(2), uke(4), uke(6)].filter((d) => d <= addDays(iDag, 56)))
  })

  it('sletter «denne og alle fremtidige» fra en forekomst flyttet tilbake, etter datoen den faktisk har', async () => {
    const { s, uke } = await flyttetSerie(k.Kari, 'Fra T')
    await slett(k.Kari, s, 'fremtidige', uke(4))
    expect((await omraade(k.Kari)).filter((f) => f.id.startsWith(s.rot)).map((f) => [f.tittel, f.dato])).toEqual([['Fra T', uke(1)]])
  })

  it('endrer «denne og alle fremtidige» fra en forekomst flyttet fram, etter datoen den faktisk har og bare det som er endret', async () => {
    const { s, uke } = await flyttetSerie(k.Kari, 'Felt')
    const fram = addDays(uke(3), 1)
    const utkast = aktivitet({ tittel: 'Felt ny', start: fram, regel: s.regel as never })
    const etter = await endre(k.Kari, s, 'fremtidige', uke(0), utkast)
    let liste = await omraade(k.Kari)
    expect(liste.find((f) => f.id === `${s.rot}:${uke(0)}`)).toMatchObject({ dato: fram, tittel: 'Felt ny' })
    expect(datoer(liste, 'Felt')).toEqual([uke(1), uke(2), uke(3)])
    expect(datoer(liste, 'Felt tilbake')).toEqual([addDays(uke(1), 1)])
    expect(datoer(liste, 'Felt ny')).toEqual([fram, uke(5), uke(6), uke(7), uke(8), uke(9)])
    // Så bare tiden, fra den samme forekomsten: titlene står, og forekomstene før datoen beholder tiden.
    await endre(k.Kari, etter.find((x) => x.id === s.id)!, 'fremtidige', uke(0), { ...utkast, fra: 600, til: 660 })
    liste = (await omraade(k.Kari)).filter((f) => f.id.startsWith(s.rot))
    expect(liste.map((f) => [f.dato, f.tittel, f.fra])).toEqual([
      [uke(1), 'Felt', 540],
      [addDays(uke(1), 1), 'Felt tilbake', 540],
      [uke(2), 'Felt', 540],
      [uke(3), 'Felt', 540],
      ...[fram, uke(5), uke(6), uke(7), uke(8), uke(9)].map((d) => [d, 'Felt ny', 600]),
    ])
    expect(new Set(iderI(liste, s.rot)).size).toBe(liste.length)
  })

  it('lar «hele serien», overføringen og slettingen gjelde den eneste fremtidige forekomsten når den er flyttet fra før i dag', async () => {
    const forbi = addDays(iDag, -7)
    const utsatt = addDays(iDag, 2)
    const lag = async (tittel: string) => {
      const x = await tidligereSerie(k.Kari, addDays(iDag, -14), { frekvens: 'dag', intervall: 7, fridager: true, slutt: { type: 'antall', antall: 2 } }, { tittel })
      await flyttRett(x.id, forbi, utsatt, `${tittel} utsatt`)
      return (await serier(k.Kari, addDays(iDag, -14), addDays(iDag, 30))).serier.find((y) => y.id === x.id)!
    }
    const iRoten = async (rot: string, person = k.Kari) =>
      (await mine(person, addDays(iDag, -14), addDays(iDag, 7))).filter((f) => f.id.startsWith(rot)).map((f) => [f.id, f.dato, f.tittel])
    const s = await lag('Fortid')
    const utkast = aktivitet({ tittel: 'Fortid ny', start: utsatt, fra: null, til: null, regel: s.regel as never })
    const [e] = await endre(k.Kari, s, 'hele', forbi, utkast)
    expect(await iRoten(s.rot)).toEqual([
      [`${s.rot}:${addDays(iDag, -14)}`, addDays(iDag, -14), 'Fortid'],
      [`${s.rot}:${forbi}`, utsatt, 'Fortid ny'],
    ])
    // En ny gjentakelse trenger en del med forekomster fra i dag; den har ingen.
    expect((await endreFeil(k.Kari, e!, 'hele', forbi, { ...utkast, regel: ukentlig([ukedag(utsatt)]) as never }))?.code).toBe('22023')
    const overfort = await overfor(k.Ada, e!, iDag, k.Ola)
    expect(overfort.map((x) => [x.eier?.id, x.opprinnelig, x.start])).toEqual([
      [k.Kari, null, addDays(iDag, -14)],
      [k.Ola, forbi, utsatt],
    ])
    expect((await mine(k.Ola, utsatt, utsatt)).find((f) => f.id === `${s.rot}:${forbi}`)?.kan_endre).toBe(true)
    for (const omfang of ['fremtidige', 'hele']) {
      const x = await lag(`Fortid ${omfang}`)
      await slett(k.Kari, x, omfang, forbi)
      expect(await iRoten(x.rot), omfang).toEqual([[`${x.rot}:${addDays(iDag, -14)}`, addDays(iDag, -14), `Fortid ${omfang}`]])
    }
  })

  it('finner en forekomst flyttet til før seriens første dato i administrasjonen, også for eieren utenfor målgruppen', async () => {
    const anker = addDays(iDag, 450)
    const malgruppe = { type: 'personer' as const, personer: [m.Ola!] }
    const s = await opprett(k.Kari, aktivitet({ tittel: 'Ankeret', start: anker, malgruppe, regel: ukentlig([ukedag(anker)], { type: 'antall', antall: 2 }) as never }))
    const fram = addDays(iDag, 1)
    await endre(k.Kari, s, 'bare_denne', anker, aktivitet({ tittel: 'Ankeret flyttet', start: fram, malgruppe }))
    expect((await serier(k.Kari, fram, fram)).serier.filter((x) => x.rot === s.rot).map((x) => x.id)).toEqual([s.id])
    expect((await mine(k.Kari, fram, fram)).filter((f) => f.id.startsWith(s.rot))).toEqual([])
    expect((await mine(k.Ola, fram, fram)).filter((f) => f.id.startsWith(s.rot)).map((f) => f.id)).toEqual([`${s.rot}:${anker}`])
  })

  it('finner en forekomst flyttet langt fram for datoen den har, også i administrasjonen', async () => {
    const start = addDays(iDag, 2)
    const s = await opprett(k.Kari, aktivitet({ tittel: 'Langt', start, regel: ukentlig([ukedag(start)], { type: 'antall', antall: 3 }) as never }))
    const langt = addDays(iDag, 450)
    await endre(k.Kari, s, 'bare_denne', start, aktivitet({ tittel: 'Langt fram', start: langt }))
    expect((await serier(k.Kari, langt, langt)).serier.filter((x) => x.rot === s.rot).map((x) => x.id)).toEqual([s.id])
    expect((await mine(k.Kari, langt, langt)).filter((f) => f.id.startsWith(s.rot)).map((f) => [f.id, f.tittel])).toEqual([[`${s.rot}:${start}`, 'Langt fram']])
  })
})

describe('angre og gjør om (§9.3)', () => {
  it('angrer og gjør om den siste endringen som nye kommandoer, med de samme radene', async () => {
    const start = addDays(iDag, 3)
    const regel = ukentlig([ukedag(start)])
    const ny = await opprettSvar(k.Kari, aktivitet({ tittel: 'Angre A', start, regel: regel as never }))
    const s = ny.serier[0]!
    const endret = await endreSvar(k.Kari, s, 'fremtidige', addDays(start, 7), aktivitet({ tittel: 'Angre B', start: addDays(start, 7), regel: regel as never }))
    expect(endret.serier).toHaveLength(2)
    // Bare den siste endringen kan angres, og bare av den som kan administrere hele roten.
    expect(await angreKode(k.Kari, ny.logg)).toBe('PT409')
    expect(await angreKode(k.Ola, endret.logg)).toBe('42501')
    expect(await angreKode(r.Rune, endret.logg)).toBe('P0002')
    const angret = await angre(k.Kari, endret.logg)
    expect(angret.serier.map((x) => [x.id, x.tittel, x.slutt])).toEqual([[s.id, 'Angre A', null]])
    expect(datoer(await mine(k.Kari, iDag, addDays(iDag, 30)), 'Angre B')).toEqual([])
    // Gjør om: den samme kommandoen mot angringen.
    const gjort = await angre(k.Kari, angret.logg)
    expect(gjort.serier.map((x) => [x.id, x.tittel])).toEqual(endret.serier.map((x) => [x.id, x.tittel]))
    expect(datoer(await mine(k.Kari, iDag, addDays(iDag, 30)), 'Angre A')).toEqual([start])
    expect((await logg(k.Kari, s.rot)).map((l) => l.handling)).toEqual(['opprettet', 'endret', 'angret', 'angret'])
    // En endring etterpå gjør den forrige angringen utdatert.
    await endre(k.Kari, gjort.serier[1]!, 'bare_denne', addDays(start, 14), aktivitet({ tittel: 'Angre C', start: addDays(start, 14) }))
    expect(await angreKode(k.Kari, gjort.logg)).toBe('PT409')
  })

  it('angrer en ny aktivitet, og en endring fra en dato som er passert (§13)', async () => {
    const ny = await opprettSvar(k.Ola, aktivitet({ tittel: 'Angre ny', start: addDays(iDag, 4) }))
    await angre(k.Ola, ny.logg)
    expect((await mine(k.Ola)).some((f) => f.tittel === 'Angre ny')).toBe(false)
    expect((await serier(k.Ola)).serier.some((x) => x.rot === ny.serier[0]!.rot)).toBe(false)
    const gammel = await opprettSvar(k.Ola, aktivitet({ tittel: 'Angre gammel', start: addDays(iDag, 4) }))
    await p.somServer(async (tx) => {
      await tx.query('set local session_replication_role = replica')
      await tx.query('update personal.aktivitetslogg set dato = $2 where id = $1', [gammel.logg, addDays(iDag, -1)])
    })
    await angre(k.Ola, gammel.logg)
    expect((await mine(k.Ola)).some((f) => f.tittel === 'Angre gammel')).toBe(false)
  })

  it('angrer og gjør om flere steg etter hverandre, hvert bare når radene det rørte, er slik det etterlot dem', async () => {
    const start = addDays(iDag, 5)
    const s = await opprett(k.Kari, aktivitet({ tittel: 'Steg A', start, regel: ukentlig([ukedag(start)]) as never }))
    const a = aktivitet({ tittel: 'Steg B', start, regel: s.regel as never })
    const en = await endreSvar(k.Kari, s, 'hele', null, a)
    const to = await endreSvar(k.Kari, en.serier[0]!, 'hele', null, { ...a, fra: 600, til: 660 })
    const naa = async () => (await mine(k.Kari, start, start)).filter((f) => f.id.startsWith(s.rot)).map((f) => [f.tittel, f.fra])
    expect(await naa()).toEqual([['Steg B', 600]])
    // Det første steget kan ikke angres før det andre: raden er ikke lenger slik det etterlot den.
    expect(await angreKode(k.Kari, en.logg)).toBe('PT409')
    const angret2 = await angre(k.Kari, to.logg)
    expect(await naa()).toEqual([['Steg B', 540]])
    const angret1 = await angre(k.Kari, en.logg)
    expect(await naa()).toEqual([['Steg A', 540]])
    await angre(k.Kari, angret1.logg)
    expect(await naa()).toEqual([['Steg B', 540]])
    const gjort = await angre(k.Kari, angret2.logg)
    expect(await naa()).toEqual([['Steg B', 600]])
    expect(gjort.serier.map((x) => [x.id, x.revisjon])).toEqual([[s.id, 7]])
  })

  it('angrer og gjør om sin egen del når en senere del har en annen eier, også etter at den andre har endret sin', async () => {
    const start = addDays(iDag, 1)
    const uke = (n: number) => addDays(start, 7 * n)
    const s = await opprett(k.Kari, aktivitet({ tittel: 'Del K', start, regel: ukentlig([ukedag(start)]) as never }))
    const [kari, ola] = await overfor(k.Ada, s, uke(3), k.Ola)
    const endret = await endreSvar(k.Kari, kari!, 'hele', null, aktivitet({ tittel: 'Del K ny', start, regel: s.regel as never }))
    expect(await angreKode(k.Ola, endret.logg)).toBe('42501')
    const angret = await angre(k.Kari, endret.logg)
    expect(datoer(await omraade(k.Kari), 'Del K')).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(uke))
    const olas = (await serier(k.Ola)).serier.find((x) => x.id === ola!.id)!
    await endre(k.Ola, olas, 'hele', null, aktivitet({ tittel: 'Del O', start: uke(3), regel: s.regel as never }))
    await angre(k.Kari, angret.logg)
    const liste = await omraade(k.Kari)
    expect(datoer(liste, 'Del K ny')).toEqual([uke(0), uke(1), uke(2)])
    expect(datoer(liste, 'Del O')).toEqual([3, 4, 5, 6, 7, 8, 9].map(uke))
  })

  it('avviser en gammel kommando etter opprett, angre og gjør om: revisjonen er varig og stiger', async () => {
    const ny = await opprettSvar(k.Ola, aktivitet({ tittel: 'Varig', start: addDays(iDag, 6) }))
    const s = ny.serier[0]!
    expect(s.revisjon).toBe(1)
    const angret = await angre(k.Ola, ny.logg)
    expect(angret.serier).toEqual([])
    const gjort = await angre(k.Ola, angret.logg)
    expect(gjort.serier.map((x) => [x.id, x.revisjon])).toEqual([[s.id, 3]])
    expect((await endreFeil(k.Ola, s, 'hele', null, aktivitet({ tittel: 'Gammel', start: s.start })))?.code).toBe('PT409')
    expect(await p.feilkode(k.Ola, 'select public.personal_slett_aktivitet($1, $2, $3, $4, $5)', [Q, s.id, s.revisjon, 'hele', null])).toBe('PT409')
    expect((await endre(k.Ola, gjort.serier[0]!, 'hele', null, aktivitet({ tittel: 'Varig ny', start: s.start })))[0]!.revisjon).toBe(4)
  })
})

describe('stabile identiteter (§9.3)', () => {
  it('regner aldri ut en identitet som står for seg selv igjen, gjennom flere nye gjentakelser', async () => {
    const { s, uke } = await flyttetSerie(k.Lis, 'Brukt')
    const regler = [
      { frekvens: 'uke', intervall: 2, ukedager: [ukedag(uke(2))], fridager: true, slutt: { type: 'aldri' } },
      { frekvens: 'uke', intervall: 1, ukedager: [ukedag(uke(2))], fridager: true, slutt: { type: 'aldri' } },
      { frekvens: 'dag', intervall: 1, fridager: true, slutt: { type: 'aldri' } },
    ]
    let seg: Aktivitetsserie = s
    for (const [i, regel] of regler.entries()) {
      const tittel = `Brukt ${i + 1}`
      const rader = await endre(k.Lis, seg, 'fremtidige', uke(2), aktivitet({ tittel, start: uke(2), regel: regel as never }))
      seg = rader.find((x) => !x.opprinnelig && x.start === uke(2))!
      const liste = await omraade(k.Lis)
      expect(new Set(iderI(liste, s.rot)).size, tittel).toBe(iderI(liste, s.rot).length)
      expect(liste.filter((f) => f.id === `${s.rot}:${uke(4)}`).map((f) => [f.dato, f.tittel]), tittel).toEqual([[addDays(uke(1), 1), 'Brukt tilbake']])
      expect(datoer(liste, tittel), tittel).not.toContain(uke(4))
      expect(datoer(liste, tittel), tittel).toContain(uke(6))
    }
  })

  it('regner ikke ut igjen en identitet som er ryddet bort etter oppbevaringstiden', async () => {
    const s = await tidligereSerie(k.Lis, addDays(iDag, -28), { frekvens: 'dag', intervall: 7, fridager: true, slutt: { type: 'aldri' } }, { tittel: 'Ryddet' })
    // Den ene er flyttet til før grensen, den andre også, og står for seg selv.
    await flyttRett(s.id, addDays(iDag, 7), addDays(iDag, -20), 'Ryddet A')
    await flyttRett(s.id, addDays(iDag, 14), addDays(iDag, -19), 'Ryddet B')
    await p.somServer((tx) => tx.query('select personal.los_forekomst(x, $2, x.eier) from personal.aktivitetsserier x where x.id = $1', [s.id, addDays(iDag, 14)]))
    await p.somServer((tx) => tx.query(`select personal.rydd_aktiviteter($1, now() - interval '1 day')`, [addDays(iDag, -15)]))
    let seg = (await serier(k.Lis, addDays(iDag, -15), addDays(iDag, 30))).serier.filter((x) => x.rot === s.rot)
    expect(seg.map((x) => x.opprinnelig)).toEqual([null])
    for (const [i, intervall] of [1, 7].entries()) {
      const tittel = `Ryddet ${i + 1}`
      const rader = await endre(k.Lis, seg[0]!.start === iDag ? seg[0]! : seg.at(-1)!, 'fremtidige', iDag, aktivitet({ tittel, start: iDag, regel: { frekvens: 'dag', intervall, fridager: true, slutt: { type: 'aldri' } } as never }))
      seg = rader.filter((x) => !x.opprinnelig && x.start === iDag)
      const liste = await mine(k.Lis, iDag, addDays(iDag, 30))
      expect(datoer(liste, tittel), tittel).not.toContain(addDays(iDag, 7))
      expect(datoer(liste, tittel), tittel).not.toContain(addDays(iDag, 14))
      expect(datoer(liste, tittel), tittel).toContain(addDays(iDag, 21))
      expect(new Set(iderI(liste, s.rot)).size, tittel).toBe(iderI(liste, s.rot).length)
    }
  })

  it('håndhever invarianten for hele roten: en identitet som står for seg selv, kan ikke også regnes ut (23514)', async () => {
    const { s, uke } = await flyttetSerie(k.Lis, 'Invariant')
    // Den samme takten med en annen regel, så serien deles og forekomsten i uke 4 står for seg selv.
    const regel = { frekvens: 'dag', intervall: 7, fridager: true, slutt: { type: 'aldri' } }
    const rader = await endre(k.Lis, s, 'fremtidige', uke(2), aktivitet({ tittel: 'Invariant ny', start: uke(2), regel: regel as never }))
    expect(rader.some((x) => x.opprinnelig === uke(4))).toBe(true)
    // Markeringen av den brukte identiteten fjernes rett i tabellen (ingen kommando gjør det).
    await p.somServer((tx) =>
      tx.query(
        `delete from personal.aktivitetsunntak u using personal.aktivitetsserier x where x.id = u.serie_id and x.rot = $1 and u.dato = $2 and u.art = 'utlost'`,
        [s.rot, uke(4)],
      ),
    )
    const seg = rader.find((x) => !x.opprinnelig && x.start === uke(2))!
    expect((await endreFeil(k.Lis, seg, 'hele', null, aktivitet({ tittel: 'Brudd', start: uke(2), regel: regel as never })))?.code).toBe('23514')
  })
})

describe('loggen, kontoslettingen og oppbevaringen (A-AKT-07)', () => {
  it('kan ikke endres eller slettes, og lagrer ikke navn', async () => {
    const s = await opprett(k.Ola, aktivitet({ tittel: 'Loggprøve' }))
    const rader = await p.db.query<{ foer: unknown; etter: unknown }>('select foer, etter from personal.aktivitetslogg where rot = $1', [s.rot])
    expect(JSON.stringify(rader.rows)).not.toContain('Testesen')
    for (const sql of ['update personal.aktivitetslogg set handling = $2 where rot = $1', 'delete from personal.aktivitetslogg where rot = $1 and $2::text is not null']) {
      const feil = await p.somServer((tx) => tx.query(sql, [s.rot, 'endret']).then(() => null, (e: { code?: string }) => e.code))
      expect(feil, sql).toBe('23514')
    }
  })

  it('beholder aktivitetene når eierens konto slettes, uten eier, og administratoren forvalter dem', async () => {
    const slettes = await opprettBruker(p.db, { brukernavn: 'test.akt.slettes', fornavn: 'Siri', etternavn: 'Testesen', rolle: 'user' })
    await opprettMedlem(p.db, slettes, Q, { primaer: true })
    let s = await opprett(slettes, aktivitet({ tittel: 'Siris møte', start: addDays(iDag, 10), malgruppe: { type: 'personer', personer: [m.Ola!] } }))
    s = (await endre(slettes, s, 'hele', null, aktivitet({ tittel: 'Siris møte', start: addDays(iDag, 11), malgruppe: { type: 'personer', personer: [m.Ola!] } })))[0]!
    const bilder = async () =>
      (await p.db.query<{ t: string }>(`select coalesce(string_agg(coalesce(foer::text, '') || etter::text, ''), '') as t from personal.aktivitetslogg where rot = $1`, [s.rot])).rows[0]!.t
    expect(await bilder()).toContain(slettes)
    await p.somServer((tx) => tx.query('delete from auth.users where id = $1', [slettes]))
    // Kontoen er borte også fra bildene i loggen, som ellers er uforanderlig.
    expect(await bilder()).not.toContain(slettes)
    expect((await logg(k.Ada, s.rot)).map((l) => l.handling)).toEqual(['opprettet', 'endret'])
    const etter = (await serier(k.Ada)).serier.find((x) => x.id === s.id)!
    expect(etter.eier).toBeNull()
    expect(etter.opprettet_av).toBeNull()
    expect((await logg(k.Ada, s.rot))[0]!.aktor).toBeNull()
    expect((await mine(k.Ola)).some((f) => f.tittel === 'Siris møte')).toBe(true)
    // Uten eier kan bare den lokale administratoren forvalte den, ikke en kollega med ID-en og revisjonen.
    for (const person of [k.Ola, k.Kari, k.Per]) {
      expect((await endreFeil(person, etter, 'hele', null, aktivitet({ tittel: 'Overtatt', start: etter.start })))?.code, person).toBe('42501')
      expect(await p.feilkode(person, 'select public.personal_slett_aktivitet($1, $2, $3, $4, $5)', [Q, etter.id, etter.revisjon, 'hele', null]), person).toBe('42501')
    }
    await overfor(k.Ada, etter, iDag, k.Ola)
  })

  it('fjerner historikken etter oppbevaringstiden uten å regne ut slettede forekomster på nytt', async () => {
    const start = addDays(iDag, -30)
    const s = await tidligereSerie(k.Lis, start, { frekvens: 'dag', intervall: 10, fridager: true, slutt: { type: 'aldri' } }, { tittel: 'Oppbevaring' })
    const enkel = await tidligereSerie(k.Lis, addDays(iDag, -25), { frekvens: 'dag', intervall: 1, fridager: true, slutt: { type: 'antall', antall: 1 } }, { tittel: 'Oppbevaring enkel' })
    expect(datoer(await mine(k.Lis, start, iDag), 'Oppbevaring')).toEqual([start, addDays(start, 10), addDays(start, 20), iDag])
    await p.somServer((tx) => tx.query('select personal.rydd_aktiviteter($1, now() - interval \'1 day\')', [addDays(iDag, -15)]))
    expect(datoer(await mine(k.Lis, start, iDag), 'Oppbevaring')).toEqual([addDays(start, 20), iDag])
    expect((await serier(k.Ada, start, iDag)).serier.find((x) => x.id === s.id)?.gyldig_fra).toBe(addDays(iDag, -15))
    // Serien med en sluttregel før grensen er borte (A-AKT-07). Loggen er uforanderlig ellers.
    expect(datoer(await mine(k.Lis, start, iDag), 'Oppbevaring enkel')).toEqual([])
    void enkel
  })

  it('rydder etter den faktiske datoen: flyttede forekomster i begge retninger, flere dager og ferdige serier', async () => {
    const grense = addDays(iDag, -15)
    const start = addDays(iDag, -30)
    const s = await tidligereSerie(k.Lis, start, { frekvens: 'dag', intervall: 10, fridager: true, slutt: { type: 'aldri' } }, { tittel: 'Rydd' })
    // Fra før grensen til etter den, og fra etter grensen til før den.
    await flyttRett(s.id, start, addDays(iDag, -5), 'Rydd inn')
    await flyttRett(s.id, addDays(iDag, -10), addDays(iDag, -20), 'Rydd ut')
    await tidligereSerie(k.Lis, addDays(grense, -2), null, { tittel: 'Rydd tre dager', dager: 3 })
    await tidligereSerie(k.Lis, addDays(grense, -3), null, { tittel: 'Rydd før', dager: 3 })
    await tidligereSerie(k.Lis, addDays(iDag, -40), { frekvens: 'dag', intervall: 1, fridager: true, slutt: { type: 'antall', antall: 3 } }, { tittel: 'Rydd ferdig' })
    const foer = await mine(k.Lis, addDays(iDag, -45), iDag)
    expect(datoer(foer, 'Rydd ut')).toEqual([addDays(iDag, -20)])
    await p.somServer((tx) => tx.query(`select personal.rydd_aktiviteter($1, now() - interval '1 day')`, [grense]))
    const liste = await mine(k.Lis, addDays(iDag, -45), iDag)
    expect(datoer(liste, 'Rydd')).toEqual([iDag])
    expect(liste.find((f) => f.tittel === 'Rydd inn')).toMatchObject({ id: `${s.rot}:${start}`, dato: addDays(iDag, -5) })
    expect(datoer(liste, 'Rydd ut')).toEqual([])
    expect(datoer(liste, 'Rydd tre dager')).toEqual([addDays(grense, -2)])
    expect(datoer(liste, 'Rydd før')).toEqual([])
    expect(datoer(liste, 'Rydd ferdig')).toEqual([])
    // Igjen gir det samme.
    await p.somServer((tx) => tx.query(`select personal.rydd_aktiviteter($1, now() - interval '1 day')`, [grense]))
    expect(await mine(k.Lis, addDays(iDag, -45), iDag)).toEqual(liste)
  })
})

describe('dørklokken og skjermingen', () => {
  it('ringer slaget «aktiviteter» uten innhold, og bare de med aktivitetene ser det', async () => {
    const stempel = () => p.kall<{ stempel: string }>(k.Ada, 'select public.personal_virkningsgrunnlag($1)', [Q]).then((v) => v.stempel)
    const foer = await stempel()
    await opprett(k.Ola, aktivitet({ tittel: 'Klokkeprøve' }))
    // Aktivitetene påvirker ikke vaktfordelingen: stempelet for regelvirkningen står.
    expect(await stempel()).toBe(foer)
    const klokker = (person: string) =>
      p.kall<{ slag: string; fagmiljo_id: string }[] | null>(person, `select jsonb_agg(jsonb_build_object('slag', slag, 'fagmiljo_id', fagmiljo_id)) from public.personal_klokker`)
    expect(await klokker(k.Kari)).toContainEqual({ slag: 'aktiviteter', fagmiljo_id: Q })
    expect((await klokker(r.Rita)) ?? []).not.toContainEqual({ slag: 'aktiviteter', fagmiljo_id: Q })
    await settAktiviteter(Q, 'av')
    try {
      const kari = (await klokker(k.Kari)) ?? []
      expect(kari).not.toContainEqual({ slag: 'aktiviteter', fagmiljo_id: Q })
      expect(kari.some((x) => x.fagmiljo_id === Q)).toBe(true)
    } finally {
      await settAktiviteter(Q, 'på')
    }
  })

  it('svarer «Finnes ikke» overalt når aktivitetene er av, også for den lokale administratoren', async () => {
    const s = (await serier(k.Ada)).serier[0]!
    await settAktiviteter(Q, 'av')
    try {
      for (const [sql, arg] of [
        ['select public.personal_aktiviteter($1, $2, $3)', [Q, iDag, iDag]],
        ['select public.personal_aktivitetsserier($1, $2, $3)', [Q, iDag, iDag]],
        ['select public.personal_aktivitetslogg($1, $2)', [Q, s.rot]],
        ['select public.personal_opprett_aktivitet($1, $2)', [Q, JSON.stringify(aktivitet())]],
        ['select public.personal_endre_aktivitet($1, $2, $3, $4, $5, $6)', [Q, s.id, s.revisjon, 'hele', null, JSON.stringify(aktivitet())]],
        ['select public.personal_slett_aktivitet($1, $2, $3, $4, $5)', [Q, s.id, s.revisjon, 'hele', null]],
        ['select public.personal_gjenopprett_aktivitet($1, $2, $3, $4)', [Q, s.id, s.revisjon, iDag]],
        ['select public.personal_overfor_aktivitet($1, $2, $3, $4, $5)', [Q, s.id, s.revisjon, iDag, k.Ola]],
      ] as const) {
        expect(await p.feilkode(k.Ada, sql, [...arg]), sql).toBe('P0002')
      }
      // Personal ellers virker som før.
      expect(await p.feilkode(k.Ada, 'select public.personal_grunnlag($1)', [Q])).toBeNull()
    } finally {
      await settAktiviteter(Q, 'på')
    }
  })

  it('gir under utprøving i Sandkasse bare systemarkitekter med medlemskap aktivitetene', async () => {
    expect(await p.feilkode('arkitektB', 'select public.personal_aktiviteter($1, $2, $3)', [p.S, iDag, iDag])).toBeNull()
    for (const person of ['vanligB', 'adminB'] as const) expect(await p.feilkode(person, 'select public.personal_aktiviteter($1, $2, $3)', [p.S, iDag, iDag]), person).toBe('P0002')
  })
})

describe('kategoriikonene (§10.2, C0)', () => {
  const ikoner = async (fagmiljo: string) =>
    Object.fromEntries(
      (
        await p.somServer((tx) =>
          tx.query<{ nokkel: string; ikon: string }>(`select nokkel, ikon from personal.aktivitetskategorier where fagmiljo_id = $1`, [fagmiljo]),
        )
      ).rows.map((r) => [r.nokkel, r.ikon]),
    )

  it('gir nye fagmiljøer kaffekopp, hjerte, bjelle og infoikon', async () => {
    await p.somServer((tx) => tx.query('select personal.sikre_kategorier($1)', [Q]))
    expect(await ikoner(Q)).toEqual({ mote: 'kaffe', sosialt: 'heart', paaminnelse: 'bell', informasjon: 'info2' })
  })

  it('oppdaterer lagrede standardikoner, men ikke egendefinerte, nøklene eller aktivitetenes kategorier', async () => {
    await p.somServer((tx) => tx.query('select personal.sikre_kategorier($1)', [Q]))
    const s = await opprett(k.Ada, aktivitet({ kategori: 'mote', tittel: 'Kategoritest' }))
    // Slik de ble lagt inn før migrasjonen, og én kategori med et eget ikon.
    await p.somServer((tx) =>
      tx.query(
        `update personal.aktivitetskategorier set ikon = case nokkel when 'mote' then 'grupper' when 'sosialt' then 'star' else ikon end where fagmiljo_id = $1`,
        [Q],
      ),
    )
    const for_ = (await p.somServer((tx) => tx.query<{ id: string; nokkel: string }>('select id, nokkel from personal.aktivitetskategorier where fagmiljo_id = $1 order by nokkel', [Q]))).rows
    // Migrasjonene i rekkefølge: først prøvebegeret (`cup`) for Møter, så kaffekoppen.
    await p.somServer((tx) => tx.exec(migrasjon('personal_aktivitetskategoriikoner')))
    expect(await ikoner(Q)).toEqual({ mote: 'cup', sosialt: 'star', paaminnelse: 'bell', informasjon: 'info2' })
    await p.somServer((tx) => tx.exec(migrasjon('personal_kaffeikon_moter')))
    expect(await ikoner(Q)).toEqual({ mote: 'kaffe', sosialt: 'star', paaminnelse: 'bell', informasjon: 'info2' })
    const etter = (await p.somServer((tx) => tx.query<{ id: string; nokkel: string }>('select id, nokkel from personal.aktivitetskategorier where fagmiljo_id = $1 order by nokkel', [Q]))).rows
    expect(etter).toEqual(for_)
    const lest = (await serier(k.Ada)).serier.find((x) => x.id === s.id)!
    expect(lest.kategori).toMatchObject({ nokkel: 'mote', ikon: 'kaffe' })
    await p.kall(k.Ada, 'select public.personal_slett_aktivitet($1, $2, $3, $4, $5)', [Q, lest.id, lest.revisjon, 'hele', null])
  })
})
