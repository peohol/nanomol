/**
 * Teksten om hvem som la inn en status og når (#955, docs/personal-design.md
 * §4): én setning for hvem eller hva, og tidspunktet i fagmiljøets tidssone.
 * Navnet er medarbeiderens navn i kalenderen når den som endret, er
 * medarbeider der, ellers navnet databasen gir.
 */
import type { Opphavsrad } from './api'

export const ROLLENAVN: Record<NonNullable<Opphavsrad['rolle']>, string> = {
  localAdmin: 'lokal administrator',
  planner: 'vaktplanansvarlig',
}

export interface Opphavsvalg {
  /** Den innloggedes medarbeider (eller den i «Vis som»), som får «deg». */
  meg: string | null
  /** Medarbeiderens navn i kalenderen. */
  navnFor: (medarbeider: string) => string | undefined
}

/** Hvem eller hva som gjorde endringen, som en setning uten punktum. */
export function opphavstekst(rad: Opphavsrad, { meg, navnFor }: Opphavsvalg): string {
  const deg = !!rad.medarbeider && rad.medarbeider === meg
  const navn = deg ? 'deg' : ((rad.medarbeider ? navnFor(rad.medarbeider) : undefined) ?? rad.navn)
  const rolle = rad.rolle && !deg ? ` (${ROLLENAVN[rad.rolle]})` : ''
  switch (rad.slag) {
    case 'egen':
      return deg ? 'Av deg' : navn ? `Av ${navn} selv` : 'Av medarbeideren selv'
    case 'planlegger':
      return navn ? `Av ${navn}${rolle}` : 'Av en vaktplanansvarlig eller lokal administrator'
    case 'fordeling':
      return `Automatisk av vaktfordelingen${navn ? `, publisert av ${navn}${rolle}` : ''}`
    case 'aktivitet':
      return 'Automatisk fra en aktivitet'
    case 'gjentakelse':
      return `Automatisk fra en gjentakende status${navn ? ` som ${navn} la inn` : ''}`
    case 'system':
      return 'Automatisk av systemet'
    case 'medlemskap':
      return `Automatisk da medlemskapet ble avsluttet${navn ? ` av ${navn}${rolle}` : ''}`
    case 'vaktforesporsel':
      // Den som godtok forespørselen (#1242): det er en gjennomført endring, og den skal kunne spores.
      return `Etter en vaktforespørsel${navn ? `, godtatt av ${navn}` : ''}`
    case 'ukjent':
      return 'Ukjent hvem'
  }
}

/** Tidspunktet, som «14. des. 2026, 21:05», i fagmiljøets tidssone. */
export const opphavstid = (kl: string, tidssone: string): string =>
  new Intl.DateTimeFormat('nb-NO', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: tidssone,
  }).format(new Date(kl))
