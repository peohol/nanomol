/**
 * Felles oppsett for testene av personalkalenderens database (P2b, #616,
 * docs/personal-database.md): testdatabasen bygd av alle migrasjonene,
 * persongalleriet og et syntetisk Sandkasse, der migrasjonen
 * `*_personal_utproving.sql` kjøres slik den kjøres i produksjonen.
 *
 * Sandkasse (S) er testmiljø med funksjonen `personal` på `utprøving`:
 *
 * | Person | I S | Rollen i kalenderen |
 * | --- | --- | --- |
 * | arkitektB | systemarkitekt, medlem og lokal administrator | localAdmin (B2) |
 * | systemarkitekt | systemarkitekt og medlem, ikke administrator | reader |
 * | vanligB | vanlig medlem | ingen (utprøving), reader når funksjonen er på |
 * | adminB | vanlig medlem | ingen (utprøving), reader når funksjonen er på |
 * | vanligA, adminA, … | ikke medlem | ingen |
 *
 * Alle medarbeiderne i kalenderen er syntetiske (K-SKJ-9).
 */
import { defaultRuleSet, EXEMPT_SINCE_B24, STATUS_IDS } from '@delt/personal/catalog'
import type { PlannerState, RuleSet, StatusDefinition } from '@delt/personal/types'
import type { PGlite, Transaction } from '@electric-sql/pglite'
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { byggPersongalleri, opprettFagmiljo, opprettMedlem, type Person, type Persongalleri } from '../hjelp/persongalleri'
import { feilFra, nyDatabase, opprettBruker, som } from '../hjelp/testdatabase'
import type { Fordelingsoppsett } from '../../personal/fordeling/endepunkt'

const MIGRASJONER = resolve(__dirname, '../../../supabase/migrations')

/** Pilotoppsettet uten versjon og gyldighetsdato, slik `personal_lagre_oppsett` tar imot det. */
export const PILOT: Omit<RuleSet, 'version' | 'effectiveFrom'> = (() => {
  const { version: _v, effectiveFrom: _e, ...regler } = defaultRuleSet()
  return regler
})()

/** ID-ene til Møte og svarene på vaktvalget (#878). */
export const MOTE_IDER: ReadonlySet<string> = new Set([STATUS_IDS.meeting, STATUS_IDS.meetingDuty2, STATUS_IDS.meetingDuty])

/** Katalogen uten Møte, som oppsettene før `*_personal_mote_vaktvalg.sql` (#878). */
export function utenMote<T extends StatusDefinition>(statuser: readonly T[]): T[] {
  return statuser.filter((s) => !MOTE_IDER.has(s.id))
}

/**
 * Et oppsett slik migrasjonene før fraværsperiodene la det inn (#843): uten
 * valget om ubestemt tid (`indefinite`, før #860 `period`) på statusene.
 */
export function utenPerioder<T extends { statuses: StatusDefinition[] }>(regler: T): T {
  return { ...regler, statuses: regler.statuses.map(({ indefinite: _u, ...s }) => s) }
}

/**
 * Et oppsett slik migrasjonene før `*_personal_vaktfritak_b24.sql` la det inn:
 * uten vaktfritak på Forskning, Undervisning og Ønske om fri (B24, Peder
 * 21.12.2026).
 */
export function utenB24<T extends { statuses: StatusDefinition[] }>(regler: T): T {
  return { ...regler, statuses: regler.statuses.map(({ dutyExemption, ...s }) => (EXEMPT_SINCE_B24.includes(s.id) || !dutyExemption ? s : { ...s, dutyExemption })) }
}

/**
 * Et oppsett slik migrasjonene før `*_personal_vaktforesporsler_skjerming.sql`
 * la det inn: uten valget «Skjerm fra vaktforespørsler» (#1242).
 */
export function utenSkjerming<T extends { statuses: StatusDefinition[] }>(regler: T): T {
  return { ...regler, statuses: regler.statuses.map(({ shieldsFromRequests: _s, ...s }) => s) }
}

/**
 * Pilotoppsettet slik `*_personal_utproving.sql` la det inn i Sandkasse: med
 * det felles skjoldet på Vakt 1 og Vakt 2, som `*_personal_egne_statuser.sql`
 * erstatter med hvert sitt (`shield-1`, `shield-2`, som domenet), uten
 * Møte, som `*_personal_mote_vaktvalg.sql` legger til (#878), uten B24 og
 * uten skjermingen fra vaktforespørsler (#1242).
 */
