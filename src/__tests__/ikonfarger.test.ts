/**
 * Ikoner som står ved siden av hverandre, i samme meny, fanerad eller liste,
 * har hver sin hovedfarge, så de skilles på fargen og ikke bare på formen
 * (docs/designsystem.md, «Ikoner»; Peder 8.12.2026, #796). Her står gruppene
 * appen har som data; hovedmenyen, kontomenyen og handlingene på en bruker
 * sjekkes der de vises (toppmeny.test.tsx og konto.test.tsx).
 */
import { describe, expect, it } from 'vitest'
import type { Rute } from '../domain/rute'
import type { Stoffregister } from '../domain/stoffregister'
import { ADMINVALG } from '../components/konto/adminvisning'
import { BRUKERROLLER } from '../components/konto/brukerroller'
import { fagmeny } from '../components/meny/fagmeny'
import { kinetikkikon } from '../components/stoffside/panelvisning'
import { GRENSEKORT } from '../kjoreevne/fasteGrenser'
import { VARSELKORT } from '../kjoreevne/varseltrekant'
import { erStandardmodul, FORSIDEMODULER, MODULREKKEFOLGE } from '../forside/moduler'
import { KALENDERFANEDEFINISJONER } from '../personal/faner'
import { forventHverSinFarge, hovedfarge } from './hjelp/ikonfarger'

const FAG = fagmeny({
  register: { kategorier: [], stoffer: [], menystoff: () => undefined } as unknown as Stoffregister,
  favoritter: null,
  verktoy: [],
  visUnderkategorier: false,
  settVisUnderkategorier: () => undefined,
  rute: { side: 'forside' } as Rute,
})

const GRUPPER: Record<string, readonly string[]> = {
  'Fag': FAG.undermeny!.avsnitt.flatMap((a) => a.punkter.map((p) => p.ikon!)),
  'Administrasjon': ADMINVALG.map((v) => v.ikon),
  'Brukerrollene': BRUKERROLLER.map((r) => r.ikon),
  'Påvirkning av kjøreevne': [GRENSEKORT, 'Førerkortvurdering', VARSELKORT].map(kinetikkikon),
  'Kalenderfanene': KALENDERFANEDEFINISJONER.map((f) => f.ikon),
  'Forsidens standardpaneler': MODULREKKEFOLGE.filter(erStandardmodul).map((m) => FORSIDEMODULER[m].ikon),
}

describe('ikonene som står sammen', () => {
  it.each(Object.entries(GRUPPER))('%s har ulike ikoner med hver sin hovedfarge', (_, ikoner) => forventHverSinFarge(ikoner))

  it('finner kroppen, og hopper over grå flater og strek', () => {
    expect(hovedfarge('kalender')).toBe('danger')
    expect(hovedfarge('keys')).toBe('signal')
    expect(hovedfarge('aktiviteter')).toBe('signal')
    expect(hovedfarge('lock')).toBeUndefined()
  })
})
