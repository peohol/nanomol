/**
 * Hvem som kan endre en felles aktivitet (#701, §10.1 og A-AKT-UX-01 i
 * docs/personal-aktiviteter.md), prøvd med faktiske lese-, lagre-, slette-,
 * overførings-, logg- og angreforsøk i databasen bygd av migrasjonene, med
 * bare syntetiske kontoer og medarbeidere.
 *
 * Fagmiljøet Q (ikke testmiljø, aktivitetene på): Ada lokal administrator,
 * Per ren vaktplanansvarlig, Kari oppretter og eier, Ola kollega i
 * målgruppen, Lis kollega utenfor målgruppen og Sys global systemarkitekt
 * med vanlig medlemskap (ingen lokal myndighet). Rune er lokal administrator
 * i et annet fagmiljø R.
 *
 * Sandkasse (S, testmiljø): «Vis som» med syntetiske medarbeidere. Feilen
 * Peder så i Sandkasse var at en aktivitet laget «som» én medarbeider var
 * kontoens, så den samme kontoen kunne endre den «som» en annen medarbeider,
 * også med rollen kollega (rettet i 20261204190000_personal_aktivitetseier_vis_som.sql).
 */
import type { Aktivitetsforekomst, Aktivitetsinndata, Aktivitetsserie } from '@delt/personal/aktiviteter'
import { addDays } from '@delt/personal/dates'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { gjorTilSystemarkitekt, opprettMedlem } from '../hjelp/persongalleri'
import { opprettBruker } from '../hjelp/testdatabase'
import { byggPersonaldatabase, syntetiskFagmiljo, type Personaldatabase } from './database'

let p: Personaldatabase
let Q: string
let k: Record<'Ada' | 'Per' | 'Kari' | 'Ola' | 'Lis' | 'Sys', string>
let rune: string
let iDag: string
/** Medarbeider-ID-ene i Q etter navnet i testen, og de syntetiske i S etter navnet. */
const m: Record<string, string> = {}
const syn: Record<string, string> = {}

type Svar = { serier: Aktivitetsserie[]; logg: number }
type Administrasjon = { serier: Aktivitetsserie[]; kan: { administrere_alle: boolean; overfore: boolean } }

