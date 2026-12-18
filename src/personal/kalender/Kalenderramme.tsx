/**
 * Rammen rundt det som viser kalenderens data (kalenderen og
 * vaktfordelingen): grunnlaget lest om, kalenderens data, kladdlaget og
 * meldingene. Hver fane har sin egen, så et bytte av fane begynner på nytt.
 */
import { useMemo, type ReactNode } from 'react'
import type { Faneinnhold } from '../faner'
import { lesKalendergrunnlag } from './data'
import { Hint, Meldinger } from './deler'
import { Kalenderdata } from './Kalenderdata'
import { Kladdlaget } from './Kladdlag'
import { Profilbilder } from '../profilbilder'
import { Feriekalender } from '../ferie/Feriekalender'

export function Kalenderramme({ fagmiljo, grunnlag, hentPaNytt, children }: Faneinnhold & { children: ReactNode }) {
  const lest = useMemo(() => {
    try {
      return lesKalendergrunnlag(grunnlag, fagmiljo.id)
    } catch (e) {
      return e as Error
    }
  }, [grunnlag, fagmiljo.id])
  if (lest instanceof Error) return <p className="gruppeside__ingress">{lest.message}</p>
  return (
    <Profilbilder medarbeidere={lest.medarbeidere}>
      <Kalenderdata fagmiljo={fagmiljo.id} grunnlag={lest} hentGrunnlag={hentPaNytt}>
        {/* Ferien (#1044) står rundt kladdlaget, så også dets endringer spør før de tar godkjent ferie. Meldingene
            står i kladdlaget, så «Angre» i en melding følger begge lagenes rekkefølge. */}
        <Feriekalender>
          <Kladdlaget>
            {children}
            <Meldinger />
          </Kladdlaget>
        </Feriekalender>
        <Hint />
      </Kalenderdata>
    </Profilbilder>
  )
}
