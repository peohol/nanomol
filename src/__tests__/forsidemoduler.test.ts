/**
 * Brukerens oppsett av panelene på forsiden (`src/forside/moduler.ts`): det
 * lagrede leses slik at ukjente og manglende paneler aldri velter forsiden,
 * og endringene på forsiden (dra, ta bort, legg til) er rene funksjoner.
 */
import { describe, expect, it } from 'vitest'
import {
  erStandard,
  erStandardmodul,
  flyttTil,
  FORSIDEMODULER,
  gjenopprettStandard,
  INNEBYGDE_MODULER,
  kolonnene,
  leggTil,
  lesOppsett,
  MODULREKKEFOLGE,
  skjul,
  skjulteModuler,
  STANDARDOPPSETT,
  synligeModuler,
  type Forsidemodul,
  type Forsideoppsett,
} from '../forside/moduler'
import { REGISTRERTE_MODULER } from '../forside/registrerte'
import { STANDARDKOLONNER } from '../forside/standard'

/**
 * Panelene eierprosjektene har registrert med en funksjon som er framme i
 * standarden (#599). De er på når de er nye for brukeren.
 */
const REGISTRERT_PAA = (Object.keys(REGISTRERTE_MODULER) as Forsidemodul[]).filter(erStandardmodul)
/** Panelene som vises i oppsettet, i rekkefølgen i lista (ikke kolonnevis). */
const vist = (o: Forsideoppsett) => o.filter((v) => v.synlig).map((v) => v.modul)
/** Den som ikke har panelene som hører til en funksjon, som personalpanelene. */
const utenFunksjoner = (m: Forsidemodul) => FORSIDEMODULER[m].funksjon === undefined

/** Standarden med to paneler til i venstre kolonne, så det er noe å flytte mellom. */
const FLERE = leggTil(leggTil(STANDARDOPPSETT, 'grupper', 'venstre'), 'fagsider', 'venstre')

