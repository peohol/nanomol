/**
 * Det nanomeldingene husker mens appen står åpen, ved siden av meldingene
 * selv (docs/nanomeldinger.md, «Brukerflaten»): utkastet i hver samtale og
 * hvilken fane som sist var valgt. Bare i minnet: ingenting lagres på
 * enheten, og alt glemmes når kontoen i fanen skifter. `useUtkast` tar
 * utkastet med over en oppdatering av appen (`useBevart`).
 */
import { useEffect } from 'react'
import { vedOktskifte } from '../auth/oktskifte'
import { erObjekt } from '../domain/lesing'
import { useBevart, type Bevaringsform } from '../oppdatering/Bevaring'
import type { Nanosvar } from './modell'
import type { Tekstnode } from './tekst'

/** Det som er skrevet, men ikke sendt, i én samtale. */
export interface Skriveutkast {
  /** Skrivefeltets dokument, med formateringen. */
  dokument: Tekstnode
  /** Meldingen det svares på. */
  svarTil: Nanosvar | null
}

const SKILLE = '\u0000'
const utkastene = new Map<string, Skriveutkast>()
/** Fanen som sist var valgt, for kontoen og fagmiljøet det ble arbeidet i. */
let sistValgt: { nokkel: string; fane: 'lokal' | 'nasjonal' } | null = null

vedOktskifte(() => {
  utkastene.clear()
  sistValgt = null
})

const FORM: Bevaringsform<Skriveutkast | null> = {
  lagre: (utkast) => utkast,
  les: (lagret) => (lagret === null ? null : erObjekt(lagret) && erObjekt(lagret.dokument) ? (lagret as unknown as Skriveutkast) : undefined),
}

/**
 * Utkastet i samtalen for den innloggede, som `useState`. Det står i minnet
 * mellom visningene (annen fane, annen side, det store vinduet), hver samtale
 * for seg, så det som er skrevet til fagmiljøet, aldri havner i den nasjonale
 * samtalen eller omvendt.
 */
export function useUtkast(bruker: string, samtale: string): [Skriveutkast | null, (utkast: Skriveutkast | null) => void] {
  const nokkel = `${bruker}${SKILLE}${samtale}`
  const [utkast, setUtkast] = useBevart<Skriveutkast | null>(`nanomeldinger/utkast/${samtale}`, () => utkastene.get(nokkel) ?? null, FORM)
  useEffect(() => {
    if (utkast) utkastene.set(nokkel, utkast)
    else utkastene.delete(nokkel)
  }, [nokkel, utkast])
  return [utkast, setUtkast]
}

/** Glemmer utkastet i samtalen, for alle kontoer: tilgangen til den er tapt. */
export function glemUtkast(samtale: string): void {
  for (const nokkel of [...utkastene.keys()]) if (nokkel.endsWith(`${SKILLE}${samtale}`)) utkastene.delete(nokkel)
}

/**
 * Fanen som sist var valgt for kontoen i fagmiljøet. Byttes fagmiljøet det
 * arbeides i, gjelder ikke valget lenger, og den lokale fanen blir valgt.
 */
export const sistValgtFane = (nokkel: string): 'lokal' | 'nasjonal' | null => (sistValgt?.nokkel === nokkel ? sistValgt.fane : null)

export function huskFane(nokkel: string, fane: 'lokal' | 'nasjonal'): void {
  sistValgt = { nokkel, fane }
}
