// @vitest-environment jsdom
/**
 * «Datakilder» slik systemarkitektene ser det: ett kort per kilde med navnet,
 * statusen, siste vellykkede henting og «Hent på nytt», og ved feil én
 * anbefalt handling, med «Kopier prompt til kodeagent» når en kodeagent
 * anbefales. Ingenting annet vises. CPIC og ClinPGx er tatt ut (#554).
 * Databasen er erstattet med en falsk leser.
 */
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { Datakilder } from '../components/konto/Datakilder'
import type { Datakildeleser, Datakildestatus, Hentingssvar, Kjoring } from '../datakilder/status'
import { tidspunkt } from '../faginnhold/historikk'

beforeAll(() => {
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
  vi.useRealTimers()
})

const timerSiden = (timer: number) => new Date(Date.now() - timer * 60 * 60 * 1000).toISOString()

function kjoring(kilde: Kjoring['kilde'], id: number, status: Kjoring['status'], startet: string, ekstra: Partial<Kjoring> = {}): Kjoring {
  return {
    kilde, id, status, utlost_av: 'cron', startet_kl: startet, avsluttet_kl: startet, versjon: '2', feil: null,
    endringer: { klinisk: 1, metadata: 1, grunnlag: 0 },
    ...ekstra,
  }
}

/** Alle fire i orden; `ekstra` kommer i tillegg, nyere enn de andre. */
function statusMed(...ekstra: Kjoring[]): Datakildestatus {
  return {
    kjoringer: [
      kjoring('fest', 1, 'fullfort', timerSiden(5), { versjon: '2026-09-08T03:09:06', rader: { nye: 3, endrede: 12, utgatte: 1 } }),
      kjoring('pubchem', 1, 'fullfort', timerSiden(5), { uavklarte: ['desmetylklomipramin'], merknader: ['En merknad'] }),
      kjoring('farmakologiportalen', 1, 'fullfort', timerSiden(5)),
      kjoring('cypinfo', 1, 'fullfort', timerSiden(5)),
      ...ekstra,
    ],
    endringer: [
      {
        id: 3, kilde: 'cypinfo', synk_id: 1, type: 'anbefaling', objekt_id: 'a1', kontekst: null, art: 'endret',
        niva: 'klinisk', etikett: 'sertralin · CYP2C19 Redusert enzymaktivitet', felt: ['avsnitt'],
        foer: { avsnitt: 'Gammel anbefaling' }, etter: { avsnitt: 'Ny anbefaling' }, spor: {}, registrert_kl: timerSiden(5),
      },
    ],
  }
}

type Falsk = Datakildeleser & { status: ReturnType<typeof vi.fn>; hentNa: ReturnType<typeof vi.fn> }

function falskLeser(...statuser: Datakildestatus[]): Falsk {
  let nr = 0
  return {
    status: vi.fn(async () => statuser[Math.min(nr++, statuser.length - 1)]!),
    hentNa: vi.fn(async (): Promise<Hentingssvar> => ({ status: 'uendret' })),
  }
}

const kort = (navn: string) => screen.findByRole('region', { name: navn })
const statusIKort = (region: HTMLElement) => within(region).getByRole('status').textContent