export const PILOT_I_UTPROVINGEN: Omit<RuleSet, 'version' | 'effectiveFrom'> = utenSkjerming(utenB24(utenPerioder({
  ...PILOT,
  statuses: utenMote(PILOT.statuses).map((s) => (s.id === STATUS_IDS.duty1 || s.id === STATUS_IDS.duty2 ? { ...s, icon: 'shield' } : s)),
})))


/** Feilen databasen ga, med SQLSTATE-koden. */
export type Databasefeil = NonNullable<Awaited<ReturnType<typeof feilFra>>>

/** Innholdet i migrasjonen som slutter med `navn`. */
export function migrasjon(navn: string): string {
  const fil = readdirSync(MIGRASJONER).find((f) => f.endsWith(`_${navn}.sql`))
  if (!fil) throw new Error(`Fant ikke migrasjonen ${navn}`)
  return readFileSync(resolve(MIGRASJONER, fil), 'utf8')
}

export interface Personaldatabase {
  db: PGlite
  galleri: Persongalleri
  /** Sandkasse, testmiljøet. */
  S: string
  /** ID-en til en person i galleriet, eller ID-en selv. */
  id: (person: Person | string) => string
  /** Kaller SQL som personen og gir den første verdien i den første raden. */
  kall: <R = unknown>(person: Person | string, sql: string, parametre?: unknown[]) => Promise<R>
  /** SQLSTATE for kallet, eller null når det gikk bra. */
  feilkode: (person: Person | string, sql: string, parametre?: unknown[]) => Promise<string | null>
  /** Feilen kallet ga, eller null. */
  feil: (person: Person | string, sql: string, parametre?: unknown[]) => Promise<Databasefeil | null>
  /** Som superbruker (serveren eller en migrasjon), med begrunnelsen tilgangsloggen krever. */
  somServer: <R>(arbeid: (tx: Transaction) => Promise<R>) => Promise<R>
  /** Som `kall`, men rullet tilbake etterpå: svaret eller feilen, uten at noe lagres. */
  prov: <R = unknown>(person: Person | string, sql: string, parametre?: unknown[]) => Promise<{ ok: R } | { feil: Databasefeil }>
}

/** Kastes for å rulle tilbake en transaksjon i `prov`. */
class Tilbake extends Error {}

/** Bygger databasen med galleriet og Sandkasse. */
export async function byggPersonaldatabase(): Promise<Personaldatabase> {
  const db = await nyDatabase()
  const galleri = await byggPersongalleri(db)
  const id = (person: Person | string) => (person in galleri.id ? galleri.id[person as Person] : person)
  const somServer = <R>(arbeid: (tx: Transaction) => Promise<R>) =>
    db.transaction(async (tx) => {
      await tx.query(`select set_config('ousfar.tilgangsgrunn', 'Test: personalkalenderen (syntetisk)', true)`)
      return arbeid(tx)
    })
  const kall = <R = unknown>(person: Person | string, sql: string, parametre: unknown[] = []) =>
    som(db, id(person), async (tx) => {
      const rad = (await tx.query<Record<string, R>>(sql, parametre)).rows[0]
      return rad ? Object.values(rad)[0]! : (null as R)
    })
  const feil = (person: Person | string, sql: string, parametre: unknown[] = []) => feilFra(() => kall(person, sql, parametre))
  const feilkode = async (person: Person | string, sql: string, parametre: unknown[] = []) => (await feil(person, sql, parametre))?.code ?? null
  const prov = async <R = unknown>(person: Person | string, sql: string, parametre: unknown[] = []) => {
    let svar: { ok: R } | { feil: Databasefeil } | undefined
    try {
      await som(db, id(person), async (tx) => {
        try {
          const rad = (await tx.query<Record<string, R>>(sql, parametre)).rows[0]
          svar = { ok: rad ? Object.values(rad)[0]! : (null as R) }
        } catch (e) {
          svar = { feil: e as Databasefeil }
        }
        throw new Tilbake()
      })
    } catch (e) {
      if (!(e instanceof Tilbake)) throw e
    }
    return svar!
  }

  const S = await opprettFagmiljo(db, { nokkel: 'sandkasse', navn: 'Sandkasse', administrator: galleri.id.arkitektB })
  for (const p of ['systemarkitekt', 'vanligB', 'adminB'] as const) await opprettMedlem(db, galleri.id[p], S)
  await som(db, galleri.id.systemarkitekt, (tx) => tx.query(`select public.sett_testmiljo($1, true, 'Sandkasse er testmiljø i testen')`, [S]))
  await somServer((tx) => tx.exec(migrasjon('personal_utproving')))
  await somServer((tx) => tx.exec(migrasjon('personal_gjentakelse_utproving')))
  await somServer((tx) => tx.exec(migrasjon('personal_kalenderabonnement_utproving')))
  await somServer((tx) => tx.exec(migrasjon('personal_vaktforesporsler_utproving')))
  return { db, galleri, S, id, kall, feilkode, feil, somServer, prov }
}

