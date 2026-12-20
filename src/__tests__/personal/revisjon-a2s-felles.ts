/**
 * Revisjon A2S (kvalitetsrevisjonen av personalkalenderen, del A): felles oppsett for
 * prøvene `revisjon-a2s-*`. Sandkasse med pilotens oppsett slik OUS Klinisk farmakologi har
 * det (flere statuser per dag med vaktvalget for Møte og Undervisning, og Referent som lettere
 * oppgave), funksjonene `personal`, `personal-gjentakelser` og `personal-aktiviteter` på,
 * adminB som vaktplanansvarlig, arkitektB som lokal administrator og vanligB som kollega
 * («Vis som» Alma Berg). Bare syntetiske medarbeidere.
 */
import { withMultipleStatuses, withReferentTask } from '@delt/personal/catalog'
import { addDays, holidaysForYear, weekdayIndex } from '@delt/personal/dates'
import type { PlannerState } from '@delt/personal/types'
import { appendFileSync, mkdirSync } from 'node:fs'
import type { Person } from '../hjelp/persongalleri'
import { ALT_PUBLISERT, byggPersonaldatabase, grunnlag, kalender, nyOppsettversjon, PILOT, settPublisertTil, tilstand, type Databasefeil, type Grunnlag, type Oppforing, type Personaldatabase } from './database'

export const ENDRE = 'select public.personal_endre_kalender($1, $2)'

export interface Endring {
  medarbeider: string
  dato: string
  oppforing?: string | null
  revisjon: number | null
  status: string | null
  merknad?: string
  tid?: { start: number; end: number }
  laast?: boolean
}

export interface A2S {
  p: Personaldatabase
  iDag: string
  g: Grunnlag
  id: (navn: string) => string
  /** Registreringene medarbeideren har på dagen (som lokal administrator). */
  dagen: (navn: string, dato: string) => Promise<Oppforing[]>
  statuser: (navn: string, dato: string) => Promise<string[]>
  /** `lagret`, eller `kode melding`. */
  svar: (person: Person | string, sql: string, parametre: unknown[]) => Promise<string>
  endre: (person: Person | string, endringer: Endring[]) => Promise<string>
  ny: (navn: string, dato: string, status: string, ekstra?: Partial<Endring>) => Endring
  /** Tilstanden i domenet for tidsrommet, slik appen bygger den. */
  tilstand: (fra: string, til: string, person?: Person | string) => Promise<PlannerState>
  /** Tømmer kalenderen, kladden, publiseringene, seriene og aktivitetene i Sandkasse. */
  tom: () => Promise<void>
  /** Den første dagen minst `n` dager frem med ukedagen (0 = mandag) som er arbeidsdag. */
  ukedag: (n: number, ukedag: number) => string
}

const helligdag = (d: string) => holidaysForYear(Number(d.slice(0, 4))).has(d)

export async function byggA2S({ publisert = ALT_PUBLISERT as string | null }: { publisert?: string | null } = {}): Promise<A2S> {
  const p = await byggPersonaldatabase()
  if (publisert) await settPublisertTil(p, publisert)
  for (const f of ['personal', 'personal-gjentakelser', 'personal-aktiviteter']) {
    await p.somServer((tx) =>
      tx.query(`insert into public.funksjonsgodkjenninger (funksjon, fagmiljo_id, grunnlag) values ($1, $2, 'Syntetisk godkjenning i revisjonen') on conflict do nothing`, [f, p.S]),
    )
    await p.kall('systemarkitekt', `select public.sett_funksjonsbryter($1, $2, 'på', 'Revisjon A2S')`, [f, p.S])
  }
  await p.kall('arkitektB', 'select public.personal_sett_vaktplanansvarlig($1, $2, true)', [p.S, p.id('adminB')])
  await nyOppsettversjon(p, () => withMultipleStatuses(withReferentTask(structuredClone(PILOT))) as unknown as Record<string, unknown>)
  // Alle de syntetiske medarbeiderne er kvalifisert for Referent (§6.4), som etter pilotmigrasjonen.
  await p.somServer((tx) =>
    tx.query(`insert into personal.kvalifikasjoner (medarbeider_id, status_id, fra) select m.id, 'referent', '2000-01-01' from personal.medarbeidere m where m.fagmiljo_id = $1`, [p.S]),
  )
  const g = await grunnlag(p, 'arkitektB')
  const ider = new Map(g.medarbeidere.map((m) => [m.navn, m.id]))
  const id = (navn: string) => {
    const x = ider.get(navn)
    if (!x) throw new Error(`Ukjent medarbeider ${navn}`)
    return x
  }
  await p.kall('vanligB', 'select public.personal_vis_som($1, null, $2)', [p.S, id('Alma Berg')])
  const dagen = async (navn: string, dato: string) => (await kalender(p, 'arkitektB', dato, dato)).oppforinger.filter((o) => o.medarbeider === id(navn))
  const svar = async (person: Person | string, sql: string, parametre: unknown[]) => {
    const f = await p.feil(person, sql, parametre)
    return f ? `${f.code} ${f.message}` : 'lagret'
  }
  return {
    p,
    iDag: g.i_dag,
    g,
    id,
    dagen,
    statuser: async (navn, dato) => (await dagen(navn, dato)).map((o) => o.status).sort(),
    svar,
    endre: (person, endringer) => svar(person, ENDRE, [p.S, JSON.stringify(endringer)]),
    ny: (navn, dato, status, ekstra = {}) => ({ medarbeider: id(navn), dato, oppforing: null, revisjon: null, status, ...ekstra }),
    tilstand: async (fra, til, person = 'arkitektB') => tilstand(await grunnlag(p, person), (await kalender(p, person, fra, til)).oppforinger),
    tom: () =>
      p.somServer(async (tx) => {
        await tx.query(`select set_config('personal.serieoperasjon', 'ja', true)`)
        await tx.query('delete from personal.kladder where fagmiljo_id = $1', [p.S])
        await tx.query('delete from personal.oppforinger where fagmiljo_id = $1', [p.S])
        await tx.query('delete from personal.statusserier where fagmiljo_id = $1', [p.S])
      }),
    ukedag: (n, ukedag) => {
      let d = addDays(g.i_dag, n)
      while (weekdayIndex(d) !== ukedag || helligdag(d)) d = addDays(d, 1)
      return d
    },
  }
}

export const endret = (o: Oppforing, status: string | null, ekstra: Partial<Endring> = {}): Endring => ({ medarbeider: o.medarbeider, dato: o.dato, oppforing: o.id, revisjon: o.revisjon, status, ...ekstra })

export type { Databasefeil, Oppforing, Personaldatabase }

/**
 * Skriver det en prøve observerte, til en loggfil (standard `/tmp/revisjon/a2s-logg/<navn>.txt`,
 * eller mappen i REVISJON_A2S_LOGG), så observasjonene kan leses også når prøven er grønn.
 */
export function logg(navn: string, tekst: string): void {
  const mappe = process.env.REVISJON_A2S_LOGG ?? '/tmp/revisjon/a2s-logg'
  try {
    mkdirSync(mappe, { recursive: true })
    appendFileSync(`${mappe}/${navn}.txt`, `${tekst}\n`)
  } catch {
    // Loggen er bare til hjelp.
  }
}
