// @vitest-environment jsdom
/**
 * Forsiden ved oppstart (#933, docs/forside.md, «Ved oppstart»): panelene og
 * oppsettet fra forrige gang appen var åpen, fra nettleserens mellomlager,
 * vises med en gang mens de hentes på nytt.
 *
 * - Ingenting vises før fagmiljøet er kjent, og ingenting som er lagret for et
 *   annet fagmiljø eller en annen bruker.
 * - Merkene som kan være utdatert (ulest, «N nye»), venter til panelet er
 *   hentet, og panelet viser imens at det oppdateres. Et panel uten slike
 *   merker vises som det er.
 * - Det nye svaret erstatter det lagrede og legges i lageret. Feiler hentingen,
 *   vises feilen, og det lagrede glemmes.
 * - Det lagrede leses i formen det ble lagret i (et varsel er det samme etter
 *   en omstart), og bare av bygget som lagret det; noe med feil form eller fra
 *   et annet bygg tas ikke i bruk.
 * - Oppsettet fra forrige gang gjelder til det lagrede er hentet, og et
 *   hentet oppsett skriver ikke over en endring brukeren gjorde imens.
 * - Uten «Hold meg innlogget» legges ingenting i nettleserens lager, for
 *   økten slutter uten utlogging når nettleseren lukkes.
 *
 * Mellomlageret er nettleserens eget (IndexedDB), her `fake-indexeddb`.
 * Gruppene og fagsidene er oppdiktet.
 */
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Fagmiljoreferanse, Rettigheter } from '../auth/rettigheter'
import type { Databasemodul } from '../forside/api'
import type { Oppsummering } from '../forside/oppsummering'
import type { Databasevarsel } from '../varsler/modell'

const tilstand = vi.hoisted(() => ({ bruker: 'leser' }))

vi.mock('../auth/okt', () => ({
  useProfil: () => ({ id: tilstand.bruker, role: 'user', first_name: 'Lars', last_name: 'Leser', username: 'leser' }),
}))
vi.mock('../auth/api', () => ({ hentProfilkortFor: () => Promise.resolve([]) }))
/** Nanomeldingene har egne tester (nanomeldinger.test.ts, nanomeldinger.klient.test.ts og qa/nanomeldingernettleser.ts); her står panelet bare på plassen sin. */
vi.mock('../components/nanomeldinger/Nanopanel', () => ({ Nanopanel: () => <section aria-label="Nanomeldinger" /> }))
/** Testene gjelder forsiden, ikke hvilke paneler som er framme i standarden. */
vi.mock('../forside/standard', () => import('./hjelp/forsidestandard'))
vi.mock('../forside/api', () => ({ hentOppsummering: vi.fn(), hentOppsett: vi.fn(), lagreOppsett: vi.fn() }))
vi.mock('../varsler/api', async (original) => ({
  ...(await original<typeof import('../varsler/api')>()),
  hentEndringsloggstatus: () => Promise.resolve(null),
  merkVarslerLest: () => Promise.resolve(),
}))

const api = await import('../forside/api')
const { Forside } = await import('../components/forside/Forside')
const { INGEN_RETTIGHETER, RettigheterKilde } = await import('../auth/rettigheter')
const { STANDARDOPPSETT, settSynlig } = await import('../forside/moduler')
const { nettleserlager, tomMellomlageret } = await import('../auth/mellomlager')
const { KJORER } = await import('../oppdatering/versjon')

const KF: Fagmiljoreferanse = { id: 'kf', nokkel: 'syntetisk-kf', navn: 'Syntetisk farmakologi', standard: true, apent: true, ikon: 'laboratorium' }
const RT: Fagmiljoreferanse = { id: 'rt', nokkel: 'syntetisk-rt', navn: 'Syntetisk toksikologi', standard: false, apent: true, ikon: 'laboratorium' }
const TOM: Oppsummering = { lest_kl: '2026-12-13T12:00:00Z', varsler: [], invitasjoner: [], grupper: [], fagsider: [], oppgaver: [] }

const gruppe = (navn: string, nye_ideer = 0) => ({
  id: `g-${navn}`,
  navn,
  beskrivelse: '',
  art: 'fagmiljo' as const,
  status: 'aktiv' as const,
  fagmiljo: KF,
  medlemmer: 2,
  samhandling: { nye_ideer, venter: 0, mine_oppgaver: 0, chat_uleste: null },
})
const fagside = (navn: string) => ({ side: { id: `s-${navn}`, navn, stoff: navn.toLowerCase() }, deler: [], kl: '2026-12-12T09:00:00Z' })

