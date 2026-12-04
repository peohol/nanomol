/**
 * Kallene for de felles aktivitetene (#701, docs/personal-aktiviteter.md §9.5,
 * docs/personal-database.md, «Felles aktiviteter»). Databasen kontrollerer
 * porten, eierskapet, revisjonen og reglene på hvert kall, og feilene kommer
 * tilbake med meldingen derfra, som for kalenderen (`tilKalenderfeil`).
 *
 * «Finnes ikke.» (`P0002`) betyr her at aktivitetene er slått av, eller at
 * aktiviteten er borte. Det gjelder bare aktivitetene: flatene skjuler dem
 * og henter rettighetene på nytt, men kalenderen står (`FinnesIkke` brukes
 * ikke, for den skjuler hele kalenderen).
 */
import type { Aktivitetsadministrasjon, Aktivitetsforekomst, Aktivitetsinndata, Aktivitetsserie, Endringsomfang } from '@delt/personal/aktiviteter'
import type { IsoDate } from '@delt/personal/types'
import { klient } from '../../auth/klient'
import { uventetFeil, type Databasefeil } from '../../auth/databasefeil'
import { Kalenderfeil } from '../kalender/api'

/** Nøkkelen til funksjonen i katalogen over funksjoner (`public.funksjoner`). */
export const AKTIVITETSFUNKSJON = 'personal-aktiviteter'

/** Aktivitetene er slått av for den innloggede, eller aktiviteten finnes ikke lenger (`P0002`). */
export class AktivitetFinnesIkke extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AktivitetFinnesIkke'
  }
}

/** Meldingen fra databasen når den er skrevet for brukeren (stor forbokstav), ellers den generelle med koden. */
export function tilAktivitetsfeil(feil: Databasefeil): Error {
  const melding = feil.message?.trim() ?? ''
  const lesbar = /^\p{Lu}/u.test(melding) ? melding : uventetFeil(feil)
  if (feil.code === 'P0002') return new AktivitetFinnesIkke(lesbar === 'Finnes ikke.' ? 'Aktivitetene er ikke lenger tilgjengelige.' : lesbar)
  return new Kalenderfeil(lesbar, feil.code === 'PT409', undefined, feil.code)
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

export interface Loggrad {
  id: number
  tid: string
  handling: 'opprettet' | 'endret' | 'slettet' | 'gjenopprettet' | 'overfort'
  omfang: Endringsomfang | null
  dato: IsoDate | null
  aktor: { id: string; navn?: string } | null
}

export const hentLogg = (fagmiljo: string, rot: string): Promise<Loggrad[]> =>
  kall<unknown>('personal_aktivitetslogg', { fagmiljo, rot }).then(liste<Loggrad>)

/** Svaret på en kommando: segmentene i roten slik de står etter den. */
type Segmenter = Aktivitetsserie[]

export const opprettAktivitet = (fagmiljo: string, aktivitet: Aktivitetsinndata): Promise<Aktivitetsserie> =>
  kall('personal_opprett_aktivitet', { fagmiljo, aktivitet })

/** Hvilken serie og revisjon en kommando gjelder, og datoen (forekomsten) for et omfang. */
export interface Aktivitetsmaal {
  serie: string
  revisjon: number
}

export const endreAktivitet = (fagmiljo: string, m: Aktivitetsmaal, omfang: Endringsomfang, dato: IsoDate | null, aktivitet: Aktivitetsinndata): Promise<Segmenter> =>
  kall<unknown>('personal_endre_aktivitet', { fagmiljo, serie: m.serie, revisjon: m.revisjon, omfang, dato, aktivitet }).then(liste<Aktivitetsserie>)

export const slettAktivitet = (fagmiljo: string, m: Aktivitetsmaal, omfang: Endringsomfang, dato: IsoDate | null): Promise<Segmenter> =>
  kall<unknown>('personal_slett_aktivitet', { fagmiljo, serie: m.serie, revisjon: m.revisjon, omfang, dato }).then(liste<Aktivitetsserie>)

/** Fjerner unntaket for forekomsten, så den følger serien igjen (angring av «Bare denne»). */
export const gjenopprettAktivitet = (fagmiljo: string, m: Aktivitetsmaal, dato: IsoDate): Promise<Segmenter> =>
  kall<unknown>('personal_gjenopprett_aktivitet', { fagmiljo, serie: m.serie, revisjon: m.revisjon, dato }).then(liste<Aktivitetsserie>)

export const overforAktivitet = (fagmiljo: string, m: Aktivitetsmaal, fra: IsoDate, nyEier: string): Promise<Segmenter> =>
  kall<unknown>('personal_overfor_aktivitet', { fagmiljo, serie: m.serie, revisjon: m.revisjon, fra, ny_eier: nyEier }).then(liste<Aktivitetsserie>)
