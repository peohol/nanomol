/**
 * Brukeren kommer tilbake til vinduet etter en stund, for testene av det
 * statussjekkene (`useStatussjekk`) henter: bjella, idélaget, rettighetene,
 * gruppene og samtalelistene. De sjekker ved fokus med én gang bare når
 * forrige sjekk er eldre enn minsteavstanden (#1076), så et fokus rett etter
 * at komponenten er satt opp, gir ingen sjekk.
 */
import { vi } from 'vitest'
import { STATUSAVSTAND_MS } from '../../hooks/useJevnligSjekk'

/** Hvor langt fram hjelperen har stilt klokka; hvert fokus er senere enn det forrige. */
let framme = 0

/**
 * Vinduet får fokus så lenge etter forrige statussjekk at det sjekkes med én
 * gang. Bare i det hendelsen sendes, viser klokka det senere tidspunktet;
 * tidtakere og resten av testen går som før.
 */
export function fokusEtterEnStund(): void {
  framme += 2 * STATUSAVSTAND_MS
  const klokke = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + framme)
  try {
    window.dispatchEvent(new Event('focus'))
  } finally {
    klokke.mockRestore()
  }
}
