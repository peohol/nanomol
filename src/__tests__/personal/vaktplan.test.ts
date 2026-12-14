/**
 * Vaktplankladden, publiseringen og tilbaketrekkingen på serveren (P4a, #633,
 * docs/personal-database.md, «Kladden»; docs/personal.md §8.7 og §8.8, B19):
 * publisert omfang, kladden bare for planleggerne, revisjonene og
 * konfliktene (også at et vaktfritak aldri gir konflikt, K-TIL-7),
 * publiseringen med bekreftelse av udekkede plasser, tilbaketrekkingen de
 * første 24 timene, låsen og dørklokken for kladden.
 *
 * I Sandkasse (S, funksjonen på) er arkitektB lokal administrator og adminB
 * vaktplanansvarlig. vanligB er kollega og er, med «Vis som», den syntetiske
 * medarbeideren Alma Berg; systemarkitekt er kollega uten medarbeider. I de
 * syntetiske fagmiljøene Q og P (ikke testmiljø, syntetisk godkjenning) er
 * medlemmene medarbeiderne; P har en oppgave med to plasser per dag. Bare
 * syntetiske kontoer og medarbeidere.
 */
import { STATUS_IDS as S_ID } from '@delt/personal/catalog'
import { addDays, holidaysForYear, weekdayIndex } from '@delt/personal/dates'
import { antallUdekket, medRevisjon, publiseringsplan, TILBAKETREKKING_ENDRET } from '@delt/personal/kladd'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { lesKladdsvar } from '../../personal/kalender/kladdmodell'
import { som } from '../hjelp/testdatabase'
import { avsluttMedlemskap, opprettMedlem, type Person } from '../hjelp/persongalleri'
import {
  byggPersonaldatabase,
  grunnlag,
  kalender,
  migrasjon,
  PILOT,
  settPublisertTil,
  syntetiskFagmiljo,
  tilstand,
  type Oppforing,
  type Personaldatabase,
} from './database'

let p: Personaldatabase
let iDag: string
/** Ti hverdager uten helligdag på rad, fra en uke frem. */
const dag: string[] = []
const ider = new Map<string, string>()
const id = (navn: string) => ider.get(navn)!

const V1 = S_ID.duty1
const V2 = S_ID.duty2

const ENDRE = 'select public.personal_endre_kalender($1, $2)'
const KLADD = 'select public.personal_kladd($1)'
const ENDRE_KLADD = 'select public.personal_endre_kladd($1, $2)'
const AVBRYT = 'select public.personal_avbryt_kladd($1, $2)'
const PUBLISER = 'select public.personal_publiser_kladd($1, $2, $3)'
const TREKK = 'select public.personal_trekk_tilbake($1, $2)'
const MED_KLADD = 'select public.personal_endre_kalender_med_kladd($1, $2, $3, $4)'

interface Kladdcellejson {
  medarbeider: string
  dato: string
  revisjon: number
  konflikt: boolean
  erstatter: Oppforing | null
  ny: Record<string, unknown> | null
}
interface Kladdjson {
  publisertTil: string | null
  kladd: { id: string; fra: string; til: string; tillatPublisert: boolean; revisjon: number; celler: Kladdcellejson[] } | null
  sistePublisering: { id: number; kl: string; frist: string; fra: string; til: string } | null
}

const kladd = (person: Person = 'adminB') => p.kall<Kladdjson>(person, KLADD, [p.S])
const endreKladd = (person: Person, endringer: unknown[]) => p.kall<Kladdjson>(person, ENDRE_KLADD, [p.S, JSON.stringify(endringer)])
/** `kode melding` for feilen, eller `lagret`. */
async function svar(person: Person, sql: string, parametre: unknown[]): Promise<string> {
  const f = await p.feil(person, sql, parametre)
  return f ? `${f.code} ${f.message}` : 'lagret'
}

/** Den operative cellen slik den lokale administratoren ser den, eller undefined. */
async function celle(navn: string, dato: string): Promise<Oppforing | undefined> {
  return (await kalender(p, 'arkitektB', dato, dato)).oppforinger.find((o) => o.medarbeider === id(navn))
}
/** En endring i den operative planen fra revisjonen cellen har nå. */
const op = async (navn: string, dato: string, status: string | null, ekstra: Record<string, unknown> = {}) => ({
  medarbeider: id(navn),
  dato,
  revisjon: (await celle(navn, dato))?.revisjon ?? null,
  status,
  ...ekstra,
})
const endreOp = async (person: Person, ...endringer: Record<string, unknown>[]) => svar(person, ENDRE, [p.S, JSON.stringify(endringer)])

/** En endring i kladden fra revisjonene kladdcellen og den operative cellen har nå. */
async function kl(navn: string, dato: string, status: string | null, ekstra: Record<string, unknown> = {}) {
  const c = (await kladd()).kladd?.celler.find((x) => x.medarbeider === id(navn) && x.dato === dato)
  return { medarbeider: id(navn), dato, revisjon: c?.revisjon ?? null, erstatter_revisjon: (await celle(navn, dato))?.revisjon ?? null, status, ...ekstra }
}
const kladdSvar = async (person: Person, ...endringer: unknown[]) => svar(person, ENDRE_KLADD, [p.S, JSON.stringify(endringer)])
/** Tar kladdcellen ut av kladden fra revisjonen den har nå. */
async function fjern(navn: string, dato: string) {
  const { medarbeider, revisjon } = await kl(navn, dato, null)
  return { medarbeider, dato, revisjon, fjern: true }
}
/** Gir kladden tillatelse til å endre publisert plan fra `fra` (det automatiske forslaget gir den, P4c). */
const tillatPublisert = (fra: string, fagmiljo = p.S) =>
  p.somServer((tx) => tx.query('update personal.kladder set tillat_publisert = true, fra = least(fra, $2) where fagmiljo_id = $1', [fagmiljo, fra]))

/** Udekkede plasser etter domenet for publiseringen av kladden slik den står (`publiseringsplan`). */
async function udekketIDomenet(): Promise<number> {
  const svar = lesKladdsvar(await kladd('arkitektB'))
  const g = await grunnlag(p, 'arkitektB')
  const fra = g.publisertTil && g.publisertTil < svar.kladd!.fra ? g.publisertTil : svar.kladd!.fra
  const til = g.publisertTil && g.publisertTil > svar.kladd!.til ? g.publisertTil : svar.kladd!.til
  const oppforinger = (await kalender(p, 'arkitektB', fra, til)).oppforinger
  const revisjoner = new Map(oppforinger.map((o) => [o.id, o.revisjon]))
  return antallUdekket(publiseringsplan(tilstand(g, oppforinger), svar.kladd!, iDag, medRevisjon((e) => revisjoner.get(e.id))))
}

