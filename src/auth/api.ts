/**
 * Alt appen sier til Supabase om brukere og profiler.
 *
 * Den egne profilen hentes hel (`min_profil`). Andre brukere leses som
 * profilkort rett fra profiltabellen, der radsikkerheten bare gir dem den
 * innloggede samhandler med (docs/fagmiljoer.md, «Profiler og
 * profilbilder»). Medlemslista i administrasjonen har sin egen funksjon.
 * Medlemskapene endres med databasefunksjoner som kontrollerer myndigheten
 * selv (docs/fagmiljoer.md, «Medlemskap og kontosperring»); passord og den
 * gamle adminrollen går gjennom Edge-funksjonene.
 */
import {
  erGyldigBrukernavn,
  internAuthAdresse,
  normaliserBrukernavn,
} from '@delt/brukernavn'
import { AVATAR_BOTTE, avatarSti, PROFILKORT, type Profil, type Profilkort, type Rolle } from '@delt/profil'
import { erHelKode, renKode } from '@delt/engangskode'
import { erGyldigEpost, normaliserEpost, ousAdresse } from '@delt/epost'
import { glemOktenPaEnheten, huskOkten, klient } from './klient'
import { KODEMELDING } from './meldinger'

/**
 * Den ene meldingen som gis ved mislykket innlogging.
 *
 * Den sier med vilje ikke om det var brukernavnet eller passordet som var
 * feil, slik at siden ikke kan brukes til å finne ut hvem som har konto.
 */
export const INNLOGGING_FEILET = 'Feil brukernavn, e-postadresse eller passord.'

const UVENTET_FEIL = 'Noe gikk galt. Prøv igjen.'

/** Svaret en Edge-funksjon gir når noe blir avvist. */
async function feilmeldingFra(feil: unknown): Promise<string> {
  const svar = (feil as { context?: Response } | null)?.context
  if (svar && typeof svar.json === 'function') {
    try {
      const kropp: unknown = await svar.json()
      const melding = (kropp as { feil?: unknown } | null)?.feil
      if (typeof melding === 'string' && melding !== '') return melding
    } catch {
      // Svaret var ikke JSON. Da står den generelle meldingen igjen.
    }
  }
  return UVENTET_FEIL
}

/** Kaller en Edge-funksjon og gjør et avslag om til en lesbar feil. */
export async function kall<T>(navn: string, kropp: Record<string, unknown>): Promise<T> {
  const { data, error } = await klient().functions.invoke<T>(navn, { body: kropp })
  if (error) throw new Error(await feilmeldingFra(error))
  if (data === null) throw new Error(UVENTET_FEIL)
  return data
}

/**
 * Auth-adressene passordinnloggingen prøves mot, i rekkefølge: e-postadressen
 * slik den er skrevet, ellers den interne adressen til brukernavnet og så
 * OUS-adressen det gir. En konto som har fått sin OUS-adresse ved
 * overgangen, har ikke lenger den interne, men kan fortsatt logge inn med
 * brukernavnet og passordet sitt. Tom når teksten verken kan være en adresse
 * eller et brukernavn.
 */
export function passordadresser(innlogging: string): string[] {
  if (innlogging.includes('@')) {
    const epost = normaliserEpost(innlogging)
    return erGyldigEpost(epost) ? [epost] : []
  }
  const brukernavn = normaliserBrukernavn(innlogging)
  return erGyldigBrukernavn(brukernavn) ? [internAuthAdresse(brukernavn), ousAdresse(brukernavn)] : []
}

/**
 * Logger inn med brukernavn eller e-postadresse og passord.
 *
 * Auth-adressen utledes her (`passordadresser`). Brukeren ser aldri noe
 * annet enn brukernavnet eller adressen sin. Neste adresse prøves bare når
 * Auth svarer at adressen og passordet ikke stemmer; for mange forsøk og
 * andre feil stopper. `husk` er «Hold meg innlogget».
 */
export async function loggInn(innlogging: string, passord: string, husk?: boolean): Promise<string | null> {
  const adresser = passordadresser(innlogging)
  // Det som ikke kan være gyldig, finnes heller ikke. Vi svarer som om
  // passordet var feil, i stedet for å røpe formkravene.
  if (adresser.length === 0 || passord === '') return INNLOGGING_FEILET
  if (husk !== undefined) huskOkten(husk)
  for (const adresse of adresser) {
    const { error } = await klient().auth.signInWithPassword({ email: adresse, password: passord })
    if (!error) return null
    if (!feilAdresseEllerPassord(error)) break
  }
  return INNLOGGING_FEILET
}

