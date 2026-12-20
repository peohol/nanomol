/**
 * Teller hvor mange ganger kalenderens rutenett (uka eller tidslinjen) tegnes
 * (#1112), for prøvene som viser at noe som ikke angår rutenettet, ikke tegner
 * det på nytt. Testfila bytter visningene med tellende utgaver:
 *
 *   vi.mock('../../personal/kalender/visninger/Ukevisning', async (original) => {
 *     const ekte = await original<typeof import('../../personal/kalender/visninger/Ukevisning')>()
 *     return { ...ekte, Ukevisning: (await import('./rutenettteller')).tellende(ekte.Ukevisning) }
 *   })
 */
import { waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { expect } from 'vitest'

export const rutenett = { tegninger: 0 }

/** Komponenten, med telleren økt for hver tegning. Krokene i den hører til den tellende utgaven. */
export const tellende =
  <P>(Komponent: (props: P) => ReactNode) =>
  (props: P): ReactNode => {
    rutenett.tegninger += 1
    return Komponent(props)
  }

/** Venter til rutenettet har stått urørt en stund (alt som hentes ved åpningen, er kommet og tegnet), og gir antallet. */
export async function tegnetFerdig(): Promise<number> {
  let forrige = -1
  let rolig = 0
  await waitFor(() => {
    rolig = rutenett.tegninger === forrige ? rolig + 1 : 0
    forrige = rutenett.tegninger
    expect(rolig).toBeGreaterThanOrEqual(5)
  })
  expect(rutenett.tegninger).toBeGreaterThan(0)
  return rutenett.tegninger
}
