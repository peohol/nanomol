import { useEffect } from 'react'
import { fanetittel } from '@delt/identitet'

/**
 * Sidens tittel i nettleserfanen mens siden står åpen, med appnavnet etter
 * (`fanetittel`). Den forrige tittelen settes tilbake når siden lukkes.
 * `null` lar tittelen stå, for eksempel mens siden ennå ikke vet hva den viser.
 */
export function useFanetittel(side: string | null) {
  useEffect(() => {
    if (side === null) return
    const forrige = document.title
    document.title = fanetittel(side)
    return () => {
      document.title = forrige
    }
  }, [side])
}
