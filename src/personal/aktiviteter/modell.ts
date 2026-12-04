/**
 * Det redigeringen av de felles aktivitetene bygger på (#701, B2/B3), uten
 * React: utkastet for en ny aktivitet eller en forekomst, hvilke valg i
 * «Bare denne / Denne og alle fremtidige / Hele serien» som gjelder, og hva
 * som sendes for hvert valg. Serveren kontrollerer alt på nytt
 * (docs/personal-aktiviteter.md §9.3).
 */
import {
  segmentdatoer,
  segmentetsFra,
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

/** Standardtiden for en ny aktivitet med klokkeslett: 09:00–10:00. */
export const STANDARDTID = { fra: 9 * 60, til: 10 * 60 } as const

/** Et tomt utkast for en ny aktivitet på datoen, i den første aktive kategorien. */
export function nyttUtkast(dato: IsoDate, kategorier: readonly Aktivitetskategori[]): Aktivitetsinndata {
  return {
    kategori: kategorier.find((k) => k.aktiv)?.nokkel ?? '',
    tittel: '',
    beskrivelse: null,
    start: dato,
    dager: 1,
    fra: STANDARDTID.fra,
    til: STANDARDTID.til,
    regel: null,
    malgruppe: { type: 'alle' },
  }
}

/**
 * Utkastet for forekomsten med den opprinnelige datoen i segmentet: seriens
 * felt, med det et `endret`-unntak overstyrer.
 */
export function utkastFraSerie(s: Aktivitetsserie, opprinnelig: IsoDate): Aktivitetsinndata {
  const u = s.unntak.find((x) => x.dato === opprinnelig && x.art === 'endret')
  return {
    kategori: (u?.kategori ?? s.kategori).nokkel,
    tittel: u?.tittel ?? s.tittel,
    beskrivelse: u ? u.beskrivelse : s.beskrivelse,
    start: u?.ny_dato ?? opprinnelig,
    dager: u?.dager ?? s.dager,
    fra: u ? u.fra : s.fra,
    til: u ? u.til : s.til,
    regel: s.regel,
    malgruppe: u?.malgruppe ?? s.malgruppe,
  }
}

/** Den første opprinnelige forekomsten i segmentet fra og med i dag, som `personal.forste_aktivitetsdato`. */
export function forsteFraIDag(s: Aktivitetsserie, iDag: IsoDate): IsoDate | null {
  const fra = segmentetsFra(s) > iDag ? segmentetsFra(s) : iDag
  if (!s.regel) return s.start >= iDag ? s.start : null
  for (let a = fra; a <= (s.slutt ?? '2099-12-31'); a = addDays(a, 400)) {
    const d = segmentdatoer(s, a, addDays(a, 399))[0]
    if (d) return d
  }
  return null
}

/**
 * Valgene for en endring av forekomsten: ingen før i dag, bare «Hele» for en
 * enkelt aktivitet, og uten «Bare denne» når gjentakelsen er endret (en
 * forekomst har ingen egen gjentakelse).
 */
export function omfangForEndring(s: Aktivitetsserie, opprinnelig: IsoDate, utkast: Aktivitetsinndata, iDag: IsoDate): Endringsomfang[] {
  const valg = tillatteOmfang(s.regel !== null, opprinnelig, opprinnelig, iDag)
  return sammeRegel(s.regel, utkast.regel) ? valg : valg.filter((o) => o !== 'bare_denne')
}

/** Valgene for en sletting av forekomsten. */
export const omfangForSletting = (s: Aktivitetsserie, opprinnelig: IsoDate, iDag: IsoDate): Endringsomfang[] =>
  tillatteOmfang(s.regel !== null, opprinnelig, opprinnelig, iDag)

/**
 * Det som sendes for valget. «Bare denne» er forekomsten uten gjentakelse.
 * «Hele serien» begynner ved den første forekomsten fra i dag så lenge
 * datoen ikke er endret, så serien står der den sto; en ny dato gir et nytt
 * anker. «Denne og alle fremtidige» begynner på datoen i utkastet.
 */
export function tilLagring(
  s: Aktivitetsserie,
  vist: Aktivitetsinndata,
  utkast: Aktivitetsinndata,
  omfang: Endringsomfang,
  iDag: IsoDate,
): Aktivitetsinndata {
  if (omfang === 'bare_denne') return { ...utkast, regel: null }
  if (omfang === 'hele' && s.regel && utkast.start === vist.start) return { ...utkast, start: forsteFraIDag(s, iDag) ?? utkast.start }
  return utkast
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
