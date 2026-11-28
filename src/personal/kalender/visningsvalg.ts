/**
 * Visningsinnstillingene i kalenderen, lagret på kontoen per fagmiljø
 * (`brukerinnstillinger`, nøkkelen `personal.kalender.<fagmiljø>`), så de
 * følger brukeren til andre maskiner: visningen, filtrene og inndelingen av
 * dagsvisningen. Filtrene påvirker aldri dekning eller fordeling.
 *
 * Datoen som vises, er ikke her: den bevares bare når appen oppdateres
 * (`useBevart` i kalenderen), og kalenderen åpner ellers på i dag.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { hentInnstilling, lagreSisteValg } from '../../auth/innstillinger'
import { erVisning, type Sortering, type Visning } from './visning'

export interface Filter {
  /** Statusene som fremheves; tom: alle vises som vanlig. */
  fremhev: string[]
  /** Medarbeiderne som er skjult. */
  skjult: string[]
  /** Vis helg og helligdager. `null`: fagmiljøets standard. */
  helg: boolean | null
}

export type Dagkategori = 'tilstede' | 'stilling'

export interface Visningsvalg {
  visning: Visning
  filter: Filter
  dag: { kategori: Dagkategori; sortering: Sortering }
}

export const STANDARDVALG: Visningsvalg = {
  visning: 'uke',
  filter: { fremhev: [], skjult: [], helg: null },
  dag: { kategori: 'tilstede', sortering: 'navn' },
}

const tekster = (v: unknown): string[] | null => (Array.isArray(v) && v.every((x) => typeof x === 'string') ? v.slice(0, 500) : null)
const objekt = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const SORTERINGER: readonly Sortering[] = ['navn', 'stilling', 'status']

/** Det lagrede valget, med standarden for det som mangler eller er ukjent. */
export function lesVisningsvalg(v: unknown): Visningsvalg {
  const o = objekt(v)
  const f = objekt(o.filter)
  const d = objekt(o.dag)
  return {
    visning: erVisning(o.visning) ? o.visning : STANDARDVALG.visning,
    filter: {
      fremhev: tekster(f.fremhev) ?? [],
      skjult: tekster(f.skjult) ?? [],
      helg: typeof f.helg === 'boolean' ? f.helg : null,
    },
    dag: {
      kategori: d.kategori === 'stilling' ? 'stilling' : 'tilstede',
      sortering: SORTERINGER.includes(d.sortering as Sortering) ? (d.sortering as Sortering) : 'navn',
    },
  }
}

export const visningsnokkel = (fagmiljo: string) => `personal.kalender.${fagmiljo}`

/**
 * Valgene for fagmiljøet: standarden til de er hentet, og det brukeren endrer
 * lagres med en gang (det siste vinner). Kan kontoen ikke nås, gjelder valgene
 * bare så lenge siden er åpen.
 */
export function useVisningsvalg(fagmiljo: string): [Visningsvalg, (endre: (v: Visningsvalg) => Visningsvalg) => void] {
  const nokkel = visningsnokkel(fagmiljo)
  const [valg, setValg] = useState<Visningsvalg>(STANDARDVALG)
  const siste = useRef(valg)
  siste.current = valg
  const endret = useRef(false)
  const lagre = useMemo(() => lagreSisteValg<Visningsvalg>(nokkel), [nokkel])
  useEffect(() => {
    endret.current = false
    let gjelder = true
    hentInnstilling(nokkel).then(
      (v) => {
        if (gjelder && !endret.current && v !== null) setValg(lesVisningsvalg(v))
      },
      () => undefined,
    )
    return () => {
      gjelder = false
    }
  }, [nokkel])
  const endre = useCallback(
    (f: (v: Visningsvalg) => Visningsvalg) => {
      endret.current = true
      const ny = f(siste.current)
      siste.current = ny
      setValg(ny)
      void lagre(ny).catch(() => undefined)
    },
    [lagre],
  )
  return [valg, endre]
}
