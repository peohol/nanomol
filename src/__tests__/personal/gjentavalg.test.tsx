// @vitest-environment jsdom
/**
 * Den felles dialogen for gjentakelser (#701, A1, docs/personal-aktiviteter.md
 * §2.1 og §9.2): hurtigvalgene i «Gjenta», «Tilpasset gjentakelse» med
 * oppsummering og første datoer, at en ugyldig regel ikke kan lagres, og
 * valget mellom «Bare denne dagen», «Denne og alle fremtidige» og «Hele gjentakelsen».
 */
import { defaultRuleSet } from '@delt/personal/catalog'
import type { Gjentakelse } from '@delt/personal/gjentakelse'
import { calendarDayKind } from '@delt/personal/people'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { glemBildet, taBilde } from '../../oppdatering/bevaring'
import { medPekerhendelser, trykkPaaValg } from '../hjelp/pekerhendelser'
import { sporVedUtlasting } from '../hjelp/utlasting'
import { Gjentavelger } from '../../personal/gjentakelse/Gjentavalg'
import { Serievalg, serieforklaring } from '../../personal/gjentakelse/Serievalg'
import { forhandsvalg, regelFra, utkastFra, vurder, type Dagslag } from '../../personal/gjentakelse/utkast'

/** Standardkalenderen: mandag–fredag, fri på helligdagene. */
const REGLER = defaultRuleSet()
const KALENDER: Dagslag = (d) => calendarDayKind(d, REGLER)
/** Første juledag 2026, en fredag. */
const JULEDAG = '2026-12-25'

beforeAll(() => {
  medPekerhendelser()
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
})

afterEach(() => {
  cleanup()
  glemBildet()
  sessionStorage.clear()
})

describe('utkastet', () => {
  it('gir standardregelen og regelen tilbake uendret', () => {
    const regel: Gjentakelse = { frekvens: 'maned', intervall: 2, manedsvalg: 'ukedag', siste: true, slutt: { type: 'antall', antall: 4 } }
    expect(regelFra('2026-01-30', utkastFra('2026-01-30', regel))).toEqual(regel)
    expect(regelFra('2026-12-04', utkastFra('2026-12-04'))).toEqual({ frekvens: 'uke', intervall: 1, ukedager: [5], slutt: { type: 'aldri' } })
  })

  it('gir en feil for tomme og ugyldige felt, og ingen oppsummering', () => {
    const u = utkastFra('2026-12-04')
    expect(vurder('2026-12-04', { ...u, intervall: '' }).feil).toBe('Intervallet må være et helt tall fra 1 til 99.')
    expect(vurder('2026-12-04', { ...u, ukedager: [] }).feil).toBe('Velg minst én ukedag.')
    expect(vurder('2026-12-04', { ...u, slutt: 'antall', antall: '' }).feil).toBe('Antallet må være et helt tall fra 1 til 730.')
    expect(vurder('2026-12-04', { ...u, slutt: 'dato', sluttdato: '2026-12-01' }).feil).toBe('Sluttdatoen kan ikke være før startdatoen.')
    expect(vurder('2026-12-04', { ...u, intervall: '' }).oppsummering).toBeNull()
  })

  it('sier fra når starten ikke er en forekomst', () => {
    const v = vurder('2026-12-07', { ...utkastFra('2026-12-07'), ukedager: [3, 5] })
    expect(v.startenErIkkeMed).toBe(true)
    expect(v.forste).toEqual(['2026-12-09', '2026-12-11', '2026-12-16', '2026-12-18', '2026-12-23'])
  })

  it('for en gjentakende status bare regler som tar med startdatoen (#752); en felles aktivitet kan begynne senere', () => {
    const lordag = '2026-12-05'
    expect(forhandsvalg(lordag).map((v) => v.tekst)).toContain('Hver uke på mandag–fredag')
    expect(forhandsvalg(lordag, true).map((v) => v.tekst)).toEqual(['Gjentas ikke', 'Hver dag', 'Hver uke på lørdag', 'Hver måned den første lørdagen', 'Hvert år 5. desember'])
    expect(forhandsvalg('2026-12-07', true).map((v) => v.tekst)).toContain('Hver uke på mandag–fredag')
    const u = { ...utkastFra('2026-12-07'), ukedager: [3, 5] }
    expect(vurder('2026-12-07', u).feil).toBeNull()
    expect(vurder('2026-12-07', u, 5, true).feil).toBe('Regelen må ta med 07.12.2026, datoen den gjentas fra.')
  })

  it('har hurtigvalg som følger startdatoen', () => {
    expect(forhandsvalg('2026-01-29').map((v) => v.tekst)).toEqual([
      'Gjentas ikke',
      'Hver dag',
      'Hver uke på torsdag',
      'Hver måned den siste torsdagen',
      'Hvert år 29. januar',
      'Hver uke på mandag–fredag',
    ])
  })
})

