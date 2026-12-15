/**
 * `useNanomeldinger()`: det panelet på forsiden trenger (`Nanomeldinger` i
 * `kontroller.ts`), med sanntid, gjenoppkobling og livstegn
 * (docs/nanomeldinger.md, «Sanntiden»). Logikken står i `kontroller.ts`; her
 * kobles den til React.
 *
 * Panelet og det store vinduet deler én kontroller. Den startes av den første
 * visningen og stoppes (abonnement og livstegn) når den siste forsvinner. Det
 * som er hentet, står en stund etterpå, så forsiden viser samtalen med en
 * gang når brukeren kommer tilbake; så glemmes det. Ingenting lagres på
 * enheten. Kontrolleren hører til kontoen og fagmiljøet det arbeides i:
 * byttes ett av dem, eller medlemskapet der, lages en ny.
 */
import { useEffect, useSyncExternalStore } from 'react'
import { useProfil } from '../auth/okt'
import { vedOktskifte } from '../auth/oktskifte'
import { useRettigheter } from '../auth/rettigheter'
import { abonnerPaNanomeldinger, nanoapi } from './api'
import { lagNanokontroller, type Nanoavhengigheter, type Nanokontroller, type Nanomeldinger } from './kontroller'

/** Så lenge står det som er hentet, etter at panelet er borte. */
export const GLEMMES_ETTER_MS = 10 * 60_000

interface Delt {
  nokkel: string
  kontroller: Nanokontroller
  brukere: number
  glemmes: ReturnType<typeof setTimeout> | null
}

export function lagNanokrok(avhengigheter: Nanoavhengigheter) {
  let delt: Delt | null = null

  const glem = () => {
    if (!delt) return
    if (delt.glemmes) clearTimeout(delt.glemmes)
    delt.kontroller.tom()
    delt = null
  }

  const kontrollerFor = (nokkel: string): Delt => {
    if (delt?.nokkel !== nokkel) {
      // Under tegningen: den gamle stoppes stille, og visningene lytter på den nye fra nå.
      if (delt?.glemmes) clearTimeout(delt.glemmes)
      delt?.kontroller.stopp()
      delt = { nokkel, kontroller: lagNanokontroller(avhengigheter), brukere: 0, glemmes: null }
    }
    return delt
  }

  function useNano(): Nanomeldinger {
    const bruker = useProfil().id
    const { arbeidsfagmiljo, mineFagmiljoer } = useRettigheter()
    const medlem = mineFagmiljoer.some((f) => f.id === arbeidsfagmiljo?.id)
    const nokkel = [bruker, arbeidsfagmiljo?.id ?? '', medlem ? 'medlem' : ''].join('\u0000')
    const { kontroller } = kontrollerFor(nokkel)
    useEffect(() => {
      const d = kontrollerFor(nokkel)
      if (d.glemmes) clearTimeout(d.glemmes)
      d.glemmes = null
      d.brukere += 1
      if (d.brukere === 1) d.kontroller.start()
      return () => {
        d.brukere -= 1
        if (d.brukere > 0) return
        d.kontroller.stopp()
        if (delt === d) d.glemmes = setTimeout(() => delt === d && d.brukere === 0 && glem(), GLEMMES_ETTER_MS)
      }
    }, [nokkel])
    return useSyncExternalStore(kontroller.lytt, kontroller.hent)
  }

  return Object.assign(useNano, { glem })
}

export const useNanomeldinger = lagNanokrok({
  ...nanoapi,
  abonner: abonnerPaNanomeldinger,
  nyKlientId: () => crypto.randomUUID(),
})

// Ingenting av den forrige kontoens samtaler står igjen når kontoen i fanen skifter.
vedOktskifte(() => useNanomeldinger.glem())
