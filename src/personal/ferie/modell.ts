/**
 * Lista over ferieønsker i fanen Ferie (#1041, docs/personal.md §6.6), uten
 * React: hvilket valg et ønske står på, hva valget lagres som, utvalget,
 * filtrene, grupperingen og hva den samlede bekreftelsen gjelder.
 *
 * Bekreftelsen gjelder alltid alle vurderte ønsker, også dem filtrene og
 * utvalget skjuler, så det aldri er uklart hva som bekreftes; hvor mange som
 * er skjult, sies i dialogen.
 */
import { addDays } from '@delt/personal/dates'
import { statusAvArt, type Onskeart, type Onskedel, type Vurdering } from '@delt/personal/ferie'
import { periodenesBrodager } from '@delt/personal/rules'
import type { IsoDate } from '@delt/personal/types'
import type { Personalgrunnlag } from '../grunnlag'
import { byggTilstand, lesKalendergrunnlag } from '../kalender/data'
import type { Ferieonske, Feriesak, Ferievedtak } from './api'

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

// --- Delvis vurdering (#1048) -------------------------------------------------------------------

/** Ønskedatoene i en del. */
export const delensDatoer = (o: Pick<Ferieonske, 'datoer'>, d: Onskedel): IsoDate[] => o.datoer.filter((x) => d.fra <= x && x <= d.til)

/** Delen slik den vises: fra den første til den siste ønskedatoen i den (en del kan begynne i en helg etter oppdelingen). */
export function delspenn(o: Pick<Ferieonske, 'datoer'>, d: Onskedel): { fra: IsoDate; til: IsoDate } {
  const x = delensDatoer(o, d)
  return { fra: x[0] ?? d.fra, til: x[x.length - 1] ?? d.til }
}

/** Én vurdert del slik bekreftelsen gjelder den: datoene fra i dag. */
export interface Bekreftelsesdel {
  nokkel: string
  fra: IsoDate
  til: IsoDate
  godkjent: boolean
}

/**
 * Delene av ønsket som bekreftes: de vurderte, med datoene fra i dag. Passerte
 * dager i et ønske som har begynt, står som de ble, og en del uten datoer fra
 * i dag bekreftes ikke (A-REV-03, som `personal_bekreft_ferie`).
 */
export const bekreftelsesdeler = (o: Pick<Ferieonske, 'fra' | 'til' | 'vurdering' | 'datoer'>, iDag: IsoDate): Bekreftelsesdel[] =>
  delene(o).flatMap((d) => {
    const datoer = d.vurdering ? delensDatoer(o, d).filter((x) => x >= iDag) : []
    return datoer.length ? [{ nokkel: `${d.fra}|${d.til}`, fra: datoer[0]!, til: datoer[datoer.length - 1]!, godkjent: d.vurdering === 'godkjenn' }] : []
  })

/** Datoene ønsket kan deles etter: hver ønskedato med en senere ønskedato i den samme delen. */
export const delingspunkter = (o: Pick<Ferieonske, 'fra' | 'til' | 'vurdering' | 'datoer'>): IsoDate[] =>
  delene(o).flatMap((d) => delensDatoer(o, d).slice(0, -1))

/**
 * Ønsket delt etter `etter`: delen med datoen blir to, dag for dag uten hull
 * (`delefeil`), begge med vurderingen delen hadde.
 */
export const delOpp = (o: Pick<Ferieonske, 'fra' | 'til' | 'vurdering' | 'datoer'>, etter: IsoDate): Onskedel[] =>
  delene(o).flatMap((d) =>
    d.fra <= etter && delensDatoer(o, d).some((x) => x > etter) ? [{ ...d, til: etter }, { ...d, fra: addDays(etter, 1) }] : [d],
  )

/** Delene slått sammen til ett ønske; vurderingen beholdes bare når alle delene har den samme. */
export function slaSammen(o: Pick<Ferieonske, 'fra' | 'til' | 'vurdering'>): Onskedel[] {
  const [forste, ...resten] = delene(o)
  const v = forste?.vurdering
  return delerFor(o, v && resten.every((d) => d.vurdering === v) ? v : 'ingen')
}

