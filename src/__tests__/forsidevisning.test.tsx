// @vitest-environment jsdom
/**
 * Den personlige forsiden (`Forside`, docs/forside.md):
 *
 * - «Åpne fortolkning» har fokus og virker før panelene er hentet.
 * - Hvert panel laster og feiler for seg: et panel som feiler, lar de andre
 *   vise sitt, og «Prøv igjen» henter bare det panelet på nytt.
 * - Når fagmiljøet byttes, vises aldri det forrige fagmiljøets innhold.
 * - Oppsettet tegnes med standarden med en gang, og byttes når det lagrede er
 *   hentet. × og + på panelene endrer og lagrer det med en gang (#978).
 * - Et panel som flyttes til den andre kolonnen, står med det brukeren holdt
 *   på med (som et påbegynt utkast), i stedet for å settes opp på nytt.
 * - Pilen ved fagmiljønavnet står bare der når det er noe å velge.
 * - Mens noe dras, tegnes ikke panelene om: det hentede oppsettet, knappene
 *   og en endret tilgang venter til draget er over, og endringene som
 *   ventet, bygger på hverandre i stedet for å overskrive. Det som venter,
 *   gjøres ikke når forsiden er borte eller kontoen i fanen har skiftet imens.
 *   Selve draget prøves i nettleseren (`qa/forsidedranettleser.ts`).
 *
 * Databasen er erstattet: kallene forsiden gjør, svarer testen på selv.
 * Databasens side prøves i `forside.test.ts`.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Fagmiljoreferanse, Rettigheter } from '../auth/rettigheter'
import type { Databasemodul } from '../forside/api'
import type { Forsideoppsett } from '../forside/moduler'
import type { Oppsummering } from '../forside/oppsummering'

const tilstand = vi.hoisted(() => ({ bruker: 'leser' }))

vi.mock('../auth/okt', () => ({
  useProfil: () => ({ id: tilstand.bruker, role: 'user', first_name: 'Lars', last_name: 'Leser', username: 'leser' }),
}))
vi.mock('../auth/api', () => ({ hentProfilkortFor: () => Promise.resolve([]) }))
/** Nanomeldingene har egne tester (nanomeldinger.test.ts, nanomeldinger.klient.test.ts og qa/nanomeldingernettleser.ts); her står panelet bare på plassen sin. */
vi.mock('../components/nanomeldinger/Nanopanel', () => ({
  // Et felt som ikke styres av React, så et påbegynt utkast står bare så lenge panelet står.
  Nanopanel: () => (
    <section aria-label="Nanomeldinger">
      <input aria-label="Utkast" />
    </section>
  ),
}))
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
const { STANDARDOPPSETT, flyttTil, kolonnene, leggTil, settSynlig, skjul } = await import('../forside/moduler')
const { dragBegynner, dragOver } = await import('../hooks/useSortering')
const { meldOktskifte } = await import('../auth/oktskifte')
const { Forsidepaneler } = await import('../components/forside/Forsidepaneler')
const { lyttEtterLesteEndringer } = await import('../varsler/bjella')

const KF: Fagmiljoreferanse = { id: 'kf', nokkel: 'ous-klinisk-farmakologi', navn: 'OUS Klinisk farmakologi', standard: true, apent: true, ikon: 'laboratorium' }
const RT: Fagmiljoreferanse = { id: 'rt', nokkel: 'ous-rettstoksikologi', navn: 'OUS Rettstoksikologi', standard: false, apent: true, ikon: 'laboratorium' }

const TOM: Oppsummering = { lest_kl: '2026-11-18T12:00:00Z', varsler: [], invitasjoner: [], grupper: [], fagsider: [], oppgaver: [] }

const gruppe = (navn: string) => ({
  id: `g-${navn}`,
  navn,
  beskrivelse: '',
  art: 'fagmiljo' as const,
  status: 'aktiv' as const,
  fagmiljo: KF,
  medlemmer: 2,
  samhandling: { nye_ideer: 1, venter: 0, mine_oppgaver: 0, chat_uleste: null },
})

