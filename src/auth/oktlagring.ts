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
import { combineChunks, parseCookieHeader, serializeCookieHeader, stringFromBase64URL, type CookieOptions } from '@supabase/ssr'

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

/** Millisekunder til en økt uten «husk» når grensen (0 når den er nådd), eller `null` når økten huskes. */
export function tidTilUtlop(boks: Kakeboks, naa = Date.now()): number | null {
  if (husker(boks)) return null
  const start = Number(les(boks, START_KAKE))
  if (!Number.isFinite(start) || start <= 0) return 0
  return Math.max(0, start + MAKS_UTEN_HUSK_MS - naa)
}

/** Sant når en økt uten «husk» har passert grensen, eller starttiden er borte. */
export function erUtlopt(boks: Kakeboks, naa = Date.now()): boolean {
  if (husker(boks)) return false
  const start = Number(les(boks, START_KAKE))
  return !Number.isFinite(start) || start <= 0 || naa - start > MAKS_UTEN_HUSK_MS
}

/** Sant når forespørselen fornyer en økt (`/auth/v1/token?grant_type=refresh_token`). */
const adresseFor = (inndata: RequestInfo | URL): string =>
  typeof inndata === 'string' ? inndata : inndata instanceof URL ? inndata.href : inndata.url

export function erFornyelse(inndata: RequestInfo | URL): boolean {
  const adresse = adresseFor(inndata)
  return adresse.includes('/auth/v1/token') && adresse.includes('grant_type=refresh_token')
}

/** Utloggingen i Supabase (`signOut`). */
export const erUtlogging = (inndata: RequestInfo | URL): boolean => adresseFor(inndata).includes('/auth/v1/logout')

/**
 * Hvor lenge utloggingen venter på nettet før økten glemmes på enheten
 * likevel: appen viser «Logger ut» så lenge, og først deretter innloggingen.
 */
export const UTLOGGING_MAKS_MS = 5000

/**
 * Utloggingskallet avbrytes etter {@link UTLOGGING_MAKS_MS}. Supabase-klienten
 * sletter da økten selv (også når kallet feiler), så en utlogging som henger
 * på et tregt nett, ikke kan slette en ny innlogging senere.
 */
export function begrensUtlogging(hent: typeof fetch, ms = UTLOGGING_MAKS_MS): typeof fetch {
  return (inndata, valg) => {
    if (!erUtlogging(inndata)) return hent(inndata, valg)
    const frist = AbortSignal.timeout(ms)
    const signal = valg?.signal && typeof AbortSignal.any === 'function' ? AbortSignal.any([valg.signal, frist]) : frist
    return hent(inndata, { ...valg, signal })
  }
}

/** Venter på `arbeid`, men høyst `ms`; feil svelges. */
export async function innenfor(ms: number, arbeid: Promise<unknown>): Promise<void> {
  let tidtaker: ReturnType<typeof setTimeout> | undefined
  await Promise.race([arbeid.catch(() => undefined), new Promise((ferdig) => (tidtaker = setTimeout(ferdig, ms)))])
  clearTimeout(tidtaker)
}

/**
 * Den lokale låsen ved grensen for en økt uten «husk»: forbi grensen fornyes
 * ikke økten, uansett hvem som spør og om nettet svarer. Supabase-klienten
 * får det svaret Auth gir for en ukjent økt, og sletter den selv
 * (`SIGNED_OUT`). Alt annet går som før.
 */
export function laasFornyelse(hent: typeof fetch, utlopt: () => boolean): typeof fetch {
  return (inndata, valg) =>
    utlopt() && erFornyelse(inndata)
      ? Promise.resolve(
          Response.json(
            { code: 400, error_code: 'refresh_token_not_found', msg: 'Økten har nådd grensen.' },
            { status: 400 },
          ),
        )
      : hent(inndata, valg)
}

/**
 * Kontoen i økten Supabase har lagret under `nokkel` (delt i `.0`, `.1` …
 * når den er lang), lest rett fra kapslene, eller `null`.
 */
export async function lagretKonto(boks: Kakeboks, nokkel: string): Promise<string | null> {
  try {
    const kaker = kakelager(boks).getAll()
    const verdi = await combineChunks(nokkel, (navn) => kaker.find((k) => k.name === navn)?.value)
    if (!verdi) return null
    const tekst = verdi.startsWith('base64-') ? stringFromBase64URL(verdi.slice('base64-'.length)) : verdi
    const id = (JSON.parse(tekst) as { user?: { id?: unknown } }).user?.id
    return typeof id === 'string' && id !== '' ? id : null
  } catch {
    return null
  }
}

/** Sletter alle kapslene til økten Supabase har lagret under `nokkel`. */
export function glemOkten(boks: Kakeboks, nokkel: string, sikker: boolean): void {
  const valg = { ...kakevalg(sikker), maxAge: 0 }
  for (const { name } of parseCookieHeader(boks.cookie)) {
    if (name.startsWith(nokkel)) boks.cookie = serializeCookieHeader(name, '', valg)
  }
}
