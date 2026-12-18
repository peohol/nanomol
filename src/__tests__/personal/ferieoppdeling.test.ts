/**
 * «Del opp ønsket» (#1048, `src/personal/ferie/modell.ts`): hvor ønsket kan
 * deles, delene det blir, og sammenslåingen. Delene må alltid kunne lagres
 * (`delefeil`). Fasiten er skrevet for hånd. Bare syntetiske data.
 */
import { describe, expect, it } from 'vitest'
import { delefeil } from '@delt/personal/ferie'
import type { Ferieonske } from '../../personal/ferie/api'
import { delingspunkter, delOpp, delspenn, slaSammen } from '../../personal/ferie/modell'

// Uke 27–28 2027: mandag 5.–fredag 9. juli og mandag 12.–fredag 16. juli, helgen imellom uten registrering.
const UKE27 = ['2027-07-05', '2027-07-06', '2027-07-07', '2027-07-08', '2027-07-09']
const UKE28 = ['2027-07-12', '2027-07-13', '2027-07-14', '2027-07-15', '2027-07-16']
const onske = (vurdering?: Ferieonske['vurdering']): Ferieonske =>
  ({ medarbeider: 'm', art: 'onske', fra: '2027-07-05', til: '2027-07-16', datoer: [...UKE27, ...UKE28], ...(vurdering ? { vurdering } : {}) }) as Ferieonske
const med = (deler: { fra: string; til: string; vurdering?: 'godkjenn' | 'avvis' }[]) => onske({ deler } as Ferieonske['vurdering'])

describe('oppdelingen', () => {
  it('kan dele etter hver ønskedato unntatt den siste', () => {
    expect(delingspunkter(onske())).toEqual([...UKE27, ...UKE28.slice(0, -1)])
  })

  it('deler etter fredag i to deler som dekker helgen, med vurderingen ønsket hadde, og kan lagres', () => {
    const o = med([{ fra: '2027-07-05', til: '2027-07-16', vurdering: 'godkjenn' }])
    const deler = delOpp(o, '2027-07-09')
    expect(deler).toEqual([
      { fra: '2027-07-05', til: '2027-07-09', vurdering: 'godkjenn' },
      { fra: '2027-07-10', til: '2027-07-16', vurdering: 'godkjenn' },
    ])
    expect(delefeil(o, deler)).toBeNull()
    // Den andre delen vises fra mandag, ikke fra lørdagen den begynner på.
    expect(delspenn(o, deler[1]!)).toEqual({ fra: '2027-07-12', til: '2027-07-16' })
  })

  it('deler bare delen med datoen, og lar de andre stå', () => {
    const o = med([
      { fra: '2027-07-05', til: '2027-07-09', vurdering: 'godkjenn' },
      { fra: '2027-07-10', til: '2027-07-16', vurdering: 'avvis' },
    ])
    const deler = delOpp(o, '2027-07-13')
    expect(deler).toEqual([
      { fra: '2027-07-05', til: '2027-07-09', vurdering: 'godkjenn' },
      { fra: '2027-07-10', til: '2027-07-13', vurdering: 'avvis' },
      { fra: '2027-07-14', til: '2027-07-16', vurdering: 'avvis' },
    ])
    expect(delefeil(o, deler)).toBeNull()
    // Den siste datoen i en del er ikke et delingspunkt.
    expect(delingspunkter(o)).not.toContain('2027-07-09')
  })

  it('slår sammen til ett ønske, med vurderingen bare når alle delene har den', () => {
    expect(slaSammen(med([{ fra: '2027-07-05', til: '2027-07-09', vurdering: 'godkjenn' }, { fra: '2027-07-10', til: '2027-07-16', vurdering: 'avvis' }]))).toEqual([
      { fra: '2027-07-05', til: '2027-07-16' },
    ])
    expect(slaSammen(med([{ fra: '2027-07-05', til: '2027-07-09', vurdering: 'avvis' }, { fra: '2027-07-10', til: '2027-07-16', vurdering: 'avvis' }]))).toEqual([
      { fra: '2027-07-05', til: '2027-07-16', vurdering: 'avvis' },
    ])
  })
})
