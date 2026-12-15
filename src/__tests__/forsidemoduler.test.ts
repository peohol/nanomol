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
  it('har de fem standardpanelene på og de valgfrie av, i fast rekkefølge', () => {
    expect(synligeModuler(STANDARDOPPSETT)).toEqual(['viktig_nytt', 'nanomeldinger', 'aktuelt', 'grupper', 'fagsider', ...REGISTRERT_PAA])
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
    // Nanomeldingene er innført for alle og står rett etter det første panelet (se under).
    expect(oppsett.slice(0, 3)).toEqual([
      { modul: 'grupper', synlig: true },
      { modul: 'nanomeldinger', synlig: true },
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
    expect(synligeModuler(oppsett)).toEqual(['fagsider', 'nanomeldinger', ...REGISTRERT_PAA.filter((m) => (REGISTRERTE_MODULER as Record<string, { funksjon?: string }>)[m]!.funksjon)])
    const lagtTil = oppsett.filter((v) => !['fagsider', 'viktig_nytt', 'nanomeldinger'].includes(v.modul))
    expect(lagtTil.filter((v) => Object.hasOwn(INNEBYGDE_MODULER, v.modul)).every((v) => !v.synlig)).toBe(true)
    expect(lagtTil.map((v) => v.modul)).toEqual(MODULREKKEFOLGE.filter((m) => !['fagsider', 'viktig_nytt', 'nanomeldinger'].includes(m)))
  })

  it('viser et panel som er innført for alle, rett etter det første panelet brukeren har framme (#972)', () => {
    // Lagret før nanomeldingene kom: de vises, høyt oppe, uten at resten flytter seg.
    const eldre = lesOppsett([
      { modul: 'aktuelt', synlig: false },
      { modul: 'grupper', synlig: true },
      { modul: 'fagsider', synlig: true },
    ])
    expect(eldre.slice(0, 4).map((v) => v.modul)).toEqual(['aktuelt', 'grupper', 'nanomeldinger', 'fagsider'])
    expect(eldre.find((v) => v.modul === 'nanomeldinger')).toEqual({ modul: 'nanomeldinger', synlig: true })
    // Uten noe framme står de øverst.
    expect(lesOppsett([{ modul: 'grupper', synlig: false }])[0]).toEqual({ modul: 'nanomeldinger', synlig: true })
    // Valget brukeren har gjort etterpå, står: skjult er skjult, og plassen er brukerens.
    const valgt = lesOppsett([
      { modul: 'grupper', synlig: true },
      { modul: 'fagsider', synlig: true },
      { modul: 'nanomeldinger', synlig: false },
    ])
    expect(valgt.slice(0, 3)).toEqual([
      { modul: 'grupper', synlig: true },
      { modul: 'fagsider', synlig: true },
      { modul: 'nanomeldinger', synlig: false },
    ])
  })

  it('skrur paneler av og på, og flytter dem ett steg om gangen', () => {
    const uten = settSynlig(STANDARDOPPSETT, 'aktuelt', false)
    expect(synligeModuler(uten)).toEqual(['viktig_nytt', 'nanomeldinger', 'grupper', 'fagsider', ...REGISTRERT_PAA])
    expect(erStandard(uten)).toBe(false)

    const opp = flytt(STANDARDOPPSETT, 'grupper', -1)
    expect(synligeModuler(opp)).toEqual(['viktig_nytt', 'nanomeldinger', 'grupper', 'aktuelt', 'fagsider', ...REGISTRERT_PAA])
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
