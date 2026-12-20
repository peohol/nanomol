/**
 * Det som fjernes fra kalenderen når en første arbeidsdag settes senere eller
 * et medlemskap avsluttes, sies før det skjer (#1157, A-REV-09 og A-REV-10,
 * docs/personal.md §8.5): regresjonsprøver for funnene A2V-02 og A2V-07 fra
 * revisjonen #1072, prøvd i databasen bygd av migrasjonene. Hver prøve var rød
 * før migrasjonen `*_personal_bekreftelse_ved_fjerning.sql`.
 *
 * Et syntetisk fagmiljø med kontoer som medarbeidere: Ada er lokal
 * administrator, Pia vaktplanansvarlig og Kari ferieansvarlig. Bare syntetiske
 * kontoer og medarbeidere.
 */
import { STATUS_IDS as S_ID, withMultipleStatuses, withReferentTask } from '@delt/personal/catalog'
import { addDays } from '@delt/personal/dates'
import { withVacationPlanning } from '@delt/personal/ferie'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { avsluttMedlemskap, opprettMedlem } from '../hjelp/persongalleri'
import { arbeidsdager } from './arbeidsdager'
import { byggPersonaldatabase, grunnlag, kalender, nyOppsettversjon, settPublisertTil, syntetiskFagmiljo, type Personaldatabase } from './database'
import { BEKREFT, BESKJEDER, ENDRE, FERIE, VURDER, type Onske, type Vurdering } from './feriemiljo'

type N = 'ada' | 'pia' | 'kari' | 'siri' | 'tor' | 'una' | 'nina'
let p: Personaldatabase
let R: string
let konto: Record<N, string>
let iDag: string
/** Arbeidsdagene fra og med i morgen, i det publiserte området. */
let d: string[]
/** Arbeidsdager etter «publisert til» (kladdens område). */
let etter: string[]
const med = {} as Record<N, string>

const OPPSTART = 'select public.personal_sett_oppstart($1, $2, $3, $4, $5)'
const FJERNES = 'select public.personal_fjernes_ved_avslutning($1, $2)'
const KLADD = 'select public.personal_endre_kladd($1, $2)'
const norsk = (dato: string) => `${dato.slice(8, 10)}.${dato.slice(5, 7)}.${dato.slice(0, 4)}`

interface Medarbeider {
  id: string
  revisjon: number
  ny?: boolean
  perioder: { fra: string; til: string | null; lagtTil?: string }[]
}
const medarbeider = async (id: string) => ((await grunnlag(p, konto.ada, R)).medarbeidere as unknown as Medarbeider[]).find((x) => x.id === id)!
const legg = (person: string, m: string, dato: string, status: string) =>
  p.kall(person, ENDRE, [R, JSON.stringify([{ medarbeider: m, dato, oppforing: null, revisjon: null, status }])])
const vist = async (m: string, fra: string, til: string) =>
  (await kalender(p, konto.ada, fra, til, R)).oppforinger.filter((o) => o.medarbeider === m).map((o) => `${o.dato} ${o.status}`).sort()
const kvalifiser = async (m: string, statuser: string[]) =>
  p.kall(konto.ada, 'select public.personal_sett_kvalifikasjoner($1, $2, $3, $4)', [R, m, JSON.stringify(statuser), (await medarbeider(m)).revisjon])
/** Medarbeideren ønsker fri dagen, og den ferieansvarlige godkjenner. */
async function godkjentFerie(person: string, m: string, dato: string) {
  await legg(person, m, dato, S_ID.wishOff)
  const o = (await p.kall<{ onsker: Onske[] }>(konto.kari, FERIE, [R])).onsker.find((x) => x.medarbeider === m && x.fra === dato)!
  const v = await p.kall<Vurdering>(konto.kari, VURDER, [R, o.medarbeider, o.art, o.fra, o.til, JSON.stringify([{ fra: o.fra, til: o.til, vurdering: 'godkjenn' }]), null])
  await p.kall(konto.kari, BEKREFT, [R, crypto.randomUUID(), JSON.stringify([{ id: v.id, revisjon: v.revisjon }])])
}
const godkjente = async (m: string) =>
  (await p.somServer(async (tx) => (await tx.query<{ d: string }>('select dato::text as d from personal.feriegodkjenninger where medarbeider_id = $1 order by dato', [m])).rows)).map((x) => x.d)
const beskjeder = async (person: string) =>
  (await p.kall<{ beskjeder: { beslutning: string; fra: string }[] }>(person, BESKJEDER, [R])).beskjeder.map((b) => `${b.beslutning} ${b.fra}`)
