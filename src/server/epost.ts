/**
 * Utsendingen av e-postkøen (`intern.epostko`, Dev #1243,
 * docs/enhetsvarsler.md «E-post»): serveren henter e-postene som skal sendes
 * nå (`epost_hent`, etter de samme kontrollene som varslene på enheten),
 * sender dem gjennom Resend og kvitterer for utfallet (`epost_kvitter`).
 *
 * Nøkkelen fra køen er nøkkelen hos Resend (`Idempotency-Key`), så et nytt
 * forsøk etter et tapt svar aldri gir to e-poster. En feil i utsendingen
 * påvirker aldri det e-posten handler om: den prøves igjen senere, og gis
 * opp etter fem forsøk eller når fristen er ute.
 *
 * Teksten er ren og kort, med én lenke til appen; ingen sporing av åpning
 * eller klikk. Nøkkelen (`RESEND_API_KEY`, bare sendetilgang for
 * avsenderdomenet) står bare i Vercels miljø.
 */
import { AVSENDER } from '@delt/engangskode'
import { KANONISK_ADRESSE } from '@delt/identitet'
import type { Miljo } from './tilgang'

/** En e-post slik `epost_hent` gir den. */
export interface Utgaende {
  id: string
  nokkel: string
  til: string
  emne: string
  tekst: string
  lenketekst: string
  sti: string
}

/** Sender én e-post; `true` når den er sendt (eller var sendt før med samme nøkkel), `false` ved en feil som kan prøves igjen. */
export type Epostsender = (e: Utgaende & { lenke: string }) => Promise<boolean>

/** Henter og kvitterer i køen (med tjenesterollen). */
export interface Epostko {
  hent: () => Promise<unknown>
  kvitter: (utfall: { id: string; sendt: boolean }[]) => Promise<void>
}

const tegn: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
const html = (s: string) => s.replace(/[&<>"']/g, (c) => tegn[c]!)

/** Lenken til stedet i appen: alltid den kanoniske adressen, aldri en forhåndsvisning. */
export const lenke = (sti: string) => `${KANONISK_ADRESSE}/${sti.replace(/^\/+/, '')}`

/** E-posten som tekst og HTML, med lenken som knapp. */
export function innhold(e: Utgaende & { lenke: string }): { text: string; html: string } {
  return {
    text: `${e.tekst}\n\n${e.lenketekst}: ${e.lenke}\n\nNanomol`,
    html:
      `<!doctype html><html lang="nb"><body style="font-family:system-ui,-apple-system,'Segoe UI',sans-serif;font-size:16px;line-height:1.5;color:#1b1f24">` +
      `<p>${html(e.tekst)}</p>` +
      `<p><a href="${html(e.lenke)}" style="display:inline-block;padding:10px 16px;border-radius:6px;background:#1d4f91;color:#ffffff;text-decoration:none">${html(e.lenketekst)}</a></p>` +
      `<p style="color:#5b636d;font-size:14px">Nanomol</p></body></html>`,
  }
}

/** Utsendingen gjennom Resends API, eller `null` når nøkkelen mangler i miljøet (e-postene blir stående i køen). */
export function resendsender(miljo: Miljo, hent: typeof fetch = fetch): Epostsender | null {
  const nokkel = miljo.RESEND_API_KEY
  if (!nokkel) return null
  return async (e) => {
    const svar = await hent('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${nokkel}`, 'Content-Type': 'application/json', 'Idempotency-Key': e.nokkel.slice(0, 256) },
      body: JSON.stringify({ from: `${AVSENDER.navn} <${AVSENDER.adresse}>`, to: [e.til], subject: e.emne, ...innhold(e) }),
    }).catch(() => null)
    return svar?.ok === true
  }
}

const UTGAENDE = (v: unknown): v is Utgaende => {
  const o = v as Record<string, unknown> | null
  return !!o && ['id', 'nokkel', 'til', 'emne', 'tekst', 'lenketekst', 'sti'].every((k) => typeof o[k] === 'string')
}

/**
 * Sender det som står i køen nå, én om gangen med en pause imellom (Resends
 * grense per sekund), og kvitterer samlet. Gir hvor mange som ble sendt. Uten
 * nøkkel sendes ingenting, og køen står.
 */
export async function sendEposter(ko: Epostko, sender: Epostsender | null, pause = 600): Promise<number> {
  if (!sender) return 0
  const liste = await ko.hent()
  const eposter = Array.isArray(liste) ? liste.filter(UTGAENDE) : []
  if (!eposter.length) return 0
  const utfall: { id: string; sendt: boolean }[] = []
  for (const [i, e] of eposter.entries()) {
    if (i && pause) await new Promise((r) => setTimeout(r, pause))
    utfall.push({ id: e.id, sendt: await sender({ ...e, lenke: lenke(e.sti) }).catch(() => false) })
  }
  await ko.kvitter(utfall)
  return utfall.filter((u) => u.sendt).length
}
