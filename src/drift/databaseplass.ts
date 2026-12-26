/**
 * Overvåkingen av plassen i databasen (#1286, docs/db-maling.md, «Plassen og
 * varslene»): hva som tar plass, hvor fort det vokser, når grensen nås, og
 * varslene til systemarkitektene. Bygger på databasemålingen: totalen hver
 * tredje time, og en fordeling på delene én gang i døgnet. Rene funksjoner,
 * bortsett fra SQL-tekstene, som bare leser katalogen og noen antall.
 */
import { KVOTER } from './sikkerhetskopi/drift'
import type { Maling, Periode } from './dbmaling'

const MB = 1e6
const DOGN_MS = 86_400_000
/** Grensen for databasen i samme enhet som `Maling.databaseMB`. */
export const KVOTE_MB = KVOTER.databaseBytes / MB

/**
 * Nivåene systemarkitektene varsles ved (Peder 26.12.2026), høyest først. Et
 * nivå gjelder når de to siste målingene er over, så en kort topp (som en
 * FEST-henting) ikke varsler.
 */
export const NIVAER = [
  { nokkel: 'plass-450', mb: 450, alvorlig: true, gjentaDogn: 7 },
  { nokkel: 'plass-400', mb: 400, alvorlig: false, gjentaDogn: 30 },
] as const

/** Uvanlig vekst: så mange MB på så mange døgn. En ny fagside gir under 1 MB, så dette er langt over vanlig drift. */
export const VEKST = { mb: 25, dogn: 7, gjentaDogn: 14 } as const

/**
 * Supabase gir den minste maskinen 250 diskoperasjoner i sekundet over tid;
 * over det brukes en døgnkvote opp, og så blir databasen treg
 * (supabase.com/docs/guides/platform/compute-and-disk, lest 26.12.2026).
 */
export const DISK = { iops: 250, dogn: 1, gjentaDogn: 14 } as const

/** Fremskrivningen bruker målingene fra så mange døgn, og krever minst så mange. */
const TREND_DOGN = 28
const TREND_MINST_DOGN = 7
/** Så mange nye fagsider må til før veksten regnes per side. */
const NYE_SIDER_MINST = 5
/** En tabell føres for seg når den er minst så stor. */
const TABELL_MB = 1

/** Hva delene heter i varslene. Et skjema som ikke står her, vises med navnet sitt. */
const DELNAVN: Record<string, string> = {
  public: 'fagsidene og innholdet fra brukerne',
  kuratering: 'kurateringene',
  legemiddeldata: 'FEST',
  bivirkninger: 'bivirkningene',
  farmakologiportalen: 'Farmakologiportalen',
  datakilder: 'loggen over endringer i kildene',
  personal: 'Personal',
  auth: 'innloggingen',
  intern: 'driften av appen',
}
const delnavn = (skjema: string) => DELNAVN[skjema] ?? skjema

/** Skjemaene som vokser med fagsidene og kurateringene. */
const FAGSIDESKJEMAER = ['public', 'kuratering', 'bivirkninger'] as const

/** Fordelingen av plassen, tatt én gang i døgnet. */
export interface Plassfordeling {
  /** MB per skjema, med indeksene. */
  skjema: Record<string, number>
  /** MB per tabell over `TABELL_MB`, med indeksene. */
  tabeller: Record<string, number>
  /** Publiserte fagsider. */
  fagsider: number
  /** Kurateringer i alt, og de som ligger i arkivet. */
  kurateringer: number
  arkivert: number
  /** MB i filområdet (Storage), der kurateringsarkivet ligger. */
  filomradeMB: number
}

export const FORDELING_SQL = `
  with t as (
    select n.nspname as skjema, n.nspname || '.' || c.relname as tabell, pg_total_relation_size(c.oid) / ${MB}.0 as mb
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where c.relkind in ('r', 'm') and n.nspname !~ '^pg_(toast|temp)' and n.nspname <> 'information_schema'
  ), s as (select skjema, round(sum(mb)::numeric, 1) as mb from t group by skjema)
  select
    (select json_object_agg(skjema, mb order by skjema) from s where mb > 0) as skjema,
    (select json_object_agg(tabell, round(mb::numeric, 1) order by tabell) from t where mb >= ${TABELL_MB}) as tabeller,
    (select count(*)::int from public.infosider where tilstand = 'publisert') as fagsider,
    (select count(*)::int from kuratering.grener) as kurateringer,
    (select count(*)::int from kuratering.arkiv) as arkivert,
    (select round(coalesce(sum((metadata ->> 'size')::bigint), 0) / ${MB}.0, 1)::float8 from storage.objects) as "filomradeMB"
`

