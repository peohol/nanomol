/**
 * Siden blir synlig igjen etter en stund, for testene av det forsideflatene
 * henter (`useLesbarplan`): ved synlighet hentes planen på nytt bare når
 * forrige henting er eldre enn minsteavstanden (#1112), så en synlighet rett
 * etter at flaten er satt opp, gir ingen henting. Som `fokusEtterEnStund` i
 * `../hjelp/fanebytte.ts` for statussjekkene.
 */
import { vi } from 'vitest'
import { STATUSAVSTAND_MS } from '../../hooks/useJevnligSjekk'

/** Hvor langt fram hjelperen har stilt klokka; hver synlighet er senere enn den forrige. */
let framme = 0

/**
 * Dokumentet sier fra om synligheten så lenge etter forrige henting at planen
 * hentes med én gang. Bare i det hendelsen sendes, viser klokka det senere
 * tidspunktet; tidtakere og resten av testen går som før.
 */
export function synligEtterEnStund(): void {
  framme += 2 * STATUSAVSTAND_MS
  const klokke = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + framme)
  try {
    document.dispatchEvent(new Event('visibilitychange'))
  } finally {
    klokke.mockRestore()
  }
}
