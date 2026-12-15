import { lagSignal } from '../../domain/signal'
import type { Diskusjonsside } from '../../diskusjoner/modell'

/**
 * Veien inn til en tråd fra andre steder i appen, som et varsel om en ny
 * kommentar eller en direktelenke. Varselet går til siden tråden står på;
 * diskusjonsmenyen på den siden tar tråden og åpner den.
 *
 * Tråden venter her til menyen for siden står: den som ber om den, er ofte på
 * en annen side, og menyen der byttes ut først når adressen er fulgt.
 */
export interface Ventende {
  /** Tråden som skal åpnes, eller `null` for lista over trådene på siden. */
  diskusjon: string | null
  /** Kommentaren i tråden som skal vises, om noen. */
  kommentar: string | null
}

let venter: (Ventende & { side: Diskusjonsside }) | null = null
const signal = lagSignal()

/** Åpner tråden i diskusjonsmenyen på siden, eventuelt på en kommentar. Siden må man selv gå til. */
export function visDiskusjon(side: Diskusjonsside, diskusjon: string, kommentar: string | null = null): void {
  venter = { side, diskusjon, kommentar }
  signal.send()
}

/** Tråden som venter på å bli åpnet på siden, om noen. Den venter ikke lenger etterpå. */
export function taDiskusjon(side: Diskusjonsside): Ventende | null {
  if (venter?.side !== side) return null
  const { diskusjon, kommentar } = venter
  venter = null
  return { diskusjon, kommentar }
}

/** Åpner diskusjonsmenyen på siden, med lista over trådene. Siden må man selv gå til. */
export function visDiskusjonene(side: Diskusjonsside): void {
  venter = { side, diskusjon: null, kommentar: null }
  signal.send()
}

/** Hører etter `visDiskusjon`. Gir tilbake funksjonen som slutter å høre etter. */
export const lyttEtterDiskusjon = signal.lytt

/** Siden diskusjonsmenyen viser nå, eller `null` når ingen meny står. */
let vises: Diskusjonsside | null = null

/** Diskusjonsmenyen melder siden den viser, og `null` når den tas bort. */
export function meldSidenSomVises(side: Diskusjonsside | null): void {
  vises = side
}

/** Siden diskusjonsmenyen viser nå, eller `null` (`viserSiden` i src/diskusjoner/modell.ts). */
export const sidenSomVises = (): Diskusjonsside | null => vises
