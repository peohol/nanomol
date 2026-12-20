/**
 * Tekstdeler modulen for benzoylekgonin i urin bruker flere steder. Teksten
 * om vurderingene står i `beUrinProfilvisning.ts`.
 */

/** «25 mmol/mol», eller bare «25» når modellen ikke navngir enheten. */
export function tallMedEnhet(tall: string, enhet: string): string {
  return enhet ? `${tall} ${enhet}` : tall
}

/** «1 døgn», «3 døgn». */
export function antallDogn(dager: number): string {
  return `${dager} døgn`
}
