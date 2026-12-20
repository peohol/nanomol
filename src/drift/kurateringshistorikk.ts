/**
 * Arbeidshistorikken i avsluttede kurateringer (Peder 20.12.2026, #1078,
 * docs/kurateringsgrener.md, «Historikken»): når en gren har vært avsluttet
 * lenger enn fristen, slettes tilstanden og forhåndsvisningen i
 * mellomrevisjonene, innholdet i de eldre dokumentversjonene og, i publiserte
 * grener, forhåndsvisningene som er igjen. Regelen står i
 * databasen (`kuratering.arbeidshistorikk_venter`,
 * `kuratering.rydd_arbeidshistorikk()`); den nattlige lagringstidsjobben
 * (`scripts/gruppechat-lagringstid.ts`) kaller ryddingen, kontrollerer at
 * ingenting står igjen, og gir plassen tilbake når mye er blitt ledig.
 *
 * Ingen fagtekst leses ut: bare antall, alder og størrelser.
 */

/** Rydder noen grener om gangen og gir hvor mange; jobben gjentar kallet til ingen venter. */
export const KURATERING_RYDD_SQL = 'select kuratering.rydd_arbeidshistorikk() as slettet'

/** Grener som har stått ut fristen uten å være ryddet, hvor lenge den eldste har vært avsluttet, og fristen. */
export const KURATERING_KONTROLL_SQL = `
  select
    (select count(*) from kuratering.arbeidshistorikk_venter)::int as gjenstar,
    (select floor(extract(epoch from now() - min(v.avsluttet_kl)) / 86400)::int from kuratering.arbeidshistorikk_venter v) as eldste_dager,
    (select floor(extract(epoch from kuratering.arbeidshistorikk_frist()) / 86400)::int) as frist_dager
`

/**
 * Tabellene ryddingen tømmer innhold i, med kolonnene som holder det store
 * innholdet. Postgres gir ikke plassen tilbake av seg selv: den blir ledig
 * inne i tabellen og brukes av nye rader, men databasen blir ikke mindre før
 * tabellen pakkes.
 */
export const PAKKES = [
  { tabell: 'kuratering.grenrevisjoner', kolonner: ['innhold', 'forhandsvisning', 'teknisk'] },
  { tabell: 'kuratering.dokumenter', kolonner: ['innhold'] },
] as const

/**
 * Pakkes bare når minst så mye er ledig i tabellen. Etter den første ryddingen
 * er det godt over; siden holder den daglige ryddingen det ledige langt under,
 * og nye rader bruker det, så pakkingen ikke gjentas.
 */
export const PAKKEGRENSE_BYTE = 25 * 1024 * 1024

export interface Plassmaling {
  /** Hele databasen. */
  database: number
  /** Tabellen med det store innholdet, uten indeksene. */
  tabell: number
  /** Det som faktisk står i de store kolonnene. */
  innhold: number
}

/** Størrelsen på databasen og tabellen, og hvor mye de store kolonnene faktisk holder. Leser ikke innholdet. */
export const plassSql = ({ tabell, kolonner }: (typeof PAKKES)[number]) => `
  select
    pg_database_size(current_database())::float8 as database,
    pg_table_size('${tabell}'::regclass)::float8 as tabell,
    (select coalesce(sum(${kolonner.map((k) => `coalesce(pg_column_size(t.${k}), 0)`).join(' + ')}), 0)::float8 from ${tabell} t) as innhold
`

/** Pakker tabellen. Låser den mens det står på; kjøres derfor bare om natten og bare over grensen. */
export const pakkSql = ({ tabell }: (typeof PAKKES)[number]) => `vacuum full ${tabell}`

/** Det som er ledig inne i tabellen, og om det er nok til at den skal pakkes. */
export function vurderPakking(maling: Plassmaling, grense = PAKKEGRENSE_BYTE): { ledig: number; pakkes: boolean } {
  const ledig = Math.max(0, maling.tabell - maling.innhold)
  return { ledig, pakkes: ledig >= grense }
}

/** Så lenge får én pakking stå på før kallet gis opp. */
export const PAKKEFRIST_MS = 10 * 60_000

/** Kjører en spørring mot databasen (`sql` i `./managementApi.ts`, eller testdatabasen). */
export type Kjor = <T>(sporring: string, valg?: { skriver?: boolean; forsok?: number; fristMs?: number }) => Promise<T[]>

/**
 * Måler tabellene og pakker dem som har nok ledig plass. En pakking som svarer
 * med en feil, kan likevel ha gått (svaret kan ryke før databasen er ferdig);
 * den prøves ikke på nytt samme natt, og neste natts måling viser utfallet.
 */
export async function pakkVedBehov(kjor: Kjor): Promise<Pakkeresultat[]> {
  const mal = async (tabell: (typeof PAKKES)[number]) => {
    const [maling] = await kjor<Plassmaling>(plassSql(tabell))
    if (!maling) throw new Error('Databasen svarte uten rader.')
    return maling
  }
  const resultater: Pakkeresultat[] = []
  for (const tabell of PAKKES) {
    const resultat: Pakkeresultat = { tabell: tabell.tabell, for: await mal(tabell) }
    resultater.push(resultat)
    if (!vurderPakking(resultat.for).pakkes) continue
    try {
      await kjor(pakkSql(tabell), { skriver: true, forsok: 1, fristMs: PAKKEFRIST_MS })
      resultat.etter = await mal(tabell)
    } catch (feil) {
      resultat.feil = feil instanceof Error ? feil.message : String(feil)
    }
  }
  return resultater
}

const mb = (byte: number) => `${(byte / 1024 / 1024).toFixed(1).replace('.', ',')} MB`

export interface Pakkeresultat {
  tabell: string
  for: Plassmaling
  /** Målingen etter pakkingen; mangler når tabellen ikke ble pakket. */
  etter?: Plassmaling
  /** Feilen når pakkingen ikke gikk. */
  feil?: string
}

/** Rapporten om plassen, i Markdown; feilet er den når en pakking ikke gikk. */
export function pakkerapport(resultater: readonly Pakkeresultat[]): { ok: boolean; rapport: string } {
  const linjer = ['## Kurateringsgrenene: plass', '']
  for (const r of resultater) {
    const { ledig } = vurderPakking(r.for)
    if (r.feil) linjer.push(`- \`${r.tabell}\`: ${mb(r.for.tabell)}, ${mb(ledig)} ledig. **Feil:** pakkingen gikk ikke: ${r.feil}`)
    else if (r.etter) linjer.push(`- \`${r.tabell}\`: pakket, ${mb(r.for.tabell)} → ${mb(r.etter.tabell)}.`)
    else linjer.push(`- \`${r.tabell}\`: ${mb(r.for.tabell)}, ${mb(ledig)} ledig. Ikke pakket (grensen er ${mb(PAKKEGRENSE_BYTE)}).`)
  }
  const forst = resultater[0]?.for.database
  const sist = [...resultater].reverse().find((r) => r.etter)?.etter?.database
  if (forst !== undefined) linjer.push('', sist === undefined ? `Databasen: ${mb(forst)}.` : `Databasen: ${mb(forst)} → ${mb(sist)}.`)
  return { ok: resultater.every((r) => !r.feil), rapport: linjer.join('\n') }
}