/** Også på fridager, så en helligdag aldri gir et annet utfall (docs/testing.md, «Datoene i testene»). */
const ukentlig = (ukedag: number) => ({ frekvens: 'uke', intervall: 1, ukedager: [ukedag], fridager: true, slutt: { type: 'aldri' } })
const ukedag = (d: string) => ((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7) + 1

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

/** Kallene, i fagmiljøet `f`. */
const api = (f: () => string) => ({
  opprett: (person: string, a: Aktivitetsinndata) =>
    p.kall<Svar>(person, 'select public.personal_opprett_aktivitet($1, $2)', [f(), JSON.stringify(a)]),
  mine: (person: string, fra = iDag, til = addDays(iDag, 70)) =>
    p.kall<Aktivitetsforekomst[]>(person, 'select public.personal_aktiviteter($1, $2, $3)', [f(), fra, til]),
  serier: (person: string, fra = iDag, til = addDays(iDag, 70)) =>
    p.kall<Administrasjon>(person, 'select public.personal_aktivitetsserier($1, $2, $3)', [f(), fra, til]),
  endre: (person: string, s: Pick<Aktivitetsserie, 'id' | 'revisjon'>, omfang: string, dato: string | null, a: Aktivitetsinndata) =>
    p.kall<Svar>(person, 'select public.personal_endre_aktivitet($1, $2, $3, $4, $5, $6)', [f(), s.id, s.revisjon, omfang, dato, JSON.stringify(a)]),
  endreKode: (person: string, s: Pick<Aktivitetsserie, 'id' | 'revisjon'>, omfang: string, dato: string | null, a: Aktivitetsinndata) =>
    p.feilkode(person, 'select public.personal_endre_aktivitet($1, $2, $3, $4, $5, $6)', [f(), s.id, s.revisjon, omfang, dato, JSON.stringify(a)]),
  slettKode: (person: string, s: Pick<Aktivitetsserie, 'id' | 'revisjon'>, omfang: string, dato: string | null) =>
    p.feilkode(person, 'select public.personal_slett_aktivitet($1, $2, $3, $4, $5)', [f(), s.id, s.revisjon, omfang, dato]),
  gjenopprettKode: (person: string, s: Pick<Aktivitetsserie, 'id' | 'revisjon'>, dato: string) =>
    p.feilkode(person, 'select public.personal_gjenopprett_aktivitet($1, $2, $3, $4)', [f(), s.id, s.revisjon, dato]),
  overfor: (person: string, s: Pick<Aktivitetsserie, 'id' | 'revisjon'>, fra: string, eier: string) =>
    p.kall<Svar>(person, 'select public.personal_overfor_aktivitet($1, $2, $3, $4, $5)', [f(), s.id, s.revisjon, fra, eier]),
  overforKode: (person: string, s: Pick<Aktivitetsserie, 'id' | 'revisjon'>, fra: string, eier: string) =>
    p.feilkode(person, 'select public.personal_overfor_aktivitet($1, $2, $3, $4, $5)', [f(), s.id, s.revisjon, fra, eier]),
  loggKode: (person: string, rot: string) => p.feilkode(person, 'select public.personal_aktivitetslogg($1, $2)', [f(), rot]),
  angre: (person: string, logg: number) => p.kall<Svar>(person, 'select public.personal_angre_aktivitet($1, $2)', [f(), logg]),
  angreKode: (person: string, logg: number) => p.feilkode(person, 'select public.personal_angre_aktivitet($1, $2)', [f(), logg]),
})
const q = api(() => Q)
const s = api(() => p.S)

/** Radene i roten slik databasen har dem (som serveren), for å se at et avvist forsøk ikke endret noe. */
const rotNaa = (rot: string) =>
  p.somServer(async (tx) => (await tx.query<{ j: unknown }>('select personal.rot_json($1, false) as j', [rot])).rows[0]!.j)

/** Alle skriveforsøkene `person` kan gjøre mot raden, med feilkodene. */
async function skriveforsok(a: ReturnType<typeof api>, person: string, x: Aktivitetsserie, dato: string, logg: number) {
  return {
    bare_denne: await a.endreKode(person, x, 'bare_denne', dato, aktivitet({ tittel: 'Kapret', start: dato })),
    fremtidige: await a.endreKode(person, x, 'fremtidige', dato, aktivitet({ tittel: 'Kapret', start: dato, regel: x.regel as never })),
    hele: await a.endreKode(person, x, 'hele', null, aktivitet({ tittel: 'Kapret', start: x.start, regel: x.regel as never })),
    slett: await a.slettKode(person, x, x.regel ? 'bare_denne' : 'hele', x.regel ? dato : null),
    slettHele: await a.slettKode(person, x, 'hele', null),
    gjenopprett: await a.gjenopprettKode(person, x, dato),
    overfor: await a.overforKode(person, x, dato, person === k.Ola ? k.Lis : k.Ola),
    logg: await a.loggKode(person, x.rot),
    angre: await a.angreKode(person, logg),
  }
}

beforeAll(async () => {
  p = await byggPersonaldatabase()
  const fq = await syntetiskFagmiljo(p, {
    nokkel: 'tilg-q',
    navn: 'Fagmiljø Q',
    administrator: 'Ada',
    medlemmer: { Ada: 'Ada', Per: 'Per', Kari: 'Kari', Ola: 'Ola', Lis: 'Lis', Sys: 'Sys' },
    planleggere: ['Per'],
  })
  Q = fq.id
  k = fq.konto
  await gjorTilSystemarkitekt(p.db, k.Sys)
  const fr = await syntetiskFagmiljo(p, { nokkel: 'tilg-r', navn: 'Fagmiljø R', administrator: 'Rune', medlemmer: { Rune: 'Rune' } })
  rune = fr.konto.Rune
  await p.somServer((tx) =>
    tx.query(`insert into public.funksjonsgodkjenninger (funksjon, fagmiljo_id, grunnlag) values ('personal-aktiviteter', $1, 'Syntetisk godkjenning i testen')`, [Q]),
  )
  await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal-aktiviteter', $1, 'på', 'Syntetisk fagmiljø i testen')`, [Q])
  iDag = (await p.db.query<{ d: string }>('select personal.i_dag($1)::text as d', [Q])).rows[0]!.d
  for (const [navn, konto] of Object.entries(k))
    m[navn] = (await p.db.query<{ id: string }>('select id from personal.medarbeidere where fagmiljo_id = $1 and bruker_id = $2', [Q, konto])).rows[0]!.id
  for (const r of (await p.db.query<{ id: string; navn: string }>('select id, syntetisk_navn as navn from personal.medarbeidere where fagmiljo_id = $1', [p.S])).rows)
    syn[r.navn] = r.id
}, 180_000)

afterAll(async () => {
  await p.db.close()
})

describe('roller og fagmiljøer (A-AKT-UX-01)', () => {
  it('gir bare eieren og den lokale administratoren lov til å endre en enkelt aktivitet; de andre får lesevisning eller ingenting, og avvises ved faktisk skriving', async () => {
    const dato = addDays(iDag, 3)
    const ny = await q.opprett(k.Kari, aktivitet({ tittel: 'Karis enkle', start: dato, malgruppe: { type: 'personer', personer: [m.Kari!, m.Ola!, m.Sys!] } }))
    const x = ny.serier[0]!
    const foer = await rotNaa(x.rot)

    // Lesingen: eieren kan endre, kollegaen i målgruppen og systemarkitekten med vanlig medlemskap ser den bare.
    const forekomst = async (person: string) => (await q.mine(person)).find((f) => f.tittel === 'Karis enkle')
    expect(await forekomst(k.Kari)).toMatchObject({ kan_endre: true, serie: x.id })
    for (const person of [k.Ola, k.Sys]) {
      const f = (await forekomst(person))!
      expect(f.kan_endre, person).toBe(false)
      // Ingen rad, revisjon eller opprinnelig dato å bygge en redigering på.
      expect(f, person).not.toHaveProperty('serie')
      expect(f, person).not.toHaveProperty('revisjon')
    }
    // Utenfor målgruppen: ingenting, heller ikke for den vaktplanansvarlige eller den lokale administratoren (ingen utvidet personlig visning).
    for (const person of [k.Lis, k.Per, k.Ada]) expect(await forekomst(person), person).toBeUndefined()

    // Administrasjonen: eieren og den lokale administratoren, ikke de andre.
    const iAdm = async (person: string) => (await q.serier(person)).serier.some((y) => y.id === x.id)
    expect(await iAdm(k.Kari)).toBe(true)
    expect(await iAdm(k.Ada)).toBe(true)
    for (const person of [k.Ola, k.Lis, k.Per, k.Sys]) {
      expect(await iAdm(person), person).toBe(false)
      expect((await q.serier(person)).kan, person).toEqual({ administrere_alle: false, overfore: false })
    }

    // Skrivingen, med en direkte API-forespørsel: ingen andre enn eieren og den lokale administratoren.
    for (const person of [k.Ola, k.Lis, k.Per, k.Sys]) {
      const koder = await skriveforsok(q, person, x, dato, ny.logg)
      expect(koder.bare_denne, person).toBe('42501')
      expect(koder.hele, person).toBe('42501')
      expect(koder.slettHele, person).toBe('42501')
      expect(koder.overfor, person).toBe('42501')
      expect(koder.logg, person).toBe('P0002')
      expect(koder.angre, person).toBe('42501')
    }
    // Et annet fagmiljø: som om den ikke fantes.
    for (const kode of Object.values(await skriveforsok(q, rune, x, dato, ny.logg))) expect(kode).toBe('P0002')
    expect(await p.feilkode(rune, 'select public.personal_aktiviteter($1, $2, $3)', [Q, iDag, dato])).toBe('P0002')
    // En global systemarkitekt uten medlemskap i Q: ingenting.
    expect(await p.feilkode('systemarkitekt', 'select public.personal_aktiviteter($1, $2, $3)', [Q, iDag, dato])).toBe('P0002')
    expect(await q.endreKode('systemarkitekt', x, 'hele', null, aktivitet({ tittel: 'Kapret', start: dato }))).toBe('P0002')

    expect(await rotNaa(x.rot)).toEqual(foer)

    // Eieren og den lokale administratoren kan.
    const etter = (await q.endre(k.Kari, x, 'hele', null, aktivitet({ tittel: 'Karis enkle 2', start: dato, malgruppe: { type: 'personer', personer: [m.Kari!, m.Ola!] } }))).serier[0]!
    expect(await q.slettKode(k.Ada, etter, 'hele', null)).toBeNull()
  })

  it('gir ikke kolleger, den vaktplanansvarlige eller en systemarkitekt uten lokal myndighet lov til å endre en serie, verken én, fremtidige eller hele', async () => {
    const start = addDays(iDag, 1)
    const ny = await q.opprett(k.Kari, aktivitet({ tittel: 'Karis serie', start, regel: ukentlig(ukedag(start)) as never }))
    const x = ny.serier[0]!
    const foer = await rotNaa(x.rot)
    const dato = addDays(start, 14)
    const ola = (await q.mine(k.Ola)).filter((f) => f.tittel === 'Karis serie')
    expect(ola.length).toBeGreaterThan(5)
    expect(ola.every((f) => f.kan_endre === false)).toBe(true)
    for (const person of [k.Ola, k.Lis, k.Per, k.Sys]) {
      const koder = await skriveforsok(q, person, x, dato, ny.logg)
      for (const [forsok, kode] of Object.entries(koder)) expect(kode, `${person} ${forsok}`).toBe(forsok === 'logg' ? 'P0002' : '42501')
    }
    expect(await rotNaa(x.rot)).toEqual(foer)
    expect((await q.mine(k.Kari)).filter((f) => f.tittel === 'Karis serie').every((f) => f.kan_endre)).toBe(true)
  })

  it('følger eierskapet etter en overføring: den nye eieren får det overførte, den tidligere eieren og oppretteren bare det som var før', async () => {
    const start = addDays(iDag, 1)
    const d = addDays(start, 21)
    const ny = await q.opprett(k.Kari, aktivitet({ tittel: 'Overført serie', start, regel: ukentlig(ukedag(start)) as never }))
    // Bare den lokale administratoren overfører.
    for (const person of [k.Kari, k.Ola, k.Per, k.Sys]) expect(await q.overforKode(person, ny.serier[0]!, d, k.Ola), person).toBe('42501')
    const deler = (await q.overfor(k.Ada, ny.serier[0]!, d, k.Ola)).serier
    const tidlig = deler.find((y) => y.start === start && y.eier?.id === k.Kari)!
    const senere = deler.find((y) => y.eier?.id === k.Ola)!
    expect(tidlig.eier?.som).toBeUndefined()
    expect(senere.gyldig_fra).toBe(d)

    const kan = async (person: string, dato: string) => (await q.mine(person)).find((f) => f.tittel === 'Overført serie' && f.dato === dato)?.kan_endre
    expect(await kan(k.Kari, start)).toBe(true)
    expect(await kan(k.Kari, d)).toBe(false)
    expect(await kan(k.Ola, start)).toBe(false)
    expect(await kan(k.Ola, d)).toBe(true)

    // Den tidligere eieren og oppretteren kan ikke endre eller slette den nye eierens del, og ser ikke den delen i administrasjonen.
    expect((await q.serier(k.Kari)).serier.map((y) => y.id)).not.toContain(senere.id)
    expect(await q.endreKode(k.Kari, senere, 'hele', null, aktivitet({ tittel: 'Kapret', start: d, regel: senere.regel as never }))).toBe('42501')
    expect(await q.slettKode(k.Kari, senere, 'fremtidige', addDays(d, 7))).toBe('42501')
    // Den nye eieren kan ikke endre den tidligere delen.
    expect(await q.endreKode(k.Ola, tidlig, 'bare_denne', start, aktivitet({ tittel: 'Kapret', start }))).toBe('42501')
    // «Hele gjentakelsen» fra den tidligere delen stopper ved den nye eierens del.
    const hele = await q.endre(k.Kari, tidlig, 'hele', null, aktivitet({ tittel: 'Karis del', start, regel: tidlig.regel as never }))
    expect(hele.serier.every((y) => y.eier?.id === k.Kari)).toBe(true)
    expect((await q.mine(k.Ola)).find((f) => f.dato === d && f.tittel === 'Overført serie')).toBeDefined()
    // Den nye eieren kan endre sin del, også «fremtidige».
    // (Revisjonen gjelder hele roten, så den nye eieren henter sin del på nytt.)
    const olasDel = (await q.serier(k.Ola)).serier.find((y) => y.id === senere.id)!
    const olas = await q.endre(k.Ola, olasDel, 'fremtidige', addDays(d, 7), aktivitet({ tittel: 'Olas del', start: addDays(d, 7), regel: senere.regel as never }))
    expect(olas.serier.every((y) => y.eier?.id === k.Ola)).toBe(true)
    // Den tidligere eieren kan ikke angre den nye eierens endring.
    expect(await q.angreKode(k.Kari, olas.logg)).toBe('42501')
  })

  it('lar bare den som kan administrere radene, angre og gjøre om', async () => {
    const ny = await q.opprett(k.Kari, aktivitet({ tittel: 'Angreprøve', start: addDays(iDag, 4) }))
    const endret = await q.endre(k.Kari, ny.serier[0]!, 'hele', null, aktivitet({ tittel: 'Angreprøve 2', start: addDays(iDag, 4) }))
    for (const person of [k.Ola, k.Lis, k.Per, k.Sys]) expect(await q.angreKode(person, endret.logg), person).toBe('42501')
    const angret = await q.angre(k.Kari, endret.logg)
    expect(angret.serier[0]!.tittel).toBe('Angreprøve')
    for (const person of [k.Ola, k.Per, k.Sys]) expect(await q.angreKode(person, angret.logg), person).toBe('42501')
    expect((await q.angre(k.Ada, angret.logg)).serier[0]!.tittel).toBe('Angreprøve 2')
  })
})

describe('aktiviteter uten eier (kontoen er slettet)', () => {
  it('lar den lokale administratoren endre, slette, angre, gjøre om og overføre, og loggen forblir anonym', async () => {
    const slettes = await opprettBruker(p.db, { brukernavn: 'test.tilg.slettes', fornavn: 'Siri', etternavn: 'Testesen', rolle: 'user' })
    await opprettMedlem(p.db, slettes, Q, { primaer: true })
    const start = addDays(iDag, 1)
    await q.opprett(slettes, aktivitet({ tittel: 'Siris enkle', start: addDays(iDag, 6) }))
    await q.opprett(slettes, aktivitet({ tittel: 'Siris serie', start, regel: ukentlig(ukedag(start)) as never }))
    await p.somServer((tx) => tx.query('delete from auth.users where id = $1', [slettes]))
    const hent = async (tittel: string) => (await q.serier(k.Ada)).serier.find((y) => y.tittel === tittel)!
    const enkel = await hent('Siris enkle')
    expect(enkel.eier).toBeNull()

    // Endre, angre og gjøre om en eierløs aktivitet.
    const endret = await q.endre(k.Ada, enkel, 'hele', null, aktivitet({ tittel: 'Siris enkle 2', start: addDays(iDag, 6) }))
    const angret = await q.angre(k.Ada, endret.logg)
    expect(angret.serier[0]).toMatchObject({ tittel: 'Siris enkle', eier: null })
    expect((await q.angre(k.Ada, angret.logg)).serier[0]!.tittel).toBe('Siris enkle 2')
    // Slette og angre slettingen.
    const slettet = await p.kall<Svar>(k.Ada, 'select public.personal_slett_aktivitet($1, $2, $3, $4, $5)', [Q, enkel.id, (await hent('Siris enkle 2')).revisjon, 'hele', null])
    expect((await q.angre(k.Ada, slettet.logg)).serier[0]).toMatchObject({ tittel: 'Siris enkle 2', eier: null })

    // Overføre en eierløs serie fra en dato, og angre og gjøre om overføringen.
    const serie = await hent('Siris serie')
    const d = addDays(start, 14)
    const overfort = await q.overfor(k.Ada, serie, d, k.Ola)
    expect(overfort.serier.find((y) => y.start === start)!.eier).toBeNull()
    expect(overfort.serier.find((y) => y.gyldig_fra === d)!.eier).toEqual({ id: k.Ola, navn: expect.any(String) })
    const tilbake = await q.angre(k.Ada, overfort.logg)
    expect(tilbake.serier.every((y) => y.eier === null)).toBe(true)
    await q.angre(k.Ada, tilbake.logg)
    // Kontoen finnes ikke i loggen.
    const bilder = (await p.db.query<{ t: string }>(`select string_agg(coalesce(foer::text, '') || etter::text, '') as t from personal.aktivitetslogg where fagmiljo_id = $1`, [Q])).rows[0]!.t
    expect(bilder).not.toContain(slettes)
  })
})

describe('«Vis som» i Sandkasse (§10.1)', () => {
  const visSom = (person: string, rolle: string | null, medarbeider: string | null) =>
    p.kall(person, 'select public.personal_vis_som($1, $2, $3)', [p.S, rolle, medarbeider])

  it('lar ikke den samme kontoen endre en aktivitet laget «som» Alma når den ser kalenderen «som» Jonas', async () => {
    const dato = addDays(iDag, 2)
    await visSom('systemarkitekt', null, syn['Alma Berg']!)
    const ny = await s.opprett('systemarkitekt', aktivitet({ tittel: 'Almas møte', start: dato }))
    const x = ny.serier[0]!
    expect(x.eier).toEqual({ id: p.id('systemarkitekt'), som: syn['Alma Berg'], navn: 'Alma Berg' })
    expect((await s.mine('systemarkitekt')).find((f) => f.tittel === 'Almas møte')).toMatchObject({ kan_endre: true, serie: x.id })

    // «Som» Jonas, med rollen kollega: lesevisning, ingen rad i administrasjonen, og avvist ved faktisk skriving.
    await visSom('systemarkitekt', 'reader', syn['Jonas Vik']!)
    const foer = await rotNaa(x.rot)
    const jonas = (await s.mine('systemarkitekt')).find((f) => f.tittel === 'Almas møte')!
    expect(jonas.kan_endre).toBe(false)
    expect(jonas).not.toHaveProperty('serie')
    expect((await s.serier('systemarkitekt')).serier.map((y) => y.id)).not.toContain(x.id)
    expect(await s.endreKode('systemarkitekt', x, 'hele', null, aktivitet({ tittel: 'Kapret av Jonas', start: dato }))).toBe('42501')
    expect(await s.slettKode('systemarkitekt', x, 'hele', null)).toBe('42501')
    expect(await s.loggKode('systemarkitekt', x.rot)).toBe('P0002')
    expect(await s.angreKode('systemarkitekt', ny.logg)).toBe('42501')
    expect(await rotNaa(x.rot)).toEqual(foer)

    // Uten en medarbeider er kontoen ikke Alma heller.
    await visSom('systemarkitekt', 'reader', null)
    expect((await s.serier('systemarkitekt')).serier.map((y) => y.id)).not.toContain(x.id)
    expect(await s.endreKode('systemarkitekt', x, 'hele', null, aktivitet({ tittel: 'Kapret uten medarbeider', start: dato }))).toBe('42501')

    // En annen konto «som» Alma er ikke eieren.
    await visSom('arkitektB', 'reader', syn['Alma Berg']!)
    expect((await s.mine('arkitektB')).find((f) => f.tittel === 'Almas møte')?.kan_endre).toBe(false)
    expect(await s.endreKode('arkitektB', x, 'hele', null, aktivitet({ tittel: 'Kapret av en annen Alma', start: dato }))).toBe('42501')

    // «Som» Alma igjen: eieren kan endre, slette og angre.
    await visSom('systemarkitekt', null, syn['Alma Berg']!)
    const endret = await s.endre('systemarkitekt', x, 'hele', null, aktivitet({ tittel: 'Almas møte 2', start: dato }))
    expect(endret.serier[0]!.eier?.som).toBe(syn['Alma Berg'])
    expect((await s.angre('systemarkitekt', endret.logg)).serier[0]).toMatchObject({ tittel: 'Almas møte', eier: { som: syn['Alma Berg'] } })
    expect(await s.loggKode('systemarkitekt', x.rot)).toBeNull()
  })

  it('avviser en ny gjentakelse over grensen mellom kontoen «som» Alma og den samme kontoen uten medarbeider', async () => {
    const start = addDays(iDag, 1)
    const d = addDays(start, 14)
    await visSom('systemarkitekt', null, syn['Alma Berg']!)
    const x = (await s.opprett('systemarkitekt', aktivitet({ tittel: 'Almas serie', start, regel: ukentlig(ukedag(start)) as never }))).serier[0]!
    // Den lokale administratoren overfører fra d til seg selv og tilbake til kontoen: den samme kontoen, men uten Alma.
    await visSom('arkitektB', null, null)
    const tilB = (await s.overfor('arkitektB', x, d, p.id('arkitektB'))).serier.find((y) => y.eier?.id === p.id('arkitektB'))!
    const tilbake = (await s.overfor('arkitektB', tilB, d, p.id('systemarkitekt'))).serier
    const tidlig = tilbake.find((y) => y.eier?.som === syn['Alma Berg'])!
    const senere = tilbake.find((y) => y.eier?.id === p.id('systemarkitekt') && !y.eier?.som)!
    expect(tidlig.eier?.id).toBe(p.id('systemarkitekt'))
    expect(senere.gyldig_fra).toBe(d)
    // En ny gjentakelse fra den tidlige delen ville slått delene sammen og gitt Alma kontoens del: avvist.
    const ny = aktivitet({ tittel: 'Almas serie', start, regel: ukentlig(ukedag(addDays(start, 1))) as never })
    expect((await p.feil('arkitektB', 'select public.personal_endre_aktivitet($1, $2, $3, $4, $5, $6)', [p.S, tidlig.id, tidlig.revisjon, 'fremtidige', start, JSON.stringify(ny)]))?.code).toBe('22023')
    // Kontoen uten medarbeider eier fortsatt sin del, «som» Alma ikke.
    await visSom('systemarkitekt', null, null)
    expect((await s.serier('systemarkitekt')).serier.map((y) => y.id)).toEqual([senere.id])
    await visSom('systemarkitekt', null, syn['Alma Berg']!)
    expect((await s.serier('systemarkitekt')).serier.map((y) => y.id)).toContain(tidlig.id)
    expect((await s.serier('systemarkitekt')).serier.map((y) => y.id)).not.toContain(senere.id)
  })

  it('overfører til den samme kontoen uten medarbeider etter eieridentiteten, og glemmer medarbeideren i alt som overføres', async () => {
    const start = addDays(iDag, 1)
    const uke = (n: number) => addDays(start, 7 * n)
    const d = uke(2)
    // En enkelt aktivitet laget «som» Alma kan overføres til den samme kontoen uten medarbeider.
    await visSom('systemarkitekt', null, syn['Alma Berg']!)
    const enkel = (await s.opprett('systemarkitekt', aktivitet({ tittel: 'Almas enkle', start: uke(1) }))).serier[0]!
    await visSom('arkitektB', null, null)
    const enkelSvar = await s.overfor('arkitektB', enkel, iDag, p.id('systemarkitekt'))
    expect(enkelSvar.serier[0]!.eier).toEqual({ id: p.id('systemarkitekt'), navn: expect.any(String) })
    expect(await s.overforKode('arkitektB', enkelSvar.serier[0]!, iDag, p.id('systemarkitekt'))).toBe('22023')

    // En blandet serie: tidlig «som» Alma, senere arkitektB, med en forekomst flyttet fra før d til etter.
    await visSom('systemarkitekt', null, syn['Alma Berg']!)
    let x = (await s.opprett('systemarkitekt', aktivitet({ tittel: 'Blandet', start, regel: ukentlig(ukedag(start)) as never }))).serier[0]!
    x = (await s.endre('systemarkitekt', x, 'bare_denne', uke(1), aktivitet({ tittel: 'Blandet flyttet', start: addDays(uke(3), 1) }))).serier[0]!
    await visSom('arkitektB', null, null)
    const blandet = (await s.overfor('arkitektB', x, uke(4), p.id('arkitektB'))).serier
    const tidlig = blandet.find((y) => y.start === start && !y.opprinnelig)!
    expect(tidlig.eier?.som).toBe(syn['Alma Berg'])

    // Alt fra d overføres til kontoen uten medarbeider: Almas del fra d, den flyttede forekomsten og arkitektBs del.
    const etter = await s.overfor('arkitektB', tidlig, d, p.id('systemarkitekt'))
    const fra = (y: Aktivitetsserie) => y.gyldig_fra ?? y.start
    for (const y of etter.serier.filter((y) => fra(y) >= d)) expect(y.eier, `${y.tittel} ${fra(y)}`).toEqual({ id: p.id('systemarkitekt'), navn: expect.any(String) })
    // Den tidligere eierens del før datoen står.
    expect(etter.serier.filter((y) => fra(y) < d).every((y) => y.eier?.som === syn['Alma Berg'])).toBe(true)
    expect(etter.serier.some((y) => y.opprinnelig === uke(1) && y.eier?.som === undefined)).toBe(true)
    // Kontoen uten medarbeider kan endre det overførte, «som» Alma ikke.
    await visSom('systemarkitekt', null, null)
    const egne = (await s.serier('systemarkitekt')).serier.filter((y) => y.rot === x.rot)
    expect(egne.length).toBeGreaterThan(0)
    expect(egne.every((y) => fra(y) >= d)).toBe(true)
    // Historikken har overføringen, og angre gir alt tilbake slik det var, også medarbeideren.
    expect(await s.loggKode('systemarkitekt', x.rot)).toBeNull()
    const angret = await s.angre('arkitektB', etter.logg)
    expect(angret.serier.find((y) => y.id === tidlig.id)).toMatchObject({ eier: { som: syn['Alma Berg'] }, slutt: tidlig.slutt })
    expect(angret.serier.some((y) => y.opprinnelig === uke(1))).toBe(false)
    expect(angret.serier.some((y) => y.eier?.id === p.id('arkitektB'))).toBe(true)
  })

  it('gir den lokale administratoren rollens myndighet, også «som» en medarbeider, men ikke med rollen kollega', async () => {
    const dato = addDays(iDag, 5)
    await visSom('systemarkitekt', null, syn['Alma Berg']!)
    const x = (await s.opprett('systemarkitekt', aktivitet({ tittel: 'Almas andre', start: dato }))).serier[0]!
    // arkitektB er lokal administrator i Sandkasse: med sin egen rolle kan hen endre alt, også «som» Jonas.
    await visSom('arkitektB', null, syn['Jonas Vik']!)
    expect((await s.mine('arkitektB')).find((f) => f.tittel === 'Almas andre')?.kan_endre).toBe(true)
    // Med rollen kollega arver hen ikke den myndigheten.
    await visSom('arkitektB', 'reader', syn['Jonas Vik']!)
    expect((await s.mine('arkitektB')).find((f) => f.tittel === 'Almas andre')?.kan_endre).toBe(false)
    expect(await s.endreKode('arkitektB', x, 'hele', null, aktivitet({ tittel: 'Kapret', start: dato }))).toBe('42501')
    expect(await s.overforKode('arkitektB', x, dato, p.id('arkitektB'))).toBe('42501')
    // Som lokal administrator overfører hen den til en konto: medarbeideren glemmes, og kontoen eier den uten «Vis som».
    await visSom('arkitektB', null, null)
    const overfort = (await s.overfor('arkitektB', x, dato, p.id('arkitektB'))).serier.find((y) => y.start === dato)!
    expect(overfort.eier).toEqual({ id: p.id('arkitektB'), navn: expect.any(String) })
    await visSom('systemarkitekt', null, syn['Alma Berg']!)
    expect(await s.endreKode('systemarkitekt', overfort, 'hele', null, aktivitet({ tittel: 'Kapret', start: dato }))).toBe('42501')
  })
})
