/**
 * Hvor mye av en serie en endring eller sletting gjelder
 * (docs/personal-aktiviteter.md §2.1 og §9.3): «Bare denne», «Denne og alle
 * fremtidige» eller «Hele serien». Samme dialog i alle visningene og i
 * administrasjonen, for statuser og aktiviteter. Ingen serieendring rører en
 * dato før i dag, og dialogen sier det.
 */
import { useId } from 'react'
import { formatDateNo } from '@delt/personal/dates'
import type { IsoDate } from '@delt/personal/types'
import { Modallag } from '../../components/Modallag'
import { useBevart } from '../../oppdatering/Bevaring'
import { Knapp } from '../kalender/deler'
import './gjentakelse.css'

export type Serieomfang = 'bare_denne' | 'fremtidige' | 'hele'

export interface SerievalgProps {
  apen: boolean
  /** Navnet valget tas vare på under ved en oppdatering av appen. */
  navn: string
  handling: 'endre' | 'slette'
  /** Forekomsten brukeren står på. */
  dato: IsoDate
  /** I dag i fagmiljøets tidssone. */
  iDag: IsoDate
  /** Valgene rettighetene og historikkreglene gir; de andre vises ikke. */
  tillatt: readonly Serieomfang[]
  onVelg: (omfang: Serieomfang) => void
  onLukk: () => void
}

const TEKST: Record<Serieomfang, (dato: IsoDate, iDag: IsoDate) => string> = {
  bare_denne: (dato) => `Bare denne (${formatDateNo(dato)})`,
  fremtidige: () => 'Denne og alle fremtidige',
  hele: () => 'Hele serien',
}

/** Hva valget betyr for datoene før i dag. */
export function serieforklaring(omfang: Serieomfang, dato: IsoDate, iDag: IsoDate): string | null {
  if (omfang === 'hele') return `Fra og med ${formatDateNo(dato > iDag ? iDag : iDag)}. Tidligere datoer står som før.`
  if (omfang === 'fremtidige' && dato < iDag) return `Fra og med ${formatDateNo(iDag)}. Tidligere datoer står som før.`
  return null
}

export function Serievalg(props: SerievalgProps) {
  return props.apen ? <Innhold {...props} /> : null
}

function Innhold({ navn, handling, dato, iDag, tillatt, onVelg, onLukk }: SerievalgProps) {
  const id = useId()
  const [valgt, settValgt] = useBevart<Serieomfang>(`serievalg/${navn}`, tillatt[0] ?? 'bare_denne')
  const gjeldende = tillatt.includes(valgt) ? valgt : tillatt[0]
  const forklaring = gjeldende ? serieforklaring(gjeldende, dato, iDag) : null
  return (
    <Modallag
      apen
      tittel={handling === 'endre' ? 'Endre gjentakende oppføring' : 'Slette gjentakende oppføring'}
      ikon="kalender"
      onLukk={onLukk}
      autofokus="input:checked"
      fot={
        <div className="gjenta__knapper">
          <Knapp variant="subtle" onClick={onLukk}>
            Avbryt
          </Knapp>
          <Knapp variant="primary" disabled={!gjeldende} onClick={() => gjeldende && onVelg(gjeldende)}>
            OK
          </Knapp>
        </div>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (gjeldende) onVelg(gjeldende)
        }}
      >
        <fieldset className="gjenta__serie" aria-describedby={forklaring ? `${id}-forklaring` : undefined}>
          <legend className="gjenta__merke">{handling === 'endre' ? 'Hva skal endres?' : 'Hva skal slettes?'}</legend>
          {tillatt.map((o) => (
            <label key={o} className="gjenta__valg">
              <input type="radio" name={`${id}-omfang`} checked={gjeldende === o} onChange={() => settValgt(o)} />
              {TEKST[o](dato, iDag)}
            </label>
          ))}
        </fieldset>
        {forklaring ? (
          <p id={`${id}-forklaring`} className="gjenta__merknad">
            {forklaring}
          </p>
        ) : null}
      </form>
    </Modallag>
  )
}
