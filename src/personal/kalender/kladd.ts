/**
 * Vaktplankladden slik databasen gir den (`personal.kladd_json`: kladden,
 * publisert omfang og den siste publiseringen, docs/personal-database.md),
 * lest om til domenets kladd (`@delt/personal/kladd`), og kallene for den.
 * Kommandoene for kladden svarer alle med den samme formen, så svaret er
 * alltid hele kladden slik den er etterpå.
 */
import { sammeInnhold, type Kladd, type Kladdcelle } from '@delt/personal/kladd'
import type { IsoDate, TimeRange } from '@delt/personal/types'
import { kall, lesEndredeCeller, type Endretcelle } from './api'
import { liste, lesOppforing, nokkelFor, objekt, tall, tekst, type Endring } from './data'

/** Den siste publiseringen, når den fortsatt kan trekkes tilbake. */
export interface SistePublisering {
  id: number
  /** Serverens tidspunkt for publiseringen og fristen for tilbaketrekking (ISO). */
  kl: string
  frist: string
  fra: IsoDate
  til: IsoDate
}

export interface Kladdsvar {
  publisertTil: IsoDate | null
  kladd: Kladd | null
  sistePublisering: SistePublisering | null
}

function lesCelle(v: unknown): Kladdcelle | null {
  const o = objekt(v)
  const personId = tekst(o.medarbeider)
  const date = tekst(o.dato)
  const revisjon = tall(o.revisjon)
  if (!personId || !date || revisjon === null) return null
  const ny = o.ny ? lesOppforing({ ...objekt(o.ny), revisjon }) : null
  const erstatter = o.erstatter ? lesOppforing(o.erstatter) : null
  if ((o.ny && !ny) || (o.erstatter && !erstatter)) return null
  return {
    personId,
    date,
    ny: ny?.entry ?? null,
    erstatter: erstatter?.entry ?? null,
    revisjon,
    erstatterRevisjon: erstatter?.versjon.revisjon ?? null,
    konflikt: o.konflikt === true,
  }
}

function lesKladd(v: unknown): Kladd | null {
  const o = objekt(v)
  const fra = tekst(o.fra)
  const til = tekst(o.til)
  const revisjon = tall(o.revisjon)
  if (!fra || !til || revisjon === null) return null
  return { fra, til, tillatPublisert: o.tillatPublisert === true, revisjon, celler: liste(o.celler).flatMap((c) => lesCelle(c) ?? []) }
}

function lesSistePublisering(v: unknown): SistePublisering | null {
  const o = objekt(v)
  const id = tall(o.id)
  const kl = tekst(o.kl)
  const frist = tekst(o.frist)
  const fra = tekst(o.fra)
  const til = tekst(o.til)
  return id !== null && kl && frist && fra && til ? { id, kl, frist, fra, til } : null
}

export function lesKladdsvar(v: unknown): Kladdsvar {
  const o = objekt(v)
  return { publisertTil: tekst(o.publisertTil), kladd: lesKladd(o.kladd), sistePublisering: lesSistePublisering(o.sistePublisering) }
}

// --- Kallene ----------------------------------------------------------------------------

/** Kladden, publisert omfang og den siste publiseringen (bare for dem som redigerer kalenderen). */
export const hentKladd = (fagmiljo: string): Promise<Kladdsvar> => kall('personal_kladd', { fagmiljo }, lesKladdsvar)

/** Én endring slik `personal_endre_kladd` tar imot den (`personal.kladdform`). */
export type Kladdendring =
  | { medarbeider: string; dato: IsoDate; revisjon: number; fjern: true }
  | {
      medarbeider: string
      dato: IsoDate
      /** Kladdcellens revisjon, `null` for en ny celle. */
      revisjon: number | null
      /** Den ordinære revisjonen til den operative cellen kladden erstatter, `null` for en tom celle. */
      erstatter_revisjon: number | null
      status: string | null
      tid: TimeRange | null
      merknad: string | null
      laast?: boolean
    }

export const endreKladd = (fagmiljo: string, endringer: readonly Kladdendring[]): Promise<Kladdsvar> =>
  kall('personal_endre_kladd', { fagmiljo, endringer }, lesKladdsvar)

/**
 * En vaktplanansvarligs endring i kalenderen med kladdcellene den tar ut av
 * kladden (`ut`, med revisjonene som ble vist) eller, når den angres, setter
 * inn igjen (`inn`), lagret samlet. Svaret er cellene etterpå og kladden.
 */
export const endreKalenderMedKladd = (
  fagmiljo: string,
  endringer: readonly Endring[],
  ut: readonly KladdcelleUt[],
  inn: readonly KladdcelleInn[],
): Promise<{ celler: Endretcelle[]; kladd: Kladdsvar }> =>
  kall('personal_endre_kalender_med_kladd', { fagmiljo, endringer, kladd_ut: ut, kladd_inn: inn }, (svar) => ({
    celler: lesEndredeCeller(svar),
    kladd: lesKladdsvar(objekt(svar).kladd),
  }))