/** Auth sier at adressen og passordet ikke stemmer (og ikke noe annet, som for mange forsøk). */
export const feilAdresseEllerPassord = (feil: Authavslag): boolean => feil.status === 400 && (feil.code === undefined || feil.code === 'invalid_credentials')

/** Passordinnloggingen mot en Auth-adresse slik den står i Auth. */
async function loggInnPaAdresse(adresse: string, passord: string, husk?: boolean): Promise<string | null> {
  // Uten valg (ny innlogging etter førstegangsoppsettet) står det forrige.
  if (husk !== undefined) huskOkten(husk)
  const { error } = await klient().auth.signInWithPassword({ email: adresse, password: passord })
  return error ? INNLOGGING_FEILET : null
}

/** Meldingene innloggingen med kode gir (`meldinger.ts`). */
export { KODEMELDING }

/** Det appen trenger å vite om et avslag fra Supabase Auth. */
interface Authavslag {
  status?: number
  code?: string
}

/**
 * Meldingen til brukeren når en kode ikke ble sendt, eller `null` når det
 * skal se ut som den ble sendt. En adresse uten konto (`otp_disabled`) får
 * det samme svaret som en med konto, så siden røper ikke hvem som har konto.
 */
export function sendefeil(avslag: Authavslag | null): string | null {
  if (!avslag || avslag.code === 'otp_disabled') return null
  if (avslag.status === 429) return KODEMELDING.forMange
  if (avslag.code === 'email_address_invalid' || avslag.code === 'validation_failed') return KODEMELDING.ugyldigAdresse
  return KODEMELDING.ikkeSendt
}

/** Meldingen til brukeren når koden ikke ga innlogging. */
export function kodefeil(avslag: Authavslag): string {
  if (avslag.status === 429) return KODEMELDING.forMange
  return KODEMELDING.ugyldigKode
}

/**
 * Sender en engangskode til adressen, uten å lage noen konto
 * (`shouldCreateUser: false`; Nanomol er lukket). Gir `null` både når koden
 * ble sendt og når adressen ikke har konto.
 */
export async function sendEngangskode(epost: string): Promise<string | null> {
  const adresse = normaliserEpost(epost)
  if (!erGyldigEpost(adresse)) return KODEMELDING.ugyldigAdresse
  const { error } = await klient().auth.signInWithOtp({ email: adresse, options: { shouldCreateUser: false } })
  return sendefeil(error)
}

/** Logger inn med koden fra e-posten. Gir en melding til brukeren når det ikke gikk. */
export async function loggInnMedKode(epost: string, raakode: string, husk: boolean): Promise<string | null> {
  const kode = renKode(raakode)
  if (!erHelKode(kode)) return KODEMELDING.ufullstendig
  huskOkten(husk)
  const { error } = await klient().auth.verifyOtp({ email: normaliserEpost(epost), token: kode, type: 'email' })
  return error ? kodefeil(error) : null
}

/**
 * Logger ut på denne enheten. Økter på andre enheter står (brukeren kan være
 * innlogget på jobb-PC-en og mobilen samtidig). Økten slettes fra enheten
 * også når Auth ikke svarer; da står den hos Auth til den utløper eller
 * brukeren logger ut der (docs/innlogging.md, «Hold meg innlogget»).
 */
export async function loggUt(): Promise<void> {
  try {
    await klient().auth.signOut({ scope: 'local' })
  } finally {
    glemOktenPaEnheten()
  }
}

/**
 * Den innloggedes egen profil, hel, eller `null` når den ikke er synlig:
 * kontoen er uten aktivt medlemskap eller slettet (`hentMedlemskapsstatus`).
 */
export async function hentProfil(): Promise<Profil | null> {
  const { data, error } = await klient().rpc('min_profil').maybeSingle()
  if (error) throw error
  return (data as Profil | null) ?? null
}

/** Den innloggedes egen kontostatus, sett fra databasen (P2.0). */
export type Medlemskapsstatus = 'aktiv' | 'avsluttet' | 'ingen_konto'

