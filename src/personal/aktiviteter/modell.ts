/**
 * Det redigeringen av de felles aktivitetene bygger på (#701, B2/B3), uten
 * React: utkastet for en ny aktivitet eller en forekomst, hvilke valg i
 * «Bare denne dagen / Denne og alle fremtidige / Hele gjentakelsen» som gjelder, og hva
 * som sendes for hvert valg. Serveren kontrollerer alt på nytt
 * (docs/personal-aktiviteter.md §9.3).
 */
import {
  segmentdatoer,
  type Aktivitetsforekomst,
  tillatteOmfang,
  type Aktivitetsinndata,
  type Aktivitetskategori,
  type Aktivitetsserie,
  type Endringsomfang,
  type Fridagsregel,
  type Malgruppe,
} from '@delt/personal/aktiviteter'
import { addDays, formatDateNo } from '@delt/personal/dates'
import type { IsoDate, StaffCategory } from '@delt/personal/types'
import { sammeRegel } from '../gjentakelse/utkast'

/** Klokkeslettet når «Hele dagen» tas bort på en ny aktivitet: 09:00–10:00. */
export const STANDARDTID = { fra: 9 * 60, til: 10 * 60 } as const

/** Et tomt utkast for en ny aktivitet på datoen, hele dagen, i den første aktive kategorien (§10.3). */
export function nyttUtkast(dato: IsoDate, kategorier: readonly Aktivitetskategori[]): Aktivitetsinndata {
  return {
    kategori: kategorier.find((k) => k.aktiv)?.nokkel ?? '',
    tittel: '',
    beskrivelse: null,
    start: dato,
    dager: 1,
    fra: null,
    til: null,
    regel: null,
    malgruppe: { type: 'alle' },
  }
}

/** Unntaket `endret` for forekomsten med den opprinnelige datoen, om den er endret for seg. */
export const endring = (s: Aktivitetsserie, opprinnelig: IsoDate) => s.unntak.find((x) => x.dato === opprinnelig && x.art === 'endret')

/**
 * Datoen forekomsten faktisk har: den nye datoen når den er endret for seg,
 * datoen raden har når den står for seg selv (`opprinnelig` på raden), og
 * ellers den opprinnelige.
 */
export const effektivDato = (s: Aktivitetsserie, opprinnelig: IsoDate): IsoDate => endring(s, opprinnelig)?.ny_dato ?? (s.regel ? opprinnelig : s.start)

/**
 * Utkastet for forekomsten med den opprinnelige datoen i segmentet: seriens
 * felt, med det et `endret`-unntak overstyrer.
 */
export function utkastFraSerie(s: Aktivitetsserie, opprinnelig: IsoDate): Aktivitetsinndata {
  const u = endring(s, opprinnelig)
  return {
    kategori: (u?.kategori ?? s.kategori).nokkel,
    tittel: u?.tittel ?? s.tittel,
    beskrivelse: u ? u.beskrivelse : s.beskrivelse,
    start: effektivDato(s, opprinnelig),
    dager: u?.dager ?? s.dager,
    fra: u ? u.fra : s.fra,
    til: u ? u.til : s.til,
    regel: s.regel,
    malgruppe: u?.malgruppe ?? s.malgruppe,
  }
}

/** Det lesevisningen viser av en forekomst (`Aktivitetsdetalj`). */
export type Aktivitetsvisning = Pick<Aktivitetsforekomst, 'tittel' | 'beskrivelse' | 'kategori' | 'dato' | 'sluttdato' | 'fra' | 'til' | 'gjentas' | 'endret' | 'omfang'>

/**
 * Valgene for en endring av forekomsten (`tillatteOmfang`), uten «Bare denne dagen»
 * når gjentakelsen er endret (en forekomst har ingen egen gjentakelse).
 */
export function omfangForEndring(s: Aktivitetsserie, opprinnelig: IsoDate, utkast: Aktivitetsinndata, iDag: IsoDate): Endringsomfang[] {
  const valg = omfangForSletting(s, opprinnelig, iDag)
  return sammeRegel(s.regel, utkast.regel) ? valg : valg.filter((o) => o !== 'bare_denne')
}

/** Valgene for en sletting av forekomsten, etter datoen den faktisk har. */
export const omfangForSletting = (s: Aktivitetsserie, opprinnelig: IsoDate, iDag: IsoDate): Endringsomfang[] =>
  tillatteOmfang(s.regel !== null, effektivDato(s, opprinnelig), iDag)

/** Kan forekomsten følge serien igjen (unntaket fjernes)? Som `personal_gjenopprett_aktivitet`, også på en tidligere dato (§13). */
export const kanFolgeSerien = (s: Aktivitetsserie, opprinnelig: IsoDate): boolean =>
  s.regel !== null && s.unntak.some((u) => u.dato === opprinnelig && u.art !== 'utlost')