/** Publiserer kladden slik den står, med de udekkede plassene domenet regner. */
async function publiserKladden(): Promise<Kladdjson> {
  const k = await kladd()
  return p.kall<Kladdjson>('adminB', PUBLISER, [p.S, k.kladd!.revisjon, await udekketIDomenet()])
}

/** Radene uten rekkefølge, for å sammenligne mengder. */
const sortert = (rader: unknown[][]) => rader.map((r) => JSON.stringify(r)).sort()

/** Den første hverdagen uten helligdag minst `n` dager frem (eller tilbake). */
function arbeidsdag(n: number, retning = 1): string {
  let d = addDays(iDag, n)
  while (weekdayIndex(d) >= 5 || holidaysForYear(Number(d.slice(0, 4))).has(d)) d = addDays(d, retning)
  return d
}

beforeAll(async () => {
  p = await byggPersonaldatabase()
  await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal', $1, 'på', 'Testmiljø i testen')`, [p.S])
  await p.kall('arkitektB', 'select public.personal_sett_vaktplanansvarlig($1, $2, true)', [p.S, p.id('adminB')])
  const g = await grunnlag(p, 'arkitektB')
  iDag = g.i_dag
  for (const m of g.medarbeidere) ider.set(m.navn, m.id)
  await p.kall('vanligB', 'select public.personal_vis_som($1, null, $2)', [p.S, id('Alma Berg')])
  for (let d = arbeidsdag(7); dag.length < 10; d = arbeidsdag(Math.round((Date.parse(d) - Date.parse(iDag)) / 864e5) + 1)) dag.push(d)
}, 120_000)

afterAll(async () => {
  await p.db.close()
})

// Hver test begynner med en tom kalender uten kladd og uten publisert omfang.
beforeEach(async () => {
  await p.somServer(async (tx) => {
    await tx.query('delete from personal.kladder where fagmiljo_id = $1', [p.S])
    await tx.query('delete from personal.publiseringsceller c using personal.publiseringer x where x.id = c.publisering_id and x.fagmiljo_id = $1', [p.S])
    await tx.query('delete from personal.publiseringer where fagmiljo_id = $1', [p.S])
    await tx.query('delete from personal.oppforinger where fagmiljo_id = $1', [p.S])
    await tx.query('delete from personal.vaktplaner where fagmiljo_id = $1', [p.S])
  })
})

describe('publisert omfang (§8.8, A-DAG-01)', () => {
  it('en fordelt vakt fra i dag står i den operative planen bare til og med publisert dato; andre statuser og passerte dager er som før', async () => {
    expect((await grunnlag(p, 'vanligB')).publisertTil).toBeNull()
    expect(await endreOp('adminB', await op('Maja Holte', dag[0]!, V1))).toMatch(/^22023 Vakter etter publisert plan hører til kladden/)
    expect(await endreOp('adminB', await op('Maja Holte', dag[0]!, S_ID.vacation))).toBe('lagret')
    const igaar = arbeidsdag(-1, -1)
    expect(await endreOp('adminB', await op('Sanna Myhre', igaar, V1))).toBe('lagret')

    await settPublisertTil(p, dag[0]!)
    expect((await grunnlag(p, 'vanligB')).publisertTil).toBe(dag[0])
    expect(await endreOp('adminB', await op('Sanna Myhre', dag[0]!, V1))).toBe('lagret')
    expect(await endreOp('adminB', await op('Sanna Myhre', dag[1]!, V1))).toMatch(/^22023 Vakter etter publisert plan/)
    // En ny merknad på en vakt som står, er som før.
    expect(await endreOp('adminB', await op('Sanna Myhre', dag[0]!, V1, { merknad: 'Ny merknad' }))).toBe('lagret')
  })

  it('migrasjonen setter publisert omfang til den siste dagen med en fordelt vakt, så ingenting endrer synlighet', async () => {
    await settPublisertTil(p, dag[9]!)
    expect(await endreOp('adminB', await op('Maja Holte', dag[0]!, V1), await op('Sanna Myhre', dag[3]!, V2), await op('Noor Aasen', dag[5]!, S_ID.vacation))).toBe('lagret')
    await p.somServer((tx) => tx.query('delete from personal.vaktplaner where fagmiljo_id = $1', [p.S]))
    const sql = migrasjon('personal_vaktplan')
    await p.somServer((tx) => tx.exec(sql.slice(sql.indexOf('-- --- 7.'), sql.indexOf('-- --- Rettighetene'))))
    expect((await grunnlag(p, 'vanligB')).publisertTil).toBe(dag[3])
  })
})

