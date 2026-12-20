/**
 * Hva den innloggede kan endre i kalenderen (B15, B15b, B16, K-TIL-6):
 * vaktplanansvarlige alt, også tidligere dager; alle andre sine egne statuser
 * fra i dag, men ikke vakter og ikke en dag med egen vakt (`own.ts`).
 *
 * Domenekommandoene kjenner bare «endre kalenderen». Egne endringer regnes
 * derfor ut med planleggerrollen (`domeneRolle`) og kontrolleres som helhet
 * med `sperreFor` før de lagres; `commit` kontrollerer det samme, og databasen
 * en gang til (`editOwnStatus`).
 */
import { useMemo } from 'react'
import { allocatedStatusIds, ownCellBlocker, ownChangeBlocker, ownDayBlocker, ownEntryBlocker } from '@delt/personal/own'
import { can } from '@delt/personal/permissions'
import type { CalendarEntry, IsoDate, PlannerState, Role } from '@delt/personal/types'
import { useKalenderbilde } from './Kalenderdata'

export interface Rett {
  /** Vaktplanansvarlig eller lokal administrator: kan endre alt i kalenderen. */
  planlegger: boolean
  /** Kan endre egne statuser (alle roller med en medarbeider i kalenderen). */
  egne: boolean
  meg: string | null
  /** Rollen domenekommandoene kjøres med. */
  domeneRolle: Role
  /** Statusene som fordeles (vaktene), som bare vaktplanansvarlige setter. */
  vakttyper: ReadonlySet<string>
  /**
   * Kan den innloggede bare lese medarbeiderens celler? Alle andres for en
   * kollega (P7c): kalenderen tilbyr ingen redigering der, og sier ikke hvorfor.
   */
  bareLese: (personId: string) => boolean
  /** Hvorfor cellen ikke kan endres her (heller ikke en status legges til), eller `null`. */
  sperre: (personId: string, dag: IsoDate) => string | null
  /**
   * Hvorfor en operasjon på hele cellen (flervalg, et område) ikke kan gjøres her, eller `null`: også når cellen har
   * en registrering som ikke kan endres her, som en egen vakt ved siden av andre statuser (#1028).
   */
  sperreCelle: (personId: string, dag: IsoDate) => string | null
  /** Hvorfor registreringen ikke kan endres eller fjernes her (en vakt ved siden av andre statuser, #1028), eller `null`. */
  sperreRegistrering: (entry: CalendarEntry) => string | null
  /** Hvorfor en ferdig beregnet endring ikke kan lagres, eller `null`. */
  sperreFor: (etter: PlannerState) => string | null
}

export function useRett(): Rett {
  const { state, role, today, meg } = useKalenderbilde()
  return useMemo(() => {
    const planlegger = can(role, 'editCalendar')
    const egne = can(role, 'editOwnStatus') && !!meg
    return {
      planlegger,
      egne,
      meg,
      domeneRolle: planlegger ? role : 'planner',
      vakttyper: allocatedStatusIds(state.rules),
      bareLese: (personId) => !planlegger && (!egne || personId !== meg),
      sperre: (personId, dag) => (planlegger ? null : ownDayBlocker(state, meg, personId, dag, today)),
      sperreCelle: (personId, dag) => (planlegger ? null : ownCellBlocker(state, meg, personId, dag, today)),
      sperreRegistrering: (entry) => (planlegger ? null : ownEntryBlocker(state, meg, entry, today)),
      sperreFor: (etter) => (planlegger ? null : ownChangeBlocker(state, etter, meg, today)),
    }
  }, [state, role, today, meg])
}