describe('fridagene i utkastet (#1159)', () => {
  const fredager: Gjentakelse = { frekvens: 'uke', intervall: 1, ukedager: [5], slutt: { type: 'aldri' } }

  it('viser de første datoene uten fridagene gjentakelsen hopper over', () => {
    const v = vurder('2026-12-18', utkastFra('2026-12-18'), 5, true, KALENDER)
    expect(v.regel).toEqual(fredager)
    expect(v.forste).toEqual(['2026-12-18', '2027-01-08', '2027-01-15', '2027-01-22', '2027-01-29'])
    expect(v.feil).toBeNull()
    // Uten kalenderen (eller med «Også på fridager») står alle datoene regelen gir.
    expect(vurder('2026-12-18', { ...utkastFra('2026-12-18'), fridager: true }, 3, true, KALENDER).forste).toEqual(['2026-12-18', '2026-12-25', '2027-01-01'])
    expect(vurder('2026-12-18', utkastFra('2026-12-18'), 3).forste).toEqual(['2026-12-18', '2026-12-25', '2027-01-01'])
  })

  it('velger «Også på fridager» selv når starten er en fridag regelen ellers hopper over, til brukeren har valgt', () => {
    const u = utkastFra(JULEDAG)
    expect(regelFra(JULEDAG, u, KALENDER)).toEqual({ ...fredager, fridager: true })
    expect(vurder(JULEDAG, u, 5, true, KALENDER).feil).toBeNull()
    // Slått av: datoen statusen står på, er ikke med, og regelen kan ikke lagres for en status.
    const av = vurder(JULEDAG, { ...u, fridager: false }, 2, true, KALENDER)
    expect(av.regel).toEqual(fredager)
    expect(av.forste).toEqual(['2027-01-08', '2027-01-15'])
    expect(av.feil).toBe('Regelen må ta med 25.12.2026, datoen den gjentas fra.')
    // En lagret regel står som den er.
    expect(regelFra(JULEDAG, utkastFra(JULEDAG, fredager), KALENDER)).toEqual(fredager)
    expect(regelFra('2026-12-18', utkastFra('2026-12-18', { ...fredager, fridager: true }), KALENDER)).toEqual({ ...fredager, fridager: true })
  })

  it('«hver dag» gjelder alle dager og har ikke valget; en lørdag regelen selv peker på, står', () => {
    const lordag = '2026-12-19'
    expect(regelFra(lordag, { ...utkastFra(lordag), frekvens: 'dag', fridager: true }, KALENDER)).toEqual({ frekvens: 'dag', intervall: 1, slutt: { type: 'aldri' } })
    expect(vurder(lordag, { ...utkastFra(lordag), frekvens: 'dag' }, 3, true, KALENDER).forste).toEqual(['2026-12-19', '2026-12-20', '2026-12-21'])
    // Hver uke på lørdag: andre juledag hoppes over, lørdagene ellers står.
    expect(vurder(lordag, utkastFra(lordag), 3, true, KALENDER).forste).toEqual(['2026-12-19', '2027-01-02', '2027-01-09'])
    // Annenhver dag fra en lørdag: starten ville blitt hoppet over, så valget er på.
    expect(regelFra(lordag, { ...utkastFra(lordag), frekvens: 'dag', intervall: '2' }, KALENDER)).toEqual({ frekvens: 'dag', intervall: 2, fridager: true, slutt: { type: 'aldri' } })
  })

  it('har hurtigvalg som tar med en start på en fridag', () => {
    expect(forhandsvalg(JULEDAG, true, KALENDER).map((v) => v.tekst)).toEqual([
      'Gjentas ikke',
      'Hver dag',
      'Hver uke på fredag, også på fridager',
      'Hver måned den fjerde fredagen, også på fridager',
      'Hvert år 25. desember, også på fridager',
      'Hver uke på mandag–fredag, også på fridager',
    ])
    expect(forhandsvalg('2026-12-18', true, KALENDER).map((v) => v.tekst)).toEqual(forhandsvalg('2026-12-18', true).map((v) => v.tekst))
  })
})

