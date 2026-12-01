import type { ReactNode } from 'react'
import { useTips } from '../components/Tips'

/**
 * Et lite info-ikon med en kort forklaring, for overskrifter og felter i
 * personalkoden. Forklaringen vises i appens tipsboble (`useTips`): ved
 * peker, ved tastaturfokus og ved trykk på berøringsskjerm (boblen står til
 * noe annet berøres). Skjermlesere får `etikett` som knappens navn og
 * forklaringen som beskrivelse, uansett om boblen står framme.
 *
 * Ikonet er en egen knapp, så det kan stå ved siden av en overskrift eller et
 * felt uten å gjøre selve teksten interaktiv.
 */
export function Infoikon({ forklaring, etikett }: { forklaring: ReactNode; etikett: string }) {
  const tips = useTips(forklaring)
  return (
    <>
      <button type="button" className="infoikon" aria-label={etikett} {...tips.props}>
        <span aria-hidden="true">i</span>
      </button>
      {tips.forklaring}
    </>
  )
}
