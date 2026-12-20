/**
 * Kallene for de gjentakende statusene (#701, A2, docs/personal-aktiviteter.md
 * §9.3–9.4): seriene som gjelder fra i dag, en ny serie og en endring av den.
 * Hver kommando sender hele den ønskede listen av deler (se
 * `@delt/personal/statusserier`); databasen avgjør rollen, funksjonen,
 * reglene og konfliktene på nytt ved hvert kall og endrer aldri noe før i
 * dag. Forekomstene er vanlige registreringer i kalenderen og kommer med den.
 */
import type { Gjentakelse } from '@delt/personal/gjentakelse'
import type { Seriedel, Seriekonflikt, Serieunntak, Statusserie } from '@delt/personal/statusserier'
import type { IsoDate } from '@delt/personal/types'
import { klient } from '../../auth/klient'
import { liste, objekt, tall, tekst } from '../kalender/data'
import { lesEndredeCeller, tilKalenderfeil, type Endretcelle } from '../kalender/api'

/**
 * Datoene serien ikke kan få (opptatt eller mot reglene). Ingenting er lagret;
 * kallet kan gjentas med datoene valgt bort.
 */
export class Seriekonflikter extends Error {
  constructor(
    message: string,
    readonly konflikter: readonly Seriekonflikt[],
  ) {
    super(message)
    this.name = 'Seriekonflikter'
  }
}

/**
 * Registreringen en ny serie tar med seg (den brukeren åpnet), med
 * revisjonen brukeren så: den eneste registreringen en serie overtar uten å
 * velge den bort. Med `frigi` (angre av opprettelsen, #752) gis den tilbake
 * som den vanlige registreringen den var, i stedet for å fjernes.
 */
export interface Seriekilde {
  dato: IsoDate
  revisjon?: number
  frigi?: true
}

const ART = new Set<string>(['utelatt', 'slettet', 'endret', 'hoppet_over'])

/** Et unntak slik angre og gjør om sender det: datoen og arten. */
export type Unntaksvalg = Pick<Serieunntak, 'dato' | 'art'>

/** Unntakene fra i dag slik angre og gjør om sender dem. */
export const unntaksvalg = (s: Pick<Statusserie, 'unntak'> | null): Unntaksvalg[] => (s?.unntak ?? []).map(({ dato, art }) => ({ dato, art }))

/** Én del slik `personal.seriedel_json` gir den, eller `null` når den mangler noe. */
export function lesDel(v: unknown): Seriedel | null {
  const o = objekt(v)
  const fra = tekst(o.fra)
  const anker = tekst(o.anker)
  const status = tekst(o.status)
  const regel = objekt(o.regel) as unknown as Gjentakelse
  if (!fra || !anker || !status || !regel.frekvens) return null
  const t = objekt(o.tid)
  const start = tall(t.start)
  const end = tall(t.end)
  const til = tekst(o.til)
  const merknad = tekst(o.merknad)
  return { fra, anker, status, regel, ...(til ? { til } : {}), ...(start !== null && end !== null ? { tid: { start, end } } : {}), ...(merknad ? { merknad } : {}) }
}

function lesUnntak(v: unknown): Serieunntak[] {
  return liste(v).flatMap((u) => {
    const x = objekt(u)
    const dato = tekst(x.dato)
    const art = tekst(x.art)
    if (!dato || !art || !ART.has(art)) return []
    const grunn = tekst(x.grunn)
    const oppforing = tekst(x.oppforing)
    return [{ dato, art: art as Serieunntak['art'], ...(grunn ? { grunn } : {}), ...(oppforing ? { oppforing } : {}) }]
  })
}

/** Én serie slik `personal.statusserie_json` gir den, eller `null` når den mangler noe. */
export function lesStatusserie(v: unknown): Statusserie | null {
  const o = objekt(v)
  const id = tekst(o.id)
  const medarbeider = tekst(o.medarbeider)
  const revisjon = tall(o.revisjon)
  if (!id || !medarbeider || revisjon === null) return null
  const deler = liste(o.deler).map(lesDel)
  if (deler.some((d) => !d)) return null
  const siste = tekst(o.siste)
  return { id, medarbeider, revisjon, deler: deler as Seriedel[], unntak: lesUnntak(o.unntak), ...(siste ? { siste } : {}) }
}

function lesKonflikter(detaljer: string | undefined): Seriekonflikt[] | null {
  try {
    const k = (JSON.parse(detaljer ?? '') as { konflikter?: unknown }).konflikter
    if (!Array.isArray(k)) return null
    return k.flatMap((x) => {
      const o = objekt(x)
      const dato = tekst(o.dato)
      const grunn = tekst(o.grunn)
      return dato && grunn ? [{ dato, grunn }] : []
    })
  } catch {
    return null
  }
}

