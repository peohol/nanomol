import { useCallback, useEffect, useState } from 'react'
import { chatvarsler as standard } from '../../chatvarsler/api'
import type { Chatvarsler, Uavklart } from '../../chatvarsler/enhet'
import { feiltekst } from '../../enhetsvarsler/feiltekst'
import { Button } from '../Button'
import { APPNAVN } from '@delt/identitet'

export const UAVKLART =
  'Varsler er fortsatt slått på i denne nettleseren for en konto som ikke er logget inn. Varslene viser bare «Du har et nytt varsel».'
/** Nettleseren kan ikke styre varslene fra appen (uten lås eller lokalt lager), men et abonnement fra før står. */
export const UTEN_STYRING =
  `Varsler er fortsatt slått på i denne nettleseren, men den lar ikke ${APPNAVN} styre dem lenger. Slå dem av her, eller i nettleserens innstillinger for siden.`

/**
 * Sier fra når enheten har et abonnement som ikke hører til `konto` (eller
 * noen, på innloggingssiden): nettleseren avsluttet det ikke ved utlogging
 * eller kontobytte, eller nettleseren kan ikke styre varslene lenger
 * (docs/chatvarsler.md, «Abonnementet»). Brukeren kan
 * avslutte det her; ellers vises veien til nettleserens innstillinger.
 * Leses på nytt når enheten kan være endret, også i en annen fane.
 */
export function Uavklartevarsler({ konto, varsler = standard }: { konto: string | null; varsler?: Chatvarsler | null }) {
  const [uavklart, setUavklart] = useState<Uavklart | null>(null)
  const [rydder, setRydder] = useState(false)
  const [feil, setFeil] = useState<string | null>(null)

  const les = useCallback(() => {
    let gjelder = true
    void varsler?.uavklart(konto).then((svar) => gjelder && setUavklart(svar))
    return () => {
      gjelder = false
    }
  }, [varsler, konto])

  useEffect(() => {
    if (!varsler) return
    let slipp = les()
    const slutt = varsler.lytt(() => {
      slipp()
      slipp = les()
    })
    return () => {
      slipp()
      slutt()
    }
  }, [varsler, les])

  if (!varsler || !uavklart) return null

  const rydd = async () => {
    setRydder(true)
    setFeil(null)
    try {
      await varsler.ryddEnheten(konto, uavklart.endepunkt)
    } catch (aarsak) {
      setFeil(feiltekst(aarsak))
    } finally {
      setRydder(false)
    }
  }

  return (
    <div className="uavklartevarsler" role="status">
      <p>{uavklart.utenStyring ? UTEN_STYRING : UAVKLART}</p>
      <Button variant="kant" disabled={rydder} onClick={() => void rydd()}>
        Slå av varslene i denne nettleseren
      </Button>
      {feil && (
        <p className="skjemafeil" role="alert">
          {feil}
        </p>
      )}
    </div>
  )
}
