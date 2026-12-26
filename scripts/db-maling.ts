/**
 * Skånsom måling av produksjonsdatabasen (docs/db-maling.md):
 *
 *   npm run db:maling -- maling              # legger én måling til historikken i driftslageret
 *   npm run db:maling -- rapport             # skriver sammenligningen i Markdown
 *
 * Historikken ligger komprimert i `intern.driftsfiler` (`src/drift/driftslager.ts`).
 * `--historikk <fil.jsonl>` kan gis flere ganger til begge: `maling` tar
 * målingene i filene inn i historikken, `rapport` tar dem med i rapporten.
 *
 * En måling henter maskinens metrikker én gang, gjør to små skrivebeskyttede
 * spørringer (statistikktabellene og loggen etter de planlagte jobbene) og tre
 * små spørringer mot loggene (som ikke går mot databasen). Trafikken telles fra der forrige måling i historikken sluttet,
 * høyst 24 timer tilbake (grensen i logg-API-et), og fram til ti minutter før
 * nå, fordi loggene kommer fram med litt forsinkelse. Én gang i døgnet leses
 * også fordelingen av plassen. Den belaster ikke appen. Det eneste den skriver, er
 * historikken og, når noe er galt med plassen eller disken, et varsel i bjella
 * til systemarkitektene (`src/drift/databaseplass.ts`).
 *
 * Trenger `SUPABASE_ACCESS_TOKEN` (Management API). `SUPABASE_PROJECT_REF`
 * velger et annet prosjekt enn produksjonen.
 */
import { existsSync, readFileSync } from 'node:fs'
import { gunzipSync, gzipSync } from 'node:zlib'
import { driftsvarsler, FORDELING_SQL, nyeVarsler, trengerFordeling, varselSql, type Plassfordeling } from '../src/drift/databaseplass'
import {
  beregningsstorrelse,
  fraMetrikker,
  lesHistorikk,
  lesMetrikker,
  perioder,
  rapport,
  skrivHistorikk,
  slaSammen,
  type Funksjonsteller,
  type Jobbteller,
  type Maling,
  type Rpctrafikk,
  type Trafikk,
} from '../src/drift/dbmaling'
import { lesDriftsfil, skrivDriftsfil } from '../src/drift/driftslager'
import { hent, management, PROSJEKT, sql } from '../src/drift/managementApi'

const REF = PROSJEKT
const STANDARDVINDU_TIMER = 3
const MAKS_VINDU_TIMER = 24
const LOGGFORSINKELSE_MIN = 10
const HISTORIKKFIL = 'db-malinger.jsonl.gz'
/** Så lenge en måling står i historikken. Rapporten bruker sju døgn om gangen; fire måneder holder til å sammenligne faser. */
const BEVARES_DOGN = 120

function stopp(melding: string): never {
  console.error(melding)
  process.exit(1)
}

/** ClickHouse-spørring mot loggene i tidsrommet. */
async function logger<T>(sporring: string, fra: string, til: string): Promise<T[]> {
  const q = new URLSearchParams({ sql: sporring, iso_timestamp_start: fra, iso_timestamp_end: til })
  const svar = await management<{ result?: T[]; error?: unknown }>(`/analytics/endpoints/logs?${q}`)
  if (svar.error || !svar.result) throw new Error(`Loggspørringen feilet: ${JSON.stringify(svar.error).slice(0, 300)}`)
  return svar.result
}

async function metrikker() {
  const nokler = await management<{ type: string; api_key?: string }[]>('/api-keys?reveal=true')
  const nokkel = nokler.find((n) => n.type === 'secret')?.api_key
  if (!nokkel) throw new Error('Fant ingen hemmelig API-nøkkel for metrikkene.')
  if (process.env.GITHUB_ACTIONS) console.log(`::add-mask::${nokkel}`)
  const svar = await hent(`https://${REF}.supabase.co/customer/v1/privileged/metrics`, {
    headers: { Authorization: `Basic ${Buffer.from(`service_role:${nokkel}`).toString('base64')}` },
  })
  if (!svar.ok) throw new Error(`Metrikkene svarte ${svar.status}.`)
  return fraMetrikker(lesMetrikker(await svar.text()))
}

