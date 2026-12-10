/**
 * Musegestene for perioder i årsvisningen (#860 del C, #863, felles kontrakt
 * §4), som rene funksjoner, så de kan prøves uten nettleser: hvilken gest et
 * trykk begynner, hvilken dato pekeren står over, og hvilken
 * periodeoperasjon (`Periodeoperasjon`, del B) gesten gir.
 *
 * - **Flytt** (C1): grip perioden hvor som helst; slippdatoen er den nye
 *   starten, regnet fra der perioden ble grepet, i viste dager. Varigheten
 *   følger rutenettet: med fridagene skjult beholdes antallet viste dager
 *   (`dagspenn`).
 * - **Kantene** (C2): venstre håndtak endrer starten, høyre slutten, med én
 *   dag som minst.
 * - **Markering** (C3): fra en tom celle og fremover eller bakover.
 *
 * Reglene for hva som faktisk kan lagres, er planens (B); her er bare
 * geometrien og datoene.
 */
import { addDays } from '@delt/personal/dates'
import type { Periodeoperasjon, Periodereferanse } from '@delt/personal/periodeplan'
import type { IsoDate } from '@delt/personal/types'

export type Gestart = 'flytt' | 'start' | 'slutt' | 'markering'

/** Kalenderdager vi leter gjennom etter neste viste dag; mer enn et år med skjulte dager finnes ikke. */
const MAKS_LETING = 800

/**
 * Datoen `n` viste dager fra `dag` (bakover når `n` er negativ). En dag som
 * selv ikke vises, telles ikke; `n = 0` gir `dag`.
 */
export function forskyv(dag: IsoDate, n: number, vises: (d: IsoDate) => boolean): IsoDate {
  const steg = n < 0 ? -1 : 1
  let igjen = Math.abs(n)
  let d = dag
  for (let i = 0; igjen > 0 && i < MAKS_LETING * Math.max(1, Math.abs(n)); i++) {
    d = addDays(d, steg)
    if (vises(d)) igjen--
  }
  return d
}

/** Antallet viste dager fra og med `fra` til og med `til` (0 når ingen av dem vises). */
export function visteDager(fra: IsoDate, til: IsoDate, vises: (d: IsoDate) => boolean): number {
  let n = 0
  for (let d = fra; d <= til; d = addDays(d, 1)) if (vises(d)) n++
  return n
}

/**
 * Kolonnen `x` står i, gitt kolonnenes venstre kanter i stigende rekkefølge
 * og den siste kolonnens høyre kant til slutt (`kanter.length` = kolonner + 1).
 * Utenfor rutenettet: den nærmeste kolonnen.
 */
export function kolonneVed(x: number, kanter: readonly number[]): number {
  const n = kanter.length - 1
  if (n <= 0) return 0
  let lo = 0
  let hi = n - 1
  while (lo < hi) {
    const m = (lo + hi + 1) >> 1
    if (kanter[m]! <= x) lo = m
    else hi = m - 1
  }
  return lo
}

/** Perioden en gest begynner fra: forløpet cellen er en del av (del A). */
export interface Gestperiode {
  medarbeider: string
  status: string
  fra: IsoDate
  /** Uten: på ubestemt tid. */
  til?: IsoDate
  serie?: string
  blokk?: IsoDate
}

export const referanse = (p: Gestperiode): Periodereferanse => ({
  medarbeider: p.medarbeider,
  status: p.status,
  fra: p.fra,
  ...(p.til ? { til: p.til } : {}),
  ...(p.serie ? { serie: p.serie } : {}),
  ...(p.blokk ? { blokk: p.blokk } : {}),
})

/**
 * Flyttingen (C1): `grep` er dagen perioden ble grepet, `mal` dagen pekeren
 * står over. Den nye starten er så mange viste dager før `mal` som `grep` lå
 * etter starten. `dagspenn` sendes når perioden før eller etter flyttingen
 * spenner over dager som ikke vises (fridagene skjult), så antallet viste dager
 * i rutenettet beholdes også når en periode uten helg flyttes over en helg.
 */
export function flytting(p: Gestperiode & { til: IsoDate }, grep: IsoDate, mal: IsoDate, vises: (d: IsoDate) => boolean): Extract<Periodeoperasjon, { art: 'flytt' }> {
  const foran = Math.max(0, visteDager(p.fra, grep, vises) - 1)
  const nyFra = forskyv(mal, -foran, vises)
  const viste = visteDager(p.fra, p.til, vises)
  const alle = visteDager(p.fra, p.til, () => true)
  const skjulte = viste < alle || visteDager(nyFra, forskyv(nyFra, alle - 1, () => true), vises) < alle
  return { art: 'flytt', periode: referanse(p), nyFra, ...(viste > 0 && skjulte ? { dagspenn: viste } : {}) }
}

/**
 * Kantene (C2): det venstre håndtaket flytter starten, det høyre slutten, og
 * perioden er alltid minst én dag. En periode på ubestemt tid har bare
 * starten som faktisk kant: den sendes uten `til` (kontraktens tillegg 3),
 * og en fiktiv slutt får den ikke (`null` for slutten).
 */