describe('kladden (A-PUB-01, A-PUB-05, A-PUB-06, A-PUB-08, K-KLA-1)', () => {
  it('bare de som redigerer kalenderen, når kladden og kommandoene for den', async () => {
    for (const person of ['vanligB', 'systemarkitekt'] as const) {
      expect(await p.feilkode(person, KLADD, [p.S])).toBe('42501')
      expect(await p.feilkode(person, ENDRE_KLADD, [p.S, '[]'])).toBe('42501')
      expect(await p.feilkode(person, AVBRYT, [p.S, 1])).toBe('42501')
      expect(await p.feilkode(person, PUBLISER, [p.S, 1, 0])).toBe('42501')
      expect(await p.feilkode(person, TREKK, [p.S, 1])).toBe('42501')
    }
    expect(await kladd()).toEqual({ publisertTil: null, kladd: null, sistePublisering: null, uttrykkelige: [] })
  })

  it('en vakt i kladden endrer ikke den operative planen og er usynlig for kollegene', async () => {
    const k = await endreKladd('adminB', [await kl('Maja Holte', dag[1]!, V1, { merknad: 'Avtalt' })])
    expect(k.kladd).toMatchObject({ fra: dag[1], til: dag[1], tillatPublisert: false })
    expect(k.kladd!.celler).toEqual([
      {
        medarbeider: id('Maja Holte'),
        dato: dag[1],
        revisjon: expect.any(Number),
        konflikt: false,
        erstatter: null,
        ny: expect.objectContaining({ status: V1, merknad: 'Avtalt', medarbeider: id('Maja Holte'), dato: dag[1] }),
      },
    ])
    for (const person of ['vanligB', 'arkitektB', 'adminB'] as const) expect((await kalender(p, person, dag[0]!, dag[9]!)).oppforinger).toEqual([])
    // Domenet leser den slik.
    expect(lesKladdsvar(k).kladd!.celler[0]).toMatchObject({ personId: id('Maja Holte'), date: dag[1], erstatter: null, erstatterRevisjon: null, konflikt: false })
  })

  it('avviser en foreldet kladdcelle og en operativ celle som er endret siden, med PT409', async () => {
    const forst = await kl('Maja Holte', dag[1]!, V1)
    await endreKladd('adminB', [forst])
    expect(await kladdSvar('adminB', { ...forst, status: V2 })).toMatch(/^PT409 Kladden er endret av en annen/)
    const sanna = await kl('Sanna Myhre', dag[2]!, V1)
    expect(await endreOp('adminB', await op('Sanna Myhre', dag[2]!, S_ID.vacation))).toBe('lagret')
    expect(await kladdSvar('adminB', sanna)).toMatch(/^PT409 Kalenderen er endret av en annen/)
    // Fra revisjonen cellen har nå, går det.
    expect(await kladdSvar('adminB', await kl('Sanna Myhre', dag[2]!, V1))).toBe('lagret')
  })

  it('endrer aldri en tidligere dag, og en publisert dag bare når cellen alt er i kladden', async () => {
    expect(await kladdSvar('adminB', await kl('Maja Holte', arbeidsdag(-1, -1), V1))).toMatch(/^22023 Kladden endrer ikke tidligere dager/)
    await settPublisertTil(p, dag[3]!)
    expect(await kladdSvar('adminB', await kl('Maja Holte', dag[3]!, V2))).toMatch(/^22023 Maja Holte .* er i publisert plan, som kladden ikke har lov til å endre/)
    expect(await kladdSvar('adminB', await kl('Maja Holte', dag[4]!, V2))).toBe('lagret')
  })

  it('vurderer reglene for planen slik den vises med kladden, med hele endringen', async () => {
    await endreKladd('adminB', [await kl('Maja Holte', dag[4]!, V1)])
    expect(await kladdSvar('adminB', await kl('Sanna Myhre', dag[4]!, V1))).toMatch(/^22023 Vakt 1 er alt tildelt samme dag/)
    // Et bytte i én endring går.
    expect(await kladdSvar('adminB', await kl('Maja Holte', dag[4]!, V2), await kl('Sanna Myhre', dag[4]!, V1))).toBe('lagret')
    expect(await kladdSvar('adminB', await kl('Ida Strand', dag[5]!, V1))).toMatch(/^22023 Ida Strand er ikke kvalifisert for vakt 1/)
  })

  it('vurderer reglene også når en kladdcelle tas ut og den operative vakten kommer tilbake (K-DAT-2, K-KLA-3/6)', async () => {
    // Publisert Vakt 1 hos Maja, og en kladd med tillatelse som flytter den til Sanna.
    await endreKladd('adminB', [await kl('Maja Holte', dag[1]!, V1)])
    await publiserKladden()
    await endreKladd('adminB', [await kl('Ida Strand', dag[6]!, S_ID.homeOffice)])
    await tillatPublisert(dag[1]!)
    await endreKladd('adminB', [await kl('Maja Holte', dag[1]!, null), await kl('Sanna Myhre', dag[1]!, V1)])
    const forKallet = await kladd()
    // Bare Majas celle ut: to med Vakt 1 samme dag. Hele endringen avvises, uten ny revisjon.
    expect(await kladdSvar('adminB', await fjern('Maja Holte', dag[1]!))).toMatch(/^22023 Vakt 1 er alt tildelt samme dag/)
    expect(await kladd()).toEqual(forKallet)
    expect((await celle('Maja Holte', dag[1]!))!.status).toBe(V1)
    // Å angre hele flyttingen i én endring går, og den operative planen står.
    const k = await endreKladd('adminB', [await fjern('Maja Holte', dag[1]!), await fjern('Sanna Myhre', dag[1]!)])
    expect(k.kladd!.celler.map((c) => [c.medarbeider, c.dato])).toEqual([[id('Ida Strand'), dag[6]]])
    expect((await kalender(p, 'arkitektB', dag[1]!, dag[1]!)).oppforinger.map((o) => [o.medarbeider, o.status])).toEqual([[id('Maja Holte'), V1]])
    // Et gyldig samlet bytte: Majas celle ut og Sannas ut av Vakt 1 i samme endring.
    await endreKladd('adminB', [await kl('Maja Holte', dag[1]!, null), await kl('Sanna Myhre', dag[1]!, V1)])
    expect(await kladdSvar('adminB', await fjern('Maja Holte', dag[1]!), await kl('Sanna Myhre', dag[1]!, V2))).toBe('lagret')
  })

  it('en kladdcelle i konflikt kan alltid tas ut, også når kladden har en vakt samme dag', async () => {
    await endreKladd('adminB', [await kl('Alma Berg', dag[3]!, V1)])
    expect(await endreOp('vanligB', await op('Alma Berg', dag[3]!, S_ID.vacation))).toBe('lagret')
    expect(await kladdSvar('adminB', await kl('Maja Holte', dag[3]!, V1))).toBe('lagret')
    const k = await endreKladd('adminB', [await fjern('Alma Berg', dag[3]!)])
    expect(k.kladd!.celler.map((c) => [c.medarbeider, c.ny?.status, c.konflikt])).toEqual([[id('Maja Holte'), V1, false]])
  })

  it('en celle som blir lik den operative, går ut av kladden, og kladden forsvinner med den siste cellen', async () => {
    await endreKladd('adminB', [await kl('Maja Holte', dag[6]!, V1)])
    const fjern = await kl('Maja Holte', dag[6]!, null)
    expect((await endreKladd('adminB', [{ medarbeider: fjern.medarbeider, dato: fjern.dato, revisjon: fjern.revisjon, fjern: true }])).kladd).toBeNull()

    expect(await endreOp('adminB', await op('Maja Holte', dag[6]!, S_ID.vacation))).toBe('lagret')
    expect((await endreKladd('adminB', [await kl('Maja Holte', dag[6]!, S_ID.vacation)])).kladd).toBeNull()
    expect((await endreKladd('adminB', [await kl('Maja Holte', dag[6]!, null)])).kladd!.celler.map((c) => [c.ny, c.erstatter?.status])).toEqual([[null, S_ID.vacation]])
  })

  it('en vaktplanansvarligs endring tar cellen ut av kladden; en kollegas egen status gjør den til en konflikt som blokkerer publisering (K-KLA-2)', async () => {
    await endreKladd('adminB', [await kl('Alma Berg', dag[2]!, V1), await kl('Maja Holte', dag[2]!, V2)])
    expect(await endreOp('vanligB', await op('Alma Berg', dag[2]!, S_ID.vacation))).toBe('lagret')
    expect(sortert((await kladd()).kladd!.celler.map((c) => [c.medarbeider, c.konflikt]))).toEqual(
      sortert([
        [id('Alma Berg'), true],
        [id('Maja Holte'), false],
      ]),
    )
    expect(await endreOp('adminB', await op('Maja Holte', dag[2]!, S_ID.vacation))).toBe('lagret')
    const k = await kladd()
    expect(k.kladd!.celler.map((c) => c.medarbeider)).toEqual([id('Alma Berg')])
    expect(await svar('adminB', PUBLISER, [p.S, k.kladd!.revisjon, 0])).toMatch(/^22023 1 vakt i kladden er i konflikt med endringer i kalenderen/)
    // Domenet ser det samme med revisjonene.
    const g = await grunnlag(p, 'arkitektB')
    const oppforinger = (await kalender(p, 'arkitektB', dag[2]!, dag[2]!)).oppforinger
    const revisjoner = new Map(oppforinger.map((o) => [o.id, o.revisjon]))
    expect(publiseringsplan(tilstand(g, oppforinger), lesKladdsvar(k).kladd!, iDag, medRevisjon((e) => revisjoner.get(e.id))).konflikter).toHaveLength(1)
  })

  it('et vaktfritak gir aldri konflikt, og kladden er den samme med og uten fritak (K-TIL-7)', async () => {
    expect(await endreOp('adminB', await op('Alma Berg', dag[3]!, S_ID.away))).toBe('lagret')
    await endreKladd('adminB', [await kl('Alma Berg', dag[3]!, V1)])
    const for_ = await kladd()
    const borte = (await celle('Alma Berg', dag[3]!))!
    await p.kall('arkitektB', 'select public.personal_sett_fritak($1, $2, $3, true, $4, $5)', [p.S, id('Alma Berg'), dag[3], borte.revisjon, borte.fritak_revisjon])
    expect((await celle('Alma Berg', dag[3]!))!.fritak).toBe(true)
    for (const person of ['adminB', 'arkitektB'] as const) expect(await kladd(person)).toEqual(for_)
    expect(for_.kladd!.celler[0]!.konflikt).toBe(false)
    expect(Object.keys(for_.kladd!.celler[0]!.erstatter!)).not.toContain('fritak')
  })

  it('et fritak alene gjennom kalenderen tar ikke cellen ut av kladden; en endring i det andre ser, gjør det (K-TIL-7, K-KLA-2)', async () => {
    expect(await endreOp('adminB', await op('Alma Berg', dag[3]!, S_ID.away))).toBe('lagret')
    await endreKladd('adminB', [await kl('Alma Berg', dag[3]!, V1)])
    const fritak = async (ekstra: Record<string, unknown> = {}) => {
      const c = (await celle('Alma Berg', dag[3]!))!
      return endreOp('arkitektB', { medarbeider: id('Alma Berg'), dato: dag[3], revisjon: c.revisjon, status: S_ID.away, fritak: true, fritak_revisjon: c.fritak_revisjon, ...ekstra })
    }
    expect(await fritak()).toBe('lagret')
    expect((await celle('Alma Berg', dag[3]!))!.fritak).toBe(true)
    expect((await kladd()).kladd!.celler.map((c) => [c.medarbeider, c.konflikt])).toEqual([[id('Alma Berg'), false]])
    // Låsen og merknaden ser alle: kladdcellen går ut av kladden.
    expect(await fritak({ laast: true })).toBe('lagret')
    expect((await kladd()).kladd).toBeNull()
    await endreKladd('adminB', [await kl('Alma Berg', dag[3]!, V1)])
    expect(await fritak({ laast: true })).toBe('lagret')
    expect((await kladd()).kladd!.celler).toHaveLength(1)
    expect(await fritak({ laast: true, merknad: 'Kurs' })).toBe('lagret')
    expect((await kladd()).kladd).toBeNull()
  })

  it('Avbryt forkaster kladden slik den ble hentet, og den operative planen står (A-PUB-10)', async () => {
    expect(await endreOp('adminB', await op('Maja Holte', dag[1]!, S_ID.vacation))).toBe('lagret')
    const k = await endreKladd('adminB', [await kl('Sanna Myhre', dag[1]!, V1)])
    await endreKladd('adminB', [await kl('Noor Aasen', dag[1]!, V2)])
    expect(await svar('adminB', AVBRYT, [p.S, k.kladd!.revisjon])).toMatch(/^PT409 Kladden er endret/)
    expect((await p.kall<Kladdjson>('adminB', AVBRYT, [p.S, (await kladd()).kladd!.revisjon])).kladd).toBeNull()
    expect((await kalender(p, 'arkitektB', dag[1]!, dag[1]!)).oppforinger.map((o) => o.status)).toEqual([S_ID.vacation])
  })
})

