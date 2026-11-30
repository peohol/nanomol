/**
 * Påminnelsene den innloggede har valgt i kalenderen (P6, A-NY-11,
 * docs/personal-database.md, «Påminnelser og endringsvarsel»). Databasen
 * avgjør oppgavetypene, kontrollerer valgene og planlegger varslene; her er
 * bare kallene og formen på svaret.
 */
import type { Reminder } from '@delt/personal/reminders'
import { kall } from '../kommandoer'

/** En oppgavetype påminnelsene kan gjelde, slik oppsettet har den. */
export interface Oppgavetype {
  status: string
  navn: string
}

export interface Paaminnelsesvalg {
  oppgaver: Oppgavetype[]
  paaminnelser: Reminder[]
  /** Versjonen av valgene, som en lagring bygger på (`forventet_versjon`). */
  versjon: string | null
  /** Om den innloggede er medarbeider i kalenderen (ellers får hen ingen påminnelser her). */
  medarbeider: boolean
}

const erTekst = (x: unknown): x is string => typeof x === 'string'

/** Svaret fra `personal_paaminnelser` og `personal_lagre_paaminnelser`. */
export function lesPaaminnelsesvalg(data: unknown): Paaminnelsesvalg {
  const d = (data ?? {}) as Record<string, unknown>
  const oppgaver = (Array.isArray(d.oppgaver) ? d.oppgaver : []).flatMap((o): Oppgavetype[] => {
    const { status, navn } = (o ?? {}) as Record<string, unknown>
    return erTekst(status) && erTekst(navn) ? [{ status, navn }] : []
  })
  const paaminnelser = (Array.isArray(d.paaminnelser) ? d.paaminnelser : []).flatMap((p): Reminder[] => {
    const { status, dager, kl } = (p ?? {}) as Record<string, unknown>
    return erTekst(status) && typeof dager === 'number' && erTekst(kl) ? [{ statusId: status, daysBefore: dager, time: kl }] : []
  })
  return { oppgaver, paaminnelser, versjon: erTekst(d.versjon) ? d.versjon : null, medarbeider: d.medarbeider === true }
}

/** Kallene, som byttes ut i testene. */
export interface Paaminnelsestjeneste {
  hent: (fagmiljo: string) => Promise<Paaminnelsesvalg>
  /**
   * Lagrer hele lista for `bruker`, bare med hens innlogging; avvises (`PT409`)
   * når valgene ikke lenger har `versjon`.
   */
  lagre: (fagmiljo: string, paaminnelser: readonly Reminder[], versjon: string | null, bruker: string) => Promise<Paaminnelsesvalg>
}

export const PAAMINNELSESTJENESTE: Paaminnelsestjeneste = {
  hent: (fagmiljo) => kall('personal_paaminnelser', { fagmiljo }, lesPaaminnelsesvalg),
  lagre: (fagmiljo, paaminnelser, versjon, bruker) =>
    kall(
      'personal_lagre_paaminnelser',
      { fagmiljo, paaminnelser: paaminnelser.map((r) => ({ status: r.statusId, dager: r.daysBefore, kl: r.time })), forventet_versjon: versjon },
      lesPaaminnelsesvalg,
      bruker,
    ),
}
