/**
 * Lista over ferieønsker i fanen Ferie (#1041, docs/personal.md §6.6), uten
 * React: hvilket valg et ønske står på, hva valget lagres som, utvalget,
 * filtrene, grupperingen og hva den samlede bekreftelsen gjelder.
 *
 * Bekreftelsen gjelder alltid alle vurderte ønsker, også dem filtrene og
 * utvalget skjuler, så det aldri er uklart hva som bekreftes; hvor mange som
 * er skjult, sies i dialogen.
 */
import type { Onskedel, Vurdering } from '@delt/personal/ferie'
import type { IsoDate } from '@delt/personal/types'
import type { Ferieonske } from './api'

/** Valget for et ønske i knapperekken: ikke vurdert, godkjenn, avvis, eller delt opp i deler med hver sin vurdering. */
export type Vurderingsvalg = Vurdering | 'ingen' | 'delt'

/** Et ønske er det samme ønsket så lenge medarbeideren, arten og datoene er de samme (også datoene inni). */
export const onskenokkel = (o: Pick<Ferieonske, 'medarbeider' | 'art' | 'datoer'>): string => `${o.medarbeider}|${o.art}|${o.datoer.join(',')}`

/** Delene ønsket står med: de lagrede, eller hele ønsket som én del uten vurdering. */
export const delene = (o: Pick<Ferieonske, 'fra' | 'til' | 'vurdering'>): Onskedel[] => o.vurdering?.deler ?? [{ fra: o.fra, til: o.til }]

export function valgFor(o: Pick<Ferieonske, 'fra' | 'til' | 'vurdering'>): Vurderingsvalg {
  const d = delene(o)
  return d.length > 1 ? 'delt' : (d[0]?.vurdering ?? 'ingen')
}

/** Delene et valg for hele ønsket lagres som: én del, med vurderingen når den finnes. */
export const delerFor = (o: Pick<Ferieonske, 'fra' | 'til'>, valg: Vurdering | 'ingen'): Onskedel[] => [
  valg === 'ingen' ? { fra: o.fra, til: o.til } : { fra: o.fra, til: o.til, vurdering: valg },
]

// --- Utvalget, filtrene og grupperingen ---------------------------------------------------------

/** Hvilke ønsker lista viser: ønskene om fri, ferien medarbeiderne har lagt inn selv uten godkjenning, eller begge. */
export type Utvalg = 'onsker' | 'ferie' | 'begge'
export const UTVALG: readonly { verdi: Utvalg; merke: string }[] = [
  { verdi: 'onsker', merke: 'Ferieønsker' },
  { verdi: 'ferie', merke: 'Ferie uten ledergodkjenning' },
  { verdi: 'begge', merke: 'Begge' },
]

export type Gruppering = 'medarbeider' | 'start'
export const GRUPPERINGER: readonly { verdi: Gruppering; merke: string }[] = [
  { verdi: 'medarbeider', merke: 'Medarbeider' },
  { verdi: 'start', merke: 'Startdato' },
]

export type Vurderingsfilter = 'alle' | Exclude<Vurderingsvalg, 'delt'>

export interface Feriefilter {
  /** Ønsker som har minst én dag fra og med `fra` til og med `til`; tom: uten grense. */
  fra: IsoDate | ''
  til: IsoDate | ''
  vurdering: Vurderingsfilter
  /** Medarbeiderens ID; tom: alle. */
  medarbeider: string
}

export const UTEN_FILTER: Feriefilter = { fra: '', til: '', vurdering: 'alle', medarbeider: '' }

export const erFiltrert = (f: Feriefilter): boolean => f.fra !== '' || f.til !== '' || f.vurdering !== 'alle' || f.medarbeider !== ''

export const iUtvalg = (o: Pick<Ferieonske, 'art'>, u: Utvalg): boolean => u === 'begge' || (u === 'onsker') === (o.art === 'onske')

/** Et delt ønske passer filteret på en vurdering når en av delene har den. */
function harVurdering(o: Ferieonske, v: Vurderingsfilter): boolean {
  if (v === 'alle') return true
  return delene(o).some((d) => (d.vurdering ?? 'ingen') === v)
}

