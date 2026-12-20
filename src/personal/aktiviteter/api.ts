/**
 * Kallene for de felles aktivitetene (#701, docs/personal-aktiviteter.md §9.5,
 * docs/personal-database.md, «Felles aktiviteter»). Databasen kontrollerer
 * porten, eierskapet, revisjonen og reglene på hvert kall, og feilene kommer
 * tilbake med meldingen derfra, som for kalenderen (`tilKalenderfeil`).
 *
 * «Finnes ikke.» (`P0002`) betyr her at aktivitetene er slått av, eller at
 * aktiviteten er borte, og `42501` ved en lesing at databasen nekter den
 * innloggede (medlemskapet eller rollen er borte). Det gjelder bare
 * aktivitetene: flatene skjuler dem med en gang (det som ble vist før, står
 * ikke igjen) og henter rettighetene på nytt, men kalenderen står
 * (`FinnesIkke` brukes ikke, for den skjuler hele kalenderen).
 */
import type { Aktivitetsadministrasjon, Aktivitetsforekomst, Aktivitetsinndata, Aktivitetsserie, Endringsomfang } from '@delt/personal/aktiviteter'
import type { Aktivitetsbilde, Aktivitetsendring, Aktivitetsloggrad } from '@delt/personal/aktivitetshistorikk'
import type { IsoDate } from '@delt/personal/types'
import { klient } from '../../auth/klient'
import type { Databasefeil } from '../../auth/databasefeil'
import { Kalenderfeil } from '../kalender/api'
import { bruddEller, feiltekst } from '../kallfeil'

/** Nøkkelen til funksjonen i katalogen over funksjoner (`public.funksjoner`). */
export { AKTIVITETSFUNKSJON } from '../../personaltilgang'

/** Aktivitetene er slått av for den innloggede, eller aktiviteten finnes ikke lenger (`P0002`). */
export class AktivitetFinnesIkke extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AktivitetFinnesIkke'
  }
}

/** Databasen nekter den innloggede lesingen (`42501`: medlemskapet eller rollen er borte). */
export const erNektet = (feil: unknown): feil is Kalenderfeil => feil instanceof Kalenderfeil && feil.kode === '42501'

/** Lesingen er bortfalt for den innloggede: aktivitetene er slått av (`P0002`), eller tilgangen er nektet (`42501`). */
export const erBortfalt = (feil: unknown): boolean => feil instanceof AktivitetFinnesIkke || erNektet(feil)

/** Meldingen fra databasen når den er skrevet for brukeren (`feiltekst`), ellers den generelle med koden; `Brutt` når kallet ikke fikk svar. */
export function tilAktivitetsfeil(feil: Databasefeil): Error {
  const lesbar = feiltekst(feil)
  if (feil.code === 'P0002') return new AktivitetFinnesIkke(lesbar === 'Finnes ikke.' ? 'Aktivitetene er ikke lenger tilgjengelige.' : lesbar)
  return bruddEller(feil, () => new Kalenderfeil(lesbar, feil.code === 'PT409', undefined, feil.code))
}

async function kall<T>(funksjon: string, argumenter: Record<string, unknown>): Promise<T> {
  const { data, error } = await klient().rpc(funksjon, argumenter)
  if (error) throw tilAktivitetsfeil(error)
  return data as T
}

const liste = <T>(svar: unknown): T[] => (Array.isArray(svar) ? (svar as T[]) : [])

/** Forekomstene som angår den innloggede i tidsrommet (høyst 400 dager). */
export const hentAktiviteter = (fagmiljo: string, fra: IsoDate, til: IsoDate): Promise<Aktivitetsforekomst[]> =>
  kall<unknown>('personal_aktiviteter', { fagmiljo, fra, til }).then(liste<Aktivitetsforekomst>)

