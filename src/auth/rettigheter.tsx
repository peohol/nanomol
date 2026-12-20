/**
 * Den innloggedes egne rettigheter, slik databasen svarer på dem
 * (`public.mine_rettigheter()`, docs/fagmiljoer.md, «Systemrettigheter»).
 *
 * Appen viser menyer og knapper etter dem: «Administrasjon» i hovedmenyen, «Opprett bruker» per
 * fagmiljø og redigeringen av stoffregisteret. Det er et grensesnitt, ikke en kontroll;
 * databasen og Edge-funksjonene kontrollerer hver handling på nytt. Den
 * gamle adminrollen (`profiles.role`) spiller ingen rolle her.
 *
 * Rettighetene hentes når appen åpnes, når fanen blir synlig igjen og
 * jevnlig, så en endring slår gjennom uten ny innlogging. Et svar som feiler,
 * endrer ingenting; før det første svaret vises ingen rettigheter.
 */
import { createContext, useCallback, useContext, type ReactNode } from 'react'
import { IKONER, type Ikonnavn } from '../components/ikon/register'
import { useKontoensSvarMedSjekk } from '../hooks/useKontoensSvar'
import { klient } from './klient'

export interface Fagmiljoreferanse {
  id: string
  nokkel: string
  navn: string
  /** Standardfagmiljøet, som oppstartsskriptet gir nye kontoer. */
  standard: boolean
  /** Tar imot ordinære medlemmer (startporten S2 er passert for det). */
  apent: boolean
  /** Ikonet fagmiljøet vises med (`fagmiljoer.ikon`). */
  ikon: Ikonnavn
}

/** Ikonet et fagmiljø vises med når databasen ikke oppgir et appen kjenner: prøverørene. */
export const STANDARD_FAGMILJOIKON: Ikonnavn = 'laboratorium'

/** Ikonet i svaret, når appen har det; ellers {@link STANDARD_FAGMILJOIKON}. */
const fagmiljoikon = (v: unknown): Ikonnavn =>
  typeof v === 'string' && Object.hasOwn(IKONER, v) ? (v as Ikonnavn) : STANDARD_FAGMILJOIKON

/**
 * En funksjon den innloggede har i et fagmiljø, etter funksjonsbryterne
 * (`public.mine_funksjoner()`, docs/fagmiljoer.md, «Funksjonsbrytere per
 * fagmiljø»). Bare de den innloggede har, kommer med.
 */
export interface Funksjonstilgang {
  /** Funksjonens nøkkel i katalogen, som `personal`. */
  funksjon: string
  /** Fagmiljøets id. */
  fagmiljo: string
}

export interface Rettigheter {
  /** Kan alt som gjelder hele OUSFAR: datakildene, kildesakene, nødstoppen, kurateringene, autoerstatt og papirkurven. */
  systemarkitekt: boolean
  /** Fagmiljøene den innloggede er lokal administrator i nå. */
  administrerer: readonly Fagmiljoreferanse[]
  /**
   * Fagmiljøet fortolkningen gjelder (arbeidskonteksten, det aktive
   * primærmedlemskapet). Reglene databasen gir, er dette fagmiljøets; `null`
   * uten et slikt, og før det første svaret.
   */
  arbeidsfagmiljo: Fagmiljoreferanse | null
  /** De aktive fagmiljøene den innloggede er aktivt medlem av, etter navn. */
  mineFagmiljoer: readonly Fagmiljoreferanse[]
  /**
   * Fagmiljøene arbeidsfagmiljøet kan velges blant (`velgArbeidsfagmiljo`),
   * etter navn: de i {@link mineFagmiljoer}, og alle aktive for en
   * systemarkitekt, som kan se fortolkningen i et fagmiljø uten å være medlem.
   */
  velgbareFagmiljoer: readonly Fagmiljoreferanse[]
  /** Kan endre stoffregisterets inndeling og arkiv. */
  stoffregister: boolean
  /** Fagmiljøene den innloggede kan opprette nye brukere i (id-ene); nye kontoer blir medlemmer der. */
  opprettBrukerI: readonly string[]
  /**
   * Kan behandle endringsforslag til noe: systemarkitekt, lokal administrator
   * eller redaktør med et ansvar som gjelder (`behandler_forslag`,
   * docs/redaktorer-og-forslag.md). Databasen avgjør hvilke forslag.
   */
  behandlerForslag: boolean
  /** Har et redaktøransvar som gjelder nå (`redaktor`, docs/redaktorer-og-forslag.md). */
  redaktor: boolean
  /** Funksjonene den innloggede har, per fagmiljø (`funksjoner`); tom uten noen. */
  funksjoner: readonly Funksjonstilgang[]
  /**
   * Har endringsrett til det lokale innholdet i arbeidsfagmiljøet
   * (`lokal_endringsrett`, samme svar som `kan_endre_lokalt_innhold()`).
   * `null` når databasen ikke gir feltet; da spør appen funksjonen selv
   * (`useLokalEndringsrett`).
   */
  lokalEndringsrett: boolean | null
}

