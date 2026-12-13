import { Ikonknapp } from './Ikonknapp'

/** Lukker siden: ett steg opp i hierarkiet (`gaaOpp` i `useRute`). `Escape` gjør det samme (se `useLukkMedEscape`). */
export function Lukkeknapp({ onLukk }: { onLukk: () => void }) {
  return <Ikonknapp ikon="close" etikett="Lukk" aria-keyshortcuts="Escape" onClick={onLukk} />
}
