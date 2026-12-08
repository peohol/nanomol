import { useEffect, useState } from 'react'

/**
 * Sant når `aktiv` har vært sann i `ms` millisekunder, og usann med det samme
 * når den ikke er det lenger. Til det som bare skal vises når noe varer en
 * stund, som venteindikatoren (`docs/venteindikator.md`).
 */
export function useForsinket(aktiv: boolean, ms: number): boolean {
  const [forbi, setForbi] = useState(false)
  useEffect(() => {
    setForbi(false)
    if (!aktiv) return
    const tidtaker = window.setTimeout(() => setForbi(true), ms)
    return () => window.clearTimeout(tidtaker)
  }, [aktiv, ms])
  return aktiv && forbi
}
