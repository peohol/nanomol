import { useCallback, useId } from 'react'
import { useHenting } from '../../hooks/useHenting'
import { hentMedlemmer, settVaktplanansvarlig } from '../kommandoer'
import { Ventefelt } from '../../components/venting/Ventefelt'
import { useUtpeking } from './utpeking'

/**
 * De vaktplanansvarlige (B3, K-TIL-5): den lokale administratoren velger
 * blant fagmiljøets aktive medlemmer, og flere kan ha rollen samtidig. Hver
 * utpeking og fjerning føres i tilgangsloggen på serveren, og kvitteres her.
 */
export function Vaktplanansvarlige({ fagmiljo, onEndret }: { fagmiljo: string; onEndret: () => void }) {
  const id = useId()
  const hent = useCallback(() => hentMedlemmer(fagmiljo), [fagmiljo])
  const { tilstand, hentPaNytt } = useHenting(hent, fagmiljo)
  const { arbeider, feil, kvittering, sett } = useUtpeking(
    (bruker, ansvarlig) => settVaktplanansvarlig(fagmiljo, bruker, ansvarlig),
    () => (hentPaNytt(), onEndret()),
    'vaktplanansvarlig',
    (bruker) => (tilstand.status === 'klar' ? tilstand.data.find((m) => m.bruker === bruker)?.navn : undefined),
  )

  return (
    <section className="personalansvarlige" aria-labelledby={`${id}-tittel`}>
      <h2 id={`${id}-tittel`} className="gruppeside__deltittel">
        Vaktplanansvarlige
      </h2>
      <p className="felt__hjelp">De vaktplanansvarlige endrer kalenderen, vaktene og vaktandelene. Flere kan ha rollen samtidig.</p>
      {feil && (
        <p className="skjemafeil" role="alert">
          {feil}
        </p>
      )}
      {kvittering && (
        <p className="notis" role="status">
          {kvittering}
        </p>
      )}
      {tilstand.status === 'laster' && <Ventefelt tekst="Henter medlemmene …" />}
      {tilstand.status === 'feil' && (
        <p className="skjemafeil" role="alert">
          {tilstand.melding}
        </p>
      )}
      {tilstand.status === 'klar' && (
        <div className="avkryssinger">
          {tilstand.data.map((m) => (
            <label key={m.bruker} className="avkryssing">
              <input type="checkbox" checked={m.vaktplanansvarlig} disabled={arbeider !== null} onChange={(e) => void sett(m.bruker, e.target.checked)} />
              {m.navn}
            </label>
          ))}
        </div>
      )}
    </section>
  )
}
