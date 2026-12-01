/**
 * Henter siden på nytt fra serveren, uten informasjonskapsler og forbi
 * hurtigbufferen, og forteller om den har manifestlenken. Brukes i den
 * midlertidige installasjonsprøven (Issue #673): mangler lenken i siden på
 * telefonen, skiller dette mellom en side som kom fram uten den, og en som
 * mistet den der.
 */
import { hodet } from './installasjonsvakt'

export interface Sidekontroll {
  adresse: string
  /** HTTP-status, eller `null` når forespørselen ikke kom fram. */
  status: number | null
  /** Manifestlenken i siden slik serveren leverte den, løst opp, eller `null`. */
  manifestlenke: string | null
  /** Elementene i hodet (`hodet`). */
  hode: string
  /** Svarhodene som kan vise et mellomledd på veien (`server`, `via`). */
  veien: string
  /** Feilen ved henting, eller `null`. */
  feil: string | null
}

const VEIEN = ['server', 'via'] as const

/** Kontrollerer siden på `adresse`. Kaster aldri. */
export async function kontrollerSiden(adresse: string, hent: typeof fetch = fetch): Promise<Sidekontroll> {
  const svar: Sidekontroll = { adresse, status: null, manifestlenke: null, hode: '', veien: '', feil: null }
  try {
    const respons = await hent(adresse, { credentials: 'omit', cache: 'no-store' })
    svar.status = respons.status
    svar.veien = VEIEN.flatMap((h) => {
      const v = respons.headers.get(h)
      return v ? [`${h}: ${v}`] : []
    }).join('; ')
    const side = new DOMParser().parseFromString(await respons.text(), 'text/html')
    const lenke = side.querySelector('link[rel="manifest"]')?.getAttribute('href')
    svar.manifestlenke = lenke ? new URL(lenke, adresse).href : null
    svar.hode = hodet(side)
    if (!respons.ok) svar.feil = `Svarte ${respons.status}.`
  } catch (feil) {
    svar.feil = feil instanceof Error ? feil.message : String(feil)
  }
  return svar
}
