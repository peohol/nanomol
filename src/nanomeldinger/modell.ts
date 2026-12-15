/**
 * Nanomeldingene: formen dataene har, og lesingen av det databasen svarer
 * (docs/nanomeldinger.md, «Funksjonene»). Alt her er rene funksjoner og typer;
 * kallene står i `kall.ts`, tilstanden og sanntiden i `lager.ts`, og
 * visningen i `src/components/nanomeldinger/`.
 *
 * Verdier som ikke har formen, blir tomme i stedet for å velte visningen, som
 * ellers i appen (`src/ideer/lesing.ts`).
 */
import type { Profilkort } from '@delt/profil'
import { lesProfilkort } from '../gruppechat/modell'
import { erObjekt, tall, tekst, tekstEllerNull } from '../ideer/lesing'

/** Reaksjonene som kan velges, i rekkefølgen de vises (`intern.nanoreaksjonsvalg()` står likt). */
export const NANOREAKSJONER = ['👍', '❤️', '😂', '😮', '😢', '🎉'] as const

/**
 * Grensene databasen håndhever (`apne_nanomeldinger().grenser` er fasit).
 * Appen bruker disse til svaret er lest.
 */
export const NANOGRENSER: Nanogrenser = {
  maks_tegn: 280,
  maks_per_minutt: 10,
  redigering_sekunder: 15 * 60,
  levetid_sekunder: 168 * 60 * 60,
  reaksjoner: NANOREAKSJONER,
}

export interface Nanogrenser {
  maks_tegn: number
  maks_per_minutt: number
  /** Hvor lenge forfatteren kan endre meldingen. */
  redigering_sekunder: number
  /** Hvor lenge en melding står før den slettes helt. */
  levetid_sekunder: number
  reaksjoner: readonly string[]
}

/** Formateringen: fet, kursiv, gjennomstreket og lenke. */
export type Formattype = 'f' | 'k' | 's' | 'l'

/** Et spenn i teksten, i Unicode-kodepunkter fra og med `fra` til (ikke med) `til`. */
export interface Formatspenn {
  t: Formattype
  fra: number
  til: number
  /** Bare på lenker (`l`): adressen, alltid http eller https. */
  url?: string
}

/** Meldingen det svares på, slik den er nå. */
export interface Nanosvar {
  id: string
  nr: number
  /** `null` når kontoen er slettet. */
  forfatter: Pick<Profilkort, 'id' | 'first_name' | 'last_name'> | null
  /** De første tegnene i meldingen. */
  tekst: string
  /** Når originalen ble publisert; sitatet forsvinner når den utløper. */
  skrevet_kl: string
}

export interface Nanoreaksjon {
  emoji: string
  antall: number
  /** Den innloggede har gitt den. */
  min: boolean
  /** Navnene på de andre som har gitt den, i rekkefølgen de kom. */
  hvem: string[]
}

/** Én melding, slik funksjonene gir den. */
export interface Nanomelding {
  id: string
  /** Løpenummeret i samtalen: rekkefølgen meldingene vises i. */
  nr: number
  /** Samtalens endringsteller da meldingen sist ble endret. */
  endring: number
  /** `null` når kontoen er slettet. */
  forfatter: Profilkort | null
  /** Fagmiljøet forfatteren vises med; bare i den nasjonale samtalen. */
  fagmiljo: string | null
  tekst: string
  format: Formatspenn[]
  skrevet_kl: string
  redigert_kl: string | null
  /** Den innloggede skrev meldingen. */
  egen: boolean
  /** ID-en nettleseren sendte meldingen med; bare på egne meldinger. */
  klient_id: string | null
  /** Til når forfatteren kan endre meldingen; `null` for andres. */
  kan_endre_til: string | null
  kan_slette: boolean
  /** Meldingen denne svarer på, mens den finnes. */
  svar_til: Nanosvar | null
  reaksjoner: Nanoreaksjon[]
}

/** De uleste i en samtale. */
export interface Nanouleste {
  /** Løpenumrene til de uleste meldingene, stigende (de 500 nyeste). */
  uleste: number[]
  uleste_antall: number
}

/** En side av en samtale (`apne_nanomeldinger`, `les_nanomeldinger`). */
export interface Nanoside extends Nanouleste {
  samtale: string
  /** Stigende etter `nr`. */
  meldinger: Nanomelding[]
  flere_eldre: boolean
  siste_endring: number
  kan_moderere: boolean
}

/** Fagmiljøet den lokale samtalen hører til. */
export interface Nanofagmiljo {
  id: string
  navn: string
  ikon: string
}

