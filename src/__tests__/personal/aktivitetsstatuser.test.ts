/**
 * Aktiviteter som gir status, er synlige for alle og kan velges bort (#828,
 * docs/personal-aktiviteter.md §12), prøvd i databasen bygd av migrasjonene
 * med bare syntetiske kontoer og medarbeidere.
 *
 * Fagmiljøet Q er et syntetisk, aktivert fagmiljø med Personal, aktivitetene
 * og gjentakelsene på: Ada er lokal administrator, Per vaktplanansvarlig og
 * Kari, Ola og Lis kolleger.
 */
import { aktivitetsfeil, malgruppeformfeil, STANDARDKATEGORIER, STATUS_BARE_EGEN, type Aktivitetsforekomst, type Aktivitetsinndata, type Aktivitetsserie } from '@delt/personal/aktiviteter'
import { STATUS_IDS } from '@delt/personal/catalog'
import { addDays } from '@delt/personal/dates'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { byggPersonaldatabase, kalender, syntetiskFagmiljo, type Oppforing, type Personaldatabase } from './database'

let p: Personaldatabase
let Q: string
let k: Record<'Ada' | 'Per' | 'Kari' | 'Ola' | 'Lis', string>
let iDag: string
const m: Record<string, string> = {}

const slaPa = async (funksjon: string, fagmiljo: string) => {
  await p.somServer((tx) =>
    tx.query(`insert into public.funksjonsgodkjenninger (funksjon, fagmiljo_id, grunnlag) values ($1, $2, 'Syntetisk godkjenning i testen')`, [funksjon, fagmiljo]),
  )
  await p.kall('systemarkitekt', `select public.sett_funksjonsbryter($1, $2, 'på', 'Syntetisk fagmiljø i testen')`, [funksjon, fagmiljo])
}

/** En hverdag minst `n` dager frem (Opplæring o.l. krever arbeidsdag, Borte gjør ikke). */
const dag = (n: number) => addDays(iDag, n)

const aktivitet = (a: Partial<Aktivitetsinndata> = {}): Aktivitetsinndata => ({
  kategori: 'mote',
  tittel: 'Fagmøte',
  beskrivelse: null,
  start: dag(1),
  dager: 1,
  fra: null,
  til: null,
  regel: null,
  malgruppe: { type: 'alle' },
  ...a,
})

type Svar = { serier: Aktivitetsserie[]; logg: number }
const opprett = (person: string, a: Aktivitetsinndata) =>
  p.kall<Svar>(person, 'select public.personal_opprett_aktivitet($1, $2)', [Q, JSON.stringify(a)]).then((s) => s.serier[0]!)
const endre = (person: string, s: Pick<Aktivitetsserie, 'id' | 'revisjon'>, omfang: string, dato: string | null, a: Aktivitetsinndata) =>
  p.kall<Svar>(person, 'select public.personal_endre_aktivitet($1, $2, $3, $4, $5, $6)', [Q, s.id, s.revisjon, omfang, dato, JSON.stringify(a)]).then((x) => x.serier)
const slett = (person: string, s: Pick<Aktivitetsserie, 'id' | 'revisjon'>, omfang: string, dato: string | null) =>
  p.kall<Svar>(person, 'select public.personal_slett_aktivitet($1, $2, $3, $4, $5)', [Q, s.id, s.revisjon, omfang, dato])
const mine = (person: string, fra = iDag, til = dag(30)) => p.kall<Aktivitetsforekomst[]>(person, 'select public.personal_aktiviteter($1, $2, $3)', [Q, fra, til])
const velgBort = (person: string, f: Pick<Aktivitetsforekomst, 'id' | 'dato'>, alle: boolean, bort: boolean) =>
  p.kall<{ bortvalgt?: string }>(person, 'select public.personal_velg_bort_aktivitet($1, $2, $3, $4, $5)', [Q, f.id, f.dato, alle, bort])

/** Cellen slik den lokale administratoren ser den, eller undefined. */
const celle = async (navn: string, dato: string): Promise<Oppforing & { aktivitet?: string }> =>
  (await kalender(p, k.Ada, dato, dato, Q)).oppforinger.find((o) => o.medarbeider === m[navn]) as Oppforing & { aktivitet?: string }
