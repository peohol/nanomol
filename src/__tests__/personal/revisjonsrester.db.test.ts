/**
 * Restene i sak 1114 fra revisjonen #1072, databasedelen (migrasjonen
 * `*_personal_rester_1114.sql`), prøvd i databasen bygd av migrasjonene:
 *
 * - A2H-07: det som fjernes når et medlemskap avsluttes, føres med opphavet
 *   «medlemskap»;
 * - A2V-04: en gjentakende aktivitet for utvalgte der ingen er med fremover,
 *   slutter, men ikke en senere del av serien med andre deltakere;
 * - A1-04: vaktfritaket settes på registreringen med statusen, aldri på en
 *   tilfeldig av flere samme dag;
 * - A1-08: to uthevede statuser samme dag gir hver sin påminnelse.
 *
 * Et syntetisk fagmiljø med kontoer som medarbeidere: Ada er lokal
 * administrator, Pia vaktplanansvarlig. Hjemmekontor og Forskning, som kan stå
 * samme dag, er her uthevet og kan ha administrativt vaktfritak. Bare
 * syntetiske kontoer og medarbeidere.
 */
import { STATUS_IDS as S_ID, withMultipleStatuses } from '@delt/personal/catalog'
import { addDays } from '@delt/personal/dates'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { avsluttMedlemskap } from '../hjelp/persongalleri'
import { arbeidsdager } from './arbeidsdager'
import { byggPersonaldatabase, nyOppsettversjon, syntetiskFagmiljo, type Personaldatabase } from './database'
import { ENDRE } from './feriemiljo'

type N = 'ada' | 'pia' | 'siri' | 'tor' | 'una' | 'nina' | 'vera'
let p: Personaldatabase
let R: string
let konto: Record<N, string>
let iDag: string
/** Arbeidsdagene fra og med i morgen. */
let d: string[]
const med = {} as Record<N, string>
const UTHEVET: readonly string[] = [S_ID.homeOffice, S_ID.research]

const legg = (person: string, m: string, dato: string, status: string) =>
  p.kall(person, ENDRE, [R, JSON.stringify([{ medarbeider: m, dato, oppforing: null, revisjon: null, status }])])
const rader = <T,>(sql: string, verdier: unknown[]) => p.somServer(async (tx) => (await tx.query<T>(sql, verdier)).rows)
const registreringer = (m: string, dato: string) =>
  rader<{ status_id: string; revisjon: string; fritak_revisjon: string; fritak: boolean }>(
    'select status_id, revisjon::text, fritak_revisjon::text, fritak from personal.oppforinger where medarbeider_id = $1 and dato = $2 order by status_id',
    [m, dato],
  )
const opprettAktivitet = (person: string, a: Record<string, unknown>) =>
  p.kall<Record<string, unknown>>(person, 'select public.personal_opprett_aktivitet($1, $2)', [R, JSON.stringify({ kategori: 'mote', beskrivelse: null, dager: 1, fra: 540, til: 600, ...a })])
const HVER_ARBEIDSDAG = { frekvens: 'uke', intervall: 1, ukedager: [1, 2, 3, 4, 5], slutt: { type: 'aldri' } }