/**
 * Et syntetisk fagmiljø som ikke er testmiljø, med en syntetisk godkjenning,
 * funksjonen på og pilotoppsettet. Medlemmene (navnet i testen og fornavnet)
 * er medarbeiderne (P2c); `administrator` er lokal administrator, og
 * `planleggere` blir vaktplanansvarlige. Gir fagmiljøet og kontoene.
 */
export async function syntetiskFagmiljo<N extends string>(
  p: Personaldatabase,
  { nokkel, navn, administrator, medlemmer, planleggere = [] }: { nokkel: string; navn: string; administrator: NoInfer<N>; medlemmer: Record<N, string>; planleggere?: NoInfer<N>[] },
): Promise<{ id: string; konto: Record<N, string> }> {
  const konto = {} as Record<N, string>
  for (const k of Object.keys(medlemmer) as N[])
    konto[k] = await opprettBruker(p.db, { brukernavn: `test.${k.toLowerCase()}`, fornavn: medlemmer[k], etternavn: 'Testesen', rolle: 'user' })
  const id = await opprettFagmiljo(p.db, { nokkel, navn, administrator: konto[administrator] })
  for (const k of Object.keys(medlemmer) as N[]) if (k !== administrator) await opprettMedlem(p.db, konto[k], id, { primaer: true })
  await p.somServer((tx) =>
    tx.query(`insert into public.funksjonsgodkjenninger (funksjon, fagmiljo_id, grunnlag) values ('personal', $1, 'Syntetisk godkjenning i testen')`, [id]),
  )
  await p.kall('systemarkitekt', `select public.sett_funksjonsbryter('personal', $1, 'på', 'Syntetisk fagmiljø i testen')`, [id])
  await p.kall(konto[administrator], 'select public.personal_lagre_oppsett($1, $2, null)', [
    id,
    JSON.stringify({ enhet: { timeZone: 'Europe/Oslo', workYearStartMonth: 1, hideWeekendsByDefault: false }, regler: PILOT }),
  ])
  for (const k of planleggere) await p.kall(konto[administrator], 'select public.personal_sett_vaktplanansvarlig($1, $2, true)', [id, konto[k]])
  return { id, konto }
}

/**
 * Kaller SQL som tjenesterollen, slik serverendepunktet gjør med den hemmelige
 * nøkkelen (P4c): uten innlogget bruker. Gir den første verdien i den første
 * raden.
 */
export const somTjenesten = <R = unknown>(p: Personaldatabase, sql: string, parametre: unknown[] = []) =>
  p.db.transaction(async (tx) => {
    await tx.query(`select set_config('role', 'service_role', true)`)
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ role: 'service_role' })])
    const rad = (await tx.query<Record<string, R>>(sql, parametre)).rows[0]
    return rad ? Object.values(rad)[0]! : (null as R)
  })

/** Parameterne til `public.<funksjon>` som er PostgreSQL-lister, med typen (navn → `date[]` o.l.). */
const listetyper = new WeakMap<Personaldatabase, Map<string, Promise<Map<string, string>>>>()
function listeparametre(p: Personaldatabase, funksjon: string): Promise<Map<string, string>> {
  const kjente = listetyper.get(p) ?? new Map<string, Promise<Map<string, string>>>()
  listetyper.set(p, kjente)
  let svar = kjente.get(funksjon)
  if (!svar) {
    svar = p.db
      .query<{ navn: string; type: string }>(
        `select a.navn, format_type(a.type, null) as type
           from pg_proc f, unnest(f.proargnames, f.proargtypes::oid[]) as a(navn, type)
          where f.pronamespace = 'public'::regnamespace and f.proname = $1 and a.type in (select oid from pg_type where typcategory = 'A')`,
        [funksjon],
      )
      .then((r) => new Map(r.rows.map((x) => [x.navn, x.type])))
    kjente.set(funksjon, svar)
  }
  return svar
}

/** Den som kaller gjennom `rpcSom`: en person, eller tjenesterollen. */
export const TJENESTEROLLEN = Symbol('tjenesterollen')

/**
 * Et kall til `public.<funksjon>` med navngitte argumenter, slik supabase-js
 * gjør det gjennom PostgREST (`rpc`), med svaret eller feilen på samme form:
 * som personen, eller som tjenesterollen.
 */