/** Et kall som gir datoene en serie ikke kan få som `Seriekonflikter`, ellers feilen som `Kalenderfeil`. */
export async function kall<T>(funksjon: string, argumenter: Record<string, unknown>, les: (svar: unknown) => T): Promise<T> {
  const { data, error } = await klient().rpc(funksjon, argumenter)
  if (error) {
    const konflikter = error.code === '22023' ? lesKonflikter((error as { details?: string }).details) : null
    if (konflikter?.length) throw new Seriekonflikter(error.message, konflikter)
    throw tilKalenderfeil(error)
  }
  return les(data)
}

/** Seriene som gjelder fra i dag: egne for kollegaen, alle for planleggerne. */
export const hentStatusserier = (fagmiljo: string): Promise<Statusserie[]> =>
  kall('personal_statusserier', { fagmiljo }, (svar) => liste(svar).flatMap((s) => lesStatusserie(s) ?? []))

const valg = (kilde: Seriekilde | null | undefined, utelat: readonly IsoDate[]) => ({ kilde: kilde ?? null, utelat: utelat.length ? utelat : null })
const serien = (svar: unknown) => lesStatusserie(objekt(svar).serie)

/** Ny serie for medarbeideren; `utelat` er datoene som er valgt bort etter konfliktene. */
export const lagreStatusserie = (fagmiljo: string, medarbeider: string, deler: readonly Seriedel[], kilde?: Seriekilde | null, utelat: readonly IsoDate[] = []) =>
  kall('personal_lagre_statusserie', { fagmiljo, medarbeider, deler, ...valg(kilde, utelat) }, serien)

/**
 * Gir serien hele den nye listen av deler (fra `endreFra`). Med en annen
 * revisjon enn databasen har, avvises kallet (PT409) og ingenting endres.
 * `unntak` er unntakene fra i dag serien skal ha, med dato og art (angre og
 * gjør om: settet før eller etter kommandoen; grunnen gir serveren tilbake
 * fra revisjonssporet), ellers står de som de er.
 */
export const endreStatusserie = (
  fagmiljo: string,
  s: Pick<Statusserie, 'id' | 'revisjon'>,
  deler: readonly Seriedel[],
  kilde?: Seriekilde | null,
  utelat: readonly IsoDate[] = [],
  unntak: readonly Unntaksvalg[] | null = null,
) =>
  kall('personal_endre_statusserie', { fagmiljo, serie: s.id, forventet_revisjon: s.revisjon, deler, ...valg(kilde, utelat), unntak }, serien)

/**
 * Angre av «Bare denne dagen»: knytter registreringen på datoen til serien igjen,
 * med revisjonen cellen fikk da den ble gitt tilbake. Gir cellen.
 */
export const gjenopprettForekomst = (fagmiljo: string, serie: string, dato: IsoDate, revisjon: number): Promise<Endretcelle[]> =>
  kall('personal_gjenopprett_serieforekomst', { fagmiljo, serie, dato, revisjon }, lesEndredeCeller)

/** Et steg kalenderens Angre og Gjør om kan ta (`Motsteg` i `Kalenderdata`). */
export interface Serieresultat {
  serie: Statusserie
  /** Datoene som var opptatt og ble hoppet over. */
  utelatt: readonly IsoDate[]
}

/**
 * Gir serien `deler` og unntakene `unntak`, og velger bort datoene som er
 * opptatt, med beskjed om dem: det angre og gjør om gjør, der brukeren ikke
 * kan velge først.
 */
export async function settDelerUtenKonflikter(
  fagmiljo: string,
  s: Pick<Statusserie, 'id' | 'revisjon'>,
  deler: readonly Seriedel[],
  unntak: readonly Unntaksvalg[],
  kilde: Seriekilde | null = null,
): Promise<Serieresultat> {
  try {
    const serie = await endreStatusserie(fagmiljo, s, deler, kilde, [], unntak)
    if (!serie) throw new Error('Gjentakelsen kunne ikke leses.')
    return { serie, utelatt: [] }
  } catch (e) {
    if (!(e instanceof Seriekonflikter)) throw e
    const utelatt = e.konflikter.map((x) => x.dato)
    const serie = await endreStatusserie(fagmiljo, s, deler, kilde, utelatt, unntak)
    if (!serie) throw new Error('Gjentakelsen kunne ikke leses.')
    return { serie, utelatt }
  }
}
