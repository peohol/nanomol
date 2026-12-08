/**
 * Visningen av de felles aktivitetene, delt av fanen, kalenderens
 * aktivitetsrad og panelene på forsiden (#701), og periodene i fanen (#793).
 */
import { aktivitetstid, klokke, sammenlignForekomster, type Aktivitetsforekomst, type Aktivitetskategori } from '@delt/personal/aktiviteter'
import { addDays, isoWeek, startOfWeek } from '@delt/personal/dates'
import type { IsoDate } from '@delt/personal/types'
import { IKONNAVN, type Ikonnavn } from '../../components/ikon/register'
import type { Kikonnavn } from '../kalender/deler'
import { dato, periode, type Periode } from '../kalender/visning'

const APPIKONER = new Set<string>(IKONNAVN)

/** Kategoriens ikon i appens register (§3.1), eller `null` for et ukjent. */
export const appikon = (k: Pick<Aktivitetskategori, 'ikon'>): Ikonnavn | null => (APPIKONER.has(k.ikon) ? (k.ikon as Ikonnavn) : null)

/** Kategoriens ikon i kalenderen; et ukjent gir aktivitetsikonet. */
export const kategoriikon = (k: Pick<Aktivitetskategori, 'ikon'>): Kikonnavn => appikon(k) ?? 'aktiviteter'

// --- Periodene i fanen (#793) --------------------------------------------------------------

/** Hvor lang periode fanen viser av gangen. Aktivitetene vises likt i alle tre. */
export type Aktivitetsvisning = 'uke' | 'fireuker' | 'ar'

/** Valgene med hurtigtasten, som visningene i kalenderen. */
export const AKTIVITETSVISNINGER: readonly { verdi: Aktivitetsvisning; tekst: string; tast: string }[] = [
  { verdi: 'uke', tekst: 'Uke', tast: 'U' },
  { verdi: 'fireuker', tekst: '4 uker', tast: '4' },
  { verdi: 'ar', tekst: 'År', tast: 'Å' },
]

export const erAktivitetsvisning = (v: unknown): v is Aktivitetsvisning => AKTIVITETSVISNINGER.some((x) => x.verdi === v)

/** «7. des–3. jan 2027», med året også først når det er et annet. */
const spenn = (fra: IsoDate, til: IsoDate) =>
  `${dato.dagMnd(fra)}${fra.slice(0, 4) === til.slice(0, 4) ? '' : ` ${fra.slice(0, 4)}`}–${dato.dagMnd(til)} ${til.slice(0, 4)}`

/**
 * Perioden visningen viser rundt `anker`: uka (mandag til søndag), fire uker fra uka, eller året. Inneværende år
 * vises fra i dag («Resten av 2026»); de andre hele.
 */
export function aktivitetsperiode(visning: Aktivitetsvisning, anker: IsoDate, iDag: IsoDate): Periode {
  if (visning === 'uke') return periode('uke', anker, 1)
  if (visning === 'fireuker') {
    const fra = startOfWeek(anker)
    const til = addDays(fra, 27)
    return { fra, til, tittel: `Uke ${isoWeek(fra)}–${isoWeek(til)}`, under: spenn(fra, til) }
  }
  const ar = anker.slice(0, 4)
  const fra = ar === iDag.slice(0, 4) ? iDag : `${ar}-01-01`
  const til = `${ar}-12-31`
  return { fra, til, tittel: fra === iDag ? `Resten av ${ar}` : ar, under: spenn(fra, til) }
}

/** Ankeret for forrige (-1) eller neste (1) periode: en uke, fire uker, eller årets første dag. */
export function blaAktiviteter(visning: Aktivitetsvisning, anker: IsoDate, retning: 1 | -1): IsoDate {
  if (visning === 'uke') return addDays(anker, 7 * retning)
  if (visning === 'fireuker') return addDays(anker, 28 * retning)
  return `${Number(anker.slice(0, 4)) + retning}-01-01`
}

