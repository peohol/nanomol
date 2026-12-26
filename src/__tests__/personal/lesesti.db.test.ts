/**
 * Lesestien i databasen (#1112): `public.personal_forlop` og
 * `public.personal_kalender` slår opp oppsettet, funksjonsbryteren og
 * kvalifikasjonskravet én gang per kall, ikke én gang per registrering eller
 * dato. Svarene er de samme som før; de er dekket av `perioder.db.test.ts`,
 * `periodeendring.db.test.ts`, `flerestatuser.perioder.db.test.ts`,
 * `dekningkolleger.test.ts` og `statusserier.db.test.ts`.
 *
 * Her prøves det endringen hviler på:
 *
 * - `personal.oppsettspenn` gir for hver dato det samme oppsettet som
 *   `personal.oppsett_for`, også før den første versjonen og når to versjoner
 *   gjelder fra samme dag.
 * - Et hull i et forløp bedømmes etter arbeidskalenderen som gjelder den dagen.
 * - Antall oppslag vokser ikke med antall registreringer (kallene telles med
 *   `track_functions`, så prøven er uavhengig av hvor rask maskinen er).
 */
import { STATUS_IDS as S_ID, withMultipleStatuses } from '@delt/personal/catalog'
import { addDays, eachDay, weekdayIndex } from '@delt/personal/dates'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { erFridag, helligdag } from './arbeidsdager'
import { ALT_PUBLISERT, byggPersonaldatabase, grunnlag, kalender, nyOppsettversjon, PILOT, settPublisertTil, type Personaldatabase } from './database'

let p: Personaldatabase
let iDag: string
let medarbeidere: string[]

const FORLOP = 'select public.personal_forlop($1, $2, $3)'
const KALENDER = 'select public.personal_kalender($1, $2, $3)'
/** Lørdag blir arbeidsdag fra denne dagen (versjon 3), og oppsettet får en ny versjon samme dag og én til senere. */
const LORDAG_FRA = 70
const SISTE_VERSJON_FRA = 140
/** Dagene etter i dag som er fylt med registreringer før prøvene (innenfor det `personal_forlop` leser). */
const FYLT_FRA = 150
const FYLT_TIL = 300

interface Forlop {
  medarbeider: string
  status: string
  fra: string
  til: string
}

/** Den første torsdagen minst `n` dager etter i dag uten helligdager til og med tirsdagen etter. */
function torsdagUtenHelligdager(n: number): string {
  let d = addDays(iDag, n)
  while (weekdayIndex(d) !== 3 || eachDay(d, addDays(d, 5)).some(helligdag)) d = addDays(d, 1)
  return d
}

/** En ny versjon av oppsettet som gjelder fra `dager` etter i dag. */
const versjonFra = (dager: number, regler: Record<string, unknown>) =>
  p.somServer((tx) =>
    tx.query(
      `insert into personal.oppsett (fagmiljo_id, versjon, gjelder_fra, tidssone, arbeidsaar_start, skjul_helg, regler)
       select fagmiljo_id, versjon + 1, $2, tidssone, arbeidsaar_start, skjul_helg, $3
       from personal.oppsett where fagmiljo_id = $1 order by versjon desc limit 1`,
      [p.S, addDays(iDag, dager), JSON.stringify(regler)],
    ),
  )

/** Registreringer rett i tabellen (som en migrasjon): `status` for medarbeideren på datoene. */
const registrer = (medarbeider: string, status: string, datoer: readonly string[]) =>
  p.somServer((tx) =>
    tx.query(
      `insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, regelversjon)
       select $1, $2, d::date, $3, (personal.oppsett_for($1, d::date)).versjon from unnest($4::text[]) d`,
      [p.S, medarbeider, status, datoer],
    ),
  )

/**
 * Hjemmekontor hver fjerde arbeidsdag for alle, forskjøvet per medarbeider, i dagene `fra`–`til` etter i dag. Gir
 * antallet. Arbeidsdagene telles alltid fra `FYLT_FRA`, så det er tre arbeidsdager mellom to registreringer også
 * der to utfyllinger møtes og over helligdager. Et hull med bare fridager slås opp dag for dag (`kjeden_bindes`),
 * og ville gjort antall oppslag avhengig av datoen testen kjøres.
 */