describe('Forsideoppsett', () => {
  it('har standarden Peder satte (#1014): «Dagen i dag» til venstre, «Ukens aktiviteter» og «Nanomeldinger» til høyre, resten tatt bort', () => {
    expect(STANDARDKOLONNER).toEqual({ venstre: ['personal_dagen'], hoyre: ['personal_ukens_aktiviteter', 'nanomeldinger'] })
    expect(kolonnene(STANDARDOPPSETT)).toEqual(STANDARDKOLONNER)
    expect(vist(STANDARDOPPSETT)).toEqual(['personal_dagen', 'personal_ukens_aktiviteter', 'nanomeldinger'])
    expect(STANDARDOPPSETT.map((v) => v.modul)).toEqual(MODULREKKEFOLGE)
    expect(synligeModuler(STANDARDOPPSETT)).toEqual(['personal_dagen', 'personal_ukens_aktiviteter', 'nanomeldinger'])
    // Alt annet kan legges til med +.
    expect(skjulteModuler(STANDARDOPPSETT)).toEqual(MODULREKKEFOLGE.filter((m) => !erStandardmodul(m)))
    expect(skjulteModuler(STANDARDOPPSETT)).toContain('viktig_nytt')
    expect(erStandard(STANDARDOPPSETT)).toBe(true)
  })

  it('setter standarden i venstre kolonne når brukeren ikke har noen av panelene i den ene (#1014)', () => {
    // Uten personalpanelene: bare Nanomeldinger, til venstre, ikke ved siden av en tom kolonne.
    expect(kolonnene(STANDARDOPPSETT, utenFunksjoner)).toEqual({ venstre: ['nanomeldinger'], hoyre: [] })
    expect(erStandard(STANDARDOPPSETT, utenFunksjoner)).toBe(true)
    // Med panelene i begge kolonnene står de der standarden har dem.
    const utenUka = (m: Forsidemodul) => m !== 'personal_ukens_aktiviteter'
    expect(kolonnene(STANDARDOPPSETT, utenUka)).toEqual({ venstre: ['personal_dagen'], hoyre: ['nanomeldinger'] })
    // Det brukeren gjør etterpå, bygger på det hen ser.
    const lagtTil = leggTil(STANDARDOPPSETT, 'grupper', 'hoyre', utenFunksjoner)
    expect(kolonnene(lagtTil, utenFunksjoner)).toEqual({ venstre: ['nanomeldinger'], hoyre: ['grupper'] })
    expect(lagtTil.find((v) => v.modul === 'nanomeldinger')?.kolonne).toBe('venstre')
    // Får brukeren personalpanelene, står de i standardens kolonner; Nanomeldinger står der hen har den.
    expect(kolonnene(lagtTil)).toEqual({ venstre: ['personal_dagen', 'nanomeldinger'], hoyre: ['personal_ukens_aktiviteter', 'grupper'] })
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
    expect(REGISTRERT_PAA.length).toBeGreaterThan(0)
    expect(vist(oppsett)).toEqual(['fagsider', ...REGISTRERT_PAA.filter((m) => FORSIDEMODULER[m].funksjon)])
    const lagtTil = oppsett.filter((v) => !['fagsider', 'viktig_nytt'].includes(v.modul))
    expect(lagtTil.filter((v) => Object.hasOwn(INNEBYGDE_MODULER, v.modul)).every((v) => !v.synlig)).toBe(true)
    expect(lagtTil.map((v) => v.modul)).toEqual(MODULREKKEFOLGE.filter((m) => !['fagsider', 'viktig_nytt'].includes(m)))
  })

  it('leser kolonnen; et panel uten kolonne står i standardens kolonne, eller i den med færrest paneler (#978)', () => {
    // En kolonne med feil form er ingen kolonne.
    const ny = lesOppsett([
      { modul: 'grupper', synlig: true, kolonne: 'hoyre' },
      { modul: 'personal_dagen', synlig: true, kolonne: 'hoyre' },
      { modul: 'fagsider', synlig: true, kolonne: 'midten' },
    ])
    expect(ny.slice(0, 3)).toEqual([
      { modul: 'grupper', synlig: true, kolonne: 'hoyre' },
      { modul: 'personal_dagen', synlig: true, kolonne: 'hoyre' },
      { modul: 'fagsider', synlig: true },
    ])
    expect(kolonnene(ny)).toEqual({ venstre: ['fagsider'], hoyre: ['grupper', 'personal_dagen', 'personal_ukens_aktiviteter'] })
  })

  it('flytter et panel innen kolonnen og til den andre, og lar de andre gi plass (#978)', () => {
    const STANDARDOPPSETT = FLERE
    const { venstre, hoyre } = kolonnene(STANDARDOPPSETT)
    const [v0, v1, v2] = venstre
    // Ned i samme kolonne.
    const ned = flyttTil(STANDARDOPPSETT, v0!, 'venstre', 2)
    expect(kolonnene(ned).venstre.slice(0, 3)).toEqual([v1, v2, v0])
    expect(kolonnene(ned).hoyre).toEqual(hoyre)
    expect(kolonnene(flyttTil(ned, v0!, 'venstre', 0))).toEqual(kolonnene(STANDARDOPPSETT))
    // Til høyre for det øverste: øverst i den andre kolonnen. Den andre kolonnen står ellers som før.
    const over = flyttTil(STANDARDOPPSETT, v1!, 'hoyre', 0)
    expect(kolonnene(over)).toEqual({ venstre: venstre.filter((m) => m !== v1), hoyre: [v1, ...hoyre] })
    // Samme plass, eller et panel som ikke vises: uendret.
    expect(flyttTil(STANDARDOPPSETT, v1!, 'venstre', 1)).toBe(STANDARDOPPSETT)
    expect(flyttTil(STANDARDOPPSETT, 'favoritter', 'venstre', 0)).toBe(STANDARDOPPSETT)
    // Utenfor kolonnen gir den ytterste plassen.
    expect(kolonnene(flyttTil(STANDARDOPPSETT, v0!, 'hoyre', 99)).hoyre.at(-1)).toBe(v0)
    expect(flyttTil(STANDARDOPPSETT, v0!, 'venstre', -5)).toBe(STANDARDOPPSETT)
    // Til en tom kolonne.
    const alleTilVenstre = hoyre.reduce<Forsideoppsett>((o, m) => flyttTil(o, m, 'venstre', 99), STANDARDOPPSETT)
    expect(kolonnene(alleTilVenstre).hoyre).toEqual([])
    expect(kolonnene(flyttTil(alleTilVenstre, v0!, 'hoyre', 0)).hoyre).toEqual([v0])
  })

  it('lar panelene brukeren ikke har, stå der de sto når et panel dras', () => {
    const STANDARDOPPSETT = FLERE
    const [forste, andre] = kolonnene(STANDARDOPPSETT).venstre
    const tilgang = (m: string) => m !== andre
    const nytt = flyttTil(STANDARDOPPSETT, forste!, 'venstre', 1, tilgang)
    expect(kolonnene(nytt, tilgang).venstre.slice(0, 2)).toEqual([kolonnene(STANDARDOPPSETT, tilgang).venstre[1], forste])
    // Panelet brukeren ikke har, er urørt, og står i samme rekkefølge blant de andre.
    expect(nytt.find((v) => v.modul === andre)).toBe(STANDARDOPPSETT.find((v) => v.modul === andre))
    const uten = (o: Forsideoppsett) => o.map((v) => v.modul).filter((m) => m !== forste)
    expect(uten(nytt)).toEqual(uten(STANDARDOPPSETT))
  })

  it('tar bort og legger til paneler uten at de andre flytter seg (#978)', () => {
    const { venstre, hoyre } = kolonnene(STANDARDOPPSETT)
    // Tatt bort: de andre står i sine kolonner, og panelet kan legges til.
    const uten = skjul(STANDARDOPPSETT, venstre[0]!)
    expect(kolonnene(uten)).toEqual({ venstre: venstre.slice(1), hoyre })
    expect(skjulteModuler(uten)).toContain(venstre[0])
    expect(erStandard(uten)).toBe(false)
    // Lagt til: nederst i kolonnen det legges i.
    const igjen = leggTil(uten, venstre[0]!, 'hoyre')
    expect(kolonnene(igjen)).toEqual({ venstre: venstre.slice(1), hoyre: [...hoyre, venstre[0]] })
    expect(skjulteModuler(igjen)).not.toContain(venstre[0])
    const valgfritt = leggTil(STANDARDOPPSETT, 'oppgaver', 'venstre')
    expect(kolonnene(valgfritt)).toEqual({ venstre: [...venstre, 'oppgaver'], hoyre })
    // Et panel brukeren ikke har, legges ikke til.
    expect(leggTil(STANDARDOPPSETT, 'oppgaver', 'venstre', (m) => m !== 'oppgaver')).toBe(STANDARDOPPSETT)
    // Standarden gjenopprettes.
    expect(gjenopprettStandard(igjen)).toBe(STANDARDOPPSETT)
    expect(erStandard(STANDARDOPPSETT)).toBe(true)
  })

  it('regner et oppsett der bare kolonnene er skrevet inn, som standarden', () => {
    const skrevet = skjul(STANDARDOPPSETT, 'oppgaver')
    expect(skrevet).not.toBe(STANDARDOPPSETT)
    expect(erStandard(skrevet)).toBe(true)
  })

  it('har registrerte paneler med eget navn og innhold, etter forsidens egne (#599)', () => {
    const registrerte = Object.entries(REGISTRERTE_MODULER) as [string, { innhold?: unknown }][]
    for (const [modul, definisjon] of registrerte) {
      expect(Object.hasOwn(INNEBYGDE_MODULER, modul), modul).toBe(false)
      expect(typeof definisjon.innhold, modul).toBe('function')
    }
    const iRekkefolge = [...Object.keys(INNEBYGDE_MODULER), ...registrerte.map(([m]) => m)] as Forsidemodul[]
    // Standardens paneler først, kolonne for kolonne, så de andre slik de er ført opp.
    expect(MODULREKKEFOLGE).toEqual([...STANDARDKOLONNER.venstre, ...STANDARDKOLONNER.hoyre, ...iRekkefolge.filter((m) => !erStandardmodul(m))])
    // Forsidens egne paneler finnes for alle og viser innholdet selv.
    for (const definisjon of Object.values(INNEBYGDE_MODULER)) expect(definisjon).not.toHaveProperty('funksjon')
  })

  it('setter et panel som erstatter eldre paneler, der det første av dem som var framme stod (#1007)', () => {
    const nytt = 'personal_ukens_aktiviteter' as Forsidemodul
    const [gammel1, gammel2] = FORSIDEMODULER[nytt].erstatter ?? []
    expect([gammel1, gammel2]).toEqual(['personal_mine_vakter', 'personal_aktiviteter'])
    const lagret = (a: boolean, b: boolean) => [
      { modul: 'grupper', synlig: true, kolonne: 'venstre' },
      { modul: gammel1, synlig: a, kolonne: 'hoyre' },
      { modul: 'fagsider', synlig: true, kolonne: 'hoyre' },
      { modul: gammel2, synlig: b, kolonne: 'venstre' },
    ]
    // Panelene fra det lagrede (uten paneler som er innført for alle siden).
    const fra = (o: Forsideoppsett) => o.filter((v) => ['grupper', 'fagsider', nytt].includes(v.modul))
    // Det andre var framme: panelet tar plassen og kolonnen dets, og de andre står der de stod.
    expect(fra(lesOppsett(lagret(false, true)))).toEqual([
      { modul: 'grupper', synlig: true, kolonne: 'venstre' },
      { modul: 'fagsider', synlig: true, kolonne: 'hoyre' },
      { modul: nytt, synlig: true, kolonne: 'venstre' },
    ])
    // Begge framme: plassen til det første.
    expect(fra(lesOppsett(lagret(true, true)))).toEqual([
      { modul: 'grupper', synlig: true, kolonne: 'venstre' },
      { modul: nytt, synlig: true, kolonne: 'hoyre' },
      { modul: 'fagsider', synlig: true, kolonne: 'hoyre' },
    ])
    // Begge tatt bort: panelet er skjult.
    const skjult = lesOppsett(lagret(false, false))
    expect(skjult.find((v) => v.modul === nytt)).toEqual({ modul: nytt, synlig: false, kolonne: 'hoyre' })
    // Aldri to: står panelet alt i det lagrede, gjelder valget for det, og de gamle hoppes over.
    const flyttet = lesOppsett([...lagret(true, true), { modul: nytt, synlig: false }])
    expect(flyttet.filter((v) => v.modul === nytt)).toEqual([{ modul: nytt, synlig: false }])
    for (const o of [skjult, flyttet]) {
      expect(o.map((v) => v.modul)).not.toContain(gammel1)
      expect(new Set(o.map((v) => v.modul)).size).toBe(o.length)
    }
    // Et gammelt panel uten valg var framme som standard.
    expect(lesOppsett([{ modul: gammel2, synlig: false }]).find((v) => v.modul === nytt)?.synlig).toBe(true)
  })
})
