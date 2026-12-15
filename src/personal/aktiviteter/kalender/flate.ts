/**
 * Aktivitetene i kalenderen slik visningene ser dem (#701): satt av
 * `Aktivitetskilde` bare med funksjonen `personal-aktiviteter`, ellers `null`.
 */
import { createContext, useContext } from 'react'
import type { Aktivitetsforekomst } from '@delt/personal/aktiviteter'
import type { IsoDate } from '@delt/personal/types'
import type { Utfort } from '../angring'
import type { Aktivitetsvalg } from '../Aktivitetsvindu'

export interface Aktivitetsflate {
  /** Forekomstene som pågår på datoen, i fast rekkefølge. */
  paDag: (dag: IsoDate) => readonly Aktivitetsforekomst[]
  apne: (v: Aktivitetsvalg) => void
  /** Lista for en dag, med beskrivelsene, åpning av hver og «Ny aktivitet». */
  visDag: (dag: IsoDate) => void
  /** Tidsrommet kalenderen viser; hentes når det endres. */
  vis: (fra: IsoDate, til: IsoDate) => void
  /**
   * Flytter forekomsten til en ny startdato (dra og slipp i kalenderen, #828):
   * bare den i en serie, og kan angres. Avvises med databasens melding.
   */
  flytt: (f: Aktivitetsforekomst, start: IsoDate) => Promise<void>
  /**
   * En kommando utført i et vindu utenfor denne flaten (historikken for en aktivitet, åpnet fra kalenderens
   * endringshistorikk, #957): den står i kalenderens angreliste som de andre.
   */
  utfort: Utfort
  /** Aktivitetene er endret i et slikt vindu: det kalenderen viser, hentes på nytt. */
  endret: () => void
}

export const Aktivitetskontekst = createContext<Aktivitetsflate | null>(null)

/** Aktivitetene i kalenderen, eller `null` uten funksjonen. */
export const useAktivitetsflate = () => useContext(Aktivitetskontekst)