function Prove({
  start = '2026-12-07',
  fra = null as Gjentakelse | null,
  onEndre = (_: Gjentakelse | null) => {},
  kreverStart = false,
  bekreftTastatur = false,
  dagslag = undefined as Dagslag | undefined,
}) {
  const [regel, settRegel] = useState<Gjentakelse | null>(fra)
  return (
    <Gjentavelger
      navn="prove"
      start={start}
      kreverStart={kreverStart}
      bekreftTastatur={bekreftTastatur}
      dagslag={dagslag}
      regel={regel}
      onEndre={(r) => {
        settRegel(r)
        onEndre(r)
      }}
    />
  )
}

describe('«Gjenta» og den tilpassede dialogen', () => {
  it('velger et hurtigvalg med tastaturet', async () => {
    const onEndre = vi.fn()
    render(<Prove onEndre={onEndre} />)
    const valg = screen.getByLabelText('Gjenta')
    expect((valg as HTMLSelectElement).value).toBe('ingen')
    await userEvent.selectOptions(valg, 'Hver uke på mandag')
    expect(onEndre).toHaveBeenLastCalledWith({ frekvens: 'uke', intervall: 1, ukedager: [1], slutt: { type: 'aldri' } })
  })

  describe('der valget lagres med en gang (statusboblen, #1110 A4-04)', () => {
    /** En lukket liste bytter valg for hver piltast: nettleseren sender tasten og så endringen. */
    const pil = (liste: HTMLElement, tast: string, verdi: string) => {
      fireEvent.keyDown(liste, { key: tast })
      fireEvent.change(liste, { target: { value: verdi } })
    }
    /** Verdiene i listen for «Hver dag» og «Hver uke på mandag» (`forhandsvalg`). */
    const [DAG, UKE] = ['valg-0', 'valg-1']
    const HVER_DAG = { frekvens: 'dag', intervall: 1, slutt: { type: 'aldri' } }
    const HVER_UKE = { frekvens: 'uke', intervall: 1, ukedager: [1], slutt: { type: 'aldri' } }

    it('piltastene lagrer ingenting: valget står ubekreftet til Enter', () => {
      const onEndre = vi.fn()
      render(<Prove onEndre={onEndre} bekreftTastatur />)
      const liste = screen.getByLabelText('Gjenta') as HTMLSelectElement
      pil(liste, 'ArrowDown', DAG)
      expect(liste.value).toBe(DAG)
      pil(liste, 'ArrowDown', UKE)
      expect(onEndre).not.toHaveBeenCalled()
      expect(liste.value).toBe(UKE)
      expect(screen.getByRole('button', { name: 'Lagre' })).toBeTruthy()
      fireEvent.keyDown(liste, { key: 'Enter' })
      expect(onEndre).toHaveBeenCalledTimes(1)
      expect(onEndre).toHaveBeenLastCalledWith(HVER_UKE)
      expect(screen.queryByRole('button', { name: 'Lagre' })).toBeNull()
    })

    it('«Lagre» bekrefter det tastaturet har bladd seg til, og å bla tilbake til det som gjelder, lagrer ingenting', async () => {
      const onEndre = vi.fn()
      render(<Prove onEndre={onEndre} bekreftTastatur />)
      const liste = screen.getByLabelText('Gjenta') as HTMLSelectElement
      // En bokstav som søker i listen, blar også.
      pil(liste, 'h', DAG)
      pil(liste, 'ArrowUp', 'ingen')
      expect(screen.queryByRole('button', { name: 'Lagre' })).toBeNull()
      fireEvent.keyDown(liste, { key: 'Enter' })
      expect(onEndre).not.toHaveBeenCalled()
      pil(liste, 'ArrowDown', DAG)
      await userEvent.click(screen.getByRole('button', { name: 'Lagre' }))
      expect(onEndre).toHaveBeenCalledTimes(1)
      expect(onEndre).toHaveBeenLastCalledWith(HVER_DAG)
    })

    it('pekeren, og Enter i den åpne listen, velger med en gang som før', async () => {
      const onEndre = vi.fn()
      render(<Prove onEndre={onEndre} bekreftTastatur />)
      const liste = screen.getByLabelText('Gjenta') as HTMLSelectElement
      await userEvent.selectOptions(liste, 'Hver dag')
      expect(onEndre).toHaveBeenLastCalledWith(HVER_DAG)
      // Etter piltaster i den åpne listen: Enter velger, og endringen kommer etter den.
      fireEvent.keyDown(liste, { key: 'ArrowDown' })
      pil(liste, 'Enter', UKE)
      expect(onEndre).toHaveBeenLastCalledWith(HVER_UKE)
      expect(screen.queryByRole('button', { name: 'Lagre' })).toBeNull()
    })

    it('«Tilpasset …» åpner dialogen først når det er bekreftet', () => {
      render(<Prove bekreftTastatur />)
      const liste = screen.getByLabelText('Gjenta') as HTMLSelectElement
      pil(liste, 'End', 'tilpasset')
      expect(screen.queryByRole('dialog')).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Velg' }))
      expect(screen.getByRole('dialog', { name: /Tilpasset gjentakelse/ })).toBeTruthy()
      expect(liste.value).toBe('ingen')
    })

    it('uten bekreftelse (skjemaet for en aktivitet, som lagres med egen knapp) følger valget piltastene', () => {
      const onEndre = vi.fn()
      render(<Prove onEndre={onEndre} />)
      pil(screen.getByLabelText('Gjenta'), 'ArrowDown', DAG)
      expect(onEndre).toHaveBeenLastCalledWith(HVER_DAG)
    })
  })

  it('lager en tilpasset regel med oppsummering og første datoer, og viser den som eget valg', async () => {
    const onEndre = vi.fn()
    render(<Prove onEndre={onEndre} />)
    await userEvent.selectOptions(screen.getByLabelText('Gjenta'), 'Tilpasset …')
    const dialog = screen.getByRole('dialog', { name: /Tilpasset gjentakelse/ })
    const d = within(dialog)
    await userEvent.click(d.getByRole('button', { name: 'onsdag' }))
    await userEvent.click(d.getByRole('button', { name: 'fredag' }))
    await userEvent.click(d.getByRole('button', { name: 'mandag' }))
    expect(d.getByText('Hver uke på onsdag og fredag')).toBeTruthy()
    // Både at dialogen er åpen og utkastet i den tas vare på ved en oppdatering av appen.
    const bevart = Object.entries(taBilde().verdier)
    expect(bevart.find(([n]) => n.endsWith('/tilpasset'))?.[1]).toBe(true)
    expect(bevart.some(([n, v]) => !n.endsWith('/tilpasset') && JSON.stringify(v).includes('"ukedager":[3,5]'))).toBe(true)
    expect(d.getByText('Første datoer: 9.12., 11.12., 16.12., 18.12., 23.12. …')).toBeTruthy()
    expect(d.getByText('07.12.2026 er ikke med, fordi den ikke følger regelen.')).toBeTruthy()
    await userEvent.click(d.getByRole('radio', { name: 'Etter et antall ganger' }))
    await userEvent.clear(d.getByLabelText('Antall ganger'))
    await userEvent.type(d.getByLabelText('Antall ganger'), '4')
    expect(d.getByText('Hver uke på onsdag og fredag, 4 ganger')).toBeTruthy()
    await userEvent.click(d.getByRole('button', { name: 'Ferdig' }))
    expect(onEndre).toHaveBeenLastCalledWith({ frekvens: 'uke', intervall: 1, ukedager: [3, 5], slutt: { type: 'antall', antall: 4 } })
    const valg = screen.getByLabelText('Gjenta') as HTMLSelectElement
    expect(valg.selectedOptions[0]!.textContent).toBe('Hver uke på onsdag og fredag, 4 ganger')
  })

  it('spør før fanen lukkes mens den tilpassede regelen er endret og ikke tatt i bruk, og ikke ellers (#941)', async () => {
    render(<Prove />)
    await userEvent.selectOptions(screen.getByLabelText('Gjenta'), 'Tilpasset …')
    const d = within(screen.getByRole('dialog', { name: /Tilpasset gjentakelse/ }))
    expect(sporVedUtlasting()).toBe(false)
    await userEvent.click(d.getByRole('button', { name: 'onsdag' }))
    expect(sporVedUtlasting()).toBe(true)
    await userEvent.click(d.getByRole('button', { name: 'Ferdig' }))
    expect(sporVedUtlasting()).toBe(false)
  })

  it('«Også på fridager»: datoene følger valget, og «hver dag» har det ikke (#1159)', async () => {
    const onEndre = vi.fn()
    render(<Prove start="2026-12-18" onEndre={onEndre} kreverStart dagslag={KALENDER} />)
    await userEvent.selectOptions(screen.getByLabelText('Gjenta'), 'Tilpasset …')
    const d = within(screen.getByRole('dialog', { name: /Tilpasset gjentakelse/ }))
    const valg = d.getByRole('checkbox', { name: 'Også på fridager' }) as HTMLInputElement
    expect(valg.checked).toBe(false)
    expect(d.getByText('Første datoer: 18.12., 8.1.2027, 15.1.2027, 22.1.2027, 29.1.2027 …')).toBeTruthy()
    await userEvent.click(valg)
    expect(d.getByText('Hver uke på fredag, også på fridager')).toBeTruthy()
    expect(d.getByText('Første datoer: 18.12., 25.12., 1.1.2027, 8.1.2027, 15.1.2027 …')).toBeTruthy()
    trykkPaaValg('dag')
    expect(d.queryByRole('checkbox', { name: 'Også på fridager' })).toBeNull()
    trykkPaaValg('uke')
    await userEvent.click(d.getByRole('button', { name: 'Ferdig' }))
    expect(onEndre).toHaveBeenLastCalledWith({ frekvens: 'uke', intervall: 1, ukedager: [5], fridager: true, slutt: { type: 'aldri' } })
    expect((screen.getByLabelText('Gjenta') as HTMLSelectElement).selectedOptions[0]!.textContent).toBe('Hver uke på fredag, også på fridager')
  })

  it('for en gjentakende status kan en tilpasset regel uten startdatoen ikke lagres (#752)', async () => {
    const onEndre = vi.fn()
    render(<Prove onEndre={onEndre} kreverStart />)
    await userEvent.selectOptions(screen.getByLabelText('Gjenta'), 'Tilpasset …')
    const d = within(screen.getByRole('dialog', { name: /Tilpasset gjentakelse/ }))
    await userEvent.click(d.getByRole('button', { name: 'onsdag' }))
    await userEvent.click(d.getByRole('button', { name: 'mandag' }))
    expect(d.getByRole('alert').textContent).toBe('Regelen må ta med 07.12.2026, datoen den gjentas fra.')
    expect((d.getByRole('button', { name: 'Ferdig' }) as HTMLButtonElement).disabled).toBe(true)
    await userEvent.click(d.getByRole('button', { name: 'mandag' }))
    await userEvent.click(d.getByRole('button', { name: 'Ferdig' }))
    expect(onEndre).toHaveBeenLastCalledWith({ frekvens: 'uke', intervall: 1, ukedager: [1, 3], slutt: { type: 'aldri' } })
  })

  it('kan ikke lagre en ugyldig regel', async () => {
    const onEndre = vi.fn()
    render(<Prove onEndre={onEndre} />)
    await userEvent.selectOptions(screen.getByLabelText('Gjenta'), 'Tilpasset …')
    const d = within(screen.getByRole('dialog'))
    await userEvent.click(d.getByRole('button', { name: 'mandag' }))
    expect(d.getByRole('alert').textContent).toBe('Velg minst én ukedag.')
    expect((d.getByRole('button', { name: 'Ferdig' }) as HTMLButtonElement).disabled).toBe(true)
    await userEvent.clear(d.getByLabelText('Intervall'))
    expect((d.getByRole('button', { name: 'Ferdig' }) as HTMLButtonElement).disabled).toBe(true)
    await userEvent.click(d.getByRole('button', { name: 'Avbryt' }))
    expect(onEndre).not.toHaveBeenCalled()
  })

  it('tilbyr bare «siste» for den femte ukedagen i måneden', async () => {
    render(<Prove start="2026-01-29" />)
    await userEvent.selectOptions(screen.getByLabelText('Gjenta'), 'Tilpasset …')
    const d = within(screen.getByRole('dialog'))
    expect(d.getByRole('slider', { name: 'Enhet' })).toBeTruthy()
    trykkPaaValg('måned')
    const valg = d.getByLabelText('Hvilken dag i måneden') as HTMLSelectElement
    expect([...valg.options].map((o) => o.textContent)).toEqual(['Hver måned den 29.', 'Hver måned den siste torsdagen'])
    await userEvent.selectOptions(valg, 'Hver måned den siste torsdagen')
    expect(d.getByText('Hver måned den siste torsdagen', { selector: 'p' })).toBeTruthy()
  })
})