/**
 * Hvorfor profilen ikke kom: kontoen er uten aktivt medlemskap (`avsluttet`;
 * databasen gir da ingenting annet), eller den er slettet (`ingen_konto`).
 */
export async function hentMedlemskapsstatus(): Promise<Medlemskapsstatus> {
  const { data, error } = await klient().rpc('min_medlemskapsstatus')
  if (error) throw error
  if (data !== 'aktiv' && data !== 'avsluttet' && data !== 'ingen_konto') throw new Error(`Ukjent medlemskapsstatus: ${String(data)}`)
  return data
}

/**
 * Profilkortene (navn og bilde) til `ider` som den innloggede får se; de
 * andre mangler i svaret. Brukes gjennom det felles minnet i `profilkort.ts`,
 * som henter dem i biter.
 */
export async function hentProfilkortFor(ider: readonly string[]): Promise<Profilkort[]> {
  if (ider.length === 0) return []
  const { data, error } = await klient().from('profiles').select(PROFILKORT.join(',')).in('id', [...ider])
  if (error) throw error
  return (data ?? []) as unknown as Profilkort[]
}

/**
 * De ordinære profilopplysningene brukeren selv rår over. Endringen og svaret
 * er én forespørsel: profilkortet som ble lagret, lagt over den egne profilen
 * (rollen og kontostatusen kan ikke endres herfra).
 */
export async function lagreEgenProfil(
  profil: Profil,
  endring: { first_name: string; last_name: string; avatar_path?: string | null },
): Promise<Profil> {
  const { data, error } = await klient()
    .from('profiles')
    .update(endring)
    .eq('id', profil.id)
    .select(PROFILKORT.join(','))
    .single()
  if (error) throw error
  return { ...profil, ...(data as unknown as Profilkort) }
}

/** Bytter passordet til den som allerede er logget inn. */
export async function byttPassord(nyttPassord: string): Promise<void> {
  const { error } = await klient().auth.updateUser({ password: nyttPassord })
  if (error) {
    throw new Error(
      error.message.toLowerCase().includes('password')
        ? 'Passordet ble ikke godtatt. Velg et annet.'
        : UVENTET_FEIL,
    )
  }
}

/** Laster opp profilbildet til brukerens egen mappe og gir stien tilbake. */
export async function lastOppAvatar(brukerId: string, bilde: Blob): Promise<string> {
  const sti = avatarSti(brukerId)
  const { error } = await klient()
    .storage.from(AVATAR_BOTTE)
    .upload(sti, bilde, { upsert: true, contentType: 'image/webp' })
  if (error) throw new Error('Bildet ble ikke lastet opp. Prøv igjen.')
  return sti
}

/**
 * Hvor lenge en signert bildelenke er gyldig, i sekunder. Lenkene fornyes før
 * det — se `useBildelenker`.
 */
export const BILDELENKE_LEVETID = 60 * 60

/**
 * Midlertidige lenker til bildene i en privat bøtte: profilbildene
 * (`AVATAR_BOTTE`) og gruppesymbolene.
 *
 * Bøttene er private, så bildene hentes med signerte lenker. Lenkene er
 * ferske hver gang, og et nytt bilde vises derfor med én gang — det gamle kan
 * ikke bli hengende igjen i nettleserens mellomlager.
 */
export async function signerteBildelenker(botte: string, stier: string[]): Promise<Map<string, string>> {
  const unike = [...new Set(stier)].filter((sti) => sti !== '')
  const lenker = new Map<string, string>()
  if (unike.length === 0) return lenker

  const { data, error } = await klient().storage.from(botte).createSignedUrls(unike, BILDELENKE_LEVETID)
  if (error) return lenker

  for (const oppf of data ?? []) {
    if (oppf.path && oppf.signedUrl) lenker.set(oppf.path, oppf.signedUrl)
  }
  return lenker
}

/** Svaret fra funksjonene som lager et midlertidig passord. */
export interface Midlertidig {
  brukernavn: string
  midlertidigPassord: string
  /** Fagmiljøet en ny bruker ble medlem av (bare når kontoen nettopp er opprettet). */
  fagmiljo?: { id: string; navn: string }
}

