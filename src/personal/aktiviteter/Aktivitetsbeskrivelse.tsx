/**
 * Beskrivelsen av en aktivitet der den står i en liste
 * (docs/personal-aktiviteter.md §10.2): synlig som standard, avkortet etter
 * `linjer` linjer, og med «Vis mer» og «Vis mindre» bare når teksten faktisk
 * er avkortet. Utvidelsen skjer på stedet og åpner aldri aktiviteten.
 *
 * Ren tekst med linjeskiftene den ble skrevet med; den tolkes aldri som HTML.
 * En tom beskrivelse tar ingen plass. Avkortingen måles på nytt når bredden
 * eller teksten endres (større skrift, smal skjerm).
 */
import { useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'

export interface AktivitetsbeskrivelseProps {
  tekst: string | null
  /** Så mange linjer vises før teksten kortes av. */
  linjer?: number
  className?: string
}

/** Er elementet høyere enn det får plass til (avkortet)? Én piksel slakk for avrunding. */
export const erAvkortet = (el: Pick<HTMLElement, 'scrollHeight' | 'clientHeight'>) => el.scrollHeight > el.clientHeight + 1

export function Aktivitetsbeskrivelse({ tekst, linjer = 5, className }: AktivitetsbeskrivelseProps) {
  const id = useId()
  const ref = useRef<HTMLParagraphElement>(null)
  const [utvidet, settUtvidet] = useState(false)
  const [avkortet, settAvkortet] = useState(false)
  const innhold = tekst?.trim() ? tekst : null

  useLayoutEffect(() => {
    const el = ref.current
    if (!el || utvidet) return
    const mal = () => settAvkortet(erAvkortet(el))
    mal()
    if (typeof ResizeObserver === 'undefined') return
    const observator = new ResizeObserver(mal)
    observator.observe(el)
    return () => observator.disconnect()
  }, [innhold, linjer, utvidet])

  if (!innhold) return null
  return (
    <div className={['aktivitetsbeskrivelse', className].filter(Boolean).join(' ')}>
      <p
        ref={ref}
        id={id}
        className="aktivitetsbeskrivelse__tekst"
        data-avkortet={!utvidet && avkortet ? '' : undefined}
        style={utvidet ? undefined : ({ '--linjer': linjer } as CSSProperties)}
      >
        {innhold}
      </p>
      {avkortet || utvidet ? (
        <button type="button" className="aktivitetsbeskrivelse__mer" aria-expanded={utvidet} aria-controls={id} onClick={() => settUtvidet((u) => !u)}>
          {utvidet ? 'Vis mindre' : 'Vis mer'}
        </button>
      ) : null}
    </div>
  )
}
