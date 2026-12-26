/**
 * Skånsomme, sammenlignbare målinger av produksjonsdatabasen (docs/db-maling.md).
 *
 * Hver måling er et øyeblikksbilde av tellere som bare vokser (swap, sidefeil,
 * disk, midlertidige filer, funksjonskall) pluss trafikken i API-et siden
 * forrige måling. Forskjellen mellom to målinger gir rater for perioden mellom
 * dem, og fasene (kapasitet × siste migrering) skiller effekten av mindre
 * QA-trafikk, SQL-endringer og en eventuell oppgradering.
 *
 * Alt her er rene funksjoner; innhentingen står i `scripts/db-maling.ts`.
 */
import { plassrapport, type Plassfordeling } from './databaseplass'

/** Postgres-blokker er 8 kB. */
const BLOKK = 8192
const MB = 1e6
/** Linux-sider (swap) er 4 kB på Supabase-maskinene. */
const SIDE = 4096

/** Funksjonene fase- og periodetabellene viser svartid og midlertidige filer for. */
export const NOKKELFUNKSJONER = ['les_stoff', 'les_stoffer'] as const

/**
 * Funksjonene som alltid står i funksjonstabellen når de har kall, også
 * utenfor de som bruker mest tid: nøkkelfunksjonene og lesefunksjonene for
 * fagsidene og interaksjonene, de gamle sammen med de som erstatter dem
 * (#696, #695), så virkningen av byttet kan leses. En funksjon som ikke
 * finnes ennå eller er fjernet, har ingen kall og vises ikke.
 */
export const FASTE_FUNKSJONER: readonly string[] = [...NOKKELFUNKSJONER, 'les_stoffsideversjoner', 'les_stoffer_utvalg', 'les_sideinteraksjoner']

/** Funksjonstabellen sammenligner de siste døgnene med like mange døgn før dem. */
export const FUNKSJONSVINDU_DOGN = 7
/** Så mange funksjoner viser funksjonstabellen, de som bruker mest tid først. */
export const FUNKSJONER_I_TABELLEN = 20

/** En periode med færre kall i timen enn dette regnes som rolig drift. */
export const ROLIG_KALL_PER_TIME = 100

export interface Funksjonsteller {
  kall: number
  totalMs: number
  tempBlokker: number
  /** Raskeste og tregeste kall siden statistikken ble nullstilt. */
  minMs?: number
  maksMs?: number
  /** Summen av kvadrerte kalltider (ms²). Vokser som de andre tellerne, så spredningen kan regnes per periode. */
  kvadratsumMs?: number
  /** Blokker funksjonen har slått opp i delt minne eller lest fra disk. */
  buffere?: number
}

/** En planlagt jobb (pg_cron) slik loggen viser den. Vellykkede kjøringer ryddes etter et døgn, andre etter 30. */
export interface Jobbteller {
  plan: string
  aktiv: boolean
  /** Kjøringer og mislykkede kjøringer det siste døgnet. */
  kjoringer: number
  feilet: number
  /** Mislykkede kjøringer de siste 30 døgnene. */
  feilet30: number
  /** Lengste kjøring det siste døgnet, i sekunder. */
  maksS: number | null
  sisteFeil: string | null
}

export interface Rpctrafikk {
  kall: number
  feil5xx: number
  p50Ms: number
  p95Ms: number
}

export interface Trafikk {
  fra: string
  til: string
  kall: number
  feil5xx: number
  /** Kall fra automatiserte nettlesere (HeadlessChrome, Playwright). */
  automatisert: number
  /** Spørringer Postgres avbrøt på tidsgrense. */
  tidsavbrudd: number
  rpc: Record<string, Rpctrafikk>
}

