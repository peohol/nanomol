/**
 * Konteksten for statusene en aktivitet gir (#828), for kalenderens boble og
 * celler: satt av `AktivitetsstatusProvider` (`Aktivitetsstatus.tsx`) bare med
 * aktivitetene; ellers spørres det aldri. Står for seg, så redigeringen kan
 * bruke den uten å avhenge av tilbyderen.
 */
import { createContext, useContext } from 'react'
import type { Aktivitetsforekomst } from '@delt/personal/aktiviteter'
import type { CalendarEntry } from '@delt/personal/types'

export interface Aktivitetsstatuser {
  /** Aktiviteten en avledet status kommer fra, når den innloggede ser den; ellers `null`. */
  kilde: (entry: CalendarEntry) => Aktivitetsforekomst | null
  /**
   * Før en avledet status endres: spør om den skal overstyres, og kaller `ja` med et ja. Gir om det ble spurt;
   * usann betyr at redigeringen kan gå videre som ellers.
   */
  overstyre: (entry: CalendarEntry, ja: () => void) => boolean
  /**
   * Før den innloggede sletter sin egen status en dag en aktivitet gir en status: spør om aktivitetens status skal
   * tilbake, og sletter med et ja, slik kalenderen står da. Gir om det ble spurt.
   */
  slette: (entry: CalendarEntry) => boolean
}

const INGEN: Aktivitetsstatuser = { kilde: () => null, overstyre: () => false, slette: () => false }

export const Aktivitetsstatuskontekst = createContext<Aktivitetsstatuser>(INGEN)

export const useAktivitetsstatuser = () => useContext(Aktivitetsstatuskontekst)
