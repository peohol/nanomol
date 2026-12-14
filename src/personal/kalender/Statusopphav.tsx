/**
 * Infoknappen øverst til høyre i statusboblen (#955): hvem som la inn
 * statusen, når, og når den sist ble endret og av hvem. Bare for
 * vaktplanansvarlige, lokale administratorer og medarbeideren selv; databasen
 * kontrollerer det samme (`personal_statusopphav`). Opplysningene hentes
 * første gang knappen brukes, og på nytt når statusen er endret siden.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CalendarEntry } from '@delt/personal/types'
import { useTips } from '../../components/Tips'
import { hentStatusopphav, type Opphavsrad, type Statusopphav } from './api'
import { useKalender } from './Kalenderdata'
import { useRett } from './rett'
import { opphavstekst, opphavstid } from './statusopphav'

type Henting = { slag: 'henter' } | { slag: 'feil' } | { slag: 'klar'; opphav: Statusopphav }

export function Statusopphavsknapp({ entry }: { entry: CalendarEntry }) {
  const rett = useRett()
  if (!rett.planlegger && entry.personId !== rett.meg) return null
  return <Knapp entry={entry} />
}

/**
 * Det i statusen som kan endre svaret. En ny henting av kalenderen gir nye objekter med det samme innholdet; de
 * henter ikke på nytt.
 */
const innholdsnokkel = (e: CalendarEntry) => JSON.stringify([e.id, e.personId, e.date, e.statusId, e.time, e.note, e.locked, e.exempt, e.series, e.activity])

function Knapp({ entry }: { entry: CalendarEntry }) {
  const { fagmiljo, state, meg } = useKalender()
  const nokkel = innholdsnokkel(entry)
  const [henting, settHenting] = useState<{ for: string; h: Henting } | null>(null)
  // Den siste hentingen som er startet; et eldre svar legges ikke inn.
  const siste = useRef<string | null>(null)
  const gjeldende = henting?.for === nokkel ? henting.h : null

  const hent = useCallback(() => {
    if (siste.current === nokkel && gjeldende?.slag !== 'feil') return
    siste.current = nokkel
    settHenting({ for: nokkel, h: { slag: 'henter' } })
    hentStatusopphav(fagmiljo, entry.personId, entry.date).then(
      (opphav) => siste.current === nokkel && settHenting({ for: nokkel, h: { slag: 'klar', opphav } }),
      () => siste.current === nokkel && settHenting({ for: nokkel, h: { slag: 'feil' } }),
    )
  }, [nokkel, fagmiljo, entry.personId, entry.date, gjeldende?.slag])

  // Er statusen endret etter at opplysningene ble hentet (også mens boblen står), hentes de på nytt.
  const hentet = henting !== null
  useEffect(() => {
    if (hentet) hent()
  }, [nokkel]) // eslint-disable-line react-hooks/exhaustive-deps

  const innhold = useMemo(() => {
    if (gjeldende?.slag === 'feil') return 'Kunne ikke hente hvem som la inn statusen. Prøv igjen.'
    if (gjeldende?.slag !== 'klar') return 'Henter hvem som la inn statusen …'
    const valg = { meg, navnFor: (id: string) => state.people.find((p) => p.id === id)?.name }
    const linje = (tittel: string, rad: Opphavsrad | undefined, mangler?: string) =>
      rad || mangler ? (
        <>
          <dt>{tittel}</dt>
          <dd>
            {rad ? (
              <>
                {opphavstekst(rad, valg)}
                <span className="statusopphav__tid">{opphavstid(rad.kl, state.unit.timeZone)}</span>
              </>
            ) : (
              mangler
            )}
          </dd>
        </>
      ) : null
    return (
      <dl className="statusopphav">
        {linje('Lagt inn', gjeldende.opphav.lagtInn, 'Ukjent: lagt inn før endringene ble ført.')}
        {linje('Sist endret', gjeldende.opphav.endret)}
      </dl>
    )
  }, [gjeldende, meg, state.people, state.unit.timeZone])
  const tips = useTips(innhold)
  return (
    <>
      <button
        type="button"
        className="infoikon statusboble__opphav"
        aria-label="Hvem la inn statusen?"
        {...tips.props}
        onPointerEnter={() => {
          hent()
          tips.props.onPointerEnter()
        }}
        onFocus={(e) => {
          hent()
          tips.props.onFocus(e)
        }}
        onClick={hent}
      >
        <span aria-hidden="true">i</span>
      </button>
      {tips.forklaring}
    </>
  )
}