export interface Maling {
  versjon: 1
  tid: string
  /** Når maskinen startet; tellerne begynner på null ved hver oppstart. */
  oppstart: string
  kapasitet: { beregning: string; minneMB: number }
  sistMigrering: string | null
  /** Summen av alle databasene, det samme tallet Supabase måler mot kvoten. */
  databaseMB: number
  minne: { ledigMB: number; swapBruktMB: number }
  teller: {
    swapInnSider: number
    swapUtSider: number
    storeSidefeil: number
    diskOperasjoner: number
    diskMB: number
    tempMB: number
    tempFiler: number
    /** Tilkoblinger til databasen siden oppstart; en ny tilkobling er en kald databaseprosess. */
    tilkoblinger?: number
    /** Prosessorsekunder summert over kjernene: i arbeid, tatt av andre på den delte maskinen, og i vent på disk. */
    cpuArbeidS?: number
    cpuStjaletS?: number
    cpuDiskventS?: number
    cpuLedigS?: number
  }
  /** Når pg_stat_statements sist ble nullstilt; funksjonstellerne gjelder siden da. */
  statistikkFra: string | null
  funksjoner: Record<string, Funksjonsteller>
  /** De planlagte jobbene; mangler i eldre målinger og der pg_cron ikke finnes. */
  jobber?: Record<string, Jobbteller>
  trafikk: Trafikk
  /** Fordelingen av plassen; bare i den første målingen hvert døgn (`databaseplass.ts`). */
  plass?: Plassfordeling
  /** Nøklene til varslene som ble sendt til systemarkitektene ved denne målingen. */
  varslet?: string[]
}

export type Metrikker = Map<string, number>

const avrund = (tall: number, desimaler = 1) => Math.round(tall * 10 ** desimaler) / 10 ** desimaler

/** Leser Prometheus-tekst; verdier med samme navn og ulike merker summeres (f.eks. alle disker). */
export function lesMetrikker(tekst: string): Metrikker {
  const ut: Metrikker = new Map()
  for (const linje of tekst.split('\n')) {
    if (!linje || linje.startsWith('#')) continue
    const m = /^([a-zA-Z_:][\w:]*)(\{[^}]*\})?\s+(\S+)/.exec(linje)
    if (!m) continue
    const [, navn, merker = '', verdi] = m
    // Bare ekte disker, ikke loop- eller minnedisker.
    if (/device="(loop|ram|dm-)/.test(merker)) continue
    const tall = Number(verdi)
    if (!Number.isFinite(tall)) continue
    const legg = (nokkel: string) => ut.set(nokkel, (ut.get(nokkel) ?? 0) + tall)
    legg(navn as string)
    // Prosessortiden skilles på hva den gikk til: `node_cpu_seconds_total{mode="steal"}`.
    const modus = /mode="([^"]+)"/.exec(merker)?.[1]
    if (modus) legg(`${navn}{mode=${modus}}`)
  }
  return ut
}

/** Prosessortiden fra metrikkene, eller ingenting når maskinen ikke oppgir den. */
function prosessortid(m: Metrikker): Partial<Maling['teller']> {
  const modus = (navn: string) => m.get(`node_cpu_seconds_total{mode=${navn}}`)
  const ledig = modus('idle')
  const alt = m.get('node_cpu_seconds_total')
  if (ledig === undefined || alt === undefined) return {}
  const stjalet = modus('steal') ?? 0
  const diskvent = modus('iowait') ?? 0
  return {
    cpuArbeidS: avrund(alt - ledig - stjalet - diskvent),
    cpuStjaletS: avrund(stjalet),
    cpuDiskventS: avrund(diskvent),
    cpuLedigS: avrund(ledig),
  }
}

function metrikk(m: Metrikker, navn: string): number {
  const verdi = m.get(navn)
  if (verdi === undefined) throw new Error(`Metrikken ${navn} mangler i svaret fra Supabase.`)
  return verdi
}

/** Øyeblikksbildet fra maskinens metrikker. */
export function fraMetrikker(m: Metrikker): Pick<Maling, 'oppstart' | 'minne' | 'teller'> & { minneMB: number } {
  return {
    oppstart: new Date(metrikk(m, 'node_boot_time_seconds') * 1000).toISOString(),
    minneMB: avrund(metrikk(m, 'node_memory_MemTotal_bytes') / MB, 0),
    minne: {
      ledigMB: avrund(metrikk(m, 'node_memory_MemAvailable_bytes') / MB, 0),
      swapBruktMB: avrund((metrikk(m, 'node_memory_SwapTotal_bytes') - metrikk(m, 'node_memory_SwapFree_bytes')) / MB, 0),
    },
    teller: {
      swapInnSider: metrikk(m, 'node_vmstat_pswpin'),
      swapUtSider: metrikk(m, 'node_vmstat_pswpout'),
      storeSidefeil: metrikk(m, 'node_vmstat_pgmajfault'),
      diskOperasjoner: metrikk(m, 'node_disk_reads_completed_total') + metrikk(m, 'node_disk_writes_completed_total'),
      diskMB: avrund((metrikk(m, 'node_disk_read_bytes_total') + metrikk(m, 'node_disk_written_bytes_total')) / MB),
      tempMB: avrund(metrikk(m, 'pg_stat_database_temp_bytes_total') / MB),
      tempFiler: metrikk(m, 'pg_stat_database_temp_files_total'),
      ...prosessortid(m),
    },
  }
}