describe('publiseringen (A-PUB-02, A-PUB-03, K-KLA-7)', () => {
  /** Vakt 1 og Vakt 2 første dag, bare Vakt 1 andre dag (én udekket plass). */
  const tilKladden = async () => endreKladd('adminB', [await kl('Maja Holte', dag[0]!, V1), await kl('Sanna Myhre', dag[0]!, V2), await kl('Noor Aasen', dag[1]!, V1)])

  it('avviser en kladd som er endret siden den ble hentet', async () => {
    const k = await tilKladden()
    await endreKladd('adminB', [await kl('Emil Østby', dag[1]!, V2)])
    expect(await svar('adminB', PUBLISER, [p.S, k.kladd!.revisjon, 0])).toMatch(/^PT409 Kladden er endret/)
  })

  it('krever bekreftelse av de udekkede plassene, med det samme antallet som domenet', async () => {
    const k = await tilKladden()
    const n = await udekketIDomenet()
    expect(n).toBe(1)
    const f = await p.feil('adminB', PUBLISER, [p.S, k.kladd!.revisjon, 0])
    expect([f?.code, f?.message, JSON.parse(f!.detail!)]).toEqual(['PT428', '1 plass er udekket. Bekreft at forslaget publiseres med dem.', { udekket: 1 }])
    // Ingenting er endret.
    expect((await kladd()).kladd!.revisjon).toBe(k.kladd!.revisjon)
    expect((await grunnlag(p, 'vanligB')).publisertTil).toBeNull()
  })

  it('publiserer i én transaksjon: kollegene ser vaktene, publisert omfang utvides og kladden forsvinner', async () => {
    await tilKladden()
    const etter = await publiserKladden()
    expect(etter).toMatchObject({ publisertTil: dag[1], kladd: null, sistePublisering: { fra: dag[0], til: dag[1] } })
    expect(sortert((await kalender(p, 'vanligB', dag[0]!, dag[1]!)).oppforinger.map((o) => [o.medarbeider, o.dato, o.status]))).toEqual(
      sortert([
        [id('Maja Holte'), dag[0], V1],
        [id('Sanna Myhre'), dag[0], V2],
        [id('Noor Aasen'), dag[1], V1],
      ]),
    )
    expect((await grunnlag(p, 'vanligB')).publisertTil).toBe(dag[1])
  })
})