describe('kortene', () => {
  it('viser bare navnet, statusen, siste vellykkede henting og «Hent på nytt» når alt er i orden', async () => {
    const status = statusMed()
    render(<Datakilder apen onLukk={() => {}} leser={falskLeser(status)} />)
    const fest = await kort('FEST')
    expect(screen.getAllByRole('region').map((r) => r.getAttribute('aria-labelledby'))).toEqual([
      'datakilde-fest',
      'datakilde-pubchem',
      'datakilde-farmakologiportalen',
      'datakilde-cypinfo',
    ])
    expect(statusIKort(fest)).toBe('I orden')
    expect(fest.textContent).toBe(`FESTI ordenSiste vellykkede henting${tidspunkt(status.kjoringer[0]!.startet_kl)}Hent på nytt`)
    expect(within(fest).getAllByRole('button').map((b) => b.textContent)).toEqual(['Hent på nytt'])

    // Ingen endringer, kjøringer, versjoner, merknader, valg eller forklaringer.
    const lag = screen.getByRole('dialog', { name: 'Datakilder' })
    expect(lag.textContent).not.toMatch(/sertralin|Uttrekk fra DMP|Parserversjon|Til vurdering|desmetylklomipramin|merknad|Nattlig|Kliniske|metadata|ClinPGx|CPIC/i)
    expect(within(lag).queryByRole('checkbox')).toBeNull()
    expect(within(lag).queryByRole('table')).toBeNull()
    expect(lag.querySelector('details')).toBeNull()
    expect(lag.querySelector('[title]')).toBeNull()
  })

  it('sier «Aldri» uten vellykket henting, «Ukjent» uten kjøringer, og «Henter …» mens den planlagte jobben går', async () => {
    const status: Datakildestatus = {
      kjoringer: [
        kjoring('fest', 1, 'feilet', timerSiden(2), { feil: 'FEST svarte 503 Service Unavailable' }),
        kjoring('cypinfo', 1, 'pagar', new Date().toISOString(), { avsluttet_kl: null }),
      ],
      endringer: [],
    }
    render(<Datakilder apen onLukk={() => {}} leser={falskLeser(status)} />)
    const fest = await kort('FEST')
    expect(statusIKort(fest)).toBe('Feil')
    expect(within(fest).getByText('Aldri')).toBeTruthy()
    const pubchem = screen.getByRole('region', { name: 'PubChem' })
    expect(statusIKort(pubchem)).toBe('Ukjent')
    expect(within(pubchem).getByText('Aldri')).toBeTruthy()
    const cypinfo = screen.getByRole('region', { name: 'CYPinfo' })
    expect(statusIKort(cypinfo)).toBe('Henter …')
    expect(within(cypinfo).getByRole('button', { name: 'Hent på nytt' })).toHaveProperty('disabled', true)
    expect(within(fest).getByRole('button', { name: 'Hent på nytt' })).toHaveProperty('disabled', false)
  })

  it('sier «Ukjent» om alle kildene når statusen ikke kan leses, og prøver igjen til den kan', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    let nede = true
    const leser: Datakildeleser = {
      status: vi.fn(async () => (nede ? Promise.reject(new Error('nede')) : statusMed())),
      hentNa: vi.fn(),
    }
    render(<Datakilder apen onLukk={() => {}} leser={leser} />)
    const fest = await kort('FEST')
    expect(statusIKort(fest)).toBe('Ukjent')
    expect(within(fest).getAllByText('Ukjent')).toHaveLength(2)
    expect(within(fest).queryByText(/Prøv|kodeagent/)).toBeNull()
    nede = false
    // Effektene etter den feilede lesingen er på plass før klokka går.
    await act(async () => {})
    await act(async () => {
      vi.advanceTimersByTime(16_000)
    })
    await waitFor(() => expect(statusIKort(fest)).toBe('I orden'))
    expect(leser.status).toHaveBeenCalledTimes(2)
    // Når alt er i orden, leses ikke statusen mer.
    await act(async () => {
      vi.advanceTimersByTime(60_000)
    })
    expect(leser.status).toHaveBeenCalledTimes(2)
  })
})