/** Svar på hentingen, styrt av testen: hvert kall venter til testen svarer. */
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
  // Hver test er en ny bruker, så det appen husker fra forrige test ikke gjelder.
  tilstand.bruker = `leser-${(teller += 1)}`
  vi.mocked(api.hentOppsett).mockResolvedValue(STANDARDOPPSETT)
  vi.mocked(api.lagreOppsett).mockResolvedValue()
  vi.mocked(api.hentOppsummering).mockResolvedValue(TOM)
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function vis(rettigheter: Partial<Rettigheter> = {}, onApneFortolkning = vi.fn()) {
  const verdi: Rettigheter = { ...INGEN_RETTIGHETER, arbeidsfagmiljo: KF, mineFagmiljoer: [KF], velgbareFagmiljoer: [KF], ...rettigheter }
  const tegn = (r: Rettigheter) => (
    <RettigheterKilde verdi={r} oppdater={vi.fn()}>
      <Forside onApneFortolkning={onApneFortolkning} />
    </RettigheterKilde>
  )
  const resultat = render(tegn(verdi))
  return { ...resultat, bytt: (r: Partial<Rettigheter>) => resultat.rerender(tegn({ ...verdi, ...r })), onApneFortolkning }
}

const panel = (tittel: string) => screen.getByRole('region', { name: tittel })
/** Panelene den innloggede har i testen: forsidens egne (ingen funksjoner). */
const EGNE = (m: string) => !m.startsWith('personal_')
const taBort = (tittel: string) => userEvent.click(screen.getByRole('button', { name: `Ta bort ${tittel} fra forsiden` }))
/** Panelene på forsiden, kolonne for kolonne. */
const paneleneNaa = () => [...document.querySelectorAll<HTMLElement>('.forside__kolonne > [data-dnd-id]')].map((r) => r.dataset.dndId)