const kladdvakt = (m: string, dato: string) =>
  p.kall(konto.pia, KLADD, [R, JSON.stringify([{ medarbeider: m, dato, revisjon: null, erstatter_revisjon: null, status: S_ID.duty1 }])])
const kladdceller = async (m: string) =>
  (await p.kall<{ kladd: { celler: { medarbeider: string }[] } | null }>(konto.pia, 'select public.personal_kladd($1)', [R])).kladd?.celler.filter((c) => c.medarbeider === m).length ?? 0
const settOppstart = async (m: string, oppstart: string | null, bekreftet: unknown = null, person = konto.pia) =>
  p.feil(person, OPPSTART, [R, m, oppstart, (await medarbeider(m)).revisjon, bekreftet === null ? null : JSON.stringify(bekreftet)])
const kvalifikasjoner = async (m: string) =>
  p.somServer(async (tx) => (await tx.query<{ status_id: string }>('select status_id from personal.kvalifikasjoner where medarbeider_id = $1 and (til is null or til > $2::date)', [m, iDag])).rows.map((k) => k.status_id))

beforeAll(async () => {
  p = await byggPersonaldatabase()
  const f = await syntetiskFagmiljo<N>(p, {
    nokkel: 'test-ansettelse',
    navn: 'Fagmiljø ansettelse',
    administrator: 'ada',
    medlemmer: { ada: 'Ada', pia: 'Pia', kari: 'Kari', siri: 'Siri', tor: 'Tor', una: 'Una', nina: 'Nina' },
    planleggere: ['pia'],
  })
  R = f.id
  konto = f.konto
  for (const funksjon of ['personal-gjentakelser', 'personal-aktiviteter', 'personal-ferie']) {
    await p.somServer((tx) =>
      tx.query(`insert into public.funksjonsgodkjenninger (funksjon, fagmiljo_id, grunnlag) values ($1, $2, 'Syntetisk godkjenning i testen') on conflict do nothing`, [funksjon, R]),
    )
    await p.kall('systemarkitekt', `select public.sett_funksjonsbryter($1, $2, 'på', 'Syntetisk fagmiljø i testen')`, [funksjon, R])
  }
  await nyOppsettversjon(p, (r) => withVacationPlanning(withReferentTask(withMultipleStatuses(r as never))) as unknown as Record<string, unknown>, R)
  iDag = (await p.db.query<{ d: string }>('select personal.i_dag($1)::text as d', [R])).rows[0]!.d
  await settPublisertTil(p, addDays(iDag, 21), R)
  d = arbeidsdager(iDag, 1, 10)
  etter = arbeidsdager(iDag, 23, 4)
  for (const [navn, k] of Object.entries(konto) as [N, string][]) {
    med[navn] = (await p.db.query<{ id: string }>('select id from personal.medarbeidere where fagmiljo_id = $1 and bruker_id = $2', [R, k])).rows[0]!.id
  }
  await p.kall(konto.ada, 'select public.personal_sett_ferieansvarlig($1, $2, true)', [R, med.kari])
}, 240_000)

afterAll(async () => {
  await p.db.close()
})

describe('oppramsingen av det som fjernes', () => {
  const oppramsing = async (innhold: Record<string, number>) =>
    p.somServer(async (tx) => (await tx.query<{ t: string | null }>('select personal.oppramsing($1::jsonb) as t', [JSON.stringify(innhold)])).rows[0]!.t)

  it('sier hvert slag med antall, i entall og flertall, og ingenting når det ikke er noe', async () => {
    expect(await oppramsing({ vakter: 0, oppgaver: 0, feriedager: 0, andre: 0, kladdvakter: 0 })).toBeNull()
    expect(await oppramsing({ vakter: 1, oppgaver: 0, feriedager: 3, andre: 0, kladdvakter: 0 })).toBe('1 publisert vakt og 3 godkjente feriedager')
    expect(await oppramsing({ vakter: 2, oppgaver: 1, feriedager: 1, andre: 1, kladdvakter: 2 })).toBe(
      '2 publiserte vakter, 1 publisert oppgave, 1 godkjent feriedag, 2 vakter i kladden og 1 annen registrering',
    )
    expect(await oppramsing({ vakter: 0, oppgaver: 2, feriedager: 0, andre: 4, kladdvakter: 1 })).toBe('2 publiserte oppgaver, 1 vakt i kladden og 4 andre registreringer')
    // Alene heter de bare registreringer.
    expect(await oppramsing({ vakter: 0, oppgaver: 0, feriedager: 0, andre: 1, kladdvakter: 0 })).toBe('1 registrering')
    expect(await oppramsing({ vakter: 0, oppgaver: 0, feriedager: 0, andre: 2, kladdvakter: 0 })).toBe('2 registreringer')
  })
})

