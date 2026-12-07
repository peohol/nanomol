import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import type { Menyjustering } from '../../domain/menyplassering'
import { useEscapelag } from '../../hooks/lagstakk'
import { useMenyplassering } from '../../hooks/useMenyplassering'
import { useOverlag } from '../../hooks/useOverlag'
import { useSkjuling } from '../../hooks/useSkjuling'
import { Ikon } from '../ikon/Ikon'
import { Markor } from '../markor/Markor'
import type { Ikonnavn } from '../ikon/register'
import { Ikonknapp, type IkonknappProps } from '../Ikonknapp'

export interface NedtrekksmenyProps {
  /** Knappen i toppmenyen som åpner menyen. */
  knapp: Omit<IkonknappProps, 'onClick' | 'aria-expanded' | 'aria-controls'>
  /** Navnet på menyen for skjermlesere, og hva den heter som lag (`data-lag`). */
  etikett: string
  lag: string
  className?: string
  /** Kalles hver gang menyen åpnes. */
  onApne?: () => void
  /** Noe som står ved knappen, som prikken for noe nytt. */
  ved?: ReactNode
  /**
   * Innholdet tegnes først når menyen åpnes. For menyer som står mange
   * steder på en side, som ved hvert stoff i redigeringen av stoffregisteret.
   */
  lat?: boolean
  /**
   * Hvilken kant av knappen menyen flukter med: høyre (`slutt`, standard)
   * eller venstre (`start`), som menyen ved fagmiljønavnet på forsiden.
   */
  justering?: Menyjustering
  /** Innholdet. `lukk` lukker menyen og gir fokus tilbake til knappen. */
  children: (lukk: () => void) => ReactNode
}

/**
 * En nedtrekksmeny fra en rund knapp: kontoen i toppmenyen, «…»-menyene ved
 * meldingene i chatten og radene i lister, og menyer som den ved
 * fagmiljønavnet på forsiden. Alle menyer som åpnes fra en knapp, bygger på
 * denne (`docs/designsystem.md`, «Menyer og bobler over innholdet»).
 *
 * Panelet løftes til det øverste laget mens det står åpent (`useOverlag`) og
 * plasseres ved knappen i vinduet (`useMenyplassering`), så det alltid vises
 * helt, uansett hvilken beholder knappen står i.
 *
 * Menyen er et lag over appen, som sidemenyen: `data-lag` holder appens egne
 * taster i ro mens den står åpen. Escape, et klikk utenfor eller fokus som
 * går ut av den lukker den, og fokus går tilbake til knappen.
 */
export function Nedtrekksmeny({
  knapp: knappProps,
  etikett,
  lag,
  className,
  onApne,
  ved,
  lat = false,
  justering = 'slutt',
  children,
}: NedtrekksmenyProps) {
  const [apen, setApen] = useState(false)
  const rot = useRef<HTMLDivElement>(null)
  const knapp = useRef<HTMLButtonElement>(null)
  const meny = useRef<HTMLDivElement>(null)
  const menyId = useId()

  const lukk = useCallback((tilbake = true) => {
    setApen(false)
    if (tilbake) knapp.current?.focus()
  }, [])
  const lukkMedFokus = useCallback(() => lukk(), [lukk])

  useOverlag(meny, apen)
  useMenyplassering(knapp, meny, apen, justering)

  // Fokus inn i menyen når den åpnes, på det første valget.
  useEffect(() => {
    if (apen) meny.current?.querySelector<HTMLElement>('button')?.focus()
  }, [apen])

  // Escape lukker menyen og gir fokus til knappen, gjennom lagstakken.
  useEscapelag(apen, lukkMedFokus, rot)

  useEffect(() => {
    if (!apen) return
    // Et trykk utenfor lukker uten å flytte fokus: det går dit brukeren trykket.
    const paaTrykk = (event: PointerEvent) => {
      const mal = event.target as Node
      if (meny.current?.contains(mal) || knapp.current?.contains(mal)) return
      lukk(false)
    }
    window.addEventListener('pointerdown', paaTrykk)
    return () => window.removeEventListener('pointerdown', paaTrykk)
  }, [apen, lukk])

  return (
    <div
      ref={rot}
      className={['nedtrekk', className].filter(Boolean).join(' ')}
      onBlur={(event) => {
        // Fokus som går ut av menyen og knappen, med tabulator fram eller
        // tilbake, lukker menyen, men får gå dit det skulle.
        if (apen && !rot.current?.contains(event.relatedTarget as Node | null)) lukk(false)
      }}
    >
      <Ikonknapp
        ref={knapp}
        {...knappProps}
        aria-expanded={apen}
        aria-controls={menyId}
        onClick={() => {
          if (apen) return lukk()
          setApen(true)
          onApne?.()
        }}
      />
      {ved}

      <div
        ref={meny}
        id={menyId}
        className="nedtrekk__panel"
        role="group"
        aria-label={etikett}
        hidden={!apen}
        // Et trykk på noe som ikke tar fokus i panelet, som navnet, holder
        // fokus i menyen i stedet for å slippe det ut av den.
        tabIndex={-1}
        {...(apen && { 'data-lag': lag })}
      >
        {(apen || !lat) && children(lukkMedFokus)}
      </div>
    </div>
  )
}

