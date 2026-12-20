/**
 * Oppstartsdato (#1067, docs/personal-database.md, «Oppstartsdato»): en
 * medarbeider som er lagt til før første arbeidsdag, er ikke med i kalenderen
 * dagene før, prøvd i databasen bygd av migrasjonene.
 *
 * Bare syntetiske kontoer og medarbeidere.
 */
import type { Aktivitetsinndata } from '@delt/personal/aktiviteter'
import { STATUS_IDS as S_ID } from '@delt/personal/catalog'
import { addDays } from '@delt/personal/dates'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { feilFra } from '../hjelp/testdatabase'
import { ALT_PUBLISERT, byggPersonaldatabase, grunnlag, kalender, settPublisertTil, syntetiskFagmiljo, type Personaldatabase } from './database'

let p: Personaldatabase
let R: string
let konto: Record<'ada' | 'pia' | 'kari' | 'nina', string>
let iDag: string

interface Periode {
  fra: string
  til: string | null
  lagtTil?: string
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

const medarbeider = async (navn: string, fagmiljo = R, person: string = konto.ada) => {
  const m = ((await grunnlag(p, person, fagmiljo)).medarbeidere as unknown as Medarbeider[]).find((x) => x.navn === navn)
  if (!m) throw new Error(`Fant ikke ${navn}`)
  return m
}
/** `bekreftet`: det som fjernes, slik databasen sa det (#1157); uten noe å fjerne trengs det ikke. */
const settOppstart = (person: string, fagmiljo: string, m: string, oppstart: string | null, revisjon: number, bekreftet: Record<string, number> | null = null) =>
  p.kall<Innstillinger>(person, 'select public.personal_sett_oppstart($1, $2, $3, $4, $5)', [fagmiljo, m, oppstart, revisjon, bekreftet && JSON.stringify(bekreftet)])
const endre = (person: string, fagmiljo: string, endringer: unknown[]) =>
  p.kall(person, 'select public.personal_endre_kalender($1, $2)', [fagmiljo, JSON.stringify(endringer)])
const aktivPaa = async (m: string, dag: string) =>
  (await p.db.query<{ a: boolean }>('select personal.aktiv_paa(x, $2) as a from personal.medarbeidere x where x.id = $1', [m, dag])).rows[0]!.a
const dagerMed = async (m: string, fra: string, til: string, fagmiljo = R) =>
  (await kalender(p, konto.ada, fra, til, fagmiljo)).oppforinger.filter((o) => o.medarbeider === m).map((o) => o.dato)

beforeAll(async () => {
  p = await byggPersonaldatabase()
  await settPublisertTil(p, ALT_PUBLISERT)
  const f = await syntetiskFagmiljo(p, {
    nokkel: 'test-oppstart',
    navn: 'Fagmiljø oppstart',
    administrator: 'ada',
    medlemmer: { ada: 'Ada', pia: 'Pia', kari: 'Kari', nina: 'Nina' },
    planleggere: ['pia'],
  })
  R = f.id
  konto = f.konto
  await settPublisertTil(p, ALT_PUBLISERT, R)
  iDag = (await p.db.query<{ d: string }>('select personal.i_dag($1)::text as d', [R])).rows[0]!.d
}, 120_000)

afterAll(async () => {
  await p.db.close()
})

describe('oppstartsdato for en medarbeider (#1067)', () => {
  it('kan bare settes av vaktplanansvarlige og den lokale administratoren', async () => {
    const nina = await medarbeider('Nina Testesen')
    expect((await feilFra(() => settOppstart(konto.kari, R, nina.id, addDays(iDag, 10), nina.revisjon)))?.code).toBe('42501')
    expect((await feilFra(() => settOppstart(konto.nina, R, nina.id, addDays(iDag, 10), nina.revisjon)))?.code).toBe('42501')
    expect((await medarbeider('Nina Testesen')).perioder).toEqual([{ fra: iDag, til: null }])
  })

  it('tar dagene før oppstartsdatoen ut av kalenderen og fjerner det som er planlagt der', async () => {
    let nina = await medarbeider('Nina Testesen')
    const oppstart = addDays(iDag, 10)
    await endre(konto.pia, R, [iDag, addDays(iDag, 3), oppstart, addDays(iDag, 15)].map((dato) => ({ medarbeider: nina.id, dato, revisjon: null, status: S_ID.vacation })))

    // To av registreringene ligger før datoen og fjernes: det må bekreftes først (#1157).
    const krav = await feilFra(() => settOppstart(konto.pia, R, nina.id, oppstart, nina.revisjon))
    expect(krav?.code).toBe('PT428')
    const { fjernes } = JSON.parse(krav!.detail!) as { fjernes: Record<string, number> }
    expect(fjernes).toEqual({ vakter: 0, oppgaver: 0, feriedager: 0, andre: 2, kladdvakter: 0 })
    expect(await dagerMed(nina.id, iDag, addDays(iDag, 20))).toEqual([iDag, addDays(iDag, 3), oppstart, addDays(iDag, 15)])

    const svar = await settOppstart(konto.pia, R, nina.id, oppstart, nina.revisjon, fjernes)
    expect(svar.revisjon).toBe(nina.revisjon + 1)
    expect(svar.perioder).toEqual([{ fra: oppstart, til: null, lagtTil: iDag }])
    nina = await medarbeider('Nina Testesen')
    expect(nina.perioder).toEqual([{ fra: oppstart, til: null, lagtTil: iDag }])
    // Kollegene ser det samme.
    expect((await medarbeider('Nina Testesen', R, konto.kari)).perioder).toEqual(nina.perioder)

    expect(await aktivPaa(nina.id, iDag)).toBe(false)
    expect(await aktivPaa(nina.id, addDays(oppstart, -1))).toBe(false)
    expect(await aktivPaa(nina.id, oppstart)).toBe(true)
    // Det planlagte før datoen er fjernet, også i dag; fra datoen står det.
    expect(await dagerMed(nina.id, iDag, addDays(iDag, 20))).toEqual([oppstart, addDays(iDag, 15)])
    // Ingen ny status før datoen, heller ikke rett i tabellen.
    expect((await feilFra(() => endre(konto.pia, R, [{ medarbeider: nina.id, dato: addDays(iDag, 2), revisjon: null, status: S_ID.vacation }])))?.message).toBe(
      'Nina Testesen var ikke registrert som medarbeider denne dagen.',
    )
    // Endringen står i innstillingsloggen.
    expect((await p.db.query(`select foer, etter from personal.innstillingslogg where medarbeider_id = $1 and hva = 'oppstart'`, [nina.id])).rows).toEqual([
      { foer: { oppstart: null }, etter: { oppstart } },
    ])
  })

  it('avviser en dato som ikke er etter at medarbeideren ble lagt til, eller som er mer enn to år frem', async () => {
    const nina = await medarbeider('Nina Testesen')
    const [d, m, y] = [iDag.slice(8, 10), iDag.slice(5, 7), iDag.slice(0, 4)]
    expect((await feilFra(() => settOppstart(konto.ada, R, nina.id, iDag, nina.revisjon)))?.message).toBe(
      `Oppstartsdatoen må være etter ${d}.${m}.${y} (da Nina Testesen ble lagt til).`,
    )
    expect((await feilFra(() => settOppstart(konto.ada, R, nina.id, addDays(iDag, 731), nina.revisjon)))?.message).toBe(
      'Oppstartsdatoen kan være høyst to år frem i tid.',
    )
    // En utdatert revisjon avvises som for de andre innstillingene.
    expect((await feilFra(() => settOppstart(konto.ada, R, nina.id, addDays(iDag, 5), nina.revisjon - 1)))?.code).toBe('PT409')
  })

  it('kan flyttes og fjernes, og dagene blir med igjen', async () => {
    let nina = await medarbeider('Nina Testesen')
    nina = { ...nina, ...(await settOppstart(konto.ada, R, nina.id, addDays(iDag, 5), nina.revisjon)) }
    expect(nina.perioder).toEqual([{ fra: addDays(iDag, 5), til: null, lagtTil: iDag }])
    expect(await aktivPaa(nina.id, addDays(iDag, 5))).toBe(true)
    const uten = await settOppstart(konto.ada, R, nina.id, null, nina.revisjon)
    expect(uten.perioder).toEqual([{ fra: iDag, til: null }])
    expect(await aktivPaa(nina.id, iDag)).toBe(true)
    await endre(konto.ada, R, [{ medarbeider: nina.id, dato: addDays(iDag, 2), revisjon: null, status: S_ID.vacation }])
    // Samme dato igjen er ingen endring.
    expect((await settOppstart(konto.ada, R, nina.id, null, uten.revisjon)).revisjon).toBe(uten.revisjon)
  })

  it('skriver ikke om tidligere dager med statuser', async () => {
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
    const [d, m, y] = [fortid.slice(8, 10), fortid.slice(5, 7), fortid.slice(0, 4)]
    expect((await feilFra(() => settOppstart(konto.ada, R, kari.id, addDays(iDag, 5), kari.revisjon)))?.message).toBe(
      `Kari Testesen har statuser i kalenderen fra ${d}.${m}.${y}, så oppstartsdatoen kan ikke være senere enn det.`,
    )
    // Til og med den dagen går det, og tidligere dager uten statuser er ikke med.
    const svar = await settOppstart(konto.ada, R, kari.id, fortid, kari.revisjon)
    expect(svar.perioder).toEqual([{ fra: fortid, til: null, lagtTil: addDays(iDag, -10) }])
    expect(await dagerMed(kari.id, addDays(iDag, -10), iDag)).toEqual([fortid])

    // Slutter hen og blir medlem igjen, får den nye perioden sin egen dato,
    // og den forrige perioden står som den var.
    await p.somServer(async (tx) => {
      await tx.query('set local session_replication_role = replica')
      await tx.query('update personal.medarbeiderperioder set til = $2 where medarbeider_id = $1', [kari.id, addDays(iDag, -1)])
      await tx.query('insert into personal.medarbeiderperioder (medarbeider_id, fra) values ($1, $2)', [kari.id, iDag])
    })
    const igjen = await settOppstart(konto.ada, R, kari.id, addDays(iDag, 5), svar.revisjon)
    expect(igjen.perioder).toEqual([
      { fra: fortid, til: addDays(iDag, -1), lagtTil: addDays(iDag, -10) },
      { fra: addDays(iDag, 5), til: null, lagtTil: iDag },
    ])
    expect(await aktivPaa(kari.id, addDays(iDag, -8))).toBe(false)
    expect(await aktivPaa(kari.id, fortid)).toBe(true)
    expect(await aktivPaa(kari.id, addDays(iDag, 4))).toBe(false)
  })

  it('gjelder også en syntetisk medarbeider i et testmiljø', async () => {
    await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal', $1, 'på', 'Testmiljø i testen')`, [p.S])
    const id = await p.somServer(
      async (tx) =>
        (
          await tx.query<{ id: string }>(`insert into personal.medarbeidere (fagmiljo_id, syntetisk_navn, aktiv_fra) values ($1, 'Nora Nyansatt', $2) returning id`, [
            p.S,
            iDag,
          ])
        ).rows[0]!.id,
    )
    const nora = await medarbeider('Nora Nyansatt', p.S, p.id('arkitektB'))
    expect(nora.id).toBe(id)
    const svar = await settOppstart(p.id('arkitektB'), p.S, id, addDays(iDag, 4), nora.revisjon)
    expect(svar.perioder).toEqual([{ fra: addDays(iDag, 4), til: null, lagtTil: iDag }])
    expect(await aktivPaa(id, addDays(iDag, 3))).toBe(false)
    expect(await aktivPaa(id, addDays(iDag, 4))).toBe(true)
  })

  it('fjerner også statusene fra felles aktiviteter før datoen, og gir dem tilbake når datoen fjernes', async () => {
    for (const funksjon of ['personal-aktiviteter', 'personal-gjentakelser']) {
      await p.somServer((tx) =>
        tx.query(`insert into public.funksjonsgodkjenninger (funksjon, fagmiljo_id, grunnlag) values ($1, $2, 'Syntetisk godkjenning i testen')`, [funksjon, R]),
      )
      await p.kall('systemarkitekt', `select public.sett_funksjonsbryter($1, $2, 'på', 'Syntetisk fagmiljø i testen')`, [funksjon, R])
    }
    const dato = addDays(iDag, 3)
    const aktivitet: Aktivitetsinndata = {
      kategori: 'mote',
      tittel: 'Seminar',
      beskrivelse: null,
      start: dato,
      dager: 1,
      fra: null,
      til: null,
      regel: null,
      malgruppe: { type: 'alle', status: S_ID.away },
    }
    await p.kall(konto.ada, 'select public.personal_opprett_aktivitet($1, $2)', [R, JSON.stringify(aktivitet)])
    let pia = await medarbeider('Pia Testesen')
    const ada = await medarbeider('Ada Testesen')
    expect(await dagerMed(pia.id, dato, dato)).toEqual([dato])

    pia = { ...pia, ...(await settOppstart(konto.ada, R, pia.id, addDays(iDag, 10), pia.revisjon)) }
    expect(await dagerMed(pia.id, iDag, addDays(iDag, 9))).toEqual([])
    expect(await dagerMed(ada.id, dato, dato)).toEqual([dato])

    // Flyttet til før aktiviteten, og så fjernet: statusen kommer tilbake.
    pia = { ...pia, ...(await settOppstart(konto.ada, R, pia.id, addDays(iDag, 2), pia.revisjon)) }
    expect(await dagerMed(pia.id, dato, dato)).toEqual([dato])
    pia = { ...pia, ...(await settOppstart(konto.ada, R, pia.id, addDays(iDag, 5), pia.revisjon)) }
    expect(await dagerMed(pia.id, dato, dato)).toEqual([])
    await settOppstart(konto.ada, R, pia.id, null, pia.revisjon)
    expect(await dagerMed(pia.id, dato, dato)).toEqual([dato])
  })

  it('lista over felles aktiviteter følger kalenderen dag for dag: ingen aktivitet gjelder medarbeideren før første arbeidsdag (#1106)', async () => {
    // Samme regel som kalenderen (`personal.aktiv_paa`): Ukens aktiviteter, Min plan og kalenderabonnementet
    // bygger på lista, og skal ikke si noe annet enn kalenderen om hvem aktiviteten gjelder.
    const hverdager: Aktivitetsinndata = {
      kategori: 'mote',
      tittel: 'Morgenmøte',
      beskrivelse: null,
      start: iDag,
      dager: 1,
      fra: 480,
      til: 495,
      regel: { frekvens: 'uke', intervall: 1, ukedager: [1, 2, 3, 4, 5], slutt: { type: 'antall', antall: 15 } },
      malgruppe: { type: 'alle', status: S_ID.away },
    }
    await p.kall(konto.ada, 'select public.personal_opprett_aktivitet($1, $2)', [R, JSON.stringify(hverdager)])
    const pia = await medarbeider('Pia Testesen')
    const ada = await medarbeider('Ada Testesen')
    const oppstart = addDays(iDag, 10)
    const til = addDays(iDag, 20)
    await settOppstart(konto.ada, R, pia.id, oppstart, pia.revisjon)

    const morgenmoter = async (person: string) =>
      (await p.kall<{ dato: string; tittel: string; gjelder_meg: boolean }[]>(person, 'select public.personal_aktiviteter($1, $2, $3)', [R, iDag, til])).filter((f) => f.tittel === 'Morgenmøte')
    const medStatus = async (m: string) =>
      new Set((await kalender(p, konto.ada, iDag, til, R)).oppforinger.filter((o) => o.medarbeider === m && o.aktivitet && o.merknad === 'Morgenmøte').map((o) => o.dato))

    const piaSer = await morgenmoter(konto.pia)
    expect(piaSer.length).toBeGreaterThan(0)
    expect(piaSer.filter((f) => f.dato < oppstart)).toEqual([])
    // Dagene aktiviteten gir status i kalenderen, er de samme som dagene den står som «gjelder meg».
    const adaSer = await morgenmoter(konto.ada)
    expect(adaSer.some((f) => f.dato < oppstart)).toBe(true)
    for (const [m, ser] of [[pia.id, piaSer], [ada.id, adaSer]] as const) {
      const status = await medStatus(m)
      const gjelder = new Set(ser.filter((f) => f.gjelder_meg).map((f) => f.dato))
      // Statusen skrives bare på dagene den kan stå (ikke i helger og på fridager); sammenlikn dagene Ada har den.
      const dager = [...(await medStatus(ada.id))]
      expect(dager.length).toBeGreaterThan(3)
      expect(dager.filter((d) => status.has(d))).toEqual(dager.filter((d) => gjelder.has(d)))
    }
    await settOppstart(konto.ada, R, pia.id, null, (await medarbeider('Pia Testesen')).revisjon)
    expect((await morgenmoter(konto.pia)).some((f) => f.dato < oppstart && f.gjelder_meg)).toBe(true)
  })
})
