/**
 * Kallene kalenderen gjør mot databasen (docs/personal-database.md,
 * «Kalenderen»): hente et tidsrom og endre celler samlet, med vaktfritaket
 * i samme endring. Databasen kontrollerer rollen, reglene og
 * revisjonene ved hvert kall, og feilene kommer tilbake med meldingen derfra.
 */
import type { IsoDate } from '@delt/personal/types'
import { klient } from '../../auth/klient'
import { UVENTET_FEIL, type Databasefeil } from '../../auth/databasefeil'
import { FinnesIkke } from '../grunnlag'
import { bruddEller, feiltekst } from '../kallfeil'
import { lesOppforing, lesOppforinger, objekt, tekst, type Endring, type Lestoppforing } from './data'

/**
 * En feil fra kalenderkallene. `konflikt`: en celle eller kladden er endret av
 * en annen siden den ble hentet (`PT409`). `udekket`: publiseringen har et
 * annet antall udekkede plasser enn det som ble bekreftet (`PT428`), med
 * antallet databasen fant.
 */
export class Kalenderfeil extends Error {
  constructor(
    message: string,
    readonly konflikt: boolean,
    readonly udekket?: number,
    /** Feilkoden fra databasen, som `PT412` når grunnlaget er endret siden det ble lest. */
    readonly kode?: string,
  ) {
    super(message)
    this.name = 'Kalenderfeil'
  }
}

/** Antallet udekkede plasser i detaljene til en `PT428`. */
function udekketI(detaljer: string | undefined): number | undefined {
  try {
    const n = (JSON.parse(detaljer ?? '') as { udekket?: unknown }).udekket
    return typeof n === 'number' && Number.isInteger(n) && n >= 0 ? n : undefined
  } catch {
    return undefined
  }
}

/**
 * Meldingen fra databasen når den er skrevet for brukeren (`feiltekst`):
 * regelbruddene, revisjonskonflikten, egne statuser og bemanningen. Ellers den
 * generelle meldingen med koden. «Finnes ikke.» er funksjonen slått av siden.
 * Et kall som ikke fikk svar (nettbrudd, utløpt innlogging), blir `Brutt`.
 */
export function tilKalenderfeil(feil: Databasefeil & { details?: string }): Error {
  if (feil.code === 'P0002') return new FinnesIkke()
  return bruddEller(feil, () => new Kalenderfeil(feiltekst(feil), feil.code === 'PT409', feil.code === 'PT428' ? udekketI(feil.details) : undefined, feil.code))
}

export async function kall<T>(funksjon: string, argumenter: Record<string, unknown>, les: (svar: unknown) => T): Promise<T> {
  const { data, error } = await klient().rpc(funksjon, argumenter)
  if (error) throw tilKalenderfeil(error)
  return les(data)
}

/** Kalenderen i et tidsrom: oppføringene, og grunnlagets dørklokke da de ble lest (`Kalendergrunnlag.grunnlagsklokke`). */
export interface Kalendersvar {
  fra: IsoDate
  til: IsoDate
  oppforinger: Lestoppforing[]
  grunnlagsklokke: string | null
}

/** Kalenderen i tidsrommet (høyst 400 dager), slik rollen får se den. */
export const hentKalendersvar = (fagmiljo: string, fra: IsoDate, til: IsoDate): Promise<Kalendersvar> =>
  kall('personal_kalender', { fagmiljo, fra, til }, (svar) => {
    const o = objekt(svar)
    return {
      fra,
      til,
      oppforinger: lesOppforinger(o.oppforinger),
      grunnlagsklokke: tekst(o.grunnlagsklokke),
    }
  })

/** Oppføringene i tidsrommet (høyst 400 dager), slik rollen får se dem. */
export const hentKalender = async (fagmiljo: string, fra: IsoDate, til: IsoDate): Promise<Lestoppforing[]> =>
  (await hentKalendersvar(fagmiljo, fra, til)).oppforinger

/**
 * En celle etter en endring: alle registreringene den dagen (`alle`, #1028),
 * og registreringen endringen ga (`oppforing`, eller dagens hovedstatus), eller
 * `null`.
 */
export interface Endretcelle {
  personId: string
  date: IsoDate
  oppforing: Lestoppforing | null
  alle: Lestoppforing[]
}

/**
 * Cellene etter en endring, slik endringskommandoene svarer med dem. Et svar
 * uten `alle` (fra før #1028) har høyst én registrering per dag: `oppforing`.
 */
