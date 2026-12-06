// @vitest-environment jsdom
/**
 * Tilgangsnøklene i appen (#736, docs/tilgangsnokler.md): knappen på
 * innloggingssiden, «Tilgangsnøkler» i kontopanelet (legg til med fersk
 * innlogging, gi navn, fjern) og meldingene ved feil.
 *
 * Supabase er erstattet; databasen prøves i `tilgangsnokler.test.ts`, og
 * hele flyten mot ekte Auth og en virtuell nøkkel i
 * `src/__tests__/qa/tilgangsnokkelflyt.ts`.
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Tilgangsnokkel } from '../auth/tilgangsnokler'

const tilstand = vi.hoisted(() => ({
  modus: 'kode' as 'passord' | 'overgang' | 'kode',
  tilbys: true,
  kan: true,
  stotte: 'ja' as 'ja' | 'nettleser' | 'adresse',
  nokler: [] as Tilgangsnokkel[],
  loggInnMedTilgangsnokkel: vi.fn(async (_husk: boolean, _signal?: AbortSignal): Promise<string | null> => null),
  leggTil: vi.fn(async (): Promise<unknown> => 'fersk'),
  giNavn: vi.fn(async (_id: string, _navn: string): Promise<string | null> => null),
  fjern: vi.fn(async (_id: string): Promise<string | null> => null),
  bekreftMedKode: vi.fn(async (_epost: string, _kode: string): Promise<string | null> => null),
  sendEngangskode: vi.fn(async (_epost: string): Promise<string | null> => null),
}))

vi.mock('../auth/okt', () => ({
  useOkt: () => ({
    mangler: false,
    epost: 'peohol@ous-hf.no',
    sendEngangskode: vi.fn(async () => null),
    loggInnMedKode: vi.fn(async () => null),
    loggInn: vi.fn(async () => null),
  }),
}))
vi.mock('../auth/innloggingsmodus', () => ({ useInnloggingsmodus: () => tilstand.modus }))
vi.mock('../auth/api', async (original) => ({
  ...(await original<typeof import('../auth/api')>()),
  sendEngangskode: tilstand.sendEngangskode,
}))
vi.mock('../auth/tilgangsnokler', async (original) => ({
  ...(await original<typeof import('../auth/tilgangsnokler')>()),
  useTilbyrTilgangsnokkel: () => tilstand.tilbys,
  loggInnMedTilgangsnokkel: tilstand.loggInnMedTilgangsnokkel,
  kanBrukeTilgangsnokler: async () => tilstand.kan,
  nokkelstotte: () => tilstand.stotte,
  hentTilgangsnokler: async () => tilstand.nokler,
  leggTilTilgangsnokkel: tilstand.leggTil,
  giNokkelNavn: tilstand.giNavn,
  fjernTilgangsnokkel: tilstand.fjern,
  bekreftMedKode: tilstand.bekreftMedKode,
}))

const { Innlogging } = await import('../components/konto/Innlogging')
const { Tilgangsnokler, nokkelhistorikk } = await import('../components/konto/Tilgangsnokler')
const { NOKKELMELDING, nokkelfeil, rensNokkelnavn } = await import('../auth/tilgangsnokler')
const { erNokkeladresse } = await import('@delt/tilgangsnokkel')

const MOBIL: Tilgangsnokkel = { id: 'n1', friendly_name: 'Mobilen', created_at: '2026-12-01T08:00:00Z', last_used_at: '2026-12-05T08:00:00Z' }

beforeEach(() => {
  tilstand.modus = 'kode'
  tilstand.tilbys = true
  tilstand.kan = true
  tilstand.stotte = 'ja'
  tilstand.nokler = [MOBIL]
  for (const f of [tilstand.loggInnMedTilgangsnokkel, tilstand.leggTil, tilstand.giNavn, tilstand.fjern, tilstand.bekreftMedKode, tilstand.sendEngangskode]) {
    f.mockClear()
  }
})
afterEach(() => cleanup())

describe('innloggingssiden', () => {
  it('tilbyr tilgangsnøkkel ved siden av engangskoden, med «Hold meg innlogget» slik den er valgt', async () => {
    render(<Innlogging />)
    // Koden står først, og adressefeltet har markøren.
    expect(document.activeElement).toBe(screen.getByLabelText('E-postadresse'))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Hold meg innlogget på denne enheten' }))
    await userEvent.click(screen.getByRole('button', { name: 'Logg inn med tilgangsnøkkel' }))
    expect(tilstand.loggInnMedTilgangsnokkel).toHaveBeenCalledWith(true, expect.any(AbortSignal))
  })

  it('holder koden, passordet og «Hold meg innlogget» stille mens enheten spør, og avbryter forsøket når siden forsvinner', async () => {
    tilstand.modus = 'overgang'
    let svar: (melding: string | null) => void = () => undefined
    tilstand.loggInnMedTilgangsnokkel.mockImplementationOnce(() => new Promise((ok) => (svar = ok)))
    const { unmount } = render(<Innlogging />)
    await userEvent.click(screen.getByRole('button', { name: 'Logg inn med tilgangsnøkkel' }))
    const venter = screen.getByRole('button', { name: 'Venter på enheten …' }) as HTMLButtonElement
    expect(venter.disabled).toBe(true)
    for (const navn of ['Send engangskode', 'Logg inn med passord i stedet']) {
      expect((screen.getByRole('button', { name: navn }) as HTMLButtonElement).disabled, navn).toBe(true)
    }
    expect((screen.getByRole('checkbox', { name: 'Hold meg innlogget på denne enheten' }) as HTMLInputElement).disabled).toBe(true)
    expect((screen.getByLabelText('E-postadresse') as HTMLInputElement).readOnly).toBe(true)
    // Et forsinket svar etter at siden er borte, endrer ingenting.
    const signal = tilstand.loggInnMedTilgangsnokkel.mock.calls[0]![1]!
    unmount()
    expect(signal.aborted).toBe(true)
    svar(NOKKELMELDING.avbrutt)
  })

  it('slipper skjemaet igjen når enheten har svart', async () => {
    let svar: (melding: string | null) => void = () => undefined
    tilstand.loggInnMedTilgangsnokkel.mockImplementationOnce(() => new Promise((ok) => (svar = ok)))
    render(<Innlogging />)
    await userEvent.click(screen.getByRole('button', { name: 'Logg inn med tilgangsnøkkel' }))
    svar(NOKKELMELDING.avbrutt)
    await screen.findByRole('alert')
    expect((screen.getByRole('button', { name: 'Send engangskode' }) as HTMLButtonElement).disabled).toBe(false)
    expect((screen.getByRole('button', { name: 'Logg inn med tilgangsnøkkel' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('viser meldingen når nøkkelen ikke virket, og lar engangskoden stå', async () => {
    tilstand.loggInnMedTilgangsnokkel.mockResolvedValueOnce(NOKKELMELDING.ikkeForKontoen)
    render(<Innlogging />)
    await userEvent.click(screen.getByRole('button', { name: 'Logg inn med tilgangsnøkkel' }))
    expect(screen.getByRole('alert').textContent).toBe(NOKKELMELDING.ikkeForKontoen)
    expect(screen.getByRole('button', { name: 'Send engangskode' })).toBeTruthy()
  })

  it('tilbyr den også i overgangen med passord, og ikke når piloten står av eller adressen ikke kan', async () => {
    tilstand.modus = 'passord'
    render(<Innlogging />)
    expect(screen.getByRole('button', { name: 'Logg inn med tilgangsnøkkel' })).toBeTruthy()
    cleanup()
    tilstand.modus = 'kode'
    tilstand.tilbys = false
    render(<Innlogging />)
    expect(screen.queryByRole('button', { name: /tilgangsnøkkel/ })).toBeNull()
  })
})

describe('«Tilgangsnøkler» i kontopanelet', () => {
  it('viser ingenting for dem piloten ikke gjelder', async () => {
    tilstand.kan = false
    const { container } = render(<Tilgangsnokler apen />)
    await new Promise((ok) => setTimeout(ok, 0))
    expect(container.textContent).toBe('')
  })

  it('sier hvorfor på en adresse nøklene ikke er bundet til, eller i en nettleser uten støtte', async () => {
    tilstand.stotte = 'adresse'
    render(<Tilgangsnokler apen />)
    expect(await screen.findByText(/Tilgangsnøkler virker bare på nanomol\.no/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Legg til tilgangsnøkkel' })).toBeNull()
    cleanup()
    tilstand.stotte = 'nettleser'
    render(<Tilgangsnokler apen />)
    expect(await screen.findByText(NOKKELMELDING.stottesIkke)).toBeTruthy()
  })

  it('viser nøklene med navn og når de ble lagt til og brukt', async () => {
    render(<Tilgangsnokler apen />)
    expect(await screen.findByText('Mobilen')).toBeTruthy()
    expect(screen.getByText(/^Lagt til 1\. desember 2026, sist brukt/)).toBeTruthy()
  })

  it('ber om en ny engangskode når innloggingen er for gammel, og legger så til nøkkelen og ber om et navn', async () => {
    tilstand.leggTil.mockResolvedValueOnce('fersk').mockImplementationOnce(async () => {
      tilstand.nokler = [{ id: 'n2', friendly_name: 'iCloud-nøkkelring', created_at: new Date().toISOString() }, MOBIL]
      return { nokkel: tilstand.nokler[0] }
    })
    render(<Tilgangsnokler apen />)
    await userEvent.click(await screen.findByRole('button', { name: 'Legg til tilgangsnøkkel' }))
    expect(screen.getByText('Bekreft at det er deg')).toBeTruthy()
    expect(screen.getByText('peohol@ous-hf.no')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Send engangskode' }))
    expect(tilstand.sendEngangskode).toHaveBeenCalledWith('peohol@ous-hf.no')

    await userEvent.click(screen.getByLabelText('Engangskode'))
    await userEvent.paste('1234 5678')
    await waitFor(() => expect(tilstand.leggTil).toHaveBeenCalledTimes(2))
    expect(tilstand.bekreftMedKode).toHaveBeenCalledWith('peohol@ous-hf.no', '12345678')

    // Den nye nøkkelen får et navn med en gang; navnet enheten oppga står markert.
    const navn = (await screen.findByLabelText('Navn på nøkkelen')) as HTMLInputElement
    expect(navn.value).toBe('iCloud-nøkkelring')
    expect(document.activeElement).toBe(navn)
    await userEvent.clear(navn)
    await userEvent.type(navn, 'Mobilen min{Enter}')
    expect(tilstand.giNavn).toHaveBeenCalledWith('n2', 'Mobilen min')
    expect(await screen.findByText('Navnet er lagret.')).toBeTruthy()
  })

  it('legger til uten ny kode når innloggingen er fersk, og viser feilen når enheten ikke lagde nøkkelen', async () => {
    tilstand.leggTil.mockResolvedValueOnce({ feil: NOKKELMELDING.ikkeLagtTil })
    render(<Tilgangsnokler apen />)
    await userEvent.click(await screen.findByRole('button', { name: 'Legg til tilgangsnøkkel' }))
    expect(screen.queryByText('Bekreft at det er deg')).toBeNull()
    expect(screen.getByRole('alert').textContent).toBe(NOKKELMELDING.ikkeLagtTil)
  })

  it('fjerner en nøkkel bare etter bekreftelse, med «Avbryt» som standard', async () => {
    render(<Tilgangsnokler apen />)
    await userEvent.click(await screen.findByRole('button', { name: 'Fjern' }))
    expect(screen.getByRole('group', { name: 'Fjerne «Mobilen»?' })).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Avbryt' }))
    tilstand.nokler = []
    await userEvent.click(screen.getByRole('button', { name: 'Fjern nøkkelen' }))
    expect(tilstand.fjern).toHaveBeenCalledWith('n1')
    expect(await screen.findByText('Du har ingen tilgangsnøkler ennå.')).toBeTruthy()
  })

  it('lar Esc avbryte et nytt navn uten å lagre', async () => {
    render(<Tilgangsnokler apen />)
    await userEvent.click(await screen.findByRole('button', { name: 'Gi nytt navn' }))
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByLabelText('Navn på nøkkelen')).toBeNull()
    expect(tilstand.giNavn).not.toHaveBeenCalled()
  })
})

describe('meldingene og reglene', () => {
  it('skiller avbrutt, ukjent nøkkel, konto utenfor piloten og for mange forsøk', () => {
    expect(nokkelfeil({ code: 'ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY', name: 'WebAuthnError' })).toBe(NOKKELMELDING.avbrutt)
    expect(nokkelfeil({ code: 'ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY' }, 'registrering')).toBe(NOKKELMELDING.ikkeLagtTil)
    expect(nokkelfeil({ code: 'ERROR_INVALID_DOMAIN' })).toBe(NOKKELMELDING.feilAdresse)
    expect(nokkelfeil({ code: 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED' }, 'registrering')).toBe(NOKKELMELDING.finnesAllerede)
    expect(nokkelfeil({ status: 400, code: 'webauthn_credential_not_found' })).toBe(NOKKELMELDING.ukjentNokkel)
    // Auth svarer slik på en nøkkel som er fjernet (kontrollert lokalt, `qa/tilgangsnokkelflyt.ts`).
    expect(nokkelfeil({ status: 400, code: 'webauthn_verification_failed' })).toBe(NOKKELMELDING.ukjentNokkel)
    expect(nokkelfeil({ status: 400, code: 'webauthn_verification_failed' }, 'registrering')).toBe(NOKKELMELDING.ikkeLagtTil)
    expect(nokkelfeil({ status: 403 })).toBe(NOKKELMELDING.ikkeForKontoen)
    expect(nokkelfeil({ status: 403, code: 'user_banned' })).toBe(NOKKELMELDING.ikkeForKontoen)
    expect(nokkelfeil({ status: 429 })).toBe(NOKKELMELDING.forMange)
    expect(nokkelfeil({ message: 'Browser does not support WebAuthn' })).toBe(NOKKELMELDING.stottesIkke)
    expect(nokkelfeil({ status: 500 })).toBe(NOKKELMELDING.virketIkke)
  })

  it('bruker nøklene bare på nanomol.no og lokalt, ikke på den gamle adressen eller forhåndsvisninger', () => {
    expect(erNokkeladresse('nanomol.no')).toBe(true)
    expect(erNokkeladresse('www.nanomol.no')).toBe(true)
    expect(erNokkeladresse('localhost')).toBe(true)
    expect(erNokkeladresse('ousfar.vercel.app')).toBe(false)
    expect(erNokkeladresse('nanomol-git-gren.vercel.app')).toBe(false)
    expect(erNokkeladresse('nanomol.no.example.com')).toBe(false)
    expect(erNokkeladresse('127.0.0.1')).toBe(false)
  })

  it('renser navnet og sier når nøkkelen ble lagt til og brukt', () => {
    expect(rensNokkelnavn('  Jobb-PC  i  kontoret ')).toBe('Jobb-PC i kontoret')
    expect(rensNokkelnavn('   ')).toBeNull()
    expect([...rensNokkelnavn('å'.repeat(200))!]).toHaveLength(120)
    const naa = new Date('2026-12-06T12:00:00')
    expect(nokkelhistorikk({ id: 'a', created_at: '2026-12-06T08:00:00', last_used_at: '2026-12-06T09:00:00' }, naa)).toBe(
      'Lagt til i dag, sist brukt i dag.',
    )
    expect(nokkelhistorikk({ id: 'a', created_at: '2026-12-05T08:00:00' }, naa)).toBe('Lagt til i går, ikke brukt ennå.')
  })
})