/** Navnet på kapasitetstillegget, eller «nano» når prosjektet ikke har noe. */
export function beregningsstorrelse(tillegg: unknown): string {
  const valgt = (tillegg as { selected_addons?: { type?: string; variant?: { id?: string } }[] } | null)?.selected_addons ?? []
  const beregning = valgt.find((t) => t.type === 'compute_instance')?.variant?.id
  return beregning ? beregning.replace(/^ci_/, '') : 'nano'
}

export interface Periode {
  fra: string
  til: string
  timer: number
  /** Fasen perioden hører til: kapasitet og siste migrering ved periodens slutt. */
  fase: string
  rolig: boolean
  /** Råtallene fra loggene, så andelene i en fase kan regnes av summen av kall. */
  kall: number
  automatisert: number
  feil5xx: number
  kallPerTime: number
  automatisertAndel: number
  feilAndel: number
  tidsavbrudd: number
  swapInnPerS: number
  swapUtPerS: number
  swapMBPerS: number
  sidefeilPerS: number
  iops: number
  diskMBPerS: number
  tempMBPerTime: number
  databaseMB: number
  /** Nye tilkoblinger til databasen i timen; null når målingene ikke har telleren. */
  tilkoblingerPerTime: number | null
  /** Andelen av prosessortiden som gikk til arbeid, ble tatt av andre, og sto i vent på disk; null uten tellerne. */
  cpu: { arbeid: number; stjalet: number; diskvent: number } | null
  /** Per funksjon med vellykkede kall i perioden: tid, spredning, buffere og midlertidige filer per kall, og svartid og feil i API-et. */
  funksjoner: Record<string, Funksjonsperiode>
}

export interface Funksjonsperiode {
  kall: number
  totalMs: number
  snittMs: number | null
  /** Standardavviket for kalltidene i perioden; null når målingene mangler kvadratsummen. */
  stdavvikMs: number | null
  bufferePerKall: number | null
  tempMBPerKall: number | null
  p95Ms: number | null
  feilAndel: number | null
  /** Råtallene, så flere perioder kan legges sammen: kvadratsum (ms²), buffere, og kall og 5xx i API-et. */
  kvadratsumMs: number | null
  buffere: number | null
  apiKall: number
  feil5xx: number
}

export const fasenavn = (m: Pick<Maling, 'kapasitet' | 'sistMigrering'>) => `${m.kapasitet.beregning} · migrering ${m.sistMigrering ?? '–'}`

/**
 * Periodene mellom målingene. Et par der maskinen har startet på nytt mellom
 * dem, hoppes over, fordi tellerne da har begynt på null igjen.
 */
