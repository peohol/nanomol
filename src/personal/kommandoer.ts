/**
 * Kommandoene for medarbeiderne og «Vis som» (P2c, docs/personal-database.md,
 * «Innstillingene» og «Vis som»). Databasen kontrollerer rollen, revisjonen og
 * reglene på hvert kall, og feilene kommer tilbake med meldingen derfra: at
 * noen andre har endret det samme imens, at rollen ikke rekker, eller
 * regelbruddet. «Finnes ikke.» (funksjonen er slått av siden) blir
 * `FinnesIkke`, som for grunnlaget.
 */
import type { DutyShareSchedule, Role } from '@delt/personal/types'
import { klient } from '../auth/klient'
import { lesbarFeil } from '../auth/databasefeil'
import { rpcForKonto } from '../auth/kontobundet'
import { FinnesIkke } from './grunnlag'
import { lesInnstillinger, type Innstillinger } from './medarbeidere/modell'
import { tolkSimulering, type Simulering } from './simulering'

/**
 * Et kall til en av kalenderens funksjoner i databasen, med feilene som over.
 * Med `konto` sendes det bare med innloggingen til den kontoen (`kontobundet.ts`).
 */
export async function kall<T>(funksjon: string, argumenter: Record<string, unknown>, les: (svar: unknown) => T, konto?: string): Promise<T> {
  const { data, error } = await (konto ? rpcForKonto(konto, funksjon, argumenter) : klient().rpc(funksjon, argumenter))
  if (error) throw error.code === 'P0002' ? new FinnesIkke() : lesbarFeil(error)
  return les(data)
}

export const settKvalifikasjoner = (fagmiljo: string, medarbeider: string, statuser: readonly string[], revisjon: number): Promise<Innstillinger> =>
  kall('personal_sett_kvalifikasjoner', { fagmiljo, medarbeider, statuser, forventet_revisjon: revisjon }, lesInnstillinger)

export const lagreVaktandel = (fagmiljo: string, medarbeider: string, vaktandel: DutyShareSchedule, revisjon: number): Promise<Innstillinger> =>
  kall('personal_lagre_vaktandel', { fagmiljo, medarbeider, vaktandel, forventet_revisjon: revisjon }, lesInnstillinger)

/** Setter, flytter eller fjerner (`null`) oppstartsdatoen, den første arbeidsdagen (#1067). */
export const settOppstart = (fagmiljo: string, medarbeider: string, oppstart: string | null, revisjon: number): Promise<Innstillinger> =>
  kall('personal_sett_oppstart', { fagmiljo, medarbeider, oppstart, forventet_revisjon: revisjon }, lesInnstillinger)

export interface Medlem {
  bruker: string
  navn: string
  vaktplanansvarlig: boolean
}

export const hentMedlemmer = (fagmiljo: string): Promise<Medlem[]> =>
  kall('personal_medlemmer', { fagmiljo }, (svar) => (Array.isArray(svar) ? (svar as Medlem[]) : []))

export const settVaktplanansvarlig = (fagmiljo: string, bruker: string, ansvarlig: boolean): Promise<void> =>
  kall('personal_sett_vaktplanansvarlig', { fagmiljo, bruker, ansvarlig }, () => undefined)

/**
 * «Vis som» i et testmiljø: en lavere rolle og/eller én syntetisk medarbeider;
 * begge tomme avslutter. Gir simuleringen slik serveren bekreftet den.
 */
export const visSom = (fagmiljo: string, rolle: Role | null, medarbeider: string | null): Promise<Simulering | null> =>
  kall('personal_vis_som', { fagmiljo, rolle, medarbeider }, tolkSimulering)
