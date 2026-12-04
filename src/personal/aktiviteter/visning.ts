/**
 * Visningen av de felles aktivitetene, delt av fanen, kalenderens
 * aktivitetsrad og panelene på forsiden (#701).
 */
import { sammenlignForekomster, type Aktivitetsforekomst, type Aktivitetskategori } from '@delt/personal/aktiviteter'
import { startOfWeek } from '@delt/personal/dates'
import type { IsoDate } from '@delt/personal/types'
import { IKONNAVN, type Ikonnavn } from '../../components/ikon/register'
import type { Kikonnavn } from '../kalender/deler'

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