const sett = async (person: string, navn: string, dato: string, status: string | null) =>
  p.kall(person, 'select public.personal_endre_kalender($1, $2)', [
    Q,
    JSON.stringify([{ medarbeider: m[navn], dato, revisjon: (await celle(navn, dato))?.revisjon ?? null, status }]),
  ])
const ukedag = (d: string) => ((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7) + 1
const personer = (...navn: string[]) => navn.map((n) => m[n]!)

beforeAll(async () => {
  p = await byggPersonaldatabase()
  const q = await syntetiskFagmiljo(p, {
    nokkel: 'akts-q',
    navn: 'Fagmiljø Q',
    administrator: 'Ada',
    medlemmer: { Ada: 'Ada', Per: 'Per', Kari: 'Kari', Ola: 'Ola', Lis: 'Lis' },
    planleggere: ['Per'],
  })
  Q = q.id
  k = q.konto
  await slaPa('personal-aktiviteter', Q)
  await slaPa('personal-gjentakelser', Q)
  iDag = (await p.db.query<{ d: string }>('select personal.i_dag($1)::text as d', [Q])).rows[0]!.d
  for (const [navn, konto] of Object.entries(k)) {
    m[navn] = (await p.db.query<{ id: string }>('select id from personal.medarbeidere where fagmiljo_id = $1 and bruker_id = $2', [Q, konto])).rows[0]!.id
  }
}, 180_000)

afterAll(async () => {
  await p.db.close()
})

describe('målgruppens tillegg', () => {
  it('har de samme kontrollene og meldingene i databasen som i domenet', async () => {
    const kanGi = (s: string) => s === STATUS_IDS.away || s === STATUS_IDS.homeOffice || s === STATUS_IDS.vacation || s === STATUS_IDS.wishOff
    const tilfeller = [
      { type: 'alle', status: STATUS_IDS.away },
      { type: 'alle', synlig: true },
      { type: 'personer', personer: personer('Kari'), synlig: true, status: STATUS_IDS.away },
      { type: 'personer', personer: personer('Kari'), synlig: false },
      { type: 'personer', personer: personer('Kari'), status: STATUS_IDS.duty1 },
      { type: 'personer', personer: personer('Kari'), status: 'Borte' },
      { type: 'personer', personer: personer('Kari'), status: 1 },
      { type: 'personer', personer: personer('Kari'), annet: 1 },
    ]
    for (const mg of tilfeller) {
      const a = aktivitet({ malgruppe: mg as never })
      const iDb = (await p.db.query<{ f: string[] }>('select personal.aktivitetsfeil($1, $2) as f', [Q, JSON.stringify(a)])).rows[0]!.f
      expect(iDb, JSON.stringify(mg)).toEqual(aktivitetsfeil(a, STANDARDKATEGORIER, null, kanGi))
    }
    expect(malgruppeformfeil({ type: 'alle', synlig: true })).toBe('Målgruppen har feil form.')
  })

  it('avviser en vakt som status fra en aktivitet', async () => {
    const f = await p.feil(k.Kari, 'select public.personal_opprett_aktivitet($1, $2)', [
      Q,
      JSON.stringify(aktivitet({ malgruppe: { type: 'personer', personer: personer('Kari'), status: STATUS_IDS.duty1 } })),
    ])
    expect(f?.code).toBe('22023')
    expect(f?.message).toContain('bare gi en status uten bemanning')
  })
})

describe('hvem som kan gi status (docs/personal.md §8.4)', () => {
  it('lar en kollega gi bare seg selv en status, og en vaktplanansvarlig og den lokale administratoren gi den til andre', async () => {
    const d = dag(20)
    const gir = (malgruppe: Record<string, unknown>) => JSON.stringify(aktivitet({ tittel: 'Kurs', start: d, malgruppe: { ...malgruppe, status: STATUS_IDS.away } as never }))
    for (const mg of [{ type: 'personer', personer: personer('Ola') }, { type: 'personer', personer: personer('Kari', 'Ola') }, { type: 'alle' }]) {
      const f = await p.feil(k.Kari, 'select public.personal_opprett_aktivitet($1, $2)', [Q, gir(mg)])
      expect(f?.code, JSON.stringify(mg)).toBe('42501')
      expect(f?.message).toBe(STATUS_BARE_EGEN)
    }
    // Uten status kan kollegaen fortsatt lage aktiviteten for andre.
    const uten = await opprett(k.Kari, aktivitet({ tittel: 'Uten status', start: d, malgruppe: { type: 'personer', personer: personer('Ola') } }))
    const f = await p.feil(k.Kari, 'select public.personal_endre_aktivitet($1, $2, $3, $4, null, $5)', [Q, uten.id, uten.revisjon, 'hele', gir({ type: 'personer', personer: personer('Ola') })])
    expect(f?.code).toBe('42501')
    expect(await celle('Ola', d)).toBeUndefined()

    await opprett(k.Kari, aktivitet({ tittel: 'Eget', start: d, malgruppe: { type: 'personer', personer: personer('Kari'), status: STATUS_IDS.away } }))
    expect((await celle('Kari', d))?.status).toBe(STATUS_IDS.away)
    // #955: statusen står som lagt inn av aktiviteten, og Kari ser det for sin egen status.
    const opphav = await p.kall<{ lagt_inn?: { slag: string } }>(k.Kari, 'select public.personal_statusopphav($1, $2, $3)', [Q, m.Kari, d])
    expect(opphav.lagt_inn?.slag).toBe('aktivitet')
    await opprett(k.Per, aktivitet({ tittel: 'Kurs', start: d, malgruppe: { type: 'personer', personer: personer('Ola'), status: STATUS_IDS.away } }))
    expect((await celle('Ola', d))?.status).toBe(STATUS_IDS.away)
    await opprett(k.Ada, aktivitet({ tittel: 'Kurs', start: d, malgruppe: { type: 'personer', personer: personer('Lis'), status: STATUS_IDS.away } }))
    expect((await celle('Lis', d))?.status).toBe(STATUS_IDS.away)
  })
})

describe('synlig for alle', () => {
  it('viser en aktivitet for utvalgte til alle når den er synlig, og sier hvem den gjelder', async () => {
    await opprett(k.Kari, aktivitet({ tittel: 'Lukket', start: dag(2), malgruppe: { type: 'personer', personer: personer('Kari') } }))
    await opprett(k.Kari, aktivitet({ tittel: 'Åpen', start: dag(2), malgruppe: { type: 'personer', personer: personer('Kari'), synlig: true } }))
    const lis = (await mine(k.Lis)).filter((f) => f.dato === dag(2))
    expect(lis.map((f) => [f.tittel, f.gjelder_meg])).toEqual([['Åpen', false]])
    const kari = (await mine(k.Kari)).filter((f) => f.dato === dag(2))
    expect(kari.map((f) => [f.tittel, f.gjelder_meg, f.synlig ?? false]).sort()).toEqual([
      ['Lukket', true, false],
      ['Åpen', true, true],
    ])
  })
})

describe('status fra en aktivitet', () => {
  it('gir alle den gjelder statusen, med klokkeslettet, og bare dem', async () => {
    const d = dag(3)
    await opprett(k.Per, aktivitet({ tittel: 'Kurs', start: d, fra: 600, til: 720, malgruppe: { type: 'personer', personer: personer('Kari', 'Ola'), status: STATUS_IDS.away } }))
    const kari = await celle('Kari', d)
    expect(kari).toMatchObject({ status: STATUS_IDS.away, tid: { start: 600, end: 720 }, merknad: 'Kurs' })
    expect(kari.aktivitet).toMatch(new RegExp(`:${d}$`))
    expect((await celle('Ola', d))?.status).toBe(STATUS_IDS.away)
    expect(await celle('Lis', d)).toBeUndefined()
    const f = (await mine(k.Kari)).find((x) => x.tittel === 'Kurs')!
    expect(f).toMatchObject({ status: STATUS_IDS.away, gjelder_meg: true })
    expect(f.id).toBe(kari.aktivitet)
  })

  it('lar medarbeideren overstyre statusen og gir den tilbake når overstyringen fjernes', async () => {
    const d = dag(3)
    await sett(k.Kari, 'Kari', d, STATUS_IDS.homeOffice)
    const egen = await celle('Kari', d)
    expect(egen.status).toBe(STATUS_IDS.homeOffice)
    expect(egen.aktivitet).toBeUndefined()
    expect(egen.merknad).toBeUndefined()
    await sett(k.Kari, 'Kari', d, null)
    const tilbake = await celle('Kari', d)
    expect(tilbake.status).toBe(STATUS_IDS.away)
    expect(tilbake.aktivitet).toBeDefined()
    expect(tilbake.merknad).toBe('Kurs')
  })

  it('har aktivitetens navn som merknad, også når tittelen endres for hele serien eller én forekomst (#891)', async () => {
    const d = dag(12)
    const regel = { frekvens: 'dag', intervall: 1, slutt: { type: 'antall', antall: 2 } }
    const mg = { type: 'personer', personer: personer('Lis', 'Ola'), status: STATUS_IDS.away } as never
    let s = await opprett(k.Ada, aktivitet({ tittel: 'Kurs i pipettering', start: d, regel: regel as never, malgruppe: mg }))
    expect((await celle('Lis', d))?.merknad).toBe('Kurs i pipettering')
    // En egen merknad på den avledede statusen gjør den til en vanlig registrering, som en ny tittel ikke rører.
    const ola = await celle('Ola', d)
    await p.kall(k.Ada, 'select public.personal_endre_kalender($1, $2)', [
      Q,
      JSON.stringify([{ medarbeider: m.Ola, dato: d, revisjon: ola.revisjon, status: STATUS_IDS.away, merknad: 'Egen' }]),
    ])
    expect(await celle('Ola', d)).toMatchObject({ merknad: 'Egen' })
    s = (await endre(k.Ada, s, 'hele', null, aktivitet({ tittel: 'Labkurs', start: d, regel: regel as never, malgruppe: mg })))[0]!
    expect((await celle('Lis', d))?.merknad).toBe('Labkurs')
    expect((await celle('Lis', dag(13)))?.merknad).toBe('Labkurs')
    const egen = await celle('Ola', d)
    expect(egen.merknad).toBe('Egen')
    expect(egen.aktivitet).toBeUndefined()
    await endre(k.Ada, s, 'bare_denne', dag(13), aktivitet({ tittel: 'Labkurs del 2', start: dag(13), malgruppe: mg }))
    expect((await celle('Lis', d))?.merknad).toBe('Labkurs')
    expect((await celle('Lis', dag(13)))?.merknad).toBe('Labkurs del 2')
    // En tittel som ikke er en gyldig merknad (helseord), gir statusen uten merknad.
    await opprett(k.Ada, aktivitet({ tittel: 'Legetime', start: dag(15), malgruppe: { type: 'personer', personer: personer('Per'), status: STATUS_IDS.away } as never }))
    expect(await celle('Per', dag(15))).toMatchObject({ status: STATUS_IDS.away })
    expect((await celle('Per', dag(15)))?.merknad).toBeUndefined()
  })

  it('gir statusen tilbake også når den avledede statusen fjernes direkte', async () => {
    const d = dag(3)
    await sett(k.Per, 'Ola', d, null)
    expect((await celle('Ola', d))?.status).toBe(STATUS_IDS.away)
  })

  it('følger aktiviteten når den flyttes, endres og slettes, og lar overstyringer stå', async () => {
    const fra = dag(5)
    const til = dag(6)
    let s = await opprett(k.Ada, aktivitet({ tittel: 'Seminar', start: fra, malgruppe: { type: 'personer', personer: personer('Lis', 'Ola'), status: STATUS_IDS.away } }))
    await sett(k.Ola, 'Ola', fra, STATUS_IDS.homeOffice)
    s = (await endre(k.Ada, s, 'hele', null, aktivitet({ tittel: 'Seminar', start: til, malgruppe: { type: 'personer', personer: personer('Lis', 'Ola'), status: STATUS_IDS.homeOffice } })))[0]!
    expect(await celle('Lis', fra)).toBeUndefined()
    expect((await celle('Ola', fra))?.status).toBe(STATUS_IDS.homeOffice)
    expect((await celle('Lis', til))?.status).toBe(STATUS_IDS.homeOffice)
    expect((await celle('Ola', til))?.aktivitet).toBeDefined()
    await slett(k.Ada, s, 'hele', null)
    expect(await celle('Lis', til)).toBeUndefined()
    expect(await celle('Ola', til)).toBeUndefined()
    expect((await celle('Ola', fra))?.status).toBe(STATUS_IDS.homeOffice)
  })

  it('gir statusen fra den første aktiviteten når flere gir status samme dag', async () => {
    const d = dag(8)
    await opprett(k.Ada, aktivitet({ tittel: 'Ettermiddag', start: d, fra: 780, til: 840, malgruppe: { type: 'personer', personer: personer('Lis'), status: STATUS_IDS.homeOffice } }))
    await opprett(k.Ada, aktivitet({ tittel: 'Morgen', start: d, fra: 480, til: 540, malgruppe: { type: 'personer', personer: personer('Lis'), status: STATUS_IDS.away } }))
    expect(await celle('Lis', d)).toMatchObject({ status: STATUS_IDS.away, tid: { start: 480, end: 540 } })
  })

  it('lar en gjentakende status overstyre statusen fra en aktivitet', async () => {
    const d = dag(10)
    await opprett(k.Ada, aktivitet({ tittel: 'Dagsmøte', start: d, malgruppe: { type: 'personer', personer: personer('Per'), status: STATUS_IDS.away } }))
    expect((await celle('Per', d))?.status).toBe(STATUS_IDS.away)
    const regel = { frekvens: 'uke', intervall: 1, ukedager: [ukedag(d)], fridager: true, slutt: { type: 'antall', antall: 2 } }
    await p.kall(k.Per, 'select public.personal_lagre_statusserie($1, $2, $3, null, null)', [
      Q,
      m.Per,
      JSON.stringify([{ fra: d, anker: d, status: STATUS_IDS.homeOffice, regel }]),
    ])
    const c = await celle('Per', d)
    expect(c.status).toBe(STATUS_IDS.homeOffice)
    expect(c.aktivitet).toBeUndefined()
  })
})

describe('velge bort en aktivitet', () => {
  it('fjerner statusen for den som velger den bort, viser aktiviteten fortsatt, og gir den tilbake', async () => {
    const start = dag(14)
    const regel = { frekvens: 'uke', intervall: 1, ukedager: [ukedag(start)], fridager: true, slutt: { type: 'antall', antall: 3 } }
    await opprett(k.Ada, aktivitet({ tittel: 'Ukemøte', start, regel: regel as never, malgruppe: { type: 'personer', personer: personer('Kari', 'Lis'), status: STATUS_IDS.away } }))
    const forste = (await mine(k.Kari, start, start)).find((f) => f.tittel === 'Ukemøte')!
    expect(await velgBort(k.Kari, forste, false, true)).toEqual({ bortvalgt: 'denne' })
    expect(await celle('Kari', start)).toBeUndefined()
    expect((await celle('Kari', addDays(start, 7)))?.status).toBe(STATUS_IDS.away)
    expect((await celle('Lis', start))?.status).toBe(STATUS_IDS.away)
    expect((await mine(k.Kari, start, start)).find((f) => f.tittel === 'Ukemøte')).toMatchObject({ bortvalgt: 'denne', gjelder_meg: true })

    expect(await velgBort(k.Kari, forste, true, true)).toEqual({ bortvalgt: 'alle' })
    expect(await celle('Kari', addDays(start, 7))).toBeUndefined()
    expect(await celle('Kari', addDays(start, 14))).toBeUndefined()

    expect(await velgBort(k.Kari, forste, true, false)).toEqual({})
    expect((await celle('Kari', start))?.status).toBe(STATUS_IDS.away)
    expect((await celle('Kari', addDays(start, 14)))?.status).toBe(STATUS_IDS.away)
  })

  it('lar bare dem aktiviteten gjelder velge den bort', async () => {
    const start = dag(14)
    const f = (await mine(k.Kari, start, start)).find((x) => x.tittel === 'Ukemøte')!
    expect(await p.feilkode(k.Ola, 'select public.personal_velg_bort_aktivitet($1, $2, $3, false, true)', [Q, f.id, f.dato])).toBe('P0002')
    expect(await p.feilkode(k.Kari, 'select public.personal_velg_bort_aktivitet($1, $2, $3, false, true)', [Q, 'ikke-en-id', f.dato])).toBe('22023')
  })

  it('lar en pågående aktivitet over flere dager velges bort for dagene som står igjen, men ikke en som er over', async () => {
    /** En aktivitet for Ola som startet `n` dager før i dag (ingen kommando oppretter i fortiden). */
    const forbi = async (tittel: string, n: number, dager: number) => {
      const s = await opprett(k.Ada, aktivitet({ tittel, start: dag(1), dager, malgruppe: { type: 'personer', personer: personer('Ola'), status: STATUS_IDS.away } }))
      await p.somServer((tx) => tx.query('update personal.aktivitetsserier set start = $2 where id = $1', [s.id, dag(-n)]))
      await p.somServer((tx) => tx.query('select personal.avstem_aktivitetsstatuser($1, $2::date[])', [Q, [dag(-n), iDag, dag(1), dag(dager)]]))
      return (await mine(k.Ola, dag(-n), dag(-n))).find((f) => f.tittel === tittel)!
    }
    // Ola har vært med en stund, så forekomster før i dag angår Ola (lagt inn som en eldre tilstand).
    await p.somServer(async (tx) => {
      await tx.query('set local session_replication_role = replica')
      await tx.query('update personal.medarbeiderperioder set fra = fra - 30 where medarbeider_id = $1', [m.Ola])
    })
    const pagaende = await forbi('Seminar', 1, 3)
    expect((await celle('Ola', iDag))?.status).toBe(STATUS_IDS.away)
    // En aktivitet som ikke gjentas, velges bort som helhet, også når appen sender «bare denne» (#1106).
    expect(await velgBort(k.Ola, pagaende, false, true)).toEqual({ bortvalgt: 'alle' })
    expect(await celle('Ola', iDag)).toBeUndefined()
    expect(await celle('Ola', dag(1))).toBeUndefined()

    const over = await forbi('Konferanse', 3, 2)
    expect(await p.feilkode(k.Ola, 'select public.personal_velg_bort_aktivitet($1, $2, $3, false, true)', [Q, over.id, over.dato])).toBe('22023')
  })
})

describe('aktivitetene slått av', () => {
  it('gir ingen status mens aktivitetene er av, og gir den tilbake når de slås på igjen', async () => {
    const d = dag(25)
    await opprett(k.Per, aktivitet({ tittel: 'Avslått', start: d, malgruppe: { type: 'personer', personer: personer('Ola'), status: STATUS_IDS.away } }))
    expect((await celle('Ola', d))?.status).toBe(STATUS_IDS.away)
    const bryter = (tilstand: string) =>
      p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal-aktiviteter', $1, $2, 'Syntetisk fagmiljø i testen')`, [Q, tilstand])
    const timesjobben = () => p.somServer((tx) => tx.query('select personal.avstem_alle_aktivitetsstatuser()'))

    await bryter('av')
    await timesjobben()
    expect(await celle('Ola', d)).toBeUndefined()
    // Uten noe å stemme av hopper timesjobben over fagmiljøet.
    expect((await p.db.query<{ h: boolean }>('select personal.har_aktivitetsstatuser($1) as h', [Q])).rows[0]!.h).toBe(false)

    await bryter('på')
    await timesjobben()
    expect((await celle('Ola', d))?.status).toBe(STATUS_IDS.away)
  })
})