const STATUS = "toInt32OrZero(log_attributes['response.status_code'])"
const STI = "log_attributes['request.path']"
const AGENT = "log_attributes['request.headers.user_agent']"
const SVARTID = "toFloat64OrZero(log_attributes['response.origin_time'])"
// Målingens eget kall til metrikkene går også gjennom API-et; det telles ikke.
const API_KALL = `source = 'edge_logs' and ${STI} not like '/customer/%'`

async function trafikk(fra: string, til: string): Promise<Trafikk> {
  const [[sum], rpc, [avbrudd]] = await Promise.all([
    logger<{ kall: number; feil5xx: number; automatisert: number }>(
      `select count() kall, countIf(${STATUS} >= 500) feil5xx,
         countIf(match(${AGENT}, '(?i)headless|playwright')) automatisert
       from logs where ${API_KALL}`,
      fra,
      til,
    ),
    logger<{ f: string; kall: number; feil5xx: number; p50: number; p95: number }>(
      `select extract(${STI}, '/rpc/([a-z0-9_]+)') f, count() kall, countIf(${STATUS} >= 500) feil5xx,
         round(quantile(0.5)(${SVARTID})) p50, round(quantile(0.95)(${SVARTID})) p95
       from logs where ${API_KALL} and ${STI} like '/rest/v1/rpc/%' group by f`,
      fra,
      til,
    ),
    logger<{ n: number }>(`select count() n from logs where source = 'postgres_logs' and event_message like '%statement timeout%'`, fra, til),
  ])
  const perRpc: Record<string, Rpctrafikk> = {}
  for (const r of rpc) if (r.f) perRpc[r.f] = { kall: Number(r.kall), feil5xx: Number(r.feil5xx), p50Ms: Number(r.p50), p95Ms: Number(r.p95) }
  return {
    fra,
    til,
    kall: Number(sum?.kall ?? 0),
    feil5xx: Number(sum?.feil5xx ?? 0),
    automatisert: Number(sum?.automatisert ?? 0),
    tidsavbrudd: Number(avbrudd?.n ?? 0),
    rpc: perRpc,
  }
}

interface Databasetall {
  db_bytes: string
  sist_migrering: string | null
  statistikk_fra: string | null
  tilkoblinger: string | null
  funksjoner: Record<string, Funksjonsteller> | null
}

async function databasetall(): Promise<Databasetall> {
  // Bare katalog- og statistikkvisninger; ingen tabeller leses.
  const [rad] = await sql<Databasetall>(`
    select
      (select sum(pg_database_size(datname)) from pg_database)::text db_bytes,
      (select max(version) from supabase_migrations.schema_migrations) sist_migrering,
      (select stats_reset from extensions.pg_stat_statements_info)::text statistikk_fra,
      (select sessions from pg_stat_database where datname = current_database())::text tilkoblinger,
      (select json_object_agg(f, json_build_object('kall', kall, 'totalMs', round(ms::numeric, 1), 'tempBlokker', temp,
                'minMs', round(min_ms::numeric, 1), 'maksMs', round(maks_ms::numeric, 1), 'kvadratsumMs', round(kvadratsum::numeric, 3), 'buffere', buffere))
         from (select substring(query from '"public"\\."(\\w+)"\\(') f, sum(calls) kall, sum(total_exec_time) ms, sum(temp_blks_written) temp,
                      min(min_exec_time) min_ms, max(max_exec_time) maks_ms,
                      -- Kvadratsummen av kalltidene, regnet tilbake fra snitt og standardavvik per setning.
                      sum(calls * (stddev_exec_time ^ 2 + mean_exec_time ^ 2)) kvadratsum,
                      sum(shared_blks_hit + shared_blks_read) buffere
                 from extensions.pg_stat_statements where query like 'WITH pgrst_source%' group by 1) x
        where f is not null) funksjoner`)
  if (!rad) throw new Error('Databasespørringen ga ingen rad.')
  return rad
}