export function perioder(malinger: readonly Maling[]): Periode[] {
  const sortert = [...malinger].sort((a, b) => a.tid.localeCompare(b.tid))
  const ut: Periode[] = []
  for (let i = 1; i < sortert.length; i++) {
    const a = sortert[i - 1] as Maling
    const b = sortert[i] as Maling
    const sek = (Date.parse(b.tid) - Date.parse(a.tid)) / 1000
    // En omstart nullstiller tellerne, og en ny fase (oppgradering eller migrering) mellom
    // målingene ville blandet gammel og ny oppførsel i samme periode; begge hoppes over.
    if (sek <= 0 || a.oppstart !== b.oppstart || fasenavn(a) !== fasenavn(b)) continue
    const d = (felt: 'swapInnSider' | 'swapUtSider' | 'storeSidefeil' | 'diskOperasjoner' | 'diskMB' | 'tempMB') => b.teller[felt] - a.teller[felt]
    if (d('swapInnSider') < 0 || d('diskOperasjoner') < 0) continue
    const timer = sek / 3600
    const t = b.trafikk
    const sammeStatistikk = a.statistikkFra === b.statistikkFra
    const funksjoner: Periode['funksjoner'] = {}
    // Nøkkelfunksjonene står alltid, de andre når de har vellykkede kall eller trafikk i perioden.
    for (const navn of new Set([...NOKKELFUNKSJONER, ...Object.keys(b.funksjoner), ...Object.keys(t.rpc)])) {
      const fa: Funksjonsteller = a.funksjoner[navn] ?? { kall: 0, totalMs: 0, tempBlokker: 0, kvadratsumMs: 0, buffere: 0 }
      const fb: Funksjonsteller = b.funksjoner[navn] ?? { kall: 0, totalMs: 0, tempBlokker: 0 }
      // En funksjon som er falt ut av statistikken og kommet inn igjen, har lavere tellere enn sist; da telles den ikke.
      const kall = sammeStatistikk && fb.kall >= fa.kall ? fb.kall - fa.kall : 0
      const rpc = t.rpc[navn]
      if (kall <= 0 && !(rpc && rpc.kall > 0) && !(NOKKELFUNKSJONER as readonly string[]).includes(navn)) continue
      const totalMs = kall > 0 ? fb.totalMs - fa.totalMs : 0
      const snitt = kall > 0 ? totalMs / kall : null
      const okning = (felt: 'kvadratsumMs' | 'buffere') => (fa[felt] === undefined || fb[felt] === undefined ? null : fb[felt] - fa[felt])
      const kvadratsum = okning('kvadratsumMs')
      const buffere = okning('buffere')
      funksjoner[navn] = {
        kall,
        totalMs: avrund(totalMs, 0),
        snittMs: snitt === null ? null : avrund(snitt, 0),
        stdavvikMs: snitt === null || kvadratsum === null ? null : avrund(Math.sqrt(Math.max(0, kvadratsum / kall - snitt ** 2)), 0),
        bufferePerKall: kall > 0 && buffere !== null ? avrund(buffere / kall, 0) : null,
        tempMBPerKall: kall > 0 ? avrund(((fb.tempBlokker - fa.tempBlokker) * BLOKK) / MB / kall) : null,
        p95Ms: rpc && rpc.kall > 0 ? rpc.p95Ms : null,
        feilAndel: rpc && rpc.kall > 0 ? avrund(rpc.feil5xx / rpc.kall, 3) : null,
        kvadratsumMs: kall > 0 ? kvadratsum : null,
        buffere: kall > 0 ? buffere : null,
        apiKall: rpc?.kall ?? 0,
        feil5xx: rpc?.feil5xx ?? 0,
      }
    }
    const valgfri = (felt: 'tilkoblinger' | 'cpuArbeidS' | 'cpuStjaletS' | 'cpuDiskventS' | 'cpuLedigS') =>
      a.teller[felt] === undefined || b.teller[felt] === undefined ? null : b.teller[felt] - a.teller[felt]
    const [arbeid, stjalet, diskvent, ledig] = [valgfri('cpuArbeidS'), valgfri('cpuStjaletS'), valgfri('cpuDiskventS'), valgfri('cpuLedigS')]
    const cpuSum = arbeid === null || stjalet === null || diskvent === null || ledig === null ? 0 : arbeid + stjalet + diskvent + ledig
    const tilkoblinger = valgfri('tilkoblinger')
    // Trafikkvinduet er forskjøvet litt bakover (loggene kommer fram sent), men har sin egen lengde.
    const trafikkTimer = (Date.parse(t.til) - Date.parse(t.fra)) / 3600_000
    const kallPerTime = avrund(t.kall / (trafikkTimer > 0 ? trafikkTimer : timer))
    ut.push({
      fra: a.tid,
      til: b.tid,
      timer: avrund(timer, 2),
      fase: fasenavn(b),
      rolig: kallPerTime < ROLIG_KALL_PER_TIME,
      kallPerTime,
      kall: t.kall,
      automatisert: t.automatisert,
      feil5xx: t.feil5xx,
      automatisertAndel: t.kall > 0 ? avrund(t.automatisert / t.kall, 3) : 0,
      feilAndel: t.kall > 0 ? avrund(t.feil5xx / t.kall, 3) : 0,
      tidsavbrudd: t.tidsavbrudd,
      swapInnPerS: avrund(d('swapInnSider') / sek),
      swapUtPerS: avrund(d('swapUtSider') / sek),
      swapMBPerS: avrund(((d('swapInnSider') + d('swapUtSider')) * SIDE) / MB / sek, 2),
      sidefeilPerS: avrund(d('storeSidefeil') / sek),
      iops: avrund(d('diskOperasjoner') / sek),
      diskMBPerS: avrund(d('diskMB') / sek, 2),
      tempMBPerTime: avrund(d('tempMB') / timer),
      databaseMB: b.databaseMB,
      tilkoblingerPerTime: tilkoblinger === null || tilkoblinger < 0 ? null : avrund(tilkoblinger / timer, 0),
      cpu: cpuSum > 0 ? { arbeid: avrund((arbeid as number) / cpuSum, 3), stjalet: avrund((stjalet as number) / cpuSum, 3), diskvent: avrund((diskvent as number) / cpuSum, 3) } : null,
      funksjoner,
    })
  }
  return ut
}

