/**
 * Formålene for varsler på enheten slik appen viser dem (docs/enhetsvarsler.md,
 * #600). Hvilke formål den innloggede har, og valget for hvert, avgjør
 * databasen (`mine_enhetsvarselformal`); her står bare navnet og
 * forklaringen. Et formål databasen gir, men som ikke står her, vises ikke.
 *
 * Et nytt formål (som kalenderen fra OUSFAR Personal) føres inn her og i
 * databasen. Har det egne innstillinger under bryteren, lastes de bare for
 * dem som har formålet (`Innstillinger`, med `lazy`).
 */
import type { ComponentType } from 'react'
import { Kalenderpaaminnelser } from '../sidekode'

export interface Varselformal {
  /** Navnet på bryteren. */
  tittel: string
  /** Hva man får varsel om. */
  forklaring: string
  /** Formålets egne innstillinger, vist under bryteren når den står på. Hentes først da (`lazy` eller `senere`). */
  Innstillinger?: ComponentType
}

export const VARSELFORMAL: Readonly<Record<string, Varselformal>> = {
  chat: {
    tittel: 'Chatmeldinger',
    forklaring: 'Når noen skriver i gruppene dine eller sender deg en direktemelding. Varselet sier hvem og hvor, ikke hva.',
  },
  // Følger varslene i bjella om diskusjonene (docs/enhetsvarsler.md, «Diskusjonene»).
  diskusjon: {
    tittel: 'Kommentarer i diskusjoner',
    forklaring: 'Når noen kommenterer en diskusjon du har startet eller kommentert i. Varselet viser hvem, ikke selve kommentaren.',
  },
  // Personalkalenderen (OUSFAR Personal, docs/personal-database.md, «Påminnelser og endringsvarsel»).
  kalender: {
    tittel: 'Påminnelser om vakter og oppgaver',
    forklaring: 'Før dine egne publiserte vakter og oppgaver i kalenderen, når du selv velger under.',
    Innstillinger: Kalenderpaaminnelser,
  },
  kalenderendring: {
    tittel: 'Endringer i planen din',
    forklaring: 'Når noen andre endrer vaktene eller oppgavene dine i den publiserte planen.',
  },
}

/** Ett formål den innloggede har, med valget. */
export interface Formalvalg {
  formal: string
  pa: boolean
}

/** Svaret fra `mine_enhetsvarselformal`: bare formål appen kjenner, i rekkefølgen databasen gir. */
export function lesFormalvalg(data: unknown, kjente: Readonly<Record<string, Varselformal>> = VARSELFORMAL): Formalvalg[] {
  if (!Array.isArray(data)) return []
  return data.flatMap((r): Formalvalg[] => {
    if (r === null || typeof r !== 'object') return []
    const { formal, pa } = r as Record<string, unknown>
    return typeof formal === 'string' && typeof pa === 'boolean' && Object.hasOwn(kjente, formal) ? [{ formal, pa }] : []
  })
}