async function fyll(fra: number, til: number): Promise<number> {
  const dager = eachDay(addDays(iDag, FYLT_FRA), addDays(iDag, til))
    .filter((d) => !erFridag(d))
    .map((dato, nr) => ({ dato, nr }))
    .filter(({ dato }) => dato >= addDays(iDag, fra))
  return p.somServer(async (tx) => {
    const svar = await tx.query(
      `insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, regelversjon)
       select $1, m.id, x.dato, $4, (personal.oppsett_for($1, x.dato)).versjon
       from (select id, row_number() over (order by id) as i from personal.medarbeidere where fagmiljo_id = $1) m
       cross join unnest($2::date[], $3::integer[]) as x (dato, nr)
       where (m.i + x.nr) % 4 = 0`,
      [p.S, dager.map((d) => d.dato), dager.map((d) => d.nr), S_ID.homeOffice],
    )
    return svar.affectedRows ?? 0
  })
}

/** Antall kall til hver funksjon mens `arbeid` kjører (`pg_stat_user_functions`). */
async function funksjonskall(arbeid: () => Promise<unknown>): Promise<(navn: string) => number> {
  const les = async () => {
    await p.db.query('select pg_stat_force_next_flush()')
    const { rows } = await p.db.query<{ f: string; n: string }>(`select schemaname || '.' || funcname as f, sum(calls)::text as n from pg_stat_user_functions group by 1`)
    return new Map(rows.map((r) => [r.f, Number(r.n)]))
  }
  const for_ = await les()
  await arbeid()
  const etter = await les()
  return (navn) => (etter.get(navn) ?? 0) - (for_.get(navn) ?? 0)
}

beforeAll(async () => {
  p = await byggPersonaldatabase()
  await settPublisertTil(p, ALT_PUBLISERT)
  for (const funksjon of ['personal', 'personal-gjentakelser']) await p.kall('systemarkitekt', `select public.sett_funksjonsbryter($1, $2, 'på', 'Testmiljø i testen')`, [funksjon, p.S])
  const g = await grunnlag(p, 'arkitektB')
  iDag = g.i_dag
  medarbeidere = g.medarbeidere.map((m) => m.id)
  const flere = { ...(withMultipleStatuses(structuredClone(PILOT)) as unknown as Record<string, unknown>), periodsBridgeDaysOff: true }
  const enkel = { ...(structuredClone(PILOT) as unknown as Record<string, unknown>), periodsBridgeDaysOff: true }
  // Versjon 2 fra i dag: flere statuser samme dag. Versjon 3: lørdag er arbeidsdag, og bare én status per dag.
  // Versjon 4 gjelder fra samme dag som 3, så 3 gjelder aldri. Versjon 5: vanlig uke igjen.
  await nyOppsettversjon(p, () => flere)
  await versjonFra(LORDAG_FRA, { ...enkel, workCalendar: { weekdays: [true, true, true, true, true, false, true], holidays: false } })
  await versjonFra(LORDAG_FRA, { ...enkel, workCalendar: { weekdays: [true, true, true, true, true, true, false], holidays: false } })
  await versjonFra(SISTE_VERSJON_FRA, flere)
  await p.kall('arkitektB', 'select public.personal_sett_vaktplanansvarlig($1, $2, true)', [p.S, p.id('adminB')])
  await fyll(FYLT_FRA, FYLT_TIL)
  await p.db.exec(`set track_functions = 'all'`)
}, 300_000)

afterAll(async () => {
  await p.db.close()
})