export const INGEN_RETTIGHETER: Rettigheter = {
  systemarkitekt: false,
  administrerer: [],
  arbeidsfagmiljo: null,
  mineFagmiljoer: [],
  velgbareFagmiljoer: [],
  stoffregister: false,
  opprettBrukerI: [],
  behandlerForslag: false,
  redaktor: false,
  funksjoner: [],
  lokalEndringsrett: false,
}

/**
 * Et fagmiljø i et svar fra databasen, eller `null` når formen er feil. Det
 * som mangler av standard og åpent, regnes som nei, og et ikon appen ikke
 * kjenner, som prøverørene.
 */
export function lesFagmiljo(v: unknown): Fagmiljoreferanse | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null
  const f = v as Record<string, unknown>
  if (!['id', 'nokkel', 'navn'].every((felt) => typeof f[felt] === 'string')) return null
  return {
    id: f.id as string,
    nokkel: f.nokkel as string,
    navn: f.navn as string,
    standard: f.standard === true,
    apent: f.apent === true,
    ikon: fagmiljoikon(f.ikon),
  }
}

/** En liste fagmiljøer i svaret, uten dem som har feil form. */
const lesFagmiljoer = (v: unknown): Fagmiljoreferanse[] =>
  Array.isArray(v) ? v.map(lesFagmiljo).filter((f): f is Fagmiljoreferanse => f !== null) : []

/** Funksjonene i svaret, uten dem som har feil form. */
const lesFunksjoner = (v: unknown): Funksjonstilgang[] =>
  Array.isArray(v)
    ? v
        .filter((f): f is Record<string, unknown> => typeof f === 'object' && f !== null)
        .filter((f) => typeof f.funksjon === 'string' && typeof f.fagmiljo === 'string')
        .map((f) => ({ funksjon: f.funksjon as string, fagmiljo: f.fagmiljo as string }))
    : []

/** Svaret fra databasen, der alt som mangler eller har feil form, regnes som nei. */
export function lesRettigheter(svar: unknown): Rettigheter {
  const r = typeof svar === 'object' && svar !== null ? (svar as Record<string, unknown>) : {}
  const mineFagmiljoer = lesFagmiljoer(r.mine_fagmiljoer)
  const systemarkitekt = r.systemarkitekt === true
  const administrerer = lesFagmiljoer(r.administrerer)
  return {
    systemarkitekt,
    administrerer,
    arbeidsfagmiljo: lesFagmiljo(r.arbeidsfagmiljo),
    mineFagmiljoer,
    // En database uten feltet gir bare medlemskapene å velge blant, som før.
    velgbareFagmiljoer: 'velgbare_fagmiljoer' in r ? lesFagmiljoer(r.velgbare_fagmiljoer) : mineFagmiljoer,
    stoffregister: r.stoffregister === true,
    opprettBrukerI: lesFagmiljoer(r.opprett_bruker_i).map((f) => f.id),
    // En database uten feltet kjenner ikke redaktørene; der behandler myndigheten forslagene.
    behandlerForslag:
      'behandler_forslag' in r ? r.behandler_forslag === true : systemarkitekt || administrerer.length > 0,
    redaktor: r.redaktor === true,
    funksjoner: lesFunksjoner(r.funksjoner),
    lokalEndringsrett: 'lokal_endringsrett' in r ? r.lokal_endringsrett === true : null,
  }
}

export async function hentMineRettigheter(): Promise<Rettigheter> {
  const { data, error } = await klient().rpc('mine_rettigheter')
  if (error) throw error
  return lesRettigheter(data)
}

/**
 * Gjør `fagmiljo` til fagmiljøet den innloggede arbeider i, blant
 * {@link Rettigheter.velgbareFagmiljoer}, og gir rettighetene etter byttet.
 * Databasen kontrollerer valget og lagrer det; det gjelder fortolkningen og
 * ingenting annet, og en systemarkitekt blir ikke medlem av fagmiljøet.
 */
export async function velgArbeidsfagmiljo(fagmiljo: string): Promise<Rettigheter> {
  const { data, error } = await klient().rpc('velg_arbeidsfagmiljo', { fagmiljo })
  if (error) throw error
  return lesRettigheter(data)
}

/**
 * Om den innloggede kan velge hvilket fagmiljø hen arbeider i: med flere å
 * velge mellom, eller når det hen arbeider i, ikke lenger er blant dem (som
 * når det er arkivert) og et annet kan velges.
 */
export const kanVelgeArbeidsfagmiljo = ({ velgbareFagmiljoer: v, arbeidsfagmiljo }: Rettigheter): boolean =>
  v.length > 1 || (v.length === 1 && v[0]!.id !== arbeidsfagmiljo?.id)

/** Arbeidskonteksten når rettighetene er kjent og den innloggede ikke arbeider i noe fagmiljø. */
export const UTEN_ARBEIDSFAGMILJO = 'uten-arbeidsfagmiljo'

/**
 * Fagmiljøet fortolkningen gjelder, slik det hentede følger det
 * (`useKontekstbytte`): id-en, {@link UTEN_ARBEIDSFAGMILJO} når rettighetene er
 * kjent og hen ikke arbeider i noe (som når det er arkivert), og `null` før
 * de er kjent. Et skifte til eller fra «uten» er et bytte som det andre, så
 * ingenting hentet i det forrige fagmiljøet blir stående.
 */
