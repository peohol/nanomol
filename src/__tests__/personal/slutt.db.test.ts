/**
 * Siste arbeidsdag (#1237, docs/personal-database.md, «Siste arbeidsdag»): en
 * medarbeider er ikke med i kalenderen dagene etter, men står i lista til
 * datoen fjernes, prøvd i databasen bygd av migrasjonene.
 *
 * Bare syntetiske kontoer og medarbeidere.
 */
import type { Aktivitetsinndata } from '@delt/personal/aktiviteter'
import { STATUS_IDS as S_ID } from '@delt/personal/catalog'
import { addDays, weekdayIndex } from '@delt/personal/dates'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { feilFra } from '../hjelp/testdatabase'
import { arbeidsdagFra } from './arbeidsdager'
import { ALT_PUBLISERT, byggPersonaldatabase, grunnlag, kalender, settPublisertTil, syntetiskFagmiljo, type Personaldatabase } from './database'

let p: Personaldatabase
let R: string
let konto: Record<'ada' | 'pia' | 'kari' | 'nina' | 'ole' | 'siri', string>
let iDag: string

interface Periode {
  fra: string
  til: string | null
  lagtTil?: string
  medlemTil?: string | null
}
interface Medarbeider {
  id: string
  navn: string
  revisjon: number
  perioder: Periode[]
}
interface Innstillinger {
  id: string
  revisjon: number
  perioder: Periode[]
}
interface Serie {
  medarbeider: string
  siste?: string
}

const medarbeider = async (navn: string, fagmiljo = R, person: string = konto.ada) => {
  const m = ((await grunnlag(p, person, fagmiljo)).medarbeidere as unknown as Medarbeider[]).find((x) => x.navn === navn)
  if (!m) throw new Error(`Fant ikke ${navn}`)
  return m
}
/** `bekreftet`: det som fjernes, slik databasen sa det (#1157); uten noe å fjerne trengs det ikke. */
const settSlutt = (person: string, fagmiljo: string, m: string, slutt: string | null, revisjon: number, bekreftet: Record<string, number> | null = null) =>
  p.kall<Innstillinger>(person, 'select public.personal_sett_slutt($1, $2, $3, $4, $5)', [fagmiljo, m, slutt, revisjon, bekreftet && JSON.stringify(bekreftet)])
const settOppstart = (person: string, fagmiljo: string, m: string, oppstart: string | null, revisjon: number) =>
  p.kall<Innstillinger>(person, 'select public.personal_sett_oppstart($1, $2, $3, $4)', [fagmiljo, m, oppstart, revisjon])
/** Det databasen sier fjernes (`PT428`), og så lagringen med det bekreftet. */
const settBekreftet = async (person: string, fagmiljo: string, m: string, slutt: string, revisjon: number) => {
  const krav = await feilFra(() => settSlutt(person, fagmiljo, m, slutt, revisjon))
  if (!krav) throw new Error('Ventet et krav om bekreftelse')
  expect(krav.code).toBe('PT428')
  const { fjernes } = JSON.parse(krav.detail!) as { fjernes: Record<string, number> }
  return { fjernes, svar: await settSlutt(person, fagmiljo, m, slutt, revisjon, fjernes) }
}
const endre = (person: string, fagmiljo: string, endringer: unknown[]) =>
  p.kall(person, 'select public.personal_endre_kalender($1, $2)', [fagmiljo, JSON.stringify(endringer)])
const aktivPaa = async (m: string, dag: string) =>
  (await p.db.query<{ a: boolean }>('select personal.aktiv_paa(x, $2) as a from personal.medarbeidere x where x.id = $1', [m, dag])).rows[0]!.a
const dagerMed = async (m: string, fra: string, til: string, fagmiljo = R) =>
  (await kalender(p, konto.ada, fra, til, fagmiljo)).oppforinger.filter((o) => o.medarbeider === m).map((o) => o.dato)