export const lesEndredeCeller = (svar: unknown): Endretcelle[] =>
  (Array.isArray(objekt(svar).oppforinger) ? (objekt(svar).oppforinger as unknown[]) : []).flatMap((c) => {
    const o = objekt(c)
    if (typeof o.medarbeider !== 'string' || typeof o.dato !== 'string') return []
    const oppforing = lesOppforing(o.oppforing)
    return [
      {
        personId: o.medarbeider,
        date: o.dato,
        oppforing,
        alle: Array.isArray(o.alle) ? lesOppforinger(o.alle) : oppforing ? [oppforing] : [],
      },
    ]
  })

/** Endringene, lagret samlet eller ikke i det hele tatt; svaret er cellene etterpå. */
export const endreKalender = (fagmiljo: string, endringer: readonly Endring[]): Promise<Endretcelle[]> =>
  kall('personal_endre_kalender', { fagmiljo, endringer }, lesEndredeCeller)

/** Hva slags opphav en endring av en status har (`personal.opphavsrad`, #955). */
export type Opphavsslag = 'egen' | 'planlegger' | 'fordeling' | 'aktivitet' | 'gjentakelse' | 'system' | 'medlemskap' | 'vaktforesporsel' | 'ukjent'
const OPPHAVSSLAG: readonly Opphavsslag[] = ['egen', 'planlegger', 'fordeling', 'aktivitet', 'gjentakelse', 'system', 'medlemskap', 'vaktforesporsel', 'ukjent']

/** Én endring i opphavet: når, hva slags, og hvem (medarbeideren, navnet og rollen i kalenderen da, når de er kjent). */
export interface Opphavsrad {
  kl: string
  slag: Opphavsslag
  medarbeider?: string
  navn?: string
  rolle?: 'localAdmin' | 'planner'
}

/** Hvem som la inn statusen og når, og den siste endringen etter det. Begge kan mangle (#955). */
export interface Statusopphav {
  lagtInn?: Opphavsrad
  endret?: Opphavsrad
}

const lesOpphavsrad = (v: unknown): Opphavsrad | undefined => {
  const o = objekt(v)
  const kl = tekst(o.kl)
  const slag = OPPHAVSSLAG.find((s) => s === o.slag)
  if (!kl || !slag) return undefined
  const medarbeider = tekst(o.medarbeider)
  const navn = tekst(o.navn)
  const rolle = o.rolle === 'localAdmin' || o.rolle === 'planner' ? o.rolle : undefined
  return {
    kl,
    slag,
    ...(medarbeider ? { medarbeider } : {}),
    ...(navn ? { navn } : {}),
    ...(rolle ? { rolle } : {}),
  }
}

/**
 * Opphavet til en status medarbeideren har på dagen (registreringen `oppforing`, #1028); bare for planleggerne og
 * medarbeideren selv (`personal_statusopphav`).
 */
export const hentStatusopphav = (fagmiljo: string, medarbeider: string, dato: IsoDate, oppforing: string): Promise<Statusopphav> =>
  kall('personal_statusopphav', { fagmiljo, medarbeider, dato, oppforing }, (svar) => {
    const o = objekt(svar)
    const lagtInn = lesOpphavsrad(o.lagt_inn)
    const endret = lesOpphavsrad(o.endret)
    return { ...(lagtInn ? { lagtInn } : {}), ...(endret ? { endret } : {}) }
  })

/** Et serverendepunkt avviste innloggingen eller rollen (401, 403): rollen må bekreftes på nytt. */
export class AvvistTilgang extends Kalenderfeil {
  constructor(message: string) {
    super(message, false)
    this.name = 'AvvistTilgang'
  }
}

/**
 * Et kall til et av Personals serverendepunkter (`/api/personal-*`) med den
 * innloggedes token. Svarer med svaret, eller kaster feilen: `FinnesIkke`
 * (404), `AvvistTilgang` (401, 403) eller `Kalenderfeil` med meldingen fra
 * serveren og om det var en konflikt (409).
 */
export async function tilServeren(adresse: string, kropp: Record<string, unknown>): Promise<Record<string, unknown>> {
  const { data } = await klient().auth.getSession()
  const token = data.session?.access_token
  if (!token) throw new AvvistTilgang('Du er ikke logget inn.')
  const res = await fetch(adresse, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(kropp),
  }).catch(() => null)
  const svar = objekt(await res?.json().catch(() => null))
  if (res?.status === 404) throw new FinnesIkke()
  if (res?.status === 401 || res?.status === 403) throw new AvvistTilgang(tekst(svar.feil) ?? UVENTET_FEIL)
  if (!res?.ok)
    throw new Kalenderfeil(tekst(svar.feil) ?? UVENTET_FEIL, svar.konflikt === true || res?.status === 409, undefined, res ? String(res.status) : undefined)
  return svar
}