describe('personal.oppsettspenn', () => {
  it('gir for hver dato det samme oppsettet som personal.oppsett_for, og statusene som kan stå flere ganger', async () => {
    const { rows } = await p.db.query<{ datoer: string; uten_spenn: string; flere_spenn: string; ulike_regler: string; ulike_flere: string; ulike_krav: string; versjoner: number[]; kan_flere: string }>(
      `with d as (select x::date as dato from generate_series($2::date, $3::date, interval '1 day') x),
            t as (select d.dato, (select count(*) from personal.oppsettspenn($1) v where d.dato >= v.fra and d.dato < v.til) as antall from d),
            s as (select d.dato, v.regler, v.flere from d join personal.oppsettspenn($1) v on d.dato >= v.fra and d.dato < v.til),
            st as (select distinct e ->> 'id' as id from personal.oppsett o cross join jsonb_array_elements(o.regler -> 'statuses') e where o.fagmiljo_id = $1)
       select (select count(*) from d)::text as datoer,
         (select count(*) from t where t.antall = 0)::text as uten_spenn,
         (select count(*) from t where t.antall > 1)::text as flere_spenn,
         (select count(*) from s where s.regler is distinct from personal.regler_for($1, s.dato))::text as ulike_regler,
         (select count(*) from s cross join st
            where (st.id = any (s.flere)) is distinct from personal.kan_kombineres(personal.regler_for($1, s.dato), st.id, st.id))::text as ulike_flere,
         (select count(*) from s where personal.krever_kvalifikasjon(s.regler) is distinct from personal.krever_kvalifikasjon($1, s.dato))::text as ulike_krav,
         (select array_agg(distinct (personal.oppsett_for($1, d.dato)).versjon order by (personal.oppsett_for($1, d.dato)).versjon) from d) as versjoner,
         (select count(*) from s where $4 = any (s.flere))::text as kan_flere`,
      [p.S, addDays(iDag, -500), addDays(iDag, 500), S_ID.meeting],
    )
    const r = rows[0]!
    expect(Number(r.datoer)).toBe(1001)
    expect([r.uten_spenn, r.flere_spenn, r.ulike_regler, r.ulike_flere, r.ulike_krav]).toEqual(['0', '0', '0', '0', '0'])
    // Versjon 1 gjelder også før sin egen dato, og versjon 3 aldri (4 gjelder fra samme dag).
    expect(r.versjoner).toEqual([1, 2, 4, 5])
    // Møte kan stå flere ganger i versjon 2 og 5, ikke i 1 og 4: fra i dag til lørdagsversjonen, og fra den siste versjonen.
    expect(Number(r.kan_flere)).toBe(LORDAG_FRA + (500 - SISTE_VERSJON_FRA + 1))
  })

  it('gir ingen rader for et fagmiljø uten oppsett', async () => {
    const { rows } = await p.db.query<{ n: string }>(`select count(*)::text as n from personal.oppsettspenn(gen_random_uuid())`)
    expect(rows[0]!.n).toBe('0')
  })

  it('kan ikke kalles av innloggede', async () => {
    expect(await p.feilkode('arkitektB', 'select count(*) from personal.oppsettspenn($1)', [p.S])).toBe('42501')
    expect(await p.feilkode('arkitektB', 'select personal.krever_kvalifikasjon($1::jsonb)', ['{}'])).toBe('42501')
  })
})

describe('personal_forlop', () => {
  it('bedømmer et hull etter arbeidskalenderen som gjelder den dagen', async () => {
    const [hvem] = medarbeidere
    // Torsdag–fredag og mandag–tirsdag med Opplæring: to arbeidsdager på hver side av helgen (#951).
    const dager = (torsdag: string) => [torsdag, addDays(torsdag, 1), addDays(torsdag, 4), addDays(torsdag, 5)]
    const vanligUke = torsdagUtenHelligdager(14)
    const lordagsuke = torsdagUtenHelligdager(LORDAG_FRA + 1)
    await registrer(hvem!, S_ID.training, [...dager(vanligUke), ...dager(lordagsuke)])
    const forlop = (await p.kall<Forlop[]>('arkitektB', FORLOP, [p.S, iDag, addDays(iDag, SISTE_VERSJON_FRA - 1)]))
      .filter((f) => f.medarbeider === hvem && f.status === S_ID.training)
      .map((f) => [f.fra, f.til])
    expect(forlop).toEqual([
      // Helgen er fri: ett forløp over den.
      [vanligUke, addDays(vanligUke, 5)],
      // Lørdagen er arbeidsdag og står tom: to forløp.
      [lordagsuke, addDays(lordagsuke, 1)],
      [addDays(lordagsuke, 4), addDays(lordagsuke, 5)],
    ])
  })

  it('slår ikke opp oppsettet flere ganger når det er flere registreringer', async () => {
    const tidsrom = [p.S, iDag, addDays(iDag, 30)]
    const forst = await funksjonskall(() => p.kall('arkitektB', FORLOP, tidsrom))
    // Flere registreringer i dagene funksjonen leser (til seriehorisonten, ett år frem).
    const flere = await fyll(FYLT_TIL + 1, 360)
    const sa = await funksjonskall(() => p.kall('arkitektB', FORLOP, tidsrom))
    expect(flere).toBeGreaterThan(50)
    expect(forst('public.personal_forlop')).toBe(1)
    for (const funksjon of ['personal.oppsett_for', 'personal.regler_for', 'personal.kan_kombineres', 'personal.oppsettspenn', 'personal.kjeden_bindes'])
      expect([funksjon, sa(funksjon)]).toEqual([funksjon, forst(funksjon)])
    expect(sa('personal.oppsettspenn')).toBe(1)
  })
})

