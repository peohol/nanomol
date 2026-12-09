/**
 * Når medlemskapet avsluttes mens fanen står åpen (P3, docs/fagmiljoer.md,
 * «Medlemskap og kontosperring»), svarer databasen og Edge-funksjonene på
 * neste forespørsel med at kontoen ikke lenger har et aktivt medlemskap.
 * Klienten henter gjennom {@link fetchMedTilgangsvakt}, som viser hvert svar hit; økten
 * (`okt.tsx`) lytter og stenger appen forståelig i stedet for å vise tomme
 * sider og feil.
 *
 * Bare avslag (401 og 403) leses. Den som hentet, får svaret med avslaget
 * oversatt til teksten brukeren skal se (`visningstekst`): serveren sender en
 * fast protokolltekst med det gamle appnavnet (docs/nanomol-navnebytte.md,
 * «Protokollteksten for avsluttet medlemskap»), og der appen viser en melding
 * fra serveren, skal den ikke stå rått.
 * Et brudd i nettet sier ingenting om tilgangen og gir ikke noe signal.
 */
import { erAvsluttetMedlemskap, visningstekst } from '@delt/profil'

const lyttere = new Set<() => void>()

/** Kaller `lytter` når et svar sier at medlemskapet er avsluttet. Gir en funksjon som melder den av igjen. */
export function vedAvsluttetTilgang(lytter: () => void): () => void {
  lyttere.add(lytter)
  return () => {
    lyttere.delete(lytter)
  }
}

/**
 * Ser etter avslaget i svaret. Et avslag om avsluttet medlemskap meldes til
 * lytterne og gis videre med visningsteksten; alle andre svar gis videre
 * uendret, og uten å bli lest.
 */
export async function lesTilgangFra(svar: Response): Promise<Response> {
  if ((svar.status !== 401 && svar.status !== 403) || typeof svar.clone !== 'function') return svar
  let tekst: string
  try {
    tekst = await svar.clone().text()
  } catch {
    return svar
  }
  if (!erAvsluttetMedlemskap(tekst)) return svar
  for (const lytter of [...lyttere]) lytter()
  const hoder = new Headers(svar.headers)
  hoder.delete('content-length')
  return new Response(visningstekst(tekst), { status: svar.status, statusText: svar.statusText, headers: hoder })
}

/** `fetch`, med hvert svar vist til {@link lesTilgangFra}. Klienten henter gjennom den. */
export const fetchMedTilgangsvakt: typeof fetch = async (input, init) => lesTilgangFra(await fetch(input, init))
