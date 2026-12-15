/**
 * Historikken og gjenopprettingen for de felles aktivitetene (#957 del 2,
 * docs/personal-aktiviteter.md §15), prøvd i databasen bygd av migrasjonene
 * med bare syntetiske kontoer og medarbeidere: en tidligere versjon, én
 * forekomst og en slettet aktivitet settes tilbake som nye kommandoer, uten å
 * endre eierskapet eller gi noen mer enn de har fra før.
 *
 * Fagmiljøet Q er et syntetisk, aktivert fagmiljø med Personal og
 * aktivitetene på: Ada er lokal administrator, Per vaktplanansvarlig og Kari,
 * Ola og Lis kolleger. R er et annet fagmiljø.
 */
import type { Aktivitetsforekomst, Aktivitetsinndata, Aktivitetsserie } from '@delt/personal/aktiviteter'
import {
  aktivitetsgjenoppretting,
  aktivitetshendelser,
  aktivitetsversjoner,
  forekomstendringer,
  sammeBilde,
  type Aktivitetsloggrad,
} from '@delt/personal/aktivitetshistorikk'
import { STATUS_IDS } from '@delt/personal/catalog'
import { addDays } from '@delt/personal/dates'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { feilFra } from '../hjelp/testdatabase'
import { byggPersonaldatabase, kalender, syntetiskFagmiljo, type Oppforing, type Personaldatabase } from './database'

let p: Personaldatabase
let Q: string
let R: string
let k: Record<'Ada' | 'Per' | 'Kari' | 'Ola' | 'Lis', string>
let r: Record<'Rune', string>
let iDag: string
const m: Record<string, string> = {}

const slaPa = async (funksjon: string, fagmiljo: string) => {
  await p.somServer((tx) =>
    tx.query(`insert into public.funksjonsgodkjenninger (funksjon, fagmiljo_id, grunnlag) values ($1, $2, 'Syntetisk godkjenning i testen')`, [funksjon, fagmiljo]),
  )
  await p.kall('systemarkitekt', `select public.sett_funksjonsbryter($1, $2, 'på', 'Syntetisk fagmiljø i testen')`, [funksjon, fagmiljo])
}

