import { lagSignal } from '../domain/signal'

/**
 * Veien inn til endringsloggen: fra valget nederst i hovedmenyen, og fra en
 * utført oppgave eller et varsel som lenker til føringen der det står hva som
 * ble gjort. `Endringsloggvindu` eier loggen og hører etter her.
 */
const endringslogg = lagSignal<string | null>()

/** Åpner endringsloggen, med føringen for `versjon` (versjonen eller ID-en) foldet ut. */
export function visEndringslogg(versjon: string | null = null): void {
  endringslogg.send(versjon)
}

/** Hører etter `visEndringslogg`. Gir tilbake funksjonen som slutter å høre etter. */
export const lyttEtterEndringslogg = endringslogg.lytt