describe('en senere første arbeidsdag (vedtak 9, A2V-02)', () => {
  it('krever bekreftelse med oppramsing når noe fjernes, fjerner ingenting før, og lar ingen beskjed om godkjent ferie stå igjen', async () => {
    const siri = med.siri
    await kvalifiser(siri, [S_ID.duty1])
    await legg(konto.siri, siri, d[1]!, S_ID.homeOffice)
    await legg(konto.pia, siri, d[2]!, S_ID.duty1)
    await godkjentFerie(konto.siri, siri, d[3]!)
    await legg(konto.siri, siri, d[4]!, S_ID.wishOff)
    await kladdvakt(siri, etter[0]!)
    const foer = await vist(siri, iDag, addDays(iDag, 60))
    expect(foer).toHaveLength(4)
    expect(await godkjente(siri)).toEqual([d[3]])
    expect(await beskjeder(konto.siri)).toEqual([`godkjent ${d[3]}`])

    // Den vaktplanansvarlige setter første arbeidsdag etter alt dette: lagringen stopper og sier hva som fjernes.
    const oppstart = addDays(etter[0]!, 3)
    const fjernes = { vakter: 1, oppgaver: 0, feriedager: 1, andre: 2, kladdvakter: 1 }
    const krav = await settOppstart(siri, oppstart)
    expect([krav?.code, krav?.message]).toEqual([
      'PT428',
      `Første arbeidsdag ${norsk(oppstart)} fjerner 1 publisert vakt, 1 godkjent feriedag, 1 vakt i kladden og 2 andre registreringer fra kalenderen til Siri Testesen. Det kan ikke angres. Bekreft for å lagre datoen.`,
    ])
    expect(JSON.parse(krav!.detail!)).toEqual({ fjernes })
    // Ingenting er fjernet eller lagret.
    expect(await vist(siri, iDag, addDays(iDag, 60))).toEqual(foer)
    expect(await godkjente(siri)).toEqual([d[3]])
    expect(await kladdceller(siri)).toBe(1)
    expect((await medarbeider(siri)).perioder).toEqual([{ fra: iDag, til: null }])

    // Kalenderen endres før bekreftelsen kommer: den gamle bekreftelsen gjelder ikke, og tallene er nye.
    await legg(konto.siri, siri, d[5]!, S_ID.homeOffice)
    const nytt = await settOppstart(siri, oppstart, fjernes)
    expect(nytt?.code).toBe('PT428')
    expect(JSON.parse(nytt!.detail!)).toEqual({ fjernes: { ...fjernes, andre: 3 } })
    expect(await vist(siri, iDag, addDays(iDag, 60))).toHaveLength(5)

    // Bekreftet slik det er nå: datoen lagres, og alt fra i dag til dagen før er borte.
    expect(await settOppstart(siri, oppstart, { ...fjernes, andre: 3 })).toBeNull()
    expect((await medarbeider(siri)).perioder).toEqual([{ fra: oppstart, til: null, lagtTil: iDag }])
    expect(await vist(siri, iDag, addDays(iDag, 60))).toEqual([])
    expect(await godkjente(siri)).toEqual([])
    expect(await kladdceller(siri)).toBe(0)
    // Ferien som ble fjernet, står ikke lenger som godkjent hos Siri.
    expect(await beskjeder(konto.siri)).toEqual([])

    // Uten noe å fjerne er flyten som før: datoen flyttes og fjernes uten bekreftelse.
    expect(await settOppstart(siri, addDays(oppstart, 7))).toBeNull()
    expect(await settOppstart(siri, null)).toBeNull()
    expect((await medarbeider(siri)).perioder).toEqual([{ fra: iDag, til: null }])
  }, 240_000)

  it('teller ikke statusene en felles aktivitet gir: de følger aktiviteten, så datoen lagres uten bekreftelse', async () => {
    const nina = med.nina
    await p.kall(konto.ada, 'select public.personal_opprett_aktivitet($1, $2)', [
      R,
      JSON.stringify({ kategori: 'mote', tittel: 'Fagdag', beskrivelse: null, start: d[2], dager: 1, fra: null, til: null, regel: null, malgruppe: { type: 'alle', status: S_ID.away } }),
    ])
    expect(await vist(nina, d[2]!, d[2]!)).toEqual([`${d[2]} ${S_ID.away}`])
    expect(await settOppstart(nina, d[6]!)).toBeNull()
    expect(await vist(nina, d[2]!, d[2]!)).toEqual([])
    expect(await settOppstart(nina, null)).toBeNull()
    expect(await vist(nina, d[2]!, d[2]!)).toEqual([`${d[2]} ${S_ID.away}`])
  }, 240_000)
})

