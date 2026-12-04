/**
 * Når kontoen i fanen skifter — utlogging, eller en annen som logger inn —
 * glemmes det som er husket om den forrige: svarene om rollen og
 * forhåndsvisningene av lenker. Hver modul som husker noe for den innloggede,
 * melder seg her (`vedOktskifte`), og økten melder skiftet (`meldOktskifte`).
 */
const lyttere = new Set<() => void>()
/** Hvor mange skifter det har vært i fanen. */
let skifter = 0

/** Kaller `glem` ved hvert skifte. Gir en funksjon som melder den av igjen. */
export function vedOktskifte(glem: () => void): () => void {
  lyttere.add(glem)
  return () => lyttere.delete(glem)
}

/**
 * Sant så lenge kontoen ikke har skiftet siden vakten ble laget. Det som
 * venter (et slipp, et trykk som venter på et drag, en lagring i kø), spør
 * før det gjøres, så det aldri gjøres for en annen konto enn den det hørte til.
 */
export function oktvakt(): () => boolean {
  const ved = skifter
  return () => skifter === ved
}

export function meldOktskifte(): void {
  skifter++
  for (const glem of lyttere) glem()
}