export function kanter(p: Gestperiode, kant: 'start' | 'slutt', mal: IsoDate): Extract<Periodeoperasjon, { art: 'kanter' }> | null {
  if (!p.til) return kant === 'start' ? { art: 'kanter', periode: referanse(p), fra: mal } : null
  if (kant === 'slutt') return { art: 'kanter', periode: referanse(p), fra: p.fra, til: mal < p.fra ? p.fra : mal }
  return { art: 'kanter', periode: referanse(p), fra: mal > p.til ? p.til : mal, til: p.til }
}

/** Markeringen (C3) fra `start` til `mal`, i begge retninger. Statusen velges etterpå (del D). */
export function markering(medarbeider: string, start: IsoDate, mal: IsoDate): Extract<Periodeoperasjon, { art: 'sett' }> {
  return { art: 'sett', medarbeider, status: '', fra: start < mal ? start : mal, til: start < mal ? mal : start }
}

/** Endrer operasjonen ingenting (sluppet der den startet)? */
export function uendret(op: Periodeoperasjon): boolean {
  if (op.art === 'flytt') return op.nyFra === op.periode.fra
  if (op.art === 'kanter') return op.fra === op.periode.fra && op.til === op.periode.til
  return false
}

// --- Håndtakene ------------------------------------------------------------------------------

/** Håndtakenes treffsone (px), større enn det synlige håndtaket. Justerbare designverdier. */
export const HANDTAK = {
  /** Treffsonen innenfor kanten av pillen. */
  inne: 7,
  /** Treffsonen utenfor kanten, bare på smale piller (én eller to dager ved utzooming). */
  ute: 4,
  /** Smalere piller enn dette (px) får treff også utenfor kanten. */
  smal: 30,
  /** Midten som alltid er igjen til å gripe hele perioden, i px. */
  midte: 8,
} as const

/**
 * Hvilket håndtak `x` treffer på en pille fra `venstre` til `hoyre` (px), eller
 * `null` (midten: flytt). Treffsonen er større enn håndtaket; på en smal pille
 * deles den, så midten fortsatt kan gripes, og den går litt utenfor kanten.
 * Uten en kant (perioden begynner før eller slutter etter det som vises, eller
 * på ubestemt tid) er det ikke noe håndtak der.
 */
export function handtakVed(x: number, pille: { venstre: number; hoyre: number }, har: { start: boolean; slutt: boolean }): 'start' | 'slutt' | null {
  const bredde = pille.hoyre - pille.venstre
  const inne = Math.max(2, Math.min(HANDTAK.inne, (bredde - HANDTAK.midte) / 2))
  const ute = bredde < HANDTAK.smal ? HANDTAK.ute : 0
  if (har.start && x >= pille.venstre - ute && x < pille.venstre + inne) return 'start'
  if (har.slutt && x > pille.hoyre - inne && x <= pille.hoyre + ute) return 'slutt'
  return null
}

// --- Visningen -------------------------------------------------------------------------------

/**
 * Sammenhengende løp av kolonner (indekser i stigende rekkefølge), for
 * konturene: én kontur per løp, ikke én per celle.
 */
export function lop(kolonner: readonly number[]): { fra: number; til: number }[] {
  const s = [...new Set(kolonner)].sort((a, b) => a - b)
  const ut: { fra: number; til: number }[] = []
  for (const k of s) {
    const siste = ut[ut.length - 1]
    if (siste && k === siste.til + 1) siste.til = k
    else ut.push({ fra: k, til: k })
  }
  return ut
}

/** Datoene fra og med `fra` til og med `til`. */
export function datoer(fra: IsoDate, til: IsoDate): IsoDate[] {
  const ut: IsoDate[] = []
  for (let d = fra; d <= til; d = addDays(d, 1)) ut.push(d)
  return ut
}

/** «5 dager», «1 dag». */
export const dagtall = (n: number): string => `${n} ${n === 1 ? 'dag' : 'dager'}`

/**
 * Det som står fra før på dagene en gest går over, med navn og datoer
 * («Ferie 18.–19. des., Kurs 22. des.»): hvert navn med sine sammenhengende
 * løp, i rekkefølgen de kommer. `spenn` skriver et løp (`datospenn`).
 */
export function navngitteDager(dager: readonly { dato: IsoDate; navn: string }[], spenn: (fra: IsoDate, til: IsoDate) => string): string {
  const perNavn = new Map<string, IsoDate[]>()
  for (const d of [...dager].sort((a, b) => a.dato.localeCompare(b.dato))) {
    const ds = perNavn.get(d.navn) ?? []
    if (ds[ds.length - 1] !== d.dato) ds.push(d.dato)
    perNavn.set(d.navn, ds)
  }
  const deler: string[] = []
  for (const [navn, ds] of perNavn) {
    const lop: string[] = []
    let fra = ds[0]!
    for (let i = 1; i <= ds.length; i++) {
      if (i < ds.length && ds[i] === addDays(ds[i - 1]!, 1)) continue
      lop.push(spenn(fra, ds[i - 1]!))
      fra = ds[i]!
    }
    deler.push(`${navn} ${lop.join(' og ')}`)
  }
  return deler.join(', ')
}