/** De planlagte jobbene og loggen etter dem; ingenting når prosjektet ikke har pg_cron. */
async function jobber(): Promise<Record<string, Jobbteller> | undefined> {
  const dogn = (felt: string, vilkar = 'true') => `count(*) filter (where ${vilkar} and r.start_time > now() - interval '${felt}')`
  try {
    const [rad] = await sql<{ jobber: Record<string, Jobbteller> | null }>(`
      select json_object_agg(j.jobname, json_build_object(
               'plan', j.schedule, 'aktiv', j.active, 'kjoringer', d.kjoringer, 'feilet', d.feilet, 'feilet30', d.feilet30,
               'maksS', d.maks_s, 'sisteFeil', d.siste_feil)) jobber
      from cron.job j
      cross join lateral (
        select ${dogn('1 day')} kjoringer, ${dogn('1 day', "r.status = 'failed'")} feilet, ${dogn('30 days', "r.status = 'failed'")} feilet30,
               round(max(extract(epoch from r.end_time - r.start_time)) filter (where r.start_time > now() - interval '1 day')::numeric, 1) maks_s,
               max(r.start_time) filter (where r.status = 'failed') siste_feil
        from cron.job_run_details r where r.jobid = j.jobid
      ) d`)
    return rad?.jobber ?? undefined
  } catch (feil) {
    // Uten pg_cron finnes ikke tabellene. Målingen skal ikke stoppe av det, men si fra, så avsnittet ikke blir borte i stillhet.
    console.warn(`Fikk ikke lest de planlagte jobbene, så målingen lagres uten dem: ${feil instanceof Error ? feil.message : String(feil)}`)
    return undefined
  }
}

/** Fordelingen av plassen; ingenting når den ikke lar seg lese, for målingen skal ikke stoppe av det. */
async function fordeling(): Promise<Plassfordeling | undefined> {
  try {
    return (await sql<Plassfordeling>(FORDELING_SQL))[0]
  } catch (feil) {
    console.warn(`Fikk ikke lest fordelingen av plassen, så målingen lagres uten den: ${feilmelding(feil)}`)
    return undefined
  }
}

/** Varsler systemarkitektene om det som er nytt, og fører i målingen hva som ble sendt. Gir feilen når et varsel ikke gikk. */
async function varsle(historikk: readonly Maling[], maling: Maling): Promise<{ alvorlig: boolean; feil: string | null }> {
  const alle = [...historikk, maling]
  const nye = nyeVarsler(driftsvarsler(alle, perioder(alle)), historikk, new Date(maling.tid))
  const sendt: string[] = []
  let feil: string | null = null
  for (const v of nye) {
    try {
      await sql(varselSql(v), { skriver: true })
      sendt.push(v.nokkel)
    } catch (f) {
      feil = feilmelding(f)
    }
  }
  if (sendt.length) maling.varslet = sendt
  return { alvorlig: nye.some((v) => v.alvorlig && sendt.includes(v.nokkel)), feil }
}

/** Historikken i driftslageret; `null` når den ikke finnes ennå. */
async function lagret(): Promise<Maling[] | null> {
  const fil = await lesDriftsfil(HISTORIKKFIL)
  return fil === null ? null : lesHistorikk(gunzipSync(fil).toString('utf8'))
}

/** Målingene i historikkfilene som er gitt med `--historikk`. */
function fraFiler(filer: readonly string[]): Maling[] {
  return filer.flatMap((f) => (existsSync(f) ? lesHistorikk(readFileSync(f, 'utf8')) : []))
}

