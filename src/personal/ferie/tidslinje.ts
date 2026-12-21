/**
 * Tidslinjen i fanen Ferie (#1047, docs/personal.md §6.6), uten React: dagene
 * den viser, og for hver medarbeider med synlige ønsker hva hver dag har.
 *
 * - Ønskene (og ferien lagt inn uten godkjenning) står med delene og den
 *   foreløpige vurderingen, slik de vises i lista.
 * - Ellers viser raden kalenderen: godkjent ferie (med hake), ferie uten
 *   godkjenning, og annet fravær dempet (status som ikke er til stede).
 *
 * Løpene følger kalenderens perioder: de går over helg og fridager uten noe
 * registrert (`somSpenn` med brodagene), ikke over en arbeidsdag uten fravær.
 */
import { addDays, eachDay, startOfWeek } from '@delt/personal/dates'
import type { Onskedel, Vurdering } from '@delt/personal/ferie'
import { vacationOf } from '@delt/personal/ferie'
import { somSpenn } from '@delt/personal/perioder'
import { entriesAt, presenceOf, rulesForDate } from '@delt/personal/rules'
import type { IsoDate, PlannerState } from '@delt/personal/types'
import { godkjentPaa, type Ferieonske, type Godkjente } from './api'
import { delene, delspenn, onskenokkel } from './modell'

/** Høyst så mange dager på tidslinjen (det kalenderen gir på én gang). */
export const TIDSLINJE_HOYST = 399

/**
 * Dagene tidslinjen viser: fra mandagen i uka det første ønsket begynner i til
 * den siste dagen i ønskene, høyst `TIDSLINJE_HOYST` dager, så den ikke kan
 * rulles forbi den siste feriedagen (#1229). Et ønske som begynner etter de
 * `TIDSLINJE_HOYST` dagene, strekker den ikke ut i tomme dager; det står ikke
 * på tidslinjen (`senereOnsker`). `null` uten ønsker.
 */
export function tidslinjedager(onsker: readonly Pick<Ferieonske, 'fra' | 'til'>[]): { fra: IsoDate; til: IsoDate } | null {
  if (!onsker.length) return null
  const forste = onsker.reduce((m, o) => (o.fra < m ? o.fra : m), onsker[0]!.fra)
  const fra = startOfWeek(forste)
  const hoyst = addDays(fra, TIDSLINJE_HOYST - 1)
  const siste = onsker.reduce((m, o) => (o.fra <= hoyst && o.til > m ? o.til : m), forste)
  return { fra, til: siste < hoyst ? siste : hoyst }
}

/** Ønskene som begynner etter dagene tidslinjen viser, og derfor ikke står på den. */
export const senereOnsker = <T extends Pick<Ferieonske, 'fra'>>(onsker: readonly T[], dager: { til: IsoDate }): T[] => onsker.filter((o) => o.fra > dager.til)

/** Kalenderens innhold på en dag uten synlig ønske. */
export type Kalenderslag = 'godkjent' | 'ferie' | 'borte'

export interface Kalenderlop {
  fra: IsoDate
  til: IsoDate
  slag: Kalenderslag
}

export interface Onskelop {
  fra: IsoDate
  til: IsoDate
  /** Ønsket løpet hører til (`onskenokkel`). */
  onske: string
  art: Ferieonske['art']
  vurdering?: Vurdering
}

export interface Tidslinjerad {
  medarbeider: string
  kalender: Kalenderlop[]
  onsker: Onskelop[]
}

const SLAGENE: readonly Kalenderslag[] = ['godkjent', 'ferie', 'borte']

/**
 * Radene: én per medarbeider med minst ett av ønskene, i rekkefølgen
 * `rekkefolge` gir. `godkjente` er datoene med godkjenning (`cellKey`,
 * `personal_ferie_kalender`); `bro` er brodagene (`periodenesBrodager`).
 */
export function tidslinjerader(
  state: PlannerState,
  onsker: readonly Ferieonske[],
  godkjente: Godkjente,
  dager: { fra: IsoDate; til: IsoDate },
  iDag: IsoDate,
  bro: (dato: IsoDate) => boolean,
  rekkefolge: (a: string, b: string) => number,
): Tidslinjerad[] {
  const per = new Map<string, Ferieonske[]>()
  for (const o of onsker) (per.get(o.medarbeider) ?? per.set(o.medarbeider, []).get(o.medarbeider)!).push(o)
  const datoene = eachDay(dager.fra, dager.til)
  return [...per.keys()].sort(rekkefolge).map((m) => {
    const egne = per.get(m)!
    const iOnske = (d: IsoDate) => egne.some((o) => o.fra <= d && d <= o.til)
    const paa = new Map(datoene.map((d) => [d, iOnske(d) ? undefined : kalenderslag(state, m, d, godkjente, iDag)]))
    const slag = new Map<Kalenderslag, IsoDate[]>()
    for (const [d, s] of paa) if (s) (slag.get(s) ?? slag.set(s, []).get(s)!).push(d)
    // Et løp går over brodager uten noe annet registrert, aldri over et ønske eller en annen slags dag.
    const ledig = (d: IsoDate) => bro(d) && !iOnske(d) && !paa.get(d)
    return {
      medarbeider: m,
      kalender: SLAGENE.flatMap((s) => somSpenn(slag.get(s) ?? [], ledig).map((l) => ({ ...l, slag: s }))).sort((a, b) => a.fra.localeCompare(b.fra)),
      onsker: egne
        .flatMap((o) => delene(o).map((d: Onskedel) => ({ ...delspenn(o, d), onske: onskenokkel(o), art: o.art, ...(d.vurdering ? { vurdering: d.vurdering } : {}) })))
        .filter((l) => l.til >= dager.fra && l.fra <= dager.til)
        .sort((a, b) => a.fra.localeCompare(b.fra)),
    }
  })
}

/** Hva kalenderen har for medarbeideren på dagen, sett fra ferien: godkjent ferie, ferie uten godkjenning eller annet fravær. */
export function kalenderslag(state: PlannerState, medarbeider: string, dato: IsoDate, godkjente: Godkjente, iDag: IsoDate): Kalenderslag | undefined {
  const entries = entriesAt(state, medarbeider, dato, iDag)
  if (!entries.length) return undefined
  // Ferien vises også når en annen status samme dag er hovedstatusen (#1028).
  const ferie = vacationOf(rulesForDate(state, dato, iDag))?.vacationStatus
  if (entries.some((e) => e.statusId === ferie)) return ferie && godkjentPaa(godkjente, medarbeider, dato, ferie, ferie) ? 'godkjent' : 'ferie'
  return presenceOf(state, medarbeider, dato, iDag) === 'away' ? 'borte' : undefined
}
