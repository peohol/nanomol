/**
 * Gjentakelser hopper over fagmiljøets fridager (#1159, vedtak 20.12.2026 i
 * #1115 spørsmål 12, revisjonens A2V-08; docs/personal-aktiviteter.md §2.2).
 *
 * Revisjonen fant at «Hjemmekontor hver fredag» ble registrert på første
 * juledag, og at «Morgenmøte hver hverdag» sto på helligdagene. Prøvene var
 * røde før migrasjonen `*_personal_gjentakelser_fridager.sql`: en ukentlig
 * status og en ukentlig aktivitet over en helligdag står ikke på den, uten
 * konflikt og med unntaket som sier hvorfor; «Også på fridager» gir datoen
 * tilbake og kan slås av igjen; «hver dag» gjelder alle dager, og en regel som
 * selv peker på lørdagen, står; og TypeScript gir de samme datoene som
 * databasen.
 *
 * Datoene regnes fra databasens «i dag» (`helligdagMellomArbeidsdager`), så
 * prøvene ikke avhenger av når de kjøres. Et eget syntetisk fagmiljø med
 * pilotoppsettet; hver prøve har sin egen medarbeider.
 */
import { segmentforekomster, type Aktivitetsforekomst, type Aktivitetsinndata, type Aktivitetsserie } from '@delt/personal/aktiviteter'
import { STATUS_IDS as S_ID } from '@delt/personal/catalog'
import { addDays, eachDay, startOfWeek, weekdayIndex } from '@delt/personal/dates'
import type { Gjentakelse } from '@delt/personal/gjentakelse'
import { hopperOverFridag } from '@delt/personal/rules'
import type { Seriedel } from '@delt/personal/statusserier'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { erFridag, helligdag, helligdagMellomArbeidsdager } from './arbeidsdager'
import { byggPersonaldatabase, grunnlag, kalender, syntetiskFagmiljo, tilstand, type Personaldatabase } from './database'

interface Serie {
  id: string
  medarbeider: string
  revisjon: number
  deler: Seriedel[]
  unntak: { dato: string; art: string; grunn?: string }[]
}

type Navn = 'Ada' | 'Per' | 'Nina' | 'Ola' | 'Lis' | 'Kari' | 'Emma' | 'Jon'

let p: Personaldatabase
let Q: string
let k: Record<Navn, string>
const m = {} as Record<Navn, string>
let iDag: string
/** Helligdagen på en hverdag, og den samme ukedagen uka før og uka etter (arbeidsdager). */
let H: string
let FOR: string
let ETTER: string

const LAGRE = 'select public.personal_lagre_statusserie($1, $2, $3, $4, $5)'
const ENDRE = 'select public.personal_endre_statusserie($1, $2, $3, $4, $5, $6, $7)'
const json = (v: unknown) => (v === null || v === undefined ? null : JSON.stringify(v))
const ukedag = (d: string) => weekdayIndex(d) + 1
const del = (fra: string, regel: Gjentakelse): Seriedel => ({ fra, anker: fra, status: S_ID.homeOffice, regel })
const ukentlig = (d: string, slutt: Gjentakelse['slutt'] = { type: 'antall', antall: 3 }): Gjentakelse => ({ frekvens: 'uke', intervall: 1, ukedager: [ukedag(d)], slutt })

const lagre = async (medarbeider: string, deler: Seriedel[], kilde: { dato: string; revisjon: number } | null = null) =>
  (await p.kall<{ serie: Serie }>(k.Per, LAGRE, [Q, medarbeider, JSON.stringify(deler), json(kilde), null])).serie
/** En vanlig endring av hele gjentakelsen: det som ble hoppet over, vurderes på nytt. */
const endre = async (s: Serie, deler: Seriedel[]) => (await p.kall<{ serie: Serie }>(k.Per, ENDRE, [Q, s.id, s.revisjon, JSON.stringify(deler), null, null, null])).serie
const rader = async (medarbeider: string, fra: string, til: string) => (await kalender(p, k.Per, fra, til, Q)).oppforinger.filter((o) => o.medarbeider === medarbeider)
/** Datoene medarbeideren har som forekomster av gjentakelsen. */
const forekomster = async (s: Serie, fra: string, til: string) => (await rader(s.medarbeider, fra, til)).filter((o) => o.serie === s.id).map((o) => o.dato)
const unntak = (s: Serie) => s.unntak.map((u) => [u.dato, u.art, u.grunn])