export interface Fasesammendrag {
  fase: string
  fra: string
  til: string
  perioder: number
  /** Snittet for periodene i rolig drift; null når fasen ikke har noen. */
  rolig: { swapMBPerS: number; sidefeilPerS: number; iops: number } | null
  /** Snittet for alle periodene, vektet med lengden. */
  alle: { kallPerTime: number; automatisertAndel: number; feilAndel: number; iops: number; tempMBPerTime: number }
  funksjoner: Record<string, { kall: number; snittMs: number | null; tempMBPerKall: number | null }>
}

function vektetSnitt<T>(liste: readonly T[], verdi: (x: T) => number, vekt: (x: T) => number): number {
  const sum = liste.reduce((s, x) => s + vekt(x), 0)
  return sum > 0 ? liste.reduce((s, x) => s + verdi(x) * vekt(x), 0) / sum : 0
}

/** Snittet per fase, så effekten av en kapasitets- eller SQL-endring kan leses for seg. */
export function faser(liste: readonly Periode[]): Fasesammendrag[] {
  const grupper = new Map<string, Periode[]>()
  for (const p of liste) grupper.set(p.fase, [...(grupper.get(p.fase) ?? []), p])
  return [...grupper].map(([fase, ps]) => {
    const rolige = ps.filter((p) => p.rolig)
    const timer = (p: Periode) => p.timer
    const funksjoner: Fasesammendrag['funksjoner'] = {}
    for (const navn of NOKKELFUNKSJONER) {
      const medKall = ps.filter((p) => (p.funksjoner[navn]?.kall ?? 0) > 0)
      const kall = medKall.reduce((s, p) => s + (p.funksjoner[navn]?.kall ?? 0), 0)
      const vekt = (p: Periode) => p.funksjoner[navn]?.kall ?? 0
      funksjoner[navn] = {
        kall,
        snittMs: kall > 0 ? avrund(vektetSnitt(medKall, (p) => p.funksjoner[navn]?.snittMs ?? 0, vekt), 0) : null,
        tempMBPerKall: kall > 0 ? avrund(vektetSnitt(medKall, (p) => p.funksjoner[navn]?.tempMBPerKall ?? 0, vekt)) : null,
      }
    }
    const sum = (felt: 'kall' | 'automatisert' | 'feil5xx') => ps.reduce((n, p) => n + p[felt], 0)
    const andel = (felt: 'automatisert' | 'feil5xx') => (sum('kall') > 0 ? avrund(sum(felt) / sum('kall'), 3) : 0)
    return {
      fase,
      fra: ps[0]?.fra ?? '',
      til: ps.at(-1)?.til ?? '',
      perioder: ps.length,
      rolig: rolige.length
        ? {
            swapMBPerS: avrund(vektetSnitt(rolige, (p) => p.swapMBPerS, timer), 2),
            sidefeilPerS: avrund(vektetSnitt(rolige, (p) => p.sidefeilPerS, timer)),
            iops: avrund(vektetSnitt(rolige, (p) => p.iops, timer)),
          }
        : null,
      alle: {
        kallPerTime: avrund(vektetSnitt(ps, (p) => p.kallPerTime, timer)),
        automatisertAndel: andel('automatisert'),
        feilAndel: andel('feil5xx'),
        iops: avrund(vektetSnitt(ps, (p) => p.iops, timer)),
        tempMBPerTime: avrund(vektetSnitt(ps, (p) => p.tempMBPerTime, timer)),
      },
      funksjoner,
    }
  })
}

