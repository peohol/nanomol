/**
 * «Påvirkning av kjøreevne» (`src/kjoreevne/`): de faste grensene mot
 * forskriften, hvilke sider som viser hvilke grenser, og varseltrekanten slik
 * FEST oppgir den.
 *
 * Fasiten for tallene er tabellene fra Lovdata (`data/faste-grenser-lovdata.txt`),
 * skrevet ut av nettsiden uten om dataene i appen.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { FASTE_GRENSER, FORSKRIFT, GRENSEENHET } from '../data/faste-grenser'
import { visKonsentrasjon } from '../enheter/konsentrasjon'
import { konsentrasjonstekst } from '../faginnhold/riktekst'
import { FORBINDELSER } from '../kjemi/forbindelser'
import {
  FORSKRIFT_KILDE,
  GRENSEKORT_ID,
  grensekonsentrasjon,
  grenseoppsummering,
  grensereferanser,
  grenserFor,
  grensesoketekster,
  omregningstekster,
  utenEgenGrense,
  type Forskriftsgrense,
} from '../kjoreevne/fasteGrenser'
import { byggVarseltrekant, merketnavn, varseltrekantoppsummering, varseltrekantreferanser, varseltrekantsoketekster } from '../kjoreevne/varseltrekant'
import { samleVarseltrekant, type Preparatdetalj } from '../legemiddeldata/preparatmodell'

/** Tabellene i fasiten: rader med celler, under overskriften de står etter. */
function fasit(): Map<string, string[][]> {
  const tabeller = new Map<string, string[][]>()
  let rader: string[][] = []
  for (const linje of readFileSync(new URL('./data/faste-grenser-lovdata.txt', import.meta.url), 'utf8').split('\n')) {
    if (linje.startsWith('# ')) tabeller.set(linje.slice(2), (rader = []))
    else if (linje.includes(' | ') && !linje.startsWith('Stoff | ')) rader.push(linje.split(' | '))
  }
  return tabeller
}

describe('de faste grensene i dataene', () => {
  const tabeller = fasit()

  it('er forskriftens, tall for tall og i samme rekkefølge, med stjernen som «ikke fastsatt»', () => {
    const vedlegg = tabeller.get('Vedlegg I')!
    expect(vedlegg).toHaveLength(28)
    expect(FASTE_GRENSER.map((g) => [g.navn, g.straffbar ?? '*', g.promille05 ?? '*', g.promille12 ?? '*'])).toEqual(vedlegg)
    expect(GRENSEENHET).toBe('µmol/L')
  })

  it('har forskriftens omregningsfaktorer, og ingen andre', () => {
    for (const til of ['diazepam', 'morfin'] as const) {
      expect(FASTE_GRENSER.flatMap((g) => (g.omregning?.til === til ? [[g.navn, g.omregning.faktor]] : [])), til).toEqual(tabeller.get(`Vedlegg II ${til}`))
    }
  })

  it('øker fra nivå til nivå', () => {
    const tall = (v: string) => Number(v.replace(',', '.'))
    for (const g of FASTE_GRENSER) {
      const nivaer = [g.straffbar, g.promille05, g.promille12].flatMap((v) => (v === null ? [] : [tall(v)]))
      expect(nivaer, g.navn).toEqual([...nivaer].sort((a, b) => a - b))
      expect(nivaer.every((n) => n > 0), g.navn).toBe(true)
    }
  })

  it('peker på unike forbindelser, og bare stoffene uten fagside mangler i registeret', () => {
    expect(new Set(FASTE_GRENSER.map((g) => g.forbindelse)).size).toBe(28)
    expect(FASTE_GRENSER.filter((g) => !FORBINDELSER.finn(g.forbindelse)).map((g) => g.navn)).toEqual(['Bromazepam', 'Etizolam', 'Fenazepam', 'Lorazepam', 'Triazolam'])
  })
})