export const passer = (o: Ferieonske, u: Utvalg, f: Feriefilter): boolean =>
  iUtvalg(o, u) &&
  (!f.fra || o.til >= f.fra) &&
  (!f.til || o.fra <= f.til) &&
  (!f.medarbeider || o.medarbeider === f.medarbeider) &&
  harVurdering(o, f.vurdering)

export interface Ferieonskegruppe {
  nokkel: string
  tittel: string
  onsker: Ferieonske[]
}

const MANEDSNAVN = new Intl.DateTimeFormat('nb-NO', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const manedsnavn = (dato: IsoDate): string => {
  const t = MANEDSNAVN.format(new Date(`${dato.slice(0, 7)}-01T00:00:00Z`))
  return t.charAt(0).toUpperCase() + t.slice(1)
}

const etterStart = (a: Ferieonske, b: Ferieonske, navn: (id: string) => string) =>
  a.fra.localeCompare(b.fra) || navn(a.medarbeider).localeCompare(navn(b.medarbeider), 'nb') || a.art.localeCompare(b.art)

/**
 * Ønskene i grupper: per medarbeider (etter navnet, ønskene etter start) eller
 * per måned de begynner i (etter start, så navnet).
 */
export function grupper(onsker: readonly Ferieonske[], g: Gruppering, navn: (id: string) => string): Ferieonskegruppe[] {
  const grupper = new Map<string, Ferieonskegruppe>()
  const sortert = [...onsker].sort((a, b) => etterStart(a, b, navn))
  for (const o of sortert) {
    const nokkel = g === 'medarbeider' ? o.medarbeider : o.fra.slice(0, 7)
    let gruppe = grupper.get(nokkel)
    if (!gruppe) grupper.set(nokkel, (gruppe = { nokkel, tittel: g === 'medarbeider' ? navn(o.medarbeider) : manedsnavn(o.fra), onsker: [] }))
    gruppe.onsker.push(o)
  }
  const liste = [...grupper.values()]
  return g === 'medarbeider' ? liste.sort((a, b) => a.tittel.localeCompare(b.tittel, 'nb')) : liste
}

// --- Bekreftelsen -------------------------------------------------------------------------------

export interface Bekreftelsesgrunnlag {
  /** Vurderingene som bekreftes, med revisjonen som ble sett. */
  vurderinger: { id: string; revisjon: number }[]
  /** Hvor mange deler som godkjennes og avvises. */
  godkjent: number
  avvist: number
  /** Egenregistrert ferie som avvises: ferien fjernes fra kalenderen, som må sies uttrykkelig. */
  ferieAvvist: Ferieonske[]
  /** Vurderte ønsker som filtrene eller utvalget skjuler nå. */
  skjult: number
}

/** Hva bekreftelsen gjelder: alle vurderte ønsker, også de skjulte (`synlig`). «Ikke vurdert» røres ikke. */
export function tilBekreftelse(onsker: readonly Ferieonske[], synlig: (o: Ferieonske) => boolean): Bekreftelsesgrunnlag {
  const g: Bekreftelsesgrunnlag = { vurderinger: [], godkjent: 0, avvist: 0, ferieAvvist: [], skjult: 0 }
  for (const o of onsker) {
    const v = o.vurdering
    const deler = delene(o)
    const godkjent = deler.filter((d) => d.vurdering === 'godkjenn').length
    const avvist = deler.filter((d) => d.vurdering === 'avvis').length
    if (!v || godkjent + avvist === 0) continue
    g.vurderinger.push({ id: v.id, revisjon: v.revisjon })
    g.godkjent += godkjent
    g.avvist += avvist
    if (o.art === 'ferie' && avvist) g.ferieAvvist.push(o)
    if (!synlig(o)) g.skjult += 1
  }
  return g
}

/** «1 godkjenning», «3 avvisninger». */
export const antall = (n: number, en: string, flere: string): string => `${n} ${n === 1 ? en : flere}`
