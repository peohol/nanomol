/**
 * Hvem eierskapet til en aktivitet kan overføres til i «Administrer»
 * (#701, §10.1, `overforingskandidater` i Seriehandlinger.tsx): alle
 * medlemmene utenom eieren, men en rad laget «som» en syntetisk medarbeider
 * i et testmiljø kan overføres til den samme kontoen uten medarbeider.
 * Serveren kontrollerer overføringen på nytt (aktivitetstilgang.test.ts).
 */
import { describe, expect, it } from 'vitest'
import { overforingskandidater } from '../../personal/aktiviteter/Seriehandlinger'

const medlemmer = [{ bruker: 'ada' }, { bruker: 'kari' }, { bruker: 'ola' }]
const brukere = (eier: Parameters<typeof overforingskandidater>[1]) => overforingskandidater(medlemmer, eier).map((m) => m.bruker)

describe('overføringen av eierskapet (§10.1)', () => {
  it('tilbyr ikke kontoen som eier raden', () => {
    expect(brukere({ id: 'kari', navn: 'Kari' })).toEqual(['ada', 'ola'])
  })

  it('tilbyr kontoen når den bare eier raden «som» en syntetisk medarbeider', () => {
    expect(brukere({ id: 'kari', som: 'medarbeider-1', navn: 'Alma Berg' })).toEqual(['ada', 'kari', 'ola'])
  })

  it('tilbyr alle når kontoen som eide raden, er slettet', () => {
    expect(brukere(null)).toEqual(['ada', 'kari', 'ola'])
  })
})
