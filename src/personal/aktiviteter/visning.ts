/**
 * Visningen av de felles aktivitetene, delt av fanen, kalenderens
 * aktivitetsrad og panelene på forsiden (#701).
 */
import { sammenlignForekomster, type Aktivitetsforekomst, type Aktivitetskategori } from '@delt/personal/aktiviteter'
import { startOfWeek } from '@delt/personal/dates'
import type { IsoDate } from '@delt/personal/types'
import { IKONNAVN, type Ikonnavn } from '../../components/ikon/register'
import type { Kikonnavn } from '../kalender/deler'
import type { Segment } from '../Segmentvalg'

const APPIKONER = new Set<string>(IKONNAVN)

/** Kategoriens ikon i appens register (§3.1), eller `null` for et ukjent. */
export const appikon = (k: Pick<Aktivitetskategori, 'ikon'>): Ikonnavn | null => (APPIKONER.has(k.ikon) ? (k.ikon as Ikonnavn) : null)

/** Kategoriens ikon i kalenderen; et ukjent gir aktivitetsikonet. */
export const kategoriikon = (k: Pick<Aktivitetskategori, 'ikon'>): Kikonnavn => appikon(k) ?? 'aktiviteter'

/** Forekomstene i fast rekkefølge, gruppert på uken de begynner i (mandag). */
export function perUke(forekomster: readonly Aktivitetsforekomst[]): [IsoDate, Aktivitetsforekomst[]][] {
  const m = new Map<IsoDate, Aktivitetsforekomst[]>()
  for (const f of [...forekomster].sort(sammenlignForekomster)) {
    const uke = startOfWeek(f.dato)
    m.set(uke, [...(m.get(uke) ?? []), f])
  }
  return [...m.entries()]
}

/** Forekomstene i kategorien (nøkkelen), eller alle uten den. */
export const iKategori = (forekomster: readonly Aktivitetsforekomst[], kategori?: string) =>
  kategori ? forekomster.filter((f) => f.kategori.nokkel === kategori) : [...forekomster]

/** Om en aktivitet gjentas eller står for seg selv; filteret i fanen viser og skjuler hver for seg. */
export type Aktivitetsslag = 'gjentakende' | 'enkeltstaende'

/** Valgene i filteret, med gjentakelsesikonet fra radene og en enkelt dag for de enkeltstående. */
export const AKTIVITETSSLAG: readonly Segment<Aktivitetsslag>[] = [
  { verdi: 'gjentakende', navn: 'Gjentakende', ikon: 'gjenta' },
  { verdi: 'enkeltstaende', navn: 'Enkeltstående', ikon: 'idag' },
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