describe('et medlemskap som avsluttes (vedtak 10, A2V-07)', () => {
  it('oppslaget sier hva som fjernes, bare til den som kan avslutte medlemskapet, og avslutningen fjerner nettopp det', async () => {
    const tor = med.tor
    await kvalifiser(tor, [S_ID.duty1])
    await legg(konto.tor, tor, iDag, S_ID.homeOffice)
    await legg(konto.pia, tor, d[2]!, S_ID.duty1)
    await godkjentFerie(konto.tor, tor, d[4]!)
    await kladdvakt(tor, etter[1]!)

    // I dag står etter en avslutning, så bare det fremover er med.
    expect(await p.kall(konto.ada, FJERNES, [R, konto.tor])).toEqual({
      fjernes: { vakter: 1, oppgaver: 0, feriedager: 1, andre: 0, kladdvakter: 1 },
      kvalifikasjoner: 1,
      tekst:
        'I personalkalenderen fjernes 1 publisert vakt, 1 godkjent feriedag og 1 vakt i kladden for Tor Testesen. Vaktene Tor Testesen kan ta, må velges på nytt hvis medlemskapet opprettes igjen. Det kan ikke angres.',
    })
    // Den vaktplanansvarlige og medarbeideren selv kan ikke avslutte medlemskapet og får ikke oppslaget.
    expect(await p.feilkode(konto.pia, FJERNES, [R, konto.tor])).toBe('42501')
    expect(await p.feilkode(konto.tor, FJERNES, [R, konto.tor])).toBe('42501')
    // En medarbeider uten noe fremover og uten vakter: ingenting å si (`tekst` er tom).
    expect(await p.kall(konto.ada, FJERNES, [R, konto.una])).toEqual({ fjernes: { vakter: 0, oppgaver: 0, feriedager: 0, andre: 0, kladdvakter: 0 }, kvalifikasjoner: 0, tekst: null })

    await avsluttMedlemskap(p.db, konto.tor, R)
    expect(await vist(tor, iDag, addDays(iDag, 60))).toEqual([`${iDag} ${S_ID.homeOffice}`])
    expect(await godkjente(tor)).toEqual([])
    expect(await kladdceller(tor)).toBe(0)
    expect(await kvalifikasjoner(tor)).toEqual([])
    // Etterpå er hen ikke lenger med, og det er ingenting å fjerne.
    expect(await p.kall(konto.ada, FJERNES, [R, konto.tor])).toEqual({ fjernes: null, kvalifikasjoner: 0, tekst: null })
  }, 240_000)

  it('lagt inn igjen samme dag står medarbeideren som «ny» til vaktene er valgt på nytt', async () => {
    const tor = med.tor
    await opprettMedlem(p.db, konto.tor, R, { primaer: true })
    let m = await medarbeider(tor)
    expect(m.perioder.at(-1)!.til).toBeNull()
    expect(m.ny).toBe(true)
    // Vaktene hen kunne ta, gjelder ikke lenger, heller ikke i dag: ingenting ser valgt ut.
    expect(await p.somServer(async (tx) => (await tx.query<{ k: string[] }>('select personal.kvalifikasjoner_paa($1, $2) as k', [tor, iDag])).rows[0]!.k)).toEqual([])

    await kvalifiser(tor, [S_ID.duty1])
    m = await medarbeider(tor)
    expect(m.ny).toBe(false)
    expect(await kvalifikasjoner(tor)).toEqual([S_ID.duty1])
  }, 240_000)

  it('kontroll: den som bevisst ikke hadde vakter, har ikke mistet noe og blir ikke «ny» av å legges inn igjen samme dag', async () => {
    const una = med.una
    expect((await medarbeider(una)).ny).toBe(true)
    await kvalifiser(una, [])
    expect((await medarbeider(una)).ny).toBe(false)
    await avsluttMedlemskap(p.db, konto.una, R)
    await opprettMedlem(p.db, konto.una, R, { primaer: true })
    expect((await medarbeider(una)).ny).toBe(false)
  }, 240_000)
})
