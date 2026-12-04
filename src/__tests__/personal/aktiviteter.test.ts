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
import { byggPersonaldatabase, syntetiskFagmiljo, type Personaldatabase } from './database'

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

const opprett = (person: string, a: Aktivitetsinndata, fagmiljo = Q) =>
  p.kall<Aktivitetsserie>(person, 'select public.personal_opprett_aktivitet($1, $2)', [fagmiljo, JSON.stringify(a)])
const mine = (person: string, fra = iDag, til = addDays(iDag, 60), fagmiljo = Q) =>
  p.kall<Aktivitetsforekomst[]>(person, 'select public.personal_aktiviteter($1, $2, $3)', [fagmiljo, fra, til])
const serier = (person: string, fra = iDag, til = addDays(iDag, 60), fagmiljo = Q) =>
  p.kall<{ serier: Aktivitetsserie[]; kan: { administrere_alle: boolean; overfore: boolean } }>(person, 'select public.personal_aktivitetsserier($1, $2, $3)', [
    fagmiljo,
    fra,
    til,
  ])
const endre = (person: string, s: Pick<Aktivitetsserie, 'id' | 'revisjon'>, omfang: string, dato: string | null, a: Aktivitetsinndata) =>
  p.kall<Aktivitetsserie[]>(person, 'select public.personal_endre_aktivitet($1, $2, $3, $4, $5, $6)', [Q, s.id, s.revisjon, omfang, dato, JSON.stringify(a)])
const endreFeil = (person: string, s: Pick<Aktivitetsserie, 'id' | 'revisjon'>, omfang: string, dato: string | null, a: Aktivitetsinndata) =>
  p.feil(person, 'select public.personal_endre_aktivitet($1, $2, $3, $4, $5, $6)', [Q, s.id, s.revisjon, omfang, dato, JSON.stringify(a)])
const slett = (person: string, s: Pick<Aktivitetsserie, 'id' | 'revisjon'>, omfang: string, dato: string | null) =>
  p.kall<Aktivitetsserie[]>(person, 'select public.personal_slett_aktivitet($1, $2, $3, $4, $5)', [Q, s.id, s.revisjon, omfang, dato])
const overfor = (person: string, s: Pick<Aktivitetsserie, 'id' | 'revisjon'>, fra: string, eier: string) =>
  p.kall<Aktivitetsserie[]>(person, 'select public.personal_overfor_aktivitet($1, $2, $3, $4, $5)', [Q, s.id, s.revisjon, fra, eier])
const overforKode = (person: string, s: Pick<Aktivitetsserie, 'id' | 'revisjon'>, fra: string, eier: string) =>
  p.feilkode(person, 'select public.personal_overfor_aktivitet($1, $2, $3, $4, $5)', [Q, s.id, s.revisjon, fra, eier])
const logg = (person: string, rot: string) => p.kall<{ handling: string; aktor: { id: string } | null }[]>(person, 'select public.personal_aktivitetslogg($1, $2)', [Q, rot])

/** Legger inn en serie som begynte før i dag, rett i tabellen (ingen kommando gjør det). */
async function tidligereSerie(eier: string, start: string, regel: unknown, a: Partial<Aktivitetsinndata> = {}): Promise<Aktivitetsserie> {
  const id = await p.somServer(async (tx) => {
    const kat = (await tx.query<{ id: string }>(`select personal.kategori_id($1, 'mote') as id`, [Q])).rows[0]!.id
    const { rows } = await tx.query<{ id: string }>(
      `with ny as (select gen_random_uuid() as id)
       insert into personal.aktivitetsserier (id, rot, fagmiljo_id, kategori_id, tittel, start, dager, regel, malgruppe, eier, opprettet_av)
       select ny.id, ny.id, $1, $2, $3, $4, 1, $5, $6, $7, $7 from ny returning id`,
      [Q, kat, a.tittel ?? 'Tidligere serie', start, JSON.stringify(regel), JSON.stringify(a.malgruppe ?? { type: 'alle' }), eier],
    )
    return rows[0]!.id
  })
  return (await serier(k.Ada, addDays(iDag, -60), addDays(iDag, 60))).serier.find((s) => s.id === id)!
}

