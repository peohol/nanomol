/**
 * Oppramsing av navn og ledd i norsk tekst. Felles for appens varsler
 * (`src/varsler/modell.ts`) og varslene på enheten (`chatvarsel.ts`).
 */

/** «A», «A og B», «A, B og C». */
export function oppramsing(ledd: readonly string[]): string {
  return ledd.length <= 1 ? (ledd[0] ?? '') : `${ledd.slice(0, -1).join(', ')} og ${ledd.at(-1)}`
}

/** «Ada», «Ada og Bo», «Ada, Bo og Cy», «Ada, Bo og 2 andre». */
export function navneliste(navn: readonly string[]): string {
  return navn.length <= 3 ? oppramsing(navn) : `${navn.slice(0, 2).join(', ')} og ${navn.length - 2} andre`
}