beforeAll(async () => {
  p = await byggPersonaldatabase()
  const f = await syntetiskFagmiljo<N>(p, {
    nokkel: 'test-rester-1114',
    navn: 'Fagmiljø rester',
    administrator: 'ada',
    medlemmer: { ada: 'Ada', pia: 'Pia', siri: 'Siri', tor: 'Tor', una: 'Una', nina: 'Nina', vera: 'Vera' },
    planleggere: ['pia'],
  })
  R = f.id
  konto = f.konto
  for (const funksjon of ['personal-gjentakelser', 'personal-aktiviteter']) {
    await p.somServer((tx) =>
      tx.query(`insert into public.funksjonsgodkjenninger (funksjon, fagmiljo_id, grunnlag) values ($1, $2, 'Syntetisk godkjenning i testen') on conflict do nothing`, [funksjon, R]),
    )
    await p.kall('systemarkitekt', `select public.sett_funksjonsbryter($1, $2, 'på', 'Syntetisk fagmiljø i testen')`, [funksjon, R])
  }
  await nyOppsettversjon(
    p,
    (r) => {
      const regler = withMultipleStatuses(r as never) as unknown as { statuses: { id: string }[] }
      return { ...regler, statuses: regler.statuses.map((s) => (UTHEVET.includes(s.id) ? { ...s, highlighted: true, dutyExemption: 'administrative' } : s)) }
    },
    R,
  )
  iDag = (await p.db.query<{ d: string }>('select personal.i_dag($1)::text as d', [R])).rows[0]!.d
  d = arbeidsdager(iDag, 1, 10)
  for (const [navn, k] of Object.entries(konto) as [N, string][]) {
    med[navn] = (await p.db.query<{ id: string }>('select id from personal.medarbeidere where fagmiljo_id = $1 and bruker_id = $2', [R, k])).rows[0]!.id
  }
}, 240_000)

afterAll(async () => {
  await p.db.close()
})

describe('et avsluttet medlemskap', () => {
  it('fører registreringene som fjernes, med opphavet «medlemskap» (A2H-07)', async () => {
    await legg(konto.tor, med.tor, d[2]!, S_ID.homeOffice)
    await legg(konto.tor, med.tor, iDag, S_ID.research)
    await avsluttMedlemskap(p.db, konto.tor, R)
    const fjernet = await rader<{ dato: string; opphav: string | null }>(
      'select dato::text, opphav from personal.endringer where medarbeider_id = $1 and etter is null order by dato',
      [med.tor],
    )
    // Dagen i dag står; dagen etter fjernes med opphavet.
    expect(fjernet).toEqual([{ dato: d[2], opphav: 'medlemskap' }])
    expect((await registreringer(med.tor, iDag)).map((r) => r.status_id)).toEqual([S_ID.research])
  })

  it('avslutter en gjentakende aktivitet for utvalgte der ingen er med fremover, og bare den (A2V-04)', async () => {
    const alene = await opprettAktivitet(konto.ada, { tittel: 'Veiledning Una', start: d[0], malgruppe: { type: 'personer', personer: [med.una] }, regel: HVER_ARBEIDSDAG })
    await opprettAktivitet(konto.ada, { tittel: 'Veiledning Una og Siri', start: d[0], malgruppe: { type: 'personer', personer: [med.una, med.siri] }, regel: HVER_ARBEIDSDAG })
    // Seriene administratoren ser (en aktivitet for utvalgte uten en selv står ikke i ens egen kalender, #826).
    const titler = async () =>
      (await p.kall<{ serier: { tittel: string }[] }>(konto.ada, 'select public.personal_aktivitetsserier($1, $2, $3)', [R, d[0], d[5]])).serier.map((x) => x.tittel).sort()
    expect(await titler()).toEqual(['Veiledning Una', 'Veiledning Una og Siri'])

    await avsluttMedlemskap(p.db, konto.una, R)

    expect(await titler()).toEqual(['Veiledning Una og Siri'])
    const rot = ((alene.serier as { rot: string }[] | undefined) ?? [])[0]?.rot
    const logg = await rader<{ handling: string; omfang: string; dato: string }>(
      `select l.handling, l.omfang, l.dato::text from personal.aktivitetslogg l
       where l.fagmiljo_id = $1 and l.handling = 'slettet' and ($2::uuid is null or l.rot = $2)`,
      [R, rot ?? null],
    )
    // Loggen fører dagen etter i dag, også når den er en helligdag eller i helgen.
    expect(logg).toEqual([{ handling: 'slettet', omfang: 'fremtidige', dato: addDays(iDag, 1) }])
  })

  it('lar en senere del av serien med andre deltakere stå (A2V-04)', async () => {
    const svar = await opprettAktivitet(konto.ada, { tittel: 'Veiledning Vera', start: d[0], malgruppe: { type: 'personer', personer: [med.vera] }, regel: HVER_ARBEIDSDAG })
    const [serie] = svar.serier as { id: string; rot: string; revisjon: number }[]
    // Fra d[5] gjelder aktiviteten Siri i stedet.
    await p.kall(konto.ada, 'select public.personal_endre_aktivitet($1, $2, $3, $4, $5, $6)', [
      R, serie!.id, serie!.revisjon, 'fremtidige', d[5],
      JSON.stringify({ kategori: 'mote', tittel: 'Veiledning Vera', beskrivelse: null, start: d[5], dager: 1, fra: 540, til: 600, malgruppe: { type: 'personer', personer: [med.siri] }, regel: HVER_ARBEIDSDAG }),
    ])
    const siri = () => rader<{ n: number }>(`select count(*)::int as n from personal.aktivitetsserier where rot = $1 and malgruppe -> 'personer' ? $2`, [serie!.rot, med.siri])
    expect((await siri())[0]!.n).toBe(1)

    await avsluttMedlemskap(p.db, konto.vera, R)

    expect((await siri())[0]!.n).toBe(1)
    expect(await rader(`select 1 from personal.aktivitetslogg where rot = $1 and handling = 'slettet'`, [serie!.rot])).toEqual([])
  })
})