// --- Utvalget, filtrene og grupperingen ---------------------------------------------------------

/**
 * Hva et ønske av arten er, med liten forbokstav: «ferieønske», «ferie» eller
 * navnet på den andre statusen leder godkjenner, som «avspasering» (#1236).
 * `statusnavn` gir navnet på en status i oppsettet.
 */
export function artnavn(art: Onskeart, statusnavn: (id: string) => string | undefined): string {
  const id = statusAvArt(art)
  return art === 'onske' ? 'ferieønske' : id ? (statusnavn(id) ?? id).toLowerCase() : 'ferie'
}

/**
 * Det leder godkjenner for et ønske av arten, slik tekstene omtaler det:
 * «ferien» for ferieønsker og ferie, ellers navnet på statusen, som
 * «avspasering» (#1236).
 */
export const omtale = (art: Onskeart, navn: (art: Onskeart) => string): string => (gjelderFerie(art) ? 'ferien' : navn(art))

/** Ønsket gjelder ferie (et ferieønske eller ferie lagt inn selv), ikke en annen status leder godkjenner. */
export const gjelderFerie = (art: Onskeart): boolean => !statusAvArt(art)

/** Med stor forbokstav. */
export const stor = (t: string): string => `${t.charAt(0).toUpperCase()}${t.slice(1)}`

/**
 * Hvilke ønsker lista viser: ønskene om fri, det medarbeiderne har lagt inn
 * selv uten godkjenning (ferie, og avspasering der leder også godkjenner den),
 * eller begge.
 */
export type Utvalg = 'onsker' | 'ferie' | 'begge'

/** Valgene i utvalget; med andre statuser leder godkjenner (`andre`) heter det midterste «Uten ledergodkjenning». */
export const utvalgene = (andre: boolean): readonly { verdi: Utvalg; merke: string }[] => [
  { verdi: 'onsker', merke: 'Ferieønsker' },
  { verdi: 'ferie', merke: andre ? 'Uten ledergodkjenning' : 'Ferie uten ledergodkjenning' },
  { verdi: 'begge', merke: 'Begge' },
]
export const UTVALG = utvalgene(false)

/** Utvalget som ikke skjuler noe. */
export const ALLE_UTVALG: Utvalg = 'begge'

export type Gruppering = 'medarbeider' | 'start'
export const GRUPPERINGER: readonly { verdi: Gruppering; merke: string }[] = [
  { verdi: 'medarbeider', merke: 'Medarbeider' },
  { verdi: 'start', merke: 'Startdato' },
]

/** Ønskene som liste eller på en tidslinje med bemanningen (#1047). */
export type Onskevisning = 'liste' | 'tidslinje'
export const ONSKEVISNINGER: readonly { verdi: Onskevisning; merke: string }[] = [
  { verdi: 'liste', merke: 'Liste' },
  { verdi: 'tidslinje', merke: 'Tidslinje' },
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
  /** Om noe av det som bekreftes, har vurderte dager som er passert: de står som de er. */
  passert: boolean
}

/**
 * Hva bekreftelsen gjelder: alle vurderte ønsker, også de skjulte (`synlig`),
 * for datoene fra i dag (`bekreftelsesdeler`). «Ikke vurdert» røres ikke.
 */
export function tilBekreftelse(onsker: readonly Ferieonske[], synlig: (o: Ferieonske) => boolean, iDag: IsoDate): Bekreftelsesgrunnlag {
  const g: Bekreftelsesgrunnlag = { vurderinger: [], godkjent: 0, avvist: 0, ferieAvvist: [], skjult: 0, passert: false }
  for (const o of onsker) {
    const v = o.vurdering
    const deler = bekreftelsesdeler(o, iDag)
    if (!v || !deler.length) continue
    const avvist = deler.filter((d) => !d.godkjent).length
    g.vurderinger.push({ id: v.id, revisjon: v.revisjon })
    g.godkjent += deler.length - avvist
    g.avvist += avvist
    if (o.art !== 'onske' && avvist) g.ferieAvvist.push(o)
    if (!synlig(o)) g.skjult += 1
    if (delene(o).some((d) => d.vurdering && delensDatoer(o, d).some((x) => x < iDag))) g.passert = true
  }
  return g
}