export const arbeidskontekst = (r: Rettigheter, kjent: boolean): string | null =>
  kjent ? (r.arbeidsfagmiljo?.id ?? UTEN_ARBEIDSFAGMILJO) : null

/** Om den innloggede kan gi redaktøransvar: lokale administratorer og systemarkitektene. */
export const kanGiRedaktoransvar = (r: Rettigheter): boolean => r.systemarkitekt || r.administrerer.length > 0

/**
 * Om den innloggede kan publisere fortolkningen i fagmiljøet hen arbeider i:
 * systemarkitektene og de lokale administratorene der. En redaktør endrer
 * utkastet, men publiserer ikke.
 */
export const kanPublisereFortolkningen = (r: Rettigheter): boolean =>
  r.systemarkitekt || (r.arbeidsfagmiljo !== null && r.administrerer.some((f) => f.id === r.arbeidsfagmiljo!.id))

/**
 * Fagmiljøene der den innloggede har funksjonen (id-ene). En funksjon som er
 * av, som hen ikke har tilgang til eller som ikke finnes, gir ingen; appen
 * viser da ingenting av den. Et grensesnitt, ikke en kontroll: funksjonen
 * kontrollerer på nytt på serveren (`intern.krev_funksjon`).
 */
export const fagmiljoerMedFunksjon = (r: Rettigheter, funksjon: string): string[] =>
  r.funksjoner.filter((f) => f.funksjon === funksjon).map((f) => f.fagmiljo)

/** Om den innloggede har funksjonen, i `fagmiljo` eller, uten det, i et fagmiljø. */
export const harFunksjon = (r: Rettigheter, funksjon: string, fagmiljo?: string): boolean =>
  r.funksjoner.some((f) => f.funksjon === funksjon && (fagmiljo === undefined || f.fagmiljo === fagmiljo))

/** Om den innloggede har noe å gjøre i administrasjonen (hovedmenyen). */
export const harAdministrasjon = (r: Rettigheter): boolean =>
  r.systemarkitekt || r.opprettBrukerI.length > 0 || r.administrerer.length > 0

const Kontekst = createContext<Rettigheter>(INGEN_RETTIGHETER)
/** Tar i bruk `nye` rettigheter en endring alt ga tilbake, eller henter dem på nytt uten. */
export type OppdaterRettigheter = (nye?: Rettigheter) => void
const Oppdatering = createContext<OppdaterRettigheter>(() => undefined)
const Arbeidskontekst = createContext<string | null>(null)

/**
 * Gir rettighetene videre, og `oppdater` for å ta i bruk eller hente nye etter
 * en endring den innloggede selv gjorde. `arbeidskontekst` er `null` mens
 * rettighetene hentes; uten den regnes `verdi` som kjent.
 */
export function RettigheterKilde({
  verdi,
  oppdater = () => undefined,
  arbeidskontekst: kontekst = arbeidskontekst(verdi, true),
  children,
}: {
  verdi: Rettigheter
  oppdater?: OppdaterRettigheter
  arbeidskontekst?: string | null
  children: ReactNode
}) {
  return (
    <Kontekst.Provider value={verdi}>
      <Oppdatering.Provider value={oppdater}>
        <Arbeidskontekst.Provider value={kontekst}>{children}</Arbeidskontekst.Provider>
      </Oppdatering.Provider>
    </Kontekst.Provider>
  )
}

/**
 * Fagmiljøet den innloggede arbeider i, som det hentede følger
 * ({@link arbeidskontekst}): `null` til rettighetene er hentet, så ingenting
 * hentes to ganger, først uten og så med fagmiljøet.
 */
export function useArbeidskontekst(): string | null {
  return useContext(Arbeidskontekst)
}

/** Tar i bruk eller henter nye rettigheter med en gang (`RettigheterKilde`). */
export function useOppdaterRettigheter(): OppdaterRettigheter {
  return useContext(Oppdatering)
}

/** Rettighetene appen er gitt (`RettigheterKilde`); ingen utenfor den. */
export function useRettigheter(): Rettigheter {
  return useContext(Kontekst)
}

/**
 * Henter rettighetene til kontoen og holder dem oppdatert, med `oppdater` for
 * å hente dem på nytt med en gang. `bruker` er kontoen de gjelder; en annen
 * konto starter uten rettigheter til svaret kommer.
 */
export function useMineRettigheter(
  bruker: string,
  hent: () => Promise<Rettigheter> = hentMineRettigheter,
): { rettigheter: Rettigheter; oppdater: OppdaterRettigheter; arbeidskontekst: string | null } {
  const { verdi, kjent, sjekk, sett } = useKontoensSvarMedSjekk(bruker, hent, INGEN_RETTIGHETER)
  const oppdater = useCallback<OppdaterRettigheter>((nye) => (nye ? sett(nye) : sjekk()), [sett, sjekk])
  return { rettigheter: verdi, oppdater, arbeidskontekst: arbeidskontekst(verdi, kjent) }
}
