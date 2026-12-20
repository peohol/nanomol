// @vitest-environment jsdom
/**
 * Rammen rundt fortolkningen av benzoylekgonin i urin i en nettleser i minnet
 * (#562), med en syntetisk katalogoppføring og den syntetiske modellen:
 * oppføringen, hentingen av modellen, enhetene, tastaturet og skjemaet tatt
 * vare på over en oppdatering. Resultatet prøves i `beUrinProfilSteg.test.tsx`.
 */
import { cleanup, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { beUrinBevaringsnavn } from '../components/fortolkning/BeUrinStep'
import type { BeUrinModellsvar } from '../domain/beUrinModell'
import { search } from '../domain/search'
import { tomBeUrinInndata } from '../domain/beUrinMotor'
import { LAGRINGSNOKKEL, glemBildet } from '../oppdatering/bevaring'
import { FORM1_AKTIVERT, PROFILMODELL } from '../domain/__tests__/hjelp/beUrinTestmodell'
import { initialState, reducer, stageOf } from '../state'
import { ANALYTT, KATALOG, forberedBeUrinDom, fyll, gruppe, visBeUrin } from './hjelp/beUrinvisning'

forberedBeUrinDom()

const MED_MODELL: BeUrinModellsvar = { fagmiljo: { id: 'a', navn: 'OUS Klinisk farmakologi' }, modell: PROFILMODELL }

const vis = (svar: BeUrinModellsvar | Error = MED_MODELL, kontekst: string | null = 'a') => visBeUrin(svar, kontekst)

describe('oppføringen', () => {
  it('åpner sin egen modul fra søket, også med «kokain»', () => {
    expect(search('kokain', KATALOG.fortolkninger).map((h) => h.analyte.visningsnavn)).toEqual(['Benzoylekgonin i urin'])
    const tilstand = reducer(initialState, { type: 'velg-analytt', analyte: ANALYTT })
    expect(stageOf(tilstand)).toBe('be_urin')
    expect(stageOf(reducer(tilstand, { type: 'tilbake' }))).toBe('search')
  })
})

describe('fortolkningsmodulen for benzoylekgonin i urin', () => {
  it('fortolker ingenting uten en modell i fagmiljøet', async () => {
    vis({ fagmiljo: { id: 'b', navn: 'Et annet fagmiljø' }, modell: null })
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      'Modellen for benzoylekgonin i urin er ikke satt opp i Et annet fagmiljø. Si fra til en systemarkitekt.',
    )
    expect(screen.queryByRole('textbox')).toBeNull()
  })

  it('fortolker ingenting med en ugyldig modell, og sier fra når den ikke kan hentes', async () => {
    vis({ ...MED_MODELL, modell: { ...PROFILMODELL, maleusikkerhet: { cv_benzoylekgonin: 0, cv_kreatinin: 0.05 } } })
    expect((await screen.findByRole('alert')).textContent).toMatch(/ikke gyldig og brukes ikke/)
    cleanup()
    vis(new Error('Nede.'))
    expect((await screen.findByRole('alert')).textContent).toBe('Fortolkningsreglene kunne ikke hentes. Nede.')
  })

  it('viser ingen enhet når modellen bruker laboratoriets egne enheter uten navn', async () => {
    vis({ ...MED_MODELL, modell: { ...PROFILMODELL, enheter: { benzoylekgonin: '', kreatinin: '', kvotient: '' } } })
    await screen.findByRole('group', { name: 'Forrige prøve' })
    expect(gruppe('Forrige prøve').getByLabelText('Benzoylekgonin')).toBeTruthy()
    expect(gruppe('Forrige prøve').getByLabelText('Kreatinin')).toBeTruthy()
    await fyll('Forrige prøve', '50', '2', '2026-01-01')
    expect(gruppe('Forrige prøve').getByRole('status').textContent).toBe('Kreatinin-normalisert konsentrasjon 25')
  })

  it('gjør ingenting på Enter eller mellomrom', async () => {
    const user = userEvent.setup()
    const skriv = vi.spyOn(navigator.clipboard ?? { writeText: async () => {} }, 'writeText')
    vis()
    await screen.findByRole('group', { name: 'Forrige prøve' })
    await fyll('Forrige prøve', '50', '2', '2026-01-01')
    await fyll('Denne prøven', '52,5', '2', '2026-01-04')
    const resultat = () => document.querySelector('.be-resultat')!.textContent
    const for_ = resultat()
    expect(for_).toMatch(/inntak/)
    gruppe('Denne prøven').getByLabelText(/^Kreatinin/).focus()
    await user.keyboard('{Enter} ')
    expect(skriv).not.toHaveBeenCalled()
    expect(resultat()).toBe(for_)
  })

  it('tar tilbake skjemaet etter en oppdatering bare med samme fagmiljø og modellversjon', async () => {
    const fylt = (be: string) => ({
      ...tomBeUrinInndata(PROFILMODELL),
      forrige: { benzoylekgonin: be, kreatinin: '2', dato: '2026-01-01' },
    })
    const bilde = (navn: string, be: string) =>
      sessionStorage.setItem(LAGRINGSNOKKEL, JSON.stringify({ tatt: Date.now(), verdier: { [navn]: fylt(be) }, rulling: [] }))
    const forsteFelt = async () =>
      ((await screen.findByRole('group', { name: 'Forrige prøve' })).querySelector('input') as HTMLInputElement).value

    // En annen modellversjon: de gamle verdiene fortolkes ikke med den nye modellen.
    bilde(beUrinBevaringsnavn('a', 'en-eldre-versjon'), '77')
    vis()
    expect(await forsteFelt()).toBe('')
    cleanup()
    glemBildet()

    bilde(beUrinBevaringsnavn('a', PROFILMODELL.versjon), '50')
    vis()
    expect(await forsteFelt()).toBe('50')
  })

  it('tar ikke med tidligere prøver som var slått av i et skjema fra før #576', async () => {
    const gammelt = {
      ...tomBeUrinInndata(PROFILMODELL),
      forrige: { benzoylekgonin: '50', kreatinin: '2', dato: '2026-01-01' },
      samletVurdering: false,
      tidligere: [{ benzoylekgonin: '26', kreatinin: '2', dato: '2025-12-31' }],
    }
    sessionStorage.setItem(
      LAGRINGSNOKKEL,
      JSON.stringify({ tatt: Date.now(), verdier: { [beUrinBevaringsnavn('a', PROFILMODELL.versjon)]: gammelt }, rulling: [] }),
    )
    vis()
    const forrige = await screen.findByRole('group', { name: 'Forrige prøve' })
    expect((forrige.querySelector('input') as HTMLInputElement).value).toBe('50')
    expect(screen.queryByRole('group', { name: /Tidligere prøve/ })).toBeNull()
  })

  it('fortolker ingenting med form-1-modellen fra #562, som ved en form appen ikke kjenner', async () => {
    vis({ ...MED_MODELL, modell: FORM1_AKTIVERT })
    const form1 = (await screen.findByRole('alert')).textContent
    expect(screen.queryByRole('group', { name: 'Forrige prøve' })).toBeNull()
    cleanup()
    vis({ ...MED_MODELL, modell: { ...PROFILMODELL, form: 3 } })
    expect((await screen.findByRole('alert')).textContent).toBe(form1)
  })
})
