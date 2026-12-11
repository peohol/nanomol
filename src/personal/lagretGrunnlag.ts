/**
 * Grunnlaget gjennom mellomlageret (#898, `kalender/mellomlager.ts`): siden,
 * forsidepanelene og aktivitetspanelet viser det som alt er hentet i økten
 * med en gang, og henter det alltid på nytt i bakgrunnen. Egen modul ved
 * siden av `grunnlag.ts`, så testene kan bytte ut selve hentingen.
 */
import { useCallback } from 'react'
import type { Henting } from '../hooks/useHenting'
import { FinnesIkke, hentGrunnlag, type Personalgrunnlag } from './grunnlag'
import { glemGrunnlaget, lesGrunnlaget, naa, skrivGrunnlaget, useLagernokkel, useLagretHenting, type Lagernokkel, type Lest } from './kalender/mellomlager'

/** Grunnlaget, eller at kalenderen ikke finnes for den innloggede. */
export type Grunnlagssvar = { finnes: true; grunnlag: Personalgrunnlag } | { finnes: false }

/**
 * Henter grunnlaget og legger det i mellomlageret (`kalender/mellomlager.ts`),
 * som gir tilbake det samme objektet når ingenting er endret. Finnes
 * kalenderen ikke, glemmes det som lå der.
 */
export async function hentOgLagreGrunnlag(k: Lagernokkel): Promise<Personalgrunnlag | null> {
  const ved = naa()
  try {
    return skrivGrunnlaget(k, await hentGrunnlag(k.fagmiljo), ved)
  } catch (feil) {
    if (!(feil instanceof FinnesIkke)) throw feil
    glemGrunnlaget(k)
    return null
  }
}

/**
 * Grunnlaget for siden (`Personalside`): det som alt er hentet i økten, vises
 * med en gang, og hentes alltid på nytt i bakgrunnen, siden rollen kan endres
 * uten at dørklokken ringer (som en ny lokal administrator). `feilet`: den
 * siste hentingen feilet, og det som vises, er ikke bekreftet på nytt.
 */
export function useGrunnlag(fagmiljo: string): { tilstand: Henting<Grunnlagssvar>; feilet: boolean; hentPaNytt: () => Promise<boolean> } {
  const k = useLagernokkel(fagmiljo)
  const fraLager = useCallback((): Lest<Grunnlagssvar> | null => {
    const g = k && lesGrunnlaget(k)
    return g && { verdi: { finnes: true, grunnlag: g.verdi }, fersk: false }
  }, [k])
  const hent = useCallback(async (): Promise<Grunnlagssvar> => {
    const grunnlag = k ? await hentOgLagreGrunnlag(k) : await hentGrunnlag(fagmiljo).catch((feil: unknown) => (feil instanceof FinnesIkke ? null : Promise.reject(feil)))
    return grunnlag ? { finnes: true, grunnlag } : { finnes: false }
  }, [k, fagmiljo])
  return useLagretHenting(k ? `${k.bruker}|${fagmiljo}` : fagmiljo, fraLager, hent)
}