describe('«Bare denne dagen», «Denne og alle fremtidige» eller «Hele gjentakelsen»', () => {
  it('viser bare valgene som er tillatt, og sier at tidligere datoer står', async () => {
    const onVelg = vi.fn()
    render(<Serievalg apen navn="prove" handling="endre" dato="2026-12-09" iDag="2026-12-04" tillatt={['bare_denne', 'fremtidige', 'hele']} onVelg={onVelg} onLukk={() => {}} />)
    const d = within(screen.getByRole('dialog', { name: /Endre gjentakelse/ }))
    expect(d.getAllByRole('radio').map((r) => r.parentElement!.textContent)).toEqual(['Bare denne dagen (09.12.2026)', 'Denne og alle fremtidige', 'Hele gjentakelsen'])
    await userEvent.click(d.getByLabelText('Hele gjentakelsen'))
    expect(d.getByText('Fra og med 04.12.2026. Tidligere datoer står som før.')).toBeTruthy()
    await userEvent.click(d.getByRole('button', { name: 'OK' }))
    expect(onVelg).toHaveBeenCalledWith('hele')
  })

  it('har bare «Bare denne dagen» når rettighetene ikke gir mer', async () => {
    const onVelg = vi.fn()
    render(<Serievalg apen navn="prove2" handling="slette" dato="2026-11-30" iDag="2026-12-04" tillatt={['bare_denne']} onVelg={onVelg} onLukk={() => {}} />)
    const d = within(screen.getByRole('dialog', { name: /Slette gjentakelse/ }))
    expect(d.getAllByRole('radio')).toHaveLength(1)
    await userEvent.click(d.getByRole('button', { name: 'OK' }))
    expect(onVelg).toHaveBeenCalledWith('bare_denne')
  })

  it('forklarer omfanget for en aktivitet: «Hele gjentakelsen» fra i dag, «Denne og alle fremtidige» fra datoen (§13)', () => {
    expect(serieforklaring('hele', '2026-12-04')).toBe('Fra og med 04.12.2026. Tidligere datoer står som før.')
    // «Denne og alle fremtidige» gjelder fra datoen forekomsten har, også en tidligere, så den trenger ingen forklaring.
    expect(serieforklaring('fremtidige', '2026-12-04')).toBeNull()
    expect(serieforklaring('bare_denne', '2026-12-04')).toBeNull()
    // Når en senere del har en annen eier, sier dialogen hvor langt valget gjelder (§2.1).
    expect(serieforklaring('fremtidige', '2026-12-04', '2026-12-20')).toBe('Gjelder til og med 20.12.2026: senere datoer har en annen eier.')
    expect(serieforklaring('hele', '2026-12-04', '2026-12-20')).toBe(
      'Fra og med 04.12.2026. Tidligere datoer står som før. Gjelder til og med 20.12.2026: senere datoer har en annen eier.',
    )
    expect(serieforklaring('bare_denne', '2026-12-04', '2026-12-20')).toBeNull()
  })
})
