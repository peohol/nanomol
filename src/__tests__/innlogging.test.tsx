// @vitest-environment jsdom
/**
 * Innloggingen med engangskode (#731, docs/innlogging.md): innloggingssiden i
 * hver modus, meldingene den gir, og «Hold meg innlogget på denne enheten»
 * (hvordan øktkapslene skrives og når en økt uten «husk» går ut).
 *
 * Supabase er erstattet; den ekte flyten mot Auth prøves i
 * `src/__tests__/qa/engangskodeflyt.ts`.
 */
import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { internAuthAdresse } from '@delt/brukernavn'
import { ousAdresse } from '@delt/epost'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const tilstand = vi.hoisted(() => ({
  modus: 'kode' as 'passord' | 'overgang' | 'kode',
  sendEngangskode: vi.fn(async (_epost: string): Promise<string | null> => null),
  loggInnMedKode: vi.fn(async (_epost: string, _kode: string, _husk: boolean): Promise<string | null> => null),
  loggInn: vi.fn(async (_b: string, _p: string, _husk: boolean): Promise<string | null> => null),
}))

vi.mock('../auth/okt', () => ({
  useOkt: () => ({
    mangler: false,
    sendEngangskode: tilstand.sendEngangskode,
    loggInnMedKode: tilstand.loggInnMedKode,
    loggInn: tilstand.loggInn,
  }),
}))
vi.mock('../auth/innloggingsmodus', () => ({ useInnloggingsmodus: () => tilstand.modus }))

const { Innlogging } = await import('../components/konto/Innlogging')
const { KODEMELDING, feilAdresseEllerPassord, kodefeil, passordadresser, sendefeil } = await import('../auth/api')
const { HUSK_KAKE, MAKS_UTEN_HUSK_MS, START_KAKE, erUtlopt, glemOkten, husker, kakelager, laasFornyelse, lagretKonto, tidTilUtlop, velgHusk } =
  await import('../auth/oktlagring')

