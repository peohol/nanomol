/** Plass til flyttingen (arbeidsdel C). */
import { createContext, useContext, type ReactNode } from 'react'

export interface Flytting {
  /** Registreringen som flyttes med tastatur eller klikk, eller `null`. */
  aktiv: string | null
  /** Begynner å flytte registreringen (fra statusboblen eller tastaturet). */
  start: (entryId: string) => void
  avbryt: () => void
}

const Kontekst = createContext<Flytting>({ aktiv: null, start: () => {}, avbryt: () => {} })
export const useFlytting = () => useContext(Kontekst)

export function FlyttProvider({ children }: { children: ReactNode }) {
  return <Kontekst.Provider value={{ aktiv: null, start: () => {}, avbryt: () => {} }}>{children}</Kontekst.Provider>
}
