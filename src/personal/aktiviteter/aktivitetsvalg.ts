/**
 * Valget av en aktivitet som skal åpnes i vinduet (`Aktivitetsvindu`), og
 * identiteten til en forekomst. Står for seg selv, uten annen kode, så
 * flatene som bare åpner vinduet (forsidepanelene, `Aktivitetsvindulaster`),
 * ikke henter redigeringen og historikken før en aktivitet åpnes (#1084).
 */
import type { Aktivitetsforekomst } from '@delt/personal/aktiviteter'
import type { IsoDate } from '@delt/personal/types'

/** En ny aktivitet fra en dato, eller forekomsten med identiteten `id` (`<rot>:<opprinnelig>`) som har datoen `dato`. */
export type Aktivitetsvalg = { slag: 'ny'; dato: IsoDate } | { slag: 'forekomst'; id: string; dato: IsoDate }

/** Valget for en forekomst: bare identiteten og datoen. */
export const forekomstvalg = (f: Pick<Aktivitetsforekomst, 'id' | 'dato'>): Aktivitetsvalg => ({ slag: 'forekomst', id: f.id, dato: f.dato })

/** Roten og den opprinnelige datoen i en forekomst-ID. */
export function delerAv(id: string): { rot: string; opprinnelig: IsoDate } {
  const i = id.lastIndexOf(':')
  return { rot: id.slice(0, i), opprinnelig: id.slice(i + 1) }
}