/** «Avbryt»: forkaster kladden slik den ble hentet. */
export const avbrytKladd = (fagmiljo: string, revisjon: number): Promise<Kladdsvar> =>
  kall('personal_avbryt_kladd', { fagmiljo, forventet_revisjon: revisjon }, lesKladdsvar)

/** «Publiser forslag» med det antallet udekkede plasser brukeren har bekreftet. */
export const publiserKladd = (fagmiljo: string, revisjon: number, udekket: number): Promise<Kladdsvar> =>
  kall('personal_publiser_kladd', { fagmiljo, forventet_revisjon: revisjon, bekreftet_udekket: udekket }, lesKladdsvar)

/** «Trekk tilbake siste publisering». */
export const trekkTilbake = (fagmiljo: string, publisering: number): Promise<Kladdsvar> =>
  kall('personal_trekk_tilbake', { fagmiljo, publisering }, lesKladdsvar)

// --- Endringene ----------------------------------------------------------------------------

/** Cellene i kladden etter cellenøkkelen. */
export const kladdceller = (kladd: Kladd | null): Map<string, Kladdcelle> => new Map((kladd?.celler ?? []).map((c) => [nokkelFor(c), c]))

/** Cellene som er endret fra `for` til `etter`, med cellen etterpå (`undefined`: tatt ut av kladden). */
export function endredeCeller(for_: Kladd | null, etter: Kladd | null): Map<string, Kladdcelle | undefined> {
  const a = kladdceller(for_)
  const b = kladdceller(etter)
  const ut = new Map<string, Kladdcelle | undefined>()
  for (const k of new Set([...a.keys(), ...b.keys()])) if (a.get(k) !== b.get(k)) ut.set(k, b.get(k))
  return ut
}

/**
 * Endringene som gjør cellene i `naa` til `maal`, med revisjonene i `naa`
 * (A-NY-12). En celle som alt er slik, sendes ikke. `erstatter` gir den
 * ordinære revisjonen den nye kladdcellen bygger på: kladdcellens egen når
 * den har en, ellers den operative cellens (kastes når den ikke er kjent).
 */
export function kladdendringer(naa: Kladd | null, maal: ReadonlyMap<string, Kladdcelle | undefined>, erstatter: (c: Kladdcelle) => number | null): Kladdendring[] {
  const celler = kladdceller(naa)
  const ut: Kladdendring[] = []
  for (const [k, c] of maal) {
    const x = celler.get(k)
    if (!c) {
      if (x?.revisjon !== undefined) ut.push({ medarbeider: x.personId, dato: x.date, revisjon: x.revisjon, fjern: true })
      continue
    }
    const r = erstatter(c)
    if (x && sammeInnhold(x.ny, c.ny) && (x.erstatterRevisjon ?? null) === r) continue
    ut.push({
      medarbeider: c.personId,
      dato: c.date,
      revisjon: x?.revisjon ?? null,
      erstatter_revisjon: r,
      status: c.ny?.statusId ?? null,
      tid: c.ny?.time ?? null,
      merknad: c.ny?.note ?? null,
      // Låsen sendes alltid, så en opplåsing når databasen (uten `laast` beholder samme status låsen).
      ...(c.ny ? { laast: !!c.ny.locked } : {}),
    })
  }
  return ut
}

// --- Kladdcellene en operativ endring tar ut --------------------------------------------

/** En kladdcelle en operativ endring tar ut av kladden, med revisjonen som ble vist. */
export interface KladdcelleUt {
  medarbeider: string
  dato: IsoDate
  revisjon: number
}

/** En kladdcelle som settes inn igjen når endringen angres; den bygger på cellen slik endringen etterlot den. */
export type KladdcelleInn = Omit<Extract<Kladdendring, { erstatter_revisjon: number | null }>, 'erstatter_revisjon'>

/** Kladdcellene i formen databasen tar dem ut i (`personal_endre_kalender_med_kladd`). */
export const kladdUt = (celler: readonly Kladdcelle[]): KladdcelleUt[] =>
  celler.flatMap((c) => (c.revisjon === undefined ? [] : [{ medarbeider: c.personId, dato: c.date, revisjon: c.revisjon }]))

/** Kladdcellene som nye celler, slik de var før endringen tok dem ut. */
export const kladdInn = (celler: readonly Kladdcelle[]): KladdcelleInn[] =>
  celler.map((c) => ({
    medarbeider: c.personId,
    dato: c.date,
    revisjon: null,
    status: c.ny?.statusId ?? null,
    tid: c.ny?.time ?? null,
    merknad: c.ny?.note ?? null,
    ...(c.ny ? { laast: !!c.ny.locked } : {}),
  }))
