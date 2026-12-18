/**
 * En handling i fanen Ferie som endrer kalenderen (gjenoppretting og
 * omgjøring, #1046): en vanlig dialog som sier hva som skjer, før noe skjer.
 *
 * Databasen gjør det bare på datoene dialogen viste. Er noe endret siden
 * (PT409), gjøres ingenting: det hentes på nytt, og dialogen sier det. Svarer
 * serveren ikke, er det uvisst om handlingen gikk gjennom; det hentes på nytt,
 * og et nytt forsøk gjør ingenting to ganger (vedtaket er alt omgjort, dagene
 * er ikke lenger ledige).
 */
import { useState, type ReactNode } from 'react'
import { Modallag } from '../../components/Modallag'
import { Kalenderfeil } from '../kalender/api'
import type { Ikonnavn } from '../../components/ikon/register'
import { Knapp } from '../kalender/deler'
import { erBortfalt } from './hent'

export function Feriehandling({
  apen,
  tittel,
  ikon,
  knapp,
  children,
  onUtfor,
  onLukk,
  onUtfort,
  onEndret,
  onBortfalt,
}: {
  apen: boolean
  tittel: string
  ikon: Ikonnavn
  /** Teksten på knappen som gjør det. */
  knapp: string
  children: ReactNode
  onUtfor: () => Promise<unknown>
  onLukk: () => void
  onUtfort: () => void
  /** Hent på nytt: noe kan være endret. */
  onEndret: () => void
  onBortfalt: () => void
}) {
  const [arbeider, settArbeider] = useState(false)
  const [feil, settFeil] = useState<string | null>(null)
  const lukk = () => {
    if (arbeider) return
    settFeil(null)
    onLukk()
  }
  const utfor = async () => {
    settArbeider(true)
    settFeil(null)
    try {
      await onUtfor()
      onUtfort()
    } catch (e) {
      if (erBortfalt(e)) {
        onBortfalt()
        onLukk()
      } else if (e instanceof Kalenderfeil && e.konflikt) {
        settFeil('Kalenderen eller vedtaket er endret siden det ble hentet, og ingenting er gjort. Det er hentet på nytt: se over og prøv igjen.')
        onEndret()
      } else {
        settFeil(`${e instanceof Error ? e.message : String(e)} Det er uvisst om endringen gikk gjennom. Det hentes på nytt; et nytt forsøk gjør ingenting to ganger.`)
        onEndret()
      }
    } finally {
      settArbeider(false)
    }
  }
  return (
    <Modallag
      apen={apen}
      tittel={tittel}
      ikon={ikon}
      onLukk={lukk}
      vedLukking={() => !arbeider}
      fot={
        <div className="ferie__knapper">
          <Knapp variant="subtle" onClick={lukk} disabled={arbeider}>
            {feil ? 'Lukk' : 'Avbryt'}
          </Knapp>
          {!feil && (
            <Knapp variant="primary" data-autofocus="" disabled={arbeider} onClick={() => void utfor()}>
              {arbeider ? 'Lagrer …' : knapp}
            </Knapp>
          )}
        </div>
      }
    >
      <div className="ferie__dialog">
        {children}
        {feil && (
          <p className="skjemafeil" role="alert">
            {feil}
          </p>
        )}
      </div>
    </Modallag>
  )
}