/** Svaret fra `apne_nanomeldinger`. */
export interface Nanoapning {
  /** Fagmiljøet den innloggede arbeider i; `null` uten et slikt. */
  fagmiljo: Nanofagmiljo | null
  /** `null` når den innloggede ikke selv er medlem av fagmiljøet. */
  lokal: Nanoside | null
  nasjonal: Nanoside
  grenser: Nanogrenser
  /** Serverens klokke da svaret ble laget. */
  tid: string
}

/** Det som er nytt i én samtale (`nanomeldinger_endringer`). */
export interface Nanosamtaleendring extends Nanouleste {
  samtale: string
  /** `false`: den innloggede leser ikke (lenger) samtalen; resten er tomt. */
  tilgang: boolean
  /** For mye er endret; samtalen hentes på nytt. */
  forny: boolean
  meldinger: Nanomelding[]
  siste_endring: number
  /** Løpenumrene som fortsatt finnes, når noe er slettet; `null` ellers. */
  levende: number[] | null
  kan_moderere: boolean
}

export interface Nanoendringer {
  samtaler: Nanosamtaleendring[]
  tid: string
}

/** Det klienten har av en samtale, til `nanomeldinger_endringer`. */
export interface Nanotilstand {
  samtale: string
  /** Endringstelleren klienten har sett til. */
  etter: number
  /** Den eldste meldingen klienten har hentet; `null` uten noen. */
  fra_nr: number | null
}

const FORMATTYPER: readonly Formattype[] = ['f', 'k', 's', 'l']