describe('tilbaketrekkingen (A-PUB-09, K-KLA-8)', () => {
  const publiser = async (...endringer: Promise<unknown>[]) => {
    await endreKladd('adminB', await Promise.all(endringer))
    return (await publiserKladden()).sistePublisering!.id
  }
  const trekk = (id: number, person: Person = 'adminB') => svar(person, TREKK, [p.S, id])

  it('gjenoppretter den forrige planen, setter publisert omfang tilbake og gjør publiseringen til kladd igjen', async () => {
    const pub = await publiser(kl('Maja Holte', dag[0]!, V1), kl('Sanna Myhre', dag[1]!, V1))
    expect(await trekk(pub, 'vanligB')).toMatch(/^42501/)
    const etter = await p.kall<Kladdjson>('adminB', TREKK, [p.S, pub])
    expect(etter.publisertTil).toBe(addDays(iDag, -1))
    expect(etter.sistePublisering).toBeNull()
    expect(etter.kladd!.celler.map((c) => [c.medarbeider, c.dato, c.ny?.status, c.erstatter, c.konflikt])).toEqual(
      [
        [id('Maja Holte'), dag[0], V1, null, false],
        [id('Sanna Myhre'), dag[1], V1, null, false],
      ],
    )
    expect((await kalender(p, 'vanligB', dag[0]!, dag[9]!)).oppforinger).toEqual([])
    expect(await trekk(pub)).toMatch(/^22023 Bare siste publisering kan trekkes tilbake/)
    // Kladden kan publiseres på nytt.
    expect((await publiserKladden()).publisertTil).toBe(dag[1])
  })

  it('gjenoppretter det som sto før, også fritaket', async () => {
    await settPublisertTil(p, dag[2]!)
    expect(await endreOp('adminB', await op('Alma Berg', dag[2]!, S_ID.away))).toBe('lagret')
    const borte = (await celle('Alma Berg', dag[2]!))!
    await p.kall('arkitektB', 'select public.personal_sett_fritak($1, $2, $3, true, $4, $5)', [p.S, id('Alma Berg'), dag[2], borte.revisjon, borte.fritak_revisjon])
    // En kladd med tillatelse til å endre publisert plan fra dag 2 (det automatiske forslaget gir den, P4c).
    await endreKladd('adminB', [await kl('Maja Holte', dag[3]!, V1)])
    await p.somServer((tx) => tx.query('update personal.kladder set tillat_publisert = true, fra = $2 where fagmiljo_id = $1', [p.S, dag[2]]))
    const k = await endreKladd('adminB', [await kl('Alma Berg', dag[2]!, V1)])
    expect(k.kladd!.celler.find((c) => c.dato === dag[2])!.erstatter).toMatchObject({ status: S_ID.away })
    expect(Object.keys(k.kladd!.celler.find((c) => c.dato === dag[2])!.erstatter!)).not.toContain('fritak')
    const pub = (await publiserKladden()).sistePublisering!.id
    expect(await celle('Alma Berg', dag[2]!)).toMatchObject({ status: V1, fritak: false })
    expect(await trekk(pub)).toBe('lagret')
    expect(await celle('Alma Berg', dag[2]!)).toMatchObject({ status: S_ID.away, fritak: true })
    expect((await grunnlag(p, 'vanligB')).publisertTil).toBe(dag[2])
  })

  it('bare den siste, og bare de første 24 timene', async () => {
    const forste = await publiser(kl('Maja Holte', dag[0]!, V1))
    const andre = await publiser(kl('Sanna Myhre', dag[1]!, V1))
    expect(await trekk(forste)).toMatch(/^22023 Bare siste publisering/)
    await p.somServer((tx) => tx.query(`update personal.publiseringer set kl = now() - interval '24 hours 1 second' where id = $1`, [andre]))
    expect((await kladd()).sistePublisering).toBeNull()
    expect(await trekk(andre)).toMatch(/^22023 Bare siste publisering kan trekkes tilbake, og bare de første 24 timene/)
    await p.somServer((tx) => tx.query(`update personal.publiseringer set kl = now() - interval '23 hours 59 minutes' where id = $1`, [andre]))
    expect(await trekk(andre)).toBe('lagret')
  })

  it('avvises i sin helhet når en celle er endret siden, også bare fritaket; årsaken lokaliserer ingenting for roller uten myndighet over fritak (K-TIL-4/7)', async () => {
    const kort = `22023 ${TILBAKETREKKING_ENDRET}`
    const pub = await publiser(kl('Maja Holte', dag[0]!, V1), kl('Alma Berg', dag[1]!, S_ID.away))
    expect(await endreOp('adminB', await op('Maja Holte', dag[0]!, V1, { merknad: 'Byttet' }))).toBe('lagret')
    expect(await trekk(pub)).toBe(kort)
    expect(await trekk(pub, 'arkitektB')).toMatch(/^22023 Publiseringen kan ikke trekkes tilbake fordi 1 vakt er endret etter publiseringen \(Vakt 1 /)

    // En ny publisering med to celler å prøve fritaket på.
    const pub2 = await publiser(kl('Alma Berg', dag[2]!, S_ID.away), kl('Maja Holte', dag[3]!, V1))
    const prov = async (person: Person) => {
      const r = await p.prov(person, TREKK, [p.S, pub2])
      return 'ok' in r ? 'lagret' : `${r.feil.code} ${r.feil.message}`
    }
    expect(await prov('adminB')).toBe('lagret')
    const borte = (await celle('Alma Berg', dag[2]!))!
    await p.kall('arkitektB', 'select public.personal_sett_fritak($1, $2, $3, true, $4, $5)', [p.S, id('Alma Berg'), dag[2], borte.revisjon, borte.fritak_revisjon])
    // Et rent fritak: den samme korte årsaken som en ordinær endring, og ingen detaljer i svaret.
    expect(await trekk(pub2)).toBe(kort)
    expect((await p.feil('adminB', TREKK, [p.S, pub2]))!.detail ?? null).toBeNull()
    expect(await trekk(pub2, 'arkitektB')).toMatch(/^22023 Publiseringen kan ikke trekkes tilbake fordi 1 vakt er endret etter publiseringen \(Borte /)
    // Fritaket og en ordinær endring i to celler: fortsatt den samme.
    expect(await endreOp('adminB', await op('Maja Holte', dag[3]!, V1, { merknad: 'Byttet' }))).toBe('lagret')
    expect(await trekk(pub2)).toBe(kort)
    expect(await trekk(pub2, 'arkitektB')).toMatch(/fordi 2 vakter er endret etter publiseringen/)
    expect(await celle('Alma Berg', dag[2]!)).toMatchObject({ status: S_ID.away, fritak: true })
  })

  it('lar dager som er passert siden publiseringen stå, også når de er endret siden (K-KLA-8)', async () => {
    const pub = await publiser(kl('Maja Holte', dag[0]!, V1), kl('Sanna Myhre', dag[1]!, V1))
    // Tiden går: Majas vakt ligger nå før i dag. Datoene flyttes uten utløserne, så alt annet er som publisert.
    const passert = arbeidsdag(-3, -1)
    await p.somServer(async (tx) => {
      await tx.query('set local session_replication_role = replica')
      await tx.query('update personal.oppforinger set dato = $3 where fagmiljo_id = $1 and dato = $2', [p.S, dag[0], passert])
      await tx.query('update personal.publiseringsceller set dato = $3 where publisering_id = $1 and dato = $2', [pub, dag[0], passert])
      // En senere rettelse av den passerte dagen (ny revisjon) hindrer ikke tilbaketrekkingen.
      await tx.query('update personal.oppforinger set revisjon = revisjon + 1, merknad = $3 where fagmiljo_id = $1 and dato = $2', [p.S, passert, 'Rettet'])
    })
    expect(await trekk(pub)).toBe('lagret')
    expect(await celle('Maja Holte', passert)).toMatchObject({ status: V1, merknad: 'Rettet' })
    expect(await celle('Sanna Myhre', dag[1]!)).toBeUndefined()
    const etter = await kladd()
    expect(etter.publisertTil).toBe(addDays(iDag, -1))
    expect(etter.kladd!.celler.map((c) => [c.medarbeider, c.dato])).toEqual([[id('Sanna Myhre'), dag[1]]])
  })

  it('avvises når en nyere vakt ville stått etter den nye publiseringsgrensen', async () => {
    const pub = await publiser(kl('Maja Holte', dag[0]!, V1))
    expect(await endreOp('adminB', await op('Sanna Myhre', dag[0]!, V2))).toBe('lagret')
    expect(await trekk(pub)).toMatch(/^22023 Publiseringen kan ikke trekkes tilbake: Vakt 2 .*, Sanna Myhre er lagt inn etter publiseringen/)
    expect((await celle('Maja Holte', dag[0]!))!.status).toBe(V1)
  })
})

describe('låsen (A-PUB-04)', () => {
  it('bare vaktplanansvarlige låser og låser opp; en ny merknad beholder låsen', async () => {
    expect(await endreOp('adminB', await op('Maja Holte', dag[5]!, S_ID.vacation, { laast: true }))).toBe('lagret')
    expect((await celle('Maja Holte', dag[5]!))!.laast).toBe(true)
    expect(await endreOp('adminB', await op('Maja Holte', dag[5]!, S_ID.vacation, { merknad: 'Avtalt' }))).toBe('lagret')
    expect(await celle('Maja Holte', dag[5]!)).toMatchObject({ laast: true, merknad: 'Avtalt' })
    expect(await endreOp('vanligB', await op('Alma Berg', dag[5]!, S_ID.vacation, { laast: true }))).toBe('42501 Bare vaktplanansvarlige kan låse en registrering.')
    expect(await endreOp('adminB', await op('Maja Holte', dag[5]!, null, { laast: true }))).toMatch(/^22023 Endring 1 har feil form/)
    expect(await endreOp('adminB', await op('Maja Holte', dag[5]!, S_ID.vacation, { laast: false }))).toBe('lagret')
    expect((await celle('Maja Holte', dag[5]!))!.laast).toBeUndefined()
    // I kladden også.
    const k = await endreKladd('adminB', [await kl('Sanna Myhre', dag[5]!, V1, { laast: true })])
    expect(k.kladd!.celler[0]!.ny).toMatchObject({ status: V1, laast: true })
  })

  it('i kladden beholder den samme statusen låsen når feltet ikke sendes, også ved publisering; false låser opp, og en ny status er ulåst', async () => {
    const ny = (k: Kladdjson, navn: string) => k.kladd?.celler.find((c) => c.medarbeider === id(navn))?.ny
    // En låst vakt i kladden får en ny merknad uten låsen, og publiseres låst.
    await endreKladd('adminB', [await kl('Sanna Myhre', dag[5]!, V1, { laast: true })])
    expect(ny(await endreKladd('adminB', [await kl('Sanna Myhre', dag[5]!, V1, { merknad: 'Avtalt' })]), 'Sanna Myhre')).toMatchObject({ merknad: 'Avtalt', laast: true })
    await publiserKladden()
    expect(await celle('Sanna Myhre', dag[5]!)).toMatchObject({ status: V1, merknad: 'Avtalt', laast: true })

    // En kladd som erstatter en låst operativ registrering med samme status, arver låsen.
    expect(await endreOp('adminB', await op('Maja Holte', dag[7]!, S_ID.vacation, { laast: true }))).toBe('lagret')
    expect(ny(await endreKladd('adminB', [await kl('Maja Holte', dag[7]!, S_ID.vacation, { merknad: 'Hytta' })]), 'Maja Holte')).toMatchObject({ merknad: 'Hytta', laast: true })
    // Lik den operative, også låsen: ut av kladden.
    expect((await endreKladd('adminB', [await kl('Maja Holte', dag[7]!, S_ID.vacation)])).kladd).toBeNull()
    // Uttrykkelig false låser opp; en ny status arver ikke låsen.
    expect(ny(await endreKladd('adminB', [await kl('Maja Holte', dag[7]!, S_ID.vacation, { laast: false })]), 'Maja Holte')).not.toHaveProperty('laast')
    expect(ny(await endreKladd('adminB', [await kl('Maja Holte', dag[7]!, S_ID.homeOffice)]), 'Maja Holte')).not.toHaveProperty('laast')
    expect(ny(await endreKladd('adminB', [await kl('Maja Holte', dag[7]!, S_ID.vacation)]), 'Maja Holte')).not.toHaveProperty('laast')
    expect((await celle('Maja Holte', dag[7]!))!.laast).toBe(true)
  })
})

describe('dørklokken for kladden', () => {
  const kladdklokker = (person: Person) =>
    som(p.db, p.id(person), async (tx) => (await tx.query<{ n: number }>(`select count(*)::int as n from public.personal_klokker where slag = 'kladd'`)).rows[0]!.n)

  it('ringer når kladden endres, bare for dem som redigerer kalenderen', async () => {
    await endreKladd('adminB', [await kl('Maja Holte', dag[1]!, V1)])
    expect(await kladdklokker('adminB')).toBe(1)
    expect(await kladdklokker('arkitektB')).toBe(1)
    expect(await kladdklokker('vanligB')).toBe(0)
    expect(await kladdklokker('systemarkitekt')).toBe(0)
  })
})

describe('medarbeideren ute av planleggingen', () => {
  it('er også ute av kladden etter sin siste dag', async () => {
    await endreKladd('adminB', [await kl('Emil Østby', dag[0]!, V1), await kl('Emil Østby', dag[2]!, V1)])
    await p.somServer((tx) => tx.query('update personal.medarbeidere set aktiv_til = $2 where id = $1', [id('Emil Østby'), dag[1]]))
    try {
      expect((await kladd()).kladd!.celler.map((c) => c.dato)).toEqual([dag[0]])
    } finally {
      await p.somServer((tx) => tx.query('update personal.medarbeidere set aktiv_til = null where id = $1', [id('Emil Østby')]))
    }
  })
})

describe('kladdkommandoene uten planleggerrett (A-PUB-01, K-TIL-3)', () => {
  // Gyldige argumenter: kladden slik den står, en gyldig endring og den siste publiseringen.
  const kommandoer = async (f: string, k: Kladdjson, endring: unknown): Promise<[string, unknown[]][]> => [
    [KLADD, [f]],
    [ENDRE_KLADD, [f, JSON.stringify([endring])]],
    [AVBRYT, [f, k.kladd!.revisjon]],
    [PUBLISER, [f, k.kladd!.revisjon, 0]],
    [TREKK, [f, k.sistePublisering!.id]],
    // En operativ endring med kladdcellene den tar ut (P4b), i cellen kladdendringen gjelder.
    [MED_KLADD, [f, JSON.stringify([{ ...operativ(endring), revisjon: null }]), '[]', '[]']],
  ]
  const operativ = (e: unknown) => {
    const { medarbeider, dato, status } = e as { medarbeider: string; dato: string; status: string }
    return { medarbeider, dato, status }
  }
  const avvist = async (person: string, f: string, k: Kladdjson, endring: unknown) =>
    Promise.all((await kommandoer(f, k, endring)).map(async ([sql, args]) => p.feilkode(person, sql, args)))
  /** Alt kommandoene kan endre i fagmiljøet: kladden, kalenderen, publisert omfang og publiseringene. */
  const alt = async (f: string) =>
    p.somServer(async (tx) =>
      Promise.all(
        [...['kladder', 'kladdceller', 'oppforinger', 'vaktplaner', 'publiseringer'].map((t) => `personal.${t} x where x.fagmiljo_id = $1`),
          'personal.publiseringsceller x join personal.publiseringer y on y.id = x.publisering_id where y.fagmiljo_id = $1'].map(async (fra) =>
          sortert((await tx.query(`select to_jsonb(x) from ${fra}`, [f], { rowMode: 'array' })).rows as unknown[][]),
        ),
      ),
    )

  /** Publiserer kladden i fagmiljøet med antallet udekkede plasser databasen krever. */
  async function publiserI(person: string, f: string) {
    const k = await p.kall<Kladdjson>(person, KLADD, [f])
    const krav = await p.feil(person, PUBLISER, [f, k.kladd!.revisjon, -1])
    expect(krav?.code).toBe('PT428')
    await p.kall(person, PUBLISER, [f, k.kladd!.revisjon, JSON.parse(krav!.detail!).udekket])
  }

  it('i et annet aktivert fagmiljø, med «Vis som» og etter et avsluttet medlemskap: avvist, og ingenting endret', async () => {
    const q = await syntetiskFagmiljo(p, {
      nokkel: 'test-reelt-q',
      navn: 'Fagmiljø Q',
      administrator: 'adminQ',
      medlemmer: { adminQ: 'Quinn', planQ: 'Pål', kollegaQ: 'Kim' },
      planleggere: ['planQ'],
    })
    const Q = q.id
    const g = await grunnlag(p, q.konto.adminQ, Q)
    const kim = g.medarbeidere.find((m) => m.navn.startsWith('Kim'))!.id
    const pal = g.medarbeidere.find((m) => m.navn.startsWith('Pål'))!.id
    const endringQ = (medarbeider: string, k: Kladdjson | null) => ({
      medarbeider,
      dato: dag[4],
      revisjon: k?.kladd?.celler.find((c) => c.medarbeider === medarbeider && c.dato === dag[4])?.revisjon ?? null,
      erstatter_revisjon: null,
      status: S_ID.homeOffice,
    })
    // En publisering og en kladd i Q, med gyldige revisjoner.
    await p.kall(q.konto.planQ, ENDRE_KLADD, [Q, JSON.stringify([{ ...endringQ(pal, null), dato: dag[3] }])])
    await publiserI(q.konto.planQ, Q)
    const k = await p.kall<Kladdjson>(q.konto.planQ, ENDRE_KLADD, [Q, JSON.stringify([endringQ(kim, null)])])
    const for_ = await alt(Q)

    // Kollegaen i Q, og vaktplanansvarlig og lokal administrator i Sandkasse, som ikke er medlemmer av Q.
    expect(await avvist(q.konto.kollegaQ, Q, k, endringQ(pal, k))).toEqual(Array(6).fill('42501'))
    for (const person of ['adminB', 'arkitektB'] as const) expect(await avvist(p.id(person), Q, k, endringQ(pal, k)), person).toEqual(Array(6).fill('P0002'))
    expect(await alt(Q)).toEqual(for_)
    // Etter et avsluttet medlemskap er planleggeren ute, og kommer tilbake som kollega uten planleggerrett.
    // Medlemskapet tar selv hans fremtidige registreringer ut (K-MED-3); kommandoene endrer ingenting mer.
    await avsluttMedlemskap(p.db, q.konto.planQ, Q)
    const etterSlutt = await alt(Q)
    expect(await avvist(q.konto.planQ, Q, k, endringQ(pal, k))).toEqual(Array(6).fill('42501'))
    await opprettMedlem(p.db, q.konto.planQ, Q, { primaer: true })
    expect(await avvist(q.konto.planQ, Q, k, endringQ(pal, k))).toEqual(Array(6).fill('42501'))
    expect(await alt(Q)).toEqual(etterSlutt)

    // «Vis som» kollega i Sandkasse: vaktplanansvarlig mister kommandoene, og ingenting endres.
    await endreKladd('adminB', [await kl('Maja Holte', dag[0]!, V1)])
    await publiserKladden()
    const kS = await endreKladd('adminB', [await kl('Sanna Myhre', dag[1]!, V1)])
    const endringS = await kl('Maja Holte', dag[1]!, V2)
    const forS = await alt(p.S)
    await p.kall('adminB', 'select public.personal_vis_som($1, $2, null)', [p.S, 'reader'])
    try {
      expect(await avvist(p.id('adminB'), p.S, kS, endringS)).toEqual(Array(6).fill('42501'))
    } finally {
      await p.kall('adminB', 'select public.personal_vis_som($1, null, null)', [p.S])
    }
    expect(await alt(p.S)).toEqual(forS)
    expect(await kladdSvar('adminB', endringS)).toBe('lagret')
  })

  it('i et oppsett med to plasser per dag: en kladdcelle tas ikke ut når den operative registreringen ville fylt en tredje plass', async () => {
    const medisin = 'medisinansvar'
    const regler = {
      ...PILOT,
      statuses: [...PILOT.statuses, { id: medisin, name: 'Medisinansvar', group: PILOT.statuses[0]!.group, present: true, icon: 'pill', tone: 'teal', uniquePerDay: false, requiresQualification: false, active: true }],
      staffing: [...PILOT.staffing, { statusId: medisin, perWeekday: [2, 2, 2, 2, 2, 0, 0], onHolidays: false }],
    }
    const P = await syntetiskFagmiljo(p, {
      nokkel: 'test-reelt-p',
      navn: 'Fagmiljø P',
      administrator: 'adminP',
      medlemmer: { adminP: 'Petra', planP: 'Pelle', annaP: 'Anna', brorP: 'Bror', cillaP: 'Cilla' },
      planleggere: ['planP'],
    })
    const f = P.id
    const versjon = (await grunnlag(p, P.konto.adminP, f)).regelsett.at(-1)!.version
    await p.kall(P.konto.adminP, 'select public.personal_lagre_oppsett($1, $2, $3)', [
      f,
      JSON.stringify({ enhet: { timeZone: 'Europe/Oslo', workYearStartMonth: 1, hideWeekendsByDefault: false }, regler }),
      versjon,
    ])
    const g = await grunnlag(p, P.konto.adminP, f)
    const m = (fornavn: string) => g.medarbeidere.find((x) => x.navn.startsWith(fornavn))!.id
    const plan = P.konto.planP
    const d = dag[2]!
    const hent = () => p.kall<Kladdjson>(plan, KLADD, [f])
    const celle = async (medarbeider: string, status: string | null) => {
      const k = await hent()
      const o = (await kalender(p, plan, d, d, f)).oppforinger.find((x) => x.medarbeider === medarbeider)
      return { medarbeider, dato: d, revisjon: k.kladd?.celler.find((c) => c.medarbeider === medarbeider && c.dato === d)?.revisjon ?? null, erstatter_revisjon: o?.revisjon ?? null, status }
    }
    const fjernP = async (medarbeider: string) => {
      const { revisjon } = await celle(medarbeider, null)
      return { medarbeider, dato: d, revisjon, fjern: true }
    }
    const endre = async (...e: unknown[]) => {
      const feil = await p.feil(plan, ENDRE_KLADD, [f, JSON.stringify(e)])
      return feil ? `${feil.code} ${feil.message}` : 'lagret'
    }

    // Anna og Bror har de to plassene, publisert; kladden (med tillatelse) gir Annas plass til Cilla.
    expect(await endre(await celle(m('Anna'), medisin), await celle(m('Bror'), medisin))).toBe('lagret')
    await publiserI(plan, f)
    expect(await endre({ ...(await celle(m('Pelle'), S_ID.homeOffice)), dato: dag[6] })).toBe('lagret')
    await tillatPublisert(d, f)
    expect(await endre(await celle(m('Anna'), null), await celle(m('Cilla'), medisin))).toBe('lagret')
    // En tredje på dagen avvises, også når den kommer av at Annas kladdcelle tas ut.
    expect(await endre(await celle(m('Pelle'), medisin))).toMatch(/^22023 Alle 2 plassene for medisinansvar er fylt samme dag/)
    const forKallet = await hent()
    expect(await endre(await fjernP(m('Anna')))).toMatch(/^22023 Alle 2 plassene for medisinansvar er fylt samme dag/)
    expect(await hent()).toEqual(forKallet)
    // Tas begge ut, eller Bror byttes ut samtidig, går det.
    expect(await endre(await fjernP(m('Anna')), await celle(m('Bror'), null))).toBe('lagret')
    expect((await hent()).kladd!.celler.filter((c) => c.dato === d).map((c) => [c.medarbeider, c.ny?.status ?? null]).sort()).toEqual(
      [
        [m('Bror'), null],
        [m('Cilla'), medisin],
      ].sort(),
    )
  })
})