export const rpcSom =
  (p: Personaldatabase, kaller: Person | string | typeof TJENESTEROLLEN) =>
  async (
    funksjon: string,
    argumenter: Record<string, unknown>,
  ): Promise<{ data: unknown; error: { code?: string; message: string; details?: string } | null }> => {
    const navn = Object.keys(argumenter)
    const lister = Object.values(argumenter).some(Array.isArray) ? await listeparametre(p, funksjon) : new Map<string, string>()
    // En JSON-liste til en parameter med en PostgreSQL-liste (`date[]` o.l.) blir en slik liste, som i PostgREST.
    const verdi = (n: string, i: number) =>
      Array.isArray(argumenter[n]) && lister.has(n) ? `array(select jsonb_array_elements_text($${i + 1}::jsonb))::${lister.get(n)}` : `$${i + 1}`
    const sql = `select public.${funksjon}(${navn.map((n, i) => `${n} => ${verdi(n, i)}`).join(', ')})`
    const verdier = navn.map((n) => (argumenter[n] !== null && typeof argumenter[n] === 'object' ? JSON.stringify(argumenter[n]) : argumenter[n]))
    try {
      return { data: kaller === TJENESTEROLLEN ? await somTjenesten(p, sql, verdier) : await p.kall(kaller, sql, verdier), error: null }
    } catch (e) {
      const f = e as { code?: string; message?: string; detail?: string }
      return { data: null, error: { code: f.code, message: f.message ?? '', details: f.detail } }
    }
  }

/** Det oppdiktede tokenet til en person, for `fordelingsoppsett`. */
export const testtoken = (person: Person | string) => `test:${person}`

/**
 * Serverendepunktet for forslaget (`behandleFordeling`) mot testdatabasen:
 * Supabase Auth er byttet ut med `testtoken`, og kallene går som PostgREST
 * ville gjort dem, som den innloggede eller som tjenesterollen. `forKall`
 * kjøres før hvert kall med tjenesterollen.
 */
export const fordelingsoppsett = (p: Personaldatabase, forKall: (funksjon: string) => Promise<void> = async () => {}): Fordelingsoppsett => ({
  innlogget: async (t) => (t.startsWith('test:') ? p.id(t.slice(5)) : null),
  somBruker: (t) => rpcSom(p, t.slice(5)),
  tjeneste: () => {
    const rpc = rpcSom(p, TJENESTEROLLEN)
    return async (funksjon, argumenter) => {
      await forKall(funksjon)
      return rpc(funksjon, argumenter)
    }
  },
})

/**
 * Publiserer kladden i `fagmiljo` som `person`, og bekrefter de udekkede
 * plassene databasen fant (`PT428`). Svaret fra publiseringen, eller feilen.
 */
export async function publiserKladden(p: Personaldatabase, person: Person | string = 'adminB', fagmiljo = p.S): Promise<unknown> {
  const revisjon = (await p.kall<{ kladd: { revisjon: number } | null }>(person, 'select public.personal_kladd($1)', [fagmiljo])).kladd?.revisjon ?? null
  const forsok = (udekket: number) => p.kall(person, 'select public.personal_publiser_kladd($1, $2, $3)', [fagmiljo, revisjon, udekket]).catch((e: Databasefeil) => e)
  const r = await forsok(0)
  const f = r as Partial<Databasefeil>
  return f.code === 'PT428' ? forsok((JSON.parse(f.detail!) as { udekket: number }).udekket) : r
}

/** Så langt frem publisert omfang kan stå: alle vaktene i testen er publisert. */
export const ALT_PUBLISERT = '2099-12-31'

/**
 * Publisert omfang som publiseringen setter det (P4, `personal.vaktplaner`):
 * en fordelt vakt fra i dag kan bare stå i den operative planen til og med
 * datoen. Testene fra før kladden (P2–P3) publiserer alt.
 */
export const settPublisertTil = (p: Personaldatabase, dato: string | null, fagmiljo = p.S) =>
  p.somServer((tx) =>
    tx.query(
      `insert into personal.vaktplaner (fagmiljo_id, publisert_til) values ($1, $2)
       on conflict (fagmiljo_id) do update set publisert_til = excluded.publisert_til`,
      [fagmiljo, dato],
    ),
  )

