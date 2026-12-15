import { describe, expect, it } from 'vitest'
import { MENYKANT, MENYLUFT, plasserMeny } from '../menyplassering'
import { TIPSHJORNE, type Rute, type Storrelse } from '../tipsplassering'

const VINDU: Storrelse = { bredde: 1200, hoyde: 800 }
const MENY: Storrelse = { bredde: 300, hoyde: 200 }

/** En rund knapp på 32 × 32 med øvre venstre hjørne der man vil ha det. */
const knapp = (venstre: number, topp: number): Rute => ({ venstre, topp, bredde: 32, hoyde: 32 })

describe('plasserMeny', () => {
  it('henger under knappen, i flukt med høyre kant', () => {
    const p = plasserMeny(knapp(600, 100), MENY, VINDU)
    expect(p.side).toBe('under')
    expect(p.topp).toBe(100 + 32 + MENYLUFT)
    expect(p.venstre + MENY.bredde).toBe(632)
    expect(p.maksHoyde).toBeGreaterThanOrEqual(MENY.hoyde)
  })

  it('flukter med venstre kant når den åpner fra et navn', () => {
    const p = plasserMeny(knapp(600, 100), MENY, VINDU, 'start')
    expect(p.venstre).toBe(600)
  })

  it('åpner seg over knappen når det ikke er plass under, som fra dokken eller nederst i en chat', () => {
    const p = plasserMeny(knapp(600, 740), MENY, VINDU)
    expect(p.side).toBe('over')
    expect(p.topp + MENY.hoyde).toBe(740 - MENYLUFT)
  })

  it('blir under når det er like trangt begge steder, men under har mest plass', () => {
    const p = plasserMeny(knapp(600, 300), { bredde: 300, hoyde: 900 }, VINDU)
    expect(p.side).toBe('under')
    expect(p.maksHoyde).toBe(800 - 332 - MENYLUFT - MENYKANT)
  })

  it('får en makshøyde som holder den inne i vinduet når den er for høy for begge sider', () => {
    const p = plasserMeny(knapp(600, 600), { bredde: 300, hoyde: 900 }, VINDU)
    expect(p.side).toBe('over')
    expect(p.maksHoyde).toBe(600 - MENYLUFT - MENYKANT)
    expect(p.topp).toBe(MENYKANT)
  })

  it('skyves inn fra venstre kant når knappen står helt til venstre', () => {
    const p = plasserMeny(knapp(10, 100), MENY, VINDU)
    expect(p.venstre).toBe(MENYKANT)
  })

  it('skyves inn fra høyre kant når en venstrejustert meny ville gått ut', () => {
    const p = plasserMeny(knapp(1150, 100), MENY, VINDU, 'start')
    expect(p.venstre + MENY.bredde).toBe(VINDU.bredde - MENYKANT)
  })

  it('legger seg mot venstre kant når menyen er bredere enn vinduet', () => {
    const p = plasserMeny(knapp(100, 100), { bredde: 400, hoyde: 100 }, { bredde: 320, hoyde: 600 })
    expect(p.venstre).toBe(MENYKANT)
  })

  it('blir stående i vinduet når knappen er rullet ut over toppen', () => {
    const p = plasserMeny(knapp(600, -300), MENY, VINDU)
    expect(p.topp).toBe(MENYKANT)
    expect(p.maksHoyde).toBeLessThanOrEqual(VINDU.hoyde - 2 * MENYKANT)
  })

  it('blir stående i vinduet når knappen er rullet ut under bunnen', () => {
    const p = plasserMeny(knapp(600, 1000), MENY, VINDU)
    expect(p.topp + Math.min(MENY.hoyde, p.maksHoyde)).toBe(VINDU.hoyde - MENYKANT)
    expect(p.topp).toBeGreaterThanOrEqual(MENYKANT)
  })
})