/** Lenker som kan åpnes: bare http og https. */
export function erNanolenke(url: unknown): url is string {
  return typeof url === 'string' && /^https?:\/\/[^\s<>"'`\\]+$/i.test(url)
}

function lesFormat(verdi: unknown): Formatspenn[] {
  if (!Array.isArray(verdi)) return []
  const spenn: Formatspenn[] = []
  for (const s of verdi) {
    if (!erObjekt(s)) continue
    const t = FORMATTYPER.find((x) => x === s.t)
    const fra = tall(s.fra)
    const til = tall(s.til)
    if (!t || !Number.isInteger(fra) || !Number.isInteger(til) || fra < 0 || til <= fra) continue
    if (t === 'l') {
      if (erNanolenke(s.url)) spenn.push({ t, fra, til, url: s.url })
    } else spenn.push({ t, fra, til })
  }
  return spenn
}

function lesSvar(verdi: unknown): Nanosvar | null {
  if (!erObjekt(verdi) || typeof verdi.id !== 'string') return null
  const f = verdi.forfatter
  return {
    id: verdi.id,
    nr: tall(verdi.nr),
    forfatter: erObjekt(f) && typeof f.id === 'string' ? { id: f.id, first_name: tekst(f.first_name), last_name: tekst(f.last_name) } : null,
    tekst: tekst(verdi.tekst),
    skrevet_kl: tekst(verdi.skrevet_kl),
  }
}

function lesReaksjoner(verdi: unknown): Nanoreaksjon[] {
  if (!Array.isArray(verdi)) return []
  return verdi
    .filter(erObjekt)
    .filter((r) => typeof r.emoji === 'string' && tall(r.antall) > 0)
    .map((r) => ({
      emoji: r.emoji as string,
      antall: tall(r.antall),
      min: r.min === true,
      hvem: Array.isArray(r.hvem) ? r.hvem.filter((n): n is string => typeof n === 'string' && n !== '') : [],
    }))
}

/** Én melding, eller `null` når den mangler ID, nummer eller tekst. */
export function lesNanomelding(verdi: unknown): Nanomelding | null {
  if (!erObjekt(verdi) || typeof verdi.id !== 'string' || typeof verdi.tekst !== 'string') return null
  const nr = tall(verdi.nr)
  if (nr < 1) return null
  const egen = verdi.egen === true
  return {
    id: verdi.id,
    nr,
    endring: tall(verdi.endring),
    forfatter: lesProfilkort(verdi.forfatter),
    fagmiljo: tekstEllerNull(verdi.fagmiljo),
    tekst: verdi.tekst,
    format: lesFormat(verdi.format),
    skrevet_kl: tekst(verdi.skrevet_kl),
    redigert_kl: tekstEllerNull(verdi.redigert_kl),
    egen,
    klient_id: egen ? tekstEllerNull(verdi.klient_id) : null,
    kan_endre_til: egen ? tekstEllerNull(verdi.kan_endre_til) : null,
    kan_slette: verdi.kan_slette === true,
    svar_til: lesSvar(verdi.svar_til),
    reaksjoner: lesReaksjoner(verdi.reaksjoner),
  }
}

function lesMeldinger(verdi: unknown): Nanomelding[] {
  return Array.isArray(verdi)
    ? verdi
        .map(lesNanomelding)
        .filter((m): m is Nanomelding => m !== null)
        .sort((a, b) => a.nr - b.nr)
    : []
}

const lesNumre = (verdi: unknown): number[] =>
  Array.isArray(verdi) ? verdi.map(tall).filter((n) => n >= 1).sort((a, b) => a - b) : []

/** De uleste i et svar, eller ingen uten formen. */
export function lesNanouleste(verdi: unknown): Nanouleste {
  if (!erObjekt(verdi)) return { uleste: [], uleste_antall: 0 }
  const uleste = lesNumre(verdi.uleste)
  return { uleste, uleste_antall: Math.max(tall(verdi.uleste_antall), uleste.length) }
}

/** En side av en samtale, eller `null` uten formen. */
export function lesNanoside(verdi: unknown): Nanoside | null {
  if (!erObjekt(verdi) || typeof verdi.samtale !== 'string') return null
  return {
    samtale: verdi.samtale,
    meldinger: lesMeldinger(verdi.meldinger),
    flere_eldre: verdi.flere_eldre === true,
    siste_endring: tall(verdi.siste_endring),
    kan_moderere: verdi.kan_moderere === true,
    ...lesNanouleste(verdi),
  }
}

function lesGrenser(verdi: unknown): Nanogrenser {
  if (!erObjekt(verdi)) return NANOGRENSER
  const reaksjoner = Array.isArray(verdi.reaksjoner) ? verdi.reaksjoner.filter((r): r is string => typeof r === 'string' && r !== '') : []
  return {
    maks_tegn: tall(verdi.maks_tegn) || NANOGRENSER.maks_tegn,
    maks_per_minutt: tall(verdi.maks_per_minutt) || NANOGRENSER.maks_per_minutt,
    redigering_sekunder: tall(verdi.redigering_sekunder) || NANOGRENSER.redigering_sekunder,
    levetid_sekunder: tall(verdi.levetid_sekunder) || NANOGRENSER.levetid_sekunder,
    reaksjoner: reaksjoner.length ? reaksjoner : NANOGRENSER.reaksjoner,
  }
}

function lesFagmiljo(verdi: unknown): Nanofagmiljo | null {
  if (!erObjekt(verdi) || typeof verdi.id !== 'string') return null
  return { id: verdi.id, navn: tekst(verdi.navn), ikon: tekst(verdi.ikon) }
}

/** Svaret fra `apne_nanomeldinger`, eller `null` uten formen. */
export function lesNanoapning(verdi: unknown): Nanoapning | null {
  if (!erObjekt(verdi)) return null
  const nasjonal = lesNanoside(verdi.nasjonal)
  if (!nasjonal) return null
  return {
    fagmiljo: lesFagmiljo(verdi.fagmiljo),
    lokal: lesNanoside(verdi.lokal),
    nasjonal,
    grenser: lesGrenser(verdi.grenser),
    tid: tekst(verdi.tid),
  }
}

/** Svaret fra `nanomeldinger_endringer`, eller `null` uten formen. */
export function lesNanoendringer(verdi: unknown): Nanoendringer | null {
  if (!erObjekt(verdi) || !Array.isArray(verdi.samtaler)) return null
  return {
    samtaler: verdi.samtaler
      .filter(erObjekt)
      .filter((s) => typeof s.samtale === 'string')
      .map((s) => ({
        samtale: s.samtale as string,
        tilgang: s.tilgang === true,
        forny: s.forny === true,
        meldinger: lesMeldinger(s.meldinger),
        siste_endring: tall(s.siste_endring),
        levende: Array.isArray(s.levende) ? lesNumre(s.levende) : null,
        kan_moderere: s.kan_moderere === true,
        ...lesNanouleste(s),
      })),
    tid: tekst(verdi.tid),
  }
}

/** Når meldingen utløper og slettes, i millisekunder. */
export function utloper(melding: Pick<Nanomelding, 'skrevet_kl'>, grenser: Pick<Nanogrenser, 'levetid_sekunder'> = NANOGRENSER): number {
  return Date.parse(melding.skrevet_kl) + grenser.levetid_sekunder * 1000
}

/** Om meldingen fortsatt lever ved tidspunktet `na` (serverens klokke, i millisekunder). */
export function lever(melding: Pick<Nanomelding, 'skrevet_kl'>, na: number, grenser?: Pick<Nanogrenser, 'levetid_sekunder'>): boolean {
  const slutt = utloper(melding, grenser)
  return Number.isNaN(slutt) || slutt > na
}
