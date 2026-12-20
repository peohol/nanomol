/**
 * Ferien i statusboblen (#1044, docs/personal.md §6.6):
 *
 * - «Godkjent av leder» på ferie leder har godkjent. Medarbeideren selv og de
 *   ferieansvarlige ser også hvem som godkjente og når; databasen gir det bare
 *   til dem (`personal_feriegodkjenning`), så de andre ser bare linjen.
 * - Den innloggedes eget avslag på dagen, uansett hva dagen ellers har:
 *   «Ferieønsket ble ikke godkjent», med «Fjern markeringen». Ingen andre ser
 *   det.
 */
import { useEffect, useState } from 'react'
import type { CalendarEntry, IsoDate } from '@delt/personal/types'
import { KIkon, Knapp } from '../kalender/deler'
import { useKalenderbilde } from '../kalender/Kalenderdata'
import { opphavstid } from '../kalender/statusopphav'
import { AVSLATT } from '../kalender/visninger/celler'
import { hentFeriegodkjenning, type Feriegodkjenning } from './api'
import { useFerietilstand } from './Feriekalender'

export function Ferielinje({ personId, dag, entry }: { personId: string; dag: IsoDate; entry: CalendarEntry | null | undefined }) {
  const ferie = useFerietilstand()
  if (!ferie.aktiv) return null
  const avslag = ferie.avslagPaa(personId, dag)
  return (
    <>
      {entry && ferie.godkjent(entry) ? <Godkjent personId={personId} dag={dag} /> : null}
      {avslag ? <Avslag vedtak={avslag.vedtak} /> : null}
    </>
  )
}

function Godkjent({ personId, dag }: { personId: string; dag: IsoDate }) {
  const { fagmiljo, state } = useKalenderbilde()
  const [hvem, settHvem] = useState<Feriegodkjenning | null>(null)
  useEffect(() => {
    let aktuell = true
    settHvem(null)
    hentFeriegodkjenning(fagmiljo, personId, dag).then(
      (g) => aktuell && settHvem(g),
      () => {},
    )
    return () => {
      aktuell = false
    }
  }, [fagmiljo, personId, dag])
  return (
    <p className="statusboble__ferie statusboble__ferie--godkjent">
      <KIkon navn="yes" />
      <span>
        Godkjent av leder
        {hvem?.av && hvem.kl ? (
          <span className="statusboble__ferietid">
            {' '}
            ({hvem.av}, {opphavstid(hvem.kl, state.unit.timeZone)})
          </span>
        ) : null}
      </span>
    </p>
  )
}

function Avslag({ vedtak }: { vedtak: string }) {
  const ferie = useFerietilstand()
  const [arbeider, settArbeider] = useState(false)
  const [feil, settFeil] = useState<string | null>(null)
  const fjern = async () => {
    settArbeider(true)
    settFeil(null)
    try {
      await ferie.slettAvslag(vedtak)
    } catch (e) {
      settFeil(e instanceof Error ? e.message : 'Noe gikk galt. Prøv igjen.')
    } finally {
      settArbeider(false)
    }
  }
  return (
    <div className="statusboble__ferie statusboble__ferie--avslag" role="note">
      <KIkon navn="advarsel" />
      <div>
        <p>{AVSLATT}. Bare du ser denne markeringen.</p>
        {feil ? (
          <p className="skjemafeil" role="alert">
            {feil}
          </p>
        ) : null}
        <Knapp variant="subtle" disabled={arbeider} onClick={() => void fjern()}>
          {arbeider ? 'Fjerner …' : 'Fjern markeringen'}
        </Knapp>
      </div>
    </div>
  )
}
