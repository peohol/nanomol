/**
 * Kallene for vaktplankladden. Kommandoene svarer alle med den samme formen
 * (`lesKladdsvar` i `kladdmodell.ts`), så svaret er alltid hele kladden slik
 * den er etterpå.
 */
import type { AllocationRequest, Workload } from '@delt/personal/allocation'
import type { IsoDate } from '@delt/personal/types'
import { klient } from '../../auth/klient'
import { UVENTET_FEIL } from '../../auth/databasefeil'
import type { Forslagsvisning } from '../fordeling/forslag'
import type { Vurdering } from '../fordeling/vurdering'
import { FinnesIkke } from '../grunnlag'
import { kall, Kalenderfeil, lesEndredeCeller, type Endretcelle } from './api'
import { objekt, tekst, type Endring } from './data'
import { FORDELINGSADRESSE, lesKladdsvar, type KladdcelleInn, type KladdcelleUt, type Kladdendring, type Kladdsvar } from './kladdmodell'

/** Kladden, publisert omfang og den siste publiseringen (bare for dem som redigerer kalenderen). */
export const hentKladd = (fagmiljo: string): Promise<Kladdsvar> => kall('personal_kladd', { fagmiljo }, lesKladdsvar)

export const endreKladd = (fagmiljo: string, endringer: readonly Kladdendring[]): Promise<Kladdsvar> =>
  kall('personal_endre_kladd', { fagmiljo, endringer }, lesKladdsvar)

/**
 * En vaktplanansvarligs endring i kalenderen med kladdcellene den tar ut av
 * kladden (`ut`, med revisjonene som ble vist) eller, når den angres, setter
 * inn igjen (`inn`), lagret samlet. Svaret er cellene etterpå og kladden.
 */
export const endreKalenderMedKladd = (
  fagmiljo: string,
  endringer: readonly Endring[],
  ut: readonly KladdcelleUt[],
  inn: readonly KladdcelleInn[],
): Promise<{ celler: Endretcelle[]; kladd: Kladdsvar }> =>
  kall('personal_endre_kalender_med_kladd', { fagmiljo, endringer, kladd_ut: ut, kladd_inn: inn }, (svar) => ({
    celler: lesEndredeCeller(svar),
    kladd: lesKladdsvar(objekt(svar).kladd),
  }))

/** «Avbryt»: forkaster kladden slik den ble hentet. */
export const avbrytKladd = (fagmiljo: string, revisjon: number): Promise<Kladdsvar> =>
  kall('personal_avbryt_kladd', { fagmiljo, forventet_revisjon: revisjon }, lesKladdsvar)

/** «Publiser forslag» med det antallet udekkede plasser brukeren har bekreftet. */
export const publiserKladd = (fagmiljo: string, revisjon: number, udekket: number): Promise<Kladdsvar> =>
  kall('personal_publiser_kladd', { fagmiljo, forventet_revisjon: revisjon, bekreftet_udekket: udekket }, lesKladdsvar)

/** «Trekk tilbake siste publisering». */
export const trekkTilbake = (fagmiljo: string, publisering: number): Promise<Kladdsvar> =>
  kall('personal_trekk_tilbake', { fagmiljo, publisering }, lesKladdsvar)

/** Serverendepunktet avviste innloggingen eller rollen (401, 403): rollen må bekreftes på nytt. */
export class AvvistTilgang extends Kalenderfeil {
  constructor(message: string) {
    super(message, false)
    this.name = 'AvvistTilgang'
  }
}

/** Et kall til serverendepunktet for fordelingen, med den innloggedes token. Svarer med svaret, eller kaster feilen. */
async function tilFordelingen(kropp: Record<string, unknown>): Promise<Record<string, unknown>> {
  const { data } = await klient().auth.getSession()
  const token = data.session?.access_token
  if (!token) throw new AvvistTilgang('Du er ikke logget inn.')
  const res = await fetch(FORDELINGSADRESSE, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(kropp),
  }).catch(() => null)
  const svar = objekt(await res?.json().catch(() => null))
  if (res?.status === 404) throw new FinnesIkke()
  if (res?.status === 401 || res?.status === 403) throw new AvvistTilgang(tekst(svar.feil) ?? UVENTET_FEIL)
  if (!res?.ok) throw new Kalenderfeil(tekst(svar.feil) ?? UVENTET_FEIL, svar.konflikt === true)
  return svar
}

/**
 * «Lag forslag» og «Oppdater forslaget»: serveren lager forslaget for
 * perioden og legger det i kladden (`src/personal/fordeling/endepunkt.ts`),
 * bare når kladden fortsatt er den brukeren så (`forventetRevisjon`, null uten
 * kladd). Svarer med kladden slik den er lagret, og forslaget slik rollen får
 * se det.
 */
export async function lagForslag(
  fagmiljo: string,
  request: AllocationRequest,
  forventetRevisjon: number | null,
): Promise<{ svar: Kladdsvar; forslag: Forslagsvisning }> {
  const svar = await tilFordelingen({
    fagmiljo,
    fra: request.from,
    til: request.to,
    modus: request.mode,
    tillatPublisert: request.allowPublished === true,
    forventetRevisjon,
  })
  return { svar: lesKladdsvar(svar.kladd), forslag: svar.forslag as Forslagsvisning }
}

/** «Vis vurdering»: hver plass av vakttypen den dagen, vurdert på serveren i planen slik den står (P4d). */
export const vurderPlass = async (fagmiljo: string, dato: IsoDate, status: string): Promise<Vurdering> =>
  (await tilFordelingen({ fagmiljo, handling: 'vurdering', dato, status })).vurdering as Vurdering

/** Vaktbelastningen `fra`–`til`, regnet på serveren (P4d). */
export const hentBelastning = async (fagmiljo: string, fra: IsoDate, til: IsoDate): Promise<Workload> =>
  (await tilFordelingen({ fagmiljo, handling: 'belastning', fra, til })).belastning as Workload
