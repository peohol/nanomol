import { useId } from 'react'
import type { Fagmiljoreferanse } from '../auth/rettigheter'
import { Button } from '../components/Button'
import { useFagmiljobytte } from '../components/konto/useFagmiljobytte'
import { Lukkeknapp } from '../components/Lukkeknapp'
import { ToppmenyInnhold } from '../components/toppmeny/Toppmenykilde'
import { useLukkMedEscape } from '../hooks/useLukkMedEscape'
import '../styles/grupper.css'
import './personal.css'

/**
 * Et varsel fra kalenderen i et annet fagmiljø enn det brukeren arbeider i
 * (P6, `#/personal/kalender/dag/<dato>/<fagmiljø>`): kalenderen i det andre fagmiljøet
 * vises først når brukeren har byttet til det. Byttet går gjennom databasen
 * som ellers (`useFagmiljobytte`), og kalenderen der hentes etterpå med
 * tilgangskontrollen for det fagmiljøet. Etter byttet viser den samme
 * adressen dagen. Siden sier ingenting om kalenderen før byttet.
 */
export function Kalenderbytte({
  fagmiljo,
  gjeldende,
  onLukk,
}: {
  fagmiljo: Fagmiljoreferanse
  gjeldende: Fagmiljoreferanse | null
  onLukk: () => void
}) {
  const overskrift = useId()
  const { bytter, feil, bytt } = useFagmiljobytte()
  useLukkMedEscape(onLukk)

  return (
    <section className="gruppeside personalside" aria-labelledby={overskrift}>
      <ToppmenyInnhold spor="lukk">
        <Lukkeknapp onLukk={onLukk} />
      </ToppmenyInnhold>
      <header className="gruppeside__hode">
        <p className="gruppeside__overtittel">{fagmiljo.navn}</p>
        <h1 id={overskrift} className="gruppeside__tittel" tabIndex={-1}>
          Kalender
        </h1>
      </header>
      <div className="gruppeside__del">
        <p className="gruppeside__ingress">
          Varselet gjelder kalenderen i {fagmiljo.navn}
          {gjeldende ? `, men du arbeider nå i ${gjeldende.navn}` : ''}. Bytt fagmiljø for å se den.
        </p>
        {feil && (
          <p className="skjemafeil" role="alert">
            Fagmiljøet ble ikke byttet. Prøv igjen.
          </p>
        )}
        <div className="gruppeinvitasjon__knapper">
          <Button variant="primary" disabled={bytter !== null} onClick={() => void bytt(fagmiljo)}>
            {bytter ? 'Bytter …' : `Bytt til ${fagmiljo.navn}`}
          </Button>
          <Button variant="kant" onClick={onLukk}>
            Avbryt
          </Button>
        </div>
      </div>
    </section>
  )
}
