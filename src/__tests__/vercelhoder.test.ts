import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { FASTE_HODER } from '../drift/sikkerhetshoder'
import { hoderFor, kildemonster, type Hoderegel } from '../drift/vercelhoder'

/** Hodene `vercel.json` gir en sti (`src/drift/vercelhoder.ts`), som det lokale produksjonsbygget svarer med. */
describe('hodene fra vercel.json', () => {
  const regler = (JSON.parse(readFileSync(resolve(__dirname, '../../vercel.json'), 'utf8')) as { headers: Hoderegel[] }).headers

  it('leser kilden som Vercel: vanlig tekst bokstavelig, grupper som regulære uttrykk, hele stien', () => {
    expect(kildemonster('/(.*)').test('/assets/a.js')).toBe(true)
    expect(kildemonster('/versjon.json').test('/versjon.json')).toBe(true)
    expect(kildemonster('/versjon.json').test('/versjonxjson')).toBe(false)
    expect(kildemonster('/assets/((?!klinisk-).*)').test('/assets/index-abc.js')).toBe(true)
    expect(kildemonster('/assets/((?!klinisk-).*)').test('/assets/klinisk-abc.js')).toBe(false)
    expect(kildemonster('/assets/(.*)').test('/x/assets/a.js')).toBe(false)
  })

  it('kaster på en kilde den ikke kan lese som Vercel', () => {
    expect(() => kildemonster('/api/:sti*')).toThrow(/kan ikke kontrolleres lokalt/)
    expect(() => kildemonster('/assets/(.*')).toThrow(/parenteser/)
  })

  it('gir alle reglene som treffer, og den siste vinner for samme hode', () => {
    const to: Hoderegel[] = [
      { source: '/(.*)', headers: [{ key: 'A', value: '1' }, { key: 'B', value: '1' }] },
      { source: '/assets/(.*)', headers: [{ key: 'B', value: '2' }] },
    ]
    expect(hoderFor(to, '/assets/a.js')).toEqual({ A: '1', B: '2' })
    expect(hoderFor(to, '/index.html')).toEqual({ A: '1', B: '1' })
  })

  it('kaster på en regel med vilkår den ikke leser, så den aldri gjelder flere forespørsler enn hos Vercel', () => {
    const medVilkar = { source: '/(.*)', headers: [{ key: 'A', value: '1' }], has: [{ type: 'header', key: 'x-prov' }] } as Hoderegel
    expect(() => hoderFor([medVilkar], '/index.html')).toThrow(/«has».*kan ikke kontrolleres lokalt/)
  })

  it('kan lese hver kilde i vercel.json, og gir sikkerhetshodene på alle stier', () => {
    for (const sti of ['/', '/index.html', '/versjon.json', '/chatvarsler.js', '/assets/klinisk-abc.js', '/assets/index-abc.js']) {
      expect(hoderFor(regler, sti)).toMatchObject(FASTE_HODER)
    }
  })
})
