import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { FASTE_HODER } from '../drift/sikkerhetshoder'
import { beholdes, hoderFor, INNGANG, kildemonster, kontrollerMellomlagring, type Hoderegel } from '../drift/vercelhoder'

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

/**
 * Hva nettleseren får beholde uten å spørre igjen: bare inngangen og
 * skriftene (`kontrollerMellomlagring`). Byggingen kontrollerer de virkelige
 * filene; her er det reglene i `vercel.json` og kontrollen selv som prøves.
 */
describe('det nettleseren får beholde', () => {
  const regler = (JSON.parse(readFileSync(resolve(__dirname, '../../vercel.json'), 'utf8')) as { headers: Hoderegel[] }).headers
  const varig = (sti: string) => beholdes(hoderFor(regler, sti))

  it('er inngangen og skriftene', () => {
    for (const sti of [`/assets/${INNGANG}-Cc9OcDey.js`, `/assets/${INNGANG}-8UWEXXHP.css`, '/assets/public-sans-latin-wght-normal-DdeTHZLK.woff2']) {
      expect(varig(sti), sti).toBe(true)
    }
  })

  it('er aldri siden selv, versjonsfila, varslene, det kliniske innholdet eller det som hentes senere', () => {
    for (const sti of [
      '/',
      '/index.html',
      '/versjon.json',
      '/chatvarsler.js',
      '/manifest.webmanifest',
      '/assets/klinisk-BzoajmWh.js',
      `/assets/klinisk-${INNGANG}-BzoajmWh.js`,
      '/assets/klinisk-Stoffside-CobqM7uY.js',
      '/assets/riktekstbibliotek-C2Ay0lyW.js',
      '/assets/index-vasGbQRW.js',
      '/assets/Stoffside-hwa3h3hX.css',
      `/assets/${INNGANG}-Cc9OcDey.js.map`,
      `/api/assets/${INNGANG}-Cc9OcDey.js`,
    ]) {
      expect(varig(sti), sti).toBe(false)
    }
  })

  const side = `<script type="module" src="./assets/${INNGANG}-a.js"></script><link rel="stylesheet" href="./assets/${INNGANG}-b.css">`
  const filer = [`assets/${INNGANG}-a.js`, `assets/${INNGANG}-b.css`, 'assets/klinisk-c.js', 'assets/skrift-d.woff2', 'assets/Stoffside-e.css', 'index.html', 'versjon.json']
  const kjor = (endring: Partial<Parameters<typeof kontrollerMellomlagring>[0]> = {}) =>
    kontrollerMellomlagring({ regler, filer, inngangsside: side, ...endring })

  it('godtar bygget slik det er', () => {
    expect(kjor()).toEqual([])
  })

  it('stanser en regel som lar nettleseren beholde noe index.html ikke laster', () => {
    const alt: Hoderegel[] = [...regler, { source: '/assets/(.*)', headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }] }]
    const feil = kjor({ regler: alt })
    expect(feil).toHaveLength(2)
    expect(feil.join(' ')).toContain('assets/klinisk-c.js')
    expect(feil.join(' ')).toContain('assets/Stoffside-e.css')
  })

  it('stanser en senere pakke som har fått inngangens navn', () => {
    const feil = kjor({ filer: [...filer, `assets/${INNGANG}-f.css`] })
    expect(feil).toEqual([expect.stringContaining(`assets/${INNGANG}-f.css får beholdes`)])
  })

  it('stanser et bygg der regelen ikke lenger treffer inngangen', () => {
    const feil = kjor({ inngangsside: side.replaceAll(`${INNGANG}-`, 'index-'), filer: filer.map((f) => f.replace(`${INNGANG}-`, 'index-')) })
    expect(feil).toHaveLength(2)
    expect(feil[0]).toContain('treffer den ikke')
  })
})
