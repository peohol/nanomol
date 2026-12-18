import { Suspense, useMemo } from 'react'
import { harFunksjon, useRettigheter } from '../../auth/rettigheter'
import { beskjederFor } from '../../forside/beskjeder'
import { Panelfeil } from './Registrertmodul'

/**
 * Beskjedene fra eierprosjektene øverst på forsiden (`src/forside/beskjeder.ts`, #1045), rett under
 * hovedhandlingen. Bare de den innloggede har der hen arbeider; hver settes opp på nytt når fagmiljøet byttes, så
 * ingenting fra det forrige vises. En beskjed uten noe å si, tegner ingenting, og feltet tar da ingen plass. Mens
 * koden hentes, og om den ikke lot seg hente, står ingenting: en beskjed er et tillegg, ikke et panel.
 */
export function Forsidebeskjeder() {
  const r = useRettigheter()
  const fagmiljo = r.arbeidsfagmiljo
  const beskjeder = useMemo(() => beskjederFor(fagmiljo, (funksjon, f) => harFunksjon(r, funksjon, f)), [r, fagmiljo])
  if (!fagmiljo || !beskjeder.length) return null
  return (
    <div className="forside__beskjeder">
      {beskjeder.map(({ navn, innhold: Innhold }) => (
        <Panelfeil key={`${navn}:${fagmiljo.id}`} vis={() => null}>
          <Suspense fallback={null}>
            <Innhold fagmiljo={fagmiljo} />
          </Suspense>
        </Panelfeil>
      ))}
    </div>
  )
}
