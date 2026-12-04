/**
 * Kallene for de gjentakende statusene (#701, A2, docs/personal-aktiviteter.md
 * §9.4): seriene som gjelder fra i dag, en ny serie og en endring eller
 * sletting fra en dato. Databasen avgjør rollen, funksjonen, reglene og
 * konfliktene på nytt ved hvert kall; forekomstene er vanlige registreringer i
 * kalenderen og kommer med den.
 */
import type { Gjentakelse } from '@delt/personal/gjentakelse'
import type { Serieunntak, Seriekonflikt, Statusserie } from '@delt/personal/statusserier'
import type { IsoDate, TimeRange } from '@delt/personal/types'
import { klient } from '../../auth/klient'
import { liste, objekt, tall, tekst } from '../kalender/data'
import { tilKalenderfeil } from '../kalender/api'

/** Innholdet i en serie, som kommandoene tar imot det. */
export interface Serieinnhold {
  status: string
  tid?: TimeRange
  merknad?: string
  regel: Gjentakelse
}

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

const ART = new Set(['utelatt', 'slettet', 'endret', 'hoppet_over'])

/** Én serie slik `personal.statusserie_json` gir den, eller `null` når den mangler noe. */
export function lesStatusserie(v: unknown): Statusserie | null {
  const o = objekt(v)
  const id = tekst(o.id)
  const rot = tekst(o.rot)
  const medarbeider = tekst(o.medarbeider)
  const status = tekst(o.status)
  const start = tekst(o.start)
  const revisjon = tall(o.revisjon)
  const regel = objekt(o.regel) as unknown as Gjentakelse
  if (!id || !rot || !medarbeider || !status || !start || revisjon === null || !regel.frekvens) return null
  const t = objekt(o.tid)
  const tid = tall(t.start) !== null && tall(t.end) !== null ? { start: t.start as number, end: t.end as number } : undefined
  const unntak: Serieunntak[] = liste(o.unntak).flatMap((u) => {
    const x = objekt(u)
    const dato = tekst(x.dato)
    const art = tekst(x.art)
    if (!dato || !art || !ART.has(art)) return []
    const grunn = tekst(x.grunn)
    return [{ dato, art: art as Serieunntak['art'], ...(grunn ? { grunn } : {}) }]
  })
  const merknad = tekst(o.merknad)
  const til = tekst(o.til)
  return { id, rot, medarbeider, status, start, regel, revisjon, unntak, ...(tid ? { tid } : {}), ...(merknad ? { merknad } : {}), ...(til ? { til } : {}) }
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

async function kall<T>(funksjon: string, argumenter: Record<string, unknown>, les: (svar: unknown) => T): Promise<T> {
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

const serieFra = (svar: unknown, felt: string) => lesStatusserie(objekt(svar)[felt])

/** Ny serie for medarbeideren fra `start`; `utelat` er datoene som er valgt bort etter konfliktene. */
export const lagreStatusserie = (fagmiljo: string, medarbeider: string, start: IsoDate, innhold: Serieinnhold, utelat: readonly IsoDate[] = []) =>
  kall('personal_lagre_statusserie', { fagmiljo, serie: { medarbeider, start, ...innhold }, utelat: utelat.length ? utelat : null }, (svar) => serieFra(svar, 'serie'))

/**
 * Endrer serien fra og med `fra` (en ny del fra den datoen, eller hele serien
 * når `fra` er starten), eller sletter den derfra når `ny` er `null`.
 */
export const endreStatusserie = (fagmiljo: string, s: Statusserie, fra: IsoDate, ny: Serieinnhold | null, utelat: readonly IsoDate[] = []) =>
  kall(
    'personal_endre_statusserie',
    { fagmiljo, serie: s.id, forventet_revisjon: s.revisjon, fra, ny, utelat: utelat.length ? utelat : null },
    (svar) => ({ serie: serieFra(svar, 'serie'), forrige: serieFra(svar, 'forrige') }),
  )