/**
 * Det som sendes for valget: skjemaet som det står, og for «Bare denne dagen» uten
 * gjentakelse. Databasen sammenligner med forekomsten slik den ble vist
 * (`personal.forekomst`): er gjentakelsen og datoen de samme, får
 * forekomstene i omfanget bare feltene som er endret, og hver del beholder
 * takten sin; en ny gjentakelse eller dato gir et nytt anker.
 */
export const tilLagring = (utkast: Aktivitetsinndata, omfang: Endringsomfang): Aktivitetsinndata =>
  omfang === 'bare_denne' ? { ...utkast, regel: null } : utkast

/**
 * Hvor langt «Denne og alle fremtidige» og «Hele gjentakelsen» faktisk gjelder for
 * den innloggede (§2.1): til dagen før et senere segment med en eier hen ikke
 * kan administrere, eller ingenting når hele resten av serien er med.
 */
export const omfangsgrense = (s: Aktivitetsserie): IsoDate | null => (s.grense ? addDays(s.grense, -1) : null)

/**
 * Forekomstene raden har med en dato i tidsrommet, etter datoen de faktisk
 * har: en slettet er borte, en flyttet står på den nye datoen (også inn i
 * tidsrommet fra en dato utenfor), og en rad som står for seg selv, på sin.
 * En fridag gjentakelsen hopper over (`hopper`, #1159), er ikke med, som i
 * kalenderen (`personal.aktivitetsforekomster`). Stigende etter datoen.
 */
export function forekomsterI(s: Aktivitetsserie, fra: IsoDate, til: IsoDate, hopper?: Fridagsregel): { opprinnelig: IsoDate; dato: IsoDate }[] {
  if (!s.regel) return s.start >= fra && s.start <= til ? [{ opprinnelig: s.opprinnelig ?? s.start, dato: s.start }] : []
  const regel = s.regel
  const kandidater = new Set([
    ...segmentdatoer(s, fra, til).filter((d) => !hopper?.(regel, d) || s.unntak.some((u) => u.dato === d)),
    ...s.unntak.filter((u) => u.art === 'endret' && u.ny_dato! >= fra && u.ny_dato! <= til).map((u) => u.dato),
  ])
  return [...kandidater]
    .flatMap((o) => {
      const u = s.unntak.find((x) => x.dato === o)
      if (u && u.art !== 'endret') return []
      const dato = u?.ny_dato ?? o
      return dato >= fra && dato <= til ? [{ opprinnelig: o, dato }] : []
    })
    .sort((a, b) => (a.dato < b.dato ? -1 : a.dato > b.dato ? 1 : 0))
}

/**
 * Raden i roten som har forekomsten med den opprinnelige datoen på datoen den
 * faktisk har: den som står for seg selv, eller segmentet som regner den ut
 * (ikke et segment der den er slettet eller identiteten er brukt, `utlost`).
 * Identiteten er entydig i roten (databasens invariant), så det er høyst én.
 */
export const raden = (serier: readonly Aktivitetsserie[], rot: string, opprinnelig: IsoDate, dato: IsoDate): Aktivitetsserie | undefined =>
  serier.find((s) => s.rot === rot && forekomsterI(s, dato, dato).some((f) => f.opprinnelig === opprinnelig))

/** Sluttdatoen for et utkast over flere dager. */
export const sluttdato = (a: Pick<Aktivitetsinndata, 'start' | 'dager'>): IsoDate => addDays(a.start, a.dager - 1)

/** Antall dager fra `start` til og med `slutt` (minst én). */
export function dagerMellom(start: IsoDate, slutt: IsoDate): number {
  const ms = Date.parse(`${slutt}T12:00:00Z`) - Date.parse(`${start}T12:00:00Z`)
  return Math.max(1, Math.round(ms / 86_400_000) + 1)
}

/** «Alle», «LIS, Overlege» eller «3 personer». */
export function malgruppetekst(m: Malgruppe, stillinger: readonly StaffCategory[]): string {
  if (m.type === 'alle') return 'Alle i fagmiljøet'
  if (m.type === 'personer') return m.personer.length === 1 ? '1 person' : `${m.personer.length} personer`
  const navn = m.stillinger.map((id) => stillinger.find((s) => s.id === id)?.name ?? 'Ukjent stilling')
  return navn.join(', ')
}

/** Minutter fra midnatt fra «HH:MM», eller `null`. */
export function minutter(tekst: string): number | null {
  const t = /^(\d{1,2}):(\d{2})$/.exec(tekst)
  if (!t) return null
  const m = Number(t[1]) * 60 + Number(t[2])
  return m >= 0 && m < 24 * 60 ? m : null
}

/** «HH:MM» fra minutter fra midnatt. */
export const klokkeslett = (min: number): string => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`

/** «Gjelder fra 12.12.2026» når et segment begynner etter en deling. */
export const segmenttekst = (s: Aktivitetsserie): string | null => {
  const deler = [s.gyldig_fra ? `fra ${formatDateNo(s.gyldig_fra)}` : null, s.slutt ? `til og med ${formatDateNo(s.slutt)}` : null].filter(Boolean)
  return deler.length ? `Gjelder ${deler.join(' ')}` : null
}