/** Seriene den innloggede kan administrere i tidsrommet, med kategoriene og myndigheten. */
export const hentAdministrasjon = (fagmiljo: string, fra: IsoDate, til: IsoDate): Promise<Aktivitetsadministrasjon> =>
  kall('personal_aktivitetsserier', { fagmiljo, fra, til })

/**
 * Føringene i loggen for aktiviteten (roten), eldst først, med aktiviteten før og etter hver (#957,
 * docs/personal-aktiviteter.md §15). For eieren og den lokale administratoren; eieren av en del får bare sine deler,
 * og den som eide en aktivitet da den ble slettet, leser den fortsatt.
 */
export const hentLogg = (fagmiljo: string, rot: string): Promise<Aktivitetsloggrad[]> =>
  kall<unknown>('personal_aktivitetslogg', { fagmiljo, rot }).then(liste<Aktivitetsloggrad>)

/** Endringene av aktivitetene i et tidsrom: føringene, eldst først, og revisjonen hver aktivitet i dem har nå. */
export interface Aktivitetsendringer {
  rader: Aktivitetsendring[]
  revisjoner: Record<string, number>
}

/**
 * Føringene i loggen for alle aktivitetene i fagmiljøet fra og med `klFra` til, men ikke med, `klTil` (høyst 92
 * døgn), til den samlede endringshistorikken (#957, docs/personal-aktiviteter.md §15): alle for den lokale
 * administratoren, ellers bare endringene av delene den innloggede eier. Databasen gir dem sidevis, de nyeste
 * først; her hentes sidene til tidsrommet er lest.
 */
export async function hentAktivitetsendringer(fagmiljo: string, klFra: string, klTil: string): Promise<Aktivitetsendringer> {
  const ut: Aktivitetsendringer = { rader: [], revisjoner: {} }
  for (let til: string | null = klTil; til; ) {
    const svar: { rader?: unknown; revisjoner?: unknown; neste?: unknown } | null = await kall('personal_aktivitetsendringer', { fagmiljo, sok: { kl_fra: klFra, kl_til: til } })
    ut.rader.unshift(...liste<Aktivitetsendring>(svar?.rader))
    if (svar?.revisjoner && typeof svar.revisjoner === 'object') Object.assign(ut.revisjoner, svar.revisjoner)
    // `neste` gis videre som den er: tidspunktet har flere sifre enn en `Date` tar vare på. Den er alltid tidligere
    // enn `til`; et svar som ikke flytter grensen, avslutter.
    const neste: string | null = typeof svar?.neste === 'string' ? svar.neste : null
    til = neste && neste !== til ? neste : null
  }
  return ut
}

/** En aktivitet som er slettet i sin helhet, slik den sto: roten og revisjonen, føringen som slettet den, og radene. */
export interface SlettetAktivitet {
  rot: string
  revisjon: number
  logg: number
  tid: string
  aktor: { id: string; navn?: string } | null
  serier: Aktivitetsbilde
}

/** De slettede aktivitetene loggen fortsatt har, nyeste først: egne, eller alle for den lokale administratoren. */
export const hentSlettede = (fagmiljo: string): Promise<SlettetAktivitet[]> =>
  kall<unknown>('personal_slettede_aktiviteter', { fagmiljo }).then(liste<SlettetAktivitet>)

/**
 * Svaret på en kommando: radene i roten den innloggede kan administrere
 * etter den, og loggføringen, som angre og gjør om viser til.
 */
export interface Kommandosvar {
  serier: Aktivitetsserie[]
  logg: number
}

const kommando = (funksjon: string, argumenter: Record<string, unknown>): Promise<Kommandosvar> =>
  kall<Partial<Kommandosvar> | null>(funksjon, argumenter).then((s) => ({ serier: liste<Aktivitetsserie>(s?.serier), logg: Number(s?.logg) }))

export const opprettAktivitet = (fagmiljo: string, aktivitet: Aktivitetsinndata): Promise<Kommandosvar> => kommando('personal_opprett_aktivitet', { fagmiljo, aktivitet })

