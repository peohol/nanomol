/**
 * Hvor mye av en serie en endring eller sletting gjelder
 * (docs/personal-aktiviteter.md §2.1 og §9.3): «Bare denne dagen», «Denne og alle
 * fremtidige» eller «Hele gjentakelsen». Samme dialog i alle visningene og i
 * administrasjonen, for statuser og aktiviteter. «Hele gjentakelsen» gjelder fra i
 * dag, og dialogen sier det; statusene har sin egen forklaring (`forklar`).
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
  /** `flytte`: en forekomst flyttes til en annen dag (#945). */
  handling: 'endre' | 'slette' | 'flytte'
  /** Forekomsten brukeren står på. */
  dato: IsoDate
  /** I dag i fagmiljøets tidssone. */
  iDag: IsoDate
  /** Valgene rettighetene og historikkreglene gir; de andre vises ikke. */
  tillatt: readonly Serieomfang[]
  /**
   * Den siste dagen «Denne og alle fremtidige» og «Hele gjentakelsen» faktisk
   * gjelder, når en senere del av serien har en eier den innloggede ikke kan
   * endre for (§2.1); ellers tom.
   */
  grense?: IsoDate | null
  /** Hva hvert valg gjør, i stedet for `serieforklaring` (statusene, #752). */
  forklar?: (omfang: Serieomfang) => string | null
  /** Hovedknappen, etter det som skjer («Lagre», «Slett»); ellers «OK». */
  knapp?: string
  onVelg: (omfang: Serieomfang) => void
  onLukk: () => void
}

const TITTEL: Record<SerievalgProps['handling'], string> = {
  endre: 'Endre gjentakelse',
  slette: 'Slette gjentakelse',
  flytte: 'Flytte gjentakelse',
}
const SPORSMAL: Record<SerievalgProps['handling'], string> = { endre: 'Hva skal endres?', slette: 'Hva skal slettes?', flytte: 'Hva skal flyttes?' }

const TEKST: Record<Serieomfang, (dato: IsoDate, iDag: IsoDate) => string> = {
  bare_denne: (dato) => `Bare denne dagen (${formatDateNo(dato)})`,
  fremtidige: () => 'Denne og alle fremtidige',
  hele: () => 'Hele gjentakelsen',
}

/**
 * Hva valget betyr for en aktivitet (§9.3, §13): «Hele gjentakelsen» fra i dag, «Denne og alle fremtidige» fra datoen,
 * også en tidligere, og hvor langt det gjelder når en senere del har en annen eier.
 */
export function serieforklaring(omfang: Serieomfang, iDag: IsoDate, grense?: IsoDate | null): string | null {
  const til = grense && omfang !== 'bare_denne' ? ` Gjelder til og med ${formatDateNo(grense)}: senere datoer har en annen eier.` : ''
  if (omfang === 'hele') return `Fra og med ${formatDateNo(iDag)}. Tidligere datoer står som før.${til}`
  return til ? til.trim() : null
}

export function Serievalg(props: SerievalgProps) {
  return props.apen ? <Innhold {...props} /> : null
}

function Innhold({ navn, handling, dato, iDag, tillatt, grense, forklar, knapp, onVelg, onLukk }: SerievalgProps) {
  const id = useId()
  const [valgt, settValgt] = useBevart<Serieomfang>(`serievalg/${navn}`, tillatt[0] ?? 'bare_denne')
  const gjeldende = tillatt.includes(valgt) ? valgt : tillatt[0]
  const forklaring = gjeldende ? (forklar ? forklar(gjeldende) : serieforklaring(gjeldende, iDag, grense)) : null
  return (
    <Modallag
      apen
      tittel={TITTEL[handling]}
      ikon="kalender"
      onLukk={onLukk}
      autofokus="input:checked"
      fot={
        <div className="gjenta__knapper">
          <Knapp variant="subtle" onClick={onLukk}>
            Avbryt
          </Knapp>
          <Knapp variant="primary" disabled={!gjeldende} onClick={() => gjeldende && onVelg(gjeldende)}>
            {knapp ?? 'OK'}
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
          <legend className="gjenta__merke">{SPORSMAL[handling]}</legend>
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
