/**
 * Lenken til en vaktforespørsel (#1242): `#/personal/foresporsel/<ID>/<fagmiljø-ID>`,
 * som e-posten, enhetsvarselet og bjella bruker (databasens
 * `personal.vaktforesporsel_sti`). Den leses til Min plan med forespørselen,
 * og skrives tilbake likt.
 */
import { describe, expect, it } from 'vitest'
import { adresse, foresporselsadresse, lesRute, sidesti } from '../../domain/rute'

const F = '11111111-1111-4111-8111-111111111111'
const M = '22222222-2222-4222-8222-222222222222'

describe('lenken til en vaktforespørsel', () => {
  it('leses til Min plan med forespørselen og fagmiljøet', () => {
    expect(lesRute(`#/personal/foresporsel/${F}/${M}`)).toEqual({ side: 'personal', fane: 'min-plan', foresporsel: F, fagmiljo: M })
    expect(lesRute(`#/personal/foresporsel/${F.toUpperCase()}/${M.toUpperCase()}/`)).toEqual({
      side: 'personal',
      fane: 'min-plan',
      foresporsel: F,
      fagmiljo: M,
    })
    expect(lesRute(`#/personal/foresporsel/${F}`)).toEqual({ side: 'personal', fane: 'min-plan', foresporsel: F })
  })

  it('skrives tilbake som den samme', () => {
    for (const hash of [foresporselsadresse(F, M), foresporselsadresse(F)]) expect(adresse(lesRute(hash))).toBe(hash)
  })

  it('er den samme som databasen lenker til', () => {
    expect(foresporselsadresse(F, M)).toBe(`#/personal/foresporsel/${F}/${M}`)
  })

  it('er Personal-siden', () => {
    expect(sidesti(lesRute(foresporselsadresse(F, M)))).toBe(sidesti(lesRute('#/personal/min-plan')))
  })

  it('godtar ikke noe annet enn ID-er', () => {
    expect(lesRute('#/personal/foresporsel/abc')).not.toHaveProperty('foresporsel')
    expect(lesRute(`#/personal/foresporsel/${F}/${M}/mer`)).not.toHaveProperty('foresporsel')
  })
})