const ukentlig = (ukedager: number[], slutt: unknown = { type: 'aldri' }) => ({ frekvens: 'uke', intervall: 1, ukedager, slutt })
const ukedag = (d: string) => ((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7) + 1
const datoer = (liste: Aktivitetsforekomst[], tittel: string) => liste.filter((f) => f.tittel === tittel).map((f) => f.dato)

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
      aktivitet({ regel: { frekvens: 'dag', intervall: 0, slutt: { type: 'aldri' } } as never }),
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

  it('avviser ugyldige aktiviteter og en start før i dag med 22023, og lagrer ingenting', async () => {
    const for_ = (await serier(k.Ada, addDays(iDag, -400), addDays(iDag, 0))).serier.length
    for (const a of [
      aktivitet({ tittel: '' }),
      aktivitet({ beskrivelse: '010190 12345' }),
      aktivitet({ start: addDays(iDag, -1) }),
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
    expect(paDagen[0]).toMatchObject({ fra: null, til: null, beskrivelse: 'I kantina', kategori: { nokkel: 'sosialt', ikon: 'cup' }, gjentas: false })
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
    expect(etter[0]).toMatchObject({ tittel: 'Karis møte (flyttet)', start: addDays(iDag, 6), revisjon: 2 })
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
    let s: Aktivitetsserie | undefined = await opprett(k.Ola, aktivitet({ tittel: 'Morgenmøte', start, regel: { frekvens: 'dag', intervall: 1, slutt: { type: 'antall', antall: 5 } } }))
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
    ;[s] = await p.kall<Aktivitetsserie[]>(k.Ola, 'select public.personal_gjenopprett_aktivitet($1, $2, $3, $4)', [Q, s!.id, s!.revisjon, addDays(start, 2)])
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
    // En dato før i dag avvises.
    expect((await endreFeil(k.Ola, etter[1]!, 'hele', null, aktivitet({ start: addDays(iDag, -1), regel: s.regel })))?.code).toBe('22023')
  })

  it('lar «denne og alle fremtidige» fra et eldre segment gjelde de senere, med fasen, antallet og unntakene', async () => {
    const start = addDays(iDag, 1)
    const regel = { frekvens: 'uke', intervall: 2, ukedager: [ukedag(start)], slutt: { type: 'antall', antall: 6 } }
    const uker = (n: number) => addDays(start, 14 * n)
    const s = await opprett(k.Ola, aktivitet({ tittel: 'Fase A', start, regel: regel as never }))
    let [s0, s1] = await endre(k.Ola, s, 'fremtidige', uker(3), aktivitet({ tittel: 'Fase B', start: uker(3), regel: regel as never }))
    ;[, s1] = await slett(k.Ola, s1!, 'bare_denne', uker(4))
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
    const ny = { frekvens: 'uke', intervall: 1, ukedager: [ukedag(start)], slutt: { type: 'antall', antall: 3 } }
    const [, ...resten] = await endre(k.Ola, s1!, 'fremtidige', uker(1), aktivitet({ tittel: 'Fase D', start: uker(1), regel: ny as never }))
    expect(resten).toHaveLength(1)
    expect(datoer(await mine(k.Ola, iDag, addDays(iDag, 120)), 'Fase D')).toEqual([uker(1), addDays(uker(1), 7), addDays(uker(1), 14)])
    // Slettingen fra det eldste segmentet tar også de senere.
    const forste = (await serier(k.Ola, iDag, addDays(iDag, 120))).serier.find((x) => x.rot === s.rot && x.gyldig_fra === null)!
    const igjen = await slett(k.Ola, forste, 'fremtidige', start)
    expect(igjen).toEqual([])
    expect((await mine(k.Ola, iDag, addDays(iDag, 120))).filter((f) => f.tittel.startsWith('Fase'))).toEqual([])
  })

  it('krever myndighet over senere segmenter og avviser en ny gjentakelse over et bytte av eier', async () => {
    const start = addDays(iDag, 1)
    const regel = ukentlig([ukedag(start)])
    const s = await opprett(k.Kari, aktivitet({ tittel: 'Eierbytte', start, regel: regel as never }))
    const [k0] = await overfor(k.Ada, s, addDays(start, 14), k.Ola)
    // Kari eier bare det første segmentet, og kan ikke ta med Olas.
    expect((await endreFeil(k.Kari, k0!, 'fremtidige', addDays(start, 7), aktivitet({ tittel: 'Kari', start: addDays(start, 7), regel: regel as never })))?.code).toBe('42501')
    expect(await p.feilkode(k.Kari, 'select public.personal_slett_aktivitet($1, $2, $3, $4, $5)', [Q, k0!.id, k0!.revisjon, 'fremtidige', addDays(start, 7)])).toBe('42501')
    // Den lokale administratoren kan ikke flytte gjentakelsen over byttet, men kan endre teksten.
    const annen = ukentlig([ukedag(addDays(start, 1))])
    expect((await endreFeil(k.Ada, k0!, 'fremtidige', addDays(start, 7), aktivitet({ start: addDays(start, 8), regel: annen as never })))?.code).toBe('22023')
    let etter = await endre(k.Ada, k0!, 'fremtidige', addDays(start, 7), aktivitet({ tittel: 'Felles tekst', start: addDays(start, 7), regel: regel as never }))
    expect(etter.map((x) => [x.eier?.id, x.tittel])).toEqual([
      [k.Kari, 'Eierbytte'],
      [k.Kari, 'Felles tekst'],
      [k.Ola, 'Felles tekst'],
    ])
    // «Hele serien» fra det siste segmentet gjelder hele roten fra i dag.
    etter = await endre(k.Ada, etter[2]!, 'hele', null, aktivitet({ tittel: 'Hele', start: addDays(start, 14), regel: regel as never }))
    expect(etter.map((x) => x.tittel)).toEqual(['Hele', 'Hele', 'Hele'])
    expect(datoer(await mine(k.Kari, iDag, addDays(iDag, 30)), 'Hele')).toEqual([start, addDays(start, 7), addDays(start, 14), addDays(start, 21), addDays(start, 28)].filter((d) => d <= addDays(iDag, 30)))
    // Overføringen fra et eldre segment tar med de senere.
    etter = await overfor(k.Ada, etter[0]!, addDays(start, 7), k.Lis)
    expect(etter.map((x) => x.eier?.id)).toEqual([k.Kari, k.Lis, k.Lis])
  })

  it('endrer «hele serien» bare fra i dag: tidligere forekomster står (§9.3)', async () => {
    const start = addDays(iDag, -14)
    const s = await tidligereSerie(k.Ola, start, { frekvens: 'dag', intervall: 7, slutt: { type: 'aldri' } }, { tittel: 'Gammel serie', malgruppe: { type: 'personer', personer: [m.Ola!] } })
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
    // Den tidligere delen kan ikke endres.
    expect((await endreFeil(k.Ola, etter[0]!, 'bare_denne', start, aktivitet({ start })))?.code).toBe('22023')
    // «Hele serien» fra den tidligere delen sletter hele roten fra i dag, og den gamle står.
    expect(await slett(k.Ola, etter[0]!, 'hele', null)).toHaveLength(1)
    expect((await mine(k.Ola, start, addDays(iDag, 30))).filter((f) => f.tittel.endsWith('serie')).map((f) => f.dato)).toEqual([start, addDays(start, 7)])
  })
})

describe('avholdte forekomster (§9.3)', () => {
  /** En forekomst fra `dato` som er flyttet til en dato før i dag (ingen kommando gjør det; den ble flyttet før datoen passerte). */
  const avholdt = (serie: string, dato: string, ny: string, tittel: string) =>
    p.somServer(async (tx) => {
      const kat = (await tx.query<{ id: string }>(`select personal.kategori_id($1, 'mote') as id`, [Q])).rows[0]!.id
      await tx.query(
        `insert into personal.aktivitetsunntak (serie_id, dato, art, ny_dato, dager, kategori_id, tittel, malgruppe) values ($1, $2, 'endret', $3, 1, $4, $5, '{"type":"alle"}')`,
        [serie, dato, ny, kat, tittel],
      )
    })

  it('står når serien slettes fra en dato etter den opprinnelige datoen, eller får en ny gjentakelse', async () => {
    const start = addDays(iDag, -14)
    const regel = { frekvens: 'dag', intervall: 7, slutt: { type: 'aldri' } }
    let s = await tidligereSerie(k.Ola, start, regel, { tittel: 'Avholdtserie' })
    await avholdt(s.id, addDays(iDag, 7), addDays(iDag, -3), 'Flyttet og avholdt')
    s = (await serier(k.Ola, start, addDays(iDag, 30))).serier.find((x) => x.id === s.id)!
    const [igjen] = await slett(k.Ola, s, 'fremtidige', iDag)
    expect(igjen).toMatchObject({ slutt: addDays(iDag, -1) })
    const liste = await mine(k.Ola, start, addDays(iDag, 30))
    expect(datoer(liste, 'Flyttet og avholdt')).toEqual([addDays(iDag, -3)])
    expect(datoer(liste, 'Avholdtserie')).toEqual([start, addDays(start, 7)])

    let t = await tidligereSerie(k.Ola, start, regel, { tittel: 'Ny regel' })
    await avholdt(t.id, addDays(iDag, 14), addDays(iDag, -2), 'Også avholdt')
    t = (await serier(k.Ola, start, addDays(iDag, 30))).serier.find((x) => x.id === t.id)!
    await endre(k.Ola, t, 'fremtidige', iDag, aktivitet({ tittel: 'Ny regel', start: iDag, regel: { frekvens: 'dag', intervall: 1, slutt: { type: 'antall', antall: 2 } } as never }))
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
    // Loggen viser overføringen, for den nye eieren og administratoren, ikke for andre.
    expect((await logg(k.Ola, s.rot)).map((l) => l.handling)).toEqual(['endret', 'overfort'])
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
    const s = await opprett(slettes, aktivitet({ tittel: 'Siris møte', start: addDays(iDag, 10), malgruppe: { type: 'personer', personer: [m.Ola!] } }))
    await p.somServer((tx) => tx.query('delete from auth.users where id = $1', [slettes]))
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
    const s = await tidligereSerie(k.Lis, start, { frekvens: 'dag', intervall: 10, slutt: { type: 'aldri' } }, { tittel: 'Oppbevaring' })
    const enkel = await tidligereSerie(k.Lis, addDays(iDag, -25), { frekvens: 'dag', intervall: 1, slutt: { type: 'antall', antall: 1 } }, { tittel: 'Oppbevaring enkel' })
    expect(datoer(await mine(k.Lis, start, iDag), 'Oppbevaring')).toEqual([start, addDays(start, 10), addDays(start, 20), iDag])
    await p.somServer((tx) => tx.query('select personal.rydd_aktiviteter($1, now() - interval \'1 day\')', [addDays(iDag, -15)]))
    expect(datoer(await mine(k.Lis, start, iDag), 'Oppbevaring')).toEqual([addDays(start, 20), iDag])
    expect((await serier(k.Ada, start, iDag)).serier.find((x) => x.id === s.id)?.gyldig_fra).toBe(addDays(iDag, -15))
    // Serien med en sluttregel før grensen er borte (A-AKT-07). Loggen er uforanderlig ellers.
    expect(datoer(await mine(k.Lis, start, iDag), 'Oppbevaring enkel')).toEqual([])
    void enkel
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