describe('personal_kalender', () => {
  it('slår opp bryteren for gjentakelser og kvalifikasjonskravet én gang, uansett antall registreringer', async () => {
    const tidsrom = [p.S, addDays(iDag, FYLT_FRA), addDays(iDag, FYLT_TIL)]
    /** Legger alle registreringene til medarbeideren i tidsrommet i én serie. */
    const iSerie = (medarbeider: string) =>
      p.somServer(async (tx) => {
        const { rows } = await tx.query<{ id: string }>(`insert into personal.statusserier (fagmiljo_id, medarbeider_id, materialisert_til) values ($1, $2, $3) returning id`, [p.S, medarbeider, addDays(iDag, FYLT_TIL)])
        const svar = await tx.query(`update personal.oppforinger set serie = $1 where medarbeider_id = $2 and dato between $3 and $4`, [rows[0]!.id, medarbeider, tidsrom[1], tidsrom[2]])
        return svar.affectedRows ?? 0
      })
    const maal = async (person: string) => {
      let svar!: Awaited<ReturnType<typeof kalender>>
      const kall = await funksjonskall(async () => {
        svar = await p.kall(person, KALENDER, tidsrom)
      })
      return { kall, rader: svar.oppforinger.length, serier: svar.oppforinger.filter((o) => o.serie).length }
    }
    const [a, b, c] = medarbeidere
    const enSerie = await iSerie(a!)
    const forst = { planlegger: await maal('adminB'), kollega: await maal('vanligB') }
    const flereSerier = (await iSerie(b!)) + (await iSerie(c!))
    const sa = { planlegger: await maal('adminB'), kollega: await maal('vanligB') }

    expect(enSerie).toBeGreaterThan(20)
    for (const rolle of ['planlegger', 'kollega'] as const) {
      expect(forst[rolle].serier).toBe(enSerie)
      expect(sa[rolle].serier).toBe(enSerie + flereSerier)
      for (const funksjon of ['intern.funksjon_tilgjengelig', 'personal.oppsett_for', 'personal.regler_for', 'personal.krever_kvalifikasjon', 'personal.oppsettspenn'])
        expect([rolle, funksjon, sa[rolle].kall(funksjon)]).toEqual([rolle, funksjon, forst[rolle].kall(funksjon)])
    }
    // Rollene med innsyn i kvalifikasjonene får ikke kravet regnet; de andre får det per oppsettversjon.
    expect(sa.planlegger.kall('personal.krever_kvalifikasjon')).toBe(0)
    expect(sa.planlegger.kall('personal.oppsettspenn')).toBe(0)
    expect(sa.kollega.kall('personal.oppsettspenn')).toBe(1)
    expect(sa.kollega.kall('personal.krever_kvalifikasjon')).toBe(4)
  })

  it('gir de samme registreringene til rollene med og uten innsyn, bortsett fra fritaket og «ukvalifisert»', async () => {
    const svar = async (person: string) =>
      (await kalender(p, person, addDays(iDag, FYLT_FRA), addDays(iDag, FYLT_TIL))).oppforinger.map(({ fritak: _f, fritak_revisjon: _r, ukvalifisert: _u, ...felles }) => felles)
    const planlegger = await svar('adminB')
    expect(planlegger.length).toBeGreaterThan(100)
    expect(await svar('vanligB')).toEqual(planlegger)
    // Rollene er forskjellige, og fritaket følger myndigheten som før.
    const rader = async (person: string) => (await kalender(p, person, addDays(iDag, FYLT_FRA), addDays(iDag, FYLT_TIL))).oppforinger
    const roller = await Promise.all(['arkitektB', 'adminB', 'vanligB'].map(async (person) => (await grunnlag(p, person)).rolle))
    expect(roller).toEqual(['localAdmin', 'planner', 'reader'])
    expect((await rader('arkitektB')).every((o) => 'fritak' in o)).toBe(true)
    expect((await rader('adminB')).some((o) => 'fritak' in o)).toBe(false)
    expect((await rader('vanligB')).some((o) => 'fritak' in o)).toBe(false)
  })
})
