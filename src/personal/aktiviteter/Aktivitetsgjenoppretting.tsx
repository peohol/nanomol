/**
 * Forhåndsvisningen av en gjenoppretting av en felles aktivitet (#957 del 2,
 * docs/personal-aktiviteter.md §15): aktiviteten slik den var i versjonen,
 * hva som endres fra slik den står nå, omfanget når flere gir mening (hele
 * aktiviteten, eller én forekomst), og konsekvensene for statusene
 * aktiviteten gir, før noe lagres.
 *
 * Vinduet regner ingenting selv: `aktivitetsgjenoppretting`
 * (`@delt/personal/aktivitetshistorikk`) sier hvilke omfang som gir mening,
 * og `historikktekst.ts` skriver dem. Gjenopprettingen er en ny kommando som
 * databasen kontrollerer på nytt (revisjonen, myndigheten, eierskapet og
 * innholdet), fører i loggen og lar brukeren angre. Er aktiviteten endret
 * siden den ble vist, lagres ingenting, og forhåndsvisningen regnes på nytt.
 */
import { useId, useMemo, useState } from 'react'
import { aktivitetsgjenoppretting, type Aktivitetsbilde, type Aktivitetsversjon } from '@delt/personal/aktivitetshistorikk'
import { MODALLAGTITTEL, Modallag } from '../../components/Modallag'
import { KIkon, Knapp } from '../kalender/deler'
import { Kalenderfeil } from '../kalender/api'
import { gjenopprettAktivitetsforekomst, gjenopprettAktivitetsversjon, type Kommandosvar } from './api'
import {
  bildetekst,
  EIERSKAP_ENDRET,
  gjenopprettingslinjer,
  gjenopprettingstittel,
  gjenopprettingsvalg,
  konsekvenslinjer,
  valgnokkel,
  valgtekst,
  type Aktivitetstekstgrunnlag,
  type Gjenopprettingsvalg,
} from './historikktekst'
import '../historikk/historikk.css'

export interface AktivitetsgjenopprettingProps {
  fagmiljo: string
  /** Versjonen som gjenopprettes: føringen i loggen, og aktiviteten slik den var. */
  versjon: Pick<Aktivitetsversjon, 'logg' | 'foer' | 'bilde'>
  /** Aktiviteten slik den står nå; tom når den er slettet. */
  naa: Aktivitetsbilde
  /** Revisjonen aktiviteten hadde da den ble vist: databasen avviser gjenopprettingen når den er endret (`PT409`). */
  revisjon: number
  g: Aktivitetstekstgrunnlag
  /** Aktiviteten ble endret mens vinduet sto åpent: forhåndsvisningen er regnet på nytt. */
  foreldet?: boolean
  onAvbryt: () => void
  onLagret: (svar: Kommandosvar, valg: Gjenopprettingsvalg) => void
  /** Ingenting ble lagret fordi aktiviteten var endret: den som viser vinduet, henter den på nytt. */
  onForeldet: () => void
  /** Databasen avviste gjenopprettingen av en annen grunn: det som vises, kan være gammelt. */
  onAvvist?: () => void
}

/** Kan versjonen gjenopprettes mot aktiviteten slik den står nå (helt, eller en forekomst)? */
export function kanGjenopprettes(versjon: Aktivitetsbilde, naa: Aktivitetsbilde): boolean {
  const m = aktivitetsgjenoppretting(versjon, naa)
  return m.hele || m.forekomster.length > 0
}