describe('plasserMeny ved en melding i en rullende liste', () => {
  /** Den synlige delen av lista: fra 100 til 500 i høyden, 200 til 800 i bredden. */
  const LISTE: Rute = { venstre: 200, topp: 100, bredde: 600, hoyde: 400 }
  const HANDLINGER: Storrelse = { bredde: 280, hoyde: 40 }
  /** En meldingsrad i hele listas bredde. */
  const rad = (topp: number, hoyde = 48): Rute => ({ venstre: 200, topp, bredde: 600, hoyde })
  const PC = { side: 'over', luft: -8, innrykk: 12, krymper: false } as const
  const MOBIL = { side: 'under', justering: 'start', krymper: false } as const

  it('står over raden på PC, litt inn over den og innrykket fra enden', () => {
    const p = plasserMeny(rad(300), HANDLINGER, LISTE, PC)
    expect(p.side).toBe('over')
    expect(p.topp + HANDLINGER.hoyde).toBe(300 + 8)
    expect(p.venstre + HANDLINGER.bredde).toBe(800 - 12)
    expect(p.ankerSynlig).toBe(true)
  })

  it('står under den øverste meldingen på PC når det ikke er plass over den i lista', () => {
    const p = plasserMeny(rad(104), HANDLINGER, LISTE, PC)
    expect(p.side).toBe('under')
    expect(p.topp).toBe(104 + 48 - 8)
    expect(p.topp).toBeGreaterThanOrEqual(LISTE.topp + MENYKANT)
  })

  it('står under meldingen på mobil, i flukt med starten', () => {
    const p = plasserMeny(rad(200), HANDLINGER, LISTE, MOBIL)
    expect(p.side).toBe('under')
    expect(p.topp).toBe(200 + 48 + MENYLUFT)
    expect(p.venstre).toBe(200 + MENYKANT)
  })

  it('står over den nederste meldingen på mobil når det ikke er plass under den i lista', () => {
    const p = plasserMeny(rad(440), HANDLINGER, LISTE, MOBIL)
    expect(p.side).toBe('over')
    expect(p.topp + HANDLINGER.hoyde).toBe(440 - MENYLUFT)
    expect(p.topp + HANDLINGER.hoyde).toBeLessThanOrEqual(LISTE.topp + LISTE.hoyde - MENYKANT)
  })

  it('krymper ikke ved en høy melding, men legger seg inn over den innenfor lista', () => {
    const p = plasserMeny(rad(110, 380), HANDLINGER, LISTE, MOBIL)
    expect(p.maksHoyde).toBeGreaterThanOrEqual(HANDLINGER.hoyde)
    expect(p.topp).toBeGreaterThanOrEqual(LISTE.topp + MENYKANT)
    expect(p.topp + HANDLINGER.hoyde).toBeLessThanOrEqual(LISTE.topp + LISTE.hoyde - MENYKANT)
  })

  it('vet når raden er rullet helt ut av lista', () => {
    expect(plasserMeny(rad(40), HANDLINGER, LISTE, MOBIL).ankerSynlig).toBe(false)
    expect(plasserMeny(rad(60), HANDLINGER, LISTE, MOBIL).ankerSynlig).toBe(true)
    expect(plasserMeny(rad(500), HANDLINGER, LISTE, MOBIL).ankerSynlig).toBe(false)
  })

  describe('med pil mot meldingsteksten', () => {
    /** Teksten i raden: kort, lang, eller en egen melding til høyre. */
    const kort: Rute = { venstre: 260, topp: 320, bredde: 60, hoyde: 20 }
    const lang: Rute = { venstre: 260, topp: 320, bredde: 500, hoyde: 20 }
    const egen: Rute = { venstre: 700, topp: 320, bredde: 80, hoyde: 20 }

    it('flukter med teksten og peker midt på en kort tekst', () => {
      const p = plasserMeny(rad(300), HANDLINGER, LISTE, { ...MOBIL, pilmal: kort })
      expect(p.venstre).toBe(260)
      expect(p.venstre + p.pil!).toBe(260 + 30)
    })

    it('peker et lite stykke inn på en lang tekst, ikke midt på', () => {
      const p = plasserMeny(rad(300), HANDLINGER, LISTE, { ...MOBIL, pilmal: lang })
      expect(p.venstre + p.pil!).toBe(260 + 2 * TIPSHJORNE)
    })

    it('flukter med enden av en egen melding til høyre, og peker på den', () => {
      const p = plasserMeny(rad(300), HANDLINGER, LISTE, { ...MOBIL, justering: 'slutt', pilmal: egen })
      expect(p.venstre + HANDLINGER.bredde).toBe(780)
      expect(p.venstre + p.pil!).toBe(780 - 2 * TIPSHJORNE)
    })

    it('holder pilen unna hjørnene når menyen er skjøvet inn fra kanten', () => {
      const helt: Rute = { venstre: 205, topp: 320, bredde: 10, hoyde: 20 }
      const p = plasserMeny(rad(300), HANDLINGER, LISTE, { ...MOBIL, pilmal: helt })
      expect(p.venstre).toBe(LISTE.venstre + MENYKANT)
      expect(p.pil).toBe(TIPSHJORNE)
    })

    it('har ingen pil uten noe å peke på', () => {
      expect(plasserMeny(rad(300), HANDLINGER, LISTE, MOBIL).pil).toBeUndefined()
    })
  })
})
