/**
 * Merket på dokumentet mens noe dras i kalenderen: en status eller en
 * aktivitet som flyttes (`flytting/Flytting.tsx`), eller en periode som
 * flyttes, strekkes eller markeres (`periodegester/Periodegester.tsx`).
 *
 * Stilarkene skjuler musepekeren og det som ellers kunne stå i veien for
 * målet (`:where(:root)[data-kalenderdrag]` i `flytting.css` m.fl.), og resten
 * av kalenderen spør {@link drar} før den begynner noe annet.
 *
 * Navnet er kalenderens eget. Felles kode merker sine egne elementer med
 * `data-drar` (kanthåndtaket, sorteringen i stoffregisteret), og en velger på
 * det navnet traff dem også (#1084).
 */
export const DRAG = 'data-kalenderdrag'

/** Setter eller fjerner merket på dokumentet. */
export function settDrag(pa: boolean): void {
  document.documentElement.toggleAttribute(DRAG, pa)
}

/** Dras noe i kalenderen nå? */
export const drar = (): boolean => typeof document !== 'undefined' && document.documentElement.hasAttribute(DRAG)