/** Hvilken serie og revisjon en kommando gjelder, og datoen (forekomsten) for et omfang. */
export interface Aktivitetsmaal {
  serie: string
  revisjon: number
}

export const endreAktivitet = (fagmiljo: string, m: Aktivitetsmaal, omfang: Endringsomfang, dato: IsoDate | null, aktivitet: Aktivitetsinndata): Promise<Kommandosvar> =>
  kommando('personal_endre_aktivitet', { fagmiljo, serie: m.serie, revisjon: m.revisjon, omfang, dato, aktivitet })

export const slettAktivitet = (fagmiljo: string, m: Aktivitetsmaal, omfang: Endringsomfang, dato: IsoDate | null): Promise<Kommandosvar> =>
  kommando('personal_slett_aktivitet', { fagmiljo, serie: m.serie, revisjon: m.revisjon, omfang, dato })

/** Fjerner unntaket for forekomsten, så den følger serien igjen. */
export const gjenopprettAktivitet = (fagmiljo: string, m: Aktivitetsmaal, dato: IsoDate): Promise<Kommandosvar> =>
  kommando('personal_gjenopprett_aktivitet', { fagmiljo, serie: m.serie, revisjon: m.revisjon, dato })

/** Versjonen en gjenoppretting viser til: føringen i loggen, og om det er aktiviteten rett før den. */
export interface Versjonsmaal {
  logg: number
  foer: boolean
}

/**
 * Setter aktiviteten tilbake til versjonen, som en ny kommando: databasen kontrollerer revisjonen (`PT409`),
 * myndigheten og innholdet på nytt, endrer aldri eierskapet, og fører gjenopprettingen i loggen (§15).
 */
export const gjenopprettAktivitetsversjon = (fagmiljo: string, v: Versjonsmaal, revisjon: number): Promise<Kommandosvar> =>
  kommando('personal_gjenopprett_aktivitetsversjon', { fagmiljo, logg: v.logg, foer: v.foer, revisjon })

/** Setter én forekomst (den opprinnelige datoen i serien) tilbake til det den var i versjonen. */
export const gjenopprettAktivitetsforekomst = (fagmiljo: string, v: Versjonsmaal, m: Aktivitetsmaal, dato: IsoDate): Promise<Kommandosvar> =>
  kommando('personal_gjenopprett_aktivitetsforekomst', { fagmiljo, logg: v.logg, foer: v.foer, serie: m.serie, dato, revisjon: m.revisjon })

export const overforAktivitet = (fagmiljo: string, m: Aktivitetsmaal, fra: IsoDate, nyEier: string): Promise<Kommandosvar> =>
  kommando('personal_overfor_aktivitet', { fagmiljo, serie: m.serie, revisjon: m.revisjon, fra, ny_eier: nyEier })

/**
 * Angrer kommandoen med loggføringen `logg` (eller gjør om en angring) som en
 * ny kommando. Databasen avviser den når serien er endret siden (`PT409`),
 * når endringen gjaldt en dato før i dag, eller uten myndighet over alt den
 * rører.
 */
export const angreAktivitet = (fagmiljo: string, logg: number): Promise<Kommandosvar> => kommando('personal_angre_aktivitet', { fagmiljo, logg })

/**
 * Slår forekomsten `forekomst` (`<rot>:<opprinnelig>`, med datoen `dato`) av for den innloggede (`bort`), eller på
 * igjen: bare den, eller alle forekomstene i aktiviteten (`alle`). Statusen aktiviteten gir, følger med (#828, §12).
 */
export const velgBortAktivitet = (fagmiljo: string, forekomst: string, dato: IsoDate, alle: boolean, bort: boolean): Promise<{ bortvalgt?: 'denne' | 'alle' }> =>
  kall('personal_velg_bort_aktivitet', { fagmiljo, forekomst, dato, alle, bort })
