import { useEffect, useId, useRef } from 'react'
import { Button } from '../Button'
import { Ikon } from '../ikon/Ikon'
import { Forsidebeskjeder } from './Forsidebeskjeder'
import { Forsidepaneler } from './Forsidepaneler'
import { useForsideoppsett, useModultilgang } from './useForsideoppsett'

/**
 * Den personlige forsiden (`#/`), der appen åpner (docs/forside.md): veien
 * inn til fortolkningen som den ene hovedhandlingen, og under den panelene
 * brukeren har valgt, i to kolonner, som brukeren flytter, tar bort og legger
 * til rett på siden (`Forsidepaneler`). Mellom dem står beskjedene fra
 * eierprosjektene når de har noe å si (`Forsidebeskjeder`, #1045). Paneler brukeren ikke har
 * (`useModultilgang`), finnes ikke her. Fagmiljøet står i toppmenyen
 * (`Fagmiljomeny`), ikke øverst på siden, så innholdet begynner rett under
 * menyen; overskriften er bare for skjermlesere.
 *
 * Fokus står på «Åpne fortolkning» når siden åpnes, så `Enter` tar brukeren
 * rett inn i fortolkningen, like raskt som da den var startsiden. Knappen
 * virker med en gang; panelene henter hvert for seg.
 */
export function Forside({ onApneFortolkning }: { onApneFortolkning: () => void }) {
  const tittelId = useId()
  const knapp = useRef<HTMLButtonElement>(null)
  const [oppsett, endreOppsett] = useForsideoppsett()

  useEffect(() => {
    window.scrollTo({ top: 0 })
    knapp.current?.focus({ preventScroll: true })
  }, [])

  const tilgang = useModultilgang()

  return (
    <div className="forside">
      <h1 className="kun-skjermleser">Forside</h1>
      <section className="forside__hovedhandling" aria-labelledby={tittelId}>
        <span className="forside__ikon" aria-hidden="true">
          <Ikon navn="interp" storrelse="plot" />
        </span>
        <div className="forside__tekst">
          <h2 id={tittelId} className="forside__handlingstittel">
            Fortolkning av analysesvar
          </h2>
          <p className="forside__beskrivelse">Søk etter analytt og hent fortolkningskommentar.</p>
        </div>
        <Button ref={knapp} icon={<Ikon navn="chev" />} onClick={onApneFortolkning}>
          Åpne fortolkning
        </Button>
      </section>
      <Forsidebeskjeder />
      <Forsidepaneler oppsett={oppsett} tilgang={tilgang} onEndre={endreOppsett} />
    </div>
  )
}
