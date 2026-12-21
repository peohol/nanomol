/**
 * Kommandoene for medarbeiderne og «Vis som» (P2c, docs/personal-database.md,
 * «Innstillingene» og «Vis som»). Databasen kontrollerer rollen, revisjonen og
 * reglene på hvert kall, og feilene kommer tilbake med meldingen derfra: at
 * noen andre har endret det samme imens, at rollen ikke rekker, eller
 * regelbruddet. «Finnes ikke.» (funksjonen er slått av siden) blir
 * `FinnesIkke`, som for grunnlaget.
 */
import type { DutyShareSchedule, Role } from '@delt/personal/types'
import type { Databasefeil } from '../auth/databasefeil'
import { klient } from '../auth/klient'
import { rpcForKonto } from '../auth/kontobundet'
import { FinnesIkke } from './grunnlag'
import { lesbarKallfeil } from './kallfeil'
import { lesInnstillinger, type Innstillinger } from './medarbeidere/modell'
import { tolkSimulering, type Simulering } from './simulering'

/**
 * Lagringen fjerner noe fra kalenderen og er ikke gjort (`PT428`, #1157):
 * meldingen fra databasen sier hva som fjernes, og `fjernes` er tallene den
 * fant. Sendes de tilbake uendret, er det bekreftet, og lagringen går gjennom
 * så lenge kalenderen er som da.
 */
export class Bekreftelseskrav extends Error {
  constructor(
    message: string,
    readonly fjernes: Readonly<Record<string, number>>,
  ) {
    super(message)
    this.name = 'Bekreftelseskrav'
  }
}

/** Kravet om bekreftelse i en `PT428` med det som fjernes i detaljene, ellers `null`. */
function bekreftelseskrav(feil: Databasefeil & { details?: string }): Bekreftelseskrav | null {
  if (feil.code !== 'PT428' || !feil.message) return null
  try {
    const fjernes = (JSON.parse(feil.details ?? '') as { fjernes?: unknown }).fjernes
    return fjernes && typeof fjernes === 'object' ? new Bekreftelseskrav(feil.message, fjernes as Record<string, number>) : null
  } catch {
    return null
  }
}

/**
 * Et kall til en av kalenderens funksjoner i databasen, med feilene som over.
 * Med `konto` sendes det bare med innloggingen til den kontoen (`kontobundet.ts`).
 */
export async function kall<T>(funksjon: string, argumenter: Record<string, unknown>, les: (svar: unknown) => T, konto?: string): Promise<T> {
  const { data, error } = await (konto ? rpcForKonto(konto, funksjon, argumenter) : klient().rpc(funksjon, argumenter))
  if (error) throw error.code === 'P0002' ? new FinnesIkke() : (bekreftelseskrav(error) ?? lesbarKallfeil(error))
  return les(data)
}

export const settKvalifikasjoner = (fagmiljo: string, medarbeider: string, statuser: readonly string[], revisjon: number): Promise<Innstillinger> =>
  kall('personal_sett_kvalifikasjoner', { fagmiljo, medarbeider, statuser, forventet_revisjon: revisjon }, lesInnstillinger)

export const lagreVaktandel = (fagmiljo: string, medarbeider: string, vaktandel: DutyShareSchedule, revisjon: number): Promise<Innstillinger> =>
  kall('personal_lagre_vaktandel', { fagmiljo, medarbeider, vaktandel, forventet_revisjon: revisjon }, lesInnstillinger)

/**
 * Setter, flytter eller fjerner (`null`) oppstartsdatoen, den første
 * arbeidsdagen (#1067). Fjerner datoen noe fra kalenderen, avvises lagringen
 * med et {@link Bekreftelseskrav} til det som fjernes, sendes med som `bekreftet`.
 */
export const settOppstart = (
  fagmiljo: string,
  medarbeider: string,
  oppstart: string | null,
  revisjon: number,
  bekreftet: Bekreftelseskrav['fjernes'] | null = null,
): Promise<Innstillinger> =>
  kall('personal_sett_oppstart', { fagmiljo, medarbeider, oppstart, forventet_revisjon: revisjon, ...(bekreftet && { bekreftet }) }, lesInnstillinger)

/**
 * Setter, flytter eller fjerner (`null`) siste arbeidsdag (#1237), med de
 * samme bekreftelsene som {@link settOppstart}: dagene etter er medarbeideren
 * ikke med i kalenderen.
 */
export const settSlutt = (
  fagmiljo: string,
  medarbeider: string,
  slutt: string | null,
  revisjon: number,
  bekreftet: Bekreftelseskrav['fjernes'] | null = null,
): Promise<Innstillinger> =>
  kall('personal_sett_slutt', { fagmiljo, medarbeider, slutt, forventet_revisjon: revisjon, ...(bekreftet && { bekreftet }) }, lesInnstillinger)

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