/** Gir fagmiljøet en ny versjon av oppsettet fra i dag med `endre` (rett i databasen, som en migrasjon). */
export const nyOppsettversjon = (p: Personaldatabase, endre: (r: Record<string, unknown>) => Record<string, unknown>, fagmiljo = p.S) =>
  p.somServer(async (tx) => {
    const { rows } = await tx.query<{ regler: Record<string, unknown> }>('select regler from personal.oppsett where fagmiljo_id = $1 order by versjon desc limit 1', [fagmiljo])
    await tx.query(
      `insert into personal.oppsett (fagmiljo_id, versjon, gjelder_fra, tidssone, arbeidsaar_start, skjul_helg, regler)
       select fagmiljo_id, versjon + 1, greatest(personal.i_dag(fagmiljo_id), gjelder_fra), tidssone, arbeidsaar_start, skjul_helg, $2
       from personal.oppsett where fagmiljo_id = $1 order by versjon desc limit 1`,
      [fagmiljo, JSON.stringify(endre(rows[0]!.regler))],
    )
  })

/** Grunnlaget for kalenderen slik personen får det (`public.personal_grunnlag`). */
export interface Grunnlag {
  rolle: string
  i_dag: string
  /** Publisert omfang (P4): vaktene er publisert til og med datoen. */
  publisertTil: string | null
  enhet: { id: string; name: string; timeZone: string; workYearStartMonth: number; hideWeekendsByDefault: boolean } | null
  regelsett: ({ version: number; effectiveFrom: string } & Record<string, unknown>)[]
  kategorier: { id: string; name: string; short: string }[]
  medarbeidere: {
    id: string
    navn: string
    stilling: string | null
    syntetisk: boolean
    aktiv_fra: string
    aktiv_til: string | null
    kvalifikasjoner?: { status: string; fra: string; til: string | null }[]
  }[]
  vaktplanansvarlige: { bruker: string; navn: string; fra: string }[]
  /** Den innloggede er ferieansvarlig (#1041). */
  ferieansvarlig: boolean
}

export const grunnlag = (p: Personaldatabase, person: Person | string, fagmiljo = p.S) =>
  p.kall<Grunnlag>(person, 'select public.personal_grunnlag($1)', [fagmiljo])

/** En kalenderoppføring slik `public.personal_kalender` gir den. */
export interface Oppforing {
  id: string
  medarbeider: string
  dato: string
  status: string
  tid?: { start: number; end: number }
  merknad?: string
  laast?: true
  regelversjon: number
  revisjon: number
  fritak?: boolean
  fritak_revisjon?: number
  /** Serien registreringen er en forekomst av. */
  serie?: string
  /** Aktiviteten statusen kommer fra. */
  aktivitet?: string
  /** Forekomsten av en aktivitet (`<rot>:<opprinnelig dato>`) den egne registreringen overstyrer statusen fra (#1106). */
  overstyrer?: string
  /** Bare for roller uten innsyn i kvalifikasjonene: medarbeideren er ikke kvalifisert for statusen dagen (P7b). */
  ukvalifisert?: true
}

export const kalender = (p: Personaldatabase, person: Person | string, fra: string, til: string, fagmiljo = p.S) =>
  p.kall<{ fra: string; til: string; oppforinger: Oppforing[] }>(person, 'select public.personal_kalender($1, $2, $3)', [fagmiljo, fra, til])

/** Kalenderen som domenets tilstand (`PlannerState`), slik appen vil bygge den. */
export function tilstand(g: Grunnlag, oppforinger: readonly Oppforing[]): PlannerState {
  const [rules, ...eldre] = [...g.regelsett].reverse() as unknown as RuleSet[]
  return {
    unit: g.enhet!,
    categories: g.kategorier,
    people: g.medarbeidere.map((m) => ({
      id: m.id,
      name: m.navn,
      categoryId: m.stilling ?? '',
      qualifications: (m.kvalifikasjoner ?? []).filter((k) => k.fra <= g.i_dag && (k.til === null || k.til >= g.i_dag)).map((k) => k.status),
      active: true,
    })),
    rules: rules!,
    ruleVersions: eldre.reverse(),
    ruleVersionSeq: rules!.version,
    peopleFrom: '2000-01-01',
    peopleHistory: [],
    ...(g.publisertTil ? { publishedThrough: g.publisertTil } : {}),
    entries: oppforinger.map((o) => ({
      id: o.id,
      personId: o.medarbeider,
      date: o.dato,
      statusId: o.status,
      ...(o.tid ? { time: o.tid } : {}),
      ...(o.merknad ? { note: o.merknad } : {}),
      ruleVersion: o.regelversjon,
      ...(o.laast ? { locked: true } : {}),
      ...(o.fritak ? { exempt: true } : {}),
      // Som klienten (`lesOppforing`): forekomsten av en serie og en aktivitet.
      ...(o.serie ? { series: o.serie } : {}),
      ...(o.aktivitet ? { activity: o.aktivitet } : {}),
      ...(o.overstyrer ? { overrides: o.overstyrer } : {}),
    })),
    dutyShares: {},
  }
}