/** Om det er på tide med en ny fordeling: den første målingen etter et døgn, med slingringsmonn for når jobben starter. */
export function trengerFordeling(historikk: readonly Maling[], naa: Date): boolean {
  const sist = historikk.reduce((nyest, m) => (m.plass ? Math.max(nyest, Date.parse(m.tid)) : nyest), 0)
  return naa.getTime() - sist >= DOGN_MS - 2 * 3600_000
}

const etterTid = (malinger: readonly Maling[]) => [...malinger].sort((a, b) => a.tid.localeCompare(b.tid))
const siden = <T extends { tid: string }>(malinger: readonly T[], naa: number, dogn: number) => malinger.filter((m) => naa - Date.parse(m.tid) <= dogn * DOGN_MS)

/**
 * Den laveste målingen hvert døgn, regnet 24 timer bakover fra `naa`: topper
 * under synkene og før nattens opprydding teller ikke som vekst. Et kalenderdøgn
 * som nettopp har begynt, kunne hatt bare en slik topp.
 */
function dognbunner(malinger: readonly Maling[], naa: number): { tid: string; mb: number }[] {
  const dogn = new Map<number, { tid: string; mb: number }>()
  for (const m of malinger) {
    const nr = Math.floor((naa - Date.parse(m.tid)) / DOGN_MS)
    const lavest = dogn.get(nr)
    if (!lavest || m.databaseMB < lavest.mb) dogn.set(nr, { tid: m.tid, mb: m.databaseMB })
  }
  return [...dogn.values()].sort((a, b) => a.tid.localeCompare(b.tid))
}

export interface Trend {
  /** MB per 30 døgn; under null når databasen krymper. */
  mbPerManed: number
  /** Døgn til kvoten er nådd med samme vekst; null når databasen ikke vokser. */
  dognTilKvoten: number | null
}

/**
 * Veksten siden databasen sist var på sitt laveste i vinduet: et fall etter en
 * opprydding skal ikke skjule at den vokser igjen etterpå. `null` når det har
 * gått for få døgn til å si noe.
 */
export function trend(malinger: readonly Maling[], naa: number): Trend | null {
  const bunner = siden(dognbunner(malinger, naa), naa, TREND_DOGN)
  const sist = bunner.at(-1)
  if (!sist) return null
  const start = bunner.reduce((lavest, b) => (b.mb <= lavest.mb ? b : lavest))
  const bruk = start === sist ? bunner[0]! : start
  const dogn = (Date.parse(sist.tid) - Date.parse(bruk.tid)) / DOGN_MS
  if (dogn < TREND_MINST_DOGN) return null
  const perDogn = (sist.mb - bruk.mb) / dogn
  return { mbPerManed: perDogn * 30, dognTilKvoten: perDogn > 0 ? Math.max(0, KVOTE_MB - sist.mb) / perDogn : null }
}

type Fordelt = Maling & { plass: Plassfordeling }
const fordelte = (malinger: readonly Maling[]) => etterTid(malinger).filter((m): m is Fordelt => m.plass !== undefined)

/** Endringen i hver del mellom to fordelinger, størst vekst først. */
export function delvekst(fra: Plassfordeling, til: Plassfordeling): { skjema: string; mb: number; endring: number }[] {
  return [...new Set([...Object.keys(fra.skjema), ...Object.keys(til.skjema)])]
    .map((skjema) => ({ skjema, mb: til.skjema[skjema] ?? 0, endring: (til.skjema[skjema] ?? 0) - (fra.skjema[skjema] ?? 0) }))
    .sort((a, b) => b.endring - a.endring || b.mb - a.mb || a.skjema.localeCompare(b.skjema))
}

/**
 * Netto vekst i det som følger fagsidene og kurateringene, per ny fagside:
 * også rekurateringene i samme tidsrom, og det brukerne skriver. `null` med for
 * få nye sider til at tallet sier noe.
 */