describe('anbefalingen ved feil', () => {
  it('anbefaler en ny henting ved en forbigående feil, med «Hent på nytt» som hovedknapp og uten prompt', async () => {
    render(
      <Datakilder apen onLukk={() => {}} leser={falskLeser(statusMed(kjoring('cypinfo', 2, 'feilet', timerSiden(1), { feil: 'CYPinfo svarte 503 for /legemidler.' })))} />,
    )
    const cypinfo = await kort('CYPinfo')
    expect(statusIKort(cypinfo)).toBe('Feil')
    expect(within(cypinfo).getByText('Prøv å hente på nytt.')).toBeTruthy()
    expect(within(cypinfo).getByRole('button', { name: 'Hent på nytt' }).className).toContain('knapp--primary')
    expect(within(cypinfo).queryByRole('button', { name: /Kopier prompt/ })).toBeNull()
    // Feilteksten står ikke i kortet.
    expect(cypinfo.textContent).not.toContain('503')
  })

  it('anbefaler en kodeagent og kopierer prompten direkte, med en diskret kvittering', async () => {
    const feil = 'Strukturkontrollen stoppet FEST-uttrekket: bare 0 % av merkevarene har varenavn. apikey=hemmelig123'
    const skriv = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: skriv }, configurable: true })
    render(<Datakilder apen onLukk={() => {}} leser={falskLeser(statusMed(kjoring('fest', 2, 'feilet', timerSiden(1), { feil })))} />)
    const fest = await kort('FEST')
    expect(within(fest).getByText('Be en kodeagent om å rette feilen.')).toBeTruthy()
    expect(within(fest).getByRole('button', { name: 'Hent på nytt' }).className).toContain('knapp--kant')
    expect(fest.textContent).not.toContain('Strukturkontrollen')

    await userEvent.click(within(fest).getByRole('button', { name: 'Kopier prompt til kodeagent' }))
    expect(skriv).toHaveBeenCalledTimes(1)
    const prompt = (skriv.mock.calls[0] as unknown as [string])[0]
    expect(prompt).toContain('peohol/nanomol')
    expect(prompt).toContain('Datakilden FEST')
    expect(prompt).toContain('Strukturkontrollen stoppet FEST-uttrekket')
    expect(prompt).not.toContain('hemmelig123')
    expect(within(fest).getByRole('button', { name: 'Prompt kopiert' })).toBeTruthy()
  })

  it('kvitteringen forsvinner av seg selv', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn(async () => {}) }, configurable: true })
    render(<Datakilder apen onLukk={() => {}} leser={falskLeser(statusMed(kjoring('pubchem', 2, 'feilet', timerSiden(1), { feil: 'Ny form' })))} />)
    const pubchem = await kort('PubChem')
    await userEvent.click(within(pubchem).getByRole('button', { name: 'Kopier prompt til kodeagent' }))
    expect(within(pubchem).getByRole('button', { name: 'Prompt kopiert' })).toBeTruthy()
    await act(async () => {
      vi.advanceTimersByTime(3000)
    })
    expect(within(pubchem).getByRole('button', { name: 'Kopier prompt til kodeagent' })).toBeTruthy()
  })
})

