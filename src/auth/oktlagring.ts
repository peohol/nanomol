/**
 * «Hold meg innlogget på denne enheten» (#731, docs/innlogging.md).
 *
 * Økten ligger i informasjonskapsler, fordi innloggingsveggen må se den
 * (`src/auth/klient.ts`). Supabase gir dem alltid 400 dagers levetid. Her
 * skrives de i stedet slik brukeren valgte ved innloggingen:
 *
 *  - huket av: varige kapsler, som før. Økten fornyes til brukeren logger ut;
 *  - ikke huket av (standard): kapsler uten utløpstid, som nettleseren
 *    sletter når den lukkes, og en øvre grense på `MAKS_UTEN_HUSK_MS` fra
 *    innloggingen. Grensen gjelder også når nettleseren gjenoppretter
 *    kapslene ved omstart, og i en installert app som aldri lukkes helt.
 *
 * Valget ligger i en egen kapsel. Mangler den, ble økten startet før valget
 * fantes, og den behandles som husket: ingen logges ut av denne endringen.
 */
import { parseCookieHeader, serializeCookieHeader, type CookieOptions } from '@supabase/ssr'

/** Valget fra innloggingen: '1' husk, '0' ikke. */
export const HUSK_KAKE = 'nanomol-husk'
/** Når en økt uten «husk» begynte (millisekunder siden 1970). */
export const START_KAKE = 'nanomol-innlogget'
/** Lengste økt uten «husk», også om nettleseren aldri lukkes. */
export const MAKS_UTEN_HUSK_MS = 12 * 60 * 60 * 1000
/** Levetiden til varige kapsler; den Supabase og nettleserne bruker. */
export const VARIG_SEKUNDER = 400 * 24 * 60 * 60

/** Det kapslene trenger av nettleseren; byttes ut i testene. */
export interface Kakeboks {
  cookie: string
}

export interface Kake {
  name: string
  value: string
  options?: CookieOptions
}

/** Felles for alle appens kapsler: de følger med på alle forespørsler, også etter de bygde filene. */
export function kakevalg(sikker: boolean): CookieOptions {
  return { path: '/', sameSite: 'lax', secure: sikker }
}

function les(boks: Kakeboks, navn: string): string | undefined {
  return parseCookieHeader(boks.cookie).find((kake) => kake.name === navn)?.value
}

/** Sant med mindre brukeren valgte bort «Hold meg innlogget». */
export function husker(boks: Kakeboks): boolean {
  return les(boks, HUSK_KAKE) !== '0'
}

/** Kapselen slik den skal skrives: uten utløpstid når økten ikke skal huskes, med mindre den slettes. */
export function tilpass(valg: CookieOptions | undefined, husk: boolean): CookieOptions {
  const alle = valg ?? {}
  if (husk || alle.maxAge === 0) return alle
  const { maxAge: _maxAge, expires: _expires, ...uten } = alle
  return uten
}

/** Lese- og skrivefunksjonene Supabase-klienten får, i stedet for sine egne. */
export function kakelager(boks: Kakeboks) {
  return {
    getAll: (): Kake[] => parseCookieHeader(boks.cookie).map(({ name, value }) => ({ name, value: value ?? '' })),
    setAll: (kaker: Kake[]): void => {
      const husk = husker(boks)
      for (const { name, value, options } of kaker) boks.cookie = serializeCookieHeader(name, value, tilpass(options, husk))
    },
  }
}

/**
 * Lagrer valget. Kalles før økten skrives (før koden eller passordet
 * sendes), slik at kapslene får riktig levetid fra første stund.
 */
export function velgHusk(boks: Kakeboks, husk: boolean, sikker: boolean, naa = Date.now()): void {
  const valg = kakevalg(sikker)
  if (husk) {
    boks.cookie = serializeCookieHeader(HUSK_KAKE, '1', { ...valg, maxAge: VARIG_SEKUNDER })
    boks.cookie = serializeCookieHeader(START_KAKE, '', { ...valg, maxAge: 0 })
  } else {
    boks.cookie = serializeCookieHeader(HUSK_KAKE, '0', valg)
    boks.cookie = serializeCookieHeader(START_KAKE, String(naa), valg)
  }
}

/** Sant når en økt uten «husk» har passert grensen, eller starttiden er borte. */
export function erUtlopt(boks: Kakeboks, naa = Date.now()): boolean {
  if (husker(boks)) return false
  const start = Number(les(boks, START_KAKE))
  return !Number.isFinite(start) || start <= 0 || naa - start > MAKS_UTEN_HUSK_MS
}