export function Aktivitetsgjenoppretting({ fagmiljo, versjon, naa, revisjon, g, foreldet, onAvbryt, onLagret, onForeldet, onAvvist }: AktivitetsgjenopprettingProps) {
  const id = useId()
  const m = useMemo(() => aktivitetsgjenoppretting(versjon.bilde, naa), [versjon.bilde, naa])
  const { valg: valgene, flere } = useMemo(() => gjenopprettingsvalg(m, g.iDag), [m, g.iDag])
  const [valgt, settValgt] = useState<string | null>(null)
  const valg = valgene.find((v) => valgnokkel(v) === valgt) ?? valgene[0]
  const [lagrer, settLagrer] = useState(false)
  const [melding, settMelding] = useState<string | null>(null)
  if (!valg) return null
  const da = bildetekst(versjon.bilde, g)
  const endres = gjenopprettingslinjer(valg, versjon.bilde, naa, g)
  const konsekvenser = konsekvenslinjer(valg, versjon.bilde, naa, g)

  const utfor = async () => {
    settLagrer(true)
    settMelding(null)
    try {
      const svar =
        valg.slag === 'hele'
          ? await gjenopprettAktivitetsversjon(fagmiljo, versjon, revisjon)
          : await gjenopprettAktivitetsforekomst(fagmiljo, versjon, { serie: valg.forekomst.serie, revisjon }, valg.forekomst.dato)
      onLagret(svar, valg)
    } catch (e) {
      // Aktiviteten er endret siden den ble vist: ingenting er lagret, og forhåndsvisningen regnes på nytt.
      if (e instanceof Kalenderfeil && e.konflikt) return onForeldet()
      settMelding(e instanceof Error ? e.message : String(e))
      onAvvist?.()
    } finally {
      settLagrer(false)
    }
  }

  return (
    <Modallag
      apen
      ark
      tittel={gjenopprettingstittel(valg, m)}
      ikon="history"
      onLukk={onAvbryt}
      vedLukking={() => !lagrer}
      autofokus={MODALLAGTITTEL}
      fot={
        <div className="gjenoppretting__fot">
          <Knapp variant="subtle" disabled={lagrer} onClick={onAvbryt}>
            Avbryt
          </Knapp>
          <Knapp variant="primary" disabled={lagrer} onClick={() => void utfor()} data-gjenopprett="">
            Gjenopprett
          </Knapp>
        </div>
      }
    >
      <div className="gjenoppretting" aria-busy={lagrer || undefined} data-gjenoppretting={valg.slag}>
        {foreldet ? (
          <p className="gjenoppretting__foreldet" role="status">
            <KIkon navn="info2" />
            Aktiviteten er endret mens du så på dette. Se over forhåndsvisningen på nytt.
          </p>
        ) : null}
        <div>
          <p className="gjenoppretting__hvem">Slik den var</p>
          <p className="gjenoppretting__endring">
            <strong>{da.tittel}</strong>
          </p>
          {da.detaljer.length ? <p className="gjenoppretting__detalj">{da.detaljer.join(' · ')}</p> : null}
        </div>

        {valgene.length > 1 ? (
          <fieldset className="gjenta__serie gjenoppretting__valg">
            <legend className="gjenta__merke">Hva vil du gjenopprette?</legend>
            {valgene.map((v) => (
              <label key={valgnokkel(v)} className="gjenta__valg">
                <input type="radio" name={`${id}-omfang`} checked={valgnokkel(v) === valgnokkel(valg)} disabled={lagrer} onChange={() => (settValgt(valgnokkel(v)), settMelding(null))} />
                {valgtekst(v, m, g)}
              </label>
            ))}
          </fieldset>
        ) : null}
        {flere ? (
          <p className="gjenoppretting__merknad">
            {flere === 1 ? 'Én forekomst til' : `${flere} forekomster til`} er også ulike. Gjenopprett hele aktiviteten for å få med alle.
          </p>
        ) : null}

        {endres.length ? (
          <div>
            <p className="gjenoppretting__hvem" id={`${id}-endres`}>
              Dette endres
            </p>
            <ul className="gjenoppretting__konsekvenser" aria-labelledby={`${id}-endres`}>
              {endres.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          </div>
        ) : null}
        {konsekvenser.length ? (
          <ul className="gjenoppretting__konsekvenser gjenoppretting__merknad">
            {konsekvenser.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        ) : null}
        {m.hindring === 'eierskap' ? <p className="gjenoppretting__merknad">{EIERSKAP_ENDRET}</p> : null}
        {melding ? (
          <p className="gjenoppretting__feil" role="alert">
            {melding}
          </p>
        ) : null}
      </div>
    </Modallag>
  )
}