/** Det som ble lagret sist appen var åpen, slik panelet la det i lageret. */
const lagre = (bruker: string, fagmiljo: string, modul: Databasemodul, oppsummering: Partial<Oppsummering>) =>
  nettleserlager.skriv(`forside:${bruker}:${fagmiljo}:${modul}`, { bygg: KJORER.bygg, svar: { oppsummering: { ...TOM, ...oppsummering }, endringslogg: null } })
const lest = (bruker: string, fagmiljo: string, modul: Databasemodul) => nettleserlager.les(`forside:${bruker}:${fagmiljo}:${modul}`)

/** Et svar som henger til testen svarer. */
function utsatt<T>() {
  let svar!: (verdi: T) => void
  let feil!: (grunn: unknown) => void
  const lovnad = new Promise<T>((ja, nei) => {
    svar = ja
    feil = nei
  })
  return { lovnad, svar, feil }
}

let teller = 0
beforeAll(() => {
  globalThis.indexedDB = new IDBFactory()
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  window.scrollTo = () => undefined
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
})
beforeEach(() => {
  // Hver test er en ny bruker, som appen ikke har noe i minnet for: som en ny oppstart.
  tilstand.bruker = `leser-${(teller += 1)}`
  vi.mocked(api.hentOppsett).mockResolvedValue(STANDARDOPPSETT)
  vi.mocked(api.lagreOppsett).mockResolvedValue()
  vi.mocked(api.hentOppsummering).mockResolvedValue(TOM)
})
afterEach(async () => {
  cleanup()
  document.cookie = 'nanomol-husk=; max-age=0; path=/'
  vi.clearAllMocks()
  await tomMellomlageret()
})

const verdi: Rettigheter = { ...INGEN_RETTIGHETER, arbeidsfagmiljo: KF, mineFagmiljoer: [KF, RT], velgbareFagmiljoer: [KF, RT] }
const tegn = (r: Rettigheter, kontekst: string | null) => (
  <RettigheterKilde verdi={r} oppdater={vi.fn()} arbeidskontekst={kontekst}>
    <Forside onApneFortolkning={vi.fn()} />
  </RettigheterKilde>
)
const panel = (tittel: string) => screen.getByRole('region', { name: tittel })

