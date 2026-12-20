/**
 * Konteksten for vanlig redigering av en gjentakende status (#752): det
 * statusboblen, «Gjenta»-feltet og dobbeltklikket i visningene bruker for å
 * be om omfanget (`SerieredigeringProvider` i `Serieredigering.tsx` gjør
 * resten). Står for seg, så redigeringen i kalenderen kan bruke den uten å
 * være avhengig av den som gjør endringen.
 */
import { createContext, useContext } from 'react'
import type { Gjentakelse } from '@delt/personal/gjentakelse'
import type { Serieendring } from '@delt/personal/statusserier'
import type { CalendarEntry, IsoDate } from '@delt/personal/types'
import { harFunksjon, useRettigheter } from '../../auth/rettigheter'
import { useKalenderbilde } from '../kalender/Kalenderdata'
import type { Periodehandlinger } from './periodehandlinger'

export const GJENTAKELSESFUNKSJON = 'personal-gjentakelser'

/** Har den innloggede gjentakelsene i kalenderens fagmiljø? */
export function useHarGjentakelser(): boolean {
  const { fagmiljo } = useKalenderbilde()
  return harFunksjon(useRettigheter(), GJENTAKELSESFUNKSJON, fagmiljo)
}

/** En endring av en forekomst som venter på omfanget. */
export interface Serieforesporsel {
  /** Forekomsten slik den var da brukeren endret den. */
  entry: CalendarEntry
  /** `flytte` (#945): forekomsten flyttes til `til` hos samme medarbeider. */
  handling: 'endre' | 'slette' | 'flytte'
  /** Den nye datoen ved en flytting. */
  til?: IsoDate
  /** Feltene som endres (statusen, klokkeslettet, merknaden). */
  endring?: Serieendring
  /** En ny regel, eller `null` for «Gjentas ikke»; uten: regelen står. */
  regel?: Gjentakelse | null
}

/** Det den som spør, vil vite om utfallet (ikke tatt vare på ved en oppdatering av appen). */
export interface Seriehendelser {
  /** Brukeren avbrøt, eller endringen ble ikke gjort: feltene kan vise det som står. */
  onAvbryt?: () => void
  /**
   * En flytting av en dag i en periode (serien er en periode, ikke en vanlig gjentakelse): slik den gjøres uten
   * spørsmål om omfang (#945). Uten: «Bare denne dagen».
   */
  ellers?: () => void
}

export interface Serieredigering {
  /** Gjelder valget av omfang forekomsten (en forekomst av en serie fra i dag, med funksjonen)? */
  gjelder: (entry: CalendarEntry) => boolean
  /** Ber om omfanget for endringen; den gjøres når brukeren har valgt. */
  spor: (f: Serieforesporsel, h?: Seriehendelser) => void
  /** Venter en endring av cellen på omfanget eller på tur (så en ny endring av den må vente bak)? */
  venter: (entry: CalendarEntry) => boolean
  /** Gjør en enkelt registrering gjentakende med regelen (den blir seriens første forekomst). */
  gjenta: (entry: CalendarEntry, regel: Gjentakelse) => void
  /** Fraværsperiodene (#843); `null` utenfor kalenderen eller uten funksjonen. */
  periode: Periodehandlinger | null
  opptatt: boolean
}

export const Serieredigeringskontekst = createContext<Serieredigering | null>(null)

const INGEN: Serieredigering = { gjelder: () => false, spor: () => {}, gjenta: () => {}, venter: () => false, periode: null, opptatt: false }

/** Serieredigeringen i kalenderen, eller en som aldri gjelder utenfor den. */
export const useSerieredigering = (): Serieredigering => useContext(Serieredigeringskontekst) ?? INGEN