/**
 * Svaret når en konto er opprettet: med et midlertidig passord så lenge
 * Nanomol bruker passord, ellers med adressen brukeren logger inn med.
 */
export type NyKonto = Midlertidig | { brukernavn: string; epost: string; fagmiljo?: { id: string; navn: string } }

/**
 * Oppretter en ny bruker som medlem av `fagmiljo`. Krever myndighet til å
 * opprette brukere der (`useRettigheter().opprettBrukerI`) — kontrolleres
 * server-side. Med `epost` logger brukeren inn med en engangskode dit, og
 * får ikke noe passord.
 */
export function opprettBruker(brukernavn: string, fagmiljo: string, epost?: string): Promise<NyKonto> {
  return kall<NyKonto>('opprett-bruker', epost ? { brukernavn, fagmiljo, epost } : { brukernavn, fagmiljo })
}

/**
 * Gir en annen bruker ny e-postadresse. Følger den samme myndigheten som
 * passordet gjorde (`intern.kontoavslag`), logges, og logger brukeren ut.
 * Adressen må bekreftes ved neste innlogging med kode.
 */
export function endreEpost(bruker: string, epost: string): Promise<{ bruker: string; epost: string; bekreftet: boolean }> {
  return rpc('endre_epost', { bruker, epost: normaliserEpost(epost) })
}

/** Gir en bruker et nytt midlertidig passord. Krever myndighet over kontoen — kontrolleres server-side. */
export function nyttMidlertidigPassord(brukerId: string): Promise<Midlertidig> {
  return kall<Midlertidig>('nytt-passord', { brukerId })
}

/** Endrer rollen til en annen bruker. Krever systemarkitekt — kontrolleres server-side. */
export async function settRolle(brukerId: string, rolle: Rolle): Promise<Profil> {
  const svar = await kall<{ profil: Profil }>('sett-rolle', { brukerId, rolle })
  return svar.profil
}

/**
 * Fullfører førstegangsoppsettet: passord (bare etter innlogging med et
 * midlertidig passord), navn og eventuelt profilbilde.
 *
 * Passordet settes server-side, og Supabase kaster da den gjeldende økten.
 * Uten en ny innlogging ville brukeren falt ut av appen i det
 * tilgangstokenet gikk ut — en time senere, midt i arbeidet. Derfor logges
 * det inn på nytt med det passordet brukeren nettopp valgte, på adressen
 * kontoen har nå (serveren sier hvilken).
 */
export async function fullforOppsett(oppsett: {
  /** `null` når brukeren ikke velger passord (logget inn med kode; docs/innlogging.md). */
  passord: string | null
  fornavn: string
  etternavn: string
  avatarSti?: string | null
}): Promise<Profil> {
  const { passord, ...kropp } = oppsett
  const svar = await kall<{ profil: Profil; epost?: string }>(
    'fullfor-oppsett',
    passord === null ? kropp : { ...kropp, passord },
  )

  // Passordbyttet avsluttet øktene. Inn igjen med adressen kontoen har nå.
  if (passord !== null && (!svar.epost || (await loggInnPaAdresse(svar.epost, passord)))) {
    throw new Error('Passordet er byttet. Logg inn på nytt med det nye passordet.')
  }
  return svar.profil
}

/* --- Medlemskapene ---------------------------------------------------------- */

/** Avslagene databasen gir med en melding til den som prøvde. Alt annet er en uventet feil. */
const AVSLAG_MED_MELDING = new Set(['42501', 'P0002', '22023', '23505', '23514', '55000', 'PT409', 'PT429'])

/** Kaller en databasefunksjon og gjør et avslag om til en lesbar feil. */
export async function rpc<T>(navn: string, argumenter: Record<string, unknown>): Promise<T> {
  const { data, error } = await klient().rpc(navn, argumenter)
  if (error) throw new Error(AVSLAG_MED_MELDING.has(error.code) && error.message ? error.message : UVENTET_FEIL)
  return data as T
}

