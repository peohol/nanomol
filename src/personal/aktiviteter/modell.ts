/**
 * Det redigeringen av de felles aktivitetene bygger på (#701, B2/B3), uten
 * React: utkastet for en ny aktivitet eller en forekomst, hvilke valg i
 * «Bare denne / Denne og alle fremtidige / Hele serien» som gjelder, og hva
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
 * Forekomsten med den opprinnelige datoen i segmentet slik lesevisningen
 * viser den, fra administrasjonens rad (en eier eller lokal administrator som
 * åpner en historisk forekomst, også utenfor egen målgruppe): bare feltene
 * raden alt har.
 */
export function visningFraSerie(s: Aktivitetsserie, opprinnelig: IsoDate): Aktivitetsvisning {
  const u = utkastFraSerie(s, opprinnelig)
  return {
    tittel: u.tittel,
    beskrivelse: u.beskrivelse,
    kategori: endring(s, opprinnelig)?.kategori ?? s.kategori,
    dato: u.start,
    sluttdato: sluttdato(u),
    fra: u.fra,
    til: u.til,
    gjentas: s.regel !== null,
    endret: endring(s, opprinnelig) !== undefined,
    omfang: s.omfang,
  }
}

/**
 * Valgene for en endring av forekomsten: ingen når den faktiske datoen er før
 * i dag, bare «Hele» for en enkelt aktivitet, og uten «Bare denne» når
 * gjentakelsen er endret (en forekomst har ingen egen gjentakelse).
 */
export function omfangForEndring(s: Aktivitetsserie, opprinnelig: IsoDate, utkast: Aktivitetsinndata, iDag: IsoDate): Endringsomfang[] {
  const valg = omfangForSletting(s, opprinnelig, iDag)
  return sammeRegel(s.regel, utkast.regel) ? valg : valg.filter((o) => o !== 'bare_denne')
}

/** Valgene for en sletting av forekomsten, etter datoen den faktisk har. */
export const omfangForSletting = (s: Aktivitetsserie, opprinnelig: IsoDate, iDag: IsoDate): Endringsomfang[] =>
  tillatteOmfang(s.regel !== null, effektivDato(s, opprinnelig), iDag)

/** Kan forekomsten følge serien igjen (unntaket fjernes)? Bare fra i dag, som `personal_gjenopprett_aktivitet`. */
export const kanFolgeSerien = (s: Aktivitetsserie, opprinnelig: IsoDate, iDag: IsoDate): boolean =>
  s.regel !== null && opprinnelig >= iDag && effektivDato(s, opprinnelig) >= iDag && s.unntak.some((u) => u.dato === opprinnelig && u.art !== 'utlost')

/**
 * Det som sendes for valget: skjemaet som det står, og for «Bare denne» uten
 * gjentakelse. Databasen sammenligner med forekomsten slik den ble vist
 * (`personal.forekomst`): er gjentakelsen og datoen de samme, får
 * forekomstene i omfanget bare feltene som er endret, og hver del beholder
 * takten sin; en ny gjentakelse eller dato gir et nytt anker.
 */
export const tilLagring = (utkast: Aktivitetsinndata, omfang: Endringsomfang): Aktivitetsinndata =>
  omfang === 'bare_denne' ? { ...utkast, regel: null } : utkast

/**
 * Hvor langt «Denne og alle fremtidige» og «Hele serien» faktisk gjelder for
 * den innloggede (§2.1): til dagen før et senere segment med en eier hen ikke
 * kan administrere, eller ingenting når hele resten av serien er med.
 */
export const omfangsgrense = (s: Aktivitetsserie): IsoDate | null => (s.grense ? addDays(s.grense, -1) : null)

/**
 * Forekomstene raden har med en dato i tidsrommet, etter datoen de faktisk
 * har: en slettet er borte, en flyttet står på den nye datoen (også inn i
 * tidsrommet fra en dato utenfor), og en rad som står for seg selv, på sin.
 * Stigende etter datoen.
 */
export function forekomsterI(s: Aktivitetsserie, fra: IsoDate, til: IsoDate): { opprinnelig: IsoDate; dato: IsoDate }[] {
  if (!s.regel) return s.start >= fra && s.start <= til ? [{ opprinnelig: s.opprinnelig ?? s.start, dato: s.start }] : []
  const kandidater = new Set([...segmentdatoer(s, fra, til), ...s.unntak.filter((u) => u.art === 'endret' && u.ny_dato! >= fra && u.ny_dato! <= til).map((u) => u.dato)])
  return [...kandidater]
    .flatMap((o) => {
      const u = s.unntak.find((x) => x.dato === o)
      if (u && u.art !== 'endret') return []
      const dato = u?.ny_dato ?? o
      return dato >= fra && dato <= til ? [{ opprinnelig: o, dato }] : []
    })
    .sort((a, b) => (a.dato < b.dato ? -1 : a.dato > b.dato ? 1 : 0))
}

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
