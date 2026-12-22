import type { IsoDate } from '@delt/personal/types'

const KORT = new Intl.DateTimeFormat('nb-NO', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })

/** En kalenderdato som «3. des. 2026». Datoen er fagmiljøets, uten klokkeslett, så den leses i UTC. */
export const kortDato = (dato: IsoDate): string => KORT.format(new Date(`${dato}T00:00:00Z`))

const UKEDAG_KORT = new Intl.DateTimeFormat('nb-NO', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })

/** En kalenderdato med ukedag, kort, som «Tir 29. des»: ukedagen med stor forbokstav, uten punktum etter forkortelsene. */
export function ukedagsdato(dato: IsoDate): string {
  const del = (type: Intl.DateTimeFormatPartTypes) =>
    UKEDAG_KORT.formatToParts(new Date(`${dato}T00:00:00Z`))
      .find((p) => p.type === type)
      ?.value.replace(/\.$/, '') ?? ''
  const ukedag = del('weekday')
  return `${ukedag.charAt(0).toUpperCase()}${ukedag.slice(1)} ${del('day')}. ${del('month')}`
}
