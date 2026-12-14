/**
 * Teksten om hvem som la inn en status (#955, `statusopphav.ts`): hver slags
 * opphav, «deg» for den innloggede, navnet fra kalenderen foran navnet fra
 * databasen, og tidspunktet i fagmiljøets tidssone. Bare syntetiske navn.
 */
import { describe, expect, it } from 'vitest'
import type { Opphavsrad } from '../../personal/kalender/api'
import { opphavstekst, opphavstid } from '../../personal/kalender/statusopphav'

const navn: Record<string, string> = { f1: 'Kari Prøvesen', f2: 'Ola Testmann' }
const valg = (meg: string | null = null) => ({ meg, navnFor: (id: string) => navn[id] })
const rad = (r: Partial<Opphavsrad> & Pick<Opphavsrad, 'slag'>): Opphavsrad => ({ kl: '2026-03-02T08:15:00Z', ...r })

describe('opphavstekst (#955)', () => {
  it('sier hvem eller hva for hver slags opphav', () => {
    expect(opphavstekst(rad({ slag: 'egen', medarbeider: 'f1' }), valg())).toBe('Av Kari Prøvesen selv')
    expect(opphavstekst(rad({ slag: 'egen', medarbeider: 'f1' }), valg('f1'))).toBe('Av deg')
    expect(opphavstekst(rad({ slag: 'planlegger', medarbeider: 'f2', rolle: 'planner' }), valg())).toBe('Av Ola Testmann (vaktplanansvarlig)')
    expect(opphavstekst(rad({ slag: 'planlegger', navn: 'Ada Admin', rolle: 'localAdmin' }), valg())).toBe('Av Ada Admin (lokal administrator)')
    expect(opphavstekst(rad({ slag: 'planlegger', medarbeider: 'f2', rolle: 'planner' }), valg('f2'))).toBe('Av deg')
    expect(opphavstekst(rad({ slag: 'planlegger' }), valg())).toBe('Av en vaktplanansvarlig eller lokal administrator')
    expect(opphavstekst(rad({ slag: 'fordeling', navn: 'Pia Plan', rolle: 'planner' }), valg())).toBe('Automatisk av vaktfordelingen, publisert av Pia Plan (vaktplanansvarlig)')
    expect(opphavstekst(rad({ slag: 'fordeling' }), valg())).toBe('Automatisk av vaktfordelingen')
    expect(opphavstekst(rad({ slag: 'aktivitet', medarbeider: 'f2' }), valg())).toBe('Automatisk fra en aktivitet')
    expect(opphavstekst(rad({ slag: 'gjentakelse', medarbeider: 'f1' }), valg())).toBe('Automatisk fra en gjentakende status som Kari Prøvesen la inn')
    expect(opphavstekst(rad({ slag: 'system' }), valg())).toBe('Automatisk av systemet')
    expect(opphavstekst(rad({ slag: 'ukjent' }), valg())).toBe('Ukjent hvem')
  })

  it('foretrekker navnet i kalenderen, og bruker navnet fra databasen ellers', () => {
    expect(opphavstekst(rad({ slag: 'planlegger', medarbeider: 'f2', navn: 'Annet navn' }), valg())).toBe('Av Ola Testmann')
    expect(opphavstekst(rad({ slag: 'planlegger', medarbeider: 'x9', navn: 'Tidligere medarbeider' }), valg())).toBe('Av Tidligere medarbeider')
  })

  it('gir tidspunktet i fagmiljøets tidssone, også over sommertiden', () => {
    expect(opphavstid('2026-03-02T08:15:00Z', 'Europe/Oslo')).toBe('2. mars 2026, 09:15')
    expect(opphavstid('2026-07-02T08:15:00Z', 'Europe/Oslo')).toBe('2. juli 2026, 10:15')
  })
})
