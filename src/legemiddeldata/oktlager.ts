/**
 * Et lager i minnet for legemiddeldataene fagsidene viser, så lenge appen er
 * åpen: å gå fra en fagside til en annen og tilbake leser ikke preparatene og
 * interaksjonene én gang til.
 *
 * - **Bare i minnet.** Ingenting skrives til nettleserens lager, og alt er
 *   borte når appen lastes på nytt.
 * - **Kort levetid.** FEST-kopien oppdateres hver natt, og et svar brukes
 *   høyst {@link OKTLAGER_LEVETID_MS} etter at det ble bedt om. En fagside
 *   som står åpen, viser alt i dag det den hentet da den ble åpnet; lageret
 *   gjør ikke dataene eldre enn det.
 * - **Bare fagsidene.** Leseren appen ellers bruker, er uendret: verktøyene
 *   leser FEST på nytt rett før en plan vises, og skal fortsette med det.
 * - **Feil lagres ikke.** Neste besøk prøver igjen.
 * - **Utgåtte svar ryddes** når det leses noe nytt, så lageret ikke holder på
 *   svar ingen kan få igjen.
 *
 * Svarene er de samme for alle med tilgang (`les_legemidler` og
 * `les_sideinteraksjoner` gir FEST-kopien, uten noe om den innloggede).
 */
import type { Legemiddelleser } from './lesing'

/** Så lenge et svar brukes igjen. */
export const OKTLAGER_LEVETID_MS = 5 * 60_000

/** Flest svar per lesing som holdes; det eldste går ut først. */
export const OKTLAGER_MAKS = 30

export interface Oktlagervalg {
  levetid?: number
  maks?: number
  /** Klokka, i millisekunder. */
  na?: () => number
}

export interface Husket<R> {
  (ider: readonly string[]): Promise<R>
  /** Så mange svar lageret holder nå. */
  readonly antall: number
}

/** `les` som gir det samme svaret igjen for de samme ID-ene, mens det er ferskt. */
export function husket<R>(
  les: (ider: readonly string[]) => Promise<R>,
  { levetid = OKTLAGER_LEVETID_MS, maks = OKTLAGER_MAKS, na = Date.now }: Oktlagervalg = {},
): Husket<R> {
  const lager = new Map<string, { bedt_om: number; svar: Promise<R> }>()
  const lest = (ider: readonly string[]): Promise<R> => {
    const nokkel = JSON.stringify(ider)
    const tid = na()
    const lagret = lager.get(nokkel)
    if (lagret && tid - lagret.bedt_om < levetid) return lagret.svar
    const svar = les(ider)
    // Sist i rekken, så det eldste er det første som går ut.
    lager.delete(nokkel)
    lager.set(nokkel, { bedt_om: tid, svar })
    svar.catch(() => {
      if (lager.get(nokkel)?.svar === svar) lager.delete(nokkel)
    })
    // Rekken står etter når svarene ble bedt om: det som er for gammelt eller
    // for mye, står først, og ryddes hver gang det leses noe nytt.
    for (const [eldste, { bedt_om }] of lager) {
      if (lager.size <= maks && tid - bedt_om < levetid) break
      lager.delete(eldste)
    }
    return svar
  }
  return Object.defineProperty(lest, 'antall', { get: () => lager.size }) as Husket<R>
}

const lagre = new WeakMap<Legemiddelleser, Pick<Legemiddelleser, 'les' | 'interaksjoner'>>()

/**
 * Lesingen fagsidene bruker for en leser, med lageret foran. Den samme
 * leseren gir det samme lageret hver gang, så det følger leseren og er borte
 * med den.
 */
export function medOktlager(leser: Legemiddelleser): Pick<Legemiddelleser, 'les' | 'interaksjoner'>
export function medOktlager(leser: Legemiddelleser | undefined): Pick<Legemiddelleser, 'les' | 'interaksjoner'> | undefined
export function medOktlager(leser: Legemiddelleser | undefined): Pick<Legemiddelleser, 'les' | 'interaksjoner'> | undefined {
  if (!leser) return undefined
  let lager = lagre.get(leser)
  if (!lager) {
    lager = { les: husket((ider) => leser.les(ider)), interaksjoner: husket((ider) => leser.interaksjoner(ider)) }
    lagre.set(leser, lager)
  }
  return lager
}
