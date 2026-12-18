import { useCallback, useId, useMemo, useState } from 'react'
import { useHenting } from '../../hooks/useHenting'
import { Ventefelt } from '../../components/venting/Ventefelt'
import { hentFerieansvarlige, settFerieansvarlig } from '../ferie/api'
import type { Medarbeider } from './modell'

/**
 * De ferieansvarlige (#1041, docs/personal.md §6.6): den lokale
 * administratoren velger blant medarbeiderne som er med fremover, og flere kan
 * ha rettigheten samtidig. Den følger ikke av noen rolle, heller ikke
 * vaktplanansvarlig. Bare med funksjonen `personal-ferie`; hver utpeking og
 * fjerning føres i tilgangsloggen på serveren.
 */
export function Ferieansvarlige({ fagmiljo, medarbeidere, onEndret }: { fagmiljo: string; medarbeidere: readonly Medarbeider[]; onEndret: () => void }) {
  const id = useId()
  const hent = useCallback(() => hentFerieansvarlige(fagmiljo), [fagmiljo])
  const { tilstand, hentPaNytt } = useHenting(hent, fagmiljo)
  const [arbeider, setArbeider] = useState<string | null>(null)
  const [feil, setFeil] = useState<string | null>(null)
  const sortert = useMemo(() => [...medarbeidere].sort((a, b) => a.navn.localeCompare(b.navn, 'nb')), [medarbeidere])

  const sett = async (medarbeider: string, ansvarlig: boolean) => {
    setArbeider(medarbeider)
    setFeil(null)
    try {
      await settFerieansvarlig(fagmiljo, medarbeider, ansvarlig)
    } catch (e) {
      setFeil(e instanceof Error ? e.message : 'Noe gikk galt. Prøv igjen.')
    } finally {
      setArbeider(null)
      void hentPaNytt()
      onEndret()
    }
  }

  return (
    <section className="personalansvarlige" aria-labelledby={`${id}-tittel`}>
      <h2 id={`${id}-tittel`} className="gruppeside__deltittel">
        Ferieansvarlige
      </h2>
      <p className="felt__hjelp">De ferieansvarlige behandler ferieønskene i fanen Ferie. Flere kan ha rettigheten samtidig.</p>
      {feil && (
        <p className="skjemafeil" role="alert">
          {feil}
        </p>
      )}
      {tilstand.status === 'laster' && <Ventefelt tekst="Henter de ferieansvarlige …" />}
      {tilstand.status === 'feil' && (
        <p className="skjemafeil" role="alert">
          {tilstand.melding}
        </p>
      )}
      {tilstand.status === 'klar' && (
        <div className="avkryssinger">
          {sortert.map((m) => (
            <label key={m.id} className="avkryssing">
              <input type="checkbox" checked={tilstand.data.includes(m.id)} disabled={arbeider !== null} onChange={(e) => void sett(m.id, e.target.checked)} />
              {m.navn}
            </label>
          ))}
        </div>
      )}
    </section>
  )
}