const dag = (n: number) => addDays(iDag, n)
const ukedag = (d: string) => ((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7) + 1
const ukentlig = (start: string) => ({ frekvens: 'uke', intervall: 1, ukedager: [ukedag(start)], slutt: { type: 'aldri' } }) as never

const aktivitet = (a: Partial<Aktivitetsinndata> = {}): Aktivitetsinndata => ({
  kategori: 'mote',
  tittel: 'Fagmøte',
  beskrivelse: null,
  start: dag(7),
  dager: 1,
  fra: 9 * 60,
  til: 10 * 60,
  regel: null,
  malgruppe: { type: 'alle' },
  ...a,
})

type Svar = { serier: Aktivitetsserie[]; logg: number }
type Maal = Pick<Aktivitetsserie, 'id' | 'revisjon'>
const opprett = (person: string, a: Aktivitetsinndata) => p.kall<Svar>(person, 'select public.personal_opprett_aktivitet($1, $2)', [Q, JSON.stringify(a)])
const endre = (person: string, s: Maal, omfang: string, dato: string | null, a: Aktivitetsinndata) =>
  p.kall<Svar>(person, 'select public.personal_endre_aktivitet($1, $2, $3, $4, $5, $6)', [Q, s.id, s.revisjon, omfang, dato, JSON.stringify(a)])
const slett = (person: string, s: Maal, omfang: string, dato: string | null) =>
  p.kall<Svar>(person, 'select public.personal_slett_aktivitet($1, $2, $3, $4, $5)', [Q, s.id, s.revisjon, omfang, dato])
const overfor = (person: string, s: Maal, fra: string, eier: string) =>
  p.kall<Svar>(person, 'select public.personal_overfor_aktivitet($1, $2, $3, $4, $5)', [Q, s.id, s.revisjon, fra, eier])
const angre = (person: string, logg: number) => p.kall<Svar>(person, 'select public.personal_angre_aktivitet($1, $2)', [Q, logg])
const mine = (person: string, fra = iDag, til = dag(60)) => p.kall<Aktivitetsforekomst[]>(person, 'select public.personal_aktiviteter($1, $2, $3)', [Q, fra, til])
/** Radene i roten slik den lokale administratoren ser dem. */
const rader = async (rot: string) =>
  (await p.kall<{ serier: Aktivitetsserie[] }>(k.Ada, 'select public.personal_aktivitetsserier($1, $2, $3)', [Q, dag(-30), dag(300)])).serier.filter((s) => s.rot === rot)
const revisjon = async (rot: string) => (await p.db.query<{ revisjon: number }>('select revisjon from personal.aktivitetsrotter where rot = $1', [rot])).rows[0]!.revisjon

const LOGG = 'select public.personal_aktivitetslogg($1, $2)'
const logg = (person: string, rot: string, fagmiljo = Q) => p.kall<Aktivitetsloggrad[]>(person, LOGG, [fagmiljo, rot])
type Slettet = { rot: string; revisjon: number; logg: number; tid: string; aktor: { id: string; navn?: string } | null; serier: Aktivitetsserie[] }
const SLETTEDE = 'select public.personal_slettede_aktiviteter($1)'
const slettede = (person: string, fagmiljo = Q) => p.kall<Slettet[]>(person, SLETTEDE, [fagmiljo])
const VERSJON = 'select public.personal_gjenopprett_aktivitetsversjon($1, $2, $3, $4)'
const gjenopprettVersjon = (person: string, l: number, foer: boolean, rev: number) => p.kall<Svar>(person, VERSJON, [Q, l, foer, rev])
const versjonskode = (person: string, l: number, foer: boolean, rev: number, fagmiljo = Q) => p.feilkode(person, VERSJON, [fagmiljo, l, foer, rev])
const FOREKOMST = 'select public.personal_gjenopprett_aktivitetsforekomst($1, $2, $3, $4, $5, $6)'
const gjenopprettForekomst = (person: string, l: number, foer: boolean, serie: string, dato: string, rev: number) =>
  p.kall<Svar>(person, FOREKOMST, [Q, l, foer, serie, dato, rev])
const forekomstkode = (person: string, l: number, foer: boolean, serie: string, dato: string, rev: number) =>
  p.feilkode(person, FOREKOMST, [Q, l, foer, serie, dato, rev])

type Endringer = { rader: (Aktivitetsloggrad & { rot: string })[]; revisjoner: Record<string, number>; kl_fra: string; kl_til: string; neste?: string }
const ENDRINGER = 'select public.personal_aktivitetsendringer($1, $2)'
const TIME_MS = 3_600_000
/** Søket: uten annet, timen før og etter nå (alt prøvene her har ført). */
const sok = (s: Record<string, unknown> = {}) => JSON.stringify({ kl_fra: new Date(Date.now() - TIME_MS).toISOString(), kl_til: new Date(Date.now() + TIME_MS).toISOString(), ...s })
const endringer = (person: string, s: Record<string, unknown> = {}, fagmiljo = Q) => p.kall<Endringer>(person, ENDRINGER, [fagmiljo, sok(s)])
/** Flytter føringene til gitte tidspunkt: loggen er uforanderlig, så utløserne slås av i transaksjonen. */
const settTid = (tider: Record<number, string>) =>
  p.somServer(async (tx) => {
    await tx.exec('set local session_replication_role = replica')
    for (const [id, tid] of Object.entries(tider)) await tx.query('update personal.aktivitetslogg set tid = $2 where id = $1', [Number(id), tid])
  })

/** Cellen slik den lokale administratoren ser den, eller undefined. */
const celle = async (navn: string, dato: string): Promise<(Oppforing & { aktivitet?: string }) | undefined> =>
  (await kalender(p, k.Ada, dato, dato, Q)).oppforinger.find((o) => o.medarbeider === m[navn]) as (Oppforing & { aktivitet?: string }) | undefined
const titler = async (rot: string) => (await rader(rot)).map((s) => s.tittel)
const unntak = async (rot: string) => (await rader(rot)).flatMap((s) => s.unntak.map((u) => `${u.dato} ${u.art}${u.tittel ? ` ${u.tittel}` : ''}`))

beforeAll(async () => {
  p = await byggPersonaldatabase()
  const q = await syntetiskFagmiljo(p, {
    nokkel: 'akth-q',
    navn: 'Fagmiljø Q',
    administrator: 'Ada',
    medlemmer: { Ada: 'Ada', Per: 'Per', Kari: 'Kari', Ola: 'Ola', Lis: 'Lis' },
    planleggere: ['Per'],
  })
  Q = q.id
  k = q.konto
  const rr = await syntetiskFagmiljo(p, { nokkel: 'akth-r', navn: 'Fagmiljø R', administrator: 'Rune', medlemmer: { Rune: 'Rune' } })
  R = rr.id
  r = rr.konto
  for (const f of [Q, R]) await slaPa('personal-aktiviteter', f)
  await slaPa('personal-gjentakelser', Q)
  iDag = (await p.db.query<{ d: string }>('select personal.i_dag($1)::text as d', [Q])).rows[0]!.d
  for (const [navn, konto] of Object.entries(k)) {
    m[navn] = (await p.db.query<{ id: string }>('select id from personal.medarbeidere where fagmiljo_id = $1 and bruker_id = $2', [Q, konto])).rows[0]!.id
  }
}, 180_000)

afterAll(async () => {
  await p.db.close()
})

describe('versjonene og hendelsene av loggen (#957 §2 og §8)', () => {
  it('gir versjonene nyest først, og slår sammen endringer av den samme personen til én hendelse', async () => {
    const a = await opprett(k.Kari, aktivitet({ tittel: 'Journalklubb' }))
    const b = await endre(k.Kari, a.serier[0]!, 'hele', null, aktivitet({ tittel: 'Journalklubben' }))
    await endre(k.Ada, b.serier[0]!, 'hele', null, aktivitet({ tittel: 'Journalklubben', fra: 12 * 60, til: 13 * 60 }))
    const l = await logg(k.Kari, a.serier[0]!.rot)
    const versjoner = aktivitetsversjoner(l)
    expect(versjoner.map((v) => [v.foer, v.bilde[0]?.tittel ?? null, v.bilde[0]?.fra ?? null])).toEqual([
      [false, 'Journalklubben', 720],
      [false, 'Journalklubben', 540],
      [false, 'Journalklubb', 540],
      [true, null, null],
    ])
    // Kari opprettet og endret rett etter hverandre: én hendelse med to ledd. Adas endring er en egen.
    const h = aktivitetshendelser(versjoner)
    expect(h.map((x) => [x.ledd.length, x.etter.rad?.aktor?.id, x.uendret])).toEqual([
      [1, k.Ada, false],
      [2, k.Kari, false],
    ])
    // Loggen har ingen navn i bildene, bare aktørens.
    expect(l[0]!.aktor).toMatchObject({ id: k.Kari, navn: expect.any(String) })
    expect(JSON.stringify(l.map((x) => [x.foer, x.etter]))).not.toContain('navn":"Kari')
  })
})

describe('gjenoppretting av en tidligere versjon (#957 §8 og §10)', () => {
  it('setter aktiviteten tilbake som en ny kommando, merket i loggen, og kan angres', async () => {
    const a = await opprett(k.Kari, aktivitet({ tittel: 'Internundervisning', regel: ukentlig(dag(7)) }))
    const rot = a.serier[0]!.rot
    const b = await endre(k.Kari, a.serier[0]!, 'hele', null, aktivitet({ tittel: 'Undervisning', regel: ukentlig(dag(7)), fra: 14 * 60, til: 15 * 60 }))
    expect(await titler(rot)).toEqual(['Undervisning'])
    const foer = await logg(k.Kari, rot)
    const f = aktivitetsgjenoppretting(aktivitetsversjoner(foer)[1]!.bilde, aktivitetsversjoner(foer)[0]!.bilde)
    expect(f).toMatchObject({ hele: true, forekomster: [], slettet: false })

    const svar = await gjenopprettVersjon(k.Kari, a.logg, false, b.serier[0]!.revisjon)
    expect(svar.serier.map((s) => [s.id, s.tittel, s.fra, s.eier?.id])).toEqual([[a.serier[0]!.id, 'Internundervisning', 540, k.Kari]])
    const etter = await logg(k.Kari, rot)
    expect(etter.at(-1)).toMatchObject({ id: svar.logg, handling: 'gjenopprettet', omfang: 'hele', aktor: { id: k.Kari }, gjenoppretting: { versjon: a.logg, omfang: 'hele' } })
    // Versjonen som ble valgt, og den som står nå, er den samme aktiviteten.
    expect(sammeBilde(etter.at(-1)!.etter!, etter[0]!.etter!)).toBe(true)
    // En gjenoppretting står alltid for seg i historikken.
    expect(aktivitetshendelser(aktivitetsversjoner(etter))[0]!.ledd).toHaveLength(1)

    // Angres og gjøres om som enhver annen kommando.
    const angret = await angre(k.Kari, svar.logg)
    expect(await titler(rot)).toEqual(['Undervisning'])
    await angre(k.Kari, angret.logg)
    expect(await titler(rot)).toEqual(['Internundervisning'])
  })

  it('avviser en eldre revisjon (PT409), en ukjent versjon (P0002), en versjon som alt står, og en der aktiviteten ikke fantes (22023), og lagrer ingenting', async () => {
    const a = await opprett(k.Kari, aktivitet({ tittel: 'Kvalitetsmøte' }))
    const rot = a.serier[0]!.rot
    const b = await endre(k.Kari, a.serier[0]!, 'hele', null, aktivitet({ tittel: 'Kvalitetsråd' }))
    const rev = b.serier[0]!.revisjon
    expect(await versjonskode(k.Kari, a.logg, false, rev - 1)).toBe('PT409')
    expect(await versjonskode(k.Kari, 999_999_999, false, rev)).toBe('P0002')
    expect(await versjonskode(k.Kari, b.logg, false, rev)).toBe('22023')
    // Før aktiviteten ble opprettet fantes den ikke: det er en sletting, ikke en gjenoppretting.
    expect((await p.feil(k.Kari, VERSJON, [Q, a.logg, true, rev]))?.message).toContain('fantes ikke')
    expect(await versjonskode(k.Ada, a.logg, true, rev)).toBe('22023')
    // Versjonen hører til et annet fagmiljø enn kallet.
    expect(await versjonskode(r.Rune, a.logg, false, rev, R)).toBe('P0002')
    expect(await titler(rot)).toEqual(['Kvalitetsråd'])
    expect(await revisjon(rot)).toBe(rev)
    expect(await logg(k.Kari, rot)).toHaveLength(2)
  })

  it('gjenoppretter en slettet aktivitet for eieren og den lokale administratoren, med den samme eieren', async () => {
    const a = await opprett(k.Kari, aktivitet({ tittel: 'Sommerfest', kategori: 'sosialt', beskrivelse: 'Ta med noe å grille.' }))
    const rot = a.serier[0]!.rot
    const s = await slett(k.Kari, a.serier[0]!, 'hele', null)
    expect(await rader(rot)).toEqual([])
    for (const person of [k.Kari, k.Ada]) {
      const liste = (await slettede(person)).filter((x) => x.rot === rot)
      expect(liste).toHaveLength(1)
      expect(liste[0]).toMatchObject({ logg: s.logg, revisjon: await revisjon(rot), aktor: { id: k.Kari } })
      expect(liste[0]!.serier.map((x) => [x.tittel, x.beskrivelse, x.eier?.id])).toEqual([['Sommerfest', 'Ta med noe å grille.', k.Kari]])
    }
    // Eieren da den ble slettet, leser fortsatt historikken.
    const l = await logg(k.Kari, rot)
    expect(l.map((x) => x.handling)).toEqual(['opprettet', 'slettet'])
    expect(aktivitetsgjenoppretting(aktivitetsversjoner(l)[1]!.bilde, [])).toMatchObject({ hele: true, slettet: true })

    // Den lokale administratoren gjenoppretter: aktiviteten er Karis igjen, med det samme innholdet og den samme identiteten.
    const svar = await gjenopprettVersjon(k.Ada, s.logg, true, await revisjon(rot))
    expect(svar.serier.map((x) => [x.id, x.tittel, x.beskrivelse, x.kategori.nokkel, x.eier?.id])).toEqual([[a.serier[0]!.id, 'Sommerfest', 'Ta med noe å grille.', 'sosialt', k.Kari]])
    expect((await slettede(k.Ada)).filter((x) => x.rot === rot)).toEqual([])
    expect((await mine(k.Ola)).filter((f) => f.tittel === 'Sommerfest')).toHaveLength(1)
    expect((await logg(k.Ada, rot)).at(-1)).toMatchObject({ handling: 'gjenopprettet', aktor: { id: k.Ada }, gjenoppretting: { versjon: s.logg, foer: true, omfang: 'hele' } })
  })

  it('gir ingen andre de slettede aktivitetene, historikken eller gjenopprettingen (§9)', async () => {
    const a = await opprett(k.Kari, aktivitet({ tittel: 'Lønningspils', kategori: 'sosialt' }))
    const rot = a.serier[0]!.rot
    const s = await slett(k.Kari, a.serier[0]!, 'hele', null)
    const rev = await revisjon(rot)
    // En kollega i målgruppen og den vaktplanansvarlige eier ingenting av den.
    for (const person of [k.Ola, k.Per]) {
      expect((await slettede(person)).filter((x) => x.rot === rot)).toEqual([])
      expect(await p.feilkode(person, LOGG, [Q, rot])).toBe('P0002')
      expect(await versjonskode(person, s.logg, true, rev)).toBe('42501')
    }
    // Et annet fagmiljø, også dets lokale administrator (uten innlogging: tilgangsmatrisen).
    expect(await p.feilkode(r.Rune, SLETTEDE, [Q])).toBe('P0002')
    expect(await slettede(r.Rune, R)).toEqual([])
    expect(await p.feilkode(r.Rune, LOGG, [Q, rot])).toBe('P0002')
    expect(await versjonskode(r.Rune, s.logg, true, rev)).toBe('P0002')
    expect(await rader(rot)).toEqual([])
    expect(await revisjon(rot)).toBe(rev)
  })

  it('endrer aldri eierskapet: en versjon fra før en overføring kan ikke gjenopprettes (22023)', async () => {
    const start = dag(7)
    const a = await opprett(k.Kari, aktivitet({ tittel: 'Fredagskaffe', kategori: 'sosialt', start, regel: ukentlig(start) }))
    const rot = a.serier[0]!.rot
    const o = await overfor(k.Ada, a.serier[0]!, addDays(start, 28), k.Ola)
    const eiere = async () => (await rader(rot)).map((s) => s.eier?.id)
    expect(await eiere()).toEqual([k.Kari, k.Ola])
    const l = await logg(k.Ada, rot)
    const versjoner = aktivitetsversjoner(l)
    // Overføringen står for seg i historikken, og forhåndsvisningen kjenner hindringen.
    expect(aktivitetshendelser(versjoner).map((h) => h.etter.rad!.handling)).toEqual(['overfort', 'opprettet'])
    expect(aktivitetsgjenoppretting(versjoner[1]!.bilde, versjoner[0]!.bilde)).toMatchObject({ hele: false, hindring: 'eierskap' })
    const rev = await revisjon(rot)
    for (const person of [k.Ada, k.Kari]) expect(await versjonskode(person, a.logg, false, rev)).toBe('22023')
    expect((await p.feil(k.Ada, VERSJON, [Q, a.logg, false, rev]))?.message).toMatch(/Eierskapet er endret/)
    expect(await eiere()).toEqual([k.Kari, k.Ola])
    expect(await revisjon(rot)).toBe(o.serier[0]!.revisjon)
  })

  it('lar eieren av en del gjenopprette bare sin del, slik loggen viser den for hen', async () => {
    const start = dag(7)
    const a = await opprett(k.Kari, aktivitet({ tittel: 'Morgenmøte', start, regel: ukentlig(start) }))
    const rot = a.serier[0]!.rot
    const o = await overfor(k.Ada, a.serier[0]!, addDays(start, 28), k.Ola)
    const [karis, olas] = await rader(rot)
    // Begge endrer tittelen i sin del etterpå.
    await endre(k.Kari, karis!, 'hele', null, aktivitet({ tittel: 'Morgenmøte (Kari)', start, regel: ukentlig(start) }))
    await endre(k.Ola, { id: olas!.id, revisjon: await revisjon(rot) }, 'hele', null, aktivitet({ tittel: 'Morgenmøte (Ola)', start: addDays(start, 28), regel: ukentlig(start) }))
    expect(await titler(rot)).toEqual(['Morgenmøte (Kari)', 'Morgenmøte (Ola)'])
    // Kari ser bare sin del i loggen, og bare føringene som endret den.
    const l = await logg(k.Kari, rot)
    expect(l.every((x) => [...(x.foer ?? []), ...(x.etter ?? [])].every((s) => s.eier?.id === k.Kari))).toBe(true)
    expect(l.map((x) => x.handling)).toEqual(['opprettet', 'overfort', 'endret'])

    // Versjonen rett etter overføringen: Karis del får tittelen tilbake, Olas del står som han endret den.
    await gjenopprettVersjon(k.Kari, o.logg, false, await revisjon(rot))
    expect(await titler(rot)).toEqual(['Morgenmøte', 'Morgenmøte (Ola)'])
    expect((await rader(rot)).map((s) => s.eier?.id)).toEqual([k.Kari, k.Ola])
    // Den lokale administratoren setter hele aktiviteten tilbake til den samme versjonen.
    await gjenopprettVersjon(k.Ada, o.logg, false, await revisjon(rot))
    expect(await titler(rot)).toEqual(['Morgenmøte', 'Morgenmøte'])
  })
})

describe('gjenoppretting av én forekomst (#957 §7 og §8)', () => {
  it('setter en slettet forekomst tilbake i serien, en endret tilbake til endringen, og en gjenopprettet til slettet', async () => {
    const start = dag(7)
    const uke = (n: number) => addDays(start, 7 * n)
    const a = await opprett(k.Kari, aktivitet({ tittel: 'Veiledning', start, regel: ukentlig(start) }))
    const [rot, id] = [a.serier[0]!.rot, a.serier[0]!.id]
    const maal = async (): Promise<Maal> => ({ id, revisjon: await revisjon(rot) })
    const s1 = await slett(k.Kari, await maal(), 'bare_denne', uke(1))
    expect(await unntak(rot)).toEqual([`${uke(1)} slettet`])

    // Forekomsten er det eneste som skiller: det spørres ikke om omfanget.
    const l1 = aktivitetsversjoner(await logg(k.Kari, rot))
    expect(aktivitetsgjenoppretting(l1[1]!.bilde, l1[0]!.bilde)).toEqual({ hele: false, slettet: false, forekomster: [{ serie: id, dato: uke(1), da: 'folger', naa: 'slettet' }] })
    const tilbake = await gjenopprettForekomst(k.Kari, s1.logg, true, id, uke(1), await revisjon(rot))
    expect(await unntak(rot)).toEqual([])
    expect((await logg(k.Kari, rot)).at(-1)).toMatchObject({ id: tilbake.logg, handling: 'gjenopprettet', omfang: 'bare_denne', dato: uke(1), gjenoppretting: { versjon: s1.logg, foer: true, omfang: 'bare_denne' } })

    // Forekomsten i uke 2 endres for seg, og slettes så.
    const e2 = await endre(k.Kari, await maal(), 'bare_denne', uke(2), aktivitet({ tittel: 'Veiledning i auditoriet', start: uke(2), fra: 13 * 60, til: 14 * 60 }))
    await slett(k.Kari, await maal(), 'bare_denne', uke(2))
    expect(await unntak(rot)).toEqual([`${uke(2)} slettet`])
    // Versjonen etter endringen: den slettede forekomsten blir slik den var endret, i én føring, og Angre gir slettingen tilbake.
    const antall = (await logg(k.Kari, rot)).length
    const e3 = await gjenopprettForekomst(k.Kari, e2.logg, false, id, uke(2), await revisjon(rot))
    expect(await unntak(rot)).toEqual([`${uke(2)} endret Veiledning i auditoriet`])
    expect((await rader(rot))[0]!.unntak[0]).toMatchObject({ ny_dato: uke(2), fra: 780, til: 840 })
    const nye = (await logg(k.Kari, rot)).slice(antall)
    expect(nye.map((x) => [x.id, x.handling, x.omfang, x.gjenoppretting?.versjon, x.gjenoppretting?.omfang])).toEqual([[e3.logg, 'gjenopprettet', 'bare_denne', e2.logg, 'bare_denne']])
    const angret = await angre(k.Kari, e3.logg)
    expect(await unntak(rot)).toEqual([`${uke(2)} slettet`])
    await angre(k.Kari, angret.logg)
    expect(await unntak(rot)).toEqual([`${uke(2)} endret Veiledning i auditoriet`])
    // Står forekomsten alt slik, lagres ingenting.
    expect(await forekomstkode(k.Kari, e2.logg, false, id, uke(2), await revisjon(rot))).toBe('22023')
    // Den første versjonen: forekomsten følger serien. Og versjonen der den var slettet: slettet igjen.
    await gjenopprettForekomst(k.Kari, a.logg, false, id, uke(2), await revisjon(rot))
    expect(await unntak(rot)).toEqual([])
    await gjenopprettForekomst(k.Kari, s1.logg, false, id, uke(1), await revisjon(rot))
    expect(await unntak(rot)).toEqual([`${uke(1)} slettet`])
    // Forekomstene som er ulike nå og i den første versjonen, er dem forhåndsvisningen tilbyr.
    const naa = aktivitetsversjoner(await logg(k.Kari, rot))
    expect(forekomstendringer(naa.at(-2)!.bilde, naa[0]!.bilde)).toEqual([{ serie: id, dato: uke(1), da: 'folger', naa: 'slettet' }])
  })

  it('avviser en forekomst som ikke fantes i versjonen, en versjon fra en annen aktivitet og en uten myndighet', async () => {
    const start = dag(7)
    const a = await opprett(k.Kari, aktivitet({ tittel: 'Lesegruppe', start, regel: ukentlig(start) }))
    const [rot, id] = [a.serier[0]!.rot, a.serier[0]!.id]
    const annen = await opprett(k.Kari, aktivitet({ tittel: 'Annen aktivitet' }))
    const s = await slett(k.Kari, { id, revisjon: await revisjon(rot) }, 'bare_denne', addDays(start, 7))
    const rev = await revisjon(rot)
    // Før serien begynte, fantes ikke forekomsten; og før aktiviteten ble opprettet, fantes ingenting.
    expect(await forekomstkode(k.Kari, s.logg, true, id, addDays(start, -7), rev)).toBe('22023')
    expect(await forekomstkode(k.Kari, a.logg, true, id, addDays(start, 7), rev)).toBe('22023')
    expect(await forekomstkode(k.Kari, annen.logg, false, id, addDays(start, 7), rev)).toBe('P0002')
    expect(await forekomstkode(k.Kari, s.logg, true, id, addDays(start, 7), rev - 1)).toBe('PT409')
    // En kollega eier ikke aktiviteten.
    expect(await forekomstkode(k.Ola, s.logg, true, id, addDays(start, 7), rev)).toBe('42501')
    expect(await unntak(rot)).toEqual([`${addDays(start, 7)} slettet`])
    expect(await revisjon(rot)).toBe(rev)
  })

  it('gjenoppretter ikke en forekomst fra en versjon der regelen ikke hadde datoen (#957 §11, kontrollen av #961)', async () => {
    // Serien går en ukedag og flyttes til dagen etter; så slettes en forekomst på den nye dagen.
    const start = dag(7)
    const nyStart = addDays(start, 1)
    const a = await opprett(k.Kari, aktivitet({ tittel: 'Veiledning', start, regel: ukentlig(start) }))
    const [rot, id] = [a.serier[0]!.rot, a.serier[0]!.id]
    const b = await endre(k.Kari, a.serier[0]!, 'hele', null, aktivitet({ tittel: 'Veiledning', start: nyStart, regel: ukentlig(nyStart) }))
    expect(b.serier.map((x) => x.id)).toEqual([id])
    const dato = addDays(nyStart, 7)
    const s = await slett(k.Kari, b.serier[0]!, 'bare_denne', dato)
    const rev = await revisjon(rot)
    const versjoner = aktivitetsversjoner(await logg(k.Kari, rot))
    const naa = versjoner[0]!.bilde
    // Versjonen fra før regelen ble endret, hadde ingen forekomst den dagen: bare hele aktiviteten kan settes tilbake.
    const foerRegelen = versjoner.find((v) => v.logg === a.logg && !v.foer)!.bilde
    expect(forekomstendringer(foerRegelen, naa)).toEqual([])
    expect(aktivitetsgjenoppretting(foerRegelen, naa)).toMatchObject({ hele: true, forekomster: [] })
    expect(await forekomstkode(k.Kari, a.logg, false, id, dato, rev)).toBe('22023')
    expect(await unntak(rot)).toEqual([`${dato} slettet`])
    expect(await revisjon(rot)).toBe(rev)
    // Versjonen etter regelendringen hadde den: der følger forekomsten serien igjen.
    const etterRegelen = versjoner.find((v) => v.logg === b.logg && !v.foer)!.bilde
    expect(forekomstendringer(etterRegelen, naa)).toMatchObject([{ serie: id, dato, da: 'folger', naa: 'slettet' }])
    await gjenopprettForekomst(k.Kari, s.logg, true, id, dato, rev)
    expect(await unntak(rot)).toEqual([])
  })
})

describe('statusene aktiviteten gir (§12.3, #957 §8)', () => {
  it('kommer tilbake med aktiviteten, og egne statuser og bortvalg står', async () => {
    const d = dag(10)
    const a = await opprett(k.Per, aktivitet({ tittel: 'Fagdag', start: d, fra: null, til: null, malgruppe: { type: 'alle', status: STATUS_IDS.away } }))
    const rot = a.serier[0]!.rot
    expect(await celle('Kari', d)).toMatchObject({ status: STATUS_IDS.away, aktivitet: expect.any(String) })
    // Ola har sin egen status den dagen, og Lis har slått aktiviteten av for seg.
    await p.kall(k.Ola, 'select public.personal_endre_kalender($1, $2)', [
      Q,
      JSON.stringify([{ medarbeider: m.Ola, dato: d, revisjon: (await celle('Ola', d))?.revisjon ?? null, status: STATUS_IDS.homeOffice }]),
    ])
    const hos = (await mine(k.Lis)).find((f) => f.tittel === 'Fagdag')!
    await p.kall(k.Lis, 'select public.personal_velg_bort_aktivitet($1, $2, $3, $4, $5)', [Q, hos.id, hos.dato, false, true])
    expect(await celle('Lis', d)).toBeUndefined()

    const s = await slett(k.Per, a.serier[0]!, 'hele', null)
    expect(await celle('Kari', d)).toBeUndefined()
    expect(await celle('Ola', d)).toMatchObject({ status: STATUS_IDS.homeOffice })

    await gjenopprettVersjon(k.Per, s.logg, true, await revisjon(rot))
    expect(await celle('Kari', d)).toMatchObject({ status: STATUS_IDS.away, aktivitet: expect.any(String) })
    expect((await celle('Ola', d))!.status).toBe(STATUS_IDS.homeOffice)
    expect((await celle('Ola', d))!.aktivitet).toBeUndefined()
    expect(await celle('Lis', d)).toBeUndefined()
  })

  it('lar ikke en medarbeider gjenopprette en versjon som gir andre en status (42501)', async () => {
    // Ada (lokal administrator) lot Karis aktivitet gi alle en status; Kari kan ikke sette den versjonen tilbake selv.
    const d = dag(12)
    const a = await opprett(k.Kari, aktivitet({ tittel: 'Seminar', start: d, fra: null, til: null }))
    const rot = a.serier[0]!.rot
    const b = await endre(k.Ada, a.serier[0]!, 'hele', null, aktivitet({ tittel: 'Seminar', start: d, fra: null, til: null, malgruppe: { type: 'alle', status: STATUS_IDS.away } }))
    const c = await endre(k.Ada, b.serier[0]!, 'hele', null, aktivitet({ tittel: 'Seminar', start: d, fra: null, til: null }))
    expect(await versjonskode(k.Kari, b.logg, false, c.serier[0]!.revisjon)).toBe('42501')
    expect(await celle('Ola', d)).toBeUndefined()
    // Den lokale administratoren kan.
    await gjenopprettVersjon(k.Ada, b.logg, false, await revisjon(rot))
    expect(await celle('Ola', d)).toMatchObject({ status: STATUS_IDS.away })
  })
})

describe('merket for en gjenoppretting (#957 §9)', () => {
  it('kan ikke endres eller slettes, og følger føringen når loggen ryddes', async () => {
    const a = await opprett(k.Kari, aktivitet({ tittel: 'Journalklubb' }))
    const b = await endre(k.Kari, a.serier[0]!, 'hele', null, aktivitet({ tittel: 'Journalklubb, ny tid', fra: 12 * 60, til: 13 * 60 }))
    const svar = await gjenopprettVersjon(k.Kari, a.logg, false, b.serier[0]!.revisjon)
    const merker = (tx: { query: typeof p.db.query }) =>
      tx.query<{ versjon: number; versjon_foer: boolean; omfang: string }>('select versjon, versjon_foer, omfang from personal.aktivitetsgjenopprettinger where logg_id = $1', [svar.logg])
    // Bare henvisningen og omfanget lagres, ingen kopi av innholdet.
    expect((await merker(p.db)).rows).toEqual([{ versjon: a.logg, versjon_foer: false, omfang: 'hele' }])
    const serverfeil = (sql: string) => feilFra(() => p.somServer((tx) => tx.query(sql, [svar.logg])))
    expect((await serverfeil(`update personal.aktivitetsgjenopprettinger set omfang = 'bare_denne' where logg_id = $1`))?.code).toBe('23514')
    expect((await serverfeil('delete from personal.aktivitetsgjenopprettinger where logg_id = $1'))?.code).toBe('23514')
    expect((await merker(p.db)).rows).toHaveLength(1)

    // Ryddingen av loggen (docs/personal-oppbevaring.md) tar merket med føringen. Rullet tilbake, så de andre prøvene står.
    class Tilbake extends Error {}
    let etter: { merker: number; logg: number } | undefined
    await p
      .somServer(async (tx) => {
        await tx.query(`select personal.rydd_aktiviteter($1, now() + interval '1 minute')`, [addDays(iDag, -400)])
        etter = {
          merker: (await merker(tx)).rows.length,
          logg: (await tx.query('select 1 from personal.aktivitetslogg where id = $1', [svar.logg])).rows.length,
        }
        throw new Tilbake()
      })
      .catch((e: unknown) => {
        if (!(e instanceof Tilbake)) throw e
      })
    expect(etter).toEqual({ merker: 0, logg: 0 })
    expect((await merker(p.db)).rows).toHaveLength(1)
  })
})

describe('aktivitetene i den samlede endringshistorikken (#957 §4 og §9)', () => {
  it('gir føringene i tidsrommet på tvers av aktivitetene, med roten, revisjonen nå og aktøren som medarbeider', async () => {
    const a = await opprett(k.Kari, aktivitet({ tittel: 'Internundervisning', kategori: 'informasjon' }))
    const b = await opprett(k.Ola, aktivitet({ tittel: 'Bursdagskake', kategori: 'sosialt' }))
    const c = await endre(k.Ada, a.serier[0]!, 'hele', null, aktivitet({ tittel: 'Internundervisning', kategori: 'informasjon', fra: 13 * 60, til: 14 * 60 }))
    const [rotA, rotB] = [a.serier[0]!.rot, b.serier[0]!.rot]
    const svar = await endringer(k.Ada)
    const mine = svar.rader.filter((x) => x.rot === rotA || x.rot === rotB)
    // Eldst først, som loggen for én aktivitet, og de samme føringene som den gir.
    expect(mine.map((x) => [x.id, x.rot, x.handling])).toEqual([
      [a.logg, rotA, 'opprettet'],
      [b.logg, rotB, 'opprettet'],
      [c.logg, rotA, 'endret'],
    ])
    expect(mine.filter((x) => x.rot === rotA)).toEqual(await logg(k.Ada, rotA))
    expect(mine.map((x) => x.aktor)).toEqual([
      { id: k.Kari, navn: expect.any(String), medarbeider: m.Kari },
      { id: k.Ola, navn: expect.any(String), medarbeider: m.Ola },
      { id: k.Ada, navn: expect.any(String), medarbeider: m.Ada },
    ])
    expect(svar.revisjoner[rotA]).toBe(await revisjon(rotA))
    expect(svar.revisjoner[rotB]).toBe(await revisjon(rotB))
    expect(svar.neste).toBeUndefined()
    // Versjonene regnes av føringene som for én aktivitet.
    expect(aktivitetsversjoner(mine.filter((x) => x.rot === rotA)).map((v) => v.bilde[0]?.fra ?? null)).toEqual([780, 540, null])
  })

  it('gir andre enn den lokale administratoren bare endringene av delene de eier, også etter en sletting (§9)', async () => {
    const a = await opprett(k.Kari, aktivitet({ tittel: 'Lesesirkel', kategori: 'sosialt' }))
    const b = await opprett(k.Ola, aktivitet({ tittel: 'Kakefredag', kategori: 'sosialt' }))
    const s = await slett(k.Kari, a.serier[0]!, 'hele', null)
    const [rotA, rotB] = [a.serier[0]!.rot, b.serier[0]!.rot]
    const sett = async (person: string) => (await endringer(person)).rader.filter((x) => x.rot === rotA || x.rot === rotB).map((x) => x.id)
    expect(await sett(k.Ada)).toEqual([a.logg, b.logg, s.logg])
    // Eieren ser sine, også aktiviteten hen har slettet; den vaktplanansvarlige eier ingen av dem og ser ingen.
    expect(await sett(k.Kari)).toEqual([a.logg, s.logg])
    expect(await sett(k.Ola)).toEqual([b.logg])
    expect(await sett(k.Per)).toEqual([])
    // Alt en annen enn den lokale administratoren får, er aktiviteter hen leser historikken for.
    for (const person of [k.Kari, k.Ola, k.Per, k.Lis]) {
      const svar = await endringer(person)
      for (const rot of new Set(svar.rader.map((x) => x.rot))) expect(await p.feilkode(person, LOGG, [Q, rot]), rot).toBeNull()
      expect(Object.keys(svar.revisjoner).sort()).toEqual([...new Set(svar.rader.map((x) => x.rot))].sort())
    }
    // Et annet fagmiljø, også dets lokale administrator.
    expect(await p.feilkode(r.Rune, ENDRINGER, [Q, sok()])).toBe('P0002')
    expect((await endringer(r.Rune, {}, R)).rader).toEqual([])
  })

  it('gir eieren av en del bare delen, og den som har gitt fra seg aktiviteten, ingenting', async () => {
    const start = dag(7)
    const a = await opprett(k.Kari, aktivitet({ tittel: 'Tirsdagsmøte', start, regel: ukentlig(start) }))
    const rot = a.serier[0]!.rot
    // Den lokale administratoren gir delen fra fire uker frem til Ola, og Ola endrer den.
    const o = await overfor(k.Ada, a.serier[0]!, addDays(start, 28), k.Ola)
    const olas = (await rader(rot)).find((x) => x.eier?.id === k.Ola)!
    const e = await endre(k.Ola, olas, 'hele', null, aktivitet({ tittel: 'Tirsdagsmøte, kort', start: addDays(start, 28), regel: ukentlig(start), fra: 9 * 60, til: 9 * 60 + 30 }))
    const sett = async (person: string) => (await endringer(person)).rader.filter((x) => x.rot === rot)
    expect((await sett(k.Ada)).map((x) => x.id)).toEqual([a.logg, o.logg, e.logg])
    // Kari ser opprettelsen og overføringen (delen hennes ble kortere), ikke Olas endring, og aldri Olas del.
    const karis = await sett(k.Kari)
    expect(karis.map((x) => x.id)).toEqual([a.logg, o.logg])
    expect(karis.flatMap((x) => [...(x.foer ?? []), ...(x.etter ?? [])]).every((x) => x.eier?.id === k.Kari)).toBe(true)
    // Ola ser overføringen (delen hans kom til) og endringen sin, bare med sin del.
    const olasRader = await sett(k.Ola)
    expect(olasRader.map((x) => x.id)).toEqual([o.logg, e.logg])
    expect(olasRader.flatMap((x) => [...(x.foer ?? []), ...(x.etter ?? [])]).every((x) => x.eier?.id === k.Ola)).toBe(true)
    expect(olasRader.map((x) => x.id)).toEqual((await logg(k.Ola, rot)).map((x) => x.id))

    // En enkelt aktivitet som er overført i sin helhet: den forrige eieren leser den ikke lenger.
    const b = await opprett(k.Kari, aktivitet({ tittel: 'Avdelingslunsj', kategori: 'sosialt' }))
    const rotB = b.serier[0]!.rot
    await overfor(k.Ada, b.serier[0]!, b.serier[0]!.start, k.Lis)
    expect(await p.feilkode(k.Kari, LOGG, [Q, rotB])).toBe('P0002')
    expect((await endringer(k.Kari)).rader.filter((x) => x.rot === rotB)).toEqual([])
    expect((await endringer(k.Lis)).rader.filter((x) => x.rot === rotB).map((x) => x.handling)).toEqual(['overfort'])
  })

  it('henter sidevis: de nyeste til grensen, aldri en del av et tidspunkt, og resten fra `neste`', async () => {
    const a = await opprett(k.Kari, aktivitet({ tittel: 'Kveldsseminar', kategori: 'informasjon' }))
    const b = await endre(k.Kari, a.serier[0]!, 'hele', null, aktivitet({ tittel: 'Kveldsseminar', kategori: 'informasjon', fra: 17 * 60, til: 18 * 60 }))
    const c = await endre(k.Kari, b.serier[0]!, 'hele', null, aktivitet({ tittel: 'Kveldsseminaret', kategori: 'informasjon', fra: 17 * 60, til: 18 * 60 }))
    const d = await endre(k.Kari, c.serier[0]!, 'hele', null, aktivitet({ tittel: 'Kveldsseminaret', kategori: 'informasjon', fra: 18 * 60, til: 19 * 60 }))
    // Et tidsrom for seg, langt tilbake: to av føringene har det samme tidspunktet.
    const t = (min: number) => new Date(Date.UTC(2026, 0, 10, 12, min)).toISOString()
    await settTid({ [a.logg]: t(0), [b.logg]: t(5), [c.logg]: t(5), [d.logg]: t(9) })
    const rom = { kl_fra: t(-60), kl_til: t(60) }
    const alle = await endringer(k.Ada, rom)
    expect(alle.rader.map((x) => x.id)).toEqual([a.logg, b.logg, c.logg, d.logg])
    expect(alle.neste).toBeUndefined()

    // Grensen på to treffer midt i tidspunktet b og c deler: begge er med, og neste henting går til det.
    const forste = await endringer(k.Ada, { ...rom, grense: 2 })
    expect(forste.rader.map((x) => x.id)).toEqual([b.logg, c.logg, d.logg])
    expect(Date.parse(forste.neste!)).toBe(Date.parse(t(5)))
    expect(Date.parse(forste.kl_fra)).toBe(Date.parse(t(5)))
    const resten = await endringer(k.Ada, { ...rom, kl_til: forste.neste, grense: 2 })
    expect(resten.rader.map((x) => x.id)).toEqual([a.logg])
    expect(resten.neste).toBeUndefined()
    // Grensen akkurat på den eldste: alt er med, og det er ikke mer å hente.
    expect((await endringer(k.Ada, { ...rom, grense: 4 })).neste).toBeUndefined()
    // Eieren får de samme sidene av sine egne.
    expect((await endringer(k.Kari, { ...rom, grense: 1 })).rader.map((x) => x.id)).toEqual([d.logg])
  })

  it('avviser et søk med feil form, et for langt tidsrom og en grense utenfor (22023)', async () => {
    const kode = (s: unknown) => p.feilkode(k.Ada, ENDRINGER, [Q, JSON.stringify(s)])
    const [fra, til] = [new Date(Date.now() - TIME_MS).toISOString(), new Date(Date.now() + TIME_MS).toISOString()]
    expect(await kode({ kl_fra: fra, kl_til: til })).toBeNull()
    expect(await kode([])).toBe('22023')
    expect(await kode({ kl_fra: fra })).toBe('22023')
    expect(await kode({ kl_fra: til, kl_til: fra })).toBe('22023')
    expect(await kode({ kl_fra: 'i går', kl_til: til })).toBe('22023')
    expect(await kode({ kl_fra: fra, kl_til: til, medarbeidere: [] })).toBe('22023')
    expect(await kode({ kl_fra: new Date(Date.now() - 93 * 24 * TIME_MS).toISOString(), kl_til: til })).toBe('22023')
    for (const grense of [0, 1001, 'mange']) expect(await kode({ kl_fra: fra, kl_til: til, grense }), String(grense)).toBe('22023')
  })
})