export function vekstPerFagside(fra: Plassfordeling, til: Plassfordeling): { mb: number; fagsider: number; kurateringer: number } | null {
  const fagsider = til.fagsider - fra.fagsider
  if (fagsider < NYE_SIDER_MINST) return null
  const sum = (p: Plassfordeling) => FAGSIDESKJEMAER.reduce((n, s) => n + (p.skjema[s] ?? 0), 0)
  return { mb: (sum(til) - sum(fra)) / fagsider, fagsider, kurateringer: til.kurateringer - fra.kurateringer }
}

/* --- Varslene --------------------------------------------------------------- */

export interface Driftsvarsel {
  nokkel: string
  /** Systemarkitektene ser teksten i bjella. */
  tekst: string
  alvorlig: boolean
  gjentaDogn: number
}

const rund = (mb: number) => String(Math.round(mb))

/** «Ingen vekst nå», «Med veksten nå nås grensen om rundt 7 måneder.» */
function fristtekst(t: Trend | null): string {
  if (!t) return ''
  if (t.dognTilKvoten === null) return ' Den vokser ikke nå.'
  const dogn = t.dognTilKvoten
  if (dogn === 0) return ' Grensen er passert.'
  if (dogn > 730) return ' Med veksten nå er det mer enn to år til grensen.'
  const [n, enhet] = dogn >= 60 ? [dogn / 30, 'måneder'] : [Math.max(1, dogn), 'døgn']
  return ` Med veksten nå nås grensen om rundt ${rund(n)} ${enhet}.`
}

/** «Mest har FEST vokst (12 MB siste 7 døgn).» Tom uten en eldre fordeling å sammenligne med, eller når ingenting har vokst. */
function veksttekst(malinger: readonly Maling[], naa: number, dogn: number): string {
  const alle = siden(fordelte(malinger), naa, dogn + 1)
  const [fra, til] = [alle[0], alle.at(-1)]
  if (!fra || !til || fra === til) return ''
  const storst = delvekst(fra.plass, til.plass)[0]
  if (!storst || storst.endring < 1) return ''
  const antall = Math.round((Date.parse(til.tid) - Date.parse(fra.tid)) / DOGN_MS)
  return ` Mest har ${delnavn(storst.skjema)} vokst (${rund(storst.endring)} MB siste ${antall} døgn).`
}

/** Det systemarkitektene bør vite nå, uten hensyn til hva de alt har fått. */
export function driftsvarsler(malinger: readonly Maling[], perioder: readonly Periode[]): Driftsvarsel[] {
  const sortert = etterTid(malinger)
  const sist = sortert.at(-1)
  if (!sist) return []
  const naa = Date.parse(sist.tid)
  const varsler: Driftsvarsel[] = []

  const varig = Math.min(...sortert.slice(-2).map((m) => m.databaseMB))
  const niva = NIVAER.find((n) => varig >= n.mb)
  if (niva) {
    const passert = varig >= KVOTE_MB
    const start = passert ? 'Databasen er over grensen' : niva.alvorlig ? 'Databasen er snart full' : 'Databasen nærmer seg grensen'
    const frist = passert ? '' : fristtekst(trend(sortert, naa))
    const slutt = niva.alvorlig ? ' Noe må ryddes eller flyttes nå, ellers kan Supabase stenge appen.' : ''
    varsler.push({ ...niva, tekst: `${start}: ${rund(varig)} av ${KVOTE_MB} MB.${frist}${veksttekst(sortert, naa, TREND_DOGN)}${slutt}` })
  }

  const bunner = siden(dognbunner(sortert, naa), naa, VEKST.dogn + 1)
  const [forst, siste] = [bunner[0], bunner.at(-1)]
  if (forst && siste && Date.parse(siste.tid) - Date.parse(forst.tid) >= (VEKST.dogn - 1) * DOGN_MS && siste.mb - forst.mb >= VEKST.mb) {
    varsler.push({
      nokkel: 'plass-vekst',
      alvorlig: false,
      gjentaDogn: VEKST.gjentaDogn,
      tekst: `Databasen har vokst uvanlig fort: ${rund(siste.mb - forst.mb)} MB på en uke, til ${rund(siste.mb)} av ${KVOTE_MB} MB.${veksttekst(sortert, naa, VEKST.dogn)}`,
    })
  }

  const dognet = perioder.filter((p) => naa - Date.parse(p.fra) <= DISK.dogn * DOGN_MS + 3600_000)
  const timer = dognet.reduce((n, p) => n + p.timer, 0)
  const iops = timer > 0 ? dognet.reduce((n, p) => n + p.iops * p.timer, 0) / timer : 0
  // Hull i målingene (en omstart) kan gi for lite å regne på; da ventes det.
  if (timer >= 12 && iops > DISK.iops) {
    varsler.push({
      nokkel: 'disk',
      alvorlig: false,
      gjentaDogn: DISK.gjentaDogn,
      tekst: `Disken i databasen har vært hardt belastet det siste døgnet: ${rund(iops)} operasjoner i sekundet, der ${DISK.iops} er det den tåler over tid. Appen kan bli treg.`,
    })
  }
  return varsler
}