const dato = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`
/** Den første hverdagen fra og med `fra`. */
const hverdag = (fra: string) => [0, 1, 2, 3, 4, 5, 6].map((i) => addDays(fra, i)).find((d) => weekdayIndex(d) < 5)!

beforeAll(async () => {
  p = await byggPersonaldatabase()
  await settPublisertTil(p, ALT_PUBLISERT)
  const f = await syntetiskFagmiljo(p, {
    nokkel: 'test-slutt',
    navn: 'Fagmiljø slutt',
    administrator: 'ada',
    medlemmer: { ada: 'Ada', pia: 'Pia', kari: 'Kari', nina: 'Nina', ole: 'Ole', siri: 'Siri' },
    planleggere: ['pia'],
  })
  R = f.id
  konto = f.konto
  await settPublisertTil(p, ALT_PUBLISERT, R)
  iDag = (await p.db.query<{ d: string }>('select personal.i_dag($1)::text as d', [R])).rows[0]!.d
  for (const funksjon of ['personal-aktiviteter', 'personal-gjentakelser']) {
    await p.somServer((tx) =>
      tx.query(`insert into public.funksjonsgodkjenninger (funksjon, fagmiljo_id, grunnlag) values ($1, $2, 'Syntetisk godkjenning i testen')`, [funksjon, R]),
    )
    await p.kall('systemarkitekt', `select public.sett_funksjonsbryter($1, $2, 'på', 'Syntetisk fagmiljø i testen')`, [funksjon, R])
  }
}, 120_000)

afterAll(async () => {
  await p.db.close()
})

describe('siste arbeidsdag for en medarbeider (#1237)', () => {
  it('kan bare settes av vaktplanansvarlige og den lokale administratoren', async () => {
    const nina = await medarbeider('Nina Testesen')
    expect((await feilFra(() => settSlutt(konto.kari, R, nina.id, addDays(iDag, 10), nina.revisjon)))?.code).toBe('42501')
    expect((await feilFra(() => settSlutt(konto.nina, R, nina.id, addDays(iDag, 10), nina.revisjon)))?.code).toBe('42501')
    expect((await medarbeider('Nina Testesen')).perioder).toEqual([{ fra: iDag, til: null }])
  })

  it('tar dagene etter ut av kalenderen, fjerner det som er planlagt der etter bekreftelse, og lar medarbeideren stå i lista', async () => {
    let nina = await medarbeider('Nina Testesen')
    const slutt = addDays(iDag, 10)
    await endre(konto.pia, R, [iDag, slutt, addDays(slutt, 1), addDays(iDag, 15)].map((d) => ({ medarbeider: nina.id, dato: d, revisjon: null, status: S_ID.vacation })))

    const { fjernes, svar } = await settBekreftet(konto.pia, R, nina.id, slutt, nina.revisjon)
    expect(fjernes).toEqual({ vakter: 0, oppgaver: 0, feriedager: 0, andre: 2, kladdvakter: 0, gjentakelser: 0 })
    expect(svar.revisjon).toBe(nina.revisjon + 1)
    expect(svar.perioder).toEqual([{ fra: iDag, til: slutt, medlemTil: null }])
    nina = await medarbeider('Nina Testesen')
    expect(nina.perioder).toEqual(svar.perioder)
    // Kollegene ser det samme.
    expect((await medarbeider('Nina Testesen', R, konto.kari)).perioder).toEqual(nina.perioder)

    expect(await aktivPaa(nina.id, slutt)).toBe(true)
    expect(await aktivPaa(nina.id, addDays(slutt, 1))).toBe(false)
    // Til og med datoen står det; etter er det fjernet.
    expect(await dagerMed(nina.id, iDag, addDays(iDag, 20))).toEqual([iDag, slutt])
    // Ingen ny status etter datoen, heller ikke rett i tabellen.
    expect((await feilFra(() => endre(konto.pia, R, [{ medarbeider: nina.id, dato: addDays(slutt, 2), revisjon: null, status: S_ID.vacation }])))?.message).toBe(
      'Nina Testesen var ikke registrert som medarbeider denne dagen.',
    )
    expect((await p.db.query(`select foer, etter from personal.innstillingslogg where medarbeider_id = $1 and hva = 'slutt'`, [nina.id])).rows).toEqual([
      { foer: { slutt: null }, etter: { slutt } },
    ])
  })

  it('kan fjernes igjen, og da er dagene med i kalenderen', async () => {
    let nina = await medarbeider('Nina Testesen')
    nina = { ...nina, ...(await settSlutt(konto.ada, R, nina.id, null, nina.revisjon)) }
    expect(nina.perioder).toEqual([{ fra: iDag, til: null }])
    expect(await aktivPaa(nina.id, addDays(iDag, 30))).toBe(true)
    await endre(konto.ada, R, [{ medarbeider: nina.id, dato: addDays(iDag, 30), revisjon: null, status: S_ID.vacation }])
    // Samme dato igjen er ingen endring.
    expect((await settSlutt(konto.ada, R, nina.id, null, nina.revisjon)).revisjon).toBe(nina.revisjon)
  })

  it('avviser en dato før første arbeidsdag og en første arbeidsdag etter den', async () => {
    let ole = await medarbeider('Ole Testesen')
    // Medarbeideren ble lagt til i dag.
    expect((await feilFra(() => settSlutt(konto.ada, R, ole.id, addDays(iDag, -1), ole.revisjon)))?.message).toBe(
      `Siste arbeidsdag kan ikke være før første arbeidsdag (${dato(iDag)}).`,
    )
    // Siste arbeidsdag kan være den første.
    ole = { ...ole, ...(await settSlutt(konto.ada, R, ole.id, iDag, ole.revisjon)) }
    expect(ole.perioder).toEqual([{ fra: iDag, til: iDag, medlemTil: null }])
    ole = { ...ole, ...(await settSlutt(konto.ada, R, ole.id, addDays(iDag, 20), ole.revisjon)) }
    ole = { ...ole, ...(await settOppstart(konto.ada, R, ole.id, addDays(iDag, 5), ole.revisjon)) }
    expect(ole.perioder).toEqual([{ fra: addDays(iDag, 5), til: addDays(iDag, 20), lagtTil: iDag, medlemTil: null }])
    expect((await feilFra(() => settSlutt(konto.ada, R, ole.id, addDays(iDag, 4), ole.revisjon)))?.message).toBe(
      `Siste arbeidsdag kan ikke være før første arbeidsdag (${dato(addDays(iDag, 5))}).`,
    )
    expect((await feilFra(() => settOppstart(konto.ada, R, ole.id, addDays(iDag, 21), ole.revisjon)))?.message).toBe(
      `Første arbeidsdag kan ikke være etter siste arbeidsdag (${dato(addDays(iDag, 20))}).`,
    )
    // En utdatert revisjon avvises som for de andre innstillingene.
    expect((await feilFra(() => settSlutt(konto.ada, R, ole.id, addDays(iDag, 9), ole.revisjon - 1)))?.code).toBe('PT409')
  })

  it('skriver ikke om tidligere dager med statuser, og en dato som er passert, lar medarbeideren stå i lista', async () => {
    const kari = await medarbeider('Kari Testesen')
    const fortid = addDays(iDag, -3)
    await p.somServer(async (tx) => {
      await tx.query('set local session_replication_role = replica')
      await tx.query('update personal.medarbeiderperioder set fra = $2 where medarbeider_id = $1', [kari.id, addDays(iDag, -10)])
      await tx.query('insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, regelversjon) values ($1, $2, $3, $4, 1)', [
        R,
        kari.id,
        fortid,
        S_ID.vacation,
      ])
    })
    expect((await feilFra(() => settSlutt(konto.ada, R, kari.id, addDays(iDag, -5), kari.revisjon)))?.message).toBe(
      `Kari Testesen har statuser i kalenderen til ${dato(fortid)}, så siste arbeidsdag kan ikke være tidligere enn det.`,
    )
    const svar = await settSlutt(konto.ada, R, kari.id, fortid, kari.revisjon)
    expect(svar.perioder).toEqual([{ fra: addDays(iDag, -10), til: fortid, medlemTil: null }])
    expect(await aktivPaa(kari.id, iDag)).toBe(false)
    // Fortsatt medarbeider: innstillingene kan endres, og datoen kan fjernes.
    expect((await medarbeider('Kari Testesen')).perioder).toEqual(svar.perioder)
    const uten = await settSlutt(konto.ada, R, kari.id, null, svar.revisjon)
    expect(uten.perioder).toEqual([{ fra: addDays(iDag, -10), til: null }])
  })

  it('avslutter gjentakelsene på datoen', async () => {
    const siri = await medarbeider('Siri Testesen')
    // Helligdager får ikke gjentakelsen, så ukedagen velges slik at ingen av de seks ukene treffer en (jula, påsken og mai).
    const uker = [0, 7, 14, 21, 28, 35]
    const forst = Array.from({ length: 14 }, (_, i) => addDays(iDag, i + 1)).find((d) => uker.every((n) => arbeidsdagFra(addDays(d, n)) === addDays(d, n)))!
    const deler = [{ fra: forst, anker: forst, status: S_ID.research, regel: { frekvens: 'uke', intervall: 1, ukedager: [weekdayIndex(forst) + 1], slutt: { type: 'antall', antall: 6 } } }]
    await p.kall(konto.pia, 'select public.personal_lagre_statusserie($1, $2, $3, null, null)', [R, siri.id, JSON.stringify(deler)])
    expect(await dagerMed(siri.id, iDag, addDays(forst, 40))).toEqual(uker.map((n) => addDays(forst, n)))

    const slutt = addDays(forst, 10)
    const { fjernes } = await settBekreftet(konto.pia, R, siri.id, slutt, siri.revisjon)
    // Alle forekomstene står alt i kalenderen og telles der, ikke en gang til som gjentakelse.
    expect(fjernes).toMatchObject({ andre: 4, gjentakelser: 0 })
    expect(await dagerMed(siri.id, iDag, addDays(forst, 40))).toEqual([forst, addDays(forst, 7)])
    const [serie] = (await p.kall<Serie[]>(konto.pia, 'select public.personal_statusserier($1)', [R])).filter((s) => s.medarbeider === siri.id)
    expect(serie!.siste! <= slutt).toBe(true)
  })

  it('ber om bekreftelse også når bare en gjentakelse forbi det som står i kalenderen avsluttes', async () => {
    const ole = await medarbeider('Ole Testesen')
    // Ole har første arbeidsdag om fem dager og siste om tjue (testen over); den siste fjernes først.
    let revisjon = (await settSlutt(konto.ada, R, ole.id, null, ole.revisjon)).revisjon
    const forst = hverdag(addDays(iDag, 400))
    const deler = [{ fra: forst, anker: forst, status: S_ID.research, regel: { frekvens: 'uke', intervall: 1, ukedager: [weekdayIndex(forst) + 1], slutt: { type: 'antall', antall: 3 } } }]
    await p.kall(konto.pia, 'select public.personal_lagre_statusserie($1, $2, $3, null, null)', [R, ole.id, JSON.stringify(deler)])
    // Forbi horisonten: ingenting står ennå i kalenderen.
    expect(await dagerMed(ole.id, addDays(forst, -30), addDays(forst, 30))).toEqual([])
    const krav = await feilFra(() => settSlutt(konto.ada, R, ole.id, addDays(iDag, 30), revisjon))
    expect(krav?.code).toBe('PT428')
    expect(krav?.message).toBe(`Siste arbeidsdag ${dato(addDays(iDag, 30))} fjerner 1 gjentakelse som går videre fra kalenderen til Ole Testesen. Det kan ikke angres. Bekreft for å lagre datoen.`)
    const { fjernes } = JSON.parse(krav!.detail!) as { fjernes: Record<string, number> }
    revisjon = (await settSlutt(konto.ada, R, ole.id, addDays(iDag, 30), revisjon, fjernes)).revisjon
    expect((await p.kall<Serie[]>(konto.pia, 'select public.personal_statusserier($1)', [R])).filter((s) => s.medarbeider === ole.id).every((s) => s.siste! <= addDays(iDag, 30))).toBe(true)
    // En gjentakelse som alt er avsluttet, telles ikke igjen.
    expect((await settSlutt(konto.ada, R, ole.id, addDays(iDag, 25), revisjon)).perioder).toEqual([{ fra: addDays(iDag, 5), til: addDays(iDag, 25), lagtTil: iDag, medlemTil: null }])
  })

  it('fjerner også statusene fra felles aktiviteter etter datoen, og gir dem tilbake når datoen fjernes', async () => {
    const dag = addDays(iDag, 6)
    const aktivitet: Aktivitetsinndata = {
      kategori: 'mote',
      tittel: 'Seminar',
      beskrivelse: null,
      start: dag,
      dager: 1,
      fra: null,
      til: null,
      regel: null,
      malgruppe: { type: 'alle', status: S_ID.away },
    }
    await p.kall(konto.ada, 'select public.personal_opprett_aktivitet($1, $2)', [R, JSON.stringify(aktivitet)])
    let pia = await medarbeider('Pia Testesen')
    expect(await dagerMed(pia.id, dag, dag)).toEqual([dag])

    // Statuser fra aktivitetene telles ikke: de kommer tilbake.
    pia = { ...pia, ...(await settSlutt(konto.ada, R, pia.id, addDays(iDag, 2), pia.revisjon)) }
    expect(await dagerMed(pia.id, dag, dag)).toEqual([])
    // Flyttet til etter aktiviteten: statusen kommer tilbake; fjernet: den står.
    pia = { ...pia, ...(await settSlutt(konto.ada, R, pia.id, addDays(iDag, 8), pia.revisjon)) }
    expect(await dagerMed(pia.id, dag, dag)).toEqual([dag])
    pia = { ...pia, ...(await settSlutt(konto.ada, R, pia.id, addDays(iDag, 3), pia.revisjon)) }
    expect(await dagerMed(pia.id, dag, dag)).toEqual([])
    await settSlutt(konto.ada, R, pia.id, null, pia.revisjon)
    expect(await dagerMed(pia.id, dag, dag)).toEqual([dag])
  })

  it('gjelder også en syntetisk medarbeider i et testmiljø', async () => {
    await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal', $1, 'på', 'Testmiljø i testen')`, [p.S])
    const id = await p.somServer(
      async (tx) =>
        (
          await tx.query<{ id: string }>(`insert into personal.medarbeidere (fagmiljo_id, syntetisk_navn, aktiv_fra) values ($1, 'Sara Slutter', $2) returning id`, [
            p.S,
            iDag,
          ])
        ).rows[0]!.id,
    )
    const sara = await medarbeider('Sara Slutter', p.S, p.id('arkitektB'))
    const svar = await settSlutt(p.id('arkitektB'), p.S, id, addDays(iDag, 4), sara.revisjon)
    expect(svar.perioder).toEqual([{ fra: iDag, til: addDays(iDag, 4), medlemTil: null }])
    expect(await aktivPaa(id, addDays(iDag, 4))).toBe(true)
    expect(await aktivPaa(id, addDays(iDag, 5))).toBe(false)
  })
})