beforeEach(() => {
  tilstand.modus = 'kode'
  for (const f of [tilstand.sendEngangskode, tilstand.loggInnMedKode, tilstand.loggInn]) f.mockClear()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('innloggingssiden med engangskode', () => {
  it('ber om adressen, sender koden og logger inn med den, uten veier til passord', async () => {
    render(<Innlogging />)
    const adresse = screen.getByLabelText('E-postadresse') as HTMLInputElement
    expect(document.activeElement).toBe(adresse)
    expect(adresse.type).toBe('email')
    expect(adresse.autocomplete).toBe('email')
    expect(screen.queryByLabelText('Passord')).toBeNull()
    expect(screen.queryByRole('button', { name: /passord/ })).toBeNull()
    // «Hold meg innlogget» velges før koden, som sendes inn av seg selv.
    const husk = screen.getByRole('checkbox', { name: 'Hold meg innlogget på denne enheten' }) as HTMLInputElement
    expect(husk.checked).toBe(false)

    await userEvent.type(adresse, 'kari@helse.no')
    await userEvent.click(screen.getByRole('button', { name: 'Send engangskode' }))
    expect(tilstand.sendEngangskode).toHaveBeenCalledWith('kari@helse.no')

    // Steg 2: koden, med talltastatur og autofyll fra e-posten.
    const kode = screen.getByLabelText('Engangskode') as HTMLInputElement
    expect(document.activeElement).toBe(kode)
    expect(kode.inputMode).toBe('numeric')
    expect(kode.autocomplete).toBe('one-time-code')
    expect(screen.getByText(/kari@helse\.no/).closest('p')!.textContent).toMatch(
      /får du en kode på e-post nå\. Den virker én gang og i 10 minutter\. Du logges ut når nettleseren lukkes, og senest etter 12 timer\./,
    )
    expect(screen.queryByRole('checkbox')).toBeNull()
    // En ny kode først etter ventetiden.
    expect((screen.getByRole('button', { name: /^Send ny kode \(\d+ s\)$/ }) as HTMLButtonElement).disabled).toBe(true)

    await userEvent.type(kode, '1234')
    await userEvent.click(screen.getByRole('button', { name: 'Logg inn' }))
    expect(tilstand.loggInnMedKode).toHaveBeenLastCalledWith('kari@helse.no', '1234', false)
  })

  it('tar en limt inn kode med mellomrom og logger inn med én gang, med «husk» slik den er valgt', async () => {
    render(<Innlogging />)
    await userEvent.type(screen.getByLabelText('E-postadresse'), 'kari@helse.no')
    await userEvent.click(screen.getByRole('checkbox', { name: 'Hold meg innlogget på denne enheten' }))
    await userEvent.click(screen.getByRole('button', { name: 'Send engangskode' }))
    expect(screen.getByText(/Du holdes innlogget på denne enheten\./)).toBeTruthy()
    await userEvent.click(screen.getByLabelText('Engangskode'))
    await userEvent.paste('1234 5678')
    expect(tilstand.loggInnMedKode).toHaveBeenCalledTimes(1)
    expect(tilstand.loggInnMedKode).toHaveBeenCalledWith('kari@helse.no', '12345678', true)
  })

  it('holder adressen fast mens koden sendes, og sjekker koden mot adressen den ble sendt til', async () => {
    tilstand.modus = 'overgang'
    let svar: (melding: string | null) => void = () => {}
    tilstand.sendEngangskode.mockImplementationOnce(() => new Promise((ferdig) => (svar = ferdig)))
    render(<Innlogging />)
    const adresse = screen.getByLabelText('E-postadresse') as HTMLInputElement
    await userEvent.type(adresse, 'kari@helse.no')
    await userEvent.click(screen.getByRole('button', { name: 'Send engangskode' }))
    expect(adresse.readOnly).toBe(true)
    expect((screen.getByRole('button', { name: 'Logg inn med passord i stedet' }) as HTMLButtonElement).disabled).toBe(true)
    await userEvent.type(adresse, 'x')
    expect(adresse.value).toBe('kari@helse.no')
    await act(async () => svar(null))
    await userEvent.type(screen.getByLabelText('Engangskode'), '12345678')
    expect(tilstand.loggInnMedKode).toHaveBeenLastCalledWith('kari@helse.no', '12345678', false)
    tilstand.modus = 'kode'
  })

  it('viser meldingen ved feil kode, og lar brukeren bytte adresse', async () => {
    tilstand.loggInnMedKode.mockResolvedValueOnce(KODEMELDING.ugyldigKode)
    render(<Innlogging />)
    await userEvent.type(screen.getByLabelText('E-postadresse'), 'kari@helse.no')
    await userEvent.click(screen.getByRole('button', { name: 'Send engangskode' }))
    await userEvent.type(screen.getByLabelText('Engangskode'), '00000000')
    expect((await screen.findByRole('alert')).textContent).toBe(KODEMELDING.ugyldigKode)

    await userEvent.click(screen.getByRole('button', { name: 'Bruk en annen e-postadresse' }))
    expect((screen.getByLabelText('E-postadresse') as HTMLInputElement).value).toBe('kari@helse.no')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('blir på adressen med meldingen når koden ikke ble sendt', async () => {
    tilstand.sendEngangskode.mockResolvedValueOnce(KODEMELDING.forMange)
    render(<Innlogging />)
    await userEvent.type(screen.getByLabelText('E-postadresse'), 'kari@helse.no')
    await userEvent.click(screen.getByRole('button', { name: 'Send engangskode' }))
    expect(screen.getByRole('alert').textContent).toBe(KODEMELDING.forMange)
    expect(screen.queryByLabelText('Engangskode')).toBeNull()
  })

  it('sender en ny kode etter ventetiden', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const bruker = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    render(<Innlogging />)
    await bruker.type(screen.getByLabelText('E-postadresse'), 'kari@helse.no')
    await bruker.click(screen.getByRole('button', { name: 'Send engangskode' }))
    await act(async () => {
      vi.advanceTimersByTime(61_000)
    })
    await bruker.click(screen.getByRole('button', { name: 'Send ny kode' }))
    expect(tilstand.sendEngangskode).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('status').textContent).toBe('En ny kode er sendt. Bruk den nyeste.')
  })
})

describe('innloggingssiden i de andre modusene', () => {
  it('bruker brukernavn og passord som før så lenge Nanomol bruker passord, med «husk»', async () => {
    tilstand.modus = 'passord'
    render(<Innlogging />)
    expect(screen.queryByLabelText('E-postadresse')).toBeNull()
    await userEvent.type(screen.getByLabelText('Brukernavn eller e-postadresse'), 'kari')
    await userEvent.type(screen.getByLabelText('Passord'), 'hemmelig-passord')
    await userEvent.click(screen.getByRole('button', { name: 'Logg inn' }))
    expect(tilstand.loggInn).toHaveBeenCalledWith('kari', 'hemmelig-passord', false)
    expect(screen.queryByRole('button', { name: /engangskode/ })).toBeNull()
  })

  it('gir koden først i overgangen, med passordet som en vei ved siden av', async () => {
    tilstand.modus = 'overgang'
    render(<Innlogging />)
    expect(screen.getByLabelText('E-postadresse')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Logg inn med passord i stedet' }))
    // En konto som har fått sin ekte adresse, logger inn med den (#735).
    await userEvent.type(screen.getByLabelText('Brukernavn eller e-postadresse'), 'kari@helse.no')
    await userEvent.type(screen.getByLabelText('Passord'), 'hemmelig-passord')
    await userEvent.click(screen.getByRole('button', { name: 'Logg inn' }))
    expect(tilstand.loggInn).toHaveBeenCalledWith('kari@helse.no', 'hemmelig-passord', false)
    await userEvent.click(screen.getByRole('button', { name: 'Logg inn med kode i stedet' }))
    expect(screen.getByLabelText('E-postadresse')).toBeTruthy()
  })
})

describe('adressene passordet prøves mot', () => {
  it('er den interne og OUS-adressen til et brukernavn, og adressen selv når den er skrevet', () => {
    expect(passordadresser(' Kari ')).toEqual([internAuthAdresse('kari'), ousAdresse('kari')])
    expect(passordadresser(' Kari@Helse.no ')).toEqual(['kari@helse.no'])
    // Det som verken er en adresse eller et brukernavn, prøves ikke.
    expect(passordadresser('kari@')).toEqual([])
    expect(passordadresser('k')).toEqual([])
    expect(passordadresser(internAuthAdresse('kari'))).toEqual([])
  })

  it('går videre til neste bare når adressen og passordet ikke stemmer', () => {
    expect(feilAdresseEllerPassord({ status: 400, code: 'invalid_credentials' })).toBe(true)
    expect(feilAdresseEllerPassord({ status: 429, code: 'over_request_rate_limit' })).toBe(false)
    expect(feilAdresseEllerPassord({ status: 500 })).toBe(false)
  })
})

describe('meldingene fra Auth', () => {
  it('svarer likt for en adresse uten konto, så siden ikke røper hvem som har konto', () => {
    expect(sendefeil(null)).toBeNull()
    expect(sendefeil({ status: 422, code: 'otp_disabled' })).toBeNull()
    expect(sendefeil({ status: 429, code: 'over_email_send_rate_limit' })).toBe(KODEMELDING.forMange)
    expect(sendefeil({ status: 400, code: 'email_address_invalid' })).toBe(KODEMELDING.ugyldigAdresse)
    expect(sendefeil({ status: 500, code: 'unexpected_failure' })).toBe(KODEMELDING.ikkeSendt)
  })

  it('skiller ikke feil, utløpt og brukt kode, men sier fra om for mange forsøk', () => {
    expect(kodefeil({ status: 403, code: 'otp_expired' })).toBe(KODEMELDING.ugyldigKode)
    expect(kodefeil({ status: 400 })).toBe(KODEMELDING.ugyldigKode)
    expect(kodefeil({ status: 429, code: 'over_request_rate_limit' })).toBe(KODEMELDING.forMange)
  })
})

/**
 * En kakeboks som oppfører seg som `document.cookie`: én kapsel per navn,
 * `Max-Age=0` sletter, og levetiden huskes så testene kan se den.
 */
function kakeboks() {
  const kaker = new Map<string, { verdi: string; varig: boolean }>()
  return {
    kaker,
    get cookie() {
      return [...kaker].map(([navn, { verdi }]) => `${navn}=${verdi}`).join('; ')
    },
    set cookie(linje: string) {
      const [forst, ...valg] = linje.split(';').map((d) => d.trim())
      const [navn, ...rest] = forst!.split('=')
      const maxAge = valg.find((v) => v.toLowerCase().startsWith('max-age='))
      if (maxAge && Number(maxAge.split('=')[1]) <= 0) kaker.delete(navn!)
      else kaker.set(navn!, { verdi: rest.join('='), varig: maxAge !== undefined || valg.some((v) => /^expires=/i.test(v)) })
    },
  }
}

const OKT = 'sb-prosjekt-auth-token'
const VARIG = { path: '/', sameSite: 'lax' as const, maxAge: 400 * 24 * 60 * 60 }

describe('«Hold meg innlogget på denne enheten»', () => {
  it('behandler en økt fra før valget fantes som husket, så ingen logges ut av endringen', () => {
    const boks = kakeboks()
    boks.cookie = `${OKT}=gammel; Max-Age=100`
    expect(husker(boks)).toBe(true)
    expect(erUtlopt(boks)).toBe(false)
    kakelager(boks).setAll([{ name: OKT, value: 'fornyet', options: VARIG }])
    expect(boks.kaker.get(OKT)).toEqual({ verdi: 'fornyet', varig: true })
  })

  it('skriver økten uten utløpstid når den ikke skal huskes, også når den fornyes', () => {
    const boks = kakeboks()
    velgHusk(boks, false, true, 1_000)
    expect(husker(boks)).toBe(false)
    expect(boks.kaker.get(HUSK_KAKE)).toEqual({ verdi: '0', varig: false })
    expect(boks.kaker.get(START_KAKE)).toEqual({ verdi: '1000', varig: false })
    const lager = kakelager(boks)
    lager.setAll([
      { name: `${OKT}.0`, value: 'del-1', options: VARIG },
      { name: `${OKT}.1`, value: 'del-2', options: VARIG },
    ])
    expect(boks.kaker.get(`${OKT}.0`)).toEqual({ verdi: 'del-1', varig: false })
    expect(lager.getAll().map((k) => k.name)).toEqual([HUSK_KAKE, START_KAKE, `${OKT}.0`, `${OKT}.1`])
    // Utlogging sletter fortsatt.
    lager.setAll([{ name: `${OKT}.1`, value: '', options: { ...VARIG, maxAge: 0 } }])
    expect(boks.kaker.has(`${OKT}.1`)).toBe(false)
  })

  it('skriver varige kapsler når økten skal huskes, og glemmer starttiden', () => {
    const boks = kakeboks()
    velgHusk(boks, false, true, 1_000)
    velgHusk(boks, true, true, 2_000)
    expect(boks.kaker.get(HUSK_KAKE)).toEqual({ verdi: '1', varig: true })
    expect(boks.kaker.has(START_KAKE)).toBe(false)
    kakelager(boks).setAll([{ name: OKT, value: 'ny', options: VARIG }])
    expect(boks.kaker.get(OKT)?.varig).toBe(true)
    expect(erUtlopt(boks, 2_000 + 10 * MAKS_UTEN_HUSK_MS)).toBe(false)
  })

  it('lar en økt uten «husk» gå ut etter grensen, også om nettleseren aldri lukkes', () => {
    const boks = kakeboks()
    velgHusk(boks, false, true, 1_000)
    expect(erUtlopt(boks, 1_000 + MAKS_UTEN_HUSK_MS)).toBe(false)
    expect(erUtlopt(boks, 1_000 + MAKS_UTEN_HUSK_MS + 1)).toBe(true)
    // Mangler starttiden, er økten ute.
    boks.kaker.delete(START_KAKE)
    expect(erUtlopt(boks, 1_001)).toBe(true)
  })

  it('sier hvor lenge det er til grensen, så appen kan låses akkurat da', () => {
    const boks = kakeboks()
    expect(tidTilUtlop(boks)).toBeNull()
    velgHusk(boks, false, true, 1_000)
    expect(tidTilUtlop(boks, 1_000)).toBe(MAKS_UTEN_HUSK_MS)
    expect(tidTilUtlop(boks, 2_000 + MAKS_UTEN_HUSK_MS)).toBe(0)
    velgHusk(boks, true, true)
    expect(tidTilUtlop(boks)).toBeNull()
  })

  it('fornyer ikke en økt forbi grensen, uansett nettet; alt annet går som før', async () => {
    let utlopt = false
    const hent = vi.fn(async () => new Response('{}'))
    const vaktet = laasFornyelse(hent as unknown as typeof fetch, () => utlopt)
    const fornyelse = 'https://x.supabase.co/auth/v1/token?grant_type=refresh_token'
    await vaktet(fornyelse)
    expect(hent).toHaveBeenCalledTimes(1)

    utlopt = true
    const svar = await vaktet(new Request(fornyelse, { method: 'POST' }))
    expect(svar.status).toBe(400)
    expect(await svar.json()).toMatchObject({ error_code: 'refresh_token_not_found' })
    // Innlogging og alt annet slipper gjennom, også forbi grensen.
    await vaktet('https://x.supabase.co/auth/v1/token?grant_type=password')
    await vaktet(new URL('https://x.supabase.co/rest/v1/rpc/min_profil'))
    expect(hent).toHaveBeenCalledTimes(3)
  })

  it('finner kontoen i den lagrede økten uten nett, og sletter alle delene av den', async () => {
    const boks = kakeboks()
    const okt = JSON.stringify({ access_token: 'a'.repeat(3000), user: { id: 'bruker-1' } })
    const kodet = `base64-${Buffer.from(okt).toString('base64url')}`
    // Supabase deler en lang økt i flere kapsler.
    boks.kaker.set(`${OKT}.0`, { verdi: kodet.slice(0, 2000), varig: true })
    boks.kaker.set(`${OKT}.1`, { verdi: kodet.slice(2000), varig: true })
    boks.kaker.set(`${OKT}-code-verifier`, { verdi: 'v', varig: true })
    boks.kaker.set(HUSK_KAKE, { verdi: '0', varig: false })
    expect(await lagretKonto(boks, OKT)).toBe('bruker-1')
    glemOkten(boks, OKT, true)
    expect([...boks.kaker.keys()]).toEqual([HUSK_KAKE])
    expect(await lagretKonto(boks, OKT)).toBeNull()
  })
})
