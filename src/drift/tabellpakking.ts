/**
 * Gir tilbake plassen som er ledig inne i tabellene (#1078, #1280,
 * docs/db-maling.md, «Ledig plass»). Postgres gjør ikke det av seg selv: når
 * rader slettes eller byttes ut, blir plassen stående i tabellen til nye rader,
 * og databasen blir ikke mindre før tabellen pakkes (`vacuum full`). Ingenting
 * av innholdet endres eller slettes av en pakking. Den nattlige
 * lagringstidsjobben (`scripts/gruppechat-lagringstid.ts`) kjører den.
 *
 * To slags tabeller vurderes hver natt:
 *
 * - `FASTE`: arbeidshistorikken i kurateringsgrenene, som ryddes hver natt.
 *   Det meste ligger utenfor selve raden og synes ikke i anslaget under, så
 *   de måles alltid.
 * - Tabellene appen eier der databasens egen statistikk tyder på at mye er
 *   ledig (`KANDIDAT_SQL`): for eksempel FEST-tabellene, som skrives på nytt når
 *   alle legemidlene er endret. Anslaget leser ikke tabellene og kan bomme, så
 *   en tabell pakkes bare når den nøyaktige målingen sier det samme.
 *
 * Ingen innhold leses ut: bare navn på tabeller og kolonner, og størrelser.
 */

const MB = 1024 * 1024

export interface Pakketabell {
  tabell: string
  /** Kolonnene som holder innholdet som måles. */
  kolonner: readonly string[]
  /** Pakkes når minst så mye er ledig. */
  grense: number
}

/**
 * Rydding og arkivering (#1284) tømmer innhold her hver natt, og nye rader
 * bruker plassen. Grensen er så høy at tabellen ikke skrives på nytt hver natt,
 * og så lav at en travel periode ikke blir stående som tom plass.
 */
export const FASTE: readonly Pakketabell[] = [
  { tabell: 'kuratering.grenrevisjoner', kolonner: ['innhold', 'forhandsvisning', 'teknisk'], grense: 10 * MB },
  { tabell: 'kuratering.dokumenter', kolonner: ['innhold'], grense: 10 * MB },
]

/** De andre tabellene pakkes når minst så mye av dem er ledig: så mye at det monner, og en så stor del at det ikke bare er vanlig slingringsmonn. */
export const KANDIDATGRENSE_BYTE = 5 * MB
export const KANDIDATANDEL = 1 / 3

/** Det en rad bruker utenom kolonnene: radhodet og pekeren til raden. */
const RADTILLEGG_BYTE = 28

/** `true` for navn som kan stå i en spørring uten anførselstegn; andre tabeller vurderes ikke. */
const VANLIG_NAVN = '^[a-z_][a-z0-9_]*$'

/**
 * Tabellene som kan ha nok ledig plass, etter antallet rader og de vanlige
 * kolonnebreddene databasen selv holder rede på. Leser ingen tabell. Bare
 * tabellene med samme eier som appens egne: Supabases egne røres ikke. En
 * tabell uten kjent radantall (`reltuples` -1) er ikke vurdert ennå.
 */
export const KANDIDAT_SQL = `
  with tabeller as (
    select c.oid, n.nspname, c.relname, c.reltuples, pg_relation_size(c.oid)::float8 as storrelse
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where c.relkind = 'r' and c.relpersistence = 'p' and c.reltuples >= 0
      and n.nspname !~ '^pg_' and n.nspname <> 'information_schema'
      and c.relowner = (select k.relowner from pg_class k where k.oid = '${FASTE[0]!.tabell}'::regclass)
      and n.nspname ~ '${VANLIG_NAVN}' and c.relname ~ '${VANLIG_NAVN}'
      and n.nspname || '.' || c.relname <> all (array[${FASTE.map((t) => `'${t.tabell}'`).join(', ')}])
      and pg_relation_size(c.oid) >= ${KANDIDATGRENSE_BYTE}
  )
  select t.nspname || '.' || t.relname as tabell, k.kolonner
  from tabeller t
  cross join lateral (
    select array_agg(a.attname::text order by a.attnum) as kolonner, count(*) as antall,
      count(s.attname) as kjente, coalesce(sum(s.avg_width * (1 - s.null_frac)), 0) as bredde
    from pg_attribute a
    left join pg_stats s on s.schemaname = t.nspname and s.tablename = t.relname and s.attname = a.attname and not s.inherited
    where a.attrelid = t.oid and a.attnum > 0 and not a.attisdropped
  ) k
  where k.antall > 0 and (k.kjente = k.antall or t.reltuples = 0)
    and not exists (select 1 from unnest(k.kolonner) x where x !~ '${VANLIG_NAVN}')
    and t.storrelse - t.reltuples * (k.bredde + ${RADTILLEGG_BYTE}) >= greatest(${KANDIDATGRENSE_BYTE}, t.storrelse * ${KANDIDATANDEL})
  order by t.storrelse desc
`

