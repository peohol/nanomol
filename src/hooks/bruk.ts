/**
 * Når fanen sist ble brukt: et tastetrykk, et trykk, en bevegelse med pekeren
 * eller rulling. Det appen spør databasen om av seg selv, kan gå sjeldnere
 * mens ingen rører fanen (`useJevnligSjekk`, #1076), og ta igjen det forsømte
 * ved første bruk.
 *
 * Lytterne er passive og gjør ikke annet enn å notere tidspunktet, så de
 * koster ingenting å ha stående.
 */
const BRUK = ['keydown', 'pointerdown', 'pointermove', 'scroll', 'wheel'] as const

/** Appen ble åpnet av noen, så den regnes som brukt da. */
let sist = Date.now()
/** De som venter på neste bruk; hver får beskjed én gang. */
const venter = new Set<() => void>()
let folger = false

function vedBruk(): void {
  sist = Date.now()
  if (venter.size === 0) return
  const disse = [...venter]
  venter.clear()
  for (const meld of disse) meld()
}

/** Begynner å følge med på bruken. Trygt å kalle flere ganger. */
export function folgBruk(): void {
  if (folger) return
  folger = true
  for (const hendelse of BRUK) window.addEventListener(hendelse, vedBruk, { capture: true, passive: true })
}

/**
 * Noterer at fanen er brukt nå, uten å si fra til dem som venter: for den som
 * selv ser bruken på annet vis (vinduet fikk fokus, fanen ble synlig).
 */
export function merkBrukt(): void {
  sist = Date.now()
}

/** Når fanen sist ble brukt (som `Date.now()`). */
export const sistBrukt = (): number => sist

/** Sier fra ved neste bruk, én gang. Svaret avlyser. */
export function vedNesteBruk(meld: () => void): () => void {
  venter.add(meld)
  return () => venter.delete(meld)
}