const aktivitet = (a: Partial<Aktivitetsinndata>): Aktivitetsinndata => ({
  kategori: 'mote',
  tittel: 'Fagmøte',
  beskrivelse: null,
  start: FOR,
  dager: 1,
  fra: 8 * 60,
  til: 8 * 60 + 15,
  regel: null,
  malgruppe: { type: 'alle' },
  ...a,
})
const opprett = async (a: Partial<Aktivitetsinndata>) =>
  (await p.kall<{ serier: Aktivitetsserie[] }>(k.Ada, 'select public.personal_opprett_aktivitet($1, $2)', [Q, JSON.stringify(aktivitet(a))])).serier[0]!
const aktiviteter = async (tittel: string, fra: string, til: string) =>
  (await p.kall<Aktivitetsforekomst[]>(k.Nina, 'select public.personal_aktiviteter($1, $2, $3)', [Q, fra, til])).filter((f) => f.tittel === tittel).map((f) => f.dato)

beforeAll(async () => {
  p = await byggPersonaldatabase()
  const q = await syntetiskFagmiljo<Navn>(p, {
    nokkel: 'fridager-q',
    navn: 'Fagmiljø Q',
    administrator: 'Ada',
    medlemmer: { Ada: 'Ada', Per: 'Per', Nina: 'Nina', Ola: 'Ola', Lis: 'Lis', Kari: 'Kari', Emma: 'Emma', Jon: 'Jon' },
    planleggere: ['Per'],
  })
  Q = q.id
  k = q.konto
  for (const funksjon of ['personal-gjentakelser', 'personal-aktiviteter']) {
    await p.somServer((tx) =>
      tx.query(`insert into public.funksjonsgodkjenninger (funksjon, fagmiljo_id, grunnlag) values ($1, $2, 'Syntetisk godkjenning i testen')`, [funksjon, Q]),
    )
    await p.kall('systemarkitekt', `select public.sett_funksjonsbryter($1, $2, 'på', 'Syntetisk fagmiljø i testen')`, [funksjon, Q])
  }
  const g = await grunnlag(p, k.Per, Q)
  iDag = g.i_dag
  for (const navn of Object.keys(k) as Navn[])
    m[navn] = (await p.db.query<{ id: string }>('select id from personal.medarbeidere where fagmiljo_id = $1 and bruker_id = $2', [Q, k[navn]])).rows[0]!.id
  // Hele uka før helligdagen ligger etter i dag.
  H = helligdagMellomArbeidsdager(iDag, 15)
  FOR = addDays(H, -7)
  ETTER = addDays(H, 7)
}, 180_000)

afterAll(async () => {
  await p.db.close()
})

describe('en gjentakende status over en helligdag (A2V-08)', () => {
  it('står ikke på helligdagen: ingen konflikt ved lagringen, og unntaket sier hvorfor', async () => {
    const s = await lagre(m.Nina, [del(FOR, ukentlig(FOR))])
    expect(await forekomster(s, FOR, ETTER)).toEqual([FOR, ETTER])
    expect(unntak(s)).toEqual([[H, 'hoppet_over', 'Dagen er en fridag.']])
    expect((await rader(m.Nina, H, H)).map((o) => o.status)).toEqual([])
  })

  it('står på helligdagen med «Også på fridager», og valget kan slås av og på igjen', async () => {
    const med = { ...ukentlig(FOR), fridager: true as const }
    let s = await lagre(m.Ola, [del(FOR, med)])
    expect(await forekomster(s, FOR, ETTER)).toEqual([FOR, H, ETTER])
    expect(unntak(s)).toEqual([])

    s = await endre(s, [del(FOR, ukentlig(FOR))])
    expect(await forekomster(s, FOR, ETTER)).toEqual([FOR, ETTER])
    expect(unntak(s)).toEqual([[H, 'hoppet_over', 'Dagen er en fridag.']])

    s = await endre(s, [del(FOR, med)])
    expect(await forekomster(s, FOR, ETTER)).toEqual([FOR, H, ETTER])
    expect(unntak(s)).toEqual([])
  })

  it('kan ikke lages fra en registrering på helligdagen uten «Også på fridager»', async () => {
    await p.kall(k.Per, 'select public.personal_endre_kalender($1, $2)', [Q, JSON.stringify([{ medarbeider: m.Lis, dato: H, revisjon: null, status: S_ID.homeOffice }])])
    const [celle] = await rader(m.Lis, H, H)
    const kilde = { dato: H, revisjon: celle!.revisjon }
    const f = await p.feil(k.Per, LAGRE, [Q, m.Lis, JSON.stringify([del(H, ukentlig(H))]), json(kilde), null])
    expect([f?.code, f?.message]).toEqual(['22023', 'Gjentakelsen må ta med datoen den lages fra.'])
    const s = await lagre(m.Lis, [del(H, { ...ukentlig(H), fridager: true })], kilde)
    expect(await forekomster(s, H, addDays(H, 14))).toEqual([H, ETTER, addDays(H, 14)])
  })
})