describe('grensene en side viser', () => {
  const vist = (stoff: string) => grenserFor(stoff).map((g) => [g.navn, g.relasjon])

  it('er stoffets egen først, så metabolittenes, med navnene deres', () => {
    expect(vist('thc')).toEqual([['THC', 'selve_stoffet']])
    expect(vist('diazepam')).toEqual([
      ['Diazepam', 'selve_stoffet'],
      ['Desmetyldiazepam', 'metabolitt'],
      ['Oksazepam', 'metabolitt'],
    ])
    expect(vist('kodein')).toEqual([['Morfin', 'metabolitt']])
    expect(vist('heroin')).toEqual([['Morfin', 'metabolitt']])
    expect(vist('lsd')).toEqual([['LSD', 'selve_stoffet']])
    expect(vist('citalopram')).toEqual([])
  })

  it('finnes for et stoff som ikke har fått forbindelsene sine ennå, etter nøkkelen', () => {
    expect(vist('lorazepam')).toEqual([['Lorazepam', 'selve_stoffet']])
  })

  it('sier at stoffet ikke har noen egen grense, når den gjelder en metabolitt', () => {
    expect(utenEgenGrense(grenserFor('kodein'), 'Kodein')).toBe('Forskriften har ingen egen grense for kodein. Grensen gjelder morfin, som er en metabolitt.')
    expect(utenEgenGrense(grenserFor('diazepam'), 'Diazepam')).toBeNull()
    expect(utenEgenGrense([], 'Citalopram')).toBeNull()
  })

  it('regnes om med molekylvekten til forbindelsen grensen gjelder', () => {
    const [morfin] = grenserFor('kodein')
    const k = grensekonsentrasjon(morfin!, 'straffbar')!
    expect(k).toEqual({ verdi: '0,030', enhet: 'µmol/L', forbindelse: 'morfin' })
    expect(visKonsentrasjon(k, 'nmol/L', null)).toMatchObject({ tekst: '30', omregnet: true })
    // 0,030 µmol/L × 285,34 g/mol = 8,56 µg/L.
    expect(visKonsentrasjon(k, 'µg/L', 285.34)).toMatchObject({ tekst: '8,6', omregnet: true })
    expect(visKonsentrasjon(k, 'µmol/L', 285.34)).toMatchObject({ tekst: '0,030', omregnet: false })
  })

  it('sier «ikke fastsatt» der forskriften har en stjerne, og fullblod ved tallene', () => {
    const lsd = grenserFor('lsd')
    expect(grensekonsentrasjon(lsd[0]!, 'promille05')).toBeNull()
    expect(grensesoketekster(lsd, null, konsentrasjonstekst).at(-1)).toMatchObject({
      detaljkort: GRENSEKORT_ID,
      tekst: 'LSD: 0,001 µmol/L · Ikke fastsatt · Ikke fastsatt',
    })
    expect(grenseoppsummering(lsd, konsentrasjonstekst)).toBe('Straffbarhetsgrense i fullblod: LSD 0,001 µmol/L')
  })

  it('står i søket på det redaksjonelle kortet når siden har et, uten overskriften to ganger', () => {
    const tekster = grensesoketekster(grenserFor('thc'), 'kort-1', konsentrasjonstekst)
    expect(tekster.map((t) => [t.detaljkort, t.felt])).toEqual([['kort-1', 'verdi']])
  })

  it('oppgir faktorene for stoffene siden viser', () => {
    expect(omregningstekster(grenserFor('diazepam'))).toEqual([
      'Omregningsfaktor til diazepam når flere benzodiazepiner og lignende summeres (vedlegg II): desmetyldiazepam 0,5 og oksazepam 0,33.',
    ])
    expect(omregningstekster(grenserFor('metadon'))).toEqual(['Omregningsfaktor til morfin når flere opioider summeres (vedlegg II): metadon 0,38.'])
    expect(omregningstekster(grenserFor('thc'))).toEqual([])
  })

  it('har forskriften som referanse, bare når siden viser en grense', () => {
    const { referanser, panelreferanser } = grensereferanser(grenserFor('thc'))
    expect(referanser).toMatchObject([{ id: FORSKRIFT_KILDE, lenke: FORSKRIFT.lenke, automatisk: { kilde: 'Lovdata' } }])
    expect(panelreferanser).toEqual({ kjoreevne: [FORSKRIFT_KILDE] })
    expect(grensereferanser([] as Forskriftsgrense[]).referanser).toEqual([])
  })
})

describe('varseltrekanten', () => {
  const visning = (...preparater: [navn: string, merke: boolean | null, kombinasjon?: string[]][]) =>
    byggVarseltrekant({
      preparater: new Map(preparater.map(([navn, varseltrekant, kombinasjon = []], i) => [String(i), { navn, varseltrekant, kombinasjon } as unknown as Preparatdetalj])),
    })

  it('skiller merket, uttrykkelig umerket og uten opplysning', () => {
    const v = visning(['Beta', true], ['Alfa', true], ['Gamma', false], ['Delta', null], ['Epsilon', null])!
    expect(v).toEqual({ merket: [{ navn: 'Alfa', kombinasjon: [] }, { navn: 'Beta', kombinasjon: [] }], umerket: ['Gamma'], ukjent: 2 })
    expect(varseltrekantoppsummering(v)).toBe('2 preparater merket med varseltrekant')
    expect(varseltrekantsoketekster(v).map((t) => t.tekst)).toEqual(['Varseltrekant', 'Alfa', 'Beta'])
  })

  it('vises ikke når ingen er merket, enten FEST sier nei eller ingenting', () => {
    expect(visning(['Alfa', false], ['Beta', null])).toBeNull()
    expect(visning()).toBeNull()
    expect(varseltrekantsoketekster(null)).toEqual([])
    expect(varseltrekantreferanser(null, null)).toEqual({ referanser: [] })
  })

  it('samler samme navn: ja vinner over nei, og nei over manglende opplysning', () => {
    expect(samleVarseltrekant(null, null)).toBeNull()
    expect(samleVarseltrekant(null, false)).toBe(false)
    expect(samleVarseltrekant(false, true)).toBe(true)
    expect(samleVarseltrekant(true, null)).toBe(true)
    expect(visning(['Alfa', null], ['ALFA', true], ['Beta', false])).toMatchObject({ merket: [{ navn: 'Alfa' }], umerket: ['Beta'], ukjent: 0 })
  })

  it('sier hva preparatet er kombinert med når bare kombinasjonen er merket', () => {
    const v = visning(['Paralgin forte', true, ['Paracetamol']], ['Alfa', true], ['Alfa', true, ['Koffein']])!
    expect(v.merket.map(merketnavn)).toEqual(['Alfa', 'Paralgin forte (med paracetamol)'])
  })
})