export interface Funksjonsrad {
  navn: string
  kall: number
  totalS: number
  snittMs: number | null
  stdavvikMs: number | null
  bufferePerKall: number | null
  tempMBPerKall: number | null
  /** Snittet av periodenes p95 i API-et, vektet med kallene der. */
  p95Ms: number | null
  feilAndel: number | null
  /** Det samme vinduet rett før, til sammenligning. */
  for: { kall: number; snittMs: number | null }
}

function sumFunksjon(liste: readonly Periode[], navn: string) {
  const fs = liste.flatMap((p) => (p.funksjoner[navn] ? [p.funksjoner[navn]] : []))
  const sum = (verdi: (f: Funksjonsperiode) => number) => fs.reduce((s, f) => s + verdi(f), 0)
  const medKall = fs.filter((f) => f.kall > 0)
  const kall = sum((f) => f.kall)
  const totalMs = sum((f) => f.totalMs)
  const apiKall = sum((f) => f.apiKall)
  /** Summen av et valgfritt råtall, eller null når en periode med kall mangler det. */
  const valgfri = (verdi: (f: Funksjonsperiode) => number | null) =>
    kall > 0 && medKall.every((f) => verdi(f) !== null) ? medKall.reduce((s, f) => s + (verdi(f) as number), 0) : null
  return { fs, kall, totalMs, apiKall, feil5xx: sum((f) => f.feil5xx), kvadratsum: valgfri((f) => f.kvadratsumMs), buffere: valgfri((f) => f.buffere) }
}

/**
 * Funksjonene som har brukt mest databasetid de siste `dogn` døgnene før
 * `naa`, sammenlignet med like mange døgn før det. Slik leses effekten av en
 * SQL-endring: samme funksjon, uka etter mot uka før.
 */
export function funksjonstabell(liste: readonly Periode[], naa: string, dogn = FUNKSJONSVINDU_DOGN, antall = FUNKSJONER_I_TABELLEN): Funksjonsrad[] {
  const slutt = Date.parse(naa)
  const vindu = dogn * 86_400_000
  const i = (fra: number, til: number) => liste.filter((p) => Date.parse(p.til) > fra && Date.parse(p.til) <= til)
  const siste = i(slutt - vindu, slutt)
  const forrige = i(slutt - 2 * vindu, slutt - vindu)
  const rader = [...new Set(siste.flatMap((p) => Object.keys(p.funksjoner)))].map((navn): Funksjonsrad => {
    const na = sumFunksjon(siste, navn)
    const for_ = sumFunksjon(forrige, navn)
    const snitt = na.kall > 0 ? na.totalMs / na.kall : null
    const medP95 = na.fs.filter((f) => f.p95Ms !== null && f.apiKall > 0)
    return {
      navn,
      kall: na.kall,
      totalS: avrund(na.totalMs / 1000, 0),
      snittMs: snitt === null ? null : avrund(snitt, 0),
      stdavvikMs: snitt === null || na.kvadratsum === null ? null : avrund(Math.sqrt(Math.max(0, na.kvadratsum / na.kall - snitt ** 2)), 0),
      bufferePerKall: na.buffere === null ? null : avrund(na.buffere / na.kall, 0),
      tempMBPerKall: na.kall > 0 ? avrund(na.fs.reduce((s, f) => s + (f.tempMBPerKall ?? 0) * f.kall, 0) / na.kall) : null,
      p95Ms: medP95.length ? avrund(vektetSnitt(medP95, (f) => f.p95Ms as number, (f) => f.apiKall), 0) : null,
      feilAndel: na.apiKall > 0 ? avrund(na.feil5xx / na.apiKall, 3) : null,
      for: { kall: for_.kall, snittMs: for_.kall > 0 ? avrund(for_.totalMs / for_.kall, 0) : null },
    }
  })
  const aktive = rader.filter((r) => r.kall > 0 || r.feilAndel !== null).sort((a, b) => b.totalS - a.totalS || b.kall - a.kall || a.navn.localeCompare(b.navn))
  return aktive.filter((r, nr) => nr < antall || FASTE_FUNKSJONER.includes(r.navn))
}

