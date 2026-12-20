/**
 * Regelen som holder kodepakkene i bygget på plass, prøvd ut
 * (`src/drift/pakkekontroll.ts`). Byggingen kjører den på de virkelige
 * pakkene (`vite.config.ts`); her er det regelen selv som kontrolleres, og
 * særlig at den slår ut når noe lastes med en gang likevel.
 */
import { existsSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { PAKKEGRENSER } from '../drift/pakkegrenser'
import { kB, kontrollerPakker, pakkelukning, type Modul, type Pakke, type Pakkegrense } from '../drift/pakkekontroll'

const pakke = (fil: string, moduler: string[], krever: string[], gzip: number): Pakke => ({ fil, moduler, krever, gzip })

/** Inngangen, hoveddelen som trenger den, en side som trenger begge, og et bibliotek bare siden trenger. */
const PAKKER = [
  pakke('inngang.js', ['src/main.tsx'], ['react.js'], 100),
  pakke('react.js', ['node_modules/react/index.js'], [], 40),
  pakke('hoved.js', ['src/App.tsx', 'src/sidekode.ts'], ['inngang.js', 'react.js'], 300),
  pakke('side.js', ['src/Side.tsx'], ['hoved.js', 'bibliotek.js'], 50),
  pakke('bibliotek.js', ['node_modules/stort/index.js'], ['react.js'], 120),
]

const GRENSER: Pakkegrense[] = [
  { navn: 'Inngangen', modul: 'src/main.tsx', gzip: 140 },
  { navn: 'Hoveddelen', modul: 'src/App.tsx', utenom: 'src/main.tsx', gzip: 300 },
  { navn: 'Siden', modul: 'src/Side.tsx', utenom: 'src/App.tsx', gzip: 170 },
]

const kjor = (endring: { pakker?: Pakke[]; moduler?: Modul[]; grenser?: Pakkegrense[] } = {}) =>
  kontrollerPakker({ pakker: PAKKER, moduler: [], grenser: GRENSER, ...endring })

describe('størrelsen på pakkene', () => {
  it('regner med alt pakken må ha for å kjøre, men ikke det som alt er hentet', () => {
    expect(pakkelukning(PAKKER, 'side.js')).toEqual(new Set(['side.js', 'hoved.js', 'inngang.js', 'react.js', 'bibliotek.js']))
    expect(kjor()).toEqual({
      feil: [],
      maalt: [
        { navn: 'Inngangen', gzip: 140, grense: 140 },
        { navn: 'Hoveddelen', gzip: 300, grense: 300 },
        { navn: 'Siden', gzip: 170, grense: 170 },
      ],
    })
  })

  it('stanser en pakke som er blitt større enn grensen', () => {
    const feil = kjor({ grenser: GRENSER.map((g) => (g.navn === 'Siden' ? { ...g, gzip: 169 } : g)) }).feil
    expect(feil).toHaveLength(1)
    expect(feil[0]).toContain('Siden: 0,2 kB komprimert, over grensen på 0,2 kB')
  })

  it('stanser et bibliotek som flytter inn i det som lastes med en gang', () => {
    // Hoveddelen begynner å trenge biblioteket: det er ikke lenger noe siden henter selv.
    const pakker = PAKKER.map((p) => (p.fil === 'hoved.js' ? { ...p, krever: [...p.krever, 'bibliotek.js'] } : p))
    const { feil, maalt } = kjor({ pakker })
    expect(maalt.find((m) => m.navn === 'Hoveddelen')?.gzip).toBe(420)
    expect(feil).toHaveLength(1)
    expect(feil[0]).toContain('Hoveddelen')
  })

  it('stanser en grense som ikke måler noe', () => {
    expect(kjor({ grenser: [{ navn: 'Borte', modul: 'src/Finnesikke.tsx', gzip: 1 }] }).feil[0]).toContain('src/Finnesikke.tsx')
    expect(kjor({ grenser: [{ navn: 'Borte', modul: 'src/App.tsx', utenom: 'src/Finnesikke.tsx', gzip: 1000 }] }).feil[0]).toContain(
      'src/Finnesikke.tsx',
    )
  })

  it('har grenser som peker på filer som finnes', () => {
    for (const grense of PAKKEGRENSER) {
      for (const sti of [grense.modul, grense.utenom]) if (sti) expect(existsSync(sti), sti).toBe(true)
      expect(grense.gzip).toBeGreaterThan(0)
    }
  })
})

describe('det som hentes når det trengs', () => {
  // Siden hentes av `sidekode.ts`, som ligger i hoveddelen.
  const side = (direkte: string[], hentesAv = ['src/sidekode.ts']): Modul => ({ sti: 'src/Side.tsx', direkte, senere: hentesAv })
  /** Bygget når noe i hoveddelen importerer siden direkte: Rollup legger den da der. */
  const medSidenIHoveddelen = PAKKER.filter((p) => p.fil !== 'side.js').map((p) =>
    p.fil === 'hoved.js' ? { ...p, moduler: [...p.moduler, 'src/Side.tsx', 'src/components/Meny.tsx'] } : p,
  )
  const utenGrenser = { grenser: [] }

  it('slipper gjennom en side som ligger i sin egen pakke', () => {
    expect(kjor({ moduler: [side([]), { sti: 'src/Annet.tsx', direkte: ['src/App.tsx'], senere: [] }] }).feil).toEqual([])
  })

  it('stanser en side som har havnet i det som alt er lastet, og sier hvem som importerer den', () => {
    const feil = kjor({ ...utenGrenser, pakker: medSidenIHoveddelen, moduler: [side(['src/components/Meny.tsx'])] }).feil
    expect(feil).toHaveLength(1)
    expect(feil[0]).toContain('src/Side.tsx hentes når den trengs (av src/sidekode.ts), men lastes med en gang likevel')
    expect(feil[0]).toContain('fordi src/components/Meny.tsx importerer den direkte')
  })

  it('stanser også en side i en pakke den som henter, må ha for å kjøre', () => {
    // Siden ligger for seg, men hoveddelen krever pakken hennes.
    const pakker = PAKKER.map((p) => (p.fil === 'hoved.js' ? { ...p, krever: [...p.krever, 'side.js'] } : p)).map((p) =>
      p.fil === 'side.js' ? { ...p, krever: ['react.js'] } : p,
    )
    expect(kjor({ ...utenGrenser, pakker, moduler: [side([])] }).feil).toHaveLength(1)
  })

  it('godtar at en annen side som selv hentes senere, importerer den direkte', () => {
    const pakker = [...PAKKER, pakke('annen.js', ['src/Annen.tsx'], ['hoved.js', 'side.js'], 10)]
    expect(kjor({ pakker, moduler: [side(['src/Annen.tsx'])] }).feil).toEqual([])
  })

  it('dømmer bare det egen kode henter: et bibliotek kan hente sine egne deler som det vil', () => {
    expect(kjor({ ...utenGrenser, pakker: medSidenIHoveddelen, moduler: [side([], ['node_modules/stort/index.js'])] }).feil).toEqual([])
  })
})

describe('kB', () => {
  it('skriver byte som kilobyte med én desimal', () => {
    expect(kB(159_432)).toBe('155,7 kB')
  })
})