describe('vaktfritaket med flere statuser samme dag (A1-04)', () => {
  const FRITAK = 'select public.personal_sett_fritak($1, $2, $3, true, $4, $5, $6)'

  it('krever statusen når flere kan ha fritak, og setter det bare på den', async () => {
    await legg(konto.pia, med.siri, d[3]!, S_ID.homeOffice)
    await legg(konto.pia, med.siri, d[3]!, S_ID.research)
    const dagen = await registreringer(med.siri, d[3]!)
    expect(dagen.map((r) => r.status_id).sort()).toEqual([...UTHEVET].sort())
    const forskning = dagen.find((r) => r.status_id === S_ID.research)
    expect(await p.feilkode(konto.ada, FRITAK, [R, med.siri, d[3], forskning!.revisjon, forskning!.fritak_revisjon, null])).toBe('22023')
    await p.kall(konto.ada, FRITAK, [R, med.siri, d[3], forskning!.revisjon, forskning!.fritak_revisjon, S_ID.research])
    expect(Object.fromEntries((await registreringer(med.siri, d[3]!)).map((r) => [r.status_id, r.fritak]))).toEqual({ [S_ID.homeOffice]: false, [S_ID.research]: true })
  })

  it('uten statusen gjelder det fortsatt den eneste registreringen', async () => {
    await legg(konto.pia, med.nina, d[4]!, S_ID.away)
    const [borte] = await registreringer(med.nina, d[4]!)
    await p.kall(konto.ada, 'select public.personal_sett_fritak($1, $2, $3, true, $4, $5)', [R, med.nina, d[4], borte!.revisjon, borte!.fritak_revisjon])
    expect((await registreringer(med.nina, d[4]!)).map((r) => r.fritak)).toEqual([true])
  })
})

describe('påminnelsene (A1-08)', () => {
  it('to uthevede statuser samme dag gir hver sin påminnelse, med statusens navn', async () => {
    const { versjon } = await p.kall<{ versjon: string }>(konto.siri, 'select public.personal_paaminnelser($1)', [R])
    await p.kall(konto.siri, 'select public.personal_lagre_paaminnelser($1, $2, $3)', [
      R,
      JSON.stringify(UTHEVET.map((status) => ({ status, dager: 1, kl: '15:00' }))),
      versjon,
    ])
    await legg(konto.siri, med.siri, d[6]!, S_ID.homeOffice)
    await legg(konto.siri, med.siri, d[6]!, S_ID.research)
    const varsler = await rader<{ v: { nokkel: string; data: { status: string } }[] }>('select personal.paaminnelsesvarsler($1, $2, $3) as v', [R, konto.siri, d[6]])
    const liste = varsler[0]!.v
    expect(liste.map((v) => v.data.status).sort()).toEqual([...UTHEVET].sort())
    expect(new Set(liste.map((v) => v.nokkel)).size).toBe(2)
  })
})