const prosent = (andel: number | null) => (andel === null ? '–' : `${avrund(andel * 100)} %`)
const tall = (verdi: number | null, enhet = '') => (verdi === null ? '–' : `${verdi}${enhet}`)
const kort = (iso: string) => iso.slice(5, 16).replace('T', ' ')

/** De planlagte jobbene i siste måling, med en tydelig linje når en kjøring ikke har lyktes. */
function jobbrapport(sist: Maling | undefined): string[] {
  const jobber = Object.entries(sist?.jobber ?? {}).sort(([a], [b]) => a.localeCompare(b))
  if (!jobber.length) return []
  const sum = (felt: 'feilet' | 'feilet30') => jobber.reduce((n, [, j]) => n + j[felt], 0)
  const status = sum('feilet')
    ? `**${sum('feilet')} kjøringer lyktes ikke det siste døgnet.**`
    : sum('feilet30')
      ? `Alle kjøringene det siste døgnet lyktes; ${sum('feilet30')} lyktes ikke de siste 30 døgnene.`
      : 'Ingen kjøringer har mislyktes de siste 30 døgnene.'
  return [
    '',
    '### Planlagte jobber',
    '',
    status,
    '',
    '| Jobb | Plan | Kjøringer siste døgn | Mislykket siste døgn | Mislykket siste 30 døgn | Siste mislykkede (UTC) | Lengste kjøring |',
    '|---|---|---|---|---|---|---|',
    ...jobber.map(
      ([navn, j]) =>
        `| ${navn}${j.aktiv ? '' : ' (slått av)'} | \`${j.plan}\` | ${j.kjoringer} | ${j.feilet} | ${j.feilet30} | ${j.sisteFeil ? kort(new Date(j.sisteFeil).toISOString()) : '–'} | ${tall(j.maksS, ' s')} |`,
    ),
  ]
}

