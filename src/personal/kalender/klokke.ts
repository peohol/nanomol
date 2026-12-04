/**
 * Kalenderens dørklokke og dagens dato, delt av kalenderen (`Kalenderdata`)
 * og flatene som bare leser den publiserte planen (`forside/plan.ts`).
 *
 * - Dørklokken (`public.personal_klokker`, docs/personal-database.md):
 *   rader per fagmiljø og måned (også fritaksradene, for dem som ser dem), én
 *   for grunnlaget (`maned` tom), én for kladden (`slag` `kladd`, bare for
 *   dem som redigerer kalenderen) og én for de felles aktivitetene (`slag`
 *   `aktiviteter`, bare for dem som har dem, #701). Radsikkerheten avgjør hvem
 *   som får dem.
 * - Dagens dato i fagmiljøets tidssone, som skifter ved midnatt også når
 *   siden står åpen (K-DAT-4).
 */
import { useEffect, useState } from 'react'
import { todayIn } from '@delt/personal/dates'
import type { IsoDate } from '@delt/personal/types'
import { klient } from '../../auth/klient'
import { lagAbonner } from '../../gruppechat/dorklokke'
import { manedFor, type Maned } from './data'

export const abonnerKalender = lagAbonner(klient, { tabell: 'personal_klokker', nokkel: 'fagmiljo_id', hendelser: '*' })

/** Hva en ringing gjelder: kladden, de gjentakende statusene, de felles aktivitetene, grunnlaget eller en måned. */
export type Ringing = { slag: 'kladd' } | { slag: 'serier' } | { slag: 'aktiviteter' } | { slag: 'grunnlag' } | { slag: 'maned'; maned: Maned }

export function ringingen(rad: Record<string, unknown> | null | undefined): Ringing {
  if (rad?.slag === 'kladd' || rad?.slag === 'serier' || rad?.slag === 'aktiviteter') return { slag: rad.slag }
  return rad && typeof rad.maned === 'string' ? { slag: 'maned', maned: manedFor(rad.maned) } : { slag: 'grunnlag' }
}

/**
 * Så mange ganger grunnlaget og registreringene hentes på nytt når grunnlaget
 * endres mellom lesningene (dørklokken har ennå ikke ringt), før hentingen gir
 * opp med {@link ENDRET_UNDERVEIS} (forsiden og kalenderen).
 */
export const FORSOK = 3

export const ENDRET_UNDERVEIS = 'Kalenderen ble endret mens den ble hentet. Prøv igjen.'

/** Hvor ofte dagens dato sjekkes, så en side som står åpen over midnatt får ny dag (K-DAT-4). */
export const DATOSJEKK_MS = 60_000

/** Dagens dato i tidssonen, sjekket hvert minutt og når siden blir synlig; `null` uten tidssone. */
export function useDagensDato<T extends string | null>(tidssone: T): T extends string ? IsoDate : IsoDate | null
export function useDagensDato(tidssone: string | null): IsoDate | null {
  const [dato, setDato] = useState(() => (tidssone ? todayIn(tidssone) : null))
  useEffect(() => {
    const sjekk = () => setDato(tidssone ? todayIn(tidssone) : null)
    sjekk()
    if (!tidssone) return
    const tidtaker = window.setInterval(sjekk, DATOSJEKK_MS)
    document.addEventListener('visibilitychange', sjekk)
    return () => {
      window.clearInterval(tidtaker)
      document.removeEventListener('visibilitychange', sjekk)
    }
  }, [tidssone])
  return dato
}
