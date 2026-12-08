/**
 * Innloggingen med den midlertidige rollen (`prosjekt.ts`). Tilkoblingspoolen
 * tar i bruk et nytt passord for rollen først etter en stund, både når rollen
 * lages og når passordet fornyes, så en tilkobling kan bli avvist en kort tid
 * etterpå. Da prøves den igjen, med de samme ventetidene som Supabase-CLI-en
 * bruker for den samme rollen. Andre feil prøves ikke igjen.
 */
import { AVVIST_INNLOGGING, Databasefeil } from './feil'

/** 9 forsøk, 3 s før det andre og 1,5 ganger lenger for hvert, høyst 60 s: om lag 2,5 minutter i alt. */
export const INNLOGGING = { forsok: 9, forsteMs: 3000, faktor: 1.5, maksMs: 60_000 } as const

/** Ventetiden etter forsøk nummer `nr` (fra 1). */
export const ventetid = (nr: number): number => Math.min(INNLOGGING.forsteMs * INNLOGGING.faktor ** (nr - 1), INNLOGGING.maksMs)

const igjen = (e: unknown, nr: number): boolean => e instanceof Databasefeil && e.kategori === AVVIST_INNLOGGING && nr < INNLOGGING.forsok

const sov = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms))
/** Venter uten å gi fra seg tråden, for de synkrone psql-kallene. */
const sovNa = (ms: number): void => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

export async function medInnlogging<T>(forsok: () => Promise<T>, vent: (ms: number) => Promise<void> = sov): Promise<T> {
  for (let nr = 1; ; nr++) {
    try {
      return await forsok()
    } catch (e) {
      if (!igjen(e, nr)) throw e
      await vent(ventetid(nr))
    }
  }
}

export function medInnloggingNa<T>(forsok: () => T, vent: (ms: number) => void = sovNa): T {
  for (let nr = 1; ; nr++) {
    try {
      return forsok()
    } catch (e) {
      if (!igjen(e, nr)) throw e
      vent(ventetid(nr))
    }
  }
}