describe('Forsiden', () => {
  it('har fokus på «Åpne fortolkning», som virker før panelene er hentet', async () => {
    vi.mocked(api.hentOppsummering).mockReturnValue(new Promise(() => undefined))
    vi.mocked(api.hentOppsett).mockReturnValue(new Promise(() => undefined))
    const { onApneFortolkning } = vis()
    const knapp = screen.getByRole('button', { name: 'Åpne fortolkning' })
    expect(document.activeElement).toBe(knapp)
    expect(within(panel('Viktig nytt')).getByText(/Henter/)).toBeTruthy()
    await userEvent.keyboard('{Enter}')
    expect(onApneFortolkning).toHaveBeenCalledTimes(1)
  })

  it('viser de fire standardpanelene, uten fagmiljøets navn øverst (det står i toppmenyen)', async () => {
    vis()
    expect(screen.getByRole('heading', { level: 1, name: 'Forside' }).classList).toContain('kun-skjermleser')
    expect(screen.queryByText('OUS Klinisk farmakologi')).toBeNull()
    for (const tittel of ['Viktig nytt', 'Aktuelt for deg', 'Mine grupper', 'Oppdaterte fagsider']) expect(panel(tittel)).toBeTruthy()
    expect(screen.queryByRole('region', { name: 'Mine oppgaver' })).toBeNull()
    await waitFor(() => expect(within(panel('Mine grupper')).getByText('Du er ikke med i noen grupper ennå.')).toBeTruthy())
    expect(within(panel('Oppdaterte fagsider')).getByText('Ingen nye hendelser.')).toBeTruthy()
  })

  it('har «Gå til gruppeoversikten» som en knapp under gruppene (issue #510)', async () => {
    const gruppe = {
      id: 'g1',
      navn: 'Sandkassegruppen',
      beskrivelse: '',
      art: 'tverrfaglig' as const,
      status: 'aktiv' as const,
      fagmiljo: null,
      medlemmer: 2,
      samhandling: { nye_ideer: 0, venter: 0, mine_oppgaver: 0, chat_uleste: null },
    }
    vi.mocked(api.hentOppsummering).mockImplementation((modul) => Promise.resolve(modul === 'grupper' ? { ...TOM, grupper: [gruppe] } : TOM))
    vis()
    const knapp = await within(panel('Mine grupper')).findByRole('link', { name: 'Gå til gruppeoversikten' })
    expect(knapp.getAttribute('href')).toBe('#/grupper')
    expect(knapp.classList).toContain('knapp--primary')
    expect(screen.queryByText('Alle grupper')).toBeNull()
  })

  it('har ikke fagmiljøvalget, heller ikke for den som har flere å velge mellom (det står i toppmenyen)', () => {
    vis({ systemarkitekt: true, velgbareFagmiljoer: [KF, RT] })
    expect(screen.queryByRole('button', { name: /fagmiljø/i })).toBeNull()
    expect(screen.queryByText('OUS Klinisk farmakologi')).toBeNull()
  })

  it('har + under panelene, × og ⋯ på hvert panel, og ingen «Tilpass forsiden» (#978)', () => {
    vis()
    const forside = document.querySelector('.forside')!
    expect(screen.queryByRole('button', { name: 'Tilpass forsiden' })).toBeNull()
    const pluss = screen.getByRole('button', { name: 'Legg til panel' })
    expect(forside.querySelector('.forside__paneler')!.compareDocumentPosition(pluss) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // Panelene står i to kolonner, annethvert, og hvert har håndtaket og ×.
    const { venstre, hoyre } = kolonnene(STANDARDOPPSETT, EGNE)
    expect(paneleneNaa()).toEqual([...venstre, ...hoyre])
    expect(screen.getByRole('button', { name: 'Flytt Mine grupper' }).getAttribute('tabindex')).toBe('0')
    expect(screen.getByRole('button', { name: 'Ta bort Mine grupper fra forsiden' })).toBeTruthy()
  })

  it('lar de andre panelene virke når ett feiler, og «Prøv igjen» henter bare det på nytt', async () => {
    vi.mocked(api.hentOppsummering).mockImplementation((modul: Databasemodul) =>
      modul === 'grupper' ? Promise.reject(new Error('nede')) : Promise.resolve(TOM),
    )
    vis()
    const grupper = panel('Mine grupper')
    await waitFor(() => expect(within(grupper).getByText('Kunne ikke hente dette nå.')).toBeTruthy())
    await waitFor(() => expect(within(panel('Oppdaterte fagsider')).getByText('Ingen nye hendelser.')).toBeTruthy())

    vi.mocked(api.hentOppsummering).mockClear()
    vi.mocked(api.hentOppsummering).mockResolvedValue({ ...TOM, grupper: [gruppe('Legemiddelgruppa')] })
    await userEvent.click(within(grupper).getByRole('button', { name: 'Prøv igjen' }))
    await waitFor(() => expect(within(grupper).getByRole('link', { name: /Legemiddelgruppa/ })).toBeTruthy())
    expect(vi.mocked(api.hentOppsummering).mock.calls).toEqual([['grupper']])
    expect(within(grupper).getByText('1 ny')).toBeTruthy()
  })

  it('viser symbolet gruppen har valgt i «Mine grupper», og invitasjonens gruppesymbol i «Aktuelt for deg»', async () => {
    const symbolgruppe = { ...gruppe('Emojigruppa'), symbol: { emoji: '🧪' } }
    vi.mocked(api.hentOppsummering).mockImplementation((modul: Databasemodul) =>
      Promise.resolve(
        modul === 'grupper'
          ? { ...TOM, grupper: [symbolgruppe] }
          : modul === 'aktuelt'
            ? { ...TOM, invitasjoner: [{ gruppe: { ...gruppe('Invitert gruppe'), symbol: { emoji: '💊' } }, invitert_kl: '2026-11-19T10:00:00Z', invitert_av: null }] }
            : TOM,
      ),
    )
    vis()
    const rad = await waitFor(() => within(panel('Mine grupper')).getByRole('link', { name: /Emojigruppa/ }))
    expect(rad.querySelector('.gruppesymbol')?.textContent).toBe('🧪')
    const invitasjon = await waitFor(() => within(panel('Aktuelt for deg')).getByRole('link', { name: /Invitasjon til Invitert gruppe/ }))
    expect(invitasjon.querySelector('.gruppesymbol')?.textContent).toBe('💊')
  })

  it('viser aldri det forrige fagmiljøets innhold etter et bytte', async () => {
    vi.mocked(api.hentOppsummering).mockImplementation((modul: Databasemodul) =>
      Promise.resolve(modul === 'grupper' ? { ...TOM, grupper: [gruppe('Gammel gruppe')] } : TOM),
    )
    const { bytt } = vis({ mineFagmiljoer: [KF, RT], velgbareFagmiljoer: [KF, RT] })
    await waitFor(() => expect(within(panel('Mine grupper')).getByText('Gammel gruppe')).toBeTruthy())

    const ny = utsatt<Oppsummering>()
    vi.mocked(api.hentOppsummering).mockImplementation((modul: Databasemodul) => (modul === 'grupper' ? ny.lovnad : Promise.resolve(TOM)))
    bytt({ arbeidsfagmiljo: RT })
    expect(within(panel('Mine grupper')).queryByText('Gammel gruppe')).toBeNull()
    expect(within(panel('Mine grupper')).getByText(/Henter/)).toBeTruthy()

    await act(async () => ny.svar({ ...TOM, grupper: [gruppe('Ny gruppe')] }))
    expect(within(panel('Mine grupper')).getByText('Ny gruppe')).toBeTruthy()
  })

  it('henter ingenting før rettighetene er kjent, og så hvert panel én gang (D7)', async () => {
    const verdi: Rettigheter = { ...INGEN_RETTIGHETER, arbeidsfagmiljo: KF, mineFagmiljoer: [KF], velgbareFagmiljoer: [KF] }
    const tegn = (r: Rettigheter, kontekst: string | null) => (
      <RettigheterKilde verdi={r} oppdater={vi.fn()} arbeidskontekst={kontekst}>
        <Forside onApneFortolkning={vi.fn()} />
      </RettigheterKilde>
    )
    const { rerender } = render(tegn(INGEN_RETTIGHETER, null))
    expect(screen.getByRole('button', { name: 'Åpne fortolkning' })).toBeTruthy()
    expect(within(panel('Mine grupper')).getByText(/Henter/)).toBeTruthy()
    expect(api.hentOppsummering).not.toHaveBeenCalled()

    rerender(tegn(verdi, KF.id))
    await waitFor(() => expect(within(panel('Oppdaterte fagsider')).getByText('Ingen nye hendelser.')).toBeTruthy())
    expect(vi.mocked(api.hentOppsummering).mock.calls.map(([m]) => m).sort()).toEqual(['aktuelt', 'fagsider', 'grupper', 'viktig_nytt'])
  })

  it('venter på hentingen som alt er ute når forsiden settes opp på nytt, i stedet for å be om det samme igjen (#504)', async () => {
    const grupper = utsatt<Oppsummering>()
    vi.mocked(api.hentOppsummering).mockImplementation((modul: Databasemodul) => (modul === 'grupper' ? grupper.lovnad : Promise.resolve(TOM)))
    const { unmount } = vis()
    unmount()
    // Som etter et fagmiljøbytte: forsiden monteres på nytt mens panelene ennå hentes.
    vis()
    expect(vi.mocked(api.hentOppsummering).mock.calls.filter(([m]) => m === 'grupper')).toHaveLength(1)
    await act(async () => grupper.svar({ ...TOM, grupper: [gruppe('Delt gruppe')] }))
    expect(within(panel('Mine grupper')).getByText('Delt gruppe')).toBeTruthy()

    // Når hentingen er ferdig, henter en ny forside på nytt, som før.
    cleanup()
    vis()
    await waitFor(() => expect(vi.mocked(api.hentOppsummering).mock.calls.filter(([m]) => m === 'grupper')).toHaveLength(2))
  })

  it('bytter til det lagrede oppsettet når det er hentet, uten å flytte fokus', async () => {
    const lagret = utsatt<Forsideoppsett>()
    vi.mocked(api.hentOppsett).mockReturnValue(lagret.lovnad)
    vis()
    expect(panel('Viktig nytt')).toBeTruthy()
    await act(async () => lagret.svar(settSynlig(settSynlig(STANDARDOPPSETT, 'viktig_nytt', false), 'oppgaver', true)))
    expect(screen.queryByRole('region', { name: 'Viktig nytt' })).toBeNull()
    expect(panel('Mine oppgaver')).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Åpne fortolkning' }))
  })

  it('tar bort og legger til paneler rett på forsiden, lagrer med en gang, og gjenoppretter standarden (#978)', async () => {
    vis()
    await waitFor(() => expect(api.hentOppsett).toHaveBeenCalled())
    await taBort('Viktig nytt')
    const uten = skjul(STANDARDOPPSETT, 'viktig_nytt', EGNE)
    expect(api.lagreOppsett).toHaveBeenLastCalledWith(uten)
    expect(screen.queryByRole('region', { name: 'Viktig nytt' })).toBeNull()

    await userEvent.click(screen.getByRole('button', { name: 'Legg til panel' }))
    const meny = await screen.findByRole('group', { name: 'Legg til panel' })
    // Bare det som er tatt bort, kan legges til.
    expect(within(meny).queryByRole('button', { name: 'Mine grupper' })).toBeNull()
    await userEvent.click(within(meny).getByRole('button', { name: 'Mine oppgaver' }))
    // Uten mål (testmiljøet) står kolonnene som under hverandre: nederst i den siste.
    expect(api.lagreOppsett).toHaveBeenLastCalledWith(leggTil(uten, 'oppgaver', 'hoyre', EGNE))
    expect(panel('Mine oppgaver')).toBeTruthy()
    expect(paneleneNaa().at(-1)).toBe('oppgaver')

    await userEvent.click(screen.getByRole('button', { name: 'Legg til panel' }))
    await userEvent.click(within(await screen.findByRole('group', { name: 'Legg til panel' })).getByRole('button', { name: 'Gjenopprett standard' }))
    expect(api.lagreOppsett).toHaveBeenLastCalledWith(STANDARDOPPSETT)
    expect(screen.queryByRole('region', { name: 'Mine oppgaver' })).toBeNull()
    expect(panel('Viktig nytt')).toBeTruthy()
  })

  it('gir fokus til håndtaket på panelet under når et panel tas bort', async () => {
    vis()
    const { venstre } = kolonnene(STANDARDOPPSETT, EGNE)
    await taBort('Viktig nytt')
    await waitFor(() => expect(document.activeElement?.closest('[data-dnd-id]')?.getAttribute('data-dnd-id')).toBe(venstre[venstre.indexOf('viktig_nytt') + 1]))
    expect(document.activeElement?.classList).toContain('draghandtak')
  })

  it('tar ikke fokus fra +-menyen som åpnes før fokuset etter × er flyttet (#983)', async () => {
    vis()
    await waitFor(() => expect(api.hentOppsett).toHaveBeenCalled())
    fireEvent.click(screen.getByRole('button', { name: 'Ta bort Viktig nytt fra forsiden' }))
    fireEvent.click(screen.getByRole('button', { name: 'Legg til panel' }))
    const meny = screen.getByRole('group', { name: 'Legg til panel' })
    await act(() => new Promise<void>((ferdig) => requestAnimationFrame(() => ferdig())))
    expect(meny.hidden).toBe(false)
    expect(meny.contains(document.activeElement)).toBe(true)
  })

  it('venter med det hentede oppsettet mens noe dras, og lar en endring brukeren gjorde imens vinne', async () => {
    const lagret = utsatt<Forsideoppsett>()
    vi.mocked(api.hentOppsett).mockReturnValue(lagret.lovnad)
    vis()
    const drag = {}
    dragBegynner(drag)
    try {
      await act(async () => lagret.svar(settSynlig(STANDARDOPPSETT, 'grupper', false)))
      // Det hentede tegnes ikke midt i draget.
      expect(panel('Mine grupper')).toBeTruthy()
      await taBort('Aktuelt for deg')
      expect(api.lagreOppsett).not.toHaveBeenCalled()
      expect(panel('Aktuelt for deg')).toBeTruthy()
    } finally {
      act(() => dragOver(drag))
    }
    // Brukerens endring vinner over det som ble hentet under draget.
    expect(api.lagreOppsett).toHaveBeenLastCalledWith(skjul(STANDARDOPPSETT, 'aktuelt', EGNE))
    expect(panel('Mine grupper')).toBeTruthy()
    expect(screen.queryByRole('region', { name: 'Aktuelt for deg' })).toBeNull()
  })

  it('lar endringene fra knappene under et drag bygge på hverandre når draget er over', async () => {
    vis()
    await waitFor(() => expect(api.hentOppsett).toHaveBeenCalled())
    const drag = {}
    dragBegynner(drag)
    try {
      await taBort('Mine grupper')
      await taBort('Aktuelt for deg')
      expect(api.lagreOppsett).not.toHaveBeenCalled()
    } finally {
      act(() => dragOver(drag))
    }
    // Begge er tatt bort, ikke bare den siste.
    expect(api.lagreOppsett).toHaveBeenLastCalledWith(skjul(skjul(STANDARDOPPSETT, 'grupper', EGNE), 'aktuelt', EGNE))
    expect(paneleneNaa()).not.toContain('grupper')
    expect(paneleneNaa()).not.toContain('aktuelt')
  })

  it('gjør ikke det som ventet på draget, når kontoen i fanen har skiftet imens', async () => {
    const lagret = utsatt<Forsideoppsett>()
    vi.mocked(api.hentOppsett).mockReturnValue(lagret.lovnad)
    vis()
    const for_ = paneleneNaa()
    const drag = {}
    dragBegynner(drag)
    try {
      await taBort('Mine grupper')
      await act(async () => lagret.svar(settSynlig(STANDARDOPPSETT, 'viktig_nytt', false)))
      // En annen logger inn i fanen mens draget gjøres ferdig.
      meldOktskifte()
    } finally {
      act(() => dragOver(drag))
    }
    // Hverken trykket eller det hentede hører til den nye kontoen: ingenting lagres eller tegnes.
    expect(api.lagreOppsett).not.toHaveBeenCalled()
    expect(paneleneNaa()).toEqual(for_)
  })

  it('gjør ikke det som ventet på draget, når forsiden er tatt bort imens, og en ny forside viser det lagrede', async () => {
    const forste = vis()
    await waitFor(() => expect(api.hentOppsett).toHaveBeenCalled())
    const drag = {}
    dragBegynner(drag)
    const lagret = utsatt<Forsideoppsett>()
    try {
      await taBort('Mine grupper')
      // Brukeren går fra forsiden og rett tilbake før draget er gjort ferdig.
      forste.unmount()
      vi.mocked(api.hentOppsett).mockReturnValue(lagret.lovnad)
      vis()
      await act(async () => lagret.svar(settSynlig(STANDARDOPPSETT, 'viktig_nytt', false)))
    } finally {
      act(() => dragOver(drag))
    }
    expect(api.lagreOppsett).not.toHaveBeenCalled()
    // Den nye forsiden viser det som er lagret, og det er det samme som ligger i databasen.
    expect(screen.queryByRole('region', { name: 'Viktig nytt' })).toBeNull()
    expect(panel('Mine grupper')).toBeTruthy()
  })

  it('tegner panelene om med en endret tilgang først når draget er over', () => {
    const tegn = (tilgang: (m: string) => boolean) => (
      <RettigheterKilde verdi={{ ...INGEN_RETTIGHETER, arbeidsfagmiljo: KF }} oppdater={vi.fn()}>
        <Forsidepaneler oppsett={STANDARDOPPSETT} tilgang={tilgang} onEndre={vi.fn()} />
      </RettigheterKilde>
    )
    const { rerender } = render(tegn(() => true))
    expect(paneleneNaa()).toContain('grupper')
    const drag = {}
    dragBegynner(drag)
    try {
      rerender(tegn((m) => m !== 'grupper'))
      expect(paneleneNaa()).toContain('grupper')
    } finally {
      act(() => dragOver(drag))
    }
    expect(paneleneNaa()).not.toContain('grupper')
  })

  it('lar et panel som flyttes til den andre kolonnen, stå med det brukeren holdt på med', async () => {
    const tegn = (oppsett: Forsideoppsett) => (
      <RettigheterKilde verdi={{ ...INGEN_RETTIGHETER, arbeidsfagmiljo: KF }} oppdater={vi.fn()}>
        <Forsidepaneler oppsett={oppsett} tilgang={EGNE} onEndre={vi.fn()} />
      </RettigheterKilde>
    )
    const { rerender } = render(tegn(STANDARDOPPSETT))
    const kolonne = (modul: string) => document.querySelector(`[data-dnd-id="${modul}"]`)?.closest<HTMLElement>('[data-dnd-container]')?.dataset.dndContainer
    const fra = kolonne('nanomeldinger')
    const til = fra === 'venstre' ? 'hoyre' : 'venstre'
    const felt = screen.getByRole<HTMLInputElement>('textbox', { name: 'Utkast' })
    await userEvent.type(felt, 'Halvferdig')
    rerender(tegn(flyttTil(STANDARDOPPSETT, 'nanomeldinger', til, 0, EGNE)))
    expect(kolonne('nanomeldinger')).toBe(til)
    const etter = screen.getByRole<HTMLInputElement>('textbox', { name: 'Utkast' })
    expect(etter).toBe(felt)
    expect(etter.value).toBe('Halvferdig')
    expect(etter.closest('[data-dnd-id]')?.getAttribute('data-dnd-id')).toBe('nanomeldinger')
  })

  it('merker en føring i endringsloggen lest i bjella når den åpnes fra «Viktig nytt»', async () => {
    const leste: (readonly string[])[] = []
    const slutt = lyttEtterLesteEndringer((versjoner) => leste.push(versjoner))
    try {
      vis()
      const viktig = panel('Viktig nytt')
      const uleste = () => within(viktig).queryAllByRole('button', { name: /^Ulest: / })
      const forHand = await waitFor(() => {
        expect(uleste().length).toBeGreaterThan(0)
        return uleste().length
      })
      // Raden er den samme knappen etterpå, bare uten «Ulest».
      const rad = uleste()[0]!
      await userEvent.click(rad)
      expect(leste).toEqual([[expect.any(String)]])
      expect(rad.textContent).not.toMatch(/^Ulest/)
      expect(uleste()).toHaveLength(forHand - 1)
      // Allerede lest: ingen ny lagring.
      await userEvent.click(rad)
      expect(leste).toHaveLength(1)
    } finally {
      slutt()
    }
  })
})