export interface Plassmaling {
  /** Hele databasen. */
  database: number
  /** Tabellen med det store innholdet, uten indeksene. */
  tabell: number
  /** Det som faktisk står i kolonnene, med det radene selv bruker. */
  innhold: number
}

/** Størrelsen på databasen og tabellen, og hvor mye kolonnene faktisk holder. Leser ikke innholdet. */
export const plassSql = ({ tabell, kolonner }: Pick<Pakketabell, 'tabell' | 'kolonner'>) => `
  select
    pg_database_size(current_database())::float8 as database,
    pg_table_size('${tabell}'::regclass)::float8 as tabell,
    (select coalesce(sum(${kolonner.map((k) => `coalesce(pg_column_size(t.${k}), 0)`).join(' + ')}), 0)::float8 + count(*) * ${RADTILLEGG_BYTE} from ${tabell} t) as innhold
`

/** Pakker tabellen. Låser den mens det står på; kjøres derfor bare om natten og bare over grensen. */
export const pakkSql = ({ tabell }: Pick<Pakketabell, 'tabell'>) => `vacuum full ${tabell}`

/** Det som er ledig inne i tabellen, og om det er nok til at den skal pakkes. */
export function vurderPakking(maling: Plassmaling, grense: number): { ledig: number; pakkes: boolean } {
  const ledig = Math.max(0, maling.tabell - maling.innhold)
  return { ledig, pakkes: ledig >= grense }
}

/** Så lenge får én pakking stå på før kallet gis opp. */
export const PAKKEFRIST_MS = 10 * 60_000

/** Kjører en spørring mot databasen (`sql` i `./managementApi.ts`, eller testdatabasen). */
export type Kjor = <T>(sporring: string, valg?: { skriver?: boolean; forsok?: number; fristMs?: number }) => Promise<T[]>

export interface Pakkeresultat {
  tabell: string
  grense: number
  for: Plassmaling
  /** Målingen etter pakkingen; mangler når tabellen ikke ble pakket. */
  etter?: Plassmaling
  /** Feilen når pakkingen ikke gikk. */
  feil?: string
}

/**
 * Måler tabellene og pakker dem som har nok ledig plass. En pakking som svarer
 * med en feil, kan likevel ha gått (svaret kan ryke før databasen er ferdig);
 * den prøves ikke på nytt samme natt, og neste natts måling viser utfallet.
 */
export async function pakkVedBehov(kjor: Kjor): Promise<Pakkeresultat[]> {
  const mal = async (tabell: Pakketabell) => {
    const [maling] = await kjor<Plassmaling>(plassSql(tabell))
    if (!maling) throw new Error('Databasen svarte uten rader.')
    return maling
  }
  const resultater: Pakkeresultat[] = []
  const vurder = async (tabell: Pakketabell, andel: number) => {
    const maling = await mal(tabell)
    const resultat: Pakkeresultat = { tabell: tabell.tabell, grense: Math.max(tabell.grense, maling.tabell * andel), for: maling }
    resultater.push(resultat)
    if (!vurderPakking(maling, resultat.grense).pakkes) return
    try {
      await kjor(pakkSql(tabell), { skriver: true, forsok: 1, fristMs: PAKKEFRIST_MS })
      resultat.etter = await mal(tabell)
    } catch (feil) {
      resultat.feil = feil instanceof Error ? feil.message : String(feil)
    }
  }
  for (const tabell of FASTE) await vurder(tabell, 0)
  for (const { tabell, kolonner } of await kjor<Pick<Pakketabell, 'tabell' | 'kolonner'>>(KANDIDAT_SQL)) {
    await vurder({ tabell, kolonner, grense: KANDIDATGRENSE_BYTE }, KANDIDATANDEL)
  }
  return resultater
}

const mb = (byte: number) => `${(byte / MB).toFixed(1).replace('.', ',')} MB`

/** Rapporten om plassen, i Markdown; feilet er den når en pakking ikke gikk. */
export function pakkerapport(resultater: readonly Pakkeresultat[]): { ok: boolean; rapport: string } {
  const linjer = ['## Plassen i databasen', '']
  for (const r of resultater) {
    const { ledig } = vurderPakking(r.for, r.grense)
    if (r.feil) linjer.push(`- \`${r.tabell}\`: ${mb(r.for.tabell)}, ${mb(ledig)} ledig. **Feil:** pakkingen gikk ikke: ${r.feil}`)
    else if (r.etter) linjer.push(`- \`${r.tabell}\`: pakket, ${mb(r.for.tabell)} → ${mb(r.etter.tabell)}.`)
    else linjer.push(`- \`${r.tabell}\`: ${mb(r.for.tabell)}, ${mb(ledig)} ledig. Ikke pakket (grensen er ${mb(r.grense)}).`)
  }
  const forst = resultater[0]?.for.database
  const sist = [...resultater].reverse().find((r) => r.etter)?.etter?.database
  if (forst !== undefined) linjer.push('', sist === undefined ? `Databasen: ${mb(forst)}.` : `Databasen: ${mb(forst)} → ${mb(sist)}.`)
  return { ok: resultater.every((r) => !r.feil), rapport: linjer.join('\n') }
}