/** Ett medlem i medlemslista, med handlingene databasen tillater den innloggede. */
export interface Medlem extends Profilkort {
  status: 'aktiv' | 'invitert' | 'avsluttet'
  fra: string
  til: string | null
  /** Lokal administrator i fagmiljøet. */
  administrator: boolean
  systemarkitekt: boolean
  /** Den gamle adminrollen (`profiles.role`). */
  rolle: Rolle
  maa_bytte_passord: boolean
  /** Adressen kontoen logger inn med; `null` for kontoer som ennå bare har den interne. */
  epost: string | null
  /** Sant når en engangskode til adressen har virket minst én gang. */
  epost_bekreftet: boolean
  /** Står uten aktivt medlemskap noe sted, og er sperret i Auth. */
  sperret: boolean
  /** Det aktive medlemskapet her er kontoens eneste. */
  eneste_medlemskap: boolean
  kan_avslutte: boolean
  kan_gi_tilgang: boolean
  kan_gjore_til_administrator: boolean
  kan_fjerne_som_administrator: boolean
  nytt_passord: boolean
  /** Kan gi kontoen ny e-postadresse (samme myndighet som `nytt_passord`). */
  endre_epost: boolean
  endre_rolle: boolean
  /** Kan sette stillingen (`intern.stillingsavslag`, docs/stillinger.md). */
  endre_stilling: boolean
}

/** Svaret etter en endring av et medlemskap. */
export interface Medlemskapssvar {
  bruker: string
  fagmiljo: string
  status: 'aktiv' | 'invitert' | 'avsluttet' | 'ingen'
  administrator: boolean
  sperret: boolean
}

/**
 * Medlemmene i et fagmiljø den innloggede administrerer, de gjeldende først
 * og de tidligere etter. Bare for visningen; operasjonene kontrollerer på nytt.
 */
export async function hentMedlemsoversikt(fagmiljo: string): Promise<Medlem[]> {
  const rader = await rpc<(Omit<Medlem, 'id'> & { bruker_id: string })[] | null>('medlemsoversikt', { fagmiljo })
  return (rader ?? []).map(({ bruker_id, ...rad }) => ({ ...rad, id: bruker_id }))
}

/** Avslutter medlemskapet. Var det det siste, sperres kontoen og logges ut overalt. */
export function avsluttMedlemskap(bruker: string, fagmiljo: string): Promise<Medlemskapssvar> {
  return rpc('avslutt_medlemskap', { bruker, fagmiljo })
}

/**
 * Det personalkalenderen fjerner når medlemskapet avsluttes
 * (`public.personal_fjernes_ved_avslutning`, docs/personal-database.md):
 * setningene som skal vises før avslutningen, eller `null` når ingenting
 * fjernes. Uten kalenderen i fagmiljøet (`P0002`) eller uten tilgang til den
 * (`42501`) fjernes ingenting der den innloggede kan se, og svaret er `null`.
 * Alt annet er en feil: da vet ingen om noe fjernes.
 */
export async function kalenderfjerningVedAvslutning(bruker: string, fagmiljo: string): Promise<string | null> {
  const { data, error } = await klient().rpc('personal_fjernes_ved_avslutning', { fagmiljo, bruker })
  if (error) {
    if (error.code === 'P0002' || error.code === '42501') return null
    throw new Error(UVENTET_FEIL)
  }
  const tekst = (data as { tekst?: unknown } | null)?.tekst
  return typeof tekst === 'string' && tekst.trim() !== '' ? tekst : null
}

/** Gir en konto (igjen) aktivt medlemskap i fagmiljøet. */
export function giMedlemskap(bruker: string, fagmiljo: string): Promise<Medlemskapssvar> {
  return rpc('gi_medlemskap', { bruker, fagmiljo })
}

/** Gir en eksisterende konto, oppgitt med brukernavnet, medlemskap i fagmiljøet. */
export function leggTilMedlem(brukernavn: string, fagmiljo: string): Promise<Medlemskapssvar> {
  return rpc('legg_til_medlem', { brukernavn, fagmiljo })
}

/** Utpeker eller fjerner en lokal administrator. Bare systemarkitektene. */
export function settFagmiljoadministrator(bruker: string, fagmiljo: string, administrator: boolean): Promise<Medlemskapssvar> {
  return rpc('sett_fagmiljoadministrator', { bruker, fagmiljo, administrator })
}

/** Oppretter et nytt, lukket fagmiljø. Bare systemarkitektene. */
export function opprettFagmiljo(navn: string): Promise<{ id: string; nokkel: string; navn: string }> {
  return rpc('opprett_fagmiljo', { navn })
}