describe('Forsiden ved oppstart', () => {
  it('viser det som ble hentet sist, når fagmiljøet er kjent, uten merkene som kan være utdatert, til panelet er hentet', async () => {
    await lagre(tilstand.bruker, KF.id, 'grupper', { grupper: [gruppe('Lagret gruppe', 2)] })
    await lagre(tilstand.bruker, KF.id, 'fagsider', { fagsider: [fagside('Lagretmol')] })
    const grupper = utsatt<Oppsummering>()
    const fagsider = utsatt<Oppsummering>()
    vi.mocked(api.hentOppsummering).mockImplementation((modul: Databasemodul) =>
      modul === 'grupper' ? grupper.lovnad : modul === 'fagsider' ? fagsider.lovnad : Promise.resolve(TOM),
    )

    // Før rettighetene er kjent, vises ingenting fra lageret.
    const { rerender } = render(tegn(INGEN_RETTIGHETER, null))
    await act(async () => new Promise((ok) => setTimeout(ok, 20)))
    expect(within(panel('Mine grupper')).queryByText('Lagret gruppe')).toBeNull()

    rerender(tegn(verdi, KF.id))
    const rad = await waitFor(() => within(panel('Mine grupper')).getByRole('link', { name: /Lagret gruppe/ }))
    expect(within(rad).queryByText('2 nye')).toBeNull()
    expect(within(panel('Mine grupper')).getByText('Oppdateres')).toBeTruthy()
    // Et panel uten merker vises som det er, uten noe om at det oppdateres.
    await waitFor(() => expect(within(panel('Oppdaterte fagsider')).getByText('Lagretmol')).toBeTruthy())
    expect(within(panel('Oppdaterte fagsider')).queryByText('Oppdateres')).toBeNull()

    await act(async () => grupper.svar({ ...TOM, grupper: [gruppe('Ny gruppe', 1)] }))
    expect(within(panel('Mine grupper')).queryByText('Lagret gruppe')).toBeNull()
    expect(within(panel('Mine grupper')).getByText('1 ny')).toBeTruthy()
    expect(within(panel('Mine grupper')).queryByText('Oppdateres')).toBeNull()
    await waitFor(async () => expect(await lest(tilstand.bruker, KF.id, 'grupper')).toMatchObject({ svar: { oppsummering: { grupper: [{ navn: 'Ny gruppe' }] } } }))
  })

  it('viser ikke det som er lagret for et annet fagmiljø eller en annen bruker', async () => {
    await lagre(tilstand.bruker, RT.id, 'grupper', { grupper: [gruppe('Toksikologigruppa')] })
    await lagre('en-annen', KF.id, 'grupper', { grupper: [gruppe('Andres gruppe')] })
    vi.mocked(api.hentOppsummering).mockReturnValue(new Promise(() => undefined))
    render(tegn(verdi, KF.id))
    await act(async () => new Promise((ok) => setTimeout(ok, 20)))
    expect(within(panel('Mine grupper')).getByText(/Henter/)).toBeTruthy()
    expect(screen.queryByText('Toksikologigruppa')).toBeNull()
    expect(screen.queryByText('Andres gruppe')).toBeNull()
  })

  it('viser feilen og glemmer det lagrede når hentingen feiler', async () => {
    await lagre(tilstand.bruker, KF.id, 'grupper', { grupper: [gruppe('Lagret gruppe')] })
    const grupper = utsatt<Oppsummering>()
    vi.mocked(api.hentOppsummering).mockImplementation((modul: Databasemodul) => (modul === 'grupper' ? grupper.lovnad : Promise.resolve(TOM)))
    render(tegn(verdi, KF.id))
    await waitFor(() => expect(within(panel('Mine grupper')).getByText('Lagret gruppe')).toBeTruthy())

    await act(async () => grupper.feil(new Error('ingen tilgang')))
    expect(within(panel('Mine grupper')).queryByText('Lagret gruppe')).toBeNull()
    expect(within(panel('Mine grupper')).getByText('Kunne ikke hente dette nå.')).toBeTruthy()
    await waitFor(async () => expect(await lest(tilstand.bruker, KF.id, 'grupper')).toBeNull())
  })

  it('tar ikke i bruk noe lagret med feil form eller fra et annet bygg', async () => {
    await nettleserlager.skriv(`forside:${tilstand.bruker}:${KF.id}:grupper`, { bygg: KJORER.bygg, svar: 'feil form' })
    await nettleserlager.skriv(`forside:${tilstand.bruker}:${KF.id}:fagsider`, {
      bygg: 'et-annet-bygg',
      svar: { oppsummering: { ...TOM, fagsider: [fagside('Gammelmol')] }, endringslogg: null },
    })
    vi.mocked(api.hentOppsummering).mockReturnValue(new Promise(() => undefined))
    render(tegn(verdi, KF.id))
    await act(async () => new Promise((ok) => setTimeout(ok, 20)))
    expect(within(panel('Mine grupper')).getByText(/Henter/)).toBeTruthy()
    expect(within(panel('Oppdaterte fagsider')).getByText(/Henter/)).toBeTruthy()
  })

  it('viser et varsel likt etter en omstart, med teksten det hadde', async () => {
    const forrige = tilstand.bruker
    const varsel: Databasevarsel = {
      kilde: 'database',
      id: 'v1',
      kategori: 'mine_ideer',
      ide: { id: 'i1', tittel: 'Mørk modus', forfatterId: forrige, gruppe: null },
      hendelser: [{ kl: '2026-12-13T10:00:00Z', av: 'ola', kommentar: 'k1', svarTil: null }],
      oppdatert_kl: '2026-12-13T10:00:00Z',
      lest: false,
      arkivert: false,
    }
    vi.mocked(api.hentOppsummering).mockImplementation((modul: Databasemodul) => Promise.resolve(modul === 'aktuelt' ? { ...TOM, varsler: [varsel] } : TOM))
    render(tegn(verdi, KF.id))
    const rad = await waitFor(() => within(panel('Aktuelt for deg')).getByRole('link', { name: /kommenterte idéen din/ }))
    const forTekst = rad.textContent
    const lagret = await waitFor(async () => {
      const verdi = await lest(forrige, KF.id, 'aktuelt')
      expect(verdi).toBeTruthy()
      return verdi
    })
    cleanup()

    // Den samme brukeren etter en omstart: appen har ingenting i minnet, bare lageret.
    tilstand.bruker = `leser-${(teller += 1)}`
    const omstart = structuredClone(lagret) as { svar: { oppsummering: { varsler: Databasevarsel[] } } }
    omstart.svar.oppsummering.varsler[0]!.ide!.forfatterId = tilstand.bruker
    await nettleserlager.skriv(`forside:${tilstand.bruker}:${KF.id}:aktuelt`, omstart)
    vi.mocked(api.hentOppsummering).mockReturnValue(new Promise(() => undefined))
    render(tegn(verdi, KF.id))
    const etter = await waitFor(() => within(panel('Aktuelt for deg')).getByRole('link', { name: /kommenterte idéen din/ }))
    // Det samme, bare uten «Ulest»: det kommer når panelet er hentet.
    expect(etter.textContent).toBe(forTekst?.replace('Ulest: ', ''))
    expect(within(panel('Aktuelt for deg')).getByText('Oppdateres')).toBeTruthy()
  })

  it('bruker oppsettet fra forrige gang til det lagrede er hentet', async () => {
    const forrige = settSynlig(settSynlig(STANDARDOPPSETT, 'oppgaver', true), 'fagsider', false)
    await nettleserlager.skriv(`forside-oppsett:${tilstand.bruker}`, forrige)
    const oppsett = utsatt<typeof STANDARDOPPSETT>()
    vi.mocked(api.hentOppsett).mockReturnValue(oppsett.lovnad)
    render(tegn(verdi, KF.id))
    await waitFor(() => expect(screen.getByRole('region', { name: 'Mine oppgaver' })).toBeTruthy())
    expect(screen.queryByRole('region', { name: 'Oppdaterte fagsider' })).toBeNull()

    await act(async () => oppsett.svar(STANDARDOPPSETT))
    expect(screen.queryByRole('region', { name: 'Mine oppgaver' })).toBeNull()
    expect(panel('Oppdaterte fagsider')).toBeTruthy()
    await waitFor(async () => expect(await nettleserlager.les(`forside-oppsett:${tilstand.bruker}`)).toEqual(STANDARDOPPSETT))
  })

  it('skriver ikke et hentet oppsett over en endring brukeren gjorde imens', async () => {
    const oppsett = utsatt<typeof STANDARDOPPSETT>()
    vi.mocked(api.hentOppsett).mockReturnValue(oppsett.lovnad)
    render(tegn(verdi, KF.id))
    await userEvent.click(screen.getByRole('button', { name: 'Legg til panel' }))
    await userEvent.click(within(await screen.findByRole('group', { name: 'Legg til panel' })).getByRole('button', { name: 'Mine oppgaver' }))
    const valgt = await waitFor(async () => {
      const lagret = (await nettleserlager.les(`forside-oppsett:${tilstand.bruker}`)) as { modul: string; synlig: boolean }[] | undefined
      expect(lagret?.find((v) => v.modul === 'oppgaver')?.synlig).toBe(true)
      return lagret
    })

    await act(async () => oppsett.svar(STANDARDOPPSETT))
    await act(async () => new Promise((ok) => setTimeout(ok, 20)))
    expect(await nettleserlager.les(`forside-oppsett:${tilstand.bruker}`)).toEqual(valgt)
  })

  it('legger ingenting i nettleserens lager og leser ingenting derfra uten «Hold meg innlogget»', async () => {
    document.cookie = 'nanomol-husk=0; path=/'
    await lagre(tilstand.bruker, KF.id, 'fagsider', { fagsider: [fagside('Lagretmol')] })
    const fagsider = utsatt<Oppsummering>()
    vi.mocked(api.hentOppsummering).mockImplementation((modul: Databasemodul) => (modul === 'fagsider' ? fagsider.lovnad : Promise.resolve({ ...TOM, grupper: [gruppe('Ny gruppe')] })))
    render(tegn(verdi, KF.id))
    await waitFor(() => expect(within(panel('Mine grupper')).getByText('Ny gruppe')).toBeTruthy())
    expect(within(panel('Oppdaterte fagsider')).getByText(/Henter/)).toBeTruthy()
    await act(async () => new Promise((ok) => setTimeout(ok, 20)))
    expect(await lest(tilstand.bruker, KF.id, 'grupper')).toBeUndefined()
    expect(await nettleserlager.les(`forside-oppsett:${tilstand.bruker}`)).toBeUndefined()
  })
})
