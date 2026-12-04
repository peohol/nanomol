/**
 * Brukerens oppsett av panelene på forsiden (`src/forside/moduler.ts`): det
 * lagrede leses slik at ukjente og manglende paneler aldri velter forsiden,
 * og endringene i «Tilpass forsiden» er rene funksjoner.
 */
import { describe, expect, it } from 'vitest'
import { erStandard, flytt, flyttTil, INNEBYGDE_MODULER, lesOppsett, MODULREKKEFOLGE, plassFor, settSynlig, STANDARDOPPSETT, synligeModuler } from '../forside/moduler'
import { REGISTRERTE_MODULER } from '../forside/registrerte'

/**
 * Panelene eierprosjektene har registrert med en funksjon og standard på
 * (#599). De står etter forsidens egne, og er på når de er nye for brukeren.
 */
const REGISTRERT_PAA = (Object.entries(REGISTRERTE_MODULER) as [string, { standard: boolean; funksjon?: string }][])
  .filter(([, d]) => d.standard)
  .map(([m]) => m)
const SISTE = MODULREKKEFOLGE[MODULREKKEFOLGE.length - 1]!

describe('Forsideoppsett', () => {
  it('har de fire standardpanelene på og de valgfrie av, i fast rekkefølge', () => {
    expect(synligeModuler(STANDARDOPPSETT)).toEqual(['viktig_nytt', 'aktuelt', 'grupper', 'fagsider', ...REGISTRERT_PAA])
    expect(STANDARDOPPSETT.map((v) => v.modul)).toEqual(MODULREKKEFOLGE)
    expect(erStandard(STANDARDOPPSETT)).toBe(true)
  })

  it('bruker standarden uten noe lagret, eller med feil form', () => {
    for (const lagret of [null, undefined, 'tekst', 3, { viktig_nytt: true }]) expect(lesOppsett(lagret)).toBe(STANDARDOPPSETT)
  })

  it('hopper over ukjente paneler, dobbeltføringer og valg med feil form', () => {
    const oppsett = lesOppsett([
      { modul: 'grupper', synlig: true },
      { modul: 'nylig_besokt', synlig: true },
      { modul: 'toString', synlig: true },
      { modul: 'grupper', synlig: false },
      { modul: 'aktuelt', synlig: 'ja' },
      null,
      'viktig_nytt',
      { modul: 'favoritter', synlig: true },
    ])
    expect(oppsett.slice(0, 2)).toEqual([
      { modul: 'grupper', synlig: true },
      { modul: 'favoritter', synlig: true },
    ])
    expect(new Set(oppsett.map((v) => v.modul))).toEqual(new Set(MODULREKKEFOLGE))
    expect(oppsett).toHaveLength(MODULREKKEFOLGE.length)
  })

  it('legger paneler som mangler nederst og skjult, så brukerens egne valg står', () => {
    const oppsett = lesOppsett([
      { modul: 'fagsider', synlig: true },
      { modul: 'viktig_nytt', synlig: false },
    ])
    // Et registrert panel med funksjon er nytt fordi funksjonen er det, og får standardvalget sitt.
    expect(synligeModuler(oppsett)).toEqual(['fagsider', ...REGISTRERT_PAA.filter((m) => (REGISTRERTE_MODULER as Record<string, { funksjon?: string }>)[m]!.funksjon)])
    expect(oppsett.slice(2).filter((v) => Object.hasOwn(INNEBYGDE_MODULER, v.modul)).every((v) => !v.synlig)).toBe(true)
    expect(oppsett.slice(2).map((v) => v.modul)).toEqual(MODULREKKEFOLGE.filter((m) => m !== 'fagsider' && m !== 'viktig_nytt'))
  })

  it('skrur paneler av og på, og flytter dem ett steg om gangen', () => {
    const uten = settSynlig(STANDARDOPPSETT, 'aktuelt', false)
    expect(synligeModuler(uten)).toEqual(['viktig_nytt', 'grupper', 'fagsider', ...REGISTRERT_PAA])
    expect(erStandard(uten)).toBe(false)

    const opp = flytt(STANDARDOPPSETT, 'grupper', -1)
    expect(synligeModuler(opp)).toEqual(['viktig_nytt', 'grupper', 'aktuelt', 'fagsider', ...REGISTRERT_PAA])
    expect(flytt(opp, 'grupper', 1)).toEqual(STANDARDOPPSETT)
    // Ytterst står panelet stille.
    expect(flytt(STANDARDOPPSETT, 'viktig_nytt', -1)).toBe(STANDARDOPPSETT)
    expect(flytt(STANDARDOPPSETT, SISTE, 1)).toBe(STANDARDOPPSETT)
  })

  it('flytter et panel til en plass med dra og slipp, og lar de andre gi plass (#706)', () => {
    const paneler = () => STANDARDOPPSETT.filter((v) => plassFor(v.modul) === 'paneler').map((v) => v.modul)
    const [forste, andre, tredje] = paneler()
    const ned = flyttTil(STANDARDOPPSETT, forste!, 2)
    expect(ned.filter((v) => plassFor(v.modul) === 'paneler').map((v) => v.modul).slice(0, 3)).toEqual([andre, tredje, forste])
    expect(flyttTil(ned, forste!, 0)).toEqual(STANDARDOPPSETT)
    // Samme plass, eller et panel som ikke finnes: uendret.
    expect(flyttTil(STANDARDOPPSETT, andre!, 1)).toBe(STANDARDOPPSETT)
    // Utenfor lista gir den ytterste plassen.
    expect(flyttTil(STANDARDOPPSETT, forste!, 99).filter((v) => plassFor(v.modul) === 'paneler').at(-1)!.modul).toBe(forste)
    expect(flyttTil(STANDARDOPPSETT, forste!, -5)).toBe(STANDARDOPPSETT)
    // Ett steg med flyttTil er det samme som flytt.
    expect(flyttTil(STANDARDOPPSETT, forste!, 1)).toEqual(flytt(STANDARDOPPSETT, forste!, 1))
  })

  it('lar panelene brukeren ikke har, stå der de sto når et panel dras (#706)', () => {
    const [forste, andre, tredje, fjerde] = STANDARDOPPSETT.filter((v) => plassFor(v.modul) === 'paneler').map((v) => v.modul)
    const tilgang = (m: string) => m !== andre
    const nytt = flyttTil(STANDARDOPPSETT, forste!, 2, tilgang)
    const plass = (o: typeof STANDARDOPPSETT, m: string) => o.findIndex((v) => v.modul === m)
    // Det skjulte panelet har samme plass i oppsettet; de andre har byttet rundt det.
    expect(plass(nytt, andre!)).toBe(plass(STANDARDOPPSETT, andre!))
    expect(nytt.filter((v) => tilgang(v.modul) && plassFor(v.modul) === 'paneler').map((v) => v.modul).slice(0, 3)).toEqual([tredje, fjerde, forste])
  })

  it('har registrerte paneler med eget navn og innhold, etter forsidens egne (#599)', () => {
    const registrerte = Object.entries(REGISTRERTE_MODULER) as [string, { innhold?: unknown; plass?: string }][]
    for (const [modul, definisjon] of registrerte) {
      expect(Object.hasOwn(INNEBYGDE_MODULER, modul), modul).toBe(false)
      expect(typeof definisjon.innhold, modul).toBe('function')
      expect(['paneler', 'topp', undefined], modul).toContain(definisjon.plass)
    }
    expect(MODULREKKEFOLGE).toEqual([...Object.keys(INNEBYGDE_MODULER), ...registrerte.map(([m]) => m)])
    // Forsidens egne paneler finnes for alle og viser innholdet selv.
    for (const definisjon of Object.values(INNEBYGDE_MODULER)) expect(definisjon).not.toHaveProperty('funksjon')
  })
})
