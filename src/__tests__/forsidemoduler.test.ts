/**
 * Brukerens oppsett av panelene på forsiden (`src/forside/moduler.ts`): det
 * lagrede leses slik at ukjente og manglende paneler aldri velter forsiden,
 * og endringene på forsiden (dra, ta bort, legg til) er rene funksjoner.
 */
import { describe, expect, it } from 'vitest'
import {
  erStandard,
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

/**
 * Panelene eierprosjektene har registrert med en funksjon og standard på
 * (#599). De står etter forsidens egne, og er på når de er nye for brukeren.
 */
const REGISTRERT_PAA = (Object.entries(REGISTRERTE_MODULER) as [string, { standard: boolean; funksjon?: string }][])
  .filter(([, d]) => d.standard)
  .map(([m]) => m)
/** Panelene som står først (`forst`), som «Dagen i dag». */
const FORST = MODULREKKEFOLGE.filter((m) => FORSIDEMODULER[m].forst)
/** Panelene som vises i oppsettet, i rekkefølgen i lista (ikke kolonnevis). */
const vist = (o: Forsideoppsett) => o.filter((v) => v.synlig).map((v) => v.modul)

describe('Forsideoppsett', () => {
  it('har de fem standardpanelene på og de valgfrie av, i fast rekkefølge, annethvert til venstre og høyre', () => {
    const rekke = [...FORST, ...['viktig_nytt', 'nanomeldinger', 'aktuelt', 'grupper', 'fagsider', ...REGISTRERT_PAA].filter((m) => !FORST.includes(m as Forsidemodul))]
    expect(vist(STANDARDOPPSETT)).toEqual(rekke)
    expect(STANDARDOPPSETT.map((v) => v.modul)).toEqual(MODULREKKEFOLGE)
    const { venstre, hoyre } = kolonnene(STANDARDOPPSETT)
    expect(venstre).toEqual(rekke.filter((_, i) => i % 2 === 0))
    expect(hoyre).toEqual(rekke.filter((_, i) => i % 2 === 1))
    expect(synligeModuler(STANDARDOPPSETT)).toEqual([...venstre, ...hoyre])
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
    expect(vist(oppsett)).toEqual(['fagsider', 'nanomeldinger', ...REGISTRERT_PAA.filter((m) => (REGISTRERTE_MODULER as Record<string, { funksjon?: string }>)[m]!.funksjon)])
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

  it('leser kolonnen, og setter det som står først, først i et oppsett fra før kolonnene (#978)', () => {
    const forst = FORST[0]
    if (!forst) return
    // Fra før: «Dagen i dag» stod i et eget felt øverst og står nå først, øverst til venstre.
    const eldre = lesOppsett([
      { modul: 'grupper', synlig: true },
      { modul: 'nanomeldinger', synlig: true },
      { modul: forst, synlig: true },
    ])
    expect(eldre.slice(0, 3).map((v) => v.modul)).toEqual([forst, 'grupper', 'nanomeldinger'])
    expect(kolonnene(eldre).venstre.slice(0, 2)).toEqual([forst, 'nanomeldinger'])
    expect(kolonnene(eldre).hoyre[0]).toBe('grupper')
    // Med kolonner står alt der brukeren satte det; en kolonne med feil form er ingen kolonne.
    const ny = lesOppsett([
      { modul: 'grupper', synlig: true, kolonne: 'hoyre' },
      { modul: forst, synlig: true, kolonne: 'hoyre' },
      { modul: 'nanomeldinger', synlig: true, kolonne: 'midten' },
    ])
    expect(ny.slice(0, 3)).toEqual([
      { modul: 'grupper', synlig: true, kolonne: 'hoyre' },
      { modul: forst, synlig: true, kolonne: 'hoyre' },
      { modul: 'nanomeldinger', synlig: true },
    ])
    expect(kolonnene(ny).venstre[0]).toBe('nanomeldinger')
    expect(kolonnene(ny).hoyre.slice(0, 2)).toEqual(['grupper', forst])
  })

  it('flytter et panel innen kolonnen og til den andre, og lar de andre gi plass (#978)', () => {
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
    expect(MODULREKKEFOLGE).toEqual([...iRekkefolge.filter((m) => FORSIDEMODULER[m].forst), ...iRekkefolge.filter((m) => !FORSIDEMODULER[m].forst)])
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