/** Varslene som skal sendes nå: et varsel som gjelder, gjentas først etter fristen sin (`Maling.varslet` fører det som er sendt). */
export function nyeVarsler(varsler: readonly Driftsvarsel[], historikk: readonly Maling[], naa: Date): Driftsvarsel[] {
  return varsler.filter((v) => !siden(historikk, naa.getTime(), v.gjentaDogn).some((m) => m.varslet?.includes(v.nokkel)))
}

/** Setningen som varsler alle systemarkitektene i bjella (`intern.varsle_drift`). */
export const varselSql = (v: Pick<Driftsvarsel, 'nokkel' | 'tekst'>) => `select intern.varsle_drift(${[v.nokkel, v.tekst].map((t) => `'${t.replaceAll("'", "''")}'`).join(', ')})`

/* --- Rapporten -------------------------------------------------------------- */

const des = (n: number) => (Math.round(n * 10) / 10).toFixed(1).replace('.', ',')
const fortegn = (n: number) => `${n > 0 ? '+' : ''}${des(n)}`

/** Avsnittet «Plassen» i rapporten. Tomt til den første fordelingen er tatt. */
export function plassrapport(malinger: readonly Maling[], perDogn = TREND_DOGN): string[] {
  const alle = fordelte(malinger)
  const til = alle.at(-1)
  if (!til) return []
  const naa = Date.parse(til.tid)
  const fra = siden(alle, naa, perDogn)[0]!
  const dogn = Math.round((naa - Date.parse(fra.tid)) / DOGN_MS)
  const t = trend(malinger, naa)
  const { plass } = til
  const perSide = vekstPerFagside(fra.plass, plass)
  const tabellvekst = Object.entries(plass.tabeller)
    .map(([tabell, mb]) => ({ tabell, mb, endring: mb - (fra.plass.tabeller[tabell] ?? 0) }))
    .filter((x) => x.endring >= 0.5)
    .sort((a, b) => b.endring - a.endring)
    .slice(0, 8)
  return [
    '',
    '### Plassen',
    '',
    `${des(til.databaseMB)} av ${KVOTE_MB} MB (${Math.round((til.databaseMB / KVOTE_MB) * 100)} %).` +
      (t ? ` Vekst: ${fortegn(t.mbPerManed)} MB per 30 døgn.${fristtekst(t)}` : ' For få døgn til å si noe om veksten.'),
    '',
    `${plass.fagsider} publiserte fagsider. ${plass.kurateringer} kurateringer, ${plass.arkivert} i arkivet. Filområdet: ${des(plass.filomradeMB)} av ${KVOTER.filomradeBytes / MB} MB.`,
    ...(perSide
      ? ['', `Netto vekst per ny fagside: ${des(perSide.mb)} MB (${perSide.fagsider} nye fagsider og ${perSide.kurateringer} kurateringer siden ${fra.tid.slice(0, 10)}).`]
      : []),
    '',
    `| Del | MB | Endring siste ${dogn} døgn |`,
    '|---|---|---|',
    ...delvekst(fra.plass, plass)
      .filter((d) => d.mb >= 0.5 || Math.abs(d.endring) >= 0.5)
      .sort((a, b) => b.mb - a.mb)
      .map((d) => `| ${d.skjema} | ${des(d.mb)} | ${fortegn(d.endring)} |`),
    ...(tabellvekst.length ? ['', `Tabellene som har vokst mest: ${tabellvekst.map((x) => `${x.tabell} (${fortegn(x.endring)} MB)`).join(', ')}.`] : []),
  ]
}