async function mal(filer: readonly string[]) {
  const forrigeHistorikk = await lagret()
  const historikk = slaSammen(forrigeHistorikk ?? [], fraFiler(filer))
  const naa = new Date()
  // Loggene kommer fram med noen minutters forsinkelse, så trafikkvinduet slutter litt før nå
  // og begynner der forrige måling sluttet, slik at ingen kall telles to ganger eller faller ut.
  const til = new Date(naa.getTime() - LOGGFORSINKELSE_MIN * 60_000)
  const forrige = historikk.map((m) => Date.parse(m.trafikk.til)).sort((a, b) => b - a)[0]
  const tidligst = til.getTime() - MAKS_VINDU_TIMER * 3600_000
  const fra = new Date(forrige && forrige > tidligst && forrige < til.getTime() ? forrige : til.getTime() - STANDARDVINDU_TIMER * 3600_000)
  const [maskin, tillegg, db, api, planlagte, plass] = await Promise.all([
    metrikker(),
    management<unknown>('/billing/addons'),
    databasetall(),
    trafikk(fra.toISOString(), til.toISOString()),
    jobber(),
    trengerFordeling(historikk, naa) ? fordeling() : undefined,
  ])
  const funksjoner: Record<string, Funksjonsteller> = {}
  for (const [navn, f] of Object.entries(db.funksjoner ?? {})) {
    funksjoner[navn] = {
      kall: Number(f.kall),
      totalMs: Number(f.totalMs),
      tempBlokker: Number(f.tempBlokker),
      minMs: Number(f.minMs),
      maksMs: Number(f.maksMs),
      kvadratsumMs: Number(f.kvadratsumMs),
      buffere: Number(f.buffere),
    }
  }
  const maling: Maling = {
    versjon: 1,
    tid: naa.toISOString(),
    oppstart: maskin.oppstart,
    kapasitet: { beregning: beregningsstorrelse(tillegg), minneMB: maskin.minneMB },
    sistMigrering: db.sist_migrering,
    databaseMB: Math.round(Number(db.db_bytes) / 1e5) / 10,
    minne: maskin.minne,
    teller: { ...maskin.teller, ...(db.tilkoblinger === null ? {} : { tilkoblinger: Number(db.tilkoblinger) }) },
    statistikkFra: db.statistikk_fra,
    funksjoner,
    ...(planlagte ? { jobber: planlagte } : {}),
    trafikk: api,
    ...(plass ? { plass } : {}),
  }
  const varsling = await varsle(historikk, maling)
  const eldst = naa.getTime() - BEVARES_DOGN * 86_400_000
  const ny = slaSammen(historikk, [maling]).filter((m) => Date.parse(m.tid) >= eldst)
  // En ny fil lages uten å kunne overskrive en som finnes (`driftslager.ts`).
  await skrivDriftsfil(HISTORIKKFIL, gzipSync(skrivHistorikk(ny)), forrigeHistorikk !== null)
  // Loggen i et offentlig repo viser ikke tallene; de står i historikken.
  console.log(`Måling ${maling.tid} lagret; historikken har ${ny.length} målinger.`)
  // Historikken er lagret først, så et varsel som er sendt, ikke sendes på nytt neste gang.
  if (varsling.feil) stopp(`Målingen er lagret, men et varsel til systemarkitektene gikk ikke: ${varsling.feil}`)
  // En rød kjøring gir i tillegg e-post til eieren av repoet, bare når det haster og høyst én gang i uken.
  if (varsling.alvorlig) stopp('Målingen er lagret. Systemarkitektene har fått et varsel som haster i appen; se det der.')
}

const argumenter = process.argv.slice(2).filter((a) => a !== '--')
const kommando = argumenter[0]
const filer = argumenter.flatMap((a, i) => (a === '--historikk' && argumenter[i + 1] ? [argumenter[i + 1] as string] : []))
const BRUK = 'Bruk: db-maling (maling|rapport) [--historikk <fil.jsonl> …]'
const feilmelding = (feil: unknown) => (feil instanceof Error ? feil.message : String(feil))

if (kommando === 'maling') {
  await mal(filer).catch((feil: unknown) => stopp(`Målingen feilet: ${feilmelding(feil)}`))
} else if (kommando === 'rapport') {
  const historikk = await lagret().catch((feil: unknown) => stopp(`Fikk ikke lest historikken: ${feilmelding(feil)}`))
  console.log(rapport(slaSammen(historikk ?? [], fraFiler(filer))))
} else {
  stopp(BRUK)
}
