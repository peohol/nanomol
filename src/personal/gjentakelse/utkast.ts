/**
 * Skjemaet for en gjentakelse (docs/personal-aktiviteter.md §2.1 og §9.2):
 * utkastet slik feltene står, med tall som tekst så et felt kan være tomt
 * mens brukeren skriver, og regelen det gir. Valideringen er domenets
 * (`gjentakelsesfeil`), den samme som serveren bruker.
 */
import {
  bareSiste,
  beskrivGjentakelse,
  forsteForekomster,
  gjentakelsesfeil,
  standardGjentakelse,
  tilpassStart,
  type Gjentakelse,
  type Gjentakelsesfrekvens,
} from '@delt/personal/gjentakelse'
import { formatDateNo, weekdayIndex } from '@delt/personal/dates'
import type { IsoDate } from '@delt/personal/types'

export interface Gjentautkast {
  frekvens: Gjentakelsesfrekvens
  intervall: string
  /** 1 = mandag … 7 = søndag. */
  ukedager: number[]
  manedsvalg: 'dato' | 'ukedag'
  siste: boolean
  slutt: 'aldri' | 'dato' | 'antall'
  sluttdato: string
  antall: string
}

/** Utkastet for en regel, eller standardregelen for starten. */
export function utkastFra(start: IsoDate, regel?: Gjentakelse | null): Gjentautkast {
  const r = regel ?? standardGjentakelse(start)
  return {
    frekvens: r.frekvens,
    intervall: String(r.intervall),
    ukedager: r.ukedager ?? [weekdayIndex(start) + 1],
    manedsvalg: r.manedsvalg ?? (bareSiste(start) ? 'ukedag' : 'dato'),
    siste: r.siste === true || (r.manedsvalg !== 'dato' && bareSiste(start)),
    slutt: r.slutt.type,
    sluttdato: r.slutt.type === 'dato' ? r.slutt.dato : '',
    antall: r.slutt.type === 'antall' ? String(r.slutt.antall) : '10',
  }
}

const tall = (tekst: string): number => (/^\s*\d+\s*$/.test(tekst) ? Number(tekst) : Number.NaN)

/** Regelen utkastet gir, med bare feltene som hører til frekvensen. */
export function regelFra(start: IsoDate, u: Gjentautkast): Gjentakelse {
  const slutt: Gjentakelse['slutt'] =
    u.slutt === 'dato' ? { type: 'dato', dato: u.sluttdato } : u.slutt === 'antall' ? { type: 'antall', antall: tall(u.antall) } : { type: 'aldri' }
  const regel: Gjentakelse = { frekvens: u.frekvens, intervall: tall(u.intervall), slutt }
  if (u.frekvens === 'uke') regel.ukedager = [...new Set(u.ukedager)].sort((a, b) => a - b)
  if (u.frekvens === 'maned') {
    regel.manedsvalg = u.manedsvalg
    if (u.manedsvalg === 'ukedag' && u.siste) regel.siste = true
  }
  return u.frekvens === 'maned' ? tilpassStart(start, regel) : regel
}

export interface Gjentavurdering {
  regel: Gjentakelse
  /** Hvorfor regelen ikke kan lagres, eller null. */
  feil: string | null
  /** Den korte oppsummeringen, når regelen er gyldig. */
  oppsummering: string | null
  /** De første datoene, når regelen er gyldig. */
  forste: IsoDate[]
  /** Sann når startdatoen ikke selv er en forekomst. */
  startenErIkkeMed: boolean
}

/** Regelen, feilen, oppsummeringen og de første datoene for utkastet. */
export function vurder(start: IsoDate, u: Gjentautkast, antallForste = 5, kreverStart = false): Gjentavurdering {
  const regel = regelFra(start, u)
  const feil = gjentakelsesfeil(start, regel)
  if (feil) return { regel, feil, oppsummering: null, forste: [], startenErIkkeMed: false }
  const forste = forsteForekomster(start, regel, antallForste)
  const startenErIkkeMed = forste[0] !== start
  return { regel, feil: kreverStart && startenErIkkeMed ? startenMaVaereMed(start) : null, oppsummering: beskrivGjentakelse(start, regel), forste, startenErIkkeMed }
}

/**
 * En gjentakende status begynner på datoen den står på (#752): den blir seriens første forekomst, så en regel
 * som hopper over den (hver ukedag fra en lørdag), kan ikke velges der. Felles aktiviteter kan begynne senere.
 */
export const startenMaVaereMed = (start: IsoDate): string => `Regelen må ta med ${formatDateNo(start)}, datoen den gjentas fra.`

/** Om regelen har `start` som første dato. */
export const tarMedStart = (start: IsoDate, regel: Gjentakelse): boolean => forsteForekomster(start, regel, 1)[0] === start

/** Om to regler er like (samme felt og verdier). */
export function sammeRegel(a: Gjentakelse | null, b: Gjentakelse | null): boolean {
  return JSON.stringify(a && normaliser(a)) === JSON.stringify(b && normaliser(b))
}

function normaliser(r: Gjentakelse): Gjentakelse {
  const ut: Gjentakelse = { frekvens: r.frekvens, intervall: r.intervall, slutt: r.slutt }
  if (r.ukedager) ut.ukedager = r.ukedager
  if (r.manedsvalg) ut.manedsvalg = r.manedsvalg
  if (r.siste) ut.siste = true
  return ut
}

export interface Forhandsvalg {
  id: string
  tekst: string
  regel: Gjentakelse | null
}

/**
 * Hurtigvalgene i «Gjenta» for en startdato, som i vanlige kalendere: ikke
 * gjentatt, hver dag, hver uke på dagen, hver måned på ukedagen, hvert år og
 * hver ukedag. Uten slutt; «Tilpasset …» gir resten.
 */
export function forhandsvalg(start: IsoDate, kreverStart = false): Forhandsvalg[] {
  const aldri = { type: 'aldri' } as const
  const valg: Gjentakelse[] = [
    { frekvens: 'dag', intervall: 1, slutt: aldri },
    standardGjentakelse(start),
    tilpassStart(start, { frekvens: 'maned', intervall: 1, manedsvalg: 'ukedag', slutt: aldri }),
    { frekvens: 'ar', intervall: 1, slutt: aldri },
    { frekvens: 'uke', intervall: 1, ukedager: [1, 2, 3, 4, 5], slutt: aldri },
  ]
  return [
    { id: 'ingen', tekst: 'Gjentas ikke', regel: null },
    ...valg.flatMap((regel, i) => (kreverStart && !tarMedStart(start, regel) ? [] : [{ id: `valg-${i}`, tekst: beskrivGjentakelse(start, regel), regel }])),
  ]
}
