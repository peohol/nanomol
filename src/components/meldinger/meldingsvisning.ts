/**
 * Det chatten og nanomeldingene regner ut likt for reaksjonene og svarene
 * (docs/gruppechat.md, «Reaksjoner og svar», og docs/nanomeldinger.md).
 * Rene funksjoner, så de kan prøves for seg.
 */
import { visningsnavn } from '@delt/profil'
import type { Meldingssvar, Reaksjon } from '../../gruppechat/modell'

/** Navnet en slettet konto står med. */
export const SLETTET_KONTO = 'Slettet bruker'

/** Hvem som har gitt reaksjonen: «Du, Kari Nordmann og Ola Hansen». */
export function reaksjonsnavn(reaksjon: Pick<Reaksjon, 'min' | 'hvem'>): string {
  const navn = [...(reaksjon.min ? ['Du'] : []), ...reaksjon.hvem]
  if (navn.length <= 1) return navn[0] ?? ''
  return `${navn.slice(0, -1).join(', ')} og ${navn.at(-1)}`
}

/** Navnet i sitatet over et svar: «Du», fornavnet, eller hele navnet når fornavnet mangler. */
export function sitatnavn(svar: Pick<Meldingssvar, 'forfatter'>, meg: string): string {
  if (!svar.forfatter) return SLETTET_KONTO
  if (svar.forfatter.id === meg) return 'Du'
  return svar.forfatter.first_name.trim() || visningsnavn({ ...svar.forfatter, username: '' })
}