export interface Aktivitetsdag {
  dag: IsoDate
  forekomster: Aktivitetsforekomst[]
}

/**
 * Dagene fra `fra` til og med `til` som har aktiviteter, gruppert på uka (mandag), i fast rekkefølge. En aktivitet over
 * flere dager står hver av dagene, som i kalenderen.
 */
export function perUkeOgDag(forekomster: readonly Aktivitetsforekomst[], fra: IsoDate, til: IsoDate): [IsoDate, Aktivitetsdag[]][] {
  const dager = new Map<IsoDate, Aktivitetsforekomst[]>()
  for (const f of [...forekomster].sort(sammenlignForekomster)) {
    for (let d = f.dato < fra ? fra : f.dato; d <= f.sluttdato && d <= til; d = addDays(d, 1)) dager.set(d, [...(dager.get(d) ?? []), f])
  }
  const uker = new Map<IsoDate, Aktivitetsdag[]>()
  for (const dag of [...dager.keys()].sort()) {
    const uke = startOfWeek(dag)
    uker.set(uke, [...(uker.get(uke) ?? []), { dag, forekomster: dager.get(dag)! }])
  }
  return [...uker.entries()]
}

/**
 * Tiden til venstre for kortet den dagen: start og slutt under hverandre («09:00», «10:00»), eller én linje
 * («Hele dagen», og over flere dager «Fra 09:00», «Til 15:00»).
 */
export function tidslinjer(f: Pick<Aktivitetsforekomst, 'fra' | 'til' | 'dato' | 'sluttdato'>, dag: IsoDate): string[] {
  return f.fra !== null && f.til !== null && f.dato === f.sluttdato ? [klokke(f.fra), klokke(f.til)] : [aktivitetstid(f, dag)]
}

/** Forekomstene i kategorien (nøkkelen), eller alle uten den. */
export const iKategori = (forekomster: readonly Aktivitetsforekomst[], kategori?: string) =>
  kategori ? forekomster.filter((f) => f.kategori.nokkel === kategori) : [...forekomster]

/** Om en aktivitet gjentas eller står for seg selv; filteret i fanen viser og skjuler hver for seg. */
export type Aktivitetsslag = 'gjentakende' | 'enkeltstaende'

/** Valgene i filteret: to knapper som slås av og på hver for seg (#793). */
export const AKTIVITETSSLAG: readonly { verdi: Aktivitetsslag; navn: string }[] = [
  { verdi: 'gjentakende', navn: 'Gjentakende' },
  { verdi: 'enkeltstaende', navn: 'Enkeltstående' },
]

/** Begge vises til de slås av. */
export const ALLE_SLAG: readonly Aktivitetsslag[] = AKTIVITETSSLAG.map((s) => s.verdi)

export const aktivitetsslag = (gjentas: boolean): Aktivitetsslag => (gjentas ? 'gjentakende' : 'enkeltstaende')

/** Det som er av slagene som vises; `gjentas` sier om en oppføring gjentas. */
export const iSlag = <T>(liste: readonly T[], vis: readonly Aktivitetsslag[], gjentas: (x: T) => boolean): T[] =>
  vis.length === ALLE_SLAG.length ? [...liste] : liste.filter((x) => vis.includes(aktivitetsslag(gjentas(x))))

/**
 * Hva lista har når noe er skjult: «aktiviteter», «gjentakende aktiviteter» eller «enkeltstående aktiviteter»,
 * til teksten for en tom liste. `null` når begge er skjult.
 */
export function slagtekst(vis: readonly Aktivitetsslag[]): string | null {
  if (vis.length === 0) return null
  if (vis.length === ALLE_SLAG.length) return 'aktiviteter'
  return `${AKTIVITETSSLAG.find((s) => s.verdi === vis[0])!.navn.toLowerCase()} aktiviteter`
}

/** Teksten for en tom liste når både gjentakende og enkeltstående er skjult. */
export const ALT_SKJULT = 'Både gjentakende og enkeltstående aktiviteter er skjult. Slå på en av dem for å se aktivitetene.'