describe('helgen og «hver dag»', () => {
  /** Mandagen i den første uka etter denne der de neste tre ukene er uten helligdager. */
  const roligMandag = () => {
    for (let man = startOfWeek(addDays(iDag, 7)); ; man = addDays(man, 7))
      if (!eachDay(man, addDays(man, 20)).some(helligdag)) return man
  }

  it('annenhver dag hopper over helgedagene, og de teller med i antallet', async () => {
    const man = roligMandag()
    const regel: Gjentakelse = { frekvens: 'dag', intervall: 2, slutt: { type: 'antall', antall: 8 } }
    const s = await lagre(m.Kari, [del(man, regel)])
    const regelens = Array.from({ length: 8 }, (_, i) => addDays(man, 2 * i))
    const forventet = regelens.filter((d) => !erFridag(d))
    expect(forventet).toHaveLength(6)
    expect(await forekomster(s, man, addDays(man, 20))).toEqual(forventet)
    expect(unntak(s).map(([d, art]) => [d, art])).toEqual(regelens.filter(erFridag).map((d) => [d, 'hoppet_over']))
  })

  it('«hver dag» gjelder alle dager, og «hver uke på lørdag» står på lørdagene', async () => {
    const man = roligMandag()
    const daglig = await lagre(m.Emma, [del(man, { frekvens: 'dag', intervall: 1, slutt: { type: 'antall', antall: 9 } })])
    expect(await forekomster(daglig, man, addDays(man, 20))).toEqual(eachDay(man, addDays(man, 8)))
    expect(unntak(daglig)).toEqual([])
    const lor = addDays(man, 5)
    const lordager = await lagre(m.Jon, [del(lor, ukentlig(lor))])
    expect(await forekomster(lordager, man, addDays(man, 20))).toEqual([lor, addDays(lor, 7), addDays(lor, 14)])
    expect(unntak(lordager)).toEqual([])
  })
})

describe('en gjentakende aktivitet over en helligdag (A2V-08)', () => {
  const hverdager: Gjentakelse = { frekvens: 'uke', intervall: 1, ukedager: [1, 2, 3, 4, 5], slutt: { type: 'aldri' } }

  it('«Morgenmøte hver hverdag» står ikke på helligdagene, og med «Også på fridager» gjør det det', async () => {
    const fra = startOfWeek(FOR)
    const til = addDays(startOfWeek(ETTER), 6)
    const uten = await opprett({ tittel: 'Morgenmøte', start: fra, regel: hverdager })
    const med = await opprett({ tittel: 'Beredskapsmøte', start: fra, regel: { ...hverdager, fridager: true } })
    const hverdagene = eachDay(fra, til).filter((d) => weekdayIndex(d) < 5)
    expect(await aktiviteter('Morgenmøte', fra, til)).toEqual(hverdagene.filter((d) => !erFridag(d)))
    expect(await aktiviteter('Morgenmøte', fra, til)).not.toContain(H)
    expect(await aktiviteter('Beredskapsmøte', fra, til)).toEqual(hverdagene)

    // TypeScript gir de samme datoene som databasen, med arbeidskalenderen fra grunnlaget.
    const state = tilstand(await grunnlag(p, k.Nina, Q), [])
    const hopper = (regel: Gjentakelse, d: string) => hopperOverFridag(state, regel, d, iDag)
    for (const [s, tittel] of [
      [uten, 'Morgenmøte'],
      [med, 'Beredskapsmøte'],
    ] as const)
      expect(segmentforekomster(s, fra, til, hopper).map((f) => f.dato)).toEqual(await aktiviteter(tittel, fra, til))
  })

  it('gir ikke status på helligdagen', async () => {
    await opprett({ tittel: 'Kurs', start: FOR, regel: ukentlig(FOR), malgruppe: { type: 'personer', personer: [m.Ada], status: S_ID.away } as never })
    const avledet = (await rader(m.Ada, FOR, ETTER)).filter((o) => o.aktivitet)
    expect(avledet.map((o) => [o.dato, o.status])).toEqual([
      [FOR, S_ID.away],
      [ETTER, S_ID.away],
    ])
  })
})