/** Rapporten i Markdown: fasene først, så de siste periodene, de planlagte jobbene og funksjonene. */
export function rapport(malinger: readonly Maling[], antallPerioder = 16): string {
  const ps = perioder(malinger)
  const sist = [...malinger].sort((a, b) => a.tid.localeCompare(b.tid)).at(-1)
  const linjer: string[] = ['## Databasemåling', '']
  if (sist) {
    linjer.push(
      `Siste måling ${kort(sist.tid)} UTC: ${sist.kapasitet.beregning} med ${sist.kapasitet.minneMB} MB minne, ` +
        `${sist.minne.ledigMB} MB ledig, ${sist.minne.swapBruktMB} MB i swap, databasen ${sist.databaseMB} MB.`,
      '',
    )
  }
  linjer.push(...plassrapport(malinger).slice(1), '')
  if (!ps.length) return [...linjer, 'For få målinger til å regne ut perioder ennå.'].join('\n')
  const [f1, f2] = NOKKELFUNKSJONER
  linjer.push(
    '### Faser',
    '',
    `Rolig drift er perioder med under ${ROLIG_KALL_PER_TIME} kall i timen. Svartid og temp per kall gjelder vellykkede kall.`,
    '',
    `| Fase | Periode (UTC) | Kall/t | Automatisert | 5xx | Swap MB/s (rolig) | Sidefeil/s (rolig) | IOPS (rolig) | IOPS (alle) | Temp MB/t | ${f1} ms · MB/kall | ${f2} ms · MB/kall |`,
    '|---|---|---|---|---|---|---|---|---|---|---|---|',
  )
  for (const f of faser(ps)) {
    const fn = (navn: string) => {
      const x = f.funksjoner[navn]
      return x && x.kall > 0 ? `${x.snittMs} · ${x.tempMBPerKall} (${x.kall})` : '–'
    }
    linjer.push(
      `| ${f.fase} | ${kort(f.fra)}–${kort(f.til)} | ${f.alle.kallPerTime} | ${prosent(f.alle.automatisertAndel)} | ${prosent(f.alle.feilAndel)} | ` +
        `${tall(f.rolig?.swapMBPerS ?? null)} | ${tall(f.rolig?.sidefeilPerS ?? null)} | ${tall(f.rolig?.iops ?? null)} | ${f.alle.iops} | ${f.alle.tempMBPerTime} | ${fn(f1)} | ${fn(f2)} |`,
    )
  }
  linjer.push(
    '',
    '### Siste perioder',
    '',
    `| Periode (UTC) | Kall/t | Automatisert | 5xx | Tidsavbrudd | Nye tilkoblinger/t | Prosessor: arbeid · tatt av andre · diskvent | Swap MB/s | Sidefeil/s | IOPS | Temp MB/t | ${f1} p95 | ${f2} p95 | DB MB |`,
    '|---|---|---|---|---|---|---|---|---|---|---|---|---|---|',
  )
  for (const p of ps.slice(-antallPerioder)) {
    linjer.push(
      `| ${kort(p.fra)}–${kort(p.til).slice(6)}${p.rolig ? ' (rolig)' : ''} | ${p.kallPerTime} | ${prosent(p.automatisertAndel)} | ${prosent(p.feilAndel)} | ${p.tidsavbrudd} | ` +
        `${tall(p.tilkoblingerPerTime)} | ${p.cpu ? `${prosent(p.cpu.arbeid)} · ${prosent(p.cpu.stjalet)} · ${prosent(p.cpu.diskvent)}` : '–'} | ` +
        `${p.swapMBPerS} | ${p.sidefeilPerS} | ${p.iops} | ${p.tempMBPerTime} | ${tall(p.funksjoner[f1 as string]?.p95Ms ?? null, ' ms')} | ${tall(p.funksjoner[f2 as string]?.p95Ms ?? null, ' ms')} | ${p.databaseMB} |`,
    )
  }
  linjer.push(...jobbrapport(sist))
  const rader = sist ? funksjonstabell(ps, sist.tid) : []
  if (sist && rader.length) {
    linjer.push(
      '',
      '### Funksjoner',
      '',
      `De som har brukt mest databasetid de siste ${FUNKSJONSVINDU_DOGN} døgnene, og snittet de ${FUNKSJONSVINDU_DOGN} døgnene før. ` +
        'Tid, spredning, buffere og temp gjelder vellykkede kall; p95 og 5xx er fra API-et. ' +
        `Min og maks er siden statistikken ble nullstilt (${sist.statistikkFra ? kort(new Date(sist.statistikkFra).toISOString()) : '–'}).`,
      '',
      '| Funksjon | Kall | Sum s | Snitt ms | Stdavvik ms | Min–maks ms siden oppstart | Buffere/kall | Temp MB/kall | p95 i API-et | 5xx | Snitt ms før (kall) |',
      '|---|---|---|---|---|---|---|---|---|---|---|',
    )
    for (const r of rader) {
      const f = sist.funksjoner[r.navn]
      linjer.push(
        `| ${r.navn} | ${r.kall} | ${r.totalS} | ${tall(r.snittMs)} | ${tall(r.stdavvikMs)} | ${f?.minMs === undefined || f.maksMs === undefined ? '–' : `${f.minMs}–${f.maksMs}`} | ` +
          `${tall(r.bufferePerKall)} | ${tall(r.tempMBPerKall)} | ${tall(r.p95Ms, ' ms')} | ${prosent(r.feilAndel)} | ${r.for.snittMs === null ? '–' : `${r.for.snittMs} (${r.for.kall})`} |`,
      )
    }
  }
  return linjer.join('\n')
}

/** Leser historikken (én måling per linje) og hopper over tomme og ødelagte linjer. */
export function lesHistorikk(tekst: string): Maling[] {
  return tekst
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .flatMap((l) => {
      try {
        const m = JSON.parse(l) as Maling
        return m && m.versjon === 1 ? [m] : []
      } catch {
        return []
      }
    })
}

/** Slår sammen historikker: én måling per tidspunkt (den siste vinner), sortert etter tid. */
export function slaSammen(...historikker: readonly (readonly Maling[])[]): Maling[] {
  const unike = new Map<string, Maling>()
  for (const h of historikker) for (const m of h) unike.set(m.tid, m)
  return [...unike.values()].sort((a, b) => a.tid.localeCompare(b.tid))
}

/** Historikken som tekst, én måling per linje; `lesHistorikk` leser den tilbake. */
export function skrivHistorikk(malinger: readonly Maling[]): string {
  return malinger.map((m) => `${JSON.stringify(m)}\n`).join('')
}