/** «1 godkjenning», «3 avvisninger». */
export const antall = (n: number, en: string, flere: string): string => `${n} ${n === 1 ? en : flere}`

// --- Endringer og arkivet (#1046) ----------------------------------------------------------------

/**
 * Brodagene i fagmiljøet (`periodenesBrodager`), så datoene i Endringer og
 * Arkiv vises som i kalenderen: «5.–16. juli» over helgen, men med hullet når
 * en arbeidsdag mangler (`datoliste`). Uten oppsett: ingen brodager.
 */
export function brodagerI(grunnlag: Personalgrunnlag, fagmiljo: string, iDag: IsoDate): (dato: IsoDate) => boolean {
  try {
    return periodenesBrodager(byggTilstand(lesKalendergrunnlag(grunnlag, fagmiljo), [], iDag), iDag)
  } catch {
    return () => false
  }
}

/** Hva arkivet viser: alle, bare godkjente eller avviste vedtak som gjelder, de omgjorte, eller de avklarte endringene. */
export type Arkivutvalg = 'alle' | 'godkjent' | 'avvist' | 'omgjort' | 'endringer'
export const ARKIVUTVALG: readonly { verdi: Arkivutvalg; merke: string }[] = [
  { verdi: 'alle', merke: 'Alle' },
  { verdi: 'godkjent', merke: 'Godkjent' },
  { verdi: 'avvist', merke: 'Avvist' },
  { verdi: 'omgjort', merke: 'Omgjort' },
  { verdi: 'endringer', merke: 'Avklarte endringer' },
]

export type Arkivpost = { slag: 'vedtak'; vedtak: Ferievedtak } | { slag: 'sak'; sak: Feriesak }

const postdato = (p: Arkivpost): IsoDate => (p.slag === 'vedtak' ? p.vedtak.fra : (p.sak.fjernet[0] ?? p.sak.vedtak.fra))
const postkl = (p: Arkivpost): string => (p.slag === 'vedtak' ? p.vedtak.vedtattKl : (p.sak.avklartKl ?? p.sak.kl))

/** Postene i arkivet som passer utvalget og medarbeideren (tom: alle), nyeste datoer først. */
export function arkivposter(vedtak: readonly Ferievedtak[], saker: readonly Feriesak[], utvalg: Arkivutvalg, medarbeider: string): Arkivpost[] {
  const poster: Arkivpost[] = [
    ...(utvalg === 'endringer'
      ? []
      : vedtak
          .filter((v) => (utvalg === 'omgjort' ? v.opphevetKl !== null : utvalg === 'alle' || (v.beslutning === utvalg && v.opphevetKl === null)))
          .map((v): Arkivpost => ({ slag: 'vedtak', vedtak: v }))),
    ...(utvalg === 'alle' || utvalg === 'endringer' ? saker.map((s): Arkivpost => ({ slag: 'sak', sak: s })) : []),
  ]
  return poster
    .filter((p) => !medarbeider || (p.slag === 'vedtak' ? p.vedtak.medarbeider : p.sak.medarbeider) === medarbeider)
    .sort((a, b) => postdato(b).localeCompare(postdato(a)) || postkl(b).localeCompare(postkl(a)))
}

/** Omgjøringene et vedtak kan få: det motsatte vedtaket, og tilbake til «Ikke vurdert». */
export const omgjoringerFor = (v: Pick<Ferievedtak, 'beslutning' | 'omgjorbare' | 'opphevetKl'>): ('godkjent' | 'avvist' | 'ikke_vurdert')[] =>
  v.opphevetKl !== null || !v.omgjorbare.length ? [] : [v.beslutning === 'godkjent' ? 'avvist' : 'godkjent', 'ikke_vurdert']