export interface MenyvalgProps {
  ikon: Ikonnavn
  tekst: string
  /**
   * En setning under teksten om hva valget gjør, der navnet alene ikke sier
   * det. Den er beskrivelsen av knappen, ikke en del av navnet.
   */
  forklaring?: string
  /** En kort merknad til høyre, som «Admin». */
  hint?: string
  /** Noe usett venter bak valget, og det får markøren for usett (`Markor`) med denne teksten. */
  nytt?: string
  onClick: () => void
  /** Valget folder ut en skuff under seg (se `Menyskuff`). */
  utvidet?: boolean
  kontrollerer?: string
  /** Valget er det som gjelder nå, som seksjonen som står åpen (`aria-current`). */
  aktiv?: boolean
}

/** Ett valg i en nedtrekksmeny: ikon, tekst og eventuelt en forklaring, et hint eller en pil. */
export function Menyvalg({ ikon, tekst, forklaring, hint, nytt, onClick, utvidet, kontrollerer, aktiv }: MenyvalgProps) {
  const skuff = utvidet !== undefined
  const forklaringId = useId()
  return (
    <button
      type="button"
      className="nedtrekk__valgknapp"
      data-ih=""
      onClick={onClick}
      {...(aktiv && { 'aria-current': 'true' })}
      {...(skuff && { 'aria-expanded': utvidet, 'aria-controls': kontrollerer })}
      // Navnet er teksten; forklaringen leses som beskrivelsen etter den.
      {...(forklaring && { 'aria-label': tekst, 'aria-describedby': forklaringId })}
    >
      <Ikon navn={ikon} storrelse="ui" />
      {forklaring ? (
        <span className="nedtrekk__tekst nedtrekk__tekst--forklart">
          <span>{tekst}</span>
          <span id={forklaringId} className="nedtrekk__forklaring">
            {forklaring}
          </span>
        </span>
      ) : (
        <span className="nedtrekk__tekst">{tekst}</span>
      )}
      {nytt && <Markor art="usett" etikett={nytt} />}
      {hint && <span className="nedtrekk__hint">{hint}</span>}
      {skuff && (
        <span className="nedtrekk__pil" aria-hidden="true">
          <Ikon navn="chev" storrelse={11} />
        </span>
      )}
    </button>
  )
}

export interface MenyskuffProps {
  ikon: Ikonnavn
  tekst: string
  apen: boolean
  onVeksle: () => void
  children: ReactNode
}

/**
 * Et valg i en nedtrekksmeny som folder ut en skuff med flere valg under seg,
 * som «Fagmiljø» i kontomenyen. Skuffen glir opp og igjen som skuffene
 * ellers i appen (`useSkjuling`), og lukket innhold nås ikke med tabulator.
 */
export function Menyskuff({ ikon, tekst, apen, onVeksle, children }: MenyskuffProps) {
  const kropp = useRef<HTMLDivElement>(null)
  const inner = useRef<HTMLDivElement>(null)
  const id = useId()
  useSkjuling(kropp, inner, apen)
  return (
    <li className="nedtrekk__skuff" data-apen={apen || undefined}>
      <Menyvalg ikon={ikon} tekst={tekst} utvidet={apen} kontrollerer={id} onClick={onVeksle} />
      <div ref={kropp} className="nedtrekk__skuffkropp">
        <div ref={inner} id={id} className="nedtrekk__skuffinner">
          {children}
        </div>
      </div>
    </li>
  )
}
