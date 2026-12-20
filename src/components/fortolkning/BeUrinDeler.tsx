/**
 * Delene modulen for benzoylekgonin i urin deler med THC-syremodulen og
 * resultatet (`BeUrinProfilresultat.tsx`): det som mangler og visningsvalget.
 */

/** Valget mellom valgt og alle sikkerhetsmarginer i figuren. */
export interface BeUrinVisningsvalg {
  alleMarginer: boolean
  onAlleMarginer: (alle: boolean) => void
}

/** Teksten der vurderingen kommer, så lenge skjemaet ikke er ferdig utfylt. */
export const BE_URIN_VENTER = 'Vurderingen vises når prøvene er fylt inn.'

/**
 * Det som står der vurderingen ellers står, delt med THC-syremodulen (#586): det som er galt utover det enkelte feltet, kort,
 * eller en stille linje mens skjemaet fylles ut. Ingen liste over tomme felt
 * (#576).
 */
export function BeUrinMangler({ feil, venter = BE_URIN_VENTER }: { feil: string[]; venter?: string }) {
  if (feil.length === 0) return <p className="be-venter">{venter}</p>
  return (
    <div className="be-feil" role="alert">
      {feil.map((melding) => (
        <p key={melding}>{melding}</p>
      ))}
    </div>
  )
}