describe('manuell henting', () => {
  it('sperrer knappen og viser «Henter …» mens hentingen pågår, og oppdaterer kortet når den lyktes', async () => {
    const for_ = statusMed(kjoring('cypinfo', 2, 'feilet', timerSiden(1), { feil: 'CYPinfo svarte 503' }))
    const ny = new Date().toISOString()
    const etter = statusMed(kjoring('cypinfo', 2, 'feilet', timerSiden(1), { feil: 'CYPinfo svarte 503' }), kjoring('cypinfo', 3, 'fullfort', ny, { utlost_av: 'manuell' }))
    const leser = falskLeser(for_, etter)
    let ferdig: (svar: Hentingssvar) => void = () => {}
    leser.hentNa.mockImplementation(() => new Promise<Hentingssvar>((r) => (ferdig = r)))
    render(<Datakilder apen onLukk={() => {}} leser={leser} />)
    const cypinfo = await kort('CYPinfo')
    const forrigeTid = tidspunkt(for_.kjoringer[3]!.startet_kl)
    expect(within(cypinfo).getByText(forrigeTid)).toBeTruthy()

    await userEvent.click(within(cypinfo).getByRole('button', { name: 'Hent på nytt' }))
    expect(leser.hentNa).toHaveBeenCalledWith('cypinfo')
    expect(statusIKort(cypinfo)).toBe('Henter …')
    expect(within(cypinfo).getByRole('button', { name: 'Hent på nytt' })).toHaveProperty('disabled', true)
    expect(within(cypinfo).queryByText('Prøv å hente på nytt.')).toBeNull()
    // Bare den aktuelle kilden er sperret.
    expect(within(screen.getByRole('region', { name: 'FEST' })).getByRole('button', { name: 'Hent på nytt' })).toHaveProperty('disabled', false)

    await act(async () => ferdig({ status: 'fullfort' }))
    await waitFor(() => expect(statusIKort(cypinfo)).toBe('I orden'))
    expect(within(cypinfo).getByText(tidspunkt(ny))).toBeTruthy()
    expect(within(cypinfo).getByRole('button', { name: 'Hent på nytt' })).toHaveProperty('disabled', false)
    expect(leser.status).toHaveBeenCalledTimes(2)
  })

  it('viser feilen og anbefalingen etter en mislykket henting, uten å flytte siste vellykkede henting', async () => {
    const for_ = statusMed()
    const etter = statusMed(kjoring('pubchem', 2, 'feilet', new Date().toISOString(), { feil: 'PubChem ga ikke en egenskapstabell.', utlost_av: 'manuell' }))
    const leser = falskLeser(for_, etter)
    leser.hentNa.mockResolvedValue({ status: 'feilet', feil: 'PubChem ga ikke en egenskapstabell.' })
    render(<Datakilder apen onLukk={() => {}} leser={leser} />)
    const pubchem = await kort('PubChem')
    const vellykket = tidspunkt(for_.kjoringer[1]!.startet_kl)
    await userEvent.click(within(pubchem).getByRole('button', { name: 'Hent på nytt' }))
    await waitFor(() => expect(statusIKort(pubchem)).toBe('Feil'))
    expect(within(pubchem).getByText(vellykket)).toBeTruthy()
    expect(within(pubchem).getByText('Be en kodeagent om å rette feilen.')).toBeTruthy()
  })

  it('viser en henting serveren avviste før den ble logget, som en feil', async () => {
    const leser = falskLeser(statusMed())
    leser.hentNa.mockRejectedValue(new Error('Serveren svarte 502.'))
    render(<Datakilder apen onLukk={() => {}} leser={leser} />)
    const fest = await kort('FEST')
    await userEvent.click(within(fest).getByRole('button', { name: 'Hent på nytt' }))
    await waitFor(() => expect(statusIKort(fest)).toBe('Feil'))
    expect(within(fest).getByText('Prøv å hente på nytt.')).toBeTruthy()
  })

  it('leser statusen på nytt mens en planlagt henting pågår, til den er ferdig', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const pagar = statusMed(kjoring('farmakologiportalen', 2, 'pagar', new Date().toISOString(), { avsluttet_kl: null }))
    const ferdig = statusMed(kjoring('farmakologiportalen', 2, 'fullfort', new Date().toISOString()))
    const leser = falskLeser(pagar, ferdig)
    render(<Datakilder apen onLukk={() => {}} leser={leser} />)
    const fp = await kort('Farmakologiportalen')
    expect(statusIKort(fp)).toBe('Henter …')
    await act(async () => {})
    await act(async () => {
      vi.advanceTimersByTime(16_000)
    })
    await waitFor(() => expect(statusIKort(fp)).toBe('I orden'))
    expect(leser.status).toHaveBeenCalledTimes(2)
    await act(async () => {
      vi.advanceTimersByTime(60_000)
    })
    expect(leser.status).toHaveBeenCalledTimes(2)
  })

  it('fortsetter å følge en planlagt henting når en lesing feiler underveis', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const pagar = statusMed(kjoring('farmakologiportalen', 2, 'pagar', new Date().toISOString(), { avsluttet_kl: null }))
    const ferdig = statusMed(kjoring('farmakologiportalen', 2, 'fullfort', new Date().toISOString()))
    let nr = 0
    const leser: Datakildeleser = {
      status: vi.fn(async () => {
        nr += 1
        if (nr === 2) throw new Error('Nettverket er nede')
        return nr === 1 ? pagar : ferdig
      }),
      hentNa: vi.fn(),
    }
    render(<Datakilder apen onLukk={() => {}} leser={leser} />)
    const fp = await kort('Farmakologiportalen')
    expect(statusIKort(fp)).toBe('Henter …')
    await act(async () => {})
    await act(async () => {
      vi.advanceTimersByTime(16_000)
    })
    await waitFor(() => expect(statusIKort(fp)).toBe('Ukjent'))
    await act(async () => {})
    await act(async () => {
      vi.advanceTimersByTime(16_000)
    })
    await waitFor(() => expect(statusIKort(fp)).toBe('I orden'))
    expect(leser.status).toHaveBeenCalledTimes(3)
  })
})
